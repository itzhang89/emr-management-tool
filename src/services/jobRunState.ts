import type { JobState } from "@/types/domain";

const inFlightJobStates = new Set<JobState>(["PENDING", "SUBMITTED", "RUNNING", "CANCEL_PENDING"]);

export function isInFlightJobState(state: JobState) {
  return inFlightJobStates.has(state);
}

export function submissionInterval(state: JobState, elapsedMs: number) {
  if (state === "RUNNING") {
    if (elapsedMs < 60_000) return 5_000;
    if (elapsedMs < 600_000) return 10_000;
    return elapsedMs < 1_800_000 ? 15_000 : 30_000;
  }
  if (elapsedMs < 30_000) return 2_000;
  return state === "CANCEL_PENDING" || elapsedMs < 120_000 ? 5_000 : 10_000;
}
