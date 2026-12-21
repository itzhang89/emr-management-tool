import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";
import { AppShell } from "./AppShell";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { AccountTemplateVariables } from "@/types/domain";

const setActiveAccountMutate = vi.fn();
const submitMfaCode = vi.fn();
const saveAccountVariables = vi.fn();
const accountVariablesById: Record<string, AccountTemplateVariables> = {
  "acct-test": { ENV: { value: "test" } },
  "acct-prod": { ENV: { value: "prod" } }
};

vi.mock("@/hooks/useAccountTemplateVariables", () => ({
  useAccountTemplateVariables: (accountId: string) => ({ data: accountVariablesById[accountId] }),
  useSaveAccountTemplateVariables: (accountId: string) => ({
    mutateAsync: (variables: AccountTemplateVariables) => saveAccountVariables(accountId, variables),
    isPending: false
  })
}));

function renderAppShell(queryClient: QueryClient) {
  return render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AppShell />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

vi.mock("@/hooks/useAwsSettings", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/hooks/useAwsSettings")>(),
  useAwsAccounts: () => ({
    data: [
      {
        id: "acct-test",
        name: "Test",
        region: "us-east-1",
        accessKeyIdMasked: "AKIA****",
        isActive: true
      },
      {
        id: "acct-prod",
        name: "Production",
        region: "us-west-2",
        accessKeyIdMasked: "AKIB****",
        isActive: false,
        authMethod: "mfaSession",
        sessionExpiresAt: "2020-01-01T00:00:00.000Z"
      }
    ],
    isLoading: false
  }),
  useActiveAwsAccount: () => ({
    data: {
      id: "acct-test", name: "Test", region: "us-east-1", accessKeyIdMasked: "AKIA****", isActive: true,
      identity: { arn: "arn:aws:iam::123456789012:user/alice", account: "123456789012", userId: "id" }
    }
  }),
  useSetActiveAwsAccount: () => ({ mutate: setActiveAccountMutate, isPending: false }),
  useSubmitAwsMfaCode: () => ({ mutateAsync: submitMfaCode, isPending: false })
}));

vi.mock("@/hooks/useTemplates", () => ({
  useTemplates: () => ({
    data: {
      resourceTemplates: [
        {
          id: "tiny",
          name: "Tiny",
          resources: {
            driverCores: 1,
            driverMemory: "1G",
            executorCores: 1,
            executorMemory: "1G",
            executorInstances: 1
          },
          builtIn: true,
          createdAt: "2026-06-10T00:00:00Z",
          updatedAt: "2026-06-10T00:00:00Z"
        }
      ]
    }
  }),
  useCreateTemplate: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateTemplate: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteTemplate: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDuplicateTemplate: () => ({ mutate: vi.fn(), isPending: false })
}));

vi.mock("@/hooks/useJobConfigTemplates", () => ({
  useJobConfigTemplates: () => ({
    data: [
      {
        id: "daily-etl",
        name: "Daily ETL Jar",
        payloadTemplate: "{}",
        customVariables: [],
        defaultResourceTemplateId: "tiny",
        builtIn: true,
        createdAt: "2026-06-10T00:00:00Z",
        updatedAt: "2026-06-10T00:00:00Z"
      }
    ]
  }),
  useSubmitUser: () => ({ data: "tester" }),
  useCreateJobConfigTemplate: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useImportJobConfigTemplate: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateJobConfigTemplate: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSetJobConfigTemplateScope: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteJobConfigTemplate: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDuplicateJobConfigTemplate: () => ({ mutate: vi.fn(), isPending: false })
}));

vi.mock("@/hooks/useEmr", () => ({
  useVirtualClusters: () => ({ data: { clusters: [] } }),
  useDashboardJobRuns: () => ({ data: [], isFetching: false }),
  useJobRuns: () => ({
    data: [
      {
        id: "job-running",
        name: "running-etl",
        state: "RUNNING",
        virtualClusterId: "vc-1",
        createdAt: "2026-06-10T00:00:00Z"
      },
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
    ],
    isLoading: false,
    error: null
  }),
  useSubmissionHistory: () => ({ data: [], isLoading: false, error: null, isFetching: false }),
  useDescribeJobRun: () => ({ data: undefined, isLoading: false, error: null }),
  useJobLogConfiguration: () => ({ data: undefined, isLoading: false, error: null }),
  useCancelJobRun: () => ({ mutate: vi.fn(), isPending: false }),
  useStartJobRun: () => ({ mutate: vi.fn(), isPending: false })
}));

