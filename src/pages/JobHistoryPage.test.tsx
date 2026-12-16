import type { ComponentProps } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { endOfDay, format, startOfDay, startOfMonth, subDays } from "date-fns";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { JobHistoryPage, type LogTabIntent } from "./JobHistoryPage";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useSessionStore } from "@/stores/sessionStore";
import { MAX_LOG_TABS } from "@/services/logsTabStorage";
import type { AwsDescribedJobRun, JobHistoryFilter, JobRunSummary } from "@/types/domain";

const mutate = vi.fn();
const startMutate = vi.fn();
const describeJob = vi.fn();
const describeJobRun = vi.fn();
const describeJobRunJson = vi.fn();
const useJobRuns = vi.fn();
const useVirtualClusters = vi.fn();
const saveTextFile = vi.fn();
const toastError = vi.fn();
let describedJob: AwsDescribedJobRun | undefined;

vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: (...args: unknown[]) => toastError(...args)
  }
}));

vi.mock("@/services/fileDownload", () => ({
  saveTextFile: (...args: unknown[]) => saveTextFile(...args)
}));

vi.mock("@/services/emrService", () => ({
  emrService: {
    describeJobRun: (...args: unknown[]) => describeJobRun(...args),
    describeJobRunJson: (...args: unknown[]) => describeJobRunJson(...args)
  }
}));

vi.mock("@/hooks/useEmr", () => ({
  useJobRuns: (...args: unknown[]) => useJobRuns(...args),
  useSubmissionHistory: () => ({ data: [], isLoading: false, error: null, isFetching: false }),
  useJobLogConfiguration: () => ({ data: undefined, isLoading: false, error: null }),
  useVirtualClusters: (...args: unknown[]) => useVirtualClusters(...args),
  useDescribeJobRun: (id?: string, virtualClusterId?: string) => {
    describeJob(id, virtualClusterId);
    return {
      data: describedJob,
      rawJson: describedJob && JSON.stringify({ jobRun: describedJob }),
      isLoading: false,
      error: null
    };
  },
  useCancelJobRun: () => ({
    mutate,
    isPending: false
  }),
  useStartJobRun: () => ({
    mutate: startMutate,
    isPending: false
  })
}));

vi.mock("@/hooks/useAwsSettings", () => ({
  useActiveAwsAccount: () => ({
    data: { id: "acct-test", name: "Test", region: "us-east-1", accessKeyIdMasked: "AKIA****", isActive: true }
  })
}));

let jobs: JobRunSummary[];

function renderJobHistoryPage(props?: ComponentProps<typeof JobHistoryPage>) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      {/* The toolbar's hints are Radix tooltips, which the app provides at the
          root — a harness that renders the page has to provide one too. */}
      <TooltipProvider>
        <JobHistoryPage {...props} />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

