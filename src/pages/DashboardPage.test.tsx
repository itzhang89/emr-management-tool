import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardPage } from "@/pages/DashboardPage";
import type { JobCountBucket } from "@/services/jobRunStats";

const useJobRuns = vi.fn();
const useEffectiveVirtualClusterId = vi.fn();

vi.mock("@/hooks/useEmr", () => ({
  useJobRuns: (...args: unknown[]) => useJobRuns(...args)
}));

vi.mock("@/components/emr/VirtualClusterSelect", () => ({
  VirtualClusterSelect: () => <div data-testid="virtual-cluster-select">Virtual Cluster</div>,
  useEffectiveVirtualClusterId: () => useEffectiveVirtualClusterId()
}));

vi.mock("@/components/emr/JobRunTrendChart", () => ({
  JobRunLegend: () => null,
  JobRunTrendChart: ({ data, mode, onSelect }: {
    data: JobCountBucket[];
    mode: string;
    onSelect?: (start: number) => void;
  }) => (
    <div data-testid={`${mode}-chart`}>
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
    useJobRuns.mockReturnValue({
      data: [
        {
          id: "job-1",
          name: "ok",
          state: "COMPLETED",
          virtualClusterId: "vc-1",
          createdAt: new Date().toISOString()
        },
        {
          id: "job-2",
          name: "bad",
          state: "FAILED",
          virtualClusterId: "vc-1",
          createdAt: new Date().toISOString()
        },
        {
          id: "job-3",
          name: "run",
          state: "RUNNING",
          virtualClusterId: "vc-1",
          createdAt: new Date().toISOString()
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

  it("shows a 7-day trend and defaults the hour chart and ranking to 24 hours", () => {
    render(<DashboardPage />);

    expect(screen.getByText("Running")).toBeInTheDocument();
    expect(screen.getByText("Success Rate (7d)")).toBeInTheDocument();
    expect(screen.getByText("50%")).toBeInTheDocument();
    expect(screen.getByText("Failed (24h)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "7d" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("daily-chart")).toHaveTextContent("7 buckets");
    expect(screen.getByTestId("hourly-chart")).toHaveTextContent("24 buckets");
    expect(screen.getByRole("combobox", { name: "Recent activity range" })).toHaveTextContent("Last 24 hours");
    const ranking = screen.getByRole("table", { name: "Most frequent job failures" });
    expect(within(ranking).getAllByRole("row")).toHaveLength(2);
    expect(within(ranking).getByRole("row", { name: "bad 1" })).toBeInTheDocument();
    expect(screen.queryByText("Recent Jobs")).not.toBeInTheDocument();
    expect(useJobRuns).toHaveBeenCalledWith("vc-1", false, undefined, true, 7);
  });

  it("keeps the recent range independent until a daily bucket is selected, and passes that window to history", async () => {
    const user = userEvent.setup();
    const onOpenFailedJob = vi.fn();
    render(<DashboardPage onOpenFailedJob={onOpenFailedJob} />);

    await user.click(screen.getByRole("button", { name: "15d" }));

    expect(useJobRuns).toHaveBeenLastCalledWith("vc-1", false, undefined, true, 15);
    expect(screen.getByTestId("daily-chart")).toHaveTextContent("15 buckets");
    expect(screen.getByTestId("hourly-chart")).toHaveTextContent("1 failures");
    expect(screen.getByText("Success Rate (15d)")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Select earliest day with failures" }));
    expect(screen.getByRole("row", { name: "BAD 1" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "BAD" }));

    const olderDay = new Date(Date.now() - 9 * 24 * 60 * 60 * 1000);
    olderDay.setHours(0, 0, 0, 0);
    expect(onOpenFailedJob).toHaveBeenCalledWith({
      name: "BAD",
      virtualClusterId: "vc-1",
      window: { from: olderDay.getTime(), to: new Date(olderDay).setHours(23, 59, 59, 999) }
    });

    await user.click(screen.getByRole("button", { name: "Back to last 24 hours" }));
    expect(screen.getByRole("row", { name: "bad 1" })).toBeInTheDocument();
  });

  it("distinguishes an empty ranking from a sync in progress", () => {
    useJobRuns.mockReturnValue({ data: [], isFetching: true });
    const { rerender } = render(<DashboardPage />);

    expect(screen.getByRole("status")).toHaveTextContent("Syncing…");
    expect(screen.queryByText("No failed jobs in this range.")).toBeNull();

    useJobRuns.mockReturnValue({ data: [], isFetching: false });
    rerender(<DashboardPage />);
    expect(screen.getByText("No failed jobs in this range.")).toBeInTheDocument();
  });
});
