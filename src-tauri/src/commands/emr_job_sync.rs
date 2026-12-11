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

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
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
    let count = sync.scan(recent).await?;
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
        let mut retries = 0;
        loop {
            tokio::time::sleep(BACKFILL_DELAY).await;
            let mut guard = state.lock().await;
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
                        tokio::time::sleep(OLD_REFRESH_INTERVAL).await;
                    }
                }
                guard = state.lock().await;
            }
            let Some(target) = guard.pending else { return };
            let result = match self.coverage().await {
                Ok(coverage) => match newest_gap(target, &coverage) {
                    Some(gap) => {
                        // A foreground refresh can start while an older window is being paginated.
                        drop(guard);
                        self.scan(gap).await
                    }
                    None => {
                        guard.pending = None;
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
                        state.lock().await.pending = None;
                        return;
                    }
                    retries += 1;
                    let delay = if error.retryable {
                        OLD_REFRESH_INTERVAL
                    } else {
                        Duration::from_secs(5)
                    };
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

    async fn scan(&self, window: Window) -> AppResult<usize> {
        let mut remaining = vec![window];
        let mut count = 0;
        while let Some(window) = remaining.pop() {
            let (written, complete) = self.scan_pages(window).await?;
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

    async fn scan_pages(&self, window: Window) -> AppResult<(usize, bool)> {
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
