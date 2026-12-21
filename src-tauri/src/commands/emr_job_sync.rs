use super::emr::{fetch_job_run, map_job_run, normalize_pagination_token};
use crate::aws::runtime::AwsRuntime;
use crate::db::repository;
use crate::diagnostics;
use crate::error::{AppError, AppResult};
use crate::models::JobRunSummary;
use aws_sdk_emrcontainers::Client;
use chrono::{DateTime, Utc};
use futures_util::{stream, StreamExt};
use sqlx::SqlitePool;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex as AsyncMutex;

const DISCOVERY_OVERLAP_SECONDS: i64 = 10 * 60;
const RECENT_JOB_SECONDS: i64 = 60 * 60;
const DAY_SECONDS: i64 = 24 * 60 * 60;
const MAX_PAGES_PER_WINDOW: usize = 100;
const OLD_REFRESH_INTERVAL: Duration = Duration::from_secs(60);
const BACKFILL_DELAY: Duration = Duration::from_millis(250);
const JOB_RUNS_CHANGED: &str = "job-runs-changed";

static SCOPES: LazyLock<Mutex<HashMap<SyncKey, Arc<AsyncMutex<SyncState>>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

#[derive(Clone, Debug, Eq, Hash, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SyncKey {
    account_id: String,
    region: String,
    virtual_cluster_id: String,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize)]
struct Window {
    start: i64,
    end: i64,
}

#[derive(Default)]
struct SyncState {
    // A pending range also indicates that this scope already has a background worker.
    pending: Option<Window>,
    last_old_refresh: Option<Instant>,
}

// Only expose time ranges and counters, never AWS responses or job contents.
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryProgress {
    #[serde(flatten)]
    key: SyncKey,
    target: Window,
    coverage: Vec<(i64, i64)>,
    // Only windows committed by this worker, excluding cached history and foreground refreshes.
    completed: Vec<Window>,
    current: Option<Window>,
    processed: usize,
    started_at: i64,
    retry_at: Option<i64>,
    status: SyncPhase,
    revision: u64,
}

#[derive(Clone, Copy, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
enum SyncPhase {
    Scanning,
    Waiting,
    Failed,
    Complete,
}

static PROGRESS: LazyLock<Mutex<HashMap<SyncKey, HistoryProgress>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

#[tauri::command]
pub fn list_history_sync_progress() -> Vec<HistoryProgress> {
    PROGRESS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .values()
        .cloned()
        .collect()
}

impl HistoryProgress {
    fn publish(&mut self, app: &AppHandle, phase: SyncPhase) {
        static REVISION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
        self.revision = REVISION.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        self.status = phase;
        if phase != SyncPhase::Waiting {
            self.retry_at = None;
        }
        {
            let mut entries = PROGRESS.lock().unwrap_or_else(|e| e.into_inner());
            if phase == SyncPhase::Complete {
                entries.remove(&self.key);
            } else {
                entries.insert(self.key.clone(), self.clone());
            }
        }
        let _ = app.emit("job-history-sync-progress", &*self);
    }

    fn wait(&mut self, app: &AppHandle, delay: Duration) {
        self.retry_at = Some(Utc::now().timestamp_millis() + delay.as_millis() as i64);
        self.publish(app, SyncPhase::Waiting);
    }
}

struct JobSync {
    app: AppHandle,
    key: SyncKey,
    client: Client,
    pool: SqlitePool,
    max_results: Option<i32>,
}

pub(super) async fn sync(
    app: AppHandle,
    runtime: AwsRuntime,
    virtual_cluster_id: String,
    created_after_days: Option<i32>,
    max_results: Option<i32>,
) -> AppResult<usize> {
    let key = SyncKey {
        account_id: runtime.account.id,
        region: runtime.account.region,
        virtual_cluster_id,
    };
    let state = SCOPES
        .lock()
        .map_err(|_| AppError::storage("Could not lock job run sync scopes."))?
        .entry(key.clone())
        .or_default()
        .clone();
    let sync = JobSync {
        app,
        key,
        client: Client::new(&runtime.config),
        pool: repository::pool().await?,
        max_results,
    };
    let mut guard = state.lock().await;
    let now = Utc::now().timestamp();
    let coverage = sync.coverage().await?;
    let active = sync.active_jobs().await?;
    let recent = recent_window(
        now,
        &coverage,
        active.iter().filter_map(|job| timestamp(&job.created_at)),
    );
    let count = sync.scan(recent, None).await?;
    repository::prune_job_history(&sync.pool, Some(&sync.key.account_id)).await?;

    let days = created_after_days
        .filter(|days| *days > 0)
        .map(i64::from)
        .unwrap_or(repository::JOB_HISTORY_RETENTION_DAYS)
        .min(repository::JOB_HISTORY_RETENTION_DAYS);
    let requested = Window {
        start: now - days * DAY_SECONDS,
        end: now,
    };
    let start_worker = guard.pending.is_none();
    guard.pending = Some(match guard.pending {
        Some(pending) => Window {
            start: pending.start.min(requested.start),
            end: pending.end.max(requested.end),
        },
        None => requested,
    });
    drop(guard);

    if start_worker {
        tauri::async_runtime::spawn(sync.run_background(state));
    }
    Ok(count)
}

