import { describe, expect, it } from "vitest";
import {
  formatDurationSeconds,
  getJobRunDurationAverages,
  getJobRunDurationSeconds,
  jobRunDurationGroup,
  stripJobNameTimestamp
} from "./jobRunDisplay";
import type { JobRunSummary } from "@/types/domain";

describe("job run duration", () => {
  it("formats seconds only", () => {
    expect(formatDurationSeconds(getJobRunDurationSeconds(makeJob({ durationSeconds: 45 })))).toBe("45s");
  });

  it("formats minutes and seconds", () => {
    expect(formatDurationSeconds(getJobRunDurationSeconds(makeJob({ durationSeconds: 125 })))).toBe("2m 5s");
  });

  it("returns dash when duration is unavailable", () => {
    expect(formatDurationSeconds(getJobRunDurationSeconds(makeJob({})))).toBe("-");
  });

  it("uses the actual start when present and falls back to submission", () => {
    const now = Date.parse("2026-01-01T00:02:14Z");
    const job = makeJob({ state: "RUNNING", startedAt: "2026-01-01T00:01:00Z" });
    expect(getJobRunDurationSeconds(job, now)).toBe(74);
    expect(getJobRunDurationSeconds({ ...job, startedAt: undefined }, now)).toBe(134);
    expect(getJobRunDurationSeconds({ ...job, state: "SUBMITTED" }, now)).toBeUndefined();
  });

  it("averages successful matching runs and requires at least three samples", () => {
    const running = makeJob({ name: "sample_260101_0300", state: "RUNNING" });
    const first = makeJob({ name: "sample_260101_0000", durationSeconds: 60 });
    const second = makeJob({ name: "sample_260101_0100", durationSeconds: 90 });
    const third = makeJob({ name: "sample_260101_0200", durationSeconds: 120 });
    const unrelated = [
      makeJob({ name: "sample", durationSeconds: 600, virtualClusterId: "vc-2" }),
      makeJob({ name: "sample", durationSeconds: 500, state: "FAILED" }),
      makeJob({ name: "sample" })
    ];
    const key = jobRunDurationGroup(running);
    expect(getJobRunDurationAverages([first, second, ...unrelated]).has(key)).toBe(false);
    expect(getJobRunDurationAverages([first, second, third, ...unrelated]).get(key)).toBe(90);
  });
});

function makeJob(overrides: Partial<JobRunSummary>): JobRunSummary {
  return {
    id: "job-1",
    name: "sample",
    state: "COMPLETED",
    virtualClusterId: "vc-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides
  };
}

describe("stripJobNameTimestamp", () => {
  it("drops a trailing date-time stamp", () => {
    expect(stripJobNameTimestamp("job_name_260920_0735")).toBe(
      "job_name"
    );
    expect(stripJobNameTimestamp("nightly-etl-20260920-0735")).toBe("nightly-etl");
  });

  it("leaves a name that has no stamp alone", () => {
    expect(stripJobNameTimestamp("nightly-etl")).toBe("nightly-etl");
    expect(stripJobNameTimestamp("g2_5mins_latest_only")).toBe("g2_5mins_latest_only");
    // A bare date is not a stamp: the time has to sit beside it.
    expect(stripJobNameTimestamp("report_260920")).toBe("report_260920");
  });

  it("keeps a name that stripping would empty", () => {
    expect(stripJobNameTimestamp("260920_0735")).toBe("260920_0735");
  });
});
