use super::*;
use crate::models::AwsAccount;
use futures_util::stream::{FuturesUnordered, StreamExt};
use std::collections::VecDeque;
use std::sync::{Arc, OnceLock};
use tokio::sync::{mpsc, oneshot, watch, OwnedSemaphorePermit, Semaphore};
use tokio_util::sync::CancellationToken;

const LIMIT: usize = 3;
static EVENTS: OnceLock<mpsc::UnboundedSender<Event>> = OnceLock::new();

enum Event {
    Activate(String),
    Changed(String),
    Revoked(String),
    Request(String, oneshot::Sender<Slot>),
    Released,
}

fn send(event: Event) {
    if let Some(tx) = EVENTS.get() {
        let _ = tx.send(event);
    }
}
pub(crate) fn activated(id: &str) {
    send(Event::Activate(id.into()));
}
pub(crate) fn changed(id: &str) {
    send(Event::Changed(id.into()));
}
pub(crate) fn revoked(id: &str) {
    send(Event::Revoked(id.into()));
}

pub(crate) fn start(app: AppHandle) {
    let (tx, mut rx) = mpsc::unbounded_channel();
    if EVENTS.set(tx).is_err() {
        return;
    }
    tauri::async_runtime::spawn(async move {
        loop {
            if let Ok(pool) = repository::pool().await {
                if let Ok(mut accounts) = repository::list_aws_accounts(&pool).await {
                    accounts.sort_by_key(|a| !a.is_active);
                    run(app, pool, accounts, &mut rx).await;
                    return;
                }
            }
            tokio::time::sleep(Duration::from_secs(30)).await;
        }
    });
}

// One serial producer per account. Return the permit at every page boundary so
// promotion never discards a continuation token or an in-flight page.
struct Slot(Option<OwnedSemaphorePermit>);
impl Drop for Slot {
    fn drop(&mut self) {
        self.0.take();
        send(Event::Released);
    }
}

type Queue = VecDeque<(String, oneshot::Sender<Slot>)>;
fn dispatch(queue: &mut Queue, active: &str, slots: &Arc<Semaphore>) -> Vec<String> {
    let mut admitted = Vec::new();
    queue.retain(|(_, tx)| !tx.is_closed());
    while !queue.is_empty() {
        let Ok(permit) = slots.clone().try_acquire_owned() else {
            break;
        };
        let index = queue.iter().position(|(id, _)| id == active).unwrap_or(0);
        let (id, tx) = queue.remove(index).unwrap();
        if tx.send(Slot(Some(permit))).is_ok() {
            admitted.push(id);
        }
    }
    admitted
}

#[derive(Clone)]
pub(super) struct Admission {
    id: String,
    expires: Option<DateTime<Utc>>,
}

impl Admission {
    fn check(&self) -> AppResult<()> {
        if self.expires.is_some_and(|t| t <= Utc::now()) {
            return Err(AppError::auth_required(
                "ExpiredToken",
                &self.id,
                "Session expired",
            ));
        }
        Ok(())
    }

    pub(super) async fn enter(&self) -> AppResult<impl Drop> {
        self.check()?;
        let (tx, rx) = oneshot::channel();
        send(Event::Request(self.id.clone(), tx));
        let slot = rx
            .await
            .map_err(|_| AppError::internal("History scheduler stopped"))?;
        // A queued page may have outlived the session.
        self.check()?;
        Ok(slot)
    }
}

pub(super) fn auth_failure(e: &AppError) -> bool {
    &*e.kind == "auth"
        || matches!(
            &*e.code,
            "ExpiredToken"
                | "ExpiredTokenException"
                | "InvalidToken"
                | "InvalidClientTokenId"
                | "InvalidAccessKeyId"
                | "UnrecognizedClientException"
                | "TokenRefreshRequired"
                | "InvalidSignatureException"
                | "SignatureDoesNotMatch"
        )
}

