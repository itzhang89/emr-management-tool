import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { tauriClient } from "@/services/tauriClient";
import { saveTextFile } from "@/services/fileDownload";
import { TemplatesPage } from "@/pages/TemplatesPage";
import { ApplicationConfigTemplatesPage } from "@/pages/ApplicationConfigTemplatesPage";
import { defaultExamplePayload } from "@/services/jobConfigExamples";
import type { JobConfigTemplate } from "@/types/domain";

const { createTemplate, importTemplate, updateTemplate, setTemplateScope, listTemplates, deleteTemplate, openTextFile, toastError } = vi.hoisted(() => ({
  createTemplate: vi.fn(),
  importTemplate: vi.fn(),
  updateTemplate: vi.fn(),
  setTemplateScope: vi.fn(),
  listTemplates: vi.fn<() => JobConfigTemplate[]>(),
  deleteTemplate: vi.fn(),
  openTextFile: vi.fn(),
  toastError: vi.fn()
}));

vi.mock("@/hooks/useJobConfigTemplates", () => ({
  useSubmitUser: () => ({ data: "test-user" }),
  useJobConfigTemplates: () => ({ data: listTemplates() }),
  useCreateJobConfigTemplate: () => ({ mutateAsync: createTemplate, isPending: false }),
  useImportJobConfigTemplate: () => ({ mutateAsync: importTemplate, isPending: false }),
  useUpdateJobConfigTemplate: () => ({ mutateAsync: updateTemplate, isPending: false }),
  useSetJobConfigTemplateScope: () => ({ mutateAsync: setTemplateScope, isPending: false }),
  useDeleteJobConfigTemplate: () => ({ mutateAsync: deleteTemplate, isPending: false }),
  useDuplicateJobConfigTemplate: () => ({ mutate: vi.fn(), isPending: false })
}));

vi.mock("@/services/fileDownload", () => ({
  openTextFile,
  saveTextFile: vi.fn()
}));

vi.mock("@/hooks/useTemplates", () => ({
  useCreateTemplate: () => ({}),
  useUpdateTemplate: () => ({}),
  useDeleteTemplate: () => ({}),
  useDuplicateTemplate: () => ({}),
  useTemplates: () => ({
    data: {
      resourceTemplates: [{ id: "tiny", name: "Tiny", resources: { driverCores: 1, driverMemory: "1g", executorCores: 1, executorMemory: "2g", executorInstances: 2 }, builtIn: true, createdAt: "", updatedAt: "" }]
    }
  })
}));

vi.mock("@/hooks/useClusterSelection", () => ({
  useClusterSelection: () => ({
    account: { id: "active-account", name: "Test account", ssoAccountId: "123456789012" },
    query: {},
    current: { id: "vc1", name: "Cluster A" },
    running: [{ id: "vc1", name: "Cluster A" }, { id: "vc2", name: "Cluster B" }],
    select: vi.fn()
  })
}));

vi.mock("@/hooks/useAwsSettings", () => ({
  useActiveAwsAccount: () => ({ data: { id: "active-account" } })
}));

vi.mock("@/hooks/useAccountTemplateVariables", () => ({
  useSaveAccountTemplateVariables: () => ({}),
  useAccountTemplateVariables: (accountId?: string) => ({
    data: accountId === "active-account" ? { ACCOUNT_BUCKET: { value: "example-bucket" } } : undefined
  })
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: toastError
  }
}));

const example: JobConfigTemplate = {
  id: "daily-etl",
  name: "example",
  description: "Starter template",
  payloadTemplate: defaultExamplePayload(),
  customVariables: [{ name: "ENV", type: "enum", options: ["dev", "prod"] }],
  defaultResourceTemplateId: "tiny",
  builtIn: true,
  createdAt: "",
  updatedAt: ""
};

describe("ApplicationConfigTemplatesPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listTemplates.mockReturnValue([example]);
  });

  function renderPage(onUse?: (id: string) => void) {
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <ApplicationConfigTemplatesPage onUse={onUse} />
        </TooltipProvider>
      </QueryClientProvider>
    );
  }

  it("cycles template tabs in both directions and scopes selection and editing to the active panel", async () => {
    const user = userEvent.setup();
    listTemplates.mockReturnValue([example, { ...example, id: "other", name: "Other" }]);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TooltipProvider><TemplatesPage /></TooltipProvider>
      </QueryClientProvider>
    );
    const active = () => screen.getByRole("tab", { selected: true });
    await user.tab({ shift: true });
    expect(active()).toHaveTextContent("Account Variables");
    await user.tab({ shift: true });
    expect(active()).toHaveTextContent("Resource Templates");
    await user.keyboard("{ArrowDown}e");
    expect(active()).toHaveFocus();
    await user.tab();
    await user.tab();
    expect(active()).toHaveTextContent("Application Config");
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("row", { name: /example/ })).toHaveFocus();
    await user.keyboard("{ArrowDown}e");
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Other");
    await user.tab();
    await user.tab();
    expect(screen.getByRole("tab", { name: "Rendered preview" })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "Edit Other" })).toBeVisible();
    await user.keyboard("{ArrowUp}");
    await user.tab();
    await user.tab({ shift: true });
    await user.keyboard("{Enter}");
    await user.type(screen.getByRole("textbox", { name: "Name" }), "-draft");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.getByDisplayValue("example-draft")).toBeInTheDocument();
  });

  it("keeps cluster selection preview-only and patches visual fields without losing existing AWS settings", async () => {
    const user = userEvent.setup();
    listTemplates.mockReturnValue([{ ...example, payloadTemplate: defaultExamplePayload()
      .replaceAll("$" + "{region}", "eu") }]);
    renderPage();
    await user.click(screen.getByRole("button", { name: "Edit example" }));
    await user.click(screen.getByText("Job basics"));
    expect(screen.getByRole("textbox", { name: "Virtual Cluster" })).toHaveAttribute("readonly");
    await user.hover(screen.getByRole("button", { name: "Preview cluster help" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Cluster values are read-only here");
    await user.click(screen.getByRole("tab", { name: "Rendered preview" }));
    await user.click(screen.getByRole("combobox", { name: "Virtual Cluster" }));
    await user.click(screen.getByRole("option", { name: /Cluster B/ }));
    expect(screen.queryByText(/Unsaved/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Rendered preview" }));
    expect(screen.getByRole("textbox", { name: "Payload JSON" })).toHaveTextContent('"virtualClusterId": "vc2"');
    await user.click(screen.getByRole("tab", { name: "Visual editor" }));
    await user.click(screen.getByRole("checkbox", { name: "Include date and time" }));
    await user.click(screen.getByRole("button", { name: "Preview job name" }));
    expect(screen.getByText("example-test-user")).toBeVisible();
    await user.keyboard("{Escape}");
    await user.click(screen.getByText("Application configuration"));
    await user.click(screen.getByRole("button", { name: "Spark session time zone" }));
    await user.click(screen.getByRole("option", { name: /Asia\/Shanghai/ }));
    expect(screen.getByRole("checkbox", { name: /Also set Driver/ })).toBeChecked();
    await user.click(screen.getByText("Use Glue Data Catalog as Hive Metastore"));
    expect(screen.getByRole("checkbox", { name: "Use Glue Data Catalog as Hive Metastore" })).not.toBeChecked();
    await user.click(screen.getByRole("checkbox", { name: "Use Glue Data Catalog as Hive Metastore" }));
    await user.click(screen.getByRole("button", { name: "Add argument" }));
    await user.type(screen.getByRole("textbox", { name: "Argument 1" }), "two words");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const saved = JSON.parse(updateTemplate.mock.calls[0][0].payloadTemplate);
    expect(saved.virtualClusterId).toBe("$" + "{virtualClusterId}");
    expect(saved.jobDriver.sparkSubmitJobDriver.entryPointArguments).toEqual(["two words"]);
    expect(saved.configurationOverrides.monitoringConfiguration.persistentAppUI).toBe("ENABLED");
    expect(saved.configurationOverrides.applicationConfiguration[0].properties).toMatchObject({
      "spark.sql.session.timeZone": "Asia/Shanghai",
      "spark.driver.extraJavaOptions": "-Duser.timezone=Asia/Shanghai",
      "spark.executor.extraJavaOptions": "-Duser.timezone=Asia/Shanghai",
      "spark.sql.catalogImplementation": "hive"
    });
  });

  it("uses the latest EKS release for new JAR templates and inserts a variable at the active field", async () => {
    const user = userEvent.setup();
    const request = vi.spyOn(tauriClient, "listEksReleases").mockResolvedValue(
      "[old](emr-eks-7.9.0.md) [spark](emr-eks-spark-8.2.0.md) [new](emr-eks-7.14.0.md)"
    );
    try {
      renderPage();
      await user.click(screen.getByRole("button", { name: "New template" }));
      expect(await screen.findByRole("button", { name: "EMR release" })).toHaveTextContent("emr-spark-8.2.0-latest");
      expect(screen.getByRole("button", { name: "JAR" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.queryByText(/Unsaved/)).not.toBeInTheDocument();
      const path = screen.getByRole("textbox", { name: "Entry point" }) as HTMLInputElement;
      await user.click(path);
      path.setSelectionRange(5,14);
      await user.click(screen.getByRole("button", { name: "ACCOUNT_BUCKET" }));
      expect(path).toHaveValue("s3://${ACCOUNT_BUCKET}-bigdata-etl-new/job.jar");
      expect(path).toHaveFocus();
    } finally {
      localStorage.removeItem("emr.eks.releaseLabels.v1");
      request.mockRestore();
    }
  });

  it("removes the optional overrides when all monitoring options are unset", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "Edit example" }));
    await user.click(screen.getByText("Logs and monitoring"));
    await user.click(screen.getByRole("checkbox", { name: "CloudWatch Logs" }));
    await user.click(screen.getByRole("checkbox", { name: "S3 logs" }));
    const monitoring = within(screen.getByText("Logs and monitoring").closest("details")!);
    await user.click(monitoring.getByRole("button", { name: "Default" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(JSON.parse(updateTemplate.mock.calls[0][0].payloadTemplate)).not.toHaveProperty("configurationOverrides");
  });

  it("retains directory semantics in the monitoring path picker", async () => {
    const user = userEvent.setup();
    const buckets = vi.spyOn(tauriClient, "listS3Buckets").mockResolvedValue([]);
    const entries = vi.spyOn(tauriClient, "listS3Objects").mockResolvedValue([
      {bucket:"data",key:"logs/job.jar",kind:"file",size:100},
      {bucket:"data",key:"logs/jobs/",kind:"folder",size:0}
    ]);
    try {
      renderPage();
      await user.click(screen.getByRole("button", { name: "Edit example" }));
      await user.click(screen.getByText("Logs and monitoring"));
      const directory = screen.getByLabelText("Log directory");
      await user.clear(directory);
      await user.type(directory,"s3://data/logs");
      await user.click(screen.getByRole("button",{name:"Browse S3"}));
      const dialog=within(screen.getByRole("dialog"));
      await dialog.findByText("jobs/");
      expect(dialog.queryByText("job.jar")).not.toBeInTheDocument();
      await user.click(dialog.getByRole("button",{name:"Use path"}));
      expect(directory).toHaveValue("s3://data/logs/");
    }finally{entries.mockRestore();buckets.mockRestore()}
  });

  it.each(["", "demo.Old"])("selects a JAR from the nearest existing S3 prefix and checks class %s", async (className) => {
    const user=userEvent.setup();
    const raw=JSON.parse(defaultExamplePayload());
    raw.jobDriver.sparkSubmitJobDriver.entryPoint="s3://data/lib/missing/dir/job.jar";
    raw.jobDriver.sparkSubmitJobDriver.sparkSubmitParameters=className?"--class "+className:"";
    listTemplates.mockReturnValue([{...example,payloadTemplate:JSON.stringify(raw)}]);
    const buckets=vi.spyOn(tauriClient,"listS3Buckets").mockResolvedValue([]);
    const entries=vi.spyOn(tauriClient,"listS3Objects").mockImplementation(async ({prefix})=>
      prefix==="lib/"?[{bucket:"data",key:"lib/actual.jar",kind:"file",size:100}]:[]);
    const inspect=vi.spyOn(tauriClient,"inspectS3Jar").mockResolvedValue({mainClass:"demo.Main",classFound:className?false:null});
    try {
      renderPage();
      await user.click(screen.getByRole("button",{name:"Edit example"}));
      await user.click(screen.getByRole("button",{name:/Entry point · Browse S3/}));
      const dialog=within(screen.getByRole("dialog"));
      await user.click(await dialog.findByRole("button",{name:"actual.jar"}));
      const use=dialog.getByRole("button",{name:"Use path"});
      expect(use).toBeEnabled();
      await user.click(use);
      expect(screen.getByRole("textbox",{name:"Entry point"})).toHaveValue("s3://data/lib/actual.jar");
      expect(inspect).toHaveBeenCalledWith({bucket:"data",key:"lib/actual.jar",accountId:"active-account",className});
      expect(await screen.findByLabelText("Main class")).toHaveValue(className||"demo.Main");
      if(className)expect(screen.getByText(/configured class was not found/)).toBeVisible();
    } finally {buckets.mockRestore();entries.mockRestore();inspect.mockRestore()}
  });

  it("keeps Enter in existing arguments and skips blank argument and Spark rows when saving",async()=>{
    const user=userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button",{name:"Edit example"}));
    await user.click(screen.getByRole("button",{name:"Add argument"}));
    await user.type(screen.getByLabelText("Argument 1"),"abc{Enter}");
    expect(screen.queryByLabelText("Argument 2")).toBeNull();
    await user.click(screen.getByRole("button",{name:"Add argument"}));
    await user.click(screen.getByRole("button",{name:"Add parameter"}));
    await user.type(screen.getByLabelText("Spark key 1"),"spark.driver.memory");
    await user.clear(screen.getByLabelText("Spark value 1"));
    await user.type(screen.getByLabelText("Spark value 1"),"4g");
    await user.clear(screen.getByLabelText("Spark key 1"));
    await user.type(screen.getByLabelText("Spark key 1"),"spark.executor.cores");
    expect(screen.getByLabelText("Spark value 1")).toHaveValue("1");
    await user.click(screen.getByRole("button",{name:"Add parameter"}));
    await user.click(screen.getByRole("button",{name:"Save"}));
    expect(JSON.parse(updateTemplate.mock.calls[0][0].payloadTemplate).jobDriver.sparkSubmitJobDriver)
      .toMatchObject({entryPointArguments:["abc"],sparkSubmitParameters:"--conf spark.executor.cores=1"});
  });

  it("expands arguments and submit parameters and limits only collapsible groups to ten rows", async () => {
    const user = userEvent.setup();
    const payload = JSON.parse(defaultExamplePayload());
    const keys = Array.from({ length: 12 }, (_, i) => "spark.test." + i);
    payload.jobDriver.sparkSubmitJobDriver.entryPointArguments = keys;
    payload.jobDriver.sparkSubmitJobDriver.sparkSubmitParameters = keys.map(key => "--conf " + key + "=1").join(" ");
    payload.configurationOverrides.applicationConfiguration = [
      { classification: "spark-defaults", properties: Object.fromEntries(keys.map(key => [key, "1"])) }
    ];
    listTemplates.mockReturnValue([{ ...example, payloadTemplate: JSON.stringify(payload) }]);
    renderPage();
    await user.click(screen.getByRole("button", { name: "Edit example" }));
    for (const [field, mode, text] of [
      ["Argument 12", "Batch edit", "One argument per line"],
      ["Spark key 12", "Raw text", "sparkSubmitParameters"]
    ]) {
      expect(screen.getByLabelText(field).closest("[style*='min-height']")).toHaveStyle({ minHeight: "484px" });
      const toggle = screen.getByRole("button", { name: mode });
      await user.click(toggle);
      expect(screen.getByLabelText(text).parentElement!.parentElement).toHaveStyle({ height: "484px" });
      await user.click(toggle);
    }
    await user.click(screen.getByText("Application configuration"));
    const group = screen.getByRole("button", { name: "spark-defaults 12" });
    const table = () => screen.getByLabelText("spark-defaults · Spark key 1").closest(".workspace-scroll")!;
    expect(table().parentElement).toHaveStyle({ height: "404px" });
    fireEvent.scroll(table(), { target: { scrollTop: 60 } });
    await user.click(group);
    expect(group).toHaveAttribute("aria-expanded", "false");
    expect(table()).not.toBeVisible();
    await user.click(group);
    expect(table()).toBeVisible();
    const toggle = screen.getByRole("button", { name: "spark-defaults · Batch edit" });
    await user.click(toggle);
    await user.click(toggle);
    expect(table().scrollTop).toBe(60);
  });

  it("validates batch edits and preserves values and nested environment properties", async () => {
    const user = userEvent.setup();
    listTemplates.mockReturnValue([{ ...example, payloadTemplate: defaultExamplePayload().replaceAll("${region}", "eu") }]);
    renderPage();
    await user.click(screen.getByRole("button", { name: "Edit example" }));
    await user.click(screen.getByText("Application configuration"));
    expect(screen.queryByText("Container image")).toBeNull();
    await user.click(screen.getByRole("button", { name: "spark-defaults · Batch edit" }));
    const field = screen.getByRole("textbox", { name: "spark-defaults · Batch edit" });
    await user.click(field);
    await user.paste("spark.log.level=INFO\n\nspark.log.level=WARN");
    expect(screen.getByText(/Line 3: Duplicate key/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.clear(field);
    await user.paste("spark.driver.extraJavaOptions=-Da=b -Dc=d\n\nspark.log.level=WARN");
    const frame = field.parentElement!.parentElement!;
    const height = frame.style.height;
    await user.click(screen.getByRole("button", { name: "spark-defaults · Table view" }));
    expect(frame.style.height).toBe(height);
    expect(screen.getByLabelText("spark-defaults · Spark value 1")).toHaveValue("-Da=b -Dc=d");
    await user.click(screen.getByRole("button", { name: "Add group" }));
    await user.click(screen.getByRole("button", { name: "spark-env" }));
    await user.click(screen.getByRole("button", { name: "spark-env · Batch edit" }));
    await user.click(screen.getByRole("textbox", { name: "spark-env · Batch edit" }));
    await user.paste("PYSPARK_PYTHON=/usr/bin/python3\n");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const saved = JSON.parse(updateTemplate.mock.calls[0][0].payloadTemplate);
    expect(saved.configurationOverrides.applicationConfiguration).toMatchObject([
      { classification: "spark-defaults", properties: { "spark.driver.extraJavaOptions": "-Da=b -Dc=d", "spark.log.level": "WARN" } },
      { classification: "spark-env", configurations: [{ classification: "export", properties: { PYSPARK_PYTHON: "/usr/bin/python3" } }] }
    ]);
  });

  it("adds groups from the menu and asks only before deleting populated groups",async()=>{
    const user=userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button",{name:"Edit example"}));
    await user.click(screen.getByText("Application configuration"));
    await user.click(screen.getByRole("button",{name:"Add group"}));
    await user.click(screen.getByRole("button",{name:"spark-env"}));
    await user.click(screen.getByRole("button",{name:/Remove group · spark-env/}));
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button",{name:"Add group"}));
    await user.click(screen.getByRole("button",{name:"emr-containers-defaults"}));
    expect(screen.getByLabelText("emr-containers-defaults · Spark key 1")).toHaveValue("");
    await user.type(screen.getByLabelText("emr-containers-defaults · Spark key 1"),"job-start-timeout");
    expect(screen.getByLabelText("emr-containers-defaults · Spark value 1")).toHaveValue("900");
    await user.click(screen.getByRole("button",{name:/Remove group · emr-containers-defaults/}));
    expect(screen.getByRole("dialog")).toBeVisible();
  });

  it("selects the first filtered template on ArrowDown without stealing typed e", async () => {
    const user = userEvent.setup();
    listTemplates.mockReturnValue([example, { ...example, id: "other", name: "Other" }]);
    renderPage();
    await user.type(screen.getByRole("searchbox"), "other");
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("row", { name: /Other/ })).toHaveFocus();
  });

  it("lists application config templates", () => {
    renderPage();

    expect(screen.getByRole("heading", { name: "Application Config" })).toBeInTheDocument();
    expect(screen.getByText("example")).toBeInTheDocument();
    expect(screen.getByText(/1 variable/i)).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Share with all accounts" })).not.toBeInTheDocument();
  });

  it("filters the list by description and opens the chosen template for submission", async () => {
    const user = userEvent.setup();
    const onUse = vi.fn();
    listTemplates.mockReturnValue([example, { ...example, id: "other", name: "Other", description: "Billing" }]);
    renderPage(onUse);
    await user.type(screen.getByRole("searchbox"), "billing");
    expect(screen.queryByText("example")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Use" }));
    expect(onUse).toHaveBeenCalledWith("other");
  });

  it("inserts a variable at the JSON cursor and saves the edit with the workspace shortcut", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "Edit example" }));
    await user.click(screen.getByRole("tab", { name: "Template JSON" }));
    const view = EditorView.findFromDOM(document.querySelector(".cm-editor")!);
    if (!view) throw new Error("Missing editor");
    const start = view.state.doc.toString().indexOf("$");
    act(() => view.dispatch({ selection: { anchor: start, head: start + "${template_name}".length } }));
    await user.click(screen.getByRole("button", { name: "Insert ENV" }));
    const expected = defaultExamplePayload().replace("${template_name}", "${ENV}");
    expect(view.state.doc.toString()).toBe(expected);
    await user.keyboard("{Meta>}s{/Meta}");
    expect(updateTemplate).toHaveBeenCalledWith(expect.objectContaining({ payloadTemplate: expected }));
  });

  it("locates visual warnings in the form and variable panel and keeps JSON navigation explicit", async () => {
    const user = userEvent.setup();
    const payload = JSON.parse(defaultExamplePayload("Spark JAR"));
    payload.virtualClusterId = "fixed-cluster";
    payload.jobDriver.sparkSubmitJobDriver.entryPointArguments = ["first", "${MISSING_ARG}"];
    payload.executionRoleArn = "arn:aws:iam::123456789012:role/test";
    payload.jobDriver.sparkSubmitJobDriver.sparkSubmitParameters = "--conf spark.log.level=INFO";
    payload.configurationOverrides = {
      applicationConfiguration: [{ classification: "spark-defaults", properties: { "spark.log.level": "WARN" } }]
    };
    listTemplates.mockReturnValue([{ ...example, payloadTemplate: JSON.stringify(payload) }]);
    renderPage();
    await user.click(screen.getByRole("button", { name: "Edit example" }));
    await user.click(screen.getByRole("button", { name: /Warnings/ }));
    const locate = async (message: RegExp, field: () => HTMLElement) => {
      await user.click(screen.getByRole("button", { name: message }));
      await waitFor(() => expect(field()).toHaveFocus());
      expect(screen.getByRole("tab", { name: "Visual editor" })).toHaveAttribute("aria-selected", "true");
    };
    await locate(/Missing variable · MISSING_ARG/, () => screen.getByLabelText("Argument 2"));
    await locate(/Fixed cluster ID/, () => screen.getByRole("textbox", { name: "Virtual Cluster" }));
    await locate(/Fixed account ID/, () => screen.getByLabelText("Execution role"));
    await locate(/No S3 or CloudWatch/, () => screen.getByRole("checkbox", { name: "CloudWatch Logs" }));
    await locate(/Check the JAR main class/, () => screen.getByLabelText("Main class"));
    await locate(/Duplicate or conflicting Spark setting/, () => screen.getByLabelText("Spark key 1"));
    await user.click(screen.getByRole("button", { name: "Variables" }));
    await locate(/Unused variable/, () => screen.getByDisplayValue("ENV"));
    await user.click(screen.getByRole("tab", { name: "Template JSON" }));
    await user.click(screen.getByRole("button", { name: /Fixed cluster ID/ }));
    const source = EditorView.findFromDOM(document.querySelector(".cm-editor")!)!;
    expect(source.state.sliceDoc(source.state.selection.main.from, source.state.selection.main.to)).toBe('"fixed-cluster"');
  });

  it("opens collapsed Spark and monitoring settings and only switches for an explicit JSON action", async () => {
    const user = userEvent.setup();
    const payload = JSON.parse(defaultExamplePayload());
    payload.unrecognized = true;
    payload.configurationOverrides.monitoringConfiguration = { persistentAppUi: "Enabled" };
    payload.configurationOverrides.applicationConfiguration = ["WARN", "INFO"].map(level => ({
      classification: "spark-defaults", properties: { "spark.log.level": level }
    }));
    listTemplates.mockReturnValue([{ ...example, payloadTemplate: JSON.stringify(payload) }]);
    renderPage();
    await user.click(screen.getByRole("button", { name: "Edit example" }));
    await user.click(screen.getByText("Application configuration"));
    const group = screen.getByRole("button", { name: "spark-defaults 1" });
    await user.click(group);
    await user.click(screen.getByText("Application configuration"));
    await user.click(screen.getByRole("button", { name: /Warnings/ }));
    await user.click(screen.getByRole("button", { name: /Duplicate or conflicting Spark setting/ }));
    await waitFor(() => expect(screen.getByLabelText("spark-defaults · Spark key 1")).toHaveFocus());
    expect(group).toHaveAttribute("aria-expanded", "true");
    await user.click(screen.getByRole("button", { name: /Use persistentAppUI/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Enabled" })).toHaveFocus());
    await user.click(screen.getByRole("button", { name: /Unsupported field · unrecognized/ }));
    expect(screen.getByRole("tab", { name: "Visual editor" })).toHaveAttribute("aria-selected", "true");
    await user.click(screen.getByRole("button", { name: "Edit in template JSON" }));
    expect(screen.getByRole("tab", { name: "Template JSON" })).toHaveAttribute("aria-selected", "true");
    const source = EditorView.findFromDOM(document.querySelector(".cm-editor")!)!;
    expect(source.state.sliceDoc(source.state.selection.main.from, source.state.selection.main.to)).toBe('"unrecognized"');
  });

  it("blocks both save paths for invalid fields and lets users fix and undo without losing edits", async () => {
    const user = userEvent.setup();
    listTemplates.mockReturnValue([{ ...example, payloadTemplate: defaultExamplePayload().replace("releaseLabel", "ReleaseLabel") }]);
    renderPage();
    await user.click(screen.getByRole("button", { name: "Edit example" }));
    await user.click(screen.getByRole("tab", { name: "Template JSON" }));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.keyboard("{Meta>}s{/Meta}");
    expect(updateTemplate).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /Errors/ }));
    await user.click(screen.getByRole("button", { name: "Apply fix" }));
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    await user.keyboard("{Control>}z{/Control}");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("renders the unsaved draft with temporary values and keeps the source editor mounted", async () => {
    const user = userEvent.setup();
    listTemplates.mockReturnValue([{
      ...example,
      payloadTemplate: defaultExamplePayload().replaceAll("${region}", "${ACCOUNT_BUCKET}")
        .replace("job.py", "${file}.py"),
      customVariables: [{ name: "file", type: "text", defaultValue: "daily" }]
    }]);
    renderPage();
    await user.click(screen.getByRole("button", { name: "Edit example" }));
    const source = document.querySelector(".cm-editor");
    await user.type(screen.getByRole("textbox", { name: "Name" }), "-draft");
    await user.click(screen.getByRole("tab", { name: "Rendered preview" }));
    expect(screen.getByRole("status")).toHaveTextContent("Local validation passed");
    expect(screen.getByRole("textbox", { name: "Payload JSON" })).toHaveTextContent("example-draft-test-user");
    await user.type(screen.getByRole("textbox", { name: "file" }), "2");
    expect(screen.getByRole("textbox", { name: "Payload JSON" })).toHaveTextContent("daily2.py");
    await user.click(screen.getByRole("button", { name: "Copy JSON" }));
    const payload = JSON.parse(await navigator.clipboard.readText());
    expect(payload.virtualClusterId).toBe("vc1");
    expect(payload.jobDriver.sparkSubmitJobDriver.entryPoint).toContain("daily2.py");
    expect(payload.accountId).toBeUndefined();
    await user.click(screen.getByRole("tab", { name: "Template JSON" }));
    expect(document.querySelector(".cm-editor")).toBe(source);
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(updateTemplate.mock.calls[0][0].customVariables[0].defaultValue).toBe("daily");
  });

  it("keeps missing account variables non-blocking for save and prevents copying incomplete previews", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "New template" }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "network-test");
    await user.click(screen.getByRole("tab", { name: "Rendered preview" }));
    expect(screen.getByRole("status")).toHaveTextContent("Missing variable · region");
    expect(screen.getByRole("button", { name: "Copy JSON" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("switches starters and follows the cursor in field help", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "New template" }));
    await user.click(screen.getByRole("tab", { name: "Template JSON" }));
    await user.click(screen.getByRole("combobox", { name: "Starter" }));
    await user.click(screen.getByRole("option", { name: "PySpark" }));
    expect(document.querySelector(".cm-editor")).toHaveTextContent("job.py");
    await user.click(screen.getByRole("combobox", { name: "Starter" }));
    await user.click(screen.getByRole("option", { name: "Spark JAR" }));
    const view = EditorView.findFromDOM(document.querySelector(".cm-editor")!)!;
    expect(view.state.doc.toString()).toContain("--class");
    await user.click(screen.getByRole("tab", { name: "Field help" }));
    act(() => view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf("entryPoint") + 1 } }));
    expect(screen.getByText("S3 URI of a Python script or JAR.")).toBeInTheDocument();
  });

  it("applies a resource choice immediately, including from preview, and preserves the panel width", async () => {
    const user = userEvent.setup();
    listTemplates.mockReturnValue([{ ...example, defaultResourceTemplateId: undefined,
      payloadTemplate: defaultExamplePayload().replaceAll("${region}", "eu") }]);
    renderPage();
    await user.click(screen.getByRole("button", { name: "Edit example" }));
    const divider = screen.getByRole("separator", { name: "Resize side panel" });
    divider.focus();
    await user.keyboard("{ArrowLeft}");
    await user.click(screen.getByRole("tab", { name: "Rendered preview" }));
    expect(screen.getByRole("separator", { name: "Resize side panel" })).toHaveAttribute("aria-valuenow", "340");
    await user.click(screen.getByRole("combobox", { name: "Recommended Resource Template" }));
    await user.click(screen.getByRole("option", { name: "Tiny" }));
    expect(screen.getByRole("textbox", { name: "Payload JSON" })).toHaveTextContent("spark.executor.memory=2g");
    await user.click(screen.getByRole("tab", { name: "Template JSON" }));
    expect(screen.getByRole("textbox", { name: "Payload JSON" })).toHaveTextContent("spark.executor.instances=2");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(updateTemplate.mock.calls[0][0]).toMatchObject({ defaultResourceTemplateId: "tiny",
      payloadTemplate: expect.stringContaining("spark.executor.instances=2") });
  });

  it("cancels untouched templates immediately and confirms only unsaved edits", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "New template" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Edit example" }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "-draft");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    const keep = screen.getByRole("button", { name: "Keep editing" });
    const discard = screen.getByRole("button", { name: "Discard" });
    expect(keep).toHaveFocus();
    for (const shift of [false, true]) {
      await user.tab({ shift });
      expect(discard).toHaveFocus();
      await user.tab({ shift });
      expect(keep).toHaveFocus();
    }
    await user.keyboard("{Enter}");
    expect(screen.getByDisplayValue("example-draft")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Templates" }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.getByRole("button", { name: "Edit example" })).toBeInTheDocument();
    expect(updateTemplate).not.toHaveBeenCalled();
  });

  it("cycles editor views and preserves keyboard traversal inside the visual form", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "New template" }));
    expect(screen.getByRole("tab", { name: "Visual editor" })).toHaveAttribute("aria-selected", "true");
    await user.click(screen.getByRole("textbox", { name: "Job name rule" }));
    await user.tab();
    expect(screen.getByRole("button", { name: "Preview job name" })).toHaveFocus();
    await user.click(screen.getByRole("tab", { name: "Visual editor" }));
    await user.tab();
    expect(screen.getByRole("tab", { name: "Template JSON" })).toHaveAttribute("aria-selected", "true");
    await user.tab();
    expect(screen.getByRole("tab", { name: "Rendered preview" })).toHaveAttribute("aria-selected", "true");
    await user.tab({ shift: true });
    expect(screen.getByRole("tab", { name: "Template JSON" })).toHaveAttribute("aria-selected", "true");
  });

  it("suggests flags and enum values and edits both Spark lists together", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "New template" }));
    await user.click(screen.getByRole("button", { name: "Add parameter" }));
    await user.type(screen.getByLabelText("Spark key 1"), "--deploy-mode");
    expect(screen.getByLabelText("Spark value 1")).toHaveTextContent("cluster");
    await user.click(screen.getByRole("button", {name:"Add parameter"}));
    await user.type(screen.getByLabelText("Spark key 2"), "spark.log.level");
    expect(screen.getByLabelText("Spark value 2")).toHaveTextContent("WARN");
    await user.click(screen.getByLabelText("Spark value 2"));
    await user.click(screen.getByRole("option", { name: "INFO" }));
    await user.click(screen.getByText("Application configuration"));
    await user.click(screen.getByRole("button", {name:"spark-defaults · Add parameter"}));
    const input = screen.getByRole("textbox", {name:"spark-defaults · Spark key 1"});
    expect(input).toHaveFocus();
    await user.type(input, "spark.kubernetes.container.image");
    const source = EditorView.findFromDOM(document.querySelector(".cm-editor")!)!;
    const json = JSON.parse(source.state.doc.toString());
    expect(json.jobDriver.sparkSubmitJobDriver.sparkSubmitParameters).toBe("--class com.example.Main --deploy-mode cluster --conf spark.log.level=INFO");
    expect(json.configurationOverrides.applicationConfiguration[0].properties["spark.kubernetes.container.image"]).toBe("${container}");
    expect(json.configurationOverrides.monitoringConfiguration.persistentAppUI).toBe("ENABLED");
  });

  it("synchronizes Spark defaults while preserving unrelated properties", async () => {
    const user = userEvent.setup();
    const raw = JSON.parse(defaultExamplePayload());
    raw.configurationOverrides.applicationConfiguration = [{ classification:"spark-defaults",
      properties: {"spark.dynamicAllocation.enabled":"true", "custom":"preserved"} }];
    listTemplates.mockReturnValue([{ ...example, payloadTemplate: JSON.stringify(raw) }]);
    renderPage();
    await user.click(screen.getByRole("button", { name: "Edit example" }));
    await user.click(screen.getByText("Application configuration"));
    expect(screen.getByDisplayValue("preserved")).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name:"spark-defaults · Spark value 1"}));
    await user.click(screen.getByRole("option", {name:"false"}));
    const source = EditorView.findFromDOM(document.querySelector(".cm-editor")!)!;
    const config = JSON.parse(source.state.doc.toString()).configurationOverrides.applicationConfiguration;
    expect(config[0].properties).toMatchObject({"spark.dynamicAllocation.enabled":"false",custom:"preserved"});
  });

  it("switches enum values to editable text on double-click and retains custom variables across tabs", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "New template" }));
    await user.click(screen.getByRole("button", {name:"Add parameter"}));
    await user.type(screen.getByLabelText("Spark key 1"), "spark.log.level");
    await user.dblClick(screen.getByRole("button", { name: "Spark value 1" }));
    const field = screen.getByRole("textbox", {name:"Spark value 1"});
    expect(field).toHaveFocus();
    expect(field).toHaveValue("WARN");
    await user.clear(field);
    await user.type(field,"${{level}");
    await user.click(screen.getByText("Application configuration"));
    expect(screen.getByDisplayValue("${level}")).toBeInTheDocument();
    await user.click(screen.getByRole("button", {name:"Choose a value"}));
    expect(screen.queryByRole("option", {name:"Custom value"})).not.toBeInTheDocument();
    await user.click(screen.getByRole("option", {name:"DEBUG"}));
    expect(screen.getByRole("button", {name:"Spark value 1"})).toHaveTextContent("DEBUG");
  });

  it("edits Spark options only after applying valid values", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "New template" }));
    await user.click(screen.getByRole("button", { name: "Add parameter" }));
    await user.type(screen.getByLabelText("Spark key 1"), "spark.driver.memory");
    expect(screen.getByLabelText("Spark value 1")).toHaveValue("1g");
    await user.clear(screen.getByLabelText("Spark value 1"));
    await user.type(screen.getByLabelText("Spark value 1"), "4");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.type(screen.getByLabelText("Spark value 1"), "g");
    await user.click(screen.getByRole("tab", { name: "Template JSON" }));
    expect(screen.getByRole("textbox", { name: "Payload JSON" })).toHaveTextContent("--conf spark.driver.memory=4g");
  });

  it("checks only on demand using the active account and distinguishes unavailable IAM from missing S3", async () => {
    const user = userEvent.setup();
    const s3 = vi.spyOn(tauriClient, "s3ObjectExists").mockResolvedValueOnce(false);
    const iam = vi.spyOn(tauriClient, "executionRoleExists").mockRejectedValueOnce(new Error("Denied"));
    listTemplates.mockReturnValue([{ ...example, payloadTemplate: defaultExamplePayload().replaceAll("${region}", "eu") }]);
    renderPage();
    await user.click(screen.getByRole("button", { name: "Edit example" }));
    await user.click(screen.getByRole("tab", { name: "Rendered preview" }));
    expect(s3).not.toHaveBeenCalled();
    expect(iam).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Check S3 and IAM" }));
    expect(s3).toHaveBeenCalledWith({accountId:"active-account",bucket:"eu-bigdata-etl-new",key:"job.py"});
    expect(iam).toHaveBeenCalledWith({accountId:"active-account",arn:"arn:aws:iam::123456789012:role/EMRContainers-JobExecutionRole"});
    expect(await screen.findByText("Not found")).toBeInTheDocument();
    expect(screen.getByText("Unable to verify")).toBeInTheDocument();
    s3.mockRestore();
    iam.mockRestore();
  });

  it.each([false, true])("exports account variables only on opt-in (%s)", async include => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "More actions for example" }));
    await user.click(screen.getByRole("button", { name: "Export JSON" }));
    const option = screen.getByRole("checkbox", { name: /Include account variables/ });
    expect(option).not.toBeChecked();
    if (include) await user.click(option);
    await user.click(screen.getByRole("button", { name: "Export" }));
    const file = JSON.parse(vi.mocked(saveTextFile).mock.calls[0][1]);
    expect(file.accountVariables).toEqual(include ? { ACCOUNT_BUCKET: { value: "example-bucket" } } : undefined);
  });

  it.each([true, false])("handles automatic variable import with the checkbox set to %s", async include => {
    const user = userEvent.setup();
    renderPage();
    const option = screen.getByRole("checkbox", { name: "Import account variables" });
    expect(option).toBeChecked();
    if (!include) await user.click(option);
    openTextFile.mockResolvedValueOnce(JSON.stringify({ ...example, accountVariables: { ACCOUNT_BUCKET: "example-bucket", NEW: "hello" } }));
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(importTemplate.mock.calls[0][0].variableImport).toEqual(include ? { expected: {}, variables: { NEW: { value: "hello" } } } : undefined);
  });

  it.each(["Cancel", "Keep local values", "Overwrite"])("handles variable conflicts with %s", async action => {
    const user = userEvent.setup();
    renderPage();
    openTextFile.mockResolvedValueOnce(JSON.stringify({ ...example, accountVariables: { ACCOUNT_BUCKET: "changed", NEW: "hello" } }));
    await user.click(screen.getByRole("button", { name: "Import" }));
    const dialog = within(screen.getByRole("dialog", { name: "Overwrite account variables?" }));
    expect(dialog.getByText("ACCOUNT_BUCKET")).toBeInTheDocument();
    expect(dialog.queryByText("changed")).not.toBeInTheDocument();
    expect(importTemplate).not.toHaveBeenCalled();
    await user.click(dialog.getByRole("button", { name: action }));
    if (action === "Cancel") expect(importTemplate).not.toHaveBeenCalled();
    else {
      const plan = importTemplate.mock.calls[0][0].variableImport;
      expect(plan.variables.NEW.value).toBe("hello");
      expect(plan.variables.ACCOUNT_BUCKET?.value).toBe(action === "Overwrite" ? "changed" : undefined);
      expect(plan.expected.ACCOUNT_BUCKET?.value).toBe(action === "Overwrite" ? "example-bucket" : undefined);
    }
  });

  it.each(["New template", "Edit example"])("keeps imports out of the %s editor", async (name) => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name }));
    const editor = within(screen.getByRole("region", { name: /application config template/i }));
    expect(editor.queryByRole("checkbox", { name: "Import account variables" })).not.toBeInTheDocument();
    expect(editor.queryByRole("button", { name: /Import/ })).not.toBeInTheDocument();
  });

  it("passes the original name to the import mutation for conflict resolution", async () => {
    const user = userEvent.setup();
    openTextFile.mockResolvedValueOnce(JSON.stringify({ name: "example", payloadTemplate: "{}" }));
    renderPage();

    await user.click(screen.getByRole("button", { name: "Import" }));

    expect(importTemplate).toHaveBeenCalledWith(expect.objectContaining({ name: "example" }));
    expect(createTemplate).not.toHaveBeenCalled();
  });

  it.each([
    { scope: "private", nextScope: "shared" },
    { scope: "shared", nextScope: "private" }
  ] as const)("can change a $scope template to $nextScope from its actions menu", async ({ scope, nextScope }) => {
    const user = userEvent.setup();
    const customTemplate = { ...example, id: "custom", builtIn: false, name: "Daily ETL", scope };
    listTemplates.mockReturnValue([example, customTemplate]);
    setTemplateScope.mockImplementationOnce(async () => {
      listTemplates.mockReturnValue([example, { ...customTemplate, scope: nextScope }]);
    });
    renderPage();

    const changeSharing = async () => {
      await user.click(screen.getByRole("button", { name: "More actions for Daily ETL" }));
      await user.click(screen.getByRole("button", { name: scope === "shared" ? "Stop sharing" : "Share with all accounts" }));
    };
    await changeSharing();
    if (scope === "shared") {
      let confirmation = within(screen.getByRole("dialog", { name: "Stop sharing?" }));
      expect(confirmation.getByText("This template will belong to the current account.")).toBeInTheDocument();
      await user.click(confirmation.getByRole("button", { name: "Cancel" }));
      expect(setTemplateScope).not.toHaveBeenCalled();
      expect(screen.getByText("Shared across accounts")).toBeInTheDocument();

      await changeSharing();
      confirmation = within(screen.getByRole("dialog", { name: "Stop sharing?" }));
      await user.click(confirmation.getByRole("button", { name: "Stop sharing" }));
      expect(screen.getByText("Current account")).toBeInTheDocument();
    }

    expect(setTemplateScope).toHaveBeenCalledWith({ id: "custom", scope: nextScope });
  });

  it("saves edits when stopping sharing from the editor after confirmation", async () => {
    const user = userEvent.setup();
    const sharedTemplate = { ...example, id: "custom", builtIn: false, name: "Daily ETL", scope: "shared" } as const;
    listTemplates.mockReturnValue([example, sharedTemplate]);
    updateTemplate.mockImplementationOnce(async (template: JobConfigTemplate) => {
      listTemplates.mockReturnValue([example, template]);
    });
    renderPage();

    await user.click(screen.getByRole("button", { name: "Edit Daily ETL" }));
    const editor = within(screen.getByRole("region", { name: "Edit application config template" }));
    await user.click(editor.getByRole("switch", { name: "Share with all accounts" }));
    const description = editor.getByDisplayValue("Starter template");
    await user.clear(description);
    await user.type(description, "Updated details");
    await user.click(editor.getByRole("button", { name: "Save" }));

    let confirmation = within(screen.getByRole("dialog", { name: "Stop sharing?" }));
    await user.click(confirmation.getByRole("button", { name: "Cancel" }));
    expect(updateTemplate).not.toHaveBeenCalled();
    expect(editor.getByDisplayValue("Updated details")).toBeInTheDocument();

    await user.click(editor.getByRole("button", { name: "Save" }));
    confirmation = within(screen.getByRole("dialog", { name: "Stop sharing?" }));
    await user.click(confirmation.getByRole("button", { name: "Stop sharing" }));

    expect(updateTemplate).toHaveBeenCalledWith(expect.objectContaining({
      id: sharedTemplate.id,
      scope: "private",
      description: "Updated details"
    }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Current account")).toBeInTheDocument();
  });

  it("can create a job config template shared with all accounts", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "New template" }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "sample");
    const share = screen.getByRole("switch", { name: "Share with all accounts" });
    expect(share).not.toBeChecked();
    await user.click(share);
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createTemplate).toHaveBeenCalledWith(expect.objectContaining({ scope: "shared" }));
  });

  it("disables browser autocapitalization for template editor text inputs", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: /Template/i }));
    await user.click(screen.getByRole("tab", { name: "Template JSON" }));
    await user.click(screen.getByRole("button", { name: /Add Variable/i }));

    const variableNameInput = screen.getByPlaceholderText("Variable name");
    expect(variableNameInput).toHaveAttribute("autocapitalize", "none");
    expect(variableNameInput).toHaveAttribute("autocorrect", "off");
    expect(variableNameInput).toHaveAttribute("spellcheck", "false");
  });

  it("uses the JSON template editor for the payload field", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: /Template/i }));
    await user.click(screen.getByRole("tab", { name: "Template JSON" }));

    expect(screen.getByRole("textbox", { name: "Payload JSON" })).toHaveClass("json-template-editor");
  });

  it("completes built-in, current-account, and draft variables inside the editor workspace", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "New template" }));
    await user.click(screen.getByRole("tab", { name: "Template JSON" }));
    const dialog = screen.getByRole("region", { name: "Create application config template" });
    await user.click(within(dialog).getByRole("button", { name: "Add Variable" }));
    const variableName = within(dialog).getByPlaceholderText("Variable name");
    await user.clear(variableName);
    await user.type(variableName, "DRAFT_KEY");

    const editor = within(dialog).getByRole("textbox", { name: "Payload JSON" });
    const view = EditorView.findFromDOM(editor.querySelector(".cm-editor")!);
    if (!view) throw new Error("Expected CodeMirror editor view");
    act(() => {
      view.focus();
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: '{"name":"${}"}' },
        selection: EditorSelection.cursor(11),
        userEvent: "input.type"
      });
    });

    const options = await within(dialog).findByRole("listbox");
    expect(within(options).getByRole("option", { name: /^AWS_REGION/ })).toBeInTheDocument();
    expect(within(options).getByRole("option", { name: /^ACCOUNT_BUCKET/ })).toBeInTheDocument();
    expect(within(options).getByRole("option", { name: /^DRAFT_KEY/ })).toBeInTheDocument();
    expect(within(options).queryByRole("option", { name: "VAR_1" })).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).queryByRole("listbox")).not.toBeInTheDocument();

    act(() => {
      view.dispatch({
        changes: { from: 11, insert: "acc" },
        selection: EditorSelection.cursor(14),
        userEvent: "input.type"
      });
    });
    const accountVariable = await within(dialog).findByRole("option", { name: /^ACCOUNT_BUCKET/ });
    expect(within(dialog).queryByRole("option", { name: /^DRAFT_KEY/ })).not.toBeInTheDocument();
    await user.click(accountVariable);
    expect(dialog).toBeInTheDocument();
    expect(view.state.doc.toString()).toBe('{"name":"${ACCOUNT_BUCKET}"}');
  });

  it("numbers custom variables and lets users reorder them", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: /Template/i }));
    await user.click(screen.getByRole("tab", { name: "Template JSON" }));
    await user.click(screen.getByRole("button", { name: /Add Variable/i }));
    await user.click(screen.getByRole("button", { name: /Add Variable/i }));

    expect(screen.getByText("#1")).toBeInTheDocument();
    expect(screen.getByText("#2")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Move VAR_2 up/i }));

    const variableNameInputs = screen.getAllByPlaceholderText("Variable name") as HTMLInputElement[];
    expect(variableNameInputs[0]?.value).toBe("VAR_2");
    expect(variableNameInputs[1]?.value).toBe("VAR_1");
  });

  it("resets the editor to the original template after confirmation", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    listTemplates.mockReturnValue([{ ...example, customVariables: [{ name: "DATE", type: "date", description: "Business date" }] }]);
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "Edit example" }));
    await user.click(screen.getByRole("tab", { name: "Template JSON" }));
    const nameInput = screen.getByDisplayValue("example");
    await user.clear(nameInput);
    await user.type(nameInput, "Changed Template");
    await user.click(screen.getByRole("button", { name: /Reset/i }));

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("overwrite all current settings"));
    expect(screen.getByDisplayValue("example")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Edit DATE description/i }));
    expect(screen.getByDisplayValue("Business date")).toBeInTheDocument();
  });

  it("edits variable descriptions from the help icon and shows them on hover", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: /Template/i }));
    await user.click(screen.getByRole("tab", { name: "Template JSON" }));
    await user.click(screen.getByRole("button", { name: /Add Variable/i }));
    await user.click(screen.getByRole("button", { name: /Edit VAR_1 description/i }));
    await user.type(screen.getByPlaceholderText("Optional description shown on hover in Submit Job."), "Used in job arguments");
    await user.click(screen.getByRole("button", { name: /Confirm/i }));

    expect(screen.queryByPlaceholderText("Optional description shown on hover in Submit Job.")).not.toBeInTheDocument();

    await user.hover(screen.getByRole("button", { name: /Edit VAR_1 description/i }));

    expect((await screen.findAllByText("Used in job arguments")).length).toBeGreaterThan(0);
  });

  it("keeps variable row controls inside the variables panel once the payload editor is contained", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: /Template/i }));
    await user.click(screen.getByRole("tab", { name: "Template JSON" }));
    await user.click(screen.getByRole("button", { name: /Add Variable/i }));

    const payloadEditor = screen.getByRole("textbox", { name: /payload json/i });
    const nameInput = screen.getByPlaceholderText("Variable name");
    const nameRow = nameInput.closest("div.grid");

    expect(payloadEditor).toHaveClass("min-w-0", "max-w-full", "overflow-hidden");
    expect(nameRow).toHaveClass("grid-cols-[minmax(0,1fr)_7rem]");
    expect(screen.getByRole("button", { name: /Remove VAR_1/i })).toHaveClass("size-8");
    expect(screen.getByText("Required").parentElement).toHaveClass("shrink-0");

    await user.click(screen.getByRole("button", { name: /Remove VAR_1/i }));
    const confirmation = within(screen.getByRole("dialog", { name: "Delete variable “VAR_1”?" }));
    await user.click(confirmation.getByRole("button", { name: "Delete" }));
    expect(screen.queryByPlaceholderText("Variable name")).not.toBeInTheDocument();
  });

  it("shows boolean output format options for boolean variables", async () => {
    listTemplates.mockReturnValue([{ ...example, customVariables: [{ name: "enabled", type: "boolean", defaultValue: false, format: "numeric" }] }]);
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "Edit example" }));
    await user.click(screen.getByRole("tab", { name: "Template JSON" }));

    expect(screen.getByText("1 / 0")).toBeInTheDocument();
    expect(
      screen.getByText('Default: unchecked → "0". Checked → "1"; unchecked → "0".')
    ).toBeInTheDocument();
    expect(screen.getByText("1 / 0").closest("button")).toHaveClass("w-[11rem]");
  });

  it("shows enum display format options for enum variables", async () => {
    listTemplates.mockReturnValue([{ ...example, customVariables: [{ name: "ENV", type: "enum", options: ["dev", "prod"], format: "combobox" }] }]);
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "Edit example" }));
    await user.click(screen.getByRole("tab", { name: "Template JSON" }));

    expect(screen.getByText("combobox")).toBeInTheDocument();
  });

  it("keeps delete unavailable for built-in templates", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "More actions for example" }));
    expect(screen.queryByRole("button", { name: /Delete/i })).not.toBeInTheDocument();

    expect(deleteTemplate).not.toHaveBeenCalled();

  });
});
