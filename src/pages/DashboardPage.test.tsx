import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardPage } from "@/pages/DashboardPage";
import type { JobCountBucket } from "@/services/jobRunStats";

const useDashboardJobRuns = vi.fn();
const useEffectiveVirtualClusterId = vi.fn();

vi.mock("@/hooks/useEmr", () => ({
  useDashboardJobRuns: (...args: unknown[]) => useDashboardJobRuns(...args)
}));

vi.mock("@/components/emr/VirtualClusterSelect", () => ({
  VirtualClusterSelect: () => <div data-testid="virtual-cluster-select">Virtual Cluster</div>,
  useEffectiveVirtualClusterId: () => useEffectiveVirtualClusterId()
}));

vi.mock("@/components/emr/JobRunTrendChart", () => ({
  JobRunTrendChart: ({ data, mode, onSelect, onOpen }: {
    data: JobCountBucket[];
    mode: string;
    onOpen: (start: number) => void;
    onSelect?: (start: number) => void;
  }) => (
    <div data-testid={`${mode}-chart`} onDoubleClick={() => onOpen(data[data.length - 1]!.start)}>
      <span>{data.length} buckets</span>
      <span>{data.reduce((sum, { failed }) => sum + failed, 0)} failures</span>
      {onSelect && <button onClick={() => {
        const bucket = data.find(({ failed }) => failed > 0);
        if (bucket) onSelect(bucket.start);
      }}>Select earliest day with failures</button>}
    </div>
  )
}));