describe("JobHistoryPage", () => {
  beforeEach(() => {
    mutate.mockClear();
    startMutate.mockClear();
    describeJob.mockClear();
    describeJobRun.mockClear();
    describeJobRunJson.mockReset();
    saveTextFile.mockClear();
    toastError.mockClear();
    describedJob = undefined;
    jobs = makeJobs();
    describeJobRun.mockResolvedValue(jobs[0]);
    saveTextFile.mockResolvedValue("job-running-description.json");
    useJobRuns.mockClear();
    useJobRuns.mockImplementation((_virtualClusterId?: string, _autoRefresh?: boolean, keyword?: string, _enabled?: boolean, _days?: number, filter?: JobHistoryFilter) => ({
      data: mockHistoryResults(jobs, keyword, filter),
      isLoading: false,
      isFetching: false,
      error: null,
      dataUpdatedAt: Date.now(),
      refetch: vi.fn()
    }));
    useVirtualClusters.mockReturnValue({
      data: {
        clusters: [{ id: "vc-1", name: "analytics", state: "RUNNING", namespace: "emr", eksClusterName: "eks", createdAt: "2026-06-10T00:00:00Z" }]
      },
      isLoading: false,
      error: null
    });
    useSessionStore.setState({
      selectedVirtualClusterId: "vc-1",
      selectedJobId: undefined,
      selectedJobVirtualClusterId: undefined,
      selectedS3Bucket: undefined,
      selectedS3Prefix: undefined,
      pendingAiAnalyze: undefined
    });
    window.localStorage.removeItem("emr-eks:job-history-search-recent:acct-test");
  });

  it("opens the entire live hour without changing the stored refresh preference and returns with Backspace", () => {
    const from = new Date().setMinutes(0, 0, 0);
    const to = from + 3600000 - 1;
    const onBackToDashboard = vi.fn();
    const preference = "emr-eks:job-history-auto-refresh";
    localStorage.setItem(preference, "false");
    renderJobHistoryPage({ onBackToDashboard, initialFailureQuery: {
      accountId: "acct-test", virtualClusterId: "vc-1", window: { from, to },
      bucket: "hour", view: { rangeDays: 7, series: "both" }
    } });
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(format(from, "MM/dd HH:mm"))).toBeInTheDocument();
    expect(useJobRuns).toHaveBeenCalledWith("vc-1", true, undefined, true, undefined, {
      exactId: undefined, createdAfter: new Date(from).toISOString(), createdBefore: new Date(to).toISOString()
    });
    expect(localStorage.getItem(preference)).toBe("false");
    localStorage.removeItem(preference);
    fireEvent.keyDown(document.body, { key: "Backspace" });
    expect(onBackToDashboard).toHaveBeenCalledOnce();
  });

  it("opens a failed job group with the exact dashboard time window", () => {
    const from = Date.parse("2026-06-10T00:00:00.123Z");
    const to = Date.parse("2026-06-10T23:59:59.999Z");
    const example = { ...jobs[0], state: "FAILED" as const, createdAt: "2026-06-10T01:00:00Z" };
    jobs = [
      { ...example, id: "first", name: "ETL_260610_0100" },
      { ...example, id: "second", name: "etl-2026-06-10" },
      { ...example, id: "other", name: "etl-copy-2026-06-10" },
      { ...example, id: "completed", name: "etl", state: "COMPLETED" },
      { ...example, id: "outside", name: "etl", createdAt: new Date(to + 1).toISOString() }
    ];

    renderJobHistoryPage({ initialFailureQuery: { accountId: "acct-test", virtualClusterId: "vc-1", name: "etl", window: { from, to } } });

    expect(screen.getByRole("button", { name: "Failed" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByPlaceholderText("Search job names or IDs")).toHaveValue("etl");
    expect(screen.getByText("ETL_260610_0100")).toBeInTheDocument();
    expect(screen.getByText("etl-2026-06-10")).toBeInTheDocument();
    expect(screen.queryByText("etl-copy-2026-06-10")).toBeNull();
    expect(screen.queryByText("etl")).toBeNull();
    expect(useJobRuns).toHaveBeenCalledWith("vc-1", expect.any(Boolean), undefined, true, undefined, {
      exactId: undefined,
      createdAfter: new Date(from).toISOString(),
      createdBefore: new Date(to).toISOString()
    });
  });

  it("opens all states from a ranking name and expands to include an older failure", () => {
    const from = Date.now() - 10 * 86400000;
    const old = { ...jobs[0], name: "etl_260601", createdAt: new Date(from).toISOString(), state: "FAILED" as const };
    jobs = [old, { ...old, id: "retry", name: "ETL", state: "COMPLETED", createdAt: new Date().toISOString() }];
    renderJobHistoryPage({ initialFailureQuery: { accountId: "acct-test", virtualClusterId: "vc-1",
      name: "etl", window: { from, to: from + 86400000 }, allStatesSince: from } });
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
    expect(useJobRuns).toHaveBeenCalledWith("vc-1", expect.any(Boolean), undefined, true, undefined, {
      createdAfter: new Date(new Date(from).setHours(0, 0, 0, 0)).toISOString(),
      createdBefore: undefined
    });
    expect(screen.getByText("ETL")).toBeInTheDocument();
    expect(screen.getByText("etl_260601")).toBeInTheDocument();
  });

  it("drills into a logical job and restores the original filtered page and selection", async () => {
    const user = userEvent.setup();
    const sample = { ...jobs[0], createdAt: new Date().toISOString() };
    jobs = [
      ...Array.from({ length: 20 }, (_, i) => ({ ...sample, id: String(i), state: "FAILED" as const, name: "etl-copy-" + i })),
      { ...sample, id: "f", name: "etl_260610", state: "FAILED" },
      { ...sample, id: "r", name: "ETL_260611", state: "COMPLETED" }
    ];
    renderJobHistoryPage();
    await user.click(screen.getByRole("button", { name: "Failed" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    const viewport = screen.getByText("etl_260610").closest("table")!.parentElement!.parentElement!;
    viewport.scrollTop = 120;
    await user.click(screen.getByRole("button", { name: "View run history for etl_260610" }));
    expect(viewport.scrollTop).toBe(0);
    expect(screen.getByRole("button", { name: "Creation time: Last 7 days" })).toBeInTheDocument();
    expect(screen.getByText("ETL_260611")).toBeInTheDocument();
    expect(screen.queryByText("etl-copy-0")).toBeNull();
    expect(screen.getByText("Page 1 of 1")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back to previous search" }));
    expect(viewport.scrollTop).toBe(120);
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Failed" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("etl_260610").closest("tr")).toHaveFocus();
    expect(screen.queryByText("ETL_260611")).toBeNull();
  });

  it.each(["Backspace", "BrowserBack"])("returns with %s only outside editors and dialogs", async (key) => {
    const user = userEvent.setup();
    renderJobHistoryPage();
    await user.click(screen.getAllByRole("button", { name: /^View run history for / })[0]);
    const back = screen.getByRole("button", { name: "Back to previous search" });
    expect(back).toHaveAttribute("aria-keyshortcuts", "Backspace BrowserBack");
    expect(screen.getByText("Backspace")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByPlaceholderText("Search job names or IDs"), { key });
    fireEvent.keyDown(window, { key, isComposing: true });
    fireEvent.keyDown(window, { key, metaKey: true });
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.appendChild(dialog);
    fireEvent.keyDown(window, { key });
    dialog.remove();
    expect(back).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key });
    expect(back).not.toBeInTheDocument();
    expect(screen.queryByText("Backspace")).toBeNull();
  });

  it("shows recent searches on focus and applies one immediately", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      "emr-eks:job-history-search-recent:acct-test",
      JSON.stringify(["000000037tga8qam664", "failed"])
    );
    renderJobHistoryPage();
    const input = screen.getByPlaceholderText(/search job names/i);
    await user.click(input);
    expect(await screen.findByRole("button", { name: "000000037tga8qam664" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "000000037tga8qam664" }));
    expect(useJobRuns).toHaveBeenCalledWith("vc-1", expect.any(Boolean), "000000037tga8qam664", true, undefined, { exactId: "000000037tga8qam664", createdWithinHours: 24 });
  });

  it("remembers a dashboard job name as the latest search and can reuse it after reopening", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      "emr-eks:job-history-search-recent:acct-test",
      JSON.stringify(["earlier-search", "etl"])
    );
    const to = Date.now();
    const { unmount } = renderJobHistoryPage({
      initialFailureQuery: {
        accountId: "acct-test",
        virtualClusterId: "vc-1",
        name: "etl",
        window: { from: to - 86_400_000, to }
      }
    });
    unmount();

    renderJobHistoryPage();
    await user.click(screen.getByPlaceholderText("Search job names or IDs"));
    const recent = screen.getByRole("listbox", { name: "Recent job searches" });
    expect(within(recent).getAllByRole("button").map((button) => button.textContent))
      .toEqual(["etl", "earlier-search"]);
    await user.click(within(recent).getByRole("button", { name: "etl" }));
    expect(useJobRuns).toHaveBeenCalledWith("vc-1", expect.any(Boolean), "etl", true, undefined, {
      createdWithinHours: 24
    });
  });

  it("reopens recent searches when clicking an already focused search input", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      "emr-eks:job-history-search-recent:acct-test",
      JSON.stringify(["000000037tga8qam664", "failed"])
    );
    renderJobHistoryPage();
    const input = screen.getByPlaceholderText(/search job names/i);
    await user.click(input);
    expect(await screen.findByRole("button", { name: "000000037tga8qam664" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("button", { name: "000000037tga8qam664" })).not.toBeInTheDocument();
    await user.click(input);
    expect(await screen.findByRole("button", { name: "000000037tga8qam664" })).toBeInTheDocument();
  });

  it("ignores legacy global search history", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      "emr-eks:job-history-search-recent",
      JSON.stringify(["legacy-query"])
    );
    renderJobHistoryPage();
    const input = screen.getByPlaceholderText(/search job names/i);
    await user.click(input);
    expect(screen.queryByRole("button", { name: "legacy-query" })).not.toBeInTheDocument();
    expect(window.localStorage.getItem("emr-eks:job-history-search-recent")).toBeNull();
  });

  it("keeps search history separate per account", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      "emr-eks:job-history-search-recent:acct-test",
      JSON.stringify(["query-for-test-account"])
    );
    window.localStorage.setItem(
      "emr-eks:job-history-search-recent:acct-other",
      JSON.stringify(["query-for-other-account"])
    );
    renderJobHistoryPage();
    const input = screen.getByPlaceholderText(/search job names/i);
    await user.click(input);
    expect(await screen.findByRole("button", { name: "query-for-test-account" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "query-for-other-account" })).not.toBeInTheDocument();
  });

  it("strips spark- before searching and looking up in AWS", async () => {
    const user = userEvent.setup();
    jobs = [];
    useJobRuns.mockImplementation(() => ({
      data: [],
      isLoading: false,
      isFetching: false,
      error: null,
      dataUpdatedAt: Date.now(),
      refetch: vi.fn()
    }));
    renderJobHistoryPage();
    const input = screen.getByPlaceholderText(/search job names/i);
    await user.type(input, "spark-000000037tga8qam664");
    await user.keyboard("{Enter}");
    expect(useJobRuns).toHaveBeenCalledWith("vc-1", expect.any(Boolean), "000000037tga8qam664", true, undefined, { exactId: "000000037tga8qam664", createdWithinHours: 24 });
    await user.keyboard("{Enter}");
    expect(describeJobRun).toHaveBeenCalledWith("000000037tga8qam664", "vc-1");
  });

  it("shows production actions, hides virtual cluster column, searches after submit, and paginates", async () => {
    const user = userEvent.setup();

    renderJobHistoryPage();

    expect(screen.queryByRole("columnheader", { name: /Virtual Cluster/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Clone/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Cancel$/i })).not.toBeInTheDocument();

    const runningRow = screen.getByRole("row", { name: /running-etl RUNNING/i });
    expect(within(runningRow).getByRole("button", { name: /Kill/i })).toBeInTheDocument();
    expect(within(runningRow).getByRole("button", { name: /Logs/i })).toBeInTheDocument();

    const failedRow = screen.getByRole("row", { name: /failed-etl FAILED/i });
    expect(within(failedRow).getByRole("button", { name: /Rerun/i })).toBeInTheDocument();

    const cancelledRow = screen.getByRole("row", { name: /cancelled-etl CANCELLED/i });
    expect(within(cancelledRow).getByRole("button", { name: /Rerun/i })).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText(/search job names/i), "failed");
    expect(screen.getByText("running-etl")).toBeInTheDocument();

    await user.keyboard("{Enter}");
    expect(useJobRuns).toHaveBeenCalledWith("vc-1", true, "failed", true, undefined, { createdWithinHours: 24 });
    expect(screen.queryByText("running-etl")).not.toBeInTheDocument();
    expect(screen.getByText("failed-etl")).toBeInTheDocument();

    useJobRuns.mockClear();
    await user.clear(screen.getByPlaceholderText(/search job names/i));
    expect(useJobRuns).toHaveBeenCalledWith("vc-1", true, undefined);
    expect(screen.getByText("running-etl")).toBeInTheDocument();
    expect(screen.getByText(/Page 1/i)).toBeInTheDocument();
    expect(screen.queryByText("paged-job-17")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Next/i }));
    expect(screen.getByText("paged-job-17")).toBeInTheDocument();
  });

  it("defaults to 20 rows and supports changing page size while keeping the current position in view", async () => {
    const user = userEvent.setup();
    renderJobHistoryPage();

    const pagination = screen.getByRole("navigation", { name: "Job history pagination" });
    const pageSize = within(pagination).getByRole("combobox", { name: "Rows per page" });
    const rowCount = () => within(screen.getByRole("table")).getAllByRole("row").length - 1;
    expect(pageSize).toHaveTextContent("20");
    expect(rowCount()).toBe(20);

    await user.click(pageSize);
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "10", "15", "20", "30", "50", "100"
    ]);
    await user.click(screen.getByRole("option", { name: "10" }));
    expect(rowCount()).toBe(10);
    await user.click(within(pagination).getByRole("button", { name: "Next" }));
    expect(within(pagination).getByText("Page 2 of 3")).toBeInTheDocument();
    expect(rowCount()).toBe(10);

    await user.click(pageSize);
    await user.click(screen.getByRole("option", { name: "15" }));
    expect(within(pagination).getByText("Page 1 of 2")).toBeInTheDocument();
    expect(screen.getByText("paged-job-7")).toBeInTheDocument();
    expect(rowCount()).toBe(15);
  });

  it("opens the drawer, copies the job id and restores the triggering row on Escape", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText }
    });

    renderJobHistoryPage();

    await user.click(within(screen.getByRole("row", { name: /running-etl RUNNING/i })).getByRole("button", { name: /Detail/i }));
    expect(screen.getByRole("dialog", { name: /Job run details/i })).toBeInTheDocument();
    expect(describeJob).toHaveBeenCalledWith("job-running", "vc-1");

    expect(screen.queryByRole("button", { name: "Copy ID" })).not.toBeInTheDocument();
    const more = screen.getByRole("button", { name: "More actions" });
    await user.click(more);
    await user.click(within(screen.getByRole("dialog", { name: "More actions" })).getByRole("button", { name: "Copy ID" }));
    expect(writeText).toHaveBeenCalledWith("job-running");
    expect(more).toHaveFocus();
    expect(screen.getByRole("dialog", { name: /Job run details/i })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(within(screen.getByRole("row", { name: /running-etl RUNNING/i })).getByRole("button", { name: /Detail/i })).toHaveFocus();
    expect(screen.queryByRole("dialog", { name: /Job run details/i })).not.toBeInTheDocument();
  });

  it("uses the latest AWS state and hands the selected job to the existing AI analysis flow", async () => {
    const user = userEvent.setup();
    const onOpenAiAssistant = vi.fn();
    renderJobHistoryPage({ onOpenAiAssistant });

    const row = screen.getByRole("row", { name: /running-etl RUNNING/i });
    const trigger = within(row).getByRole("button", { name: /Detail/i });
    await user.click(trigger);
    const drawer = screen.getByRole("dialog", { name: /Job run details/i });
    expect(within(drawer).queryByRole("button", { name: "AI analysis" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");

    describedJob = { name: "running-etl", state: "FAILED", stateDetails: "Driver container exited." };
    await user.click(trigger);
    const failure = within(screen.getByRole("region", { name: "Failure Reason" }));
    expect(failure.getByRole("button", { name: "View driver logs" })).toBeInTheDocument();
    await user.click(failure.getByRole("button", { name: "AI analysis" }));
    expect(useSessionStore.getState().pendingAiAnalyze).toEqual({
      jobId: "job-running",
      jobName: "running-etl",
      virtualClusterId: "vc-1"
    });
    expect(onOpenAiAssistant).toHaveBeenCalledTimes(1);
  });

  it("requests a fresh AWS response for each JSON download", async () => {
    const user = userEvent.setup();
    const running = '{"jobRun":{"id":"job-running","state":"RUNNING","extra":{"flag":true}}}';
    const completed = '{"jobRun":{"id":"job-running","state":"COMPLETED","extra":{"flag":true}}}';
    describeJobRunJson.mockResolvedValueOnce(running).mockResolvedValueOnce(completed);

    renderJobHistoryPage();

    await user.click(within(screen.getByRole("row", { name: /running-etl RUNNING/i })).getByRole("button", { name: /Detail/i }));
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(screen.getByRole("button", { name: /Download JSON/i }));

    expect(describeJobRunJson).toHaveBeenCalledWith("job-running", "vc-1", "acct-test");
    expect(saveTextFile).toHaveBeenNthCalledWith(1, "job-running-description.json", running);
    await user.click(screen.getByRole("button", { name: /Download JSON/i }));
    expect(describeJobRunJson).toHaveBeenCalledTimes(2);
    expect(saveTextFile).toHaveBeenNthCalledWith(2, "job-running-description.json", completed);
  });

  it("shows AWS detail fields and skips missing fields and empty configurations", async () => {
    const user = userEvent.setup();
    describedJob = {
      name: "running-etl",
      state: "RUNNING",
      arn: "arn:aws:emr-containers:us-east-1:123456789012:/virtualclusters/vc-1/jobruns/job-running",
      releaseLabel: "emr-7.2.0-latest",
      executionRoleArn: "arn:aws:iam::123456789012:role/EMR",
      stateDetails: "Job is running",
      jobDriver: {
        sparkSubmitJobDriver: {
          entryPoint: "s3://bucket/app.jar",
          entryPointArguments: ["--date", "2026-06-10"]
        }
      },
      tags: { owner: "analytics" },
      retryPolicyExecution: { currentAttemptCount: 0 },
      configurationOverrides: {
        applicationConfiguration: [],
        monitoringConfiguration: {
          s3MonitoringConfiguration: { logUri: "s3://bucket/logs" },
          managedLogs: null,
          containerLogRotationConfiguration: {}
        }
      }
    };

    renderJobHistoryPage();

    await user.click(within(screen.getByRole("row", { name: /running-etl RUNNING/i })).getByRole("button", { name: /Detail/i }));

    const dialog = screen.getByRole("dialog", { name: /Job run details/i });
    expect(within(dialog).getByRole("button", { name: "Copy Job Run ID" })).toBeInTheDocument();
    expect(within(dialog).getByText("emr-7.2.0-latest")).toBeInTheDocument();
    expect(within(dialog).getByText("Job is running")).toBeInTheDocument();
    expect(within(dialog).getByText("0")).toBeInTheDocument();
    expect(within(dialog).queryByText("Maximum Attempts")).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/Created Time|Duration|Started|Finished/i)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "View parameters" }));
    expect(within(dialog).getByRole("tab", { name: "Parameters" })).toHaveAttribute("aria-selected", "true");
    expect(within(dialog).getByText("2026-06-10")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("tab", { name: "Configuration" }));
    expect(within(dialog).getByText("s3://bucket/logs")).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent(/managedLogs|containerLogRotationConfiguration|applicationConfiguration|null/);
    await user.click(within(dialog).getByRole("tab", { name: "Permissions and identity" }));
    expect(within(dialog).getByText("arn:aws:iam::123456789012:role/EMR")).toBeInTheDocument();
    expect(within(dialog).getByText("analytics")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("tab", { name: "Raw JSON" }));
    await user.type(within(dialog).getByRole("searchbox", { name: "Search JSON" }), "managedLogs");
    expect(within(dialog).getByText("1 matches")).toBeInTheDocument();
    expect(dialog.querySelector("mark")).toHaveTextContent("managedLogs");
  });

  it("derives duration from live timestamps and hides the two columns while open", async () => {
    const user = userEvent.setup();
    describedJob = {
      name: "completed-duration",
      state: "COMPLETED",
      createdAt: "2026-06-10T00:00:00Z",
      finishedAt: "2026-06-10T00:02:00Z"
    };

    renderJobHistoryPage();

    const completedRow = screen.getByRole("row", { name: /completed-duration Success/i });
    expect(completedRow).toHaveTextContent("1m 30s");

    await user.click(within(completedRow).getByRole("button", { name: /Detail/i }));
    const dialog = screen.getByRole("dialog", { name: /Job run details/i });
    expect(within(dialog).getByRole("heading", { name: "completed-duration" })).toBeInTheDocument();
    expect(within(dialog).getByText("Created Time")).toBeInTheDocument();
    expect(within(dialog).getByText("2m")).toBeInTheDocument();

    const table = screen.getByRole("table", { hidden: true });
    expect(within(table).getByText("Created Time")).toHaveClass("hidden");
    expect(within(table).getByText("Actions")).toHaveClass("hidden");
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: /Job run details/i })).not.toBeInTheDocument();
    expect(within(table).getByText("Actions")).not.toHaveClass("hidden");
  });

  it("starts either arrow on the first job of the current page and clears selection with Escape", async () => {
    const user = userEvent.setup();
    renderJobHistoryPage();
    await user.click(screen.getByRole("tab", { name: "Job History" }));
    await user.keyboard("{ArrowUp}");
    expect(screen.getAllByRole("row")[1]).toHaveFocus();
    await user.keyboard("{ArrowDown}{Escape}");
    expect(screen.getAllByRole("row")[2]).not.toHaveAttribute("data-state", "selected");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.keyboard("{ArrowDown}");
    expect(screen.getAllByRole("row")[1]).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("dialog", { name: "Job run details" })).toBeInTheDocument();
  });

  it("routes arrows to suggestions before moving from search into results", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem("emr-eks:job-history-search-recent:acct-test", JSON.stringify(["running", "failed"]));
    renderJobHistoryPage();
    const input = screen.getByPlaceholderText(/search job names/i);
    await user.click(input);
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(input).toHaveFocus();
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent("failed");
    await user.keyboard("{Enter}{ArrowDown}");
    expect(input).toHaveValue("failed");
    expect(screen.getByRole("row", { name: /failed-etl FAILED/i })).toHaveFocus();
  });

  it("cycles tabs in both directions and preserves the job selection", async () => {
    const user = userEvent.setup();
    renderJobHistoryPage();
    const history = screen.getByRole("tab", { name: "Job History" });
    await user.click(history);
    await user.tab();
    expect(history).toHaveFocus();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    const selected = document.activeElement;
    for (const name of [/running-etl RUNNING/i, /failed-etl FAILED/i]) {
      await user.click(within(screen.getByRole("row", { name })).getByRole("button", { name: /Logs/i }));
      await user.click(history);
    }
    await user.tab({ shift: true });
    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent("failed-etl");
    await user.tab();
    expect(history).toHaveAttribute("aria-selected", "true");
    expect(selected).toHaveAttribute("data-state", "selected");
    await user.click(screen.getByPlaceholderText(/search job names/i));
    await user.tab();
    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent("running-etl");
    await user.keyboard("{F6}");
    await user.tab();
    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent("running-etl");
    await user.keyboard("{F6}");
    await user.tab({ shift: true });
    expect(history).toHaveAttribute("aria-selected", "true");
  });

  it("opens details on row double-click and returns focus for keyboard navigation", async () => {
    const user = userEvent.setup();
    jobs = jobs.filter((job) => job.id === "job-running" || job.id === "job-failed");
    renderJobHistoryPage();

    const first = screen.getByRole("row", { name: /running-etl RUNNING/i });
    const second = screen.getByRole("row", { name: /failed-etl FAILED/i });
    const footer = screen.getByRole("navigation", { name: "Job history pagination" });
    expect(footer).toHaveTextContent(/↑↓ Select job.*Enter View details/);
    expect(first).toHaveAttribute("tabindex", "0");

    await user.click(within(first).getByText("running-etl"));
    expect(first).toHaveFocus();
    expect(first).toHaveAttribute("data-state", "selected");
    expect(screen.queryByRole("dialog", { name: "Job run details" })).not.toBeInTheDocument();
    await user.keyboard("{ArrowUp}");
    expect(first).toHaveFocus();

    await user.dblClick(within(first).getByText("running-etl"));
    expect(screen.getByRole("dialog", { name: "Job run details" })).toBeInTheDocument();
    expect(describeJob).toHaveBeenLastCalledWith("job-running", "vc-1");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(first).toHaveFocus());

    await user.keyboard("{ArrowDown}");
    expect(second).toHaveFocus();
    expect(second).toHaveAttribute("data-state", "selected");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("dialog", { name: "Job run details" })).toBeInTheDocument();
    expect(describeJob).toHaveBeenLastCalledWith("job-failed", "vc-1");
  });

  it("keeps row shortcuts from activating details on a row action", async () => {
    const user = userEvent.setup();
    renderJobHistoryPage();

    const row = screen.getByRole("row", { name: /running-etl RUNNING/i });
    const logs = within(row).getByRole("button", { name: "Logs" });
    await user.dblClick(logs);
    expect(screen.queryByRole("dialog", { name: "Job run details" })).not.toBeInTheDocument();
    expect(useSessionStore.getState().selectedJobId).toBe("job-running");
  });

  it("uses live Spark parameters for the drawer's rerun and S3 actions", async () => {
    const user = userEvent.setup();
    const onOpenSubmit = vi.fn();
    const onOpenS3 = vi.fn();
    const directory = "s3://cyprus-bigdata-etl-new/jars/releases/production/spark/";
    const fileName = "spark-1.0.0-SNAPSHOT.jar";
    const entryPoint = directory + fileName;
    const sparkSubmitParameters = '--conf "spark.example=two words --literal" --py-files=s3://bucket/a.py,s3://bucket/b.py --verbose --executor-memory 4g';
    jobs = jobs.map(job => job.id === "job-failed" ? { ...job, sourceRequest: undefined } : job);
    describedJob = {
      name: "failed-etl",
      state: "FAILED",
      stateDetails: "Main Spark container terminated.",
      failureReason: "USER_ERROR",
      executionRoleArn: "arn:aws:iam::123456789012:role/EMR",
      releaseLabel: "emr-7.2.0-latest",
      jobDriver: { sparkSubmitJobDriver: {
        entryPoint,
        entryPointArguments: ["previous date"],
        sparkSubmitParameters
      }}
    };
    renderJobHistoryPage({ onOpenSubmit, onOpenS3 });

    await user.click(within(screen.getByRole("row", { name: /failed-etl FAILED/i })).getByRole("button", { name: /Detail/i }));
    const drawer = screen.getByRole("dialog", { name: "Job run details" });
    expect(within(drawer).getByText("USER_ERROR")).toBeInTheDocument();
    const copyPath = within(drawer).getByRole("button", { name: "Copy path" });
    expect(copyPath).toHaveAttribute("title", entryPoint);
    expect(within(copyPath).getByText(directory)).toBeInTheDocument();
    await user.click(within(copyPath).getByText(fileName));
    expect(await navigator.clipboard.readText()).toBe(entryPoint);
    await user.click(within(drawer).getByRole("button", { name: "Open in S3 Browser" }));
    expect(onOpenS3).toHaveBeenCalledWith(entryPoint);
    await user.keyboard("2");
    expect(within(drawer).getByRole("button", { name: "Copy path" })).toHaveTextContent(fileName);
    expect(within(drawer).getByText("s3://bucket/b.py")).toBeInTheDocument();
    const summary = within(drawer).getByText("Spark submit parameters");
    const disclosure = summary.closest("details")!;
    expect(disclosure).not.toHaveAttribute("open");
    await user.click(summary);
    expect(disclosure).toHaveAttribute("open");
    expect(within(disclosure).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      '--conf "spark.example=two words --literal"',
      "--py-files=s3://bucket/a.py,s3://bucket/b.py",
      "--verbose",
      "--executor-memory 4g"
    ]);
    await user.click(within(disclosure).getByRole("button", { name: "Copy original parameters" }));
    expect(await navigator.clipboard.readText()).toBe(sparkSubmitParameters);
    await user.keyboard("3");
    expect(within(drawer).getByText("two words --literal")).toBeInTheDocument();
    await user.click(within(drawer).getByRole("button", { name: "Rerun" }));
    expect(onOpenSubmit).toHaveBeenCalledOnce();
    expect(describeJobRun).not.toHaveBeenCalled();
    expect(startMutate).not.toHaveBeenCalled();
    expect(useSessionStore.getState().pendingSourceSubmit?.payload.jobDriver.sparkSubmitJobDriver).toEqual({
      entryPoint,
      entryPointArguments: ["previous date"],
      sparkSubmitParameters
    });
  });

  it("asks for confirmation before terminating a running job", async () => {
    const user = userEvent.setup();
    describedJob = { name: "running-etl", state: "RUNNING" };
    renderJobHistoryPage();

    await user.click(within(screen.getByRole("row", { name: /running-etl RUNNING/i })).getByRole("button", { name: /Detail/i }));
    await user.click(screen.getByRole("button", { name: "Kill" }));
    const confirmation = screen.getByRole("dialog", { name: "Terminate job?" });
    expect(within(confirmation).getByText(/running-etl.*Test.*us-east-1/)).toBeInTheDocument();
    expect(mutate).not.toHaveBeenCalled();
    await user.click(within(confirmation).getByRole("button", { name: "Kill" }));
    expect(mutate).toHaveBeenCalledWith({ id: "job-running", virtualClusterId: "vc-1" }, expect.anything());
  });

  it("ticks running duration and compares against history outside the active search", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-06-10T00:02:13Z"));
      jobs = [
        jobs[0]!,
        ...[88, 89, 90].map((durationSeconds, index) => ({
          ...jobs[1]!,
          id: `completed-${index}`,
          name: `running-etl_260609_000${index}`,
          durationSeconds
        }))
      ];
      const { unmount } = renderJobHistoryPage();
      const input = screen.getByPlaceholderText(/search job names/i);
      fireEvent.change(input, { target: { value: "job-running" } });
      fireEvent.keyDown(input, { key: "Enter" });
      expect(screen.queryByText("running-etl_260609_0000")).not.toBeInTheDocument();
      const runningRow = screen.getByRole("row", { name: /running-etl RUNNING/i });
      expect(within(runningRow).getByText("2m 13s")).toBeInTheDocument();
      expect(within(runningRow).queryByTitle(/historical average/)).not.toBeInTheDocument();

      act(() => vi.advanceTimersByTime(1000));
      expect(within(runningRow).getByText("2m 14s")).toBeInTheDocument();
      expect(within(runningRow).getByTitle(/historical average 1m 29s/)).toHaveClass("text-orange-700");
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not show filter empty message while the initial AWS sync is in progress", () => {
    useJobRuns.mockReturnValue({
      data: [],
      isLoading: true,
      isFetching: true,
      error: null,
      dataUpdatedAt: 0,
      refetch: vi.fn()
    });

    renderJobHistoryPage();

    expect(screen.queryByText("No jobs match the current filters.")).not.toBeInTheDocument();
    expect(screen.getByText(/Syncing job runs from AWS/i)).toBeInTheDocument();
  });

  it("shows the empty-state refresh message during background auto refresh", () => {
    useJobRuns.mockReturnValue({
      data: [],
      isLoading: false,
      isFetching: true,
      error: null,
      dataUpdatedAt: Date.now(),
      refetch: vi.fn()
    });

    renderJobHistoryPage();

    expect(screen.getByText(/Syncing job runs from AWS/i)).toBeInTheDocument();
    expect(screen.queryByText(/No jobs match the current filters/i)).not.toBeInTheDocument();
  });

  it("enables 15 second auto refresh by default and allows turning it off", async () => {
    const user = userEvent.setup();
    localStorage.removeItem("emr-eks:job-history-auto-refresh");

    renderJobHistoryPage();

    expect(useJobRuns).toHaveBeenCalledWith("vc-1", true, undefined);
    expect(screen.getByText("15s")).toBeInTheDocument();
    expect(screen.queryByText("Auto refresh (15s)")).not.toBeInTheDocument();

    await user.click(screen.getByRole("switch", { name: /Auto refresh job history/i }));

    expect(useJobRuns).toHaveBeenCalledWith("vc-1", false, undefined);
    expect(window.localStorage.getItem("emr-eks:job-history-auto-refresh")).toBe("false");
  });

  it("focuses the job search input with Mod+F", async () => {
    const user = userEvent.setup();
    renderJobHistoryPage();

    const input = screen.getByPlaceholderText(/search job names/i);
    expect(input).not.toHaveFocus();

    await user.keyboard("{Meta>}f{/Meta}");

    expect(input).toHaveFocus();
  });

  it("opens a log tab for the job whose Logs button was pressed", async () => {
    const user = userEvent.setup();

    renderJobHistoryPage();

    await user.click(
      within(screen.getByRole("row", { name: /running-etl RUNNING/i })).getByRole("button", { name: /Logs/i })
    );

    // The list is still the first tab, and the job's logs are a tab beside it.
    expect(screen.getByRole("tab", { name: "Job History" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "running-etl" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: /Job run details/i })).not.toBeInTheDocument();
    // The session handoff stays for the cross-page path (Submit Job's
    // Recent Submissions table reaches logs through the same button).
    expect(useSessionStore.getState().selectedJobId).toBe("job-running");
    expect(useSessionStore.getState().selectedJobVirtualClusterId).toBe("vc-1");
    expect(useSessionStore.getState().selectedS3Bucket).toBeUndefined();
  });

  it("keeps the job list as a fixed first tab with no close button", async () => {
    renderJobHistoryPage();

    const historyTab = screen.getByRole("tab", { name: "Job History" });
    expect(historyTab).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("button", { name: "Close Job History" })).not.toBeInTheDocument();
  });

  it("activates an open tab instead of opening a second one for the same job", async () => {
    const user = userEvent.setup();

    renderJobHistoryPage();
    const logsButton = within(screen.getByRole("row", { name: /running-etl RUNNING/i })).getByRole("button", {
      name: /Logs/i
    });

    await user.click(logsButton);
    await user.click(screen.getByRole("tab", { name: "Job History" }));
    await user.click(logsButton);

    expect(screen.getAllByRole("tab", { name: "running-etl" })).toHaveLength(1);
    expect(screen.getByRole("tab", { name: "running-etl" })).toHaveAttribute("aria-selected", "true");
  });

  it("closes a log tab, falls back to the neighbour, and releases its cache", async () => {
    const user = userEvent.setup();

    renderJobHistoryPage();
    await user.click(
      within(screen.getByRole("row", { name: /running-etl RUNNING/i })).getByRole("button", { name: /Logs/i })
    );

    await user.click(screen.getByRole("button", { name: "Close running-etl" }));

    expect(screen.queryByRole("tab", { name: "running-etl" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Job History" })).toHaveAttribute("aria-selected", "true");
    // Closing is what releases the local copy — the payload is gone, not
    // merely unhooked from the strip.
    expect(window.localStorage.getItem("emr-eks:job-history-tabs:acct-test")).toBeNull();
  });

  it("turns a draft tab into the job whose id was entered", async () => {
    const user = userEvent.setup();

    renderJobHistoryPage();
    await user.click(screen.getByRole("button", { name: "Open a log tab" }));

    expect(screen.getByRole("tab", { name: "New log tab" })).toHaveAttribute("aria-selected", "true");

    await user.type(screen.getByPlaceholderText(/Enter job id/i), "job-typed{Enter}");

    expect(screen.queryByRole("tab", { name: "New log tab" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "job-typed" })).toHaveAttribute("aria-selected", "true");
  });

  it("refuses a tab past the limit and says why", async () => {
    const user = userEvent.setup();

    renderJobHistoryPage();
    for (let index = 0; index < MAX_LOG_TABS; index += 1) {
      await user.click(screen.getByRole("button", { name: "Open a log tab" }));
    }
    expect(screen.getAllByRole("tab")).toHaveLength(MAX_LOG_TABS + 1);

    await user.click(screen.getByRole("button", { name: "Open a log tab" }));

    expect(toastError).toHaveBeenCalledWith(
      expect.stringContaining(`${MAX_LOG_TABS} of ${MAX_LOG_TABS} are open`)
    );
    expect(screen.getAllByRole("tab")).toHaveLength(MAX_LOG_TABS + 1);
  });

  it("cycles tabs with Mod+Shift+bracket and wraps around", async () => {
    const user = userEvent.setup();

    renderJobHistoryPage();
    await user.click(
      within(screen.getByRole("row", { name: /running-etl RUNNING/i })).getByRole("button", { name: /Logs/i })
    );
    expect(screen.getByRole("tab", { name: "running-etl" })).toHaveAttribute("aria-selected", "true");

    // Brackets are userEvent descriptor syntax, so fire the events directly.
    fireEvent.keyDown(window, { key: "]", code: "BracketRight", metaKey: true, shiftKey: true });
    expect(screen.getByRole("tab", { name: "Job History" })).toHaveAttribute("aria-selected", "true");

    // Wrapping backwards from the first tab lands on the last one.
    fireEvent.keyDown(window, { key: "[", code: "BracketLeft", metaKey: true, shiftKey: true });
    expect(screen.getByRole("tab", { name: "running-etl" })).toHaveAttribute("aria-selected", "true");
  });

  it("closes the tab in front with Mod+W and keeps the job list", async () => {
    const user = userEvent.setup();

    renderJobHistoryPage();
    await user.click(
      within(screen.getByRole("row", { name: /running-etl RUNNING/i })).getByRole("button", { name: /Logs/i })
    );

    await user.keyboard("{Meta>}w{/Meta}");

    expect(screen.queryByRole("tab", { name: "running-etl" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Job History" })).toHaveAttribute("aria-selected", "true");
  });

  it("ignores Mod+W on the fixed tab instead of letting the window take it", async () => {
    const user = userEvent.setup();

    renderJobHistoryPage();
    const event = new KeyboardEvent("keydown", { key: "w", metaKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByRole("tab", { name: "Job History" })).toBeInTheDocument();
  });

  it("drops the submission timestamp from the tab label but keeps it on hover", async () => {
    const user = userEvent.setup();
    jobs = [{ ...makeJobs()[0]!, id: "job-stamped", name: "g2_5mins_latest_only_260920_0735", state: "RUNNING" }];

    renderJobHistoryPage();
    await user.click(
      within(screen.getByRole("row", { name: /g2_5mins_latest_only_260920_0735 RUNNING/i })).getByRole("button", {
        name: /Logs/i
      })
    );

    const tab = screen.getByRole("tab", { name: "g2_5mins_latest_only" });
    expect(tab).toHaveAttribute("title", "g2_5mins_latest_only_260920_0735");
  });

  it("carries the keyboard focus to the tab a shortcut switched to", async () => {
    const user = userEvent.setup();

    renderJobHistoryPage();
    await user.click(
      within(screen.getByRole("row", { name: /running-etl RUNNING/i })).getByRole("button", { name: /Logs/i })
    );
    // Clicking the row action deliberately leaves focus on it, so the shortcut
    // is what has to move the ring.
    expect(screen.getByRole("tab", { name: "running-etl" })).not.toHaveFocus();

    fireEvent.keyDown(window, { key: "]", code: "BracketRight", metaKey: true, shiftKey: true });

    // The pane follows the value, but so must the ring — otherwise the user
    // sees the highlight sitting on the tab they just left.
    expect(screen.getByRole("tab", { name: "Job History" })).toHaveFocus();

    fireEvent.keyDown(window, { key: "[", code: "BracketLeft", metaKey: true, shiftKey: true });
    expect(screen.getByRole("tab", { name: "running-etl" })).toHaveFocus();
  });

  it("opens a new draft tab with Mod+N", async () => {
    const user = userEvent.setup();

    renderJobHistoryPage();
    await user.keyboard("{Meta>}n{/Meta}");

    expect(screen.getByRole("tab", { name: "New log tab" })).toHaveAttribute("aria-selected", "true");
  });

  it("restores the tabs and their cached log text from the last session", () => {
    window.localStorage.setItem(
      "emr-eks:job-history-tabs:acct-test",
      JSON.stringify({
        version: 1,
        activeTabId: "vc-1:job-1",
        tabs: [
          {
            id: "vc-1:job-1",
            jobId: "job-1",
            virtualClusterId: "vc-1",
            jobName: "restored-etl",
            openedAt: "2026-09-19T00:00:00.000Z",
            lastViewedAt: "2026-09-19T00:00:00.000Z",
            contentLength: 5,
            content: { itemKey: "driver/stderr", text: "hello", savedAt: "2026-09-19T00:00:00.000Z" }
          }
        ]
      })
    );

    renderJobHistoryPage();

    expect(screen.getByRole("tab", { name: "restored-etl" })).toHaveAttribute("aria-selected", "true");
  });

  it("opens the tab named by a cross-page intent, once", async () => {
    const intent = (nonce: number): LogTabIntent => ({ jobId: "job-1", virtualClusterId: "vc-1", nonce });

    const { rerender } = renderJobHistoryPage({ logTabIntent: intent(1) });

    expect(await screen.findByRole("tab", { name: "job-1" })).toBeInTheDocument();

    // Closing it must stick: re-rendering with the intent the page already
    // handled must not reopen a tab the user just closed.
    rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <TooltipProvider>
          <JobHistoryPage logTabIntent={intent(1)} />
        </TooltipProvider>
      </QueryClientProvider>
    );
    expect(screen.queryByRole("tab", { name: "job-1" })).toBeInTheDocument();

    rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <TooltipProvider>
          <JobHistoryPage logTabIntent={intent(2)} />
        </TooltipProvider>
      </QueryClientProvider>
    );
    expect(screen.getByRole("tab", { name: "job-1" })).toBeInTheDocument();
  });

  it("activates a restored tab for a cross-page intent instead of stacking a duplicate", async () => {
    window.localStorage.setItem(
      "emr-eks:job-history-tabs:acct-test",
      JSON.stringify({
        version: 1,
        activeTabId: "vc-1:job-1",
        tabs: [
          {
            id: "vc-1:job-1",
            jobId: "job-1",
            virtualClusterId: "vc-1",
            jobName: "restored-etl",
            openedAt: "2026-09-19T00:00:00.000Z",
            lastViewedAt: "2026-09-19T00:00:00.000Z",
            contentLength: 0
          }
        ]
      })
    );

    // Same path as Submit Job → Logs: the page mounts with an intent while
    // the account's tabs are still hydrating from localStorage.
    renderJobHistoryPage({
      logTabIntent: { jobId: "job-1", virtualClusterId: "vc-1", nonce: 1 }
    });

    expect(await screen.findByRole("tab", { name: "restored-etl" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(screen.getAllByRole("tab", { name: "restored-etl" })).toHaveLength(1);
  });

  it("looks up a missing local job id from AWS using the selected virtual cluster", async () => {
    const user = userEvent.setup();
    describeJobRun.mockResolvedValue({
      id: "job-remote-only",
      name: "remote-only-etl",
      state: "RUNNING",
      virtualClusterId: "vc-1",
      createdAt: "2026-06-10T00:20:00Z"
    });

    renderJobHistoryPage();

    await user.type(screen.getByPlaceholderText(/search job names/i), "job-remote-only{Enter}");
    expect(screen.getByText("No jobs match the current filters.")).toBeInTheDocument();
    const emptyResultRow = screen.getByRole("row", { name: /No jobs match the current filters/i });
    expect(within(emptyResultRow).getByRole("button", { name: /Find in AWS/i })).toBeInTheDocument();

    await user.click(within(emptyResultRow).getByRole("button", { name: /Find in AWS/i }));

    expect(describeJobRun).toHaveBeenCalledWith("job-remote-only", "vc-1");
    expect(screen.getByRole("heading", { name: "remote-only-etl" })).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: /Job run details/i })).toBeInTheDocument();
  });

  it("uses Enter to look up a submitted job id in AWS after local cache search is empty", async () => {
    const user = userEvent.setup();
    describeJobRun.mockResolvedValue({
      id: "job-remote-only",
      name: "remote-only-etl",
      state: "RUNNING",
      virtualClusterId: "vc-1",
      createdAt: "2026-06-10T00:20:00Z"
    });

    renderJobHistoryPage();

    await user.type(screen.getByPlaceholderText(/search job names/i), "job-remote-only{Enter}");
    expect(describeJobRun).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");

    expect(describeJobRun).toHaveBeenCalledWith("job-remote-only", "vc-1");
    expect(screen.getByRole("heading", { name: "remote-only-etl" })).toBeInTheDocument();
  });

  it("keeps search local-first and does not look up AWS while local rows match", async () => {
    const user = userEvent.setup();

    renderJobHistoryPage();

    await user.type(screen.getByPlaceholderText(/search job names/i), "running-etl{Enter}");

    expect(screen.getByRole("row", { name: /running-etl RUNNING/i })).toBeInTheDocument();
    expect(screen.queryByText("No jobs match the current filters.")).not.toBeInTheDocument();
    expect(describeJobRun).not.toHaveBeenCalled();
  });

  it("counts all matching pages before filtering by state and scopes counts to a search", async () => {
    const user = userEvent.setup();
    for (const state of ["PENDING", "SUBMITTED", "CANCEL_PENDING", "FAILED"] as const) {
      jobs.push({ ...jobs[0], id: state, name: "extra-" + state, state });
    }
    renderJobHistoryPage();
    const running = screen.getByRole("button", { name: "Running" });
    const failed = screen.getByRole("button", { name: "Failed" });
    expect(running).toHaveTextContent("Running3");
    expect(failed).toHaveTextContent("Failed2");
    await user.click(failed);
    expect(running).toHaveTextContent("Running3");
    expect(screen.getByText("extra-FAILED")).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText(/search job names/i), "extra-{Enter}");
    expect(running).toHaveTextContent("Running2");
    expect(failed).toHaveTextContent("Failed1");
  });

  it("combines state and time filters and restores them after a local exact-ID search", async () => {
    const user = userEvent.setup();
    renderJobHistoryPage();
    const statuses = screen.getByRole("group", { name: "Job state" });
    await user.click(within(statuses).getByRole("button", { name: "Running" }));
    await user.click(screen.getByRole("button", { name: "Creation time: Last 24 hours" }));
    await user.click(screen.getByRole("button", { name: "Last 30 days" }));
    expect(useJobRuns).toHaveBeenCalledWith("vc-1", true, undefined, true, undefined, {
      createdWithinHours: 720
    });
    expect(screen.queryByText("failed-etl")).not.toBeInTheDocument();

    const input = screen.getByPlaceholderText(/search job names/i);
    await user.type(input, "job-failed{Enter}");
    expect(screen.getByText("failed-etl")).toBeInTheDocument();
    expect(screen.getByText("Exact ID search includes all states and creation times.")).toBeInTheDocument();
    expect(describeJobRun).not.toHaveBeenCalled();

    await user.clear(input);
    expect(screen.queryByText("failed-etl")).not.toBeInTheDocument();
    expect(within(statuses).getByRole("button", { name: "Running" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Creation time: Last 30 days" })).toBeInTheDocument();
  });

  it("expands an empty failure filter and applies a complete custom date range", async () => {
    const user = userEvent.setup();
    jobs = jobs.filter((job) => job.state !== "FAILED");
    renderJobHistoryPage();
    await user.click(screen.getByRole("button", { name: "Failed" }));
    expect(screen.getByText("No failed jobs in the last 24 hours.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Expand to 7 days" }));
    expect(useJobRuns).toHaveBeenCalledWith("vc-1", true, undefined, true, undefined, {
      createdWithinHours: 168
    });
    await user.click(screen.getByRole("button", { name: "Creation time: Last 7 days" }));
    expect(screen.queryByRole("button", { name: /Last (hour|6 hours)/ })).not.toBeInTheDocument();
    const first = startOfMonth(new Date());
    const previous = subDays(first, 1);
    const day = (date: Date) => screen.getByRole("button", { name: new RegExp(format(date, "PPPP")) });
    await user.click(day(first));
    expect(screen.getByText("Select an end date")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /previous month/i }));
    await user.hover(day(previous));
    expect(screen.getByText("2 days selected")).toBeInTheDocument();
    expect(useJobRuns).toHaveBeenLastCalledWith("vc-1", true, undefined, true, undefined, {
      createdWithinHours: 168
    });
    await user.click(day(previous));
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
    expect(useJobRuns).toHaveBeenLastCalledWith("vc-1", true, undefined, true, undefined, {
      createdAfter: previous.toISOString(), createdBefore: endOfDay(first).toISOString()
    });

    await user.click(screen.getByRole("button", { name: /Creation time:/ }));
    await user.click(screen.getByRole("button", { name: /Start date/ }));
    const earlier = subDays(previous, 1);
    await user.click(day(earlier));
    expect(useJobRuns).toHaveBeenLastCalledWith("vc-1", true, undefined, true, undefined, {
      createdAfter: earlier.toISOString(), createdBefore: endOfDay(first).toISOString()
    });
  });

  it("discards an incomplete range and supports today and single-day selection", async () => {
    const user = userEvent.setup();
    renderJobHistoryPage();
    const trigger = screen.getByRole("button", { name: "Creation time: Last 24 hours" });
    const today = startOfDay(new Date());
    await user.click(trigger);
    await user.click(screen.getByRole("button", { name: /Today,/ }));
    await user.keyboard("{Escape}");
    expect(trigger).toHaveTextContent("Last 24 hours");
    await user.click(trigger);
    expect(screen.getByText("Select a start date")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Today" }));
    expect(trigger).toHaveTextContent(format(today, "MM/dd"));
    expect(useJobRuns).toHaveBeenLastCalledWith("vc-1", true, undefined, true, undefined, {
      createdAfter: today.toISOString(), createdBefore: endOfDay(today).toISOString()
    });
    await user.click(trigger);
    await user.click(screen.getByRole("button", { name: /previous month/i }));
    const lastDay = subDays(startOfMonth(today), 1);
    await user.click(screen.getByRole("button", { name: new RegExp(format(lastDay, "PPPP")) }));
    await user.keyboard("{Enter}");
    expect(useJobRuns).toHaveBeenLastCalledWith("vc-1", true, undefined, true, undefined, {
      createdAfter: lastDay.toISOString(), createdBefore: endOfDay(lastDay).toISOString()
    });
  });

  it("only shows Find in AWS when the submitted empty search looks like a job id", async () => {
    const user = userEvent.setup();

    renderJobHistoryPage();

    await user.type(screen.getByPlaceholderText(/search job names/i), "username{Enter}");
    const emptyResultRow = screen.getByRole("row", { name: /No jobs match the current filters/i });

    expect(within(emptyResultRow).queryByRole("button", { name: /Find in AWS/i })).not.toBeInTheDocument();
    expect(describeJobRun).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("reruns a failed job with sourceRequest via startJob", async () => {
    const user = userEvent.setup();
    const { toast } = await import("sonner");
    startMutate.mockImplementation((_request, options?: { onSuccess?: () => void }) => {
      options?.onSuccess?.();
    });
    renderJobHistoryPage();

    const failedJob = jobs.find((job) => job.id === "job-failed");
    await user.click(within(screen.getByRole("row", { name: /failed-etl FAILED/i })).getByRole("button", { name: /Rerun/i }));

    expect(startMutate).toHaveBeenCalledWith(failedJob?.sourceRequest, expect.any(Object));
    expect(toast.success).toHaveBeenCalledWith("Rerun · Daily ETL");
  });

  it("disables Path B Rerun while describe is in flight", async () => {
    const user = userEvent.setup();
    let resolveDescribe: (value: JobRunSummary) => void = () => undefined;
    describeJobRun.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDescribe = resolve;
        })
    );

    jobs = [
      {
        id: "job-failed-no-describe",
        name: "failed-no-describe",
        state: "FAILED",
        virtualClusterId: "vc-1",
        createdAt: "2026-06-10T00:01:00Z"
      }
    ];

    renderJobHistoryPage();

    const resubmitButton = screen.getByRole("button", { name: /Rerun/i });
    await user.click(resubmitButton);

    expect(describeJobRun).toHaveBeenCalledTimes(1);
    expect(resubmitButton).toBeDisabled();

    await user.click(resubmitButton);
    expect(describeJobRun).toHaveBeenCalledTimes(1);

    resolveDescribe({
      id: "job-failed-no-describe",
      name: "failed-no-describe",
      state: "FAILED",
      virtualClusterId: "vc-1",
      createdAt: "2026-06-10T00:01:00Z",
      describeDetails: {
        executionRoleArn: "arn:aws:iam::123456789012:role/EMR",
        releaseLabel: "emr-7.2.0-latest",
        jobDriver: {
          type: "sparkSubmit",
          entryPoint: "s3://bucket/app.jar",
          entryPointArguments: [],
          sparkSubmitParameters: "--class Main"
        }
      }
    });

    await waitFor(() => {
      expect(resubmitButton).not.toBeDisabled();
    });
  });

  it("opens Submit Source flow when Rerun has no sourceRequest", async () => {
    const user = userEvent.setup();
    const onOpenSubmit = vi.fn();
    const setPendingSourceSubmit = vi.fn();
    const originalSetPending = useSessionStore.getState().setPendingSourceSubmit;
    useSessionStore.setState({ setPendingSourceSubmit });

    jobs = [
      {
        id: "job-failed-no-source",
        name: "failed-no-source",
        state: "FAILED",
        virtualClusterId: "vc-1",
        createdAt: "2026-06-10T00:01:00Z",
        describeDetails: {
          executionRoleArn: "arn:aws:iam::123456789012:role/EMR",
          releaseLabel: "emr-7.2.0-latest",
          jobDriver: {
            type: "sparkSubmit",
            entryPoint: "s3://bucket/app.jar",
            entryPointArguments: ["--date", "2026-06-10"],
            sparkSubmitParameters: "--class Main"
          }
        }
      }
    ];

    renderJobHistoryPage({ onOpenSubmit });

    await user.click(screen.getByRole("button", { name: /Rerun/i }));

    expect(setPendingSourceSubmit).toHaveBeenCalledWith({
      payload: expect.objectContaining({
        name: "failed-no-source",
        virtualClusterId: "vc-1",
        executionRoleArn: "arn:aws:iam::123456789012:role/EMR",
        releaseLabel: "emr-7.2.0-latest",
        jobDriver: {
          sparkSubmitJobDriver: {
            entryPoint: "s3://bucket/app.jar",
            entryPointArguments: ["--date", "2026-06-10"],
            sparkSubmitParameters: "--class Main"
          }
        }
      }),
      virtualClusterId: "vc-1"
    });
    expect(onOpenSubmit).toHaveBeenCalled();

    useSessionStore.setState({ setPendingSourceSubmit: originalSetPending });
  });

  it("shows unsupported toast when Rerun describe is sparkSql", async () => {
    const user = userEvent.setup();
    jobs = [
      {
        id: "job-failed-spark-sql",
        name: "failed-spark-sql",
        state: "FAILED",
        virtualClusterId: "vc-1",
        createdAt: "2026-06-10T00:01:00Z",
        describeDetails: {
          executionRoleArn: "arn:aws:iam::123456789012:role/EMR",
          releaseLabel: "emr-7.2.0-latest",
          jobDriver: {
            type: "sparkSql",
            sparkSqlParameters: "SELECT 1"
          }
        }
      }
    ];

    renderJobHistoryPage();

    await user.click(screen.getByRole("button", { name: /Rerun/i }));

    expect(toastError).toHaveBeenCalledWith("Source Rerun currently supports sparkSubmit jobs only.");
  });

  it("shows a friendly message when AWS cannot find the searched job id", async () => {
    const user = userEvent.setup();
    describeJobRun.mockRejectedValue({
      kind: "aws",
      code: "AwsSdkError",
      message: "service error",
      service: "emr-containers"
    });

    renderJobHistoryPage();

    await user.type(screen.getByPlaceholderText(/search job names/i), "job-missing{Enter}");
    const emptyResultRow = screen.getByRole("row", { name: /No jobs match the current filters/i });
    await user.click(within(emptyResultRow).getByRole("button", { name: /Find in AWS/i }));

    expect(toastError).toHaveBeenCalledWith(
      "Job job-missing was not found in AWS EMR for virtual cluster vc-1. Check the Job ID and selected Virtual Cluster."
    );
    expect(screen.getByText(/Job job-missing was not found in AWS EMR/i)).toBeInTheDocument();
  });
});

function makeJobs(): JobRunSummary[] {
  const base: JobRunSummary[] = [
    {
      id: "job-running",
      name: "running-etl",
      state: "RUNNING",
      virtualClusterId: "vc-1",
      createdAt: "2026-06-10T00:00:00Z"
    },
    {
      id: "job-completed-duration",
      name: "completed-duration",
      state: "COMPLETED",
      virtualClusterId: "vc-1",
      createdAt: "2026-06-10T00:00:00Z",
      startedAt: "2026-06-10T00:00:30Z",
      finishedAt: "2026-06-10T00:02:00Z"
    },
    {
      id: "job-cancelled",
      name: "cancelled-etl",
      state: "CANCELLED",
      virtualClusterId: "vc-1",
      createdAt: "2026-06-10T00:00:30Z"
    },
    {
      id: "job-failed",
      name: "failed-etl",
      state: "FAILED",
      virtualClusterId: "vc-1",
      createdAt: "2026-06-10T00:01:00Z",
      sourceRequest: {
        name: "failed-etl",
        templateName: "Daily ETL",
        virtualClusterId: "vc-1",
        executionRoleArn: "arn:aws:iam::123456789012:role/EMR",
        releaseLabel: "emr-7.2.0-latest",
        application: { type: "jar", jarPath: "s3://bucket/app.jar", mainClass: "Main" },
        arguments: [],
        resources: {
          driverCores: 1,
          driverMemory: "2G",
          executorCores: 2,
          executorMemory: "4G",
          executorInstances: 2
        },
        sparkConfig: {},
        jobDriver: {
          sparkSubmitJobDriver: {
            entryPoint: "s3://bucket/app.jar",
            entryPointArguments: [],
            sparkSubmitParameters: "--class Main"
          }
        }
      }
    }
  ];

  return [
    ...base,
    ...Array.from({ length: 18 }, (_, index) => ({
      id: `job-paged-${index + 1}`,
      name: `paged-job-${index + 1}`,
      state: "COMPLETED" as const,
      virtualClusterId: "vc-1",
      createdAt: `2026-06-10T00:${String(index + 2).padStart(2, "0")}:00Z`
    }))
  ];
}

function mockHistoryResults(sourceJobs: JobRunSummary[], keyword?: string, filter?: JobHistoryFilter) {
  const exact = sourceJobs.find((job) => job.id === filter?.exactId);
  if (exact) return [exact];
  const normalized = keyword?.trim().toLowerCase();
  return sourceJobs.filter((job) => (
    (!filter?.states || filter.states.includes(job.state)) &&
    (!filter?.createdAfter || Date.parse(job.createdAt) >= Date.parse(filter.createdAfter)) &&
    (!filter?.createdBefore || Date.parse(job.createdAt) <= Date.parse(filter.createdBefore)) &&
    (!normalized || [job.name, job.id].some((value) => value.toLowerCase().includes(normalized)))
  ));
}