fn timestamp(value: &str) -> Option<i64> {
    DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|value| value.timestamp())
}

fn recent_window(now: i64, coverage: &[(i64, i64)], active: impl Iterator<Item = i64>) -> Window {
    let floor = now - RECENT_JOB_SECONDS;
    let discovery_start = coverage
        .iter()
        .find(|&&(start, _)| start < now)
        .map_or(floor, |&(_, end)| {
            (end.min(now) - DISCOVERY_OVERLAP_SECONDS).max(floor)
        });
    let start = active
        .filter(|&created| (floor..now).contains(&created))
        .fold(discovery_start, i64::min);
    Window { start, end: now }
}

fn newest_gap(target: Window, coverage: &[(i64, i64)]) -> Option<Window> {
    let mut end = target.end;
    for &(start, covered_end) in coverage {
        if start >= end {
            continue;
        }
        if covered_end < end {
            return Some(Window {
                start: target.start.max(covered_end).max(end - DAY_SECONDS),
                end,
            });
        }
        end = start;
        if end <= target.start {
            return None;
        }
    }
    (target.start < end).then(|| Window {
        start: target.start.max(end - DAY_SECONDS),
        end,
    })
}

impl JobSync {
    async fn coverage(&self) -> AppResult<Vec<(i64, i64)>> {
        repository::job_run_coverage(
            &self.pool,
            &self.key.account_id,
            &self.key.region,
            &self.key.virtual_cluster_id,
        )
        .await
    }

    async fn active_jobs(&self) -> AppResult<Vec<JobRunSummary>> {
        repository::list_active_job_runs(
            &self.pool,
            &self.key.account_id,
            &self.key.region,
            &self.key.virtual_cluster_id,
        )
        .await
    }

    fn notify(&self) {
        let _ = self.app.emit(JOB_RUNS_CHANGED, &self.key);
    }

