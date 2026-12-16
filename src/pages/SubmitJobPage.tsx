import { useWorkspaceDraft } from "@/components/layout/WorkspaceDraft";
import { ColumnDivider } from "@/components/templates/WorkspaceControls";
import { JobTemplatePicker, type TemplateDestination } from "@/components/templates/JobTemplatePicker";
import { isImeComposing } from "@/lib/keyboardShortcut";
import { CopyJsonButton } from "@/components/ui/CopyJsonButton";
import { JobStateLabel } from "@/components/emr/JobStateLabel";
import { RefreshCw, Eye, Send, Cpu, Maximize2, Minimize2, ChevronDown, ChevronUp, X, RotateCcw, Settings2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { toast } from "sonner";
import { JobRunsPanel } from "@/components/emr/JobRunsPanel";
import { JsonTemplateEditor } from "@/components/templates/JsonTemplateEditor";
import { TemplateVariableFields } from "@/components/templates/TemplateVariableFields";
import { Button } from "@/components/ui/button";

import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useClusterSelection } from "@/hooks/useClusterSelection";
import { VirtualClusterSelect } from "@/components/emr/VirtualClusterSelect";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { useAccountTemplateVariables } from "@/hooks/useAccountTemplateVariables";
import { useActiveAwsAccount } from "@/hooks/useAwsSettings";
import { useStartJobRun } from "@/hooks/useEmr";
import { useSubmitJobSubmissionHistory } from "@/hooks/useSubmitJobAutoRefresh";
import { useCreateJobConfigTemplate, useJobConfigTemplates, useSubmitUser } from "@/hooks/useJobConfigTemplates";
import { useTemplates } from "@/hooks/useTemplates";
import { getShortcutPrimaryKey, SHORTCUT_IDS } from "@/data/keyboardShortcuts";
import { applyResourceOverride } from "@/services/resourceOverride";
import { applyRuntimeToSourcePayload, formatSourceJobPayload, parseSourceJobPayload } from "@/services/startJobPayload";
import { parameterizeSourcePayloadForTemplate } from "@/services/parameterizeEntryPointArguments";
import {
  getDefaultCustomVariableValues,
  isBuiltinTemplateVariable,
  MissingTemplateVariablesError,
  resolveTemplatePayload,
  toStartJobRunRequest,
  validateSubmitPayload
} from "@/services/templateEngine";
import {
  readSubmitJobFormCache,
  readSubmitJobLastTemplate,
  writeSubmitJobFormCache,
  writeSubmitJobLastTemplate
} from "@/services/submitJobFormStorage";
import { useSessionStore } from "@/stores/sessionStore";
import type {
  AwsAccountSummary,
  JobRunSummary,
  SparkResourceConfig,
  StartJobRunRequest,
  TemplateVariableDefinition
} from "@/types/domain";

const SUBMIT_SHORTCUT = getShortcutPrimaryKey(SHORTCUT_IDS.SUBMIT_JOB);
const PREVIEW_JSON_SHORTCUT = getShortcutPrimaryKey(SHORTCUT_IDS.SUBMIT_PREVIEW_JSON);
const TOGGLE_MODE_SHORTCUT = getShortcutPrimaryKey(SHORTCUT_IDS.SUBMIT_TOGGLE_MODE);
const FORM_PANE_MIN_PX = 220;
const HISTORY_PANE_MIN_PX = 140;
const SPLITTER_PX = 12;

type SubmitJobPageProps = {
  onOpenClusters?: () => void;
  onManage?: (destination: TemplateDestination) => void;
  onOpenS3?: (uri: string) => void;
  onOpenLogs?: (job: JobRunSummary) => void;
  onOpenAiAssistant?: () => void;
};

export function SubmitJobPage(props: SubmitJobPageProps) {
  const account = useActiveAwsAccount().data;
  return <AccountSubmitJobPage key={JSON.stringify([account?.id, account?.region])} account={account} {...props} />;
}

