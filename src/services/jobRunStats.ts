import {
  addDays,
  eachDayOfInterval,
  format,
  parseISO,
  startOfDay,
  subDays
} from "date-fns";
import { jobGroupName, jobTitleKey } from "@/services/aiAnalyzeJob";
import type { JobRunSummary } from "@/types/domain";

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
}

export interface JobStatsWindow {
  from: number;
  /** Inclusive, matching the job history filter. */
  to: number;
}

export interface FailedJobHistoryQuery {
  virtualClusterId: string;
  name: string;
  window: JobStatsWindow;
}

interface FailedJobCount {
  name: string;
  count: number;
}

export type FailedJobHistoryIntent = FailedJobHistoryQuery & { accountId: string };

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
    return { from: now.getTime() - 24 * HOUR_MS, to: now.getTime() };
  }
  const start = parseLocalDateKey(date);
  return { from: start.getTime(), to: addDays(start, 1).getTime() - 1 };
}

function isTerminalSuccessOrFailed(job: JobRunSummary): job is JobRunSummary & {
  state: "COMPLETED" | "FAILED";
} {
  return job.state === "COMPLETED" || job.state === "FAILED";
}

export function aggregateDailyJobCounts(
  jobs: JobRunSummary[],
  now: Date,
  rangeDays: StatsRangeDays
): DailyJobCount[] {
  const start = rangeStartDate(now, rangeDays);
  const end = startOfDay(now);
  const days = eachDayOfInterval({ start, end });
  const buckets = new Map<string, DailyJobCount>();
  for (const day of days) {
    const date = toLocalDateKey(day);
    buckets.set(date, { date, start: day.getTime(), success: 0, failed: 0 });
  }

  for (const job of jobs) {
    if (!isTerminalSuccessOrFailed(job)) continue;
    const created = parseISO(job.createdAt);
    if (Number.isNaN(created.getTime())) continue;
    const key = toLocalDateKey(created);
    const bucket = buckets.get(key);
    if (!bucket) continue;
    if (job.state === "COMPLETED") bucket.success += 1;
    else bucket.failed += 1;
  }

  return [...buckets.values()];
}

export function aggregateHourlyJobCounts(
  jobs: JobRunSummary[],
  { from, to }: JobStatsWindow
): HourlyJobCount[] {
  const buckets = Array.from({ length: Math.ceil((to - from) / HOUR_MS) }, (_, index) => ({
    start: from + index * HOUR_MS,
    end: Math.min(from + (index + 1) * HOUR_MS, to + 1),
    success: 0,
    failed: 0
  }));

  for (const job of jobs) {
    if (!isTerminalSuccessOrFailed(job)) continue;
    const created = Date.parse(job.createdAt);
    if (!Number.isFinite(created) || created < from || created > to) continue;
    const index = Math.min(Math.floor((created - from) / HOUR_MS), buckets.length - 1);
    const bucket = buckets[index];
    if (job.state === "COMPLETED") bucket.success += 1;
    else bucket.failed += 1;
  }

  return buckets;
}

export function rankFailedJobs(
  jobs: JobRunSummary[],
  { from, to }: JobStatsWindow
): FailedJobCount[] {
  const countsByName = new Map<string, FailedJobCount>();

  for (const job of jobs) {
    if (job.state !== "FAILED") continue;
    const created = Date.parse(job.createdAt);
    if (!Number.isFinite(created) || created < from || created > to) continue;

    // Match the AI analysis tabs: strip run suffixes and compare titles without case.
    const name = jobGroupName(job.name, job.id);
    const key = jobTitleKey(name);
    const entry = countsByName.get(key);
    if (entry) entry.count += 1;
    else countsByName.set(key, { name, count: 1 });
  }

  return [...countsByName.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, FAILED_JOB_RANKING_LIMIT);
}

export function countRunningJobs(jobs: JobRunSummary[]): number {
  return jobs.filter((job) => job.state === "RUNNING").length;
}

export function successRatePercent(
  jobs: JobRunSummary[],
  now: Date,
  rangeDays: StatsRangeDays
): number | null {
  const start = rangeStartDate(now, rangeDays);
  const endExclusive = addDays(startOfDay(now), 1);
  let completed = 0;
  let failed = 0;

  for (const job of jobs) {
    if (!isTerminalSuccessOrFailed(job)) continue;
    const created = parseISO(job.createdAt);
    if (Number.isNaN(created.getTime())) continue;
    if (created < start || created >= endExclusive) continue;
    if (job.state === "COMPLETED") completed += 1;
    else failed += 1;
  }

  const total = completed + failed;
  if (total === 0) return null;
  return Math.round((completed / total) * 1000) / 10;
}

export function countFailedInLast24Hours(jobs: JobRunSummary[], now: Date): number {
  const { from, to } = recentJobStatsWindow(now);
  return jobs.filter((job) => {
    if (job.state !== "FAILED") return false;
    const created = Date.parse(job.createdAt);
    return created >= from && created <= to;
  }).length;
}