describe("DashboardPage", () => {
  beforeEach(() => {
    useEffectiveVirtualClusterId.mockReturnValue("vc-1");
    const createdNow = new Date().toISOString();
    useDashboardJobRuns.mockReturnValue({
      data: [
        {
          id: "job-1",
          name: "ok",
          state: "COMPLETED",
          virtualClusterId: "vc-1",
          createdAt: createdNow
        },
        {
          id: "job-2",
          name: "bad",
          state: "FAILED",
          virtualClusterId: "vc-1",
          createdAt: createdNow
        },
        {
          id: "job-3",
          name: "BAD_260803_0245",
          state: "RUNNING",
          virtualClusterId: "vc-1",
          createdAt: createdNow
        },
        {
          id: "job-4",
          name: "BAD_260802_0245",
          state: "FAILED",
          virtualClusterId: "vc-1",
          createdAt: new Date(Date.now() - 9 * 24 * 60 * 60 * 1000).toISOString()
        }
      ],
      isFetching: false,
      error: null,
      dataUpdatedAt: Date.now()
    });
  });

  it("shows a 7-day trend and defaults the hour chart and ranking to 24 hours", async () => {
    render(<DashboardPage />);

    expect(screen.getByText("Running")).toBeInTheDocument();
    expect(screen.getByText("Success Rate (7d)")).toBeInTheDocument();
    expect(screen.getByText("50%")).toBeInTheDocument();
    expect(screen.getByText("Failed (24h)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "7d" })).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByTestId("daily-chart")).toHaveTextContent("7 buckets");
    expect(await screen.findByTestId("hourly-chart")).toHaveTextContent("24 buckets");
    expect(screen.getByRole("combobox", { name: "Recent activity range" })).toHaveTextContent("Last 24 hours");
    const ranking = screen.getByRole("table", { name: "Most frequent job failures" });
    expect(within(ranking).getAllByRole("row")).toHaveLength(2);
    expect(within(ranking).getByRole("columnheader", { name: "Failed / total" })).toBeInTheDocument();
    expect(within(ranking).getByRole("row", { name: "bad Failed 1 / 2" })).toBeInTheDocument();
    expect(screen.queryByText("Recent Jobs")).not.toBeInTheDocument();
    const oldestDay = new Date();
    oldestDay.setDate(oldestDay.getDate() - 6);
    oldestDay.setHours(0, 0, 0, 0);
    expect(useDashboardJobRuns).toHaveBeenCalledWith("vc-1", oldestDay.toISOString(), 7);
  });

  it("keeps the recent range independent until a daily bucket is selected, and passes that window to history", async () => {
    const user = userEvent.setup();
    const onOpenFailedJob = vi.fn();
    render(<DashboardPage onOpenFailedJob={onOpenFailedJob} />);

    expect(screen.getByText("Click a job name for its run history or the failure count for failed runs.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "15d" }));

    expect(useDashboardJobRuns).toHaveBeenLastCalledWith("vc-1", expect.any(String), 15);
    expect(await screen.findByTestId("daily-chart")).toHaveTextContent("15 buckets");
    expect(screen.getByTestId("hourly-chart")).toHaveTextContent("1 failures");
    expect(screen.getByText("Success Rate (15d)")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Select earliest day with failures" }));
    expect(screen.getByRole("row", { name: "BAD Failed 1 / 1" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "BAD" }));

    expect(onOpenFailedJob).toHaveBeenCalledWith(expect.objectContaining({
      name: "BAD", allStatesSince: expect.any(Number)
    }));
    await user.click(screen.getByRole("button", { name: "1" }));
    const olderDay = new Date(Date.now() - 9 * 24 * 60 * 60 * 1000);
    olderDay.setHours(0, 0, 0, 0);
    expect(onOpenFailedJob).toHaveBeenCalledWith({
      name: "BAD",
      virtualClusterId: "vc-1",
      window: { from: olderDay.getTime(), to: new Date(olderDay).setHours(23, 59, 59, 999) }
    });

    await user.click(screen.getByRole("button", { name: "Back to last 24 hours" }));
    expect(screen.getByRole("row", { name: "bad Failed 1 / 2" })).toBeInTheDocument();
  });

  it("opens the full bucket on double click and preserves daily legend and range settings", async () => {
    const user = userEvent.setup();
    const onOpenFailedJob = vi.fn();
    render(<DashboardPage onOpenFailedJob={onOpenFailedJob} />);
    await user.click(screen.getByRole("button", { name: "30d" }));
    await user.click(screen.getByRole("button", { name: "Succeeded · left axis" }));
    const chart = await screen.findByTestId("hourly-chart");
    await user.click(chart);
    expect(onOpenFailedJob).not.toHaveBeenCalled();
    await user.dblClick(chart);
    const start = new Date().setMinutes(0, 0, 0);
    expect(onOpenFailedJob).toHaveBeenCalledWith({
      bucket: "hour", virtualClusterId: "vc-1", view: { rangeDays: 30, series: "failed" },
      window: { from: start, to: start + 3600000 - 1 }
    });
    await user.dblClick(screen.getByTestId("daily-chart"));
    expect(onOpenFailedJob).toHaveBeenLastCalledWith(expect.objectContaining({
      bucket: "day", window: { from: new Date().setHours(0, 0, 0, 0), to: new Date().setHours(23, 59, 59, 999) }
    }));
  });

  it("steps from yesterday through today to the recent range and stops at either boundary", async () => {
    const user = userEvent.setup();
    render(<DashboardPage />);
    const range = screen.getByRole("combobox", { name: "Recent activity range" });
    const day = (offset: number) => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(date);
    };
    await user.keyboard("{ArrowLeft}");
    expect(range).toHaveTextContent(day(-1));
    expect(screen.queryByRole("table", { name: "Most frequent job failures" })).toBeNull();
    await user.keyboard("{ArrowRight}");
    expect(range).toHaveTextContent(day(0));
    await user.keyboard("{ArrowRight}{ArrowRight}");
    expect(range).toHaveTextContent("Last 24 hours");
    expect(screen.getByRole("button", { name: "Next day" })).toBeDisabled();
    await user.keyboard("{ArrowLeft>8/}");
    expect(range).toHaveTextContent(day(-6));
    expect(screen.getByRole("button", { name: "Previous day" })).toBeDisabled();
    await user.keyboard("{Backspace}");
    expect(range).toHaveTextContent("Last 24 hours");
    expect(screen.getByRole("table", { name: "Most frequent job failures" })).toBeInTheDocument();
  });

  it("leaves shortcuts alone outside dashboard, in editors, in dialogs and during composition", () => {
    const { unmount } = render(<DashboardPage />);
    const input = document.createElement("input");
    document.body.appendChild(input);
    expect(fireEvent.keyDown(input, { key: "ArrowLeft" })).toBe(true);
    input.remove();
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.appendChild(dialog);
    expect(fireEvent.keyDown(document.body, { key: "ArrowLeft" })).toBe(true);
    dialog.remove();
    expect(fireEvent.keyDown(window, { key: "ArrowLeft", isComposing: true })).toBe(true);
    expect(fireEvent.keyDown(window, { key: "ArrowLeft", metaKey: true })).toBe(true);
    expect(screen.getByRole("combobox", { name: "Recent activity range" })).toHaveTextContent("Last 24 hours");
    unmount();
    for (const key of ["ArrowLeft", "ArrowRight", "Backspace"]) {
      expect(fireEvent.keyDown(document.body, { key })).toBe(true);
    }
  });

  it("distinguishes an empty ranking from a sync in progress", () => {
    useDashboardJobRuns.mockReturnValue({ data: undefined, isFetching: true });
    const { rerender } = render(<DashboardPage />);

    expect(screen.getByRole("status")).toHaveTextContent("Syncing…");
    expect(screen.queryByTestId("daily-chart")).toBeNull();
    expect(screen.queryByText("No failed jobs in this range.")).toBeNull();

    useDashboardJobRuns.mockReturnValue({ data: [], isFetching: false });
    rerender(<DashboardPage />);
    expect(screen.getByText("No failed jobs in this range.")).toBeInTheDocument();
  });
});