vi.mock("@/services/emrService", () => ({
  emrService: {
    describeJobRun: vi.fn(async () => ({
      id: "job-running",
      name: "running-etl",
      state: "RUNNING",
      virtualClusterId: "vc-1",
      createdAt: "2026-06-10T00:00:00Z"
    }))
  }
}));

const updaterMocks = vi.hoisted(() => ({
  checkForUpdate: vi.fn().mockResolvedValue({ status: "no-update" }),
  install: vi.fn().mockResolvedValue(undefined)
}));

vi.mock("@/services/appUpdater", () => ({
  appUpdater: {
    checkForUpdate: updaterMocks.checkForUpdate
  }
}));

vi.mock("@/hooks/useLogs", () => ({
  useJobLogStreams: () => ({
    data: { jobId: "job-running", streams: [] },
    isLoading: false,
    error: null,
    refetch: vi.fn()
  }),
  useJobLogs: () => ({
    data: { jobId: "job-running", entries: [] },
    isLoading: false,
    error: null,
    refetch: vi.fn()
  }),
  useS3JobLogObjects: () => ({
    data: { bucket: "logs-bucket", objects: [] },
    isLoading: false,
    error: null,
    refetch: vi.fn()
  }),
  useS3JobLogObject: () => ({
    data: undefined,
    isLoading: false,
    error: null,
    refetch: vi.fn()
  })
}));

