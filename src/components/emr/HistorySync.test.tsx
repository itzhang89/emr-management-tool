import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { HistorySync } from "./HistorySync";
import { connectHistorySync, coveragePercent, useHistorySyncStore } from "@/stores/historySyncStore";
import type { HistoryProgress } from "@/types/domain";

let emit: (event: { payload: HistoryProgress }) => void;
const snapshot = vi.fn();
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (_: string, callback: typeof emit) => { emit = callback; return vi.fn(); }
}));
vi.mock("@/lib/tauriRuntime", () => ({ isTauriRuntime: () => true }));
vi.mock("@/services/tauriClient", () => ({ tauriClient: { listHistorySyncProgress: () => snapshot() } }));

const sample: HistoryProgress = {
  accountId: "a", region: "us-east-1", virtualClusterId: "cluster",
  target: { start: 100, end: 200 }, coverage: [[0, 120], [160, 230]], current: { start: 120, end: 160 },
  processed: 45, revision: 1, status: "scanning", startedAt: Date.now(), retryAt: null
};
const accounts = ["a", "b"].map((id) => ({
  id, name: "Profile " + id, region: sample.region, isActive: id === "a", accessKeyIdMasked: ""
}));

afterEach(() => {
  vi.useRealTimers();
  useHistorySyncStore.setState({ tasks: [] });
});

describe("history sync", () => {
  it("clips disjoint coverage to the selected time range", () => {
    expect(coveragePercent(sample)).toBe(60);
    expect(coveragePercent(sample, 150)).toBe(80);
    expect(coveragePercent(sample, 160)).toBe(100);
  });

  it("ignores stale snapshots, suppresses fast scans and expires completion", async () => {
    vi.useFakeTimers();
    const task = { ...sample, startedAt: Date.now() };
    snapshot.mockResolvedValue([task]);
    const stop = connectHistorySync(vi.fn());
    const send = (revision: number, status: HistoryProgress["status"]) => emit({ payload: { ...task, status, revision } });
    const tasks = () => useHistorySyncStore.getState().tasks;
    send(2, "complete");
    await vi.advanceTimersByTimeAsync(1000);
    expect(tasks()).toEqual([]);
    task.startedAt = Date.now();
    send(3, "scanning");
    vi.advanceTimersByTime(799);
    expect(tasks()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(tasks()[0].revision).toBe(3);
    send(4, "complete");
    expect(tasks()[0].status).toBe("complete");
    vi.advanceTimersByTime(1500);
    expect(tasks()).toEqual([]);
    stop?.();
  });

  it("opens from a collapsed sidebar with the active account first and supports Escape", async () => {
    useHistorySyncStore.setState({ tasks: [{ ...sample, accountId: "b" }, sample] });
    render(<QueryClientProvider client={new QueryClient()}><TooltipProvider>
      <HistorySync accounts={accounts} collapsed onHistory={vi.fn()} />
    </TooltipProvider></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "History sync · 2" }));
    const panel = within(await screen.findByRole("dialog"));
    expect(panel.getAllByText(/Profile /).map((el) => el.textContent)).toEqual(["Profile a", "Profile b"]);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("only warns for incomplete dates in the selected account, region and cluster", () => {
    const failed = { ...sample, status: "failed" as const };
    useHistorySyncStore.setState({ tasks: [failed, { ...failed, region: "eu-west-1", coverage: [] },
      { ...failed, accountId: "b", coverage: [] }, { ...failed, virtualClusterId: "other", coverage: [] }] });
    const page = (since: number) => <QueryClientProvider client={new QueryClient()}>
      <HistorySync accounts={accounts} onHistory={vi.fn()} dashboard={{ cluster: "cluster", since }} />
      <HistorySync accounts={accounts} onHistory={vi.fn()} />
    </QueryClientProvider>;
    const { rerender } = render(page(160));
    expect(screen.queryByRole("button")).toBeNull();
    rerender(page(150));
    expect(screen.getByRole("button")).toHaveTextContent("Some history is missing");
  });
});