    async fn run_background(self, state: Arc<AsyncMutex<SyncState>>) {
        let mut progress = HistoryProgress {
            key: self.key.clone(),
            target: Window { start: 0, end: 0 },
            coverage: vec![],
            completed: vec![],
            current: None,
            processed: 0,
            started_at: Utc::now().timestamp_millis(),
            retry_at: None,
            status: SyncPhase::Scanning,
            revision: 0,
        };
        let mut retries = 0;
        loop {
            tokio::time::sleep(BACKFILL_DELAY).await;
            let mut guard = state.lock().await;
            let Some(target) = guard.pending else { return };
            progress.target = target;
            let coverage = self.coverage().await;
            if let Ok(ranges) = &coverage {
                progress.coverage.clone_from(ranges);
                progress.current = newest_gap(target, ranges);
                if progress.current.is_some() {
                    progress.publish(&self.app, SyncPhase::Scanning);
                }
            }
            if guard
                .last_old_refresh
                .is_none_or(|last| last.elapsed() >= OLD_REFRESH_INTERVAL)
            {
                guard.last_old_refresh = Some(Instant::now());
                drop(guard);
                if let Err(error) = self.refresh_old_jobs().await {
                    diagnostics::log_aws_failure(
                        "emr-containers",
                        "DescribeJobRun",
                        Some(&self.key.account_id),
                        &error.message,
                    );
                    if error.retryable {
                        if progress.current.is_some() {
                            progress.wait(&self.app, OLD_REFRESH_INTERVAL);
                        }
                        tokio::time::sleep(OLD_REFRESH_INTERVAL).await;
                    }
                }
                guard = state.lock().await;
                if progress.retry_at.is_some() {
                    progress.publish(&self.app, SyncPhase::Scanning);
                }
            }
            // A foreground refresh may have extended the requested range while unlocked.
            if guard.pending != Some(target) {
                continue;
            }
            let result = match coverage {
                Ok(_) => match progress.current {
                    Some(gap) => {
                        drop(guard);
                        self.scan(gap, Some(&mut progress)).await
                    }
                    None => {
                        guard.pending = None;
                        // A previously failed window can be filled by a foreground refresh.
                        let resolved_failure = PROGRESS
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .get(&self.key)
                            .is_some_and(|previous| {
                                newest_gap(previous.target, &progress.coverage).is_none()
                            });
                        if progress.revision != 0 || resolved_failure {
                            progress.publish(&self.app, SyncPhase::Complete);
                        }
                        return;
                    }
                },
                Err(error) => {
                    drop(guard);
                    Err(error)
                }
            };
            match result {
                Ok(_) => retries = 0,
                Err(error) => {
                    diagnostics::log_aws_failure(
                        "emr-containers",
                        "Job history backfill",
                        Some(&self.key.account_id),
                        &error.message,
                    );
                    if retries == 3 {
                        let mut guard = state.lock().await;
                        guard.pending = None;
                        progress.publish(&self.app, SyncPhase::Failed);
                        return;
                    }
                    retries += 1;
                    let delay = if error.retryable {
                        OLD_REFRESH_INTERVAL
                    } else {
                        Duration::from_secs(5)
                    };
                    progress.wait(&self.app, delay);
                    tokio::time::sleep(delay).await;
                }
            }
        }
    }

    async fn refresh_old_jobs(&self) -> AppResult<()> {
        let recent_floor = Utc::now().timestamp() - RECENT_JOB_SECONDS;
        let old =
            self.active_jobs().await?.into_iter().filter(|job| {
                timestamp(&job.created_at).is_none_or(|created| created < recent_floor)
            });
        let mut responses = stream::iter(old.map(|job| async move {
            fetch_job_run(
                &self.client,
                &job.id,
                &self.key.virtual_cluster_id,
                &self.key.account_id,
                &self.key.region,
            )
            .await
        }))
        .buffer_unordered(3);

        let mut changed = false;
        let mut failure = None;
        while let Some(result) = responses.next().await {
            match result {
                Ok(job) => changed |= repository::upsert_job_history(&self.pool, &job).await?,
                Err(error) if error.retryable => {
                    failure = Some(error);
                    break;
                }
                Err(error) => diagnostics::log_aws_failure(
                    "emr-containers",
                    "DescribeJobRun",
                    Some(&self.key.account_id),
                    &error.message,
                ),
            }
        }
        if changed {
            self.notify();
        }
        failure.map_or(Ok(()), Err)
    }

    async fn scan(
        &self,
        window: Window,
        mut progress: Option<&mut HistoryProgress>,
    ) -> AppResult<usize> {
        let mut remaining = vec![window];
        let mut count = 0;
        while let Some(window) = remaining.pop() {
            let (written, complete) = self.scan_pages(window, progress.as_deref_mut()).await?;
            count += written;
            if complete {
                repository::record_job_run_coverage(
                    &self.pool,
                    &self.key.account_id,
                    &self.key.region,
                    &self.key.virtual_cluster_id,
                    window.start,
                    window.end,
                )
                .await?;
                if let Some(report) = progress.as_deref_mut() {
                    // Keep both counters consistent even if a dense window was split and
                    // the next page fails before the worker reloads SQLite coverage.
                    report.completed.push(window);
                    report.coverage.push((window.start, window.end));
                }
            } else if window.end - window.start > 1 {
                // Keep the same fixed bounds on each page. Split dense windows newest first.
                let mid = window.start + (window.end - window.start) / 2;
                remaining.push(Window {
                    start: window.start,
                    end: mid,
                });
                remaining.push(Window {
                    start: mid,
                    end: window.end,
                });
            } else {
                return Err(AppError::validation(
                    "ListJobRuns pagination could not complete a one-second window.",
                ));
            }
        }
        Ok(count)
    }

