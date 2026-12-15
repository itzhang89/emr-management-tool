import { describe, expect, it } from "vitest";
import {
  readJobHistoryAutoRefreshPreference,
  writeJobHistoryAutoRefreshPreference
} from "@/services/jobHistoryPreferences";
import { isInFlightJobState, submissionInterval } from "@/services/jobRunState";

describe("jobHistoryPreferences", () => {
  it("defaults job history auto refresh to enabled", () => {
    localStorage.clear();
    expect(readJobHistoryAutoRefreshPreference()).toBe(true);
  });

  it("persists job history auto refresh preference", () => {
    localStorage.clear();
    writeJobHistoryAutoRefreshPreference(false);
    expect(readJobHistoryAutoRefreshPreference()).toBe(false);
    writeJobHistoryAutoRefreshPreference(true);
    expect(readJobHistoryAutoRefreshPreference()).toBe(true);
  });
});

describe("jobRunState", () => {
  it("treats pending, submitted, and running as in-flight", () => {
    expect(isInFlightJobState("PENDING")).toBe(true);
    expect(isInFlightJobState("SUBMITTED")).toBe(true);
    expect(isInFlightJobState("RUNNING")).toBe(true);
    expect(isInFlightJobState("COMPLETED")).toBe(false);
    expect(isInFlightJobState("FAILED")).toBe(false);
  });

  it("tracks cancellation and slows down long-running jobs", () => {
    expect(isInFlightJobState("CANCEL_PENDING")).toBe(true);
    expect(isInFlightJobState("CANCELLED")).toBe(false);
    expect(submissionInterval("CANCEL_PENDING", 10_000)).toBe(2000);
    expect(submissionInterval("CANCEL_PENDING", 31_000)).toBe(5000);
    expect(submissionInterval("PENDING", 120_000)).toBe(10_000);
    expect([0, 60_000, 600_000, 1_800_000].map((ms) => submissionInterval("RUNNING", ms)))
      .toEqual([5000, 10_000, 15_000, 30_000]);
  });
});
