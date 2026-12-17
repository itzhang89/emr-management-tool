import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SubmitJobPage } from "@/pages/SubmitJobPage";
import { formatSourceJobPayload } from "@/services/startJobPayload";
import { writeSubmitJobFormCache, writeSubmitJobLastTemplate } from "@/services/submitJobFormStorage";
import type { StartJobPayloadJson } from "@/services/startJobPayload";
import type { AccountTemplateVariables } from "@/types/domain";

const mocks = vi.hoisted(() => {
  const defaultJobConfigTemplate = {
    id: "daily-etl",
    name: "Daily ETL Jar",
    payloadTemplate: `{
          "name": "daily-\${submitUser}",
          "virtualClusterId": "\${virtualClusterId}",
          "executionRoleArn": "arn:aws:iam::123456789012:role/EMR",
          "releaseLabel": "emr-7.2.0-latest",
          "jobDriver": {
            "sparkSubmitJobDriver": {
              "entryPoint": "s3://bucket/app.jar",
              "entryPointArguments": [],
              "sparkSubmitParameters": "--class com.example.Main"
            }
          }
        }`,
    customVariables: [{ name: "ENV", type: "text", description: "Runtime environment name", required: false }],
    defaultResourceTemplateId: "tiny",
    createdAt: "",
    updatedAt: ""
  };

  return {
    defaultJobConfigTemplate,
    clusterState: "RUNNING",
    accountVariables: {} as AccountTemplateVariables,
    startJobRun: vi.fn(),
    createJobConfigTemplate: vi.fn(),
    toastError: vi.fn(),
    toastSuccess: vi.fn(),
    useSubmissionHistory: vi.fn(),
    jobConfigTemplates: [defaultJobConfigTemplate],
    sessionState: {
    selectedVirtualClusterId: "vc-1" as string | undefined,
    setSelectedVirtualClusterId: vi.fn((id?: string) => {
      mocks.sessionState.selectedVirtualClusterId = id;
    }),
    clonedJobRequest: undefined as undefined,
    setClonedJobRequest: vi.fn(),
    pendingSourceSubmit: undefined as { payload: StartJobPayloadJson; virtualClusterId: string } | undefined,
    setPendingSourceSubmit: vi.fn((value?: { payload: StartJobPayloadJson; virtualClusterId: string }) => {
      mocks.sessionState.pendingSourceSubmit = value;
    }),
    setPendingAiAnalyze: vi.fn()
  }
  };
});

vi.mock("sonner", () => ({
  toast: {
    error: mocks.toastError,
    success: mocks.toastSuccess
  }
}));

vi.mock("@/components/templates/JsonTemplateEditor", () => ({
  JsonTemplateEditor: ({
    value,
    onChange
  }: {
    value: string;
    onChange: (value: string) => void;
  }) => (
    <textarea aria-label="payload json" value={value} onChange={(event) => onChange(event.target.value)} />
  )
}));

vi.mock("@/hooks/useAccountTemplateVariables", () => ({
  useAccountTemplateVariables: () => ({ data: mocks.accountVariables })
}));

vi.mock("@/hooks/useAwsSettings", () => ({
  useActiveAwsAccount: () => ({ data: { id: "acct-test", region: "us-east-1" } })
}));

vi.mock("@/hooks/useEmr", () => ({
  useVirtualClusters: () => ({
    data: {
      clusters: [{ id: "vc-1", name: "analytics", namespace: "emr", state: mocks.clusterState, eksClusterName: "eks", createdAt: "" }]
    }
  }),
  useStartJobRun: () => ({ mutateAsync: mocks.startJobRun, isPending: false, mutate: vi.fn() }),
  useCancelJobRun: () => ({ mutate: vi.fn(), isPending: false }),
  useJobRuns: () => ({ data: [], isLoading: false, error: null, isFetching: false }),
  useSubmissionHistory: (...args: unknown[]) => mocks.useSubmissionHistory(...args)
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
          createdAt: "",
          updatedAt: ""
        }
      ]
    }
  })
}));

