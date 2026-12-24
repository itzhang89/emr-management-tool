use super::emr::{fetch_job_run, map_job_run, normalize_pagination_token};
mod scheduler;
use crate::db::repository;
use crate::diagnostics;
use crate::error::{AppError, AppResult};
use crate::models::JobRunSummary;
use aws_sdk_emrcontainers::Client;
use chrono::{DateTime, Utc};
use scheduler::Admission;
pub(crate) use scheduler::{activated, changed, revoked, start};

use sqlx::SqlitePool;
use std::collections::{HashMap, HashSet};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const DISCOVERY_OVERLAP_SECONDS: i64 = 10 * 60;
const RECENT_JOB_SECONDS: i64 = 60 * 60;
const DAY_SECONDS: i64 = 24 * 60 * 60;
const MAX_PAGES_PER_WINDOW: usize = 100;
const OLD_REFRESH_INTERVAL: Duration = Duration::from_secs(60);
const BACKFILL_DELAY: Duration = Duration::from_millis(250);
const JOB_RUNS_CHANGED: &str = "job-runs-changed";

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

// Only expose time ranges and counters, never AWS responses or job contents.
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryProgress {
    #[serde(flatten)]
    key: SyncKey,
    target: Window,
    coverage: Vec<(i64, i64)>,
    // Fixed for this round even when a recent scan fills part of the gap.
    pending_seconds: i64,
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
    Queued,
    Finished,
    Removed,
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
            if matches!(phase, SyncPhase::Complete | SyncPhase::Removed) {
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
    admission: Admission,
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

fn missing_seconds(target: Window, coverage: &[(i64, i64)]) -> i64 {
    let covered: i64 = coverage
        .iter()
        .map(|&(start, end)| (target.end.min(end) - target.start.max(start)).max(0))
        .sum();
    (target.end - target.start - covered).max(0)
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

    async fn refresh_old_jobs(&self) -> AppResult<()> {
        let floor = Utc::now().timestamp() - RECENT_JOB_SECONDS;
        for job in self.active_jobs().await? {
            if timestamp(&job.created_at).is_some_and(|created| created >= floor) {
                continue;
            }
            let _slot = self.admission.enter().await?;
            match fetch_job_run(
                &self.client,
                &job.id,
                &self.key.virtual_cluster_id,
                &self.key.account_id,
                &self.key.region,
            )
            .await
            {
                Ok(job) => {
                    if repository::upsert_job_history(&self.pool, &job).await? {
                        self.notify();
                    }
                }
                Err(e) if scheduler::auth_failure(&e) || e.retryable => return Err(e),
                Err(e) => diagnostics::log_aws_failure(
                    "emr-containers",
                    "DescribeJobRun",
                    Some(&self.key.account_id),
                    &e.message,
                ),
            }
        }
        Ok(())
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
                    // Each committed subwindow was disjoint from the original coverage.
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
            let _slot = self.admission.enter().await?;
            let response = self
                .client
                .list_job_runs()
                .virtual_cluster_id(&self.key.virtual_cluster_id)
                // Include jobs at the lower boundary even when AWS treats the filter as exclusive.
                .created_after(AwsDateTime::from_secs(window.start - 1))
                .created_before(AwsDateTime::from_secs(window.end))
                .set_next_token(next_token)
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
            pending_seconds: 40,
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
        assert_eq!(payload["pendingSeconds"], 40);
        assert_eq!(payload["target"]["end"], 200);
    }

    #[test]
    fn initial_work_excludes_cached_time_outside_the_target() {
        let target = Window {
            start: 100,
            end: 200,
        };
        assert_eq!(
            missing_seconds(target, &[(180, 300), (130, 150), (10, 120)]),
            40
        );
        assert_eq!(missing_seconds(target, &[(0, 300)]), 0);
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
