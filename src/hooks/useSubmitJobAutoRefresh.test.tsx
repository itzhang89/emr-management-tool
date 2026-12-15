import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emrService } from "@/services/emrService";
import type { JobRunSummary, StartJobRunRequest } from "@/types/domain";
import { updateSubmission, useStartJobRun } from "./useEmr";
import { useSubmitJobSubmissionHistory } from "./useSubmitJobAutoRefresh";

vi.mock("@/hooks/useAwsSettings", () => ({
  useActiveAwsAccount: () => ({ data: { id: "account", region: "region" } })
}));
vi.mock("@/services/emrService", () => ({
  emrService: { listSubmissionHistory: vi.fn(), describeJobRun: vi.fn(), startJobRun: vi.fn() }
}));

const describeJob = vi.mocked(emrService.describeJobRun);
const list = vi.mocked(emrService.listSubmissionHistory);
function job(id: string, state: JobRunSummary["state"]): JobRunSummary {
  return { id, name: id, accountId: "account", region: "region", virtualClusterId: "vc",
    createdAt: new Date().toISOString(), state };
}

function setup(rows: JobRunSummary[]) {
  list.mockResolvedValue(rows);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const hook = renderHook((cluster) => ({
    ...useSubmitJobSubmissionHistory(cluster),
    start: useStartJobRun()
  }), {
    initialProps: "vc",
    wrapper: ({ children }: { children: ReactNode }) =>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
  });
  return { ...hook, client };
}

const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
});
afterEach(() => vi.useRealTimers());

it("inserts the returned job immediately and polls at 1s, 3s and 8s then stops", async () => {
  const { result } = setup([job("old", "COMPLETED")]);
  await tick(5);
  vi.mocked(emrService.startJobRun).mockResolvedValue(job("new", "SUBMITTED"));
  describeJob.mockResolvedValueOnce(job("new", "PENDING"))
    .mockResolvedValueOnce(job("new", "RUNNING"))
    .mockResolvedValueOnce(job("new", "FAILED"));
  await act(async () => { await result.current.start.mutateAsync({} as StartJobRunRequest); });
  await tick(5);
  expect(result.current.submissionJobs.data?.map((row) => row.id)).toEqual(["new", "old"]);
  expect(result.current.trackingCount).toBe(1);
  await tick(994);
  expect(describeJob).not.toHaveBeenCalled();
  await tick(6);
  expect(result.current.submissionJobs.data?.[0].state).toBe("PENDING");
  await tick(2000);
  expect(result.current.submissionJobs.data?.[0].state).toBe("RUNNING");
  await tick(5000);
  expect(result.current.trackingCount).toBe(0);
  await tick(60_000);
  expect(describeJob).toHaveBeenCalledTimes(3);
  expect(list).toHaveBeenCalledTimes(1);
});

it("limits concurrent describes to three, updates independently and drops late responses after switching clusters", async () => {
  let late!: (row: JobRunSummary) => void;
  let finish!: (row: JobRunSummary) => void;
  describeJob.mockImplementation((id) => new Promise((resolve) => {
    if (id === "a") late = resolve;
    if (id === "b") finish = resolve;
  }));
  const { result, rerender } = setup(["a","b","c","d"].map((id) => job(id, "RUNNING")));
  await tick(10);
  expect(describeJob.mock.calls.map(([id]) => id)).toEqual(["a","b","c"]);
  finish(job("b", "COMPLETED"));
  await tick(10);
  expect(result.current.submissionJobs.data?.[1].state).toBe("COMPLETED");
  expect(describeJob).toHaveBeenLastCalledWith("d", "vc", "account");
  list.mockResolvedValue([]);
  rerender("other");
  late(job("a", "FAILED"));
  await tick(10);
  expect(result.current.trackingCount).toBe(0);
  expect(result.current.submissionJobs.data).toEqual([]);
});

it("retries transient errors, pauses when blurred, and resumes cancellation tracking", async () => {
  describeJob.mockRejectedValueOnce(new Error("not visible yet"))
    .mockResolvedValueOnce(job("a", "CANCEL_PENDING"))
    .mockResolvedValueOnce(job("a", "CANCELLED"));
  const { result } = setup([job("a", "CANCEL_PENDING")]);
  await tick(10);
  expect(result.current.delayed).toBe(true);
  await tick(2000);
  expect(result.current.delayed).toBe(false);
  window.dispatchEvent(new Event("blur"));
  await tick(60_000);
  expect(describeJob).toHaveBeenCalledTimes(2);
  window.dispatchEvent(new Event("focus"));
  await tick(10);
  expect(result.current.trackingCount).toBe(0);
});

it("refreshes on demand and protects terminal rows from stale results", async () => {
  const { result, client } = setup([job("a", "SUBMITTED")]);
  await tick(5);
  describeJob.mockResolvedValue(job("a", "COMPLETED"));
  await act(async () => { await result.current.refresh(); });
  await tick(5);
  updateSubmission(client, job("a", "RUNNING"));
  await tick(5000);
  expect(result.current.submissionJobs.data?.[0].state).toBe("COMPLETED");
  expect(describeJob).toHaveBeenCalledTimes(1);
});

it("does not bypass AWS throttling on manual refresh", async () => {
  describeJob.mockRejectedValueOnce({ code: "ThrottlingException", message: "Too many requests" })
    .mockResolvedValueOnce(job("a", "COMPLETED"));
  const { result } = setup([job("a", "RUNNING")]);
  await tick(10);
  await act(async () => { await result.current.refresh(); });
  await tick(59_000);
  expect(describeJob).toHaveBeenCalledTimes(1);
  await tick(1000);
  expect(describeJob).toHaveBeenCalledTimes(2);
  expect(result.current.trackingCount).toBe(0);
});

it("deduplicates rapid submissions and keeps only the most recent 20", async () => {
  const { result, client } = setup([]);
  await tick(10);
  for (let i = 0; i < 22; i++) updateSubmission(client, job(String(i), "SUBMITTED"), true);
  updateSubmission(client, job("21", "SUBMITTED"), true);
  await tick(10);
  expect(result.current.submissionJobs.data?.map((row) => row.id))
    .toEqual(Array.from({ length: 20 }, (_, i) => String(21 - i)));
});