vi.mock("@/hooks/useJobConfigTemplates", () => ({
  useJobConfigTemplates: () => ({
    data: mocks.jobConfigTemplates
  }),
  useCreateJobConfigTemplate: () => ({
    mutateAsync: mocks.createJobConfigTemplate,
    isPending: false
  }),
  useSubmitUser: () => ({ data: "tester" })
}));

vi.mock("@/stores/sessionStore", () => ({
  useSessionStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector(mocks.sessionState)
}));

describe("SubmitJobPage", () => {
  function renderPage() {
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <SubmitJobPage />
        </TooltipProvider>
      </QueryClientProvider>
    );
    return queryClient;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.clusterState = "RUNNING";
    mocks.jobConfigTemplates = [{ ...mocks.defaultJobConfigTemplate }];
    mocks.accountVariables = {};
    mocks.createJobConfigTemplate.mockImplementation(async (template) => {
      mocks.jobConfigTemplates.push(template);
      return mocks.jobConfigTemplates;
    });
    mocks.sessionState.selectedVirtualClusterId = "vc-1";
    mocks.sessionState.clonedJobRequest = undefined;
    mocks.sessionState.pendingSourceSubmit = undefined;
    mocks.useSubmissionHistory.mockReturnValue({
      data: [],
      isLoading: false,
      error: null,
      isFetching: false,
      dataUpdatedAt: Date.now()
    });
    mocks.startJobRun.mockResolvedValue({
      id: "job-new",
      name: "daily-tester",
      state: "SUBMITTED",
      virtualClusterId: "vc-1",
      createdAt: new Date().toISOString()
    });
  });

  it("renders template-driven submit controls without legacy save template action", () => {
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <SubmitJobPage />
        </TooltipProvider>
      </QueryClientProvider>
    );

    // The page carries no PageHeader; its mode tabs and the Submit button on
    // that same row are its controls.
    expect(screen.getByRole("button", { name: "Submit" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Template/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Source/i })).toBeInTheDocument();
    expect(screen.getByText("Runtime Selection")).toBeInTheDocument();
    expect(screen.getByText("Recent Submissions")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Preview JSON/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save Template/i })).not.toBeInTheDocument();
  });

  it("keeps the live preview identical to the submitted request and clears stale JSON on validation errors", async () => {
    const user = userEvent.setup();
    const template = mocks.jobConfigTemplates[0];
    template.payloadTemplate = template.payloadTemplate.replace('"entryPointArguments": []', '"entryPointArguments": ["${ENV}"]');
    template.customVariables = [{ ...template.customVariables[0], required: true }];
    renderPage();
    await user.click(screen.getByRole("button", { name: "Preview JSON" }));
    const input = screen.getByRole("textbox", { name: "ENV" });
    await user.type(input, "dev");
    const readPreview = () => JSON.parse((screen.getByLabelText("payload json") as HTMLTextAreaElement).value);
    expect(readPreview().jobDriver.sparkSubmitJobDriver.entryPointArguments).toEqual(["dev"]);
    await user.click(screen.getByRole("button", { name: /Restore ENV to default/ }));
    expect(screen.queryByLabelText("payload json")).not.toBeInTheDocument();
    await user.type(input, "prod");
    const request = readPreview();
    expect(request.jobDriver.sparkSubmitJobDriver.entryPointArguments).toEqual(["prod"]);
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(Object.keys(request).sort()).toEqual(["executionRoleArn", "jobDriver", "name", "releaseLabel", "virtualClusterId"]);
    expect(mocks.startJobRun).toHaveBeenCalledWith({ ...request, templateName: template.name, accountId: "acct-test" });
  });

  it("previews CLI JSON for Python even with an old cached preset and keeps manual source edits", async () => {
    const user = userEvent.setup();
    const template = mocks.jobConfigTemplates[0];
    const raw = JSON.parse(template.payloadTemplate);
    const parameters = "--conf spark.executor.instances=5 --conf spark.driver.memory=3g";
    raw.jobDriver.sparkSubmitJobDriver = { entryPoint: "s3://bucket/network_test.py", sparkSubmitParameters: parameters };
    raw.configurationOverrides = { applicationConfiguration: [], monitoringConfiguration: { persistentAppUi: "Enabled" } };
    template.payloadTemplate = JSON.stringify(raw);
    writeSubmitJobFormCache("acct-test", template.id, { resourceTemplateId: "tiny" });
    renderPage();
    await user.click(screen.getByRole("button", { name: "Preview JSON" }));
    const read = () => JSON.parse((screen.getByLabelText("payload json") as HTMLTextAreaElement).value);
    const preview = read();
    expect(preview.configurationOverrides).toEqual({ applicationConfiguration: [], monitoringConfiguration: { persistentAppUI: "ENABLED" } });
    expect(preview.jobDriver).toEqual(raw.jobDriver);
    await user.click(screen.getByRole("combobox", { name: "Resource Template" }));
    await user.click(screen.getByRole("option", { name: /Tiny/ }));
    expect(read().jobDriver.sparkSubmitJobDriver.sparkSubmitParameters).toContain("spark.executor.instances=1");
    await user.click(screen.getByRole("combobox", { name: "Resource Template" }));
    await user.click(screen.getByRole("option", { name: "Use template values" }));
    expect(read()).toEqual(preview);
    await user.click(screen.getByRole("tab", { name: "Source" }));
    expect(read()).toEqual(preview);
    preview.jobDriver.sparkSubmitJobDriver.sparkSubmitParameters = "--conf spark.executor.instances=7";
    fireEvent.change(screen.getByLabelText("payload json"), { target: { value: JSON.stringify(preview) } });
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(mocks.startJobRun).toHaveBeenCalledWith({ ...preview, accountId: "acct-test" });
  });

  it("protects edits made to JSON generated from a template", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("tab", { name: "Source" }));
    const editor = screen.getByLabelText("payload json");
    fireEvent.change(editor, { target: { value: '{"draft":true}' } });
    await user.click(screen.getByRole("tab", { name: "Template" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(editor).toHaveValue('{"draft":true}');
  });

  it("keeps parameter values when resizing the recent submissions panel", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByRole("textbox", { name: "ENV" }), "stage");
    for (const name of ["Collapse panel", "Maximize panel", "Restore panel"]) {
      await user.click(screen.getByRole("button", { name }));
    }
    expect(screen.getByRole("textbox", { name: "ENV" })).toHaveValue("stage");
  });

  it("shows custom variable descriptions as label tooltips", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <SubmitJobPage />
        </TooltipProvider>
      </QueryClientProvider>
    );

    await user.hover(screen.getByText("ENV"));

    expect((await screen.findAllByText("Runtime environment name")).length).toBeGreaterThan(0);
  });

  it("restores cached template form values for the active account", async () => {
    writeSubmitJobLastTemplate("acct-test", "daily-etl");
    writeSubmitJobFormCache("acct-test", "daily-etl", {
      resourceTemplateId: "tiny",
      customVariables: { ENV: "staging" }
    });

    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <SubmitJobPage />
        </TooltipProvider>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue("staging")).toBeInTheDocument();
    });
  });

  it("uses the account value before the template form value", async () => {
    mocks.accountVariables = { ENV: { value: "account-prod", description: "Account environment" } };
    const template = mocks.jobConfigTemplates[0];
    template.customVariables = [{ ...template.customVariables[0], required: true }];
    template.payloadTemplate = template.payloadTemplate.replace('"entryPointArguments": []', '"entryPointArguments": ["${ENV}", "${AWS_REGION}"]');
    writeSubmitJobFormCache("acct-test", template.id, {
      resourceTemplateId: "tiny",
      customVariables: { ENV: "cached-dev" }
    });
    renderPage();

    await userEvent.setup().click(screen.getByRole("button", { name: "Submit" }));

    expect(mocks.startJobRun).toHaveBeenCalledWith(expect.objectContaining({
      accountId: "acct-test",
      jobDriver: { sparkSubmitJobDriver: expect.objectContaining({ entryPointArguments: ["account-prod", "us-east-1"] }) }
    }));
  });

  it("identifies a missing variable and blocks the job", async () => {
    const template = mocks.jobConfigTemplates[0];
    template.payloadTemplate = template.payloadTemplate.replace('"entryPointArguments": []', '"entryPointArguments": ["${ACCOUNT_BUCKET}", "${AWS_USERNAME}"]');
    renderPage();

    await userEvent.setup().click(screen.getByRole("button", { name: "Submit" }));

    expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining("Missing template variables: ACCOUNT_BUCKET"));
    expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining("Built-in template variables unavailable for the current account: AWS_USERNAME"));
    expect(mocks.startJobRun).not.toHaveBeenCalled();
  });

  it("expands recent submissions on success without changing history refresh preferences", async () => {
    const user = userEvent.setup();
    localStorage.setItem("emr-eks:job-history-auto-refresh", "false");
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <SubmitJobPage />
        </TooltipProvider>
      </QueryClientProvider>
    );

    expect(screen.queryByRole("switch", { name: /Auto refresh job history/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Refresh recent submissions" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Collapse panel" }));
    expect(screen.getByRole("button", { name: "Restore panel" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Submit$/i }));
    expect(await screen.findByRole("button", { name: "Collapse panel" })).toBeInTheDocument();
    expect(window.localStorage.getItem("emr-eks:job-history-auto-refresh")).toBe("false");
  });

  it("shows structured Tauri submit errors instead of a generic fallback", async () => {
    const user = userEvent.setup();
    mocks.startJobRun.mockRejectedValue({
      message: "Job name can only contain letters, numbers, dot, hyphen, underscore, slash, or #."
    });
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <SubmitJobPage />
        </TooltipProvider>
      </QueryClientProvider>
    );

    await user.click(screen.getByRole("button", { name: /^Submit$/i }));

    expect(mocks.toastError).toHaveBeenCalledWith(
      "Job name can only contain letters, numbers, dot, hyphen, underscore, slash, or #."
    );
  });

  it("offers AI Analyze on a FAILED recent submission, opening the AI assistant", async () => {
    const user = userEvent.setup();
    const onOpenAiAssistant = vi.fn();
    mocks.useSubmissionHistory.mockReturnValue({
      data: [
        {
          id: "job-run-42",
          name: "nightly-etl-2026-09-04",
          state: "FAILED",
          virtualClusterId: "vc-1",
          createdAt: "2026-09-04T03:00:00.000Z",
          durationSeconds: 312
        }
      ],
      isLoading: false,
      error: null,
      isFetching: false,
      dataUpdatedAt: Date.now()
    });

    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <SubmitJobPage onOpenAiAssistant={onOpenAiAssistant} />
        </TooltipProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByText("nightly-etl-2026-09-04")).toBeInTheDocument();
    const analyze = screen.getByRole("button", { name: /Analyze/i });
    await user.click(analyze);

    expect(onOpenAiAssistant).toHaveBeenCalledTimes(1);
    expect(mocks.sessionState.setPendingAiAnalyze).toHaveBeenCalledWith({
      accountId: "acct-test",
      region: "us-east-1",
      createdAt: expect.any(String),
      durationSeconds: 312,
      virtualClusterName: "analytics",
      jobId: "job-run-42",
      jobName: "nightly-etl-2026-09-04",
      virtualClusterId: "vc-1"
    });
  });

  it("disables submission when the previous cluster has terminated", async () => {
    mocks.clusterState = "TERMINATED";
    renderPage();
    expect(screen.getByRole("button", { name: "Submit" })).toBeDisabled();
    expect(screen.queryByText("analytics")).toBeNull();
    await userEvent.setup().keyboard("{Control>}{Enter}{/Control}");
    expect(mocks.startJobRun).not.toHaveBeenCalled();
  });

  describe("Source mode", () => {
    it("shows Template and Source toggle with a JSON editor in Source mode", async () => {
      const user = userEvent.setup();
      renderPage();

      expect(screen.getByRole("tab", { name: /Template/i })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: /Source/i })).toBeInTheDocument();
      expect(screen.queryByRole("textbox", { name: /payload json/i })).not.toBeInTheDocument();

      await user.click(screen.getByRole("tab", { name: /Source/i }));

      expect(screen.getByRole("textbox", { name: /payload json/i })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Preview JSON/i })).not.toBeInTheDocument();
    });

    it("toggles Template and Source with the Tab shortcut outside editable fields", async () => {
      const user = userEvent.setup();
      renderPage();

      expect(screen.queryByRole("textbox", { name: /payload json/i })).not.toBeInTheDocument();
      await user.keyboard("{Tab}");
      expect(screen.getByRole("textbox", { name: /payload json/i })).toBeInTheDocument();

      await user.click(screen.getByText("Runtime Selection"));
      await user.keyboard("{Tab}");
      expect(screen.queryByRole("textbox", { name: /payload json/i })).not.toBeInTheDocument();
      expect(screen.getByRole("tab", { name: /Template/i })).toHaveAttribute("data-state", "active");
    });

    it("does not open preview JSON via keyboard shortcut in Source mode", async () => {
      const user = userEvent.setup();
      renderPage();

      await user.click(screen.getByRole("tab", { name: /Source/i }));
      await user.keyboard("{Meta>}{Shift>}p{/Shift}{/Meta}");

      expect(screen.queryByRole("dialog", { name: /Resolved Submit Payload/i })).not.toBeInTheDocument();
    });

    it("blocks submit with a toast when source JSON is invalid", async () => {
      const user = userEvent.setup();
      renderPage();

      await user.click(screen.getByRole("tab", { name: /Source/i }));
      const editor = screen.getByRole("textbox", { name: /payload json/i });
      await user.clear(editor);
      fireEvent.change(editor, { target: { value: "{" } });
      await user.click(screen.getByRole("button", { name: /^Submit$/i }));

      expect(mocks.toastError).toHaveBeenCalledWith("Invalid JSON.");
      expect(mocks.startJobRun).not.toHaveBeenCalled();
    });

    it("consumes pendingSourceSubmit into Source mode and clears pending", async () => {
      const pendingPayload: StartJobPayloadJson = {
        name: "resubmit-job",
        virtualClusterId: "vc-pending",
        executionRoleArn: "arn:aws:iam::123456789012:role/EMR",
        releaseLabel: "emr-7.2.0-latest",
        jobDriver: {
          sparkSubmitJobDriver: {
            entryPoint: "s3://bucket/app.jar",
            entryPointArguments: [],
            sparkSubmitParameters: "--class com.example.Main"
          }
        }
      };
      mocks.sessionState.pendingSourceSubmit = {
        payload: pendingPayload,
        virtualClusterId: "vc-pending"
      };

      renderPage();

      await waitFor(() => {
        expect(screen.getByRole("textbox", { name: /payload json/i })).toHaveValue(
          formatSourceJobPayload(pendingPayload)
        );
      });
      expect(mocks.sessionState.setPendingSourceSubmit).toHaveBeenCalledWith(undefined);
      expect(mocks.sessionState.setSelectedVirtualClusterId).toHaveBeenCalledWith("vc-pending");
      expect(mocks.toastSuccess).toHaveBeenCalledWith("Loaded job configuration into Source submit.");
      const user = userEvent.setup();
      expect(screen.getByRole("button", { name: "Submit" })).toBeDisabled();
      await user.keyboard("{Control>}{Enter}{/Control}");
      expect(mocks.startJobRun).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Use analytics as target" }));
      expect(screen.getByRole("textbox", { name: /payload json/i })).toHaveValue(
        formatSourceJobPayload({ ...pendingPayload, virtualClusterId: "vc-1" })
      );
      await user.click(screen.getByRole("button", { name: "Submit" }));
      expect(mocks.startJobRun).toHaveBeenCalledWith(expect.objectContaining({ virtualClusterId: "vc-1" }));
    });

    it("prompts before leaving external Source mode for Template", async () => {
      const user = userEvent.setup();
      mocks.sessionState.pendingSourceSubmit = {
        payload: {
          name: "external-job",
          virtualClusterId: "vc-pending",
          executionRoleArn: "arn:aws:iam::123456789012:role/EMR",
          releaseLabel: "emr-7.2.0-latest",
          jobDriver: {
            sparkSubmitJobDriver: {
              entryPoint: "s3://bucket/app.jar",
              entryPointArguments: [],
              sparkSubmitParameters: ""
            }
          }
        },
        virtualClusterId: "vc-pending"
      };

      renderPage();

      await waitFor(() => {
        expect(screen.getByRole("textbox", { name: /payload json/i })).toBeInTheDocument();
      });

      await user.click(screen.getByRole("tab", { name: /Template/i }));

      expect(screen.getByRole("button", { name: /Discard and switch/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Create template/i })).toBeInTheDocument();
    });

    it("creates a template from source JSON and switches to Template mode", async () => {
      const user = userEvent.setup();
      const pendingPayload: StartJobPayloadJson = {
        name: "external-job",
        virtualClusterId: "vc-pending",
        executionRoleArn: "arn:aws:iam::123456789012:role/EMR",
        releaseLabel: "emr-7.2.0-latest",
        jobDriver: {
          sparkSubmitJobDriver: {
            entryPoint: "s3://bucket/app.jar",
            entryPointArguments: [
              "batch-job",
              "--latest-only=false",
              "--env=qa",
              "--period=5",
              "--default-start=2026-05-16 23:00:00"
            ],
            sparkSubmitParameters: ""
          }
        }
      };
      mocks.sessionState.pendingSourceSubmit = {
        payload: pendingPayload,
        virtualClusterId: "vc-pending"
      };

      renderPage();

      await waitFor(() => {
        expect(screen.getByRole("textbox", { name: /payload json/i })).toHaveValue(
          formatSourceJobPayload(pendingPayload)
        );
      });

      await user.click(screen.getByRole("tab", { name: /Template/i }));
      await user.click(screen.getByRole("button", { name: /Create template and switch/i }));
      await user.type(screen.getByPlaceholderText("Template name"), "From Source");
      await user.click(screen.getByRole("button", { name: /^Save$/i }));

      await waitFor(() => {
        expect(mocks.createJobConfigTemplate).toHaveBeenCalledWith(
          expect.objectContaining({
            name: "From Source",
            defaultResourceTemplateId: undefined,
            customVariables: expect.arrayContaining([
              expect.objectContaining({ name: "latestOnly", type: "boolean", defaultValue: false }),
              expect.objectContaining({ name: "env", type: "text", defaultValue: "qa" }),
              expect.objectContaining({ name: "period", type: "number", defaultValue: 5 }),
              expect.objectContaining({
                name: "defaultStart",
                type: "dateTime",
                defaultValue: "2026-05-16 23:00:00"
              })
            ]),
            payloadTemplate: expect.stringContaining("--latest-only=${latestOnly}")
          })
        );
      });

      expect(screen.queryByRole("textbox", { name: /payload json/i })).not.toBeInTheDocument();
      expect(screen.getByText("From Source")).toBeInTheDocument();
      expect(mocks.toastSuccess).toHaveBeenCalledWith(
        "Template created with 4 variables from entryPointArguments."
      );
    });

    it("discards external source JSON when confirming switch back to Template", async () => {
      const user = userEvent.setup();
      mocks.sessionState.pendingSourceSubmit = {
        payload: {
          name: "external-job",
          virtualClusterId: "vc-pending",
          executionRoleArn: "arn:aws:iam::123456789012:role/EMR",
          releaseLabel: "emr-7.2.0-latest",
          jobDriver: {
            sparkSubmitJobDriver: {
              entryPoint: "s3://bucket/app.jar",
              entryPointArguments: [],
              sparkSubmitParameters: ""
            }
          }
        },
        virtualClusterId: "vc-pending"
      };

      renderPage();

      await waitFor(() => {
        expect(screen.getByRole("textbox", { name: /payload json/i })).toBeInTheDocument();
      });

      await user.click(screen.getByRole("tab", { name: /Template/i }));
      expect(screen.getByText(/Switch to Template submit/i)).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: /Discard and switch/i }));

      expect(screen.queryByRole("textbox", { name: /payload json/i })).not.toBeInTheDocument();
      expect(screen.getByRole("tab", { name: /Template/i })).toHaveAttribute("data-state", "active");
    });
  });
});
