import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { HistorySync } from "./HistorySync";
import { connectHistorySync, syncPercent, useHistorySyncStore } from "@/stores/historySyncStore";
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
  completed: [{ start: 160, end: 180 }],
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
  it("excludes cached time and clips both completed and pending windows to the dashboard", () => {
    expect(syncPercent([{ ...sample, completed: [] }])).toBe(0);
    expect(syncPercent([sample])).toBe(33); // 20 done, 40 missing, 40 cached
    expect(syncPercent([sample], 150)).toBe(66);
    expect(syncPercent([sample], 160)).toBe(100);
    expect(syncPercent([{ ...sample, status: "waiting" }])).toBe(33);
  });

  it("counts only newly missing time when extending the target and weights concurrent runs by work", () => {
    const expanded = { ...sample, target: { start: -20, end: 230 } };
    expect(syncPercent([expanded])).toBe(25); // 20 done, 60 missing
    const complete: HistoryProgress = {
      ...sample, accountId: "b", status: "complete", coverage: [[100, 200]],
      completed: [{ start: 100, end: 120 }]
    };
    expect(syncPercent([complete])).toBe(100);
    expect(syncPercent([sample, complete])).toBe(50); // 40 done, 40 missing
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
    expect(panel.getAllByText("This sync · 33%")).toHaveLength(2);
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