    async fn scan_pages(
        &self,
        window: Window,
        mut progress: Option<&mut HistoryProgress>,
    ) -> AppResult<(usize, bool)> {
        use aws_smithy_types::DateTime as AwsDateTime;

        let mut written = 0;
        let mut next_token = None;
        let mut seen_tokens = HashSet::new();
        for _ in 0..MAX_PAGES_PER_WINDOW {
            let response = self
                .client
                .list_job_runs()
                .virtual_cluster_id(&self.key.virtual_cluster_id)
                // Include jobs at the lower boundary even when AWS treats the filter as exclusive.
                .created_after(AwsDateTime::from_secs(window.start - 1))
                .created_before(AwsDateTime::from_secs(window.end))
                .set_next_token(next_token)
                .set_max_results(self.max_results)
                .send()
                .await
                .map_err(|error| {
                    let error = AppError::aws_for_account_sdk(
                        "emr-containers",
                        self.key.account_id.clone(),
                        error,
                    );
                    diagnostics::log_aws_failure(
                        "emr-containers",
                        "ListJobRuns",
                        Some(&self.key.account_id),
                        &error.message,
                    );
                    error
                })?;
            let before = written;
            for job in response.job_runs() {
                let job = map_job_run(
                    job,
                    Some(self.key.account_id.clone()),
                    Some(self.key.region.clone()),
                );
                written += usize::from(repository::upsert_job_history(&self.pool, &job).await?);
            }
            if let Some(report) = progress.as_deref_mut() {
                report.processed += response.job_runs().len();
                report.current = Some(window);
                report.publish(&self.app, SyncPhase::Scanning);
            }
            if written > before {
                self.notify();
            }
            next_token = normalize_pagination_token(response.next_token());
            match &next_token {
                None => return Ok((written, true)),
                Some(token) if !seen_tokens.insert(token.clone()) => break,
                Some(_) => {}
            }
        }
        Ok((written, false))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn progress_payload_keeps_scope_and_time_units_for_the_frontend() {
        let progress = HistoryProgress {
            key: SyncKey {
                account_id: "profile".into(),
                region: "eu-west-1".into(),
                virtual_cluster_id: "vc".into(),
            },
            target: Window {
                start: 100,
                end: 200,
            },
            coverage: vec![(120, 200)],
            completed: vec![Window {
                start: 120,
                end: 140,
            }],
            current: Some(Window {
                start: 100,
                end: 120,
            }),
            processed: 42,
            started_at: 200_000,
            retry_at: Some(260_000),
            status: SyncPhase::Waiting,
            revision: 4,
        };
        let payload = serde_json::to_value(progress).unwrap();
        assert_eq!(payload["accountId"], "profile");
        assert_eq!(payload["virtualClusterId"], "vc");
        assert_eq!(payload["region"], "eu-west-1");
        assert_eq!(payload["status"], "waiting");
        assert_eq!(payload["retryAt"], 260_000);
        assert_eq!(payload["startedAt"], 200_000);
        assert_eq!(payload["coverage"][0][0], 120);
        assert_eq!(payload["completed"][0]["end"], 140);
        assert_eq!(payload["target"]["end"], 200);
    }

    #[test]
    fn reopening_after_a_day_prioritizes_recent_jobs_and_leaves_a_gap() {
        let now = 10 * DAY_SECONDS;
        let yesterday = now - DAY_SECONDS;
        let coverage = [(now - 2 * DAY_SECONDS, yesterday)];
        let recent = recent_window(now, &coverage, [yesterday - 30].into_iter());
        assert_eq!(
            recent,
            Window {
                start: now - RECENT_JOB_SECONDS,
                end: now
            }
        );
        assert_eq!(
            newest_gap(
                Window {
                    start: now - 2 * DAY_SECONDS,
                    end: now
                },
                &[(recent.start, now), coverage[0]]
            ),
            Some(Window {
                start: yesterday,
                end: recent.start
            })
        );
    }

    #[test]
    fn recent_active_jobs_widen_the_overlap_but_old_jobs_do_not() {
        let now = 10 * DAY_SECONDS;
        let coverage = [(now - DAY_SECONDS, now - 15)];
        assert_eq!(
            recent_window(
                now,
                &coverage,
                [now - 2 * RECENT_JOB_SECONDS, now - 1800].into_iter()
            )
            .start,
            now - 1800
        );
        assert_eq!(
            recent_window(now, &coverage, [now - 2 * RECENT_JOB_SECONDS].into_iter()).start,
            now - 15 - DISCOVERY_OVERLAP_SECONDS
        );
    }
}
