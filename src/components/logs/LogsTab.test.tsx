import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LogsTab, type LogsTabSnapshot } from "./LogsTab";
import { TooltipProvider } from "@/components/ui/tooltip";
import { MAX_LOG_VIEW_CHARACTERS } from "@/services/logDisplay";
import { useSessionStore } from "@/stores/sessionStore";

const useJobLogConfiguration = vi.fn();
const useJobLogStreams = vi.fn();
const useJobLogs = vi.fn();
const useS3JobLogObjects = vi.fn();
const useS3JobLogObject = vi.fn();
const getJobLogs = vi.fn();
const getJobLogObject = vi.fn();
const saveTextFile = vi.fn();

vi.mock("@/services/fileDownload", () => ({
  saveTextFile: (...args: unknown[]) => saveTextFile(...args)
}));

const useVirtualClusters = vi.fn();
const useEffectiveVirtualClusterId = vi.fn();

vi.mock("@/components/emr/VirtualClusterSelect", () => ({
  VirtualClusterSelect: () => <div data-testid="virtual-cluster-select">Virtual Cluster</div>,
  useEffectiveVirtualClusterId: () => useEffectiveVirtualClusterId()
}));

vi.mock("@/hooks/useEmr", () => ({
  useJobLogConfiguration: (...args: unknown[]) => useJobLogConfiguration(...args),
  useVirtualClusters: (...args: unknown[]) => useVirtualClusters(...args)
}));

vi.mock("@/hooks/useAwsSettings", () => ({
  useActiveAwsAccount: () => ({
    data: { id: "acct-test", name: "Test", region: "us-east-1", accessKeyIdMasked: "AKIA****", isActive: true }
  })
}));

vi.mock("@/hooks/useLogs", () => ({
  useJobLogStreams: (...args: unknown[]) => useJobLogStreams(...args),
  useJobLogs: (...args: unknown[]) => useJobLogs(...args),
  useS3JobLogObjects: (...args: unknown[]) => useS3JobLogObjects(...args),
  useS3JobLogObject: (...args: unknown[]) => useS3JobLogObject(...args)
}));

vi.mock("@/services/cloudWatchLogsService", () => ({
  cloudWatchLogsService: {
    getJobLogs: (...args: unknown[]) => getJobLogs(...args)
  }
}));

vi.mock("@/services/s3Service", () => ({
  s3Service: {
    getJobLogObject: (...args: unknown[]) => getJobLogObject(...args)
  }
}));

