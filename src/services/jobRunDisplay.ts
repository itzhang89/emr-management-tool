import type { JobRunSummary } from "@/types/domain";

const minimumDurationSamples = 3;

export type JobRunTiming = Pick<JobRunSummary, "state" | "createdAt" | "startedAt" | "finishedAt" | "durationSeconds">;

export function getJobRunDurationSeconds(job: JobRunTiming, now?: number) {
  const isRunning = job.state === "RUNNING";
  if (!isRunning && typeof job.durationSeconds === "number" && Number.isFinite(job.durationSeconds) && job.durationSeconds >= 0) {
    return job.durationSeconds;
  }
  const startedAt = Date.parse(job.startedAt ?? "");
  const start = Number.isFinite(startedAt) ? startedAt : Date.parse(job.createdAt);
  const end = isRunning ? now : Date.parse(job.finishedAt ?? "");
  if (end === undefined || !Number.isFinite(start) || !Number.isFinite(end)) return undefined;
  const seconds = (end - start) / 1000;
  if (isRunning) return Math.max(0, Math.floor(seconds));
  return seconds >= 0 ? Math.round(seconds) : undefined;
}

export function formatDurationSeconds(seconds?: number) {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return "-";
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  if (minutes === 0) return `${remainingSeconds}s`;
  if (remainingSeconds === 0) return `${minutes}m`;
  return `${minutes}m ${remainingSeconds}s`;
}

/**
 * Job names are routinely stamped with the submission time —
 * `job_name_260920_0735`. In a tab strip that tail eats the
 * room the distinguishing part of the name needs, and since every run carries
 * one, they all truncate to the same unreadable prefix. The stamp is dropped
 * from the *label* only; the full name stays on the tab as its tooltip.
 *
 * Only a trailing `_<6 or 8 digit date>_<4 digit time>` counts as a stamp. A
 * name that is nothing but a stamp keeps it — there would be nothing left.
 */
export function stripJobNameTimestamp(name: string) {
  const stripped = name.replace(/[_-]\d{6,8}[_-]\d{4}$/, "");
  return stripped.trim().length > 0 ? stripped : name;
}

export function jobRunDurationGroup(job: JobRunSummary) {
  return JSON.stringify([job.virtualClusterId, stripJobNameTimestamp(job.name)]);
}

export function getJobRunDurationAverages(jobs: readonly JobRunSummary[]) {
  const samples = new Map<string, { total: number; count: number }>();
  for (const job of jobs) {
    if (job.state !== "COMPLETED" || !job.name.trim()) continue;
    const seconds = getJobRunDurationSeconds(job);
    if (!seconds || !Number.isFinite(seconds)) continue;
    const key = jobRunDurationGroup(job);
    const sample = samples.get(key) ?? { total: 0, count: 0 };
    sample.total += seconds;
    sample.count++;
    samples.set(key, sample);
  }

  const averages = new Map<string, number>();
  for (const [key, { total, count }] of samples) {
    if (count >= minimumDurationSamples) averages.set(key, total / count);
  }
  return averages;
}