describe("AppShell", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updaterMocks.checkForUpdate.mockResolvedValue({ status: "no-update" });
    updaterMocks.install.mockResolvedValue(undefined);
    setActiveAccountMutate.mockImplementation((_accountId: string, options?: { onSuccess?: () => void }) => {
      options?.onSuccess?.();
    });
  });

  // jsdom does no layout, so this guards the classes the viewport pinning
  // depends on rather than the resulting heights: `min-h-screen` let the
  // document grow past 100vh as soon as a tall child showed up — the DBHub
  // second level under the nav was the one that did it — which handed the
  // window a scrollbar and left the viewport-pinned pages (DBHub, Logs, S3,
  // Submit) short of the bottom edge.
  it("pins the shell to the viewport and scrolls the nav instead of the window", () => {
    const queryClient = new QueryClient();
    const { container } = renderAppShell(queryClient);

    const shell = container.firstElementChild;
    expect(shell).toHaveClass("h-screen", "overflow-hidden");
    expect(shell).not.toHaveClass("min-h-screen");
    expect(screen.getByRole("navigation", { name: "Primary" })).toHaveClass("min-h-0", "overflow-y-auto");
    expect(screen.getByRole("main")).toHaveClass("overflow-y-auto");
  });

  it("lists the sidebar pages in the requested order", () => {
    const queryClient = new QueryClient();
    renderAppShell(queryClient);

    const labels = within(screen.getByRole("navigation", { name: "Primary" }))
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"));

    expect(labels).toEqual([
      "Job History",
      "Submit Job",
      "Dashboard",
      "Templates",
      "S3 Browser",
      "DBHub",
      "Virtual Clusters",
      "Secrets"
    ]);
  });

  it("shows shortcuts in visual order and on focus in the collapsed sidebar", async () => {
    const user = userEvent.setup();
    renderAppShell(new QueryClient());
    const nav = screen.getByRole("navigation", { name: "Primary" });
    const groups = within(nav).getAllByRole("group");
    expect(groups.map((group) => group.getAttribute("aria-label"))).toEqual(["Jobs", "Data", "Resources"]);
    const history = within(groups[0]).getByRole("button", { name: "Job History" });
    expect(history).toHaveTextContent(/(Ctrl|⌘)\+1/);
    expect(within(groups[1]).getByRole("button", { name: "DBHub" })).toHaveTextContent(/\+6/);
    expect(screen.getByRole("button", { name: "Settings" })).toHaveTextContent(/\+,/);
    const collapse = screen.getByRole("button", { name: "Collapse navigation" });
    await user.click(collapse);
    await user.tab();
    await user.tab({ shift: true });
    expect(collapse).toHaveFocus();
    act(() => history.focus());
    expect(await screen.findByRole("tooltip")).toHaveTextContent(/Job History.*\+1/);
    await user.keyboard("{Meta>}0{/Meta}");
    expect(screen.getByRole("button", { name: "Settings" })).not.toHaveAttribute("aria-current");
    await user.keyboard("{Meta>},{/Meta}");
    expect(await screen.findByRole("button", { name: "Settings", current: "page" })).toBeInTheDocument();
  });

  // Settings hangs below the list that scrolls, so it holds its place as the
  // nav grows (a pinned DBHub connection is enough to scroll the list).
  it("pins AI Assistant and Settings at the sidebar's foot instead of inside the scrolling nav", () => {
    const queryClient = new QueryClient();
    renderAppShell(queryClient);

    const navigation = screen.getByRole("navigation", { name: "Primary" });
    expect(within(navigation).queryByRole("button", { name: "AI Assistant" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "AI Assistant" }).parentElement)
      .toBe(screen.getByRole("button", { name: "Settings" }).parentElement);
    expect(within(navigation).queryByRole("button", { name: "Settings" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Settings" })).toBeInTheDocument();
  });

  it("opens Submit Job by default and switches pages from the sidebar", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    renderAppShell(queryClient);

    // No PageHeader here either — the sidebar entry names the page — so its
    // own Template/Source tabs are what prove the body rendered.
    expect(within(screen.getByRole("main")).getByRole("tab", { name: "Template" })).toBeInTheDocument();
    expect(within(screen.getByRole("main")).getByRole("tab", { name: "Source" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Job History/i }));

    // No PageHeader on this page any more — its own tab names it — so the
    // search box is what proves the page rendered.
    expect(await screen.findByPlaceholderText(/Search job names/i)).toBeInTheDocument();
  });

  it("collapses the sidebar to icon-only navigation", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    renderAppShell(queryClient);

    const navigation = screen.getByRole("navigation", { name: "Primary" });
    const jobHistory = within(navigation).getByRole("button", { name: "Job History" });
    const label = within(jobHistory).getByText("Job History").parentElement;
    expect(label).toHaveAttribute("aria-hidden", "false");

    await user.click(screen.getByRole("button", { name: /Collapse navigation/i }));

    expect(label).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("button", { name: /Expand navigation/i })).toHaveAttribute("aria-expanded", "false");
    expect(within(navigation).getByRole("button", { name: "Job History" })).toBe(jobHistory);
    await user.click(jobHistory);
    expect(await screen.findByPlaceholderText(/Search job names/i)).toBeInTheDocument();
  });

  it("opens Templates as a standalone page with Application Config as the default tab", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    renderAppShell(queryClient);

    expect(screen.getByRole("button", { name: "Templates" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Templates" }));

    const appConfig = await screen.findByRole("tab", { name: "Application Config" });
    expect(appConfig).toHaveAttribute("data-state", "active");
    expect(screen.queryByRole("heading", { name: "Templates" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Application Config" })).not.toBeInTheDocument();
    expect(within(screen.getByRole("tabpanel")).queryByText("Application and resource templates")).not.toBeInTheDocument();
  });

  it("keeps a template draft until navigation is confirmed", async () => {
    const user = userEvent.setup();
    renderAppShell(new QueryClient());
    await user.click(screen.getByRole("button", { name: "Templates" }));
    await user.click(await screen.findByRole("button", { name: "New template" }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "draft");
    const history = screen.getByRole("button", { name: "Job History" });
    await user.click(history);
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.getByDisplayValue("draft")).toBeInTheDocument();
    await user.click(history);
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(await screen.findByPlaceholderText(/Search job names/i)).toBeInTheDocument();
  });

  it("switches Resource Templates inside the Templates page", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    renderAppShell(queryClient);

    await user.click(screen.getByRole("button", { name: "Templates" }));
    await user.click(screen.getByRole("tab", { name: "Resource Templates" }));

    expect(screen.getByRole("tab", { name: "Resource Templates" })).toHaveAttribute("data-state", "active");
    expect(screen.getByRole("button", { name: "Resource Template" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Resource Templates" })).not.toBeInTheDocument();
  });

  it("shows copyable built-ins and manages only the active account's template variables", async () => {
    const user = userEvent.setup();
    const copy = vi.spyOn(navigator.clipboard, "writeText");
    renderAppShell(new QueryClient());

    await user.click(screen.getByRole("button", { name: "Templates" }));
    await user.click(await screen.findByRole("tab", { name: "Account Variables" }));
    const panel = within(screen.getByRole("tabpanel", { name: "Account Variables" }));
    expect(panel.getByText(/Current account: Test/)).toBeInTheDocument();
    expect(panel.queryByRole("combobox")).not.toBeInTheDocument();
    expect(panel.queryByText(/template_name uses the actual name/)).not.toBeInTheDocument();
    await user.click(panel.getByText("Built-in variables"));
    expect(await panel.findByText(/template_name uses the actual name/)).toBeInTheDocument();
    expect(panel.getByText("Daily ETL Jar")).toBeInTheDocument();
    expect(panel.getByText("123456789012")).toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: "Copy value of submitUser" }));
    expect(copy).toHaveBeenCalledWith("tester");
    await user.click(panel.getByRole("button", { name: "Copy value of AWS_USERNAME" }));
    expect(copy).toHaveBeenCalledWith("alice");

    const environment = panel.getByRole("textbox", { name: "Variable value 1" });
    expect(environment).toHaveValue("test");
    await user.clear(environment);
    await user.type(environment, "testing");
    await user.click(panel.getByRole("button", { name: "Add Variable" }));
    await user.type(panel.getByRole("textbox", { name: "Variable name 2" }), "BUCKET");
    await user.type(panel.getByRole("textbox", { name: "Variable value 2" }), "test-jobs");
    await user.type(panel.getByRole("textbox", { name: "Variable description 2" }), "Job output bucket");
    await user.click(panel.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveAccountVariables).toHaveBeenLastCalledWith(
      "acct-test", { ENV: { value: "testing" }, BUCKET: { value: "test-jobs", description: "Job output bucket" } }
    ));
    await user.hover(panel.getByRole("textbox", { name: "Variable name 2" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Job output bucket");
    await user.unhover(panel.getByRole("textbox", { name: "Variable name 2" }));

    await user.click(panel.getByRole("button", { name: ".env" }));
    const env = panel.getByRole("textbox", { name: "Edit variables as .env" });
    expect(env).toHaveValue("ENV=testing\nBUCKET=test-jobs  # Job output bucket");
    fireEvent.change(env, { target: { value: "BUCKET=test-jobs\ndate=reserved" } });
    await user.click(panel.getByRole("button", { name: "Save" }));
    expect(panel.getByRole("alert")).toHaveTextContent("Line 2: Invalid or reserved variable name.");
    expect(saveAccountVariables).toHaveBeenCalledTimes(1);

    fireEvent.change(env, { target: { value: '# changed\nBUCKET="new # bucket"  # Updated bucket description' } });
    await user.click(panel.getByRole("button", { name: "Form" }));
    expect(panel.queryByRole("textbox", { name: "Variable name 2" })).not.toBeInTheDocument();
    expect(panel.getByRole("textbox", { name: "Variable value 1" })).toHaveValue("new # bucket");
    expect(panel.getByRole("textbox", { name: "Variable description 1" })).toHaveValue("Updated bucket description");
    await user.click(panel.getByRole("button", { name: ".env" }));
    await user.click(panel.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveAccountVariables).toHaveBeenLastCalledWith(
      "acct-test", { BUCKET: { value: "new # bucket", description: "Updated bucket description" } }
    ));
    await user.click(panel.getByRole("button", { name: "Form" }));
    await user.click(panel.getByRole("button", { name: "Remove variable 1" }));
    const dialogName = "Delete variable “BUCKET”?";
    const confirmation = within(screen.getByRole("dialog", { name: dialogName }));
    await user.click(confirmation.getByRole("button", { name: "Cancel" }));
    expect(panel.getByRole("textbox", { name: "Variable name 1" })).toHaveValue("BUCKET");
    await user.click(panel.getByRole("button", { name: "Remove variable 1" }));
    await user.click(within(screen.getByRole("dialog", { name: dialogName })).getByRole("button", { name: "Delete" }));
    expect(panel.queryByRole("textbox", { name: "Variable name 1" })).not.toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveAccountVariables).toHaveBeenLastCalledWith("acct-test", {}));
  });

  it("opens the account dialog from the account summary and switches accounts", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    renderAppShell(queryClient);

    await user.click(screen.getByRole("button", { name: /Switch AWS account/i }));
    const dialog = screen.getByRole("dialog", { name: /Switch AWS Account/i });
    expect(within(dialog).getByText("Production")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: /Use/i }));

    expect(setActiveAccountMutate).toHaveBeenCalledWith("acct-prod", expect.any(Object));
    expect(screen.queryByRole("dialog", { name: /Switch AWS Account/i })).not.toBeInTheDocument();
  });

  it("waits for an explicit switch before asking for MFA and resumes it after verification", async () => {
    const user = userEvent.setup();
    setActiveAccountMutate.mockImplementationOnce((_id, { onError }) => {
      onError({ code: "MfaCodeRequired" });
    });
    submitMfaCode.mockResolvedValueOnce({ identity: { account: "123456789012" } });
    render(<App />);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(setActiveAccountMutate).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /Switch AWS account/i }));
    const switchDialog = screen.getByRole("dialog", { name: "Switch AWS Account" });
    await user.click(within(switchDialog).getByRole("option", { name: "Production" }));
    expect(setActiveAccountMutate).not.toHaveBeenCalled();

    await user.click(within(switchDialog).getByRole("button", { name: "Use" }));
    const mfa = screen.getByRole("dialog", { name: "Enter MFA Code" });
    expect(mfa).toHaveTextContent("Production");
    expect(setActiveAccountMutate).toHaveBeenCalledTimes(1);

    await user.type(within(mfa).getByLabelText("MFA token"), "123456");
    await user.click(within(mfa).getByRole("button", { name: "Continue" }));
    expect(submitMfaCode).toHaveBeenCalledWith({ accountId: "acct-prod", tokenCode: "123456" });
    expect(setActiveAccountMutate).toHaveBeenCalledTimes(2);
    expect(setActiveAccountMutate).toHaveBeenLastCalledWith("acct-prod", expect.any(Object));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens a job's logs as a tab inside Job History", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    renderAppShell(queryClient);

    await user.click(screen.getByRole("button", { name: /Job History/i }));
    await screen.findByPlaceholderText(/Search job names/i);
    await user.click(within(screen.getByRole("row", { name: /running-etl RUNNING/i })).getByRole("button", { name: /Logs/i }));

    // Logs are a tab beside the list now, not a page of their own.
    expect(await screen.findByRole("tab", { name: "running-etl" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Job History" })).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/Manual CloudWatch log group/i)).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/Job-level stream prefix/i)).not.toBeInTheDocument();
  });

  it("opens Submit Job when Rerun has no sourceRequest", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    renderAppShell(queryClient);

    await user.click(screen.getByRole("button", { name: /Job History/i }));
    await screen.findByPlaceholderText(/Search job names/i);
    await user.click(
      within(screen.getByRole("row", { name: /failed-no-source FAILED/i })).getByRole("button", { name: /Rerun/i })
    );

    expect(await screen.findByRole("tab", { name: "Template" })).toBeInTheDocument();
  });

  it("opens the shortcuts dialog with the global shortcut in browser mode", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    renderAppShell(queryClient);

    await user.keyboard("{Meta>}{Shift>}/{/Shift}{/Meta}");

    expect(await screen.findByRole("dialog", { name: /Keyboard shortcuts/i })).toBeInTheDocument();
    expect(within(screen.getByRole("dialog", { name: /Keyboard shortcuts/i })).getByText("Run query")).toBeInTheDocument();
  });

  it("toggles the sidebar with the global shortcut", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    renderAppShell(queryClient);

    expect(screen.getByRole("button", { name: /Collapse navigation/i })).toBeInTheDocument();

    await user.keyboard("{Meta>}/{/Meta}");

    expect(await screen.findByRole("button", { name: /Expand navigation/i })).toBeInTheDocument();

    await user.keyboard("{Meta>}/{/Meta}");

    expect(await screen.findByRole("button", { name: /Collapse navigation/i })).toBeInTheDocument();
  });

  it("opens the account dialog with the global shortcut", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    renderAppShell(queryClient);

    expect(screen.getByRole("button", { name: "Switch AWS account" })).toHaveTextContent(/(⌘|Ctrl)\+E/);
    await user.keyboard("{Meta>}e{/Meta}");

    expect(await screen.findByRole("dialog", { name: /Switch AWS Account/i })).toBeInTheDocument();
  });

  it("selects the active account on open and cycles selection with Meta+E", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    renderAppShell(queryClient);

    await user.keyboard("{Meta>}e{/Meta}");
    const dialog = await screen.findByRole("dialog", { name: /Switch AWS Account/i });

    expect(within(dialog).getByText("Next account").parentElement).toHaveTextContent(/(⌘|Ctrl)\+E/);
    expect(within(dialog).getByRole("option", { name: /Test/i })).toHaveAttribute("aria-selected", "true");
    expect(within(dialog).getByRole("option", { name: /Production/i })).toHaveAttribute("aria-selected", "false");

    await user.keyboard("{Meta>}e{/Meta}");

    expect(within(dialog).getByRole("option", { name: /Production/i })).toHaveAttribute("aria-selected", "true");
    expect(within(dialog).getByRole("option", { name: /Test/i })).toHaveAttribute("aria-selected", "false");

    await user.keyboard("{Meta>}e{/Meta}");

    expect(within(dialog).getByRole("option", { name: /Test/i })).toHaveAttribute("aria-selected", "true");
  });

  it("selects accounts with the arrow keys and activates the selection with Enter", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    renderAppShell(queryClient);

    await user.keyboard("{Meta>}e{/Meta}");
    const dialog = await screen.findByRole("dialog", { name: /Switch AWS Account/i });
    const listbox = within(dialog).getByRole("listbox", { name: "AWS accounts" });
    const active = within(listbox).getByRole("option", { name: "Test" });
    const production = within(listbox).getByRole("option", { name: "Production" });
    expect(listbox).toHaveFocus();
    expect(active).toHaveAttribute("aria-selected", "true");
    expect(within(dialog).getByText("Select account")).toBeVisible();
    expect(within(dialog).getByText("Activate account")).toBeVisible();
    await user.keyboard("{ArrowDown}");
    expect(production).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowUp}");
    expect(active).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowDown}");
    expect(setActiveAccountMutate).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");

    expect(setActiveAccountMutate).toHaveBeenCalledWith("acct-prod", expect.any(Object));
    expect(screen.queryByRole("dialog", { name: /Switch AWS Account/i })).not.toBeInTheDocument();
  });

  it("updates selection on single click without switching accounts", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    renderAppShell(queryClient);

    await user.click(screen.getByRole("button", { name: /Switch AWS account/i }));
    const dialog = screen.getByRole("dialog", { name: /Switch AWS Account/i });

    await user.click(within(dialog).getByRole("option", { name: /Production/i }));

    expect(within(dialog).getByRole("option", { name: /Production/i })).toHaveAttribute("aria-selected", "true");
    expect(setActiveAccountMutate).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: /Switch AWS Account/i })).toBeInTheDocument();
  });

  it("activates an account on double click", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    renderAppShell(queryClient);

    await user.click(screen.getByRole("button", { name: /Switch AWS account/i }));
    const dialog = screen.getByRole("dialog", { name: /Switch AWS Account/i });

    await user.dblClick(within(dialog).getByRole("option", { name: /Production/i }));

    expect(setActiveAccountMutate).toHaveBeenCalledWith("acct-prod", expect.any(Object));
    expect(screen.queryByRole("dialog", { name: /Switch AWS Account/i })).not.toBeInTheDocument();
  });

  it("closes the account dialog with Escape without switching accounts", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    renderAppShell(queryClient);

    const navigation = screen.getByRole("button", { name: "Collapse navigation" });
    act(() => navigation.focus());
    await user.keyboard("{Meta>}e{/Meta}");
    const dialog = await screen.findByRole("dialog", { name: /Switch AWS Account/i });
    const accounts = within(dialog).getByRole("listbox");
    expect(accounts).toHaveFocus();
    await user.tab({ shift: true });
    expect(accounts).toHaveFocus();
    const close = within(dialog).getByRole("button", { name: "Close" });
    act(() => close.focus());
    await user.tab();
    expect(close).toHaveFocus();

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("dialog", { name: /Switch AWS Account/i })).not.toBeInTheDocument();
    await waitFor(() => expect(document.body).toHaveFocus());
    expect(setActiveAccountMutate).not.toHaveBeenCalled();
  });

  it("navigates pages with number shortcuts", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    renderAppShell(queryClient);

    await user.keyboard("{Meta>}1{/Meta}");

    expect(await screen.findByPlaceholderText(/Search job names/i)).toBeInTheDocument();

    await user.keyboard("{Meta>}2{/Meta}");
    expect(await screen.findByRole("tab", { name: "Template" })).toBeInTheDocument();

    await user.keyboard("{Meta>}6{/Meta}");

    // The DBHub page has no PageHeader; its fixed tab bar is the identity marker.
    expect(await screen.findByRole("tab", { name: "Glue Catalog" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Overview" })).toBeInTheDocument();
  });

  it("shows the running version beside the pinned Settings entry", () => {
    renderAppShell(new QueryClient());

    // The sidebar reads the build's own version, which the About dialog also
    // reports — showing it here means a tester can tell which build they are on
    // without leaving the page they are on.
    expect(screen.getByTestId("sidebar-version")).toHaveTextContent(/Version:/);
  });

  it("checks for updates on launch and only shows the update button when one is available", async () => {
    const user = userEvent.setup();
    let finishInstall = () => {};
    updaterMocks.install.mockImplementationOnce(
      () => new Promise<void>((resolve) => {
        finishInstall = resolve;
      })
    );
    updaterMocks.checkForUpdate.mockResolvedValue({
      status: "available",
      version: "0.2.0",
      install: updaterMocks.install
    });

    renderAppShell(new QueryClient());

    const updateButton = await screen.findByTestId("sidebar-update-button");
    expect(updaterMocks.checkForUpdate).toHaveBeenCalledOnce();

    await user.hover(updateButton);
    expect(await screen.findAllByText("Version 0.2.0 is available.")).not.toHaveLength(0);

    await user.click(updateButton);
    expect(updaterMocks.install).toHaveBeenCalledOnce();
    expect(updateButton).toBeDisabled();
    expect(updateButton).toHaveAccessibleName("Downloading update...");

    const reportProgress = updaterMocks.install.mock.calls[0][0];
    act(() => reportProgress(24));
    const progress = screen.getByRole("progressbar", { name: "Update download progress" });
    expect(progress).toHaveTextContent("24%");
    await user.click(screen.getByRole("button", { name: "Collapse navigation" }));
    act(() => reportProgress(100));
    expect(progress).toBeVisible();
    expect(progress).toHaveTextContent("100%");
    expect(updateButton).toHaveAccessibleName("Installing...");

    await act(async () => finishInstall());
    expect(progress).not.toBeInTheDocument();
    expect(updateButton).not.toBeInTheDocument();
  });

  it("hides the sidebar update button when no newer version exists", async () => {
    updaterMocks.checkForUpdate.mockResolvedValue({ status: "no-update" });

    renderAppShell(new QueryClient());

    await waitFor(() => {
      expect(updaterMocks.checkForUpdate).toHaveBeenCalled();
    });
    expect(screen.queryByTestId("sidebar-update-button")).not.toBeInTheDocument();
  });

  it("cycles pages with bracket shortcuts", async () => {
    const queryClient = new QueryClient();
    renderAppShell(queryClient);

    expect(screen.getByRole("tab", { name: "Template" })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "[", code: "BracketLeft", metaKey: true });

    expect(await screen.findByPlaceholderText(/Search job names/i)).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "]", code: "BracketRight", metaKey: true });

    expect(await screen.findByRole("tab", { name: "Template" })).toBeInTheDocument();
  });
});