describe("LogsTab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      "ResizeObserver",
      class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    useSessionStore.setState({
      selectedJobId: "job-running",
      selectedJobVirtualClusterId: "vc-1",
      selectedVirtualClusterId: "vc-1",
      selectedS3Bucket: undefined,
      selectedS3Prefix: undefined
    });
    window.localStorage.removeItem("emr-eks:logs-job-id-search-recent:acct-test");
    useJobLogConfiguration.mockReturnValue({
      data: {
        id: "job-running",
        name: "running-etl",
        cloudWatchLogGroupName: "/emr-containers/jobs",
        cloudWatchLogStreamNamePrefix: "20260612",
        s3LogUri: "s3://logs-bucket/logs/"
      },
      isLoading: false,
      error: null
    });
    useJobLogStreams.mockReturnValue({
      data: {
        jobId: "job-running",
        streams: [
          {
            source: "cloudwatch",
            id: "cw-driver-stdout",
            label: "driver stdout",
            type: "driver",
            container: "spark-app",
            pod: "driver",
            stream: "stdout",
            cloudWatchStreamName: "20260612/vc-1/jobs/job-running/containers/spark-app/driver/stdout"
          },
          {
            source: "cloudwatch",
            id: "cw-driver-stderr",
            label: "driver stderr",
            type: "driver",
            container: "spark-app",
            pod: "driver",
            stream: "stderr",
            cloudWatchStreamName: "20260612/vc-1/jobs/job-running/containers/spark-app/driver/stderr"
          }
        ]
      },
      isLoading: false,
      error: null
    });
    useJobLogs.mockReturnValue({
      data: {
        jobId: "job-running",
        entries: [
          { timestamp: "2026-06-10T00:00:00Z", level: "info", message: "hello cloudwatch", streamName: "cw" },
          { timestamp: "2026-06-10T00:00:01Z", level: "warn", message: "  indented cloudwatch", streamName: "cw" },
          { timestamp: "2026-06-10T00:00:02Z", level: "info", message: "", streamName: "cw" }
        ]
      },
      isLoading: false,
      error: null
    });
    useS3JobLogObjects.mockReturnValue({
      data: {
        bucket: "logs-bucket",
        objects: [
          {
            source: "s3",
            id: "s3-driver-stdout",
            label: "driver stdout",
            type: "driver",
            container: "spark-app",
            pod: "driver",
            stream: "stdout",
            s3Key: "logs/vc-1/jobs/job-running/containers/spark-app/driver/stdout.gz",
            size: 123
          }
        ]
      },
      isLoading: false,
      error: null
    });
    useS3JobLogObject.mockReturnValue({
      data: { bucket: "logs-bucket", key: "stdout.gz", content: "hello s3\nneedle one\nNeedle two\n" },
      isLoading: false,
      error: null
    });
    getJobLogs.mockImplementation(async (request) => ({
      jobId: "job-running",
      entries: [
        {
          timestamp: "2026-06-10T00:00:00Z",
          level: "info",
          message: `downloaded ${request.logStreamName}`,
          streamName: request.logStreamName
        }
      ]
    }));
    getJobLogObject.mockImplementation(async (_accountId, _bucket, key) => ({
      bucket: "logs-bucket",
      key,
      content: `downloaded ${key}`
    }));
    saveTextFile.mockResolvedValue("/tmp/job-running-driver-stdout.log");
    useVirtualClusters.mockReturnValue({
      data: {
        clusters: [
          { id: "vc-1", name: "Cluster One", state: "RUNNING" },
          { id: "current-vc", name: "Current Cluster", state: "RUNNING" }
        ]
      },
      isLoading: false,
      error: null
    });
    useEffectiveVirtualClusterId.mockReturnValue("vc-1");
  });

  it("hands a typed job id to the workspace instead of picking it itself", async () => {
    const user = userEvent.setup();
    const onOpenJob = vi.fn();

    renderDraftTab({ onOpenJob });

    await user.type(screen.getByPlaceholderText(/Enter job id/i), "job-manual{Enter}");

    // A draft tab does not retarget itself: the workspace decides whether this
    // becomes this tab's job or a new one.
    expect(onOpenJob).toHaveBeenCalledWith("job-manual", "vc-1");
  });

  it("focuses the job id input with Mod+F when no log viewer is open", async () => {
    const user = userEvent.setup();

    renderDraftTab();

    const input = screen.getByPlaceholderText(/Enter job id/i);
    expect(input).not.toHaveFocus();

    await user.keyboard("{Meta>}f{/Meta}");

    expect(input).toHaveFocus();
  });

  it("shows recent job ids on click and applies one immediately", async () => {
    const user = userEvent.setup();
    const onOpenJob = vi.fn();
    window.localStorage.setItem(
      "emr-eks:logs-job-id-search-recent:acct-test",
      JSON.stringify(["job-from-history", "job-other"])
    );

    renderDraftTab({ onOpenJob });
    const input = screen.getByPlaceholderText(/Enter job id/i);
    await user.click(input);
    const dropdown = await screen.findByRole("listbox", { name: /Recent job ids/i });
    expect(within(dropdown).getByRole("button", { name: "job-from-history" })).toBeInTheDocument();
    await user.click(within(dropdown).getByRole("button", { name: "job-from-history" }));

    expect(onOpenJob).toHaveBeenCalledWith("job-from-history", "vc-1");
  });

  it("shows recently viewed jobs in the empty state and opens logs on click", async () => {
    const user = userEvent.setup();
    const onOpenJob = vi.fn();
    window.localStorage.setItem(
      "emr-eks:logs-job-id-search-recent:acct-test",
      JSON.stringify(["job-from-history", "job-other"])
    );

    renderDraftTab({ onOpenJob });

    expect(
      screen.getByText(/Select a job from Job History or enter a job id to view logs/i)
    ).toBeInTheDocument();
    expect(screen.getByText("Recently viewed")).toBeInTheDocument();
    const recentList = screen.getByRole("list", { name: /Recently viewed job ids/i });
    expect(within(recentList).getByRole("button", { name: "job-from-history" })).toBeInTheDocument();
    expect(within(recentList).getByRole("button", { name: "job-other" })).toBeInTheDocument();

    await user.click(within(recentList).getByRole("button", { name: "job-other" }));

    expect(onOpenJob).toHaveBeenCalledWith("job-other", "vc-1");
  });

  it("hides recently viewed section when history is empty", () => {
    renderDraftTab();

    expect(
      screen.getByText(/Select a job from Job History or enter a job id to view logs/i)
    ).toBeInTheDocument();
    expect(screen.queryByText("Recently viewed")).not.toBeInTheDocument();
  });

  it("ignores legacy global recently viewed history", () => {
    window.localStorage.setItem(
      "emr-eks:logs-job-id-search-recent",
      JSON.stringify(["legacy-job"])
    );
    renderDraftTab();

    expect(screen.queryByText("Recently viewed")).not.toBeInTheDocument();
    expect(window.localStorage.getItem("emr-eks:logs-job-id-search-recent")).toBeNull();
  });

  it("keeps recently viewed history separate per account", async () => {
    window.localStorage.setItem(
      "emr-eks:logs-job-id-search-recent:acct-test",
      JSON.stringify(["job-for-test-account"])
    );
    window.localStorage.setItem(
      "emr-eks:logs-job-id-search-recent:acct-other",
      JSON.stringify(["job-for-other-account"])
    );
    renderDraftTab();

    const recentList = screen.getByRole("list", { name: /Recently viewed job ids/i });
    expect(within(recentList).getByRole("button", { name: "job-for-test-account" })).toBeInTheDocument();
    expect(within(recentList).queryByRole("button", { name: "job-for-other-account" })).not.toBeInTheDocument();
  });

  it("reopens recent job ids when clicking an already focused input", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      "emr-eks:logs-job-id-search-recent:acct-test",
      JSON.stringify(["job-from-history"])
    );
    renderDraftTab();
    const input = screen.getByPlaceholderText(/Enter job id/i);
    await user.click(input);
    expect(await screen.findByRole("listbox", { name: /Recent job ids/i })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox", { name: /Recent job ids/i })).not.toBeInTheDocument();
    await user.click(input);
    expect(await screen.findByRole("listbox", { name: /Recent job ids/i })).toBeInTheDocument();
  });

  it("strips spark- before opening logs for a job id", async () => {
    const user = userEvent.setup();
    const onOpenJob = vi.fn();

    renderDraftTab({ onOpenJob });
    await user.type(screen.getByPlaceholderText(/Enter job id/i), "spark-000000037tga8qam664{Enter}");

    expect(onOpenJob).toHaveBeenCalledWith("000000037tga8qam664", "vc-1");
  });

  it("uses the effective virtual cluster for manual job entry submit", async () => {
    const user = userEvent.setup();
    const onOpenJob = vi.fn();
    useEffectiveVirtualClusterId.mockReturnValue("current-vc");

    renderDraftTab({ onOpenJob });

    expect(screen.getByTestId("virtual-cluster-select")).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText(/Enter job id/i), "job-manual{Enter}");

    expect(onOpenJob).toHaveBeenCalledWith("job-manual", "current-vc");
  });

  it("resolves destinations from describe, defaults to S3, and keeps CloudWatch as a tab", async () => {
    const user = userEvent.setup();

    renderLogsTab();

    expect(useJobLogConfiguration).toHaveBeenCalledWith("job-running", "vc-1", true);
    expect(useJobLogStreams).not.toHaveBeenCalled();
    expect(useS3JobLogObjects).toHaveBeenCalledWith({
      bucket: "logs-bucket",
      prefix: "logs/vc-1/jobs/job-running/"
    });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["S3", "CloudWatch"]);
    expect(screen.getByRole("tab", { name: /^S3$/i })).toHaveAttribute("aria-selected", "true");
    await openDestinationPopover(user);
    expect(screen.getByText("s3://logs-bucket/logs/vc-1/jobs/job-running/")).toBeInTheDocument();
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("tab", { name: /^CloudWatch$/i }));
    expect(useJobLogStreams).toHaveBeenCalledWith({
      jobId: "job-running",
      logGroupName: "/emr-containers/jobs",
      streamNamePrefix: "20260612/vc-1/jobs/job-running/"
    });
    await openDestinationPopover(user);
    expect(screen.getByText("/emr-containers/jobs")).toBeInTheDocument();
    expect(screen.getByText("20260612/vc-1/jobs/job-running/")).toBeInTheDocument();
  });

  it("only snapshots the visible log when switching back and forth with cached data", async () => {
    const user = userEvent.setup();
    const client = new QueryClient();
    const writes: string[] = [];
    // Job History supplies a new callback when its tab snapshots change.
    const viewer = () => (
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <LogsTab active jobId="job-running" virtualClusterId="vc-1" onSnapshot={({ content }) => {
            if (content) writes.push(content.text);
          }} />
        </TooltipProvider>
      </QueryClientProvider>
    );
    const { rerender } = render(viewer());
    expect(writes[0]).toContain("hello s3");
    for (const source of ["CloudWatch", "S3", "CloudWatch"]) {
      writes.length = 0;
      await user.click(screen.getByRole("tab", { name: source }));
      rerender(viewer());
      const visibleText = screen.getByTestId("log-content").textContent;
      expect(visibleText).toContain(`hello ${source.toLowerCase()}`);
      expect(new Set(writes)).toEqual(new Set([visibleText]));
    }
  });

  it("finds driver stderr in CloudWatch when the S3 source has no driver output", async () => {
    useS3JobLogObjects.mockReturnValue({ data: { bucket: "logs-bucket", objects: [] }, isLoading: false, error: null });
    renderLogsTab({ preferredLog: "driver" });

    await waitFor(() => expect(useJobLogs).toHaveBeenCalledWith(expect.objectContaining({
      logStreamName: "20260612/vc-1/jobs/job-running/containers/spark-app/driver/stderr"
    })));
    expect(screen.getByRole("tab", { name: /^CloudWatch$/i })).toHaveAttribute("aria-selected", "true");
  });

  it("defaults to driver stderr instead of the first returned log item", async () => {
    const user = userEvent.setup();
    const driverStderrKey = "logs/vc-1/jobs/job-running/containers/spark-app/driver/stderr.gz";
    const execStderrKey =
      "logs/vc-1/jobs/job-running/containers/spark-app/spark-000000037lsld3h8l1d-77fab59ebcabdbc6-exec-1/stderr.gz";

    useS3JobLogObjects.mockReturnValue({
      data: {
        bucket: "logs-bucket",
        objects: [
          {
            source: "s3",
            id: "s3-exec-stderr",
            label: "exec-1 stderr",
            type: "executor",
            container: "spark-app",
            pod: "spark-000000037lsld3h8l1d-77fab59ebcabdbc6-exec-1",
            stream: "stderr",
            s3Key: execStderrKey,
            size: 456
          },
          {
            source: "s3",
            id: "s3-driver-stderr",
            label: "driver stderr",
            type: "driver",
            container: "spark-app",
            pod: "driver",
            stream: "stderr",
            s3Key: driverStderrKey,
            size: 789
          },
          {
            source: "s3",
            id: "s3-driver-stdout",
            label: "driver stdout",
            type: "driver",
            container: "spark-app",
            pod: "driver",
            stream: "stdout",
            s3Key: "logs/vc-1/jobs/job-running/containers/spark-app/driver/stdout.gz",
            size: 123
          }
        ]
      },
      isLoading: false,
      error: null
    });

    renderLogsTab();

    await waitFor(() => expect(useS3JobLogObject).toHaveBeenCalledWith("logs-bucket", driverStderrKey));
    expect(useS3JobLogObject).not.toHaveBeenCalledWith("logs-bucket", execStderrKey);

    await user.click(screen.getByRole("tab", { name: /^CloudWatch$/i }));

    await waitFor(() =>
      expect(useJobLogs).toHaveBeenCalledWith(
        expect.objectContaining({
          logStreamName: "20260612/vc-1/jobs/job-running/containers/spark-app/driver/stderr"
        })
      )
    );
  });

  it("removes low-value controls and manual CloudWatch inputs", () => {
    renderLogsTab();

    expect(screen.queryByPlaceholderText(/Search log text/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Refresh/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Next$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Copy$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Download Current Log/i })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/Manual CloudWatch log group/i)).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/Job-level stream prefix/i)).not.toBeInTheDocument();
  });

  it("defaults to S3 when the job only has S3 monitoring configured", () => {
    useJobLogConfiguration.mockReturnValue({
      data: {
        id: "job-running",
        name: "running-etl",
        cloudWatchLogGroupName: null,
        cloudWatchLogStreamNamePrefix: null,
        s3LogUri: "s3://logs-bucket/logs/"
      },
      isLoading: false,
      error: null
    });

    renderLogsTab();

    expect(screen.getByRole("tab", { name: /^S3$/i })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: /^CloudWatch$/i })).toBeDisabled();
    expect(useS3JobLogObjects).toHaveBeenCalledWith({
      bucket: "logs-bucket",
      prefix: "logs/vc-1/jobs/job-running/"
    });
  });

  it("reports missing monitoring configuration without querying a guessed log group", () => {
    useJobLogConfiguration.mockReturnValue({
      data: {
        name: "running-etl",
        cloudWatchLogGroupName: null,
        cloudWatchLogStreamNamePrefix: null,
        s3LogUri: null
      },
      isLoading: false,
      error: null
    });

    renderLogsTab();

    expect(screen.getByText(/No CloudWatch or S3 monitoring configuration/i)).toBeInTheDocument();
    expect(useJobLogStreams).not.toHaveBeenCalled();
    expect(useS3JobLogObjects).not.toHaveBeenCalled();
  });

  it("shows the cached copy instead of an error when the job cannot be described", () => {
    // The whole point of caching the text: a restart with no AWS reachable
    // still shows the log that was on screen, not a failure notice.
    useJobLogConfiguration.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error("network down")
    });

    renderLogsTab({
      jobId: "job-offline",
      cachedContent: {
        itemKey: "driver/stderr",
        text: "cached driver output",
        savedAt: "2026-09-19T10:00:00.000Z"
      }
    });

    expect(screen.getByText(/cached driver output/i)).toBeInTheDocument();
    expect(screen.getByText(/Offline copy saved/i)).toBeInTheDocument();
  });

  it("downloads the selected CloudWatch log from the title icon", async () => {
    const user = userEvent.setup();

    renderLogsTab();

    await user.click(screen.getByRole("tab", { name: /^CloudWatch$/i }));
    await user.click(screen.getByRole("button", { name: /stdout/i }));
    await user.click(screen.getByRole("button", { name: /Download selected log/i }));

    expect(saveTextFile).toHaveBeenCalledWith(
      "job-running-driver stdout.log",
      [
        "20260612/vc-1/jobs/job-running/containers/spark-app/driver/stdout",
        "downloaded 20260612/vc-1/jobs/job-running/containers/spark-app/driver/stdout"
      ].join("\n")
    );
  });

  it("downloads all CloudWatch pages for the selected log item", async () => {
    const user = userEvent.setup();
    getJobLogs
      .mockResolvedValueOnce({
        jobId: "job-running",
        nextForwardToken: "page-2",
        entries: [{ timestamp: "2026-06-10T00:00:00Z", level: "info", message: "first page", streamName: "cw" }]
      })
      .mockResolvedValueOnce({
        jobId: "job-running",
        entries: [{ timestamp: "2026-06-10T00:00:01Z", level: "info", message: "second page", streamName: "cw" }]
      });

    renderLogsTab();

    await user.click(screen.getByRole("tab", { name: /^CloudWatch$/i }));
    await user.click(screen.getByRole("button", { name: /stdout/i }));
    await user.click(screen.getByRole("button", { name: /Download selected log/i }));

    expect(getJobLogs).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        nextForwardToken: "page-2"
      })
    );
    expect(saveTextFile).toHaveBeenCalledWith(
      "job-running-driver stdout.log",
      expect.stringContaining("first page")
    );
    expect(saveTextFile).toHaveBeenCalledWith(
      "job-running-driver stdout.log",
      expect.stringContaining("second page")
    );
  });

  it("does not open a right-click download menu for log items or groups", () => {
    renderLogsTab();

    fireEvent.contextMenu(screen.getByRole("button", { name: /stdout/i }));
    fireEvent.contextMenu(screen.getByRole("navigation", { name: "Log files" }));

    expect(screen.queryByRole("menuitem", { name: /Download logs/i })).not.toBeInTheDocument();
  });

  it("downloads the selected S3 log object from the title icon", async () => {
    const user = userEvent.setup();

    renderLogsTab();

    await waitFor(() => expect(screen.getByTestId("log-content").textContent).toContain("hello s3"));
    await user.click(screen.getByRole("button", { name: /Download selected log/i }));

    expect(getJobLogObject).toHaveBeenCalledWith(
      "acct-test",
      "logs-bucket",
      "logs/vc-1/jobs/job-running/containers/spark-app/driver/stdout.gz"
    );
    expect(saveTextFile).toHaveBeenCalledWith(
      "job-running-driver stdout.log",
      expect.stringContaining("downloaded logs/vc-1/jobs/job-running")
    );
  });

  it("renders CloudWatch messages without event time or level while preserving message whitespace", async () => {
    const user = userEvent.setup();

    renderLogsTab();

    await user.click(screen.getByRole("tab", { name: /^CloudWatch$/i }));
    await user.click(screen.getByRole("button", { name: /stdout/i }));

    expect(screen.getByTestId("log-content").textContent).toBe("hello cloudwatch\n  indented cloudwatch\n");
  });

  it("collapses the log files panel by default and toggles with Cmd+\\", async () => {
    const user = userEvent.setup();

    renderLogsTab();

    expect(screen.getByRole("button", { name: /Expand log files panel/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Collapse log files panel/i })).not.toBeInTheDocument();
    const logFilesNav = screen.getByRole("navigation", { name: "Log files" });
    expect(within(logFilesNav).getByText("driver")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /driver stdout/i })).toBeInTheDocument();

    await user.keyboard("{Meta>}\\{/Meta}");

    expect(screen.getByRole("button", { name: /Collapse log files panel/i })).toBeInTheDocument();
    expect(screen.getByText("Log files")).toBeInTheDocument();
    expect(screen.getAllByText("stdout").length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: /Collapse log files panel/i }));
    expect(screen.getByRole("button", { name: /Expand log files panel/i })).toBeInTheDocument();
  });

  it("opens find with Cmd+F, defaults to regex, and supports Enter plus next/previous navigation", async () => {
    const user = userEvent.setup();

    renderLogsTab();

    await waitFor(() => expect(screen.getByTestId("log-content").textContent).toContain("hello s3"));

    expect(screen.queryByTestId("log-find-bar")).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Hide noisy Spark log lines/i })).toBeChecked();

    await user.keyboard("{Meta>}f{/Meta}");

    const findBar = screen.getByTestId("log-find-bar");
    expect(findBar).toBeInTheDocument();
    const searchInput = within(findBar).getByRole("textbox", { name: /Find in current log/i });
    expect(within(findBar).getByRole("checkbox", { name: /^Regex$/i })).toBeChecked();
    expect(within(findBar).getByText("0 results")).toBeInTheDocument();

    await user.type(searchInput, "needle\\s+(one|two)");
    expect(screen.queryAllByTestId("log-search-match")).toHaveLength(0);

    await user.keyboard("{Enter}");
    expect(within(findBar).getByText("1 / 2")).toBeInTheDocument();
    expect(screen.getAllByTestId("log-search-match")).toHaveLength(2);

    await user.keyboard("{Enter}");
    expect(within(findBar).getByText("2 / 2")).toBeInTheDocument();

    await user.click(within(findBar).getByRole("button", { name: /Previous match/i }));
    expect(within(findBar).getByText("1 / 2")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("log-find-bar")).not.toBeInTheDocument();
    expect(screen.queryAllByTestId("log-search-match")).toHaveLength(0);

    await user.keyboard("{Meta>}f{/Meta}");
    expect(screen.getByTestId("log-find-bar")).toBeInTheDocument();
    await user.keyboard("{Meta>}f{/Meta}");
    expect(screen.queryByTestId("log-find-bar")).not.toBeInTheDocument();
  });

  it("Focus hides Spark noise from the viewer and search, while download stays raw", async () => {
    const user = userEvent.setup();
    const rawLog = [
      "26/07/31 11:30:32 INFO TaskSetManager: Starting task UNIQUE_NOISE_TOKEN",
      "26/07/31 11:30:32 INFO ETLLogger: Executing job dct__demo"
    ].join("\n");

    useS3JobLogObject.mockReturnValue({
      data: { bucket: "logs-bucket", key: "stdout.gz", content: rawLog },
      isLoading: false,
      error: null
    });
    getJobLogObject.mockResolvedValue({
      bucket: "logs-bucket",
      key: "stdout.gz",
      content: rawLog
    });

    renderLogsTab();

    await waitFor(() => expect(screen.getByTestId("log-content").textContent).toContain("ETLLogger"));
    expect(screen.getByTestId("log-content").textContent).not.toContain("UNIQUE_NOISE_TOKEN");
    expect(screen.getByTestId("hidden-noise-count")).toHaveTextContent("Hidden 1 lines");

    await user.keyboard("{Meta>}f{/Meta}");
    const findBar = screen.getByTestId("log-find-bar");
    const searchInput = within(findBar).getByRole("textbox", { name: /Find in current log/i });
    await user.type(searchInput, "UNIQUE_NOISE_TOKEN");
    await user.keyboard("{Enter}");
    expect(within(findBar).getByText("0 results")).toBeInTheDocument();

    await user.click(screen.getByRole("checkbox", { name: /Hide noisy Spark log lines/i }));
    expect(screen.getByTestId("log-content").textContent).toContain("UNIQUE_NOISE_TOKEN");

    await user.clear(searchInput);
    await user.type(searchInput, "UNIQUE_NOISE_TOKEN");
    await user.keyboard("{Enter}");
    expect(screen.getAllByTestId("log-search-match").length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: /Download selected log/i }));
    await waitFor(() =>
      expect(saveTextFile).toHaveBeenCalledWith(
        expect.any(String),
        expect.stringContaining("UNIQUE_NOISE_TOKEN")
      )
    );
  });

  it("shows a readable truncation banner with load-full and download actions", async () => {
    const longContent = "x".repeat(MAX_LOG_VIEW_CHARACTERS + 100);
    useS3JobLogObject.mockReturnValue({
      data: { bucket: "logs-bucket", key: "stdout.gz", content: longContent },
      isLoading: false,
      error: null
    });

    renderLogsTab();

    await waitFor(() => expect(screen.getByTestId("log-content").textContent).toHaveLength(MAX_LOG_VIEW_CHARACTERS));

    expect(screen.getByText(/Previewing the first/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Load full log/i })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Download$/i }).length).toBeGreaterThan(0);
    expect(screen.getByTestId("log-content").textContent).toHaveLength(MAX_LOG_VIEW_CHARACTERS);

    await userEvent.setup().click(screen.getByRole("button", { name: /Load full log/i }));

    expect(screen.getByText(/Showing the full log/i)).toBeInTheDocument();
    expect(screen.getByTestId("log-content").textContent).toHaveLength(longContent.length);
  });
});

async function openDestinationPopover(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /Log destination details/i }));
}

/** A tab with no job: the id box and the empty state. */
function renderDraftTab(props: Partial<React.ComponentProps<typeof LogsTab>> = {}) {
  return renderLogsTab({ jobId: undefined, virtualClusterId: undefined, ...props });
}

function renderLogsTab(props: Partial<React.ComponentProps<typeof LogsTab>> = {}) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <LogsTab active jobId="job-running" virtualClusterId="vc-1" {...props} />
      </TooltipProvider>
    </QueryClientProvider>
  );
}
