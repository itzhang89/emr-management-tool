import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setLanguagePreference } from "@/i18n";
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
  pendingSeconds: 60,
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
  it("uses the original missing time even when recent scans fill part of the gap", () => {
    expect(syncPercent([{ ...sample, pendingSeconds: 40 }])).toBe(0);
    expect(syncPercent([sample])).toBe(33);
    expect(syncPercent([{ ...sample, coverage: [[0, 140], [160, 230]] }])).toBe(66);
    expect(syncPercent([{ ...sample, status: "waiting" }])).toBe(33);
  });

  it("weights concurrent clusters by missing seconds, including completed clusters", () => {
    const complete: HistoryProgress = {
      ...sample, accountId: "b", status: "complete", coverage: [[100, 200]], pendingSeconds: 20
    };
    expect(syncPercent([complete])).toBe(100);
    expect(syncPercent([sample, complete])).toBe(50);
  });

  it("ignores stale snapshots, suppresses fast scans and expires completion", async () => {
    vi.useFakeTimers();
    const task = { ...sample, startedAt: Date.now() };
    snapshot.mockResolvedValue([task]);
    const stop = connectHistorySync();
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

  it("drops expired account progress and ignores stale updates without hiding other accounts", async () => {
    vi.useFakeTimers();
    snapshot.mockResolvedValue([]);
    const stop = connectHistorySync();
    const running = { ...sample, startedAt: Date.now() - 1000 };
    emit({ payload: running });
    emit({ payload: { ...running, accountId: "b" } });
    emit({ payload: { ...running, status: "removed", revision: 3 } });
    emit({ payload: { ...running, status: "scanning", revision: 2 } });
    await vi.advanceTimersByTimeAsync(2000);
    expect(useHistorySyncStore.getState().tasks.map((task) => task.accountId)).toEqual(["b"]);
    stop?.();
  });

  it("keeps completed clusters in weighted account progress while another is queued", async () => {
    useHistorySyncStore.setState({ tasks: [
      { ...sample, status: "queued" },
      { ...sample, virtualClusterId: "two", status: "finished", pendingSeconds: 20, coverage: [[100, 200]] }
    ] });
    render(<QueryClientProvider client={new QueryClient()}>
      <HistorySync accounts={accounts} onHistory={vi.fn()} />
    </QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: /50%/ }));
    expect(await screen.findByText("Queued")).toBeInTheDocument();
    expect(screen.getByText("History synced")).toBeInTheDocument();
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

  it("displays queued work in Chinese in the expanded sidebar", async () => {
    setLanguagePreference("zh");
    try {
      useHistorySyncStore.setState({ tasks: [{ ...sample, status: "queued" }] });
      const view = render(<QueryClientProvider client={new QueryClient()}>
        <HistorySync accounts={accounts} onHistory={vi.fn()} />
      </QueryClientProvider>);
      fireEvent.click(screen.getByRole("button", { name: /33%/ }));
      expect(await screen.findByText("排队中")).toBeInTheDocument();
      view.unmount();
    } finally {
      setLanguagePreference("en");
    }
  });

  it("only warns for incomplete dates in the selected account, region and cluster", () => {
    const failed = { ...sample, status: "failed" as const };
    useHistorySyncStore.setState({ tasks: [failed, { ...failed, region: "eu-west-1", coverage: [] },
      { ...failed, accountId: "b", coverage: [] }, { ...failed, virtualClusterId: "other", coverage: [] }] });
    const page = () => <QueryClientProvider client={new QueryClient()}>
      <HistorySync accounts={accounts} onHistory={vi.fn()} dashboard={{ cluster: "cluster" }} />
      <HistorySync accounts={accounts} onHistory={vi.fn()} />
    </QueryClientProvider>;
    render(page());
    expect(screen.getByRole("button")).toHaveTextContent("Some history is missing");
  });
});
