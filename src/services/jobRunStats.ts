import {
  addDays,
  eachDayOfInterval,
  format,
  startOfDay,
  subDays
} from "date-fns";
import { jobGroupName, jobTitleKey } from "@/services/aiAnalyzeJob";
import type { DashboardJobRun } from "@/types/domain";

export type StatsRangeDays = 7 | 15 | 30;

export interface JobCountBucket {
  start: number;
  success: number;
  failed: number;
}

export interface DailyJobCount extends JobCountBucket {
  /** Local calendar date key yyyy-MM-dd */
  date: string;
}

export interface HourlyJobCount extends JobCountBucket {
  end: number;
  active: number;
  cancelled: number;
  total: number;
}

export interface JobStatsWindow {
  from: number;
  /** Inclusive, matching the job history filter. */
  to: number;
}

export interface DashboardView {
  rangeDays: StatsRangeDays;
  selectedDate?: string;
  series: "both" | "success" | "failed";
}

export type DashboardHistoryQuery = {
  virtualClusterId: string;
  window: JobStatsWindow;
} & ({
  bucket: "hour" | "day";
  view: DashboardView;
  name?: never;
  allStatesSince?: never;
} | {
  bucket?: never;
  view?: never;
  name: string;
  /** Name links include every state and at least the most recent ranked failure. */
  allStatesSince?: number;
});

interface FailedJobCount {
  latest: DashboardJobRun;
  lastFailure: number;
  name: string;
  count: number;
  total: number;
}

export type DashboardHistoryIntent = DashboardHistoryQuery & { accountId: string };

export const STATS_RANGE_OPTIONS: StatsRangeDays[] = [7, 15, 30];

export const FAILED_JOB_RANKING_LIMIT = 20;
const HOUR_MS = 60 * 60 * 1000;

export function toLocalDateKey(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

export function parseLocalDateKey(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return startOfDay(new Date(year, month - 1, day));
}

export function rangeStartDate(now: Date, rangeDays: StatsRangeDays): Date {
  return startOfDay(subDays(now, rangeDays - 1));
}

export function recentJobStatsWindow(now: Date, date?: string): JobStatsWindow {
  if (!date) {
    // Subtract elapsed time to preserve both occurrences of a repeated local hour.
    const hour = now.getTime() - (now.getMinutes() * 60 + now.getSeconds()) * 1000 - now.getMilliseconds();
    return { from: hour - 23 * HOUR_MS, to: now.getTime() };
  }
  const start = parseLocalDateKey(date);
  return { from: start.getTime(), to: addDays(start, 1).getTime() - 1 };
}

function isTerminalSuccessOrFailed(job: DashboardJobRun): job is DashboardJobRun & {
  state: "COMPLETED" | "FAILED";
} {
  return job.state === "COMPLETED" || job.state === "FAILED";
}

function calendarDayNumber(date: Date): number {
  return date.getFullYear() * 10_000 + date.getMonth() * 100 + date.getDate();
}

export function aggregateDailyJobCounts(
  jobs: DashboardJobRun[],
  now: Date,
  rangeDays: StatsRangeDays
): DailyJobCount[] {
  const start = rangeStartDate(now, rangeDays);
  const end = startOfDay(now);
  const days = eachDayOfInterval({ start, end });
  const buckets = new Map<number, DailyJobCount>();
  for (const day of days) {
    buckets.set(calendarDayNumber(day), { date: toLocalDateKey(day), start: day.getTime(), success: 0, failed: 0 });
  }

  for (const job of jobs) {
    if (!isTerminalSuccessOrFailed(job)) continue;
    const bucket = buckets.get(calendarDayNumber(new Date(job.createdAt)));
    if (!bucket) continue;
    if (job.state === "COMPLETED") bucket.success += 1;
    else bucket.failed += 1;
  }

  return [...buckets.values()];
}

export function historyBucketWindow(start: number, bucket: "hour" | "day"): JobStatsWindow {
  // The local history query includes both endpoints. Keep the current hour open for new runs.
  const end = bucket === "hour" ? start + HOUR_MS : addDays(new Date(start), 1).getTime();
  return { from: start, to: end - 1 };
}

export function aggregateHourlyJobCounts(
  jobs: DashboardJobRun[],
  { from, to }: JobStatsWindow
): HourlyJobCount[] {
  const buckets = Array.from({ length: Math.ceil((to - from + 1) / HOUR_MS) }, (_, index) => ({
    start: from + index * HOUR_MS,
    end: Math.min(from + (index + 1) * HOUR_MS, to + 1),
    success: 0,
    failed: 0,
    active: 0,
    cancelled: 0,
    total: 0
  }));

  for (const job of jobs) {
    const created = Date.parse(job.createdAt);
    if (!Number.isFinite(created) || created < from || created > to) continue;
    const index = Math.min(Math.floor((created - from) / HOUR_MS), buckets.length - 1);
    const bucket = buckets[index];
    if (job.state === "COMPLETED") bucket.success += 1;
    else if (job.state === "FAILED") bucket.failed += 1;
    else if (job.state === "CANCEL_PENDING" || job.state === "CANCELLED") bucket.cancelled += 1;
    else bucket.active += 1;
    bucket.total += 1;
  }

  return buckets;
}

export function rankFailedJobs(
  jobs: DashboardJobRun[],
  { from, to }: JobStatsWindow,
  now = Date.now()
): FailedJobCount[] {
  // A later retry can be outside the selected day. Track it without counting it.
  const groups = new Map<string, FailedJobCount>();
  for (const job of jobs) {
    const created = Date.parse(job.createdAt);
    if (!Number.isFinite(created) || created < from || created > now) continue;
    const name = jobGroupName(job.name, job.id);
    const key = jobTitleKey(name);
    let entry = groups.get(key);
    if (!entry) {
      entry = { name, count: 0, total: 0, latest: job, lastFailure: -Infinity };
      groups.set(key, entry);
    } else if (created > Date.parse(entry.latest.createdAt)) {
      entry.latest = job;
    }
    if (created > to) continue;
    entry.total++;
    if (job.state === "FAILED") {
      if (created > entry.lastFailure) {
        entry.name = name;
        entry.lastFailure = created;
      }
      entry.count++;
    }
  }

  return [...groups.values()]
    .filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, FAILED_JOB_RANKING_LIMIT);
}

export function countRunningJobs(jobs: DashboardJobRun[]): number {
  return jobs.filter((job) => job.state === "RUNNING").length;
}

export function successRatePercent(daily: DailyJobCount[]): number | null {
  let completed = 0;
  let failed = 0;

  for (const bucket of daily) {
    completed += bucket.success;
    failed += bucket.failed;
  }

  const total = completed + failed;
  if (total === 0) return null;
  return Math.round((completed / total) * 1000) / 10;
}

export function countFailedInLast24Hours(jobs: DashboardJobRun[], now: Date): number {
  const { from, to } = recentJobStatsWindow(now);
  return jobs.filter((job) => {
    if (job.state !== "FAILED") return false;
    const created = Date.parse(job.createdAt);
    return created >= from && created <= to;
  }).length;
}