fn update_progress(app: &AppHandle, id: &str, phase: SyncPhase) {
    let tasks: Vec<_> = PROGRESS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .values()
        .filter(|p| {
            p.key.account_id == id
                && (phase == SyncPhase::Removed
                    || (p.status != phase
                        && matches!(p.status, SyncPhase::Scanning | SyncPhase::Queued)))
        })
        .cloned()
        .collect();
    for mut task in tasks {
        task.publish(app, phase);
    }
}

// An old AWS response cannot pause a session renewed while it was in flight.
async fn pause(pool: &SqlitePool, id: &str, version: Option<&str>) -> Result<(), sqlx::Error> {
    sqlx::query("insert or ignore into history_auth_paused
        select id from aws_accounts where id=?1 and (?2 is null or json_extract(payload, '$.updatedAt')=?2)")
        .bind(id)
        .bind(version)
        .execute(pool)
        .await?;
    Ok(())
}

async fn eligible(pool: &SqlitePool, id: &str, resume: bool) -> bool {
    resume
        || matches!(
            sqlx::query_scalar::<_, i64>(
                "select count(*) from history_auth_paused where account_id=?",
            )
            .bind(id)
            .fetch_one(pool)
            .await,
            Ok(0)
        )
}

async fn run(
    app: AppHandle,
    pool: SqlitePool,
    accounts: Vec<AwsAccount>,
    rx: &mut mpsc::UnboundedReceiver<Event>,
) {
    let (active, _) = watch::channel(String::new());
    let slots = Arc::new(Semaphore::new(LIMIT));
    let mut queue = Queue::new();
    let admit = |queue: &mut Queue| {
        for id in dispatch(queue, &active.borrow(), &slots) {
            update_progress(&app, &id, SyncPhase::Scanning);
        }
    };
    let mut running = HashMap::<String, CancellationToken>::new();
    let mut workers = FuturesUnordered::new();
    let mut initial: VecDeque<_> = accounts.into();
    loop {
        let (account, reset, activate) = if let Some(account) = initial.pop_front() {
            (account, false, false)
        } else {
            let event = tokio::select! {
                biased;
                event = rx.recv() => match event { Some(e) => e, None => return },
                Some((id, version, expired)) = workers.next(), if !workers.is_empty() => {
                    let id: String = id;
                    let version: String = version;
                    if expired {
                        running.remove(&id);
                        update_progress(&app, &id, SyncPhase::Removed);
                        if pause(&pool, &id, Some(&version)).await.is_err() {
                            diagnostics::append_log_line("WARN", "Could not persist history auth pause");
                        }
                    }
                    continue;
                }
            };
            let (id, reset, activate) = match event {
                Event::Request(id, reply) => {
                    queue.push_back((id.clone(), reply));
                    admit(&mut queue);
                    if queue.iter().any(|(waiting, _)| waiting == &id) {
                        update_progress(&app, &id, SyncPhase::Queued);
                    }
                    continue;
                }
                Event::Released => {
                    admit(&mut queue);
                    continue;
                }
                Event::Revoked(id) => {
                    if let Some(cancel) = running.remove(&id) {
                        cancel.cancel();
                    }
                    update_progress(&app, &id, SyncPhase::Removed);
                    let _ = pause(&pool, &id, None).await;
                    continue;
                }
                Event::Activate(id) => (id, false, true),
                Event::Changed(id) => (id, true, false),
            };
            if reset {
                if let Some(cancel) = running.remove(&id) {
                    cancel.cancel();
                }
                update_progress(&app, &id, SyncPhase::Removed);
            }
            let Ok(Some(account)) = repository::get_aws_account(&pool, &id).await else {
                continue;
            };
            (account, reset, activate)
        };
        let id = account.id.clone();
        if account.is_active && *active.borrow() != id {
            active.send_replace(id.clone());
            admit(&mut queue);
        }
        if running.contains_key(&id) {
            continue;
        }
        let resume = account.is_active && (activate || reset);
        if !eligible(&pool, &id, resume).await {
            continue;
        }
        let version = account
            .updated_at
            .to_rfc3339_opts(chrono::SecondsFormat::AutoSi, true);
        let Ok((config, expires)) = crate::aws::auth::history_config(&app, &account).await else {
            let _ = pause(&pool, &id, Some(&version)).await;
            continue;
        };
        if resume {
            let _ = sqlx::query("delete from history_auth_paused where account_id=?")
                .bind(&id)
                .execute(&pool)
                .await;
        }
        let cancel = CancellationToken::new();
        running.insert(id.clone(), cancel.clone());
        let mut worker = AccountSync {
            app: app.clone(),
            pool: pool.clone(),
            // The scheduler owns backoff. No SDK retry should retain a slot.
            client: Client::from_conf(
                aws_sdk_emrcontainers::config::Builder::from(&config)
                    .retry_config(aws_config::retry::RetryConfig::disabled())
                    .timeout_config(
                        aws_config::timeout::TimeoutConfig::builder()
                            .operation_timeout(Duration::from_secs(60))
                            .build(),
                    )
                    .build(),
            ),
            admission: Admission {
                id: id.clone(),
                expires,
            },
            region: account.region,
            active: active.subscribe(),
            clusters: vec![],
        };
        workers.push(async move {
            let expired = tokio::select! {
                biased;
                _ = cancel.cancelled() => false,
                _ = session_expired(expires) => true,
                _ = worker.run() => true,
            };
            (id, version, expired)
        });
    }
}

// Revoke even a worker blocked on a permit, a slow page or a backoff timer.
async fn session_expired(expires: Option<DateTime<Utc>>) {
    let Some(deadline) = expires else {
        return std::future::pending().await;
    };
    while let Ok(remaining) = (deadline - Utc::now()).to_std() {
        tokio::time::sleep(remaining).await;
    }
}

struct AccountSync {
    app: AppHandle,
    pool: SqlitePool,
    admission: Admission,
    region: String,
    client: Client,
    active: watch::Receiver<String>,
    clusters: Vec<Cluster>,
}

struct Cluster {
    sync: JobSync,
    progress: Option<HistoryProgress>,
    retry: Option<Instant>,
    cutoff: Option<i64>,
}

impl AccountSync {
    async fn discover(&mut self) -> AppResult<()> {
        let mut ids = std::collections::BTreeSet::new();
        let mut seen = HashSet::new();
        let mut token = None;
        loop {
            let _slot = self.admission.enter().await?;
            let response = self
                .client
                .list_virtual_clusters()
                .set_next_token(token)
                .send()
                .await
                .map_err(|e| {
                    AppError::aws_for_account_sdk("emr-containers", &self.admission.id, e)
                })?;
            for c in response.virtual_clusters() {
                if c.state().is_some_and(|s| s.as_str() == "RUNNING") {
                    if let Some(id) = c.id() {
                        ids.insert(id.to_owned());
                    }
                }
            }
            token = normalize_pagination_token(response.next_token());
            let Some(next) = &token else { break };
            if !seen.insert(next.clone()) {
                return Err(AppError::validation("Repeated cluster page token"));
            }
        }
        self.clusters.retain_mut(|c| {
            if ids.remove(&c.sync.key.virtual_cluster_id) {
                return true;
            }
            if let Some(p) = &mut c.progress {
                p.publish(&self.app, SyncPhase::Removed);
            }
            false
        });
        for id in ids {
            self.clusters.push(Cluster {
                progress: None,
                retry: None,
                cutoff: None,
                sync: JobSync {
                    app: self.app.clone(),
                    pool: self.pool.clone(),
                    admission: self.admission.clone(),
                    client: self.client.clone(),
                    key: SyncKey {
                        account_id: self.admission.id.clone(),
                        region: self.region.clone(),
                        virtual_cluster_id: id,
                    },
                },
            });
        }
        repository::prune_job_history(&self.pool, Some(&self.admission.id)).await
    }

    async fn run(&mut self) {
        let mut discovery = Instant::now();
        let mut recent = discovery;
        let mut old = discovery;
        let mut was_active = false;
        loop {
            let current = *self.active.borrow_and_update() == self.admission.id;
            // Do not restart discovery on repeated notifications. Promotion still
            // takes effect immediately in the page queue, including during backoff.
            if current && !was_active {
                discovery = Instant::now();
                old = discovery;
            }
            was_active = current;
            let now = Instant::now();
            if self.admission.check().is_err() {
                return;
            }
            let discover = now >= discovery;
            if discover {
                discovery = now + Duration::from_secs(if current { 300 } else { 900 });
                if let Err(e) = self.discover().await {
                    if auth_failure(&e) {
                        return;
                    }
                    discovery = now + OLD_REFRESH_INTERVAL;
                    if e.retryable {
                        tokio::time::sleep(OLD_REFRESH_INTERVAL).await;
                        continue;
                    }
                }
            }
            let newest = discover
                || now >= recent
                || self
                    .clusters
                    .iter()
                    .any(|c| c.retry.is_some_and(|t| t <= now));
            let refresh_old = now >= old;
            if newest {
                recent = now + Duration::from_secs(if current { 15 } else { 300 });
            }
            if refresh_old {
                old = now + Duration::from_secs(if current { 60 } else { 300 });
            }
            let mut throttled = false;
            for phase in [Work::Recent, Work::Old, Work::Plan, Work::History] {
                if (phase == Work::Recent && !newest) || (phase == Work::Old && !refresh_old) {
                    continue;
                }
                for cluster in &mut self.clusters {
                    if cluster.retry.is_some_and(|t| t > Instant::now()) {
                        continue;
                    }
                    if let Err(e) = cluster.step(phase).await {
                        if auth_failure(&e) {
                            return;
                        }
                        diagnostics::log_aws_failure(
                            "emr-containers",
                            "History sync",
                            Some(&self.admission.id),
                            &e.message,
                        );
                        cluster.retry = Some(Instant::now() + OLD_REFRESH_INTERVAL);
                        if let Some(p) = &mut cluster.progress {
                            p.wait(&self.app, OLD_REFRESH_INTERVAL);
                        }
                        if e.retryable {
                            throttled = true;
                            break;
                        }
                    }
                }
                if throttled {
                    break;
                }
            }
            if throttled {
                tokio::time::sleep(OLD_REFRESH_INTERVAL).await;
                continue;
            }
            if self.clusters.iter().all(|c| {
                c.progress
                    .as_ref()
                    .is_none_or(|p| p.status == SyncPhase::Finished)
            }) {
                for c in &mut self.clusters {
                    if let Some(mut p) = c.progress.take() {
                        p.publish(&self.app, SyncPhase::Complete);
                    }
                }
            }
            let busy = self.clusters.iter().any(|c| {
                c.progress.as_ref().is_some_and(|p| p.current.is_some()) && c.retry.is_none()
            });
            let delay = if busy {
                BACKFILL_DELAY
            } else {
                Duration::from_secs(5)
            };
            tokio::select! {
                _ = self.active.changed() => {}
                _ = tokio::time::sleep(delay) => {}
            }
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Work {
    Recent,
    Old,
    Plan,
    History,
}

impl Cluster {
    async fn step(&mut self, phase: Work) -> AppResult<()> {
        let sync = &self.sync;
        let now = Utc::now().timestamp();
        match phase {
            Work::Old => return sync.refresh_old_jobs().await,
            Work::Recent => {
                let coverage = sync.coverage().await?;
                let jobs = sync.active_jobs().await?;
                let window = recent_window(
                    now,
                    &coverage,
                    jobs.iter().filter_map(|j| timestamp(&j.created_at)),
                );
                sync.scan(window, None).await?;
                self.retry = None;
                self.cutoff = Some(now);
                return Ok(());
            }
            Work::Plan if self.progress.is_some() || self.cutoff.is_none() => return Ok(()),
            Work::History
                if self
                    .progress
                    .as_ref()
                    .is_none_or(|p| p.status == SyncPhase::Finished) =>
            {
                return Ok(())
            }
            _ => {}
        }
        self.retry = None;
        let coverage = sync.coverage().await?;
        // A newer refresh during a long backfill may have left another gap.
        // Consume its cutoff only when planning the next fixed round.
        let now = if phase == Work::Plan {
            self.cutoff.take().unwrap_or(now)
        } else {
            now
        };
        let target = self.progress.as_ref().map(|p| p.target).unwrap_or(Window {
            start: now - DAY_SECONDS * repository::JOB_HISTORY_RETENTION_DAYS,
            end: now,
        });
        let gap = newest_gap(target, &coverage);
        if gap.is_none() && self.progress.is_none() {
            return Ok(());
        }
        let p = self.progress.get_or_insert_with(|| HistoryProgress {
            key: sync.key.clone(),
            target,
            coverage: vec![],
            pending_seconds: missing_seconds(target, &coverage),
            current: None,
            processed: 0,
            started_at: Utc::now().timestamp_millis(),
            retry_at: None,
            status: SyncPhase::Scanning,
            revision: 0,
        });
        p.coverage = coverage;
        p.current = gap;
        if let Some(window) = gap {
            p.publish(&sync.app, SyncPhase::Scanning);
            if phase == Work::Plan {
                return Ok(());
            }
            sync.scan(window, Some(p)).await?;
            p.coverage = sync.coverage().await?;
            p.current = newest_gap(target, &p.coverage);
            if p.current.is_some() {
                p.publish(&sync.app, SyncPhase::Scanning);
            }
        }
        if p.current.is_none() && p.status != SyncPhase::Finished {
            p.publish(&sync.app, SyncPhase::Finished);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn activation_promotes_last_selected_account_without_exceeding_limit() {
        let slots = Arc::new(Semaphore::new(LIMIT));
        let mut queue = Queue::new();
        let mut receivers = Vec::new();
        for id in ["a", "b", "c", "d", "e"] {
            let (tx, rx) = oneshot::channel();
            queue.push_back((id.into(), tx));
            receivers.push(rx);
        }
        dispatch(&mut queue, "a", &slots);
        assert_eq!(slots.available_permits(), 0);
        assert_eq!(queue.len(), 2);
        dispatch(&mut queue, "d", &slots);
        dispatch(&mut queue, "e", &slots);
        assert!(receivers[4].try_recv().is_err());
        drop(receivers[1].try_recv().unwrap());
        dispatch(&mut queue, "e", &slots);
        let active = receivers[4].try_recv().unwrap();
        assert!(receivers[3].try_recv().is_err());
        drop(active);
        dispatch(&mut queue, "e", &slots);
        assert!(receivers[3].try_recv().is_ok());
        assert!(queue.is_empty());
    }

    #[test]
    fn dropped_requests_do_not_block_the_next_account() {
        let slots = Arc::new(Semaphore::new(1));
        let (tx, rx) = oneshot::channel();
        drop(rx);
        let (next, mut response) = oneshot::channel();
        let mut queue = Queue::from([("expired".into(), tx), ("ready".into(), next)]);
        dispatch(&mut queue, "expired", &slots);
        assert!(response.try_recv().is_ok());
        assert!(queue.is_empty());
    }

    #[tokio::test]
    async fn expiry_is_terminal_even_when_provider_marks_it_retryable() {
        let account = Admission {
            id: "a".into(),
            expires: Some(Utc::now() - chrono::Duration::seconds(1)),
        };
        let Err(e) = account.enter().await else {
            panic!("expired session was admitted")
        };
        assert!(auth_failure(&e));
        let mut error = AppError::aws("emr-containers", "test");
        error.retryable = true;
        for code in [
            "ExpiredTokenException",
            "InvalidClientTokenId",
            "UnrecognizedClientException",
        ] {
            error.code = code.into();
            assert!(auth_failure(&error));
        }
        for code in [
            "ThrottlingException",
            "AccessDeniedException",
            "AwsSdkError",
        ] {
            error.code = code.into();
            assert!(!auth_failure(&error));
        }
    }

    #[tokio::test]
    async fn expiry_releases_a_stalled_page_and_queued_account_can_proceed() {
        let slots = Arc::new(Semaphore::new(1));
        let (tx, rx) = oneshot::channel();
        let (next, mut ready) = oneshot::channel();
        let mut queue = Queue::from([("a".into(), tx), ("b".into(), next)]);
        assert_eq!(dispatch(&mut queue, "a", &slots), ["a"]);
        let slot = rx.await.unwrap();
        let stalled = async move {
            let _slot = slot;
            std::future::pending::<()>().await;
        };
        tokio::select! {
            _ = session_expired(Some(Utc::now())) => {},
            _ = stalled => panic!("page must not complete"),
        }
        assert_eq!(dispatch(&mut queue, "b", &slots), ["b"]);
        assert!(ready.try_recv().is_ok());
    }

    fn profile(id: &str, active: bool) -> AwsAccount {
        serde_json::from_value(serde_json::json!({
            "id":id,"name":id,"region":"us-east-1","accessKeyIdMasked":"",
            "isActive":active,"authMethod":"mfaSession","createdAt":Utc::now(),"updatedAt":Utc::now()
        })).unwrap()
    }

    #[tokio::test]
    async fn late_login_cannot_undo_switch_or_resurrect_deleted_account() {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        repository::migrate(&pool).await.unwrap();
        let mut a = profile("a", true);
        repository::upsert_aws_account(&pool, &a).await.unwrap();
        repository::upsert_aws_account(&pool, &profile("b", false))
            .await
            .unwrap();
        pause(&pool, "a", None).await.unwrap();
        for id in ["b", "a", "b", "a", "b"] {
            repository::set_active_aws_account(&pool, id).await.unwrap();
        }
        pause(&pool, "a", None).await.unwrap();
        let old_version = a
            .updated_at
            .to_rfc3339_opts(chrono::SecondsFormat::AutoSi, true);
        a.updated_at += chrono::Duration::seconds(1);
        a.session_expires_at = Some(Utc::now() + chrono::Duration::hours(1));
        repository::save_account_session(&pool, &mut a)
            .await
            .unwrap();
        assert!(!a.is_active);
        assert!(!eligible(&pool, "a", false).await);
        let accounts = repository::list_aws_accounts(&pool).await.unwrap();
        assert_eq!(
            accounts
                .iter()
                .filter(|a| a.is_active)
                .map(|a| a.id.as_str())
                .collect::<Vec<_>>(),
            ["b"]
        );
        repository::set_active_aws_account(&pool, "a")
            .await
            .unwrap();
        assert!(eligible(&pool, "a", false).await);
        pause(&pool, "a", None).await.unwrap();
        repository::save_account_session(&pool, &mut a)
            .await
            .unwrap();
        assert!(eligible(&pool, "a", false).await);
        pause(&pool, "a", Some(&old_version)).await.unwrap();
        assert!(eligible(&pool, "a", false).await);
        let current_version = a
            .updated_at
            .to_rfc3339_opts(chrono::SecondsFormat::AutoSi, true);
        pause(&pool, "a", Some(&current_version)).await.unwrap();
        assert!(!eligible(&pool, "a", false).await);
        repository::delete_aws_account(&pool, "a").await.unwrap();
        assert!(repository::save_account_session(&pool, &mut a)
            .await
            .is_err());
        assert!(repository::get_aws_account(&pool, "a")
            .await
            .unwrap()
            .is_none());
    }

    #[tokio::test]
    async fn restart_keeps_auth_pause_and_recovers_only_uncommitted_windows() {
        let dir = tempfile::tempdir().unwrap();
        let options = sqlx::sqlite::SqliteConnectOptions::new()
            .filename(dir.path().join("history.sqlite"))
            .create_if_missing(true);
        let pool = SqlitePool::connect_with(options.clone()).await.unwrap();
        repository::migrate(&pool).await.unwrap();
        sqlx::query("insert into aws_accounts(id,name,region,payload) values ('a','a','r','{}'),('b','b','r','{}')").execute(&pool).await.unwrap();
        pause(&pool, "a", None).await.unwrap();
        repository::record_job_run_coverage(&pool, "a", "r", "vc", 0, 100)
            .await
            .unwrap();
        repository::record_job_run_coverage(&pool, "a", "r", "vc", 200, 300)
            .await
            .unwrap();
        let first: JobRunSummary = serde_json::from_value(serde_json::json!({
            "id":"first","accountId":"a","region":"r","virtualClusterId":"vc",
            "createdAt":"1970-01-01T00:02:00Z","name":"etl","state":"RUNNING"
        }))
        .unwrap();
        assert!(repository::upsert_job_history(&pool, &first).await.unwrap());
        // Simulate a loss of the uncommitted middle window after some pages landed.
        let mut tx = pool.begin().await.unwrap();
        sqlx::query("insert into job_run_coverage values ('a','r','vc',100,200)")
            .execute(&mut *tx)
            .await
            .unwrap();
        drop(tx);
        pool.close().await;
        let pool = SqlitePool::connect_with(options.clone()).await.unwrap();
        repository::migrate(&pool).await.unwrap();
        assert!(!eligible(&pool, "a", false).await);
        assert!(eligible(&pool, "b", false).await);
        assert!(eligible(&pool, "a", true).await);
        repository::set_active_aws_account(&pool, "a")
            .await
            .unwrap();
        // Stop before the scheduler receives the activation notification.
        pool.close().await;
        let pool = SqlitePool::connect_with(options).await.unwrap();
        assert!(eligible(&pool, "a", false).await);
        let target = Window { start: 0, end: 350 };
        let ranges = repository::job_run_coverage(&pool, "a", "r", "vc")
            .await
            .unwrap();
        assert_eq!(
            newest_gap(target, &ranges),
            Some(Window {
                start: 300,
                end: 350
            })
        );
        repository::record_job_run_coverage(&pool, "a", "r", "vc", 300, 350)
            .await
            .unwrap();
        let ranges = repository::job_run_coverage(&pool, "a", "r", "vc")
            .await
            .unwrap();
        assert_eq!(
            newest_gap(target, &ranges),
            Some(Window {
                start: 100,
                end: 200
            })
        );
        assert!(!repository::upsert_job_history(&pool, &first).await.unwrap());
        let mut second = first.clone();
        second.id = "second".into();
        assert!(repository::upsert_job_history(&pool, &second)
            .await
            .unwrap());
        repository::record_job_run_coverage(&pool, "a", "r", "vc", 100, 200)
            .await
            .unwrap();
        let ranges = repository::job_run_coverage(&pool, "a", "r", "vc")
            .await
            .unwrap();
        assert_eq!(newest_gap(target, &ranges), None);
        assert_eq!(
            sqlx::query_scalar::<_, i64>("select count(*) from job_history")
                .fetch_one(&pool)
                .await
                .unwrap(),
            2
        );
        assert!(repository::job_run_coverage(&pool, "b", "r", "vc")
            .await
            .unwrap()
            .is_empty());
        pool.close().await;
    }
}
