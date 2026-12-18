import { describe, expect, it } from "vitest";
import type { JobRunSummary } from "@/types/domain";
import {
  aggregateDailyJobCounts,
  aggregateHourlyJobCounts,
  countFailedInLast24Hours,
  countRunningJobs,
  historyBucketWindow,
  rankFailedJobs,
  recentJobStatsWindow,
  successRatePercent,
  toLocalDateKey
} from "./jobRunStats";

function job(partial: Partial<JobRunSummary> & Pick<JobRunSummary, "id" | "state" | "createdAt">): JobRunSummary {
  return {
    name: partial.name ?? partial.id,
    virtualClusterId: partial.virtualClusterId ?? "vc-1",
    ...partial
  };
}

describe("jobRunStats", () => {
  const now = new Date(2026, 7, 3, 15, 30, 0); // Aug 3 2026 local

  it("aggregates daily success and failed counts across the range including empty days", () => {
    const jobs = [
      job({ id: "1", state: "COMPLETED", createdAt: new Date(2026, 7, 3, 10).toISOString() }),
      job({ id: "2", state: "FAILED", createdAt: new Date(2026, 7, 3, 11).toISOString() }),
      job({ id: "3", state: "COMPLETED", createdAt: new Date(2026, 6, 28, 9).toISOString() }),
      job({ id: "4", state: "RUNNING", createdAt: new Date(2026, 7, 2, 9).toISOString() }),
      job({ id: "5", state: "CANCELLED", createdAt: new Date(2026, 7, 2, 10).toISOString() })
    ];

    const daily = aggregateDailyJobCounts(jobs, now, 7);
    expect(daily).toHaveLength(7);
    expect(daily[0]?.date).toBe(toLocalDateKey(new Date(2026, 6, 28)));
    expect(daily[0]).toMatchObject({ success: 1, failed: 0 });
    expect(daily[daily.length - 1]).toMatchObject({
      date: toLocalDateKey(now),
      success: 1,
      failed: 1
    });
    expect(daily.find((day) => day.date === toLocalDateKey(new Date(2026, 7, 2)))).toMatchObject({
      success: 0,
      failed: 0
    });
  });

  it("keeps 24 aligned buckets even exactly on the hour and tracks all seven states", () => {
    const start = new Date(2026, 7, 3, 15).getTime();
    const states = ["PENDING", "SUBMITTED", "RUNNING", "FAILED", "COMPLETED", "CANCEL_PENDING", "CANCELLED"] as const;
    const jobs = states.map((state) => job({ id: state, state, createdAt: new Date(start).toISOString() }));
    for (const time of [new Date(start), now]) {
      const window = recentJobStatsWindow(time);
      expect(window.from).toBe(new Date(2026, 7, 2, 16).getTime());
      const hourly = aggregateHourlyJobCounts(jobs, window);
      expect(hourly).toHaveLength(24);
      expect(hourly[22]?.total).toBe(0);
      expect(hourly[23]).toMatchObject({ start, total: 7, active: 3, cancelled: 2, failed: 1, success: 1 });
    }
  });

  it("includes future submissions up to the next hour or local midnight, exclusively", () => {
    const hour = new Date(2026, 7, 3, 23).getTime();
    const midnight = new Date(2026, 7, 4).getTime();
    expect(historyBucketWindow(hour, "hour")).toEqual({ from: hour, to: midnight - 1 });
    expect(historyBucketWindow(new Date(2026, 7, 3).getTime(), "day").to).toBe(midnight - 1);
  });

  it("aggregates hourly counts for a selected local day", () => {
    const jobs = [
      job({ id: "1", state: "COMPLETED", createdAt: new Date(2026, 7, 3, 2, 15).toISOString() }),
      job({ id: "2", state: "FAILED", createdAt: new Date(2026, 7, 3, 2, 45).toISOString() }),
      job({ id: "3", state: "COMPLETED", createdAt: new Date(2026, 7, 2, 2, 15).toISOString() })
    ];

    const hourly = aggregateHourlyJobCounts(jobs, recentJobStatsWindow(now, toLocalDateKey(now)));
    expect(hourly).toHaveLength(24);
    expect(hourly[2]).toMatchObject({ start: new Date(2026, 7, 3, 2).getTime(), success: 1, failed: 1 });
    expect(hourly[0]).toMatchObject({ success: 0, failed: 0 });
  });

  it("ranks failed runs across dates using the same logical names as AI analysis", () => {
    const jobs = [
      job({ id: "1", name: "etl-2026-08-03T10-00-00Z", state: "FAILED", createdAt: now.toISOString() }),
      job({ id: "2", name: "ETL_260802_0245", state: "FAILED", createdAt: new Date(2026, 7, 2).toISOString() }),
      job({ id: "3", name: "etl_20260728_030000", state: "FAILED", createdAt: new Date(2026, 6, 28).toISOString() }),
      job({ id: "4", name: "etl-2026-07-27", state: "FAILED", createdAt: new Date(2026, 6, 27, 23, 59).toISOString() }),
      job({ id: "5", name: "etl", state: "COMPLETED", createdAt: now.toISOString() }),
      job({ id: "6", name: "etl", state: "CANCELLED", createdAt: now.toISOString() }),
      job({ id: "7", name: "etl", state: "FAILED", createdAt: "unknown" }),
      job({ id: "8", name: "etl", state: "FAILED", createdAt: new Date(2026, 7, 4).toISOString() }),
      job({ id: "9", name: "reports-123", state: "FAILED", createdAt: now.toISOString() }),
      job({ id: "10", name: " ", state: "FAILED", createdAt: now.toISOString() })
    ];

    const window = { from: new Date(2026, 6, 28).getTime(), to: now.getTime() };
    expect(rankFailedJobs(jobs, window, now.getTime())).toMatchObject([
      { name: "etl", count: 3, total: 5 },
      { name: "10", count: 1, total: 1 },
      { name: "reports-123", count: 1, total: 1 }
    ]);
    expect(rankFailedJobs(jobs, { ...window, from: new Date(2026, 6, 25).getTime() }, now.getTime())[0])
      .toMatchObject({ name: "etl", count: 4, total: 6 });
  });

  it("shows the latest retry outside the selected day without counting later failures", () => {
    const window = recentJobStatsWindow(now);
    const failed = job({ id: "f", name: "etl_260803", state: "FAILED", createdAt: now.toISOString() });
    const retry = { ...failed, name: "ETL_260804", id: "r", state: "RUNNING" as const,
      createdAt: new Date(window.to + 2000).toISOString() };
    const jobs = [retry, failed, { ...failed, id: "later", createdAt: new Date(window.to + 1000).toISOString() },
      { ...failed, id: "future", createdAt: new Date(window.to + 3000).toISOString() }];
    expect(rankFailedJobs(jobs, window, window.to + 2000)).toEqual([
      { name: "etl", count: 1, total: 1, lastFailure: window.to, latest: retry }
    ]);
  });

  it("sorts after aggregating and limits the ranking to 20 names", () => {
    const jobs = Array.from({ length: 25 }, (_, index) => {
      const id = `job-${String(index).padStart(2, "0")}`;
      return job({ id, state: "FAILED", createdAt: now.toISOString() });
    });
    jobs.push(job({ ...jobs[24], id: "retry-24", name: "job-24_260803" }));

    const ranked = rankFailedJobs(jobs, recentJobStatsWindow(now), now.getTime());
    expect(ranked).toHaveLength(20);
    expect(ranked[0]).toMatchObject({ name: "job-24", count: 2 });
    expect(ranked[19]).toMatchObject({ name: "job-18", count: 1 });
  });

  it("computes success rate and returns null when there are no terminal jobs", () => {
    const jobs = [
      job({ id: "1", state: "COMPLETED", createdAt: new Date(2026, 7, 1).toISOString() }),
      job({ id: "2", state: "FAILED", createdAt: new Date(2026, 7, 2).toISOString() }),
      job({ id: "3", state: "RUNNING", createdAt: new Date(2026, 7, 3).toISOString() })
    ];
    expect(successRatePercent(aggregateDailyJobCounts(jobs, now, 7))).toBe(50);
    expect(successRatePercent([])).toBeNull();
  });

  it("counts running jobs and rolling 24h failures", () => {
    const jobs = [
      job({ id: "1", state: "RUNNING", createdAt: new Date(2026, 7, 1).toISOString() }),
      job({ id: "2", state: "FAILED", createdAt: new Date(2026, 7, 3, 10).toISOString() }),
      job({ id: "3", state: "FAILED", createdAt: new Date(2026, 7, 1, 10).toISOString() })
    ];
    expect(countRunningJobs(jobs)).toBe(1);
    expect(countFailedInLast24Hours(jobs, now)).toBe(1);
  });

  it("uses one rolling window for hourly buckets, failed totals and ranking across midnight", () => {
    const window = recentJobStatsWindow(now);
    const jobs = [window.from - 1, window.from, window.to, window.to + 1].map((time, index) =>
      job({ id: String(index), name: "etl", state: "FAILED", createdAt: new Date(time).toISOString() })
    );
    const hourly = aggregateHourlyJobCounts(jobs, window);
    expect(hourly).toHaveLength(24);
    expect(hourly[0]).toMatchObject({ start: window.from, failed: 1 });
    expect(hourly[23]).toMatchObject({ failed: 1 });
    expect(countFailedInLast24Hours(jobs, now)).toBe(2);
    expect(rankFailedJobs(jobs, window, now.getTime())).toMatchObject([{ name: "etl", count: 2 }]);
  });
});