function AccountSubmitJobPage({
  account,
  onOpenClusters,
  onManage,
  onOpenS3,
  onOpenLogs,
  onOpenAiAssistant
}: SubmitJobPageProps & { account?: AwsAccountSummary }) {
  const t = useT();
  const accountId = account?.id;
  const setSelectedVirtualClusterId = useSessionStore((state) => state.setSelectedVirtualClusterId);
  const clonedJobRequest = useSessionStore((state) => state.clonedJobRequest);
  const setClonedJobRequest = useSessionStore((state) => state.setClonedJobRequest);
  const pendingSourceSubmit = useSessionStore((state) => state.pendingSourceSubmit);
  const setPendingSourceSubmit = useSessionStore((state) => state.setPendingSourceSubmit);
  const { current: cluster, query: clusterQuery } = useClusterSelection();
  const virtualClusterId = cluster?.id;
  const accountVariablesQuery = useAccountTemplateVariables(accountId);
  const accountVariables = accountVariablesQuery.data;
  const startJobRun = useStartJobRun();
  const { submissionJobs, trackingCount, delayed, refreshing, refresh } =
    useSubmitJobSubmissionHistory(virtualClusterId);
  const jobConfigTemplates = useJobConfigTemplates();
  const createTemplate = useCreateJobConfigTemplate();
  const resourceTemplates = useTemplates();
  const submitUserQuery = useSubmitUser();

  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("");
  const [resourceTemplateId, setResourceTemplateId] = useState("tiny");
  const [restoredTemplateId, setRestoredTemplateId] = useState<string>();
  const [customVariables, setCustomVariables] = useState<Record<string, string | number | boolean | string[]>>({});
  const [previewOpen, setPreviewOpen] = useState(false);
  const [cloneRequest, setCloneRequest] = useState<StartJobRunRequest>();
  const [mode, setMode] = useState<"template" | "source">("template");
  const [sourceJson, setSourceJson] = useState("{}");
  const [sourceOrigin, setSourceOrigin] = useState<"template" | "external">("external");
  const [sourceSwitchConfirmOpen, setSourceSwitchConfirmOpen] = useState(false);
  const [createTemplateDialogOpen, setCreateTemplateDialogOpen] = useState(false);
  const [createTemplateName, setCreateTemplateName] = useState("");
  const [createTemplateDescription, setCreateTemplateDescription] = useState("");
  useWorkspaceDraft(mode === "source" && sourceOrigin === "external");
  const [panel, setPanel] = useState<"normal" | "collapsed" | "max">("normal");
  const [previewWidth, setPreviewWidth] = useState(480);
  const [fullPreview, setFullPreview] = useState(false);
  const [highlightId, setHighlightId] = useState<string>();
  const [formPaneHeight, setFormPaneHeight] = useState<number | null>(() => {
    try {
      return Number(localStorage.getItem("emr-eks:submit-form-height")) || null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (!formPaneHeight) return;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem("emr-eks:submit-form-height", String(formPaneHeight));
      } catch {
        /* optional preference */
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [formPaneHeight]);
  useEffect(() => {
    if (!highlightId) return;
    const timer = setTimeout(() => setHighlightId(undefined), 2000);
    return () => clearTimeout(timer);
  }, [highlightId]);
  const showSubmission = useCallback((job: JobRunSummary) => {
    setHighlightId(job.id);
    setPanel((current) => current === "collapsed" ? "normal" : current);
    setFullPreview(false);
  }, []);
  const closePreview = useCallback(() => {
    setPreviewOpen(false);
    setFullPreview(false);
  }, []);
  const previewOpenRef = useRef(previewOpen);
  const modeRef = useRef(mode);
  const runtimeSyncRef = useRef<{ virtualClusterId: string; resourceTemplateId: string } | null>(null);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  previewOpenRef.current = previewOpen;
  modeRef.current = mode;

  const templates = jobConfigTemplates.data ?? [];
  const resources = resourceTemplates.data?.resourceTemplates ?? [];
  const selectedTemplate = templates.find((template) => template.id === selectedTemplateId) ?? templates[0];
  const { formVariables, accountVariableNames } = useMemo(() => {
    const formVariables: TemplateVariableDefinition[] = [];
    const accountVariableNames: string[] = [];
    for (const variable of selectedTemplate?.customVariables ?? []) {
      if (isBuiltinTemplateVariable(variable.name)) continue;
      if (accountVariables && Object.hasOwn(accountVariables, variable.name)) {
        accountVariableNames.push(variable.label ?? variable.name);
      } else {
        formVariables.push(variable);
      }
    }
    return { formVariables, accountVariableNames };
  }, [accountVariables, selectedTemplate]);
  const selectedResources =
    resources.find((template) => template.id === resourceTemplateId)?.resources ??
    resources.find((template) => template.id === "tiny")?.resources ??
    defaultResources();

  useEffect(() => {
    if (templates.length === 0 || templates.some((template) => template.id === selectedTemplateId)) return;
    const lastTemplateId = accountId ? readSubmitJobLastTemplate(accountId) : undefined;
    if (lastTemplateId && templates.some((template) => template.id === lastTemplateId)) {
      setSelectedTemplateId(lastTemplateId);
      return;
    }
    setSelectedTemplateId(templates[0].id);
  }, [accountId, selectedTemplateId, templates]);

  useEffect(() => {
    if (!selectedTemplate) return;
    const defaults = getDefaultCustomVariableValues(selectedTemplate);
    const cached = accountId ? readSubmitJobFormCache(accountId, selectedTemplate.id) : undefined;
    for (const variable of selectedTemplate.customVariables) {
      const cachedValue = cached?.customVariables?.[variable.name];
      const defaultValue = defaults[variable.name];
      if (
        cachedValue !== undefined &&
        typeof cachedValue === typeof defaultValue &&
        (!Array.isArray(defaultValue) || Array.isArray(cachedValue))
      ) {
        defaults[variable.name] = cachedValue;
      }
    }
    setCustomVariables(defaults);
    setRestoredTemplateId(selectedTemplate.id);
    setResourceTemplateId(cached?.resourceTemplateId ?? selectedTemplate.defaultResourceTemplateId ?? "tiny");
  }, [accountId, selectedTemplate?.id, selectedTemplate?.updatedAt]);

  useEffect(() => {
    if (!accountId || !selectedTemplateId || selectedTemplateId !== restoredTemplateId || cloneRequest) return;
    writeSubmitJobFormCache(accountId, selectedTemplateId, {
      resourceTemplateId,
      customVariables
    });
    writeSubmitJobLastTemplate(accountId, selectedTemplateId);
  }, [accountId, cloneRequest, customVariables, resourceTemplateId, restoredTemplateId, selectedTemplateId]);

  useEffect(() => {
    if (!clonedJobRequest) return;
    setCloneRequest({
      ...clonedJobRequest,
      name: `${clonedJobRequest.name}-copy`
    });
    setSelectedVirtualClusterId(clonedJobRequest.virtualClusterId);
    setClonedJobRequest(undefined);
    toast.success(t("Cloned job configuration loaded."));
  }, [clonedJobRequest, setClonedJobRequest, setSelectedVirtualClusterId]);

  useEffect(() => {
    if (!pendingSourceSubmit) return;
    setPanel("normal");
    closePreview();
    setMode("source");
    setSourceOrigin("external");
    setSourceJson(formatSourceJobPayload(pendingSourceSubmit.payload));
    setSelectedVirtualClusterId(pendingSourceSubmit.virtualClusterId);
    runtimeSyncRef.current = {
      virtualClusterId: pendingSourceSubmit.virtualClusterId,
      resourceTemplateId
    };
    setPendingSourceSubmit(undefined);
    toast.success(t("Loaded job configuration into Source submit."));
  }, [closePreview, pendingSourceSubmit, resourceTemplateId, setPendingSourceSubmit, setSelectedVirtualClusterId]);

  useEffect(() => {
    if (mode !== "source" || !virtualClusterId) return;

    const previous = runtimeSyncRef.current;
    if (!previous) {
      runtimeSyncRef.current = { virtualClusterId, resourceTemplateId };
      return;
    }
    if (previous.resourceTemplateId === resourceTemplateId) {
      return;
    }
    runtimeSyncRef.current = { virtualClusterId, resourceTemplateId };

    setSourceJson((current) => {
      const parsed = parseSourceJobPayload(current);
      if (!parsed.ok) {
        toast.error("Fix JSON before syncing Runtime selection.");
        return current;
      }
      try {
        const next = applyRuntimeToSourcePayload(parsed.payload, String(parsed.payload.virtualClusterId ?? ""), selectedResources);
        const formatted = formatSourceJobPayload(next);
        return formatted !== current ? formatted : current;
      } catch {
        toast.error("Could not apply resource template to source JSON.");
        return current;
      }
    });
  }, [mode, resourceTemplateId, selectedResources, virtualClusterId]);

  const resolution = useMemo(() => {
    if (cloneRequest || !selectedTemplate || !virtualClusterId || selectedTemplate.id !== restoredTemplateId) return {};
    if (!accountVariables) {
      return {
        error: accountVariablesQuery.isError
          ? t("Could not load account template variables.")
          : t("Loading account template variables…")
      };
    }
    try {
      return {
        payload: resolveTemplatePayload(selectedTemplate, {
          virtualClusterId,
          submitUser: submitUserQuery.data ?? "user",
          account,
          customVariables,
          accountVariables
        })
      };
    } catch (error) {
      if (!(error instanceof MissingTemplateVariablesError)) return { error: t("Could not resolve template JSON.") };
      const builtins = error.variables.filter(isBuiltinTemplateVariable);
      const custom = error.variables.filter((name) => !isBuiltinTemplateVariable(name));
      const messages = [];
      if (builtins.length) {
        messages.push(
          t("Built-in template variables unavailable for the current account: {names}.", {
            names: builtins.join(", ")
          })
        );
      }
      if (custom.length) {
        messages.push(
          t("Missing template variables: {names}. Set them in Templates → Account Variables or provide template values.", {
            names: custom.join(", ")
          })
        );
      }
      return { error: messages.join(" ") };
    }
  }, [
    account,
    accountVariables,
    accountVariablesQuery.isError,
    cloneRequest,
    customVariables,
    restoredTemplateId,
    selectedTemplate,
    submitUserQuery.data,
    t,
    virtualClusterId
  ]);
  const { payload: resolvedPayload, error: resolutionError } = resolution;

  const defaults = useMemo(() => (selectedTemplate ? getDefaultCustomVariableValues(selectedTemplate) : {}), [selectedTemplate]);
  // Keep the editable EMR payload distinct from the exact request sent to Tauri.
  const { previewPayload, templateRequest, previewErrors } = useMemo(() => {
    if (cloneRequest)
      return {
        previewPayload: cloneRequest,
        templateRequest: { ...cloneRequest, accountId: cloneRequest.accountId ?? accountId },
        previewErrors: []
      };
    if (!resolvedPayload || !selectedTemplate) return { previewErrors: [resolutionError ?? t("Select a template and cluster")] };
    try {
      const previewPayload = applyResourceOverride(resolvedPayload, selectedResources);
      const validation = validateSubmitPayload(previewPayload, formVariables, customVariables);
      if (!validation.ok) return { previewPayload, previewErrors: validation.errors };
      return {
        previewPayload,
        templateRequest: {
          ...toStartJobRunRequest(resolvedPayload, selectedResources),
          templateName: selectedTemplate.name,
          accountId
        },
        previewErrors: []
      };
    } catch {
      return { previewErrors: [t("Could not resolve template JSON.")] };
    }
  }, [
    accountId,
    cloneRequest,
    selectedTemplate,
    resolutionError,
    resolvedPayload,
    selectedResources,
    formVariables,
    customVariables,
    t
  ]);
  const source = useMemo(() => mode === "source" ? parseSourceJobPayload(sourceJson) : undefined, [mode, sourceJson]);
  const target = source ? (source.ok ? source.payload : undefined) : previewPayload;
  const targetMismatch = Boolean(cluster && target && target.virtualClusterId !== virtualClusterId);

  function confirmTarget() {
    if (!virtualClusterId || !target) return;
    if (mode === "template" && cloneRequest) {
      setCloneRequest({ ...cloneRequest, virtualClusterId });
      return;
    }
    if (mode === "template") enterSourceMode();
    setSourceJson(formatSourceJobPayload({ ...target, virtualClusterId }));
  }

  const submit = useCallback(async () => {
    try {
      let request: StartJobRunRequest | undefined;
      if (mode === "source") {
        const parsed = parseSourceJobPayload(sourceJson);
        if (!parsed.ok) {
          toast.error(parsed.error);
          return;
        }
        const overridden = applyResourceOverride(parsed.payload, selectedResources);
        const validation = validateSubmitPayload(overridden);
        if (!validation.ok) {
          validation.errors.forEach((message) => toast.error(message));
          return;
        }
        request = toStartJobRunRequest(parsed.payload, selectedResources);
      } else {
        request = templateRequest;
      }
      if (!request) {
        previewErrors.forEach((message) => toast.error(message));
        return;
      }
      if (!virtualClusterId || request.virtualClusterId !== virtualClusterId) {
        toast.error(t(virtualClusterId ? "Job target differs from the selected cluster." : "No running clusters"));
        return;
      }
      const job = await startJobRun.mutateAsync({ ...request, accountId });
      showSubmission(job);
      toast.success(t("Submitted {name}", { name: job.name }));
      setCloneRequest(undefined);
    } catch (error) {
      toast.error(errorMessage(error, "Failed to submit job."));
    }
  }, [virtualClusterId, templateRequest, previewErrors, accountId, showSubmission, mode, selectedResources, sourceJson, startJobRun, t]);

  const enterSourceMode = useCallback(() => {
    closePreview();
    if (previewPayload) {
      setSourceJson(formatSourceJobPayload(previewPayload));
      setSourceOrigin(cloneRequest ? "external" : "template");
    } else {
      setSourceJson("{}");
      setSourceOrigin("external");
    }
    runtimeSyncRef.current = virtualClusterId ? { virtualClusterId, resourceTemplateId } : null;
    setMode("source");
  }, [cloneRequest, closePreview, previewPayload, resourceTemplateId, virtualClusterId]);

  const enterTemplateMode = useCallback(() => {
    if (sourceOrigin === "template") {
      setMode("template");
      return;
    }
    setSourceSwitchConfirmOpen(true);
  }, [sourceOrigin]);

  const handleModeChange = useCallback(
    (nextMode: string) => {
      if (nextMode === mode) return;
      if (nextMode === "source") {
        enterSourceMode();
        return;
      }
      enterTemplateMode();
    },
    [enterSourceMode, enterTemplateMode, mode]
  );

  const discardSourceAndSwitchToTemplate = useCallback(() => {
    setSourceSwitchConfirmOpen(false);
    setSourceJson("{}");
    setSourceOrigin("external");
    setMode("template");
  }, []);

  const openCreateTemplateDialog = useCallback(() => {
    setSourceSwitchConfirmOpen(false);
    setCreateTemplateName("");
    setCreateTemplateDescription("");
    setCreateTemplateDialogOpen(true);
  }, []);

  const saveTemplateFromSource = useCallback(async () => {
    const name = createTemplateName.trim();
    if (!name) {
      toast.error("Template name is required.");
      return;
    }
    const parsed = parseSourceJobPayload(sourceJson);
    if (!parsed.ok) {
      toast.error(parsed.error);
      return;
    }
    const now = new Date().toISOString();
    const templateId = crypto.randomUUID();
    const description = createTemplateDescription.trim();
    const parameterized = parameterizeSourcePayloadForTemplate(parsed.payload);
    try {
      await createTemplate.mutateAsync({
        id: templateId,
        name,
        description: description || undefined,
        payloadTemplate: parameterized.payloadTemplate,
        customVariables: parameterized.customVariables,
        defaultResourceTemplateId: resourceTemplateId,
        builtIn: false,
        createdAt: now,
        updatedAt: now
      });
      setSelectedTemplateId(templateId);
      setMode("template");
      setSourceOrigin("template");
      setCreateTemplateDialogOpen(false);
      setSourceSwitchConfirmOpen(false);
      toast.success(
        parameterized.customVariables.length > 0
          ? t("Template created with {count} variables from entryPointArguments.", {
              count: parameterized.customVariables.length
            })
          : t("Template created from source JSON.")
      );
    } catch (error) {
      toast.error(errorMessage(error, "Failed to create template."));
    }
  }, [createTemplate, createTemplateDescription, createTemplateName, resourceTemplateId, sourceJson]);

  const beginFormPaneResize = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;

    const formPane = container.querySelector<HTMLElement>("[data-submit-form-pane]");
    const startY = event.clientY;
    const startHeight = formPane?.getBoundingClientRect().height ?? container.clientHeight * 0.7;

    const handleMove = (moveEvent: MouseEvent) => {
      const maxHeight = container.clientHeight - HISTORY_PANE_MIN_PX - SPLITTER_PX;
      const nextHeight = Math.min(maxHeight, Math.max(FORM_PANE_MIN_PX, startHeight + moveEvent.clientY - startY));
      setFormPaneHeight(nextHeight);
    };
    const handleUp = () => {
      document.removeEventListener("mousemove", handleMove);
      document.removeEventListener("mouseup", handleUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    document.addEventListener("mousemove", handleMove);
    document.addEventListener("mouseup", handleUp);
    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";
  }, []);

  const toggleSubmitMode = useCallback(() => {
    if (modeRef.current === "template") {
      enterSourceMode();
      return;
    }
    enterTemplateMode();
  }, [enterSourceMode, enterTemplateMode]);

  const openPreview = useCallback(() => {
    setPreviewOpen(true);
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        isImeComposing(event) ||
        sourceSwitchConfirmOpen ||
        createTemplateDialogOpen ||
        document.querySelector('[role="dialog"], [role="listbox"]')
      )
        return;
      if (previewOpenRef.current && event.key === "Escape") {
        closePreview();
        return;
      }
      if (panel === "max" || startJobRun.isPending || event.repeat) return;

      if (event.key === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const target = event.target as HTMLElement | null;
        if (target?.closest("aside, input, textarea, select, [contenteditable='true'], .cm-editor")) {
          return;
        }
        event.preventDefault();
        toggleSubmitMode();
        return;
      }

      const mod = event.metaKey || event.ctrlKey;
      if (!mod) return;

      if (event.shiftKey && (event.key === "P" || event.key === "p")) {
        if (modeRef.current !== "template") return;
        event.preventDefault();
        openPreview();
        return;
      }

      if (!event.shiftKey && event.key === "Enter") {
        event.preventDefault();
        void submit();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    createTemplateDialogOpen,
    panel,
    startJobRun.isPending,
    closePreview,
    openPreview,
    sourceSwitchConfirmOpen,
    toggleSubmitMode,
    submit
  ]);

  const latest = submissionJobs.data?.[0];
  const showPreview = previewOpen && mode === "template";
  const resource = selectedResources;
  return (
    <div ref={splitContainerRef} className="flex h-[calc(100vh-3rem)] min-h-0 flex-col overflow-hidden">
      <div
        data-submit-form-pane
        className={panel === "max" ? "hidden" : "flex min-h-0 flex-col gap-3"}
        style={
          panel === "collapsed" || (fullPreview && showPreview)
            ? { flex: 1 }
            : formPaneHeight
              ? { height: `clamp(${FORM_PANE_MIN_PX}px, ${formPaneHeight}px, calc(100% - ${HISTORY_PANE_MIN_PX + SPLITTER_PX}px))` }
              : { flex: "7 1 0%" }
        }
      >
        <div className="flex shrink-0 items-center justify-between gap-2">
          <Tabs value={mode} onValueChange={handleModeChange}>
            <TabsList className="h-9 border bg-muted p-0.5" title={t("Toggle mode") + " · " + TOGGLE_MODE_SHORTCUT}>
              <TabsTrigger value="template">{t("Template")}</TabsTrigger>
              <TabsTrigger value="source">{t("Source")}</TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="flex items-center gap-2">
            {mode === "template" && (
              <Button
                variant={showPreview ? "secondary" : "outline"}
                size="sm"
                aria-pressed={showPreview}
                title={PREVIEW_JSON_SHORTCUT}
                onClick={showPreview ? closePreview : openPreview}
              >
                <Eye className="size-4" />
                {t("Preview JSON")}
              </Button>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="sm" disabled={startJobRun.isPending || !virtualClusterId || targetMismatch} onClick={submit}>
                  <Send className="size-4" />
                  {startJobRun.isPending ? t("Submitting...") : t("Submit")}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {t("Submit job")} · {SUBMIT_SHORTCUT}
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
        {!clusterQuery.isLoading && (!cluster || targetMismatch) && (
          <div role="status" className="flex shrink-0 items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1 text-table text-amber-900">
            {cluster ? (
              <>
                {t("Job target differs from the selected cluster.")}
                <Button size="sm" variant="outline" className="ml-auto h-7 text-table" onClick={confirmTarget}>
                  {t("Use {name} as target", { name: cluster.name })}
                </Button>
              </>
            ) : (
              <>
                {clusterQuery.error ? t("Cluster unavailable. Retry.") : t("No running clusters")}
                {onOpenClusters && <Button size="sm" variant="link" className="ml-auto h-7" onClick={onOpenClusters}>{t("Go to Virtual Clusters")}</Button>}
              </>
            )}
          </div>
        )}
        <div className="flex min-h-0 flex-1">
          <div
            className={
              showPreview && fullPreview
                ? "hidden"
                : "@container/form flex min-w-0 flex-1 flex-col overflow-auto rounded-xl border bg-card p-4"
            }
          >
            {cloneRequest && mode === "template" ? (
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold">{t("Cloned Job Configuration")}</h2>
                  <div className="truncate font-mono text-table">
                    {cloneRequest.name} · {cloneRequest.virtualClusterId}
                  </div>
                </div>
                <Button size="sm" variant="outline" onClick={() => setCloneRequest(undefined)}>
                  {t("Use Template Instead")}
                </Button>
              </div>
            ) : (
              <>
                <fieldset className="min-w-0 shrink-0">
                  <legend className="sr-only">{t("Runtime Selection")}</legend>
                  <div
                    className={
                      "grid grid-cols-2 gap-x-4 gap-y-2 " + (mode === "template" ? "@[620px]/form:grid-cols-[1.6fr_1fr_1fr]" : "")
                    }
                  >
                    {mode === "template" && (
                      <div className="col-span-2 min-w-0 @[620px]/form:col-span-1">
                        <Field label={t("Template")}>
                          <JobTemplatePicker
                            accountId={accountId}
                            templates={templates}
                            selected={selectedTemplate}
                            onSelect={setSelectedTemplateId}
                            onManage={onManage}
                          />
                        </Field>
                      </div>
                    )}
                    <Field label={t("Virtual Cluster")}>
                      <VirtualClusterSelect className="h-[34px] w-full [&>span]:truncate" />
                    </Field>
                    <Field label={t("Resource Template")}>
                      <div className="flex min-w-0 items-center gap-1">
                        <Select value={resourceTemplateId} onValueChange={setResourceTemplateId}>
                          <SelectTrigger className="h-[34px] min-w-0 flex-1 [&>span]:truncate" aria-label={t("Resource Template")}>
                            <SelectValue placeholder={t("Select resources")}>
                              {resources.find((item) => item.id === resourceTemplateId)?.name}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              {resources.map(({ id, name, resources: r }) => (
                                <SelectItem key={id} value={id} textValue={name}>
                                  <span className="block">{name}</span>
                                  <span className="block text-xs text-muted-foreground">
                                    Driver {r.driverCores}c / {r.driverMemory} · Executors {r.executorInstances} × {r.executorCores}c /{" "}
                                    {r.executorMemory}
                                  </span>
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                        {onManage && (
                          <Button
                            size="icon"
                            variant="ghost"
                            className="size-8 shrink-0 text-muted-foreground"
                            title={t("Resource Templates")}
                            aria-label={t("Resource Templates")}
                            onClick={() => onManage("resources")}
                          >
                            <Settings2 className="size-4" />
                          </Button>
                        )}
                      </div>
                    </Field>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
                    <span className="flex items-center gap-1.5">
                      <Cpu className="size-3.5" />
                      Driver {resource.driverCores}c / {resource.driverMemory}
                    </span>
                    <span>
                      Executors {resource.executorInstances} × {resource.executorCores}c / {resource.executorMemory}
                    </span>
                    <span className="ml-auto truncate">
                      {account?.name} · {account?.region}
                    </span>
                  </div>
                </fieldset>
                {mode === "template" ? (
                  <div className="mt-3 border-t pt-2">
                    <div className="mb-2 flex items-center justify-between">
                      <h2 className="text-sm font-semibold">
                        {t("Job parameters")}{" "}
                        <span className="ml-1 rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">
                          {formVariables.length}
                        </span>
                      </h2>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 text-xs text-muted-foreground"
                        disabled={
                          !formVariables.some(({ name }) => JSON.stringify(customVariables[name]) !== JSON.stringify(defaults[name]))
                        }
                        onClick={() => setCustomVariables(defaults)}
                      >
                        <RotateCcw className="size-3.5" />
                        {t("Restore defaults")}
                      </Button>
                    </div>
                    {jobConfigTemplates.isError ? <p role="alert">{t("Could not load templates")}</p> : null}
                    {selectedTemplate && (formVariables.length > 0 || accountVariableNames.length === 0) && (
                      <TemplateVariableFields
                        variables={formVariables}
                        values={customVariables}
                        defaults={defaults}
                        onChange={setCustomVariables}
                      />
                    )}
                    {accountVariableNames.length > 0 && (
                      <details className="mt-3 text-xs text-muted-foreground">
                        <summary className="cursor-pointer py-2">
                          {t("Account Variables")} · {accountVariableNames.length}
                        </summary>
                        {t("Using account values for {names}.", { names: accountVariableNames.join(", ") })}
                      </details>
                    )}
                    {resolutionError && (
                      <p role="status" className="mt-2 text-table text-muted-foreground">
                        {resolutionError}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="mt-3 min-h-36 flex-1">
                    <JsonTemplateEditor
                      value={sourceJson}
                      onChange={(value) => {
                        setSourceJson(value);
                        setSourceOrigin("external");
                      }}
                      enableTemplateVariables={false}
                      fillHeight
                    />
                  </div>
                )}
              </>
            )}
          </div>
          {showPreview && (
            <>
              {!fullPreview && <ColumnDivider width={previewWidth} min={320} max={680} onChange={setPreviewWidth} />}
              <section
                aria-label={t("Resolved Submit Payload")}
                className="flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card"
                style={{ width: fullPreview ? "100%" : `min(${previewWidth}px, 55%)` }}
              >
                <div className="flex h-10 shrink-0 items-center gap-1 border-b px-3">
                  <h2 className="mr-auto text-table font-semibold">{t("Resolved Submit Payload")}</h2>
                  {templateRequest && <CopyJsonButton label="JSON" value={templateRequest} />}
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7"
                    aria-label={fullPreview ? t("Restore panel") : t("Maximize panel")}
                    onClick={() => setFullPreview((v) => !v)}
                  >
                    {fullPreview ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
                  </Button>
                  <Button size="icon" variant="ghost" className="size-7" aria-label={t("Close")} onClick={closePreview}>
                    <X className="size-4" />
                  </Button>
                </div>
                {templateRequest ? (
                  <JsonTemplateEditor
                    fillHeight
                    readOnly
                    enableTemplateVariables={false}
                    className="rounded-none border-0"
                    value={JSON.stringify(templateRequest, null, 2)}
                    onChange={() => {}}
                  />
                ) : (
                  <ul role="status" className="space-y-2 overflow-y-auto p-4 text-table text-destructive">
                    {previewErrors.map((message, i) => (
                      <li key={i}>{message}</li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
        </div>
      </div>
      {!(fullPreview && showPreview) &&
        (panel === "normal" ? (
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label={t("Resize editor and recent submissions")}
            aria-valuenow={formPaneHeight ?? undefined}
            className="group flex h-3 shrink-0 cursor-row-resize items-center justify-center"
            onMouseDown={beginFormPaneResize}
          >
            <div className="h-1 w-10 rounded-full bg-border group-hover:bg-primary/50" />
          </div>
        ) : panel === "collapsed" ? (
          <div className="h-3" />
        ) : null)}
      <div
        className={fullPreview && showPreview ? "hidden" : "flex min-h-0 flex-col overflow-hidden"}
        style={{ flex: panel === "collapsed" ? "none" : formPaneHeight || panel === "max" ? "1 1 0%" : "3 1 0%" }}
      >
        <JobRunsPanel
          virtualClusterId={virtualClusterId}
          title={t("Recent Submissions")}
          submittedOnly
          submissionJobsQuery={submissionJobs}
          onOpenLogs={onOpenLogs}
          onOpenAiAssistant={onOpenAiAssistant}
          onSubmissionStarted={showSubmission}
          onOpenS3={onOpenS3}
          historyActive={panel !== "collapsed"}
          onOpenSubmit={() => setPanel("normal")}
          protectSource={mode === "source" && sourceOrigin === "external"}
          collapsed={panel === "collapsed"}
          highlightId={highlightId}
          headerActions={
            <>
              {panel === "collapsed" && latest && latest.virtualClusterId === virtualClusterId && (
                <JobStateLabel state={latest.state} />
              )}
              {trackingCount > 0 ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className={delayed ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                      {delayed ? t("Update delayed · retrying") : t("Tracking {count} jobs", { count: trackingCount })}
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>{t("Active jobs update individually. Tracking stops when they finish.")}</TooltipContent>
                </Tooltip>
              ) : submissionJobs.dataUpdatedAt > 0 && !submissionJobs.error ? (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {t("Updated {time}", { time: new Date(submissionJobs.dataUpdatedAt).toTimeString().slice(0, 8) })}
                </span>
              ) : null}
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label={t("Refresh recent submissions")}
                title={t("Refresh recent submissions")}
                disabled={!virtualClusterId || refreshing || submissionJobs.isFetching}
                onClick={() => void refresh()}
              >
                <RefreshCw className={refreshing || submissionJobs.isFetching ? "size-4 motion-safe:animate-spin" : "size-4"} />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label={panel === "collapsed" ? t("Restore panel") : t("Collapse panel")}
                onClick={() => setPanel(panel === "collapsed" ? "normal" : "collapsed")}
              >
                {panel === "collapsed" ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label={panel === "max" ? t("Restore panel") : t("Maximize panel")}
                onClick={() => setPanel(panel === "max" ? "normal" : "max")}
              >
                {panel === "max" ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
              </Button>
            </>
          }
          className="min-h-0 flex-1"
        />
      </div>
      <Dialog open={sourceSwitchConfirmOpen} onOpenChange={setSourceSwitchConfirmOpen}>
        <DialogContent className="max-w-md sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("Switch to Template submit?")}</DialogTitle>
            <DialogDescription>{t("Switching discards your source JSON unless you save it as a template.")}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
            <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => setSourceSwitchConfirmOpen(false)}>
              {t("Cancel")}
            </Button>
            <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={openCreateTemplateDialog}>
              {t("Create template and switch")}
            </Button>
            <Button type="button" className="w-full sm:w-auto" onClick={discardSourceAndSwitchToTemplate}>
              {t("Discard and switch")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={createTemplateDialogOpen} onOpenChange={setCreateTemplateDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Create template from source")}</DialogTitle>
            <DialogDescription>
              {t("Save the current source JSON as a job config template, then switch to Template submit.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Field label={t("Name")}>
              <Input
                value={createTemplateName}
                onChange={(event) => setCreateTemplateName(event.target.value)}
                placeholder={t("Template name")}
              />
            </Field>
            <Field label={t("Description")}>
              <Textarea
                value={createTemplateDescription}
                onChange={(event) => setCreateTemplateDescription(event.target.value)}
                placeholder={t("Optional description")}
                rows={3}
              />
            </Field>
          </div>
          <DialogFooter className="gap-2 sm:justify-end">
            <Button type="button" variant="outline" onClick={() => setCreateTemplateDialogOpen(false)}>
              {t("Cancel")}
            </Button>
            <Button
              type="button"
              disabled={!createTemplateName.trim() || createTemplate.isPending}
              onClick={() => void saveTemplateFromSource()}
            >
              {createTemplate.isPending ? t("Saving...") : t("Save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label className="text-table text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}

function defaultResources(): SparkResourceConfig {
  return { driverCores: 1, driverMemory: "1G", executorCores: 1, executorMemory: "1G", executorInstances: 1 };
}

function errorMessage(error: unknown, fallback: string) {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return fallback;
}
