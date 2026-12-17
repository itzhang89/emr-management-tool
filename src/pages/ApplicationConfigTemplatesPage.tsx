import { useDiscardChanges } from "@/components/layout/DiscardChanges";
import { useWorkspaceDraft } from "@/components/layout/WorkspaceDraft";
import { TemplateActions, TemplateSearch } from "@/components/templates/WorkspaceControls";
import { Table, TableHead, TableHeader, TableBody, TableRow, TableCell } from "@/components/ui/table";
import { formatModShortcut, isImeComposing } from "@/lib/keyboardShortcut";
import { BUILTIN_TEMPLATE_VARIABLES } from "@/services/templateEngine";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  ArrowLeft,
  Braces,
  ChevronRight,
  CornerDownLeft,
  ArrowDown,
  ArrowUp,
  CircleHelp,
  Copy,
  Download,
  Edit2,
  Plus,
  RotateCcw,
  Trash2
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { Checkbox } from "@/components/ui/checkbox";
import { DeleteVariableButton } from "@/components/templates/DeleteVariableButton";
import { JsonTemplateEditor } from "@/components/templates/JsonTemplateEditor";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  useCreateJobConfigTemplate,
  useDeleteJobConfigTemplate,
  useDuplicateJobConfigTemplate,
  useImportJobConfigTemplate,
  useJobConfigTemplates,
  useSetJobConfigTemplateScope,
  useUpdateJobConfigTemplate
} from "@/hooks/useJobConfigTemplates";
import { useActiveAwsAccount } from "@/hooks/useAwsSettings";
import { useAccountTemplateVariables } from "@/hooks/useAccountTemplateVariables";
import { useTemplates } from "@/hooks/useTemplates";
import { useT } from "@/i18n";
import { formatAppError } from "@/services/appErrorMessage";
import { TemplateWorkspace } from "@/components/templates/TemplateWorkspace";
import { TemplateVisualForm } from "@/components/templates/TemplateVisualForm";
import { useEksReleases } from "@/components/templates/TemplateChoices";
import { updateOverrides, setTemplateField } from "@/services/templateForm";
import { sparkEdits, type SparkDefaultsPatch } from "@/services/templateSpark";
import { TemplatePreview } from "@/components/templates/TemplatePreview";
import { TemplateDiagnostics, FieldHelp } from "@/components/templates/TemplateDiagnostics";
import { checkTemplate, type TemplateIssue } from "@/services/emrTemplateChecks";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { defaultExamplePayload, starters, type Starter } from "@/services/jobConfigExamples";
import { buildKnownTemplateVariables, scanTemplateVariables } from "@/services/jsonTemplateVariables";
import { buildImportedJobConfigTemplate } from "@/services/jobConfigImportExport";
import { TemplateExportDialog, TemplateImportButton } from "@/components/templates/TemplateTransfer";
import { defaultFormatForVariableType } from "@/services/dateFormat";
import {
  BOOLEAN_OUTPUT_OPTIONS,
  defaultBooleanOutputStyle,
  describeBooleanVariable,
  formatBooleanValue,
  parseBooleanOutputStyle,
  resolveBooleanDefaultValue
} from "@/services/booleanVariable";
import { ENUM_DISPLAY_OPTIONS, inferEnumDisplayFormat, parseEnumDisplayFormat } from "@/services/enumVariable";
import type {
  TemplateResolveContext,
  JobTemplateWrite,
  JobConfigTemplate,
  TemplateVariableDefinition,
  TemplateVariableType
} from "@/types/domain";
import { cn } from "@/lib/utils";

type Editing = { template?: JobConfigTemplate } | undefined;

type EditableVariable = TemplateVariableDefinition & { editorId: string };

const TEMPLATE_EDITOR_TEXT_INPUT_PROPS = {
  autoCapitalize: "none",
  autoCorrect: "off",
  spellCheck: false
} as const;

type TemplateEditorSnapshot = Pick<
  JobConfigTemplate,
  "name" | "description" | "payloadTemplate" | "customVariables" | "defaultResourceTemplateId" | "scope"
>;

type TemplatePanelProps = {
  embedded?: boolean;
  variablesDirty?: boolean;
  createInitially?: boolean;
  onUse?: (id: string) => void;
  onEditing?: (editing: boolean) => void;
};

export function ApplicationConfigTemplatesPage(props: TemplatePanelProps) {
  const accountId = useActiveAwsAccount().data?.id;
  return <AccountTemplatesPanel key={accountId} accountId={accountId} {...props} />;
}

function AccountTemplatesPanel({
  accountId,
  embedded,
  variablesDirty,
  createInitially,
  onUse,
  onEditing
}: TemplatePanelProps & { accountId?: string }) {
  const t = useT();
  const templates = useJobConfigTemplates();
  const resources = useTemplates().data?.resourceTemplates ?? [];
  const [query, setQuery] = useState("");
  const [selectedId, select] = useState<string>();
  const table = useRef<HTMLTableElement>(null);
  const [editing, setEditing] = useState<Editing>(createInitially ? {} : undefined);
  useEffect(() => onEditing?.(Boolean(editing)), [editing, onEditing]);
  const [confirmUnshare, setConfirmUnshare] = useState<() => Promise<void>>();
  const createTemplate = useCreateJobConfigTemplate();
  const importJobConfigTemplate = useImportJobConfigTemplate();
  const updateTemplate = useUpdateJobConfigTemplate();
  const setTemplateScope = useSetJobConfigTemplateScope();
  const deleteTemplate = useDeleteJobConfigTemplate();
  const duplicateTemplate = useDuplicateJobConfigTemplate();
  const [filter, setFilter] = useState("all");
  const accountVariables = useAccountTemplateVariables(accountId).data;
  const items = (templates.data ?? []).filter((template) => {
    if (![template.name, template.description].some((value) => value?.toLowerCase().includes(query.trim().toLowerCase())))
      return false;
    if (filter === "all") return true;
    if (template.builtIn) return filter === "builtIn";
    return (template.scope ?? "private") === filter;
  });

  const selectedIndex = items.findIndex(item => item.id === selectedId);
  useEffect(() => {
    if (editing || !items.length) return;
    const handleKey = (event: KeyboardEvent) => {
      const arrow = event.key === "ArrowDown" || event.key === "ArrowUp";
      if (
        (!arrow && event.key !== "Enter" && event.key.toLowerCase() !== "e") ||
        event.defaultPrevented || isImeComposing(event) ||
        event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
        !table.current || table.current.closest("[hidden]") ||
        document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]')
      ) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('textarea,[contenteditable="true"],[role="combobox"],input') &&
          !(arrow && target.matches('input[type="search"]'))) return;
      if (!arrow) {
        if (selectedIndex < 0 || (event.key === "Enter" && target?.closest('button:not([role="tab"]),a'))) return;
        event.preventDefault();
        if (!event.repeat) setEditing({ template: items[selectedIndex] });
        return;
      }
      event.preventDefault();
      const next = selectedIndex < 0 ? 0 : selectedIndex + (event.key === "ArrowDown" ? 1 : -1);
      const row = table.current.tBodies[0]?.rows[Math.max(0, Math.min(next, items.length - 1))];
      row?.focus({ preventScroll: true });
      row?.scrollIntoView?.({ block: "nearest" });
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [editing, items, selectedIndex]);

  const [exporting, setExporting] = useState<JobConfigTemplate>();

  const changeTemplateSharing = async (id: string, scope: "shared" | "private") => {
    try {
      await setTemplateScope.mutateAsync({ id, scope });
    } catch (error) {
      toast.error(formatAppError(error, t("Failed to change template sharing.")));
    }
  };

  const saveTemplate = async (template: JobTemplateWrite) => {
    try {
      if (editing?.template) {
        await updateTemplate.mutateAsync(template);
      } else {
        await createTemplate.mutateAsync(template);
      }
      toast.success(t("Application config template saved."));
      setEditing(undefined);
    } catch (error) {
      toast.error(formatAppError(error, "Failed to save template."));
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className={editing ? "hidden" : "flex min-h-0 flex-1 flex-col gap-3"}>
        {!embedded ? (
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{t("Application Config")}</h1>
            <p className="text-sm text-muted-foreground">{t("Manage full EMR submit JSON templates with variable substitution.")}</p>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <TemplateSearch value={query} onChange={setQuery} />
          <Select value={filter} onValueChange={setFilter}>
            <SelectTrigger className="h-9 w-fit" aria-label={t("Filter by template scope")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("All templates")}</SelectItem>
              <SelectItem value="private">{t("Current account")}</SelectItem>
              <SelectItem value="shared">{t("Shared across accounts")}</SelectItem>
              <SelectItem value="builtIn">{t("Built-in")}</SelectItem>
            </SelectContent>
          </Select>
          <div className="ml-auto flex gap-2 [&_svg]:size-4">
            <TemplateImportButton
              disabled={importJobConfigTemplate.isPending}
              variablesDirty={variablesDirty}
              onImport={async (payload, variableImport) => {
                await importJobConfigTemplate.mutateAsync({ ...buildImportedJobConfigTemplate(payload), variableImport });
                toast.success(
                  variableImport
                    ? t("Imported template and {count} account variables.", { count: Object.keys(variableImport.variables).length })
                    : t("Application config template imported.")
                );
              }}
            />
            <Button size="sm" onClick={() => setEditing({})}>
              <Plus data-icon="inline-start" />
              {t("New template")}
            </Button>
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card">
          <Table
            ref={table}
            containerClassName="min-h-0 flex-1"
            className="table-fixed text-table [&_th]:h-9 [&_td]:px-4 [&_td]:py-1.5"
          >
            <TableHeader className="sticky top-0 z-10 bg-muted text-xs">
              <TableRow>
                <TableHead>{t("Name")}</TableHead>
                <TableHead className="w-44">{t("Scope")}</TableHead>
                <TableHead className="w-32">{t("Variables")}</TableHead>
                <TableHead className="w-44">{t("Recommended Resource Template")}</TableHead>
                <TableHead className="w-40 text-right">{t("Actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((template, index) => {
                const count = template.customVariables?.length ?? 0;
                const shared = template.scope === "shared";
                const resource = resources.find((item) => item.id === template.defaultResourceTemplateId);
                const r = resource?.resources;
                return (
                  <TableRow
                    key={template.id}
                    tabIndex={index === Math.max(0, selectedIndex) ? 0 : -1}
                    className={cn(
                      "scroll-mt-10 hover:bg-primary/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary",
                      selectedId === template.id && "bg-primary/10"
                    )}
                    onFocus={() => select(template.id)}
                    onClick={(event) => {
                      if (!(event.target as Element).closest("button")) event.currentTarget.focus();
                    }}
                  >
                    <TableCell>
                      <button
                        className="block min-h-7 max-w-full truncate text-left font-medium hover:text-primary"
                        title={template.name}
                        onClick={() => setEditing({ template })}
                      >
                        {template.name}
                      </button>
                      {template.description && (
                        <p className="truncate text-xs text-muted-foreground" title={template.description}>
                          {template.description}
                        </p>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary" className={cn("font-normal", shared && "bg-primary/10 text-primary")}>
                        {template.builtIn ? t("Built-in") : shared ? t("Shared across accounts") : t("Current account")}
                      </Badge>
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {count === 1 ? t("{count} variable", { count }) : t("{count} variables", { count })}
                    </TableCell>
                    <TableCell
                      className="truncate"
                      title={
                        r
                          ? resource.name +
                            " · Driver " +
                            r.driverCores +
                            "c / " +
                            r.driverMemory +
                            " · Executors " +
                            r.executorInstances +
                            " × " +
                            r.executorCores +
                            "c / " +
                            r.executorMemory
                          : undefined
                      }
                    >
                      {resource?.name ?? template.defaultResourceTemplateId ?? "—"}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end text-muted-foreground">
                        {onUse && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 px-2 text-table text-primary"
                            onClick={() => onUse(template.id)}
                          >
                            {t("Use")}
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          title={t("Edit {name}", { name: template.name })}
                          aria-label={t("Edit {name}", { name: template.name })}
                          onClick={() => setEditing({ template })}
                        >
                          <Edit2 className="size-4" />
                        </Button>
                        <TemplateActions name={template.name}>
                          <Button variant="ghost" onClick={() => duplicateTemplate.mutate(template.id)}>
                            <Copy />
                            {t("Duplicate")}
                          </Button>
                          <Button variant="ghost" onClick={() => setExporting(template)}>
                            <Download />
                            {t("Export JSON")}
                          </Button>
                          {!template.builtIn && (
                            <>
                              <Button
                                variant="ghost"
                                disabled={setTemplateScope.isPending}
                                onClick={() => {
                                  if (shared) setConfirmUnshare(() => () => changeTemplateSharing(template.id, "private"));
                                  else void changeTemplateSharing(template.id, "shared");
                                }}
                              >
                                {shared ? t("Stop sharing") : t("Share with all accounts")}
                              </Button>
                              <Button
                                variant="ghost"
                                className="text-destructive"
                                onClick={async () => {
                                  if (
                                    !window.confirm(
                                      shared
                                        ? template.name + " · " + t("Delete this shared template from all accounts?")
                                        : t("Delete {name}?", { name: template.name })
                                    )
                                  )
                                    return;
                                  try {
                                    await deleteTemplate.mutateAsync(template.id);
                                    toast.success(t("Application config template deleted."));
                                  } catch (error) {
                                    toast.error(formatAppError(error, "Failed to delete template."));
                                  }
                                }}
                              >
                                <Trash2 />
                                {t("Delete")}
                              </Button>
                            </>
                          )}
                        </TemplateActions>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
              {!items.length && (
                <TableRow>
                  <TableCell colSpan={5} className="h-28 text-center text-muted-foreground">
                    {templates.isLoading
                      ? t("Loading…")
                      : templates.isError
                        ? t("Could not load templates")
                        : t("No matching templates")}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          <div className="flex justify-between border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
            <span>{t("{count} templates", { count: items.length })}</span>
            <span>{t("↑↓ Select · Enter / E Edit")}</span>
          </div>
        </div>
      </div>
      {exporting && <TemplateExportDialog template={exporting} onClose={() => setExporting(undefined)} />}
      {editing && (
        <JobConfigTemplateEditor
          editing={editing}
          accountVariableNames={Object.keys(accountVariables ?? {})}
          saving={createTemplate.isPending || updateTemplate.isPending}
          onOpenChange={(open) => !open && setEditing(undefined)}
          onSave={async (template) => {
            if (editing?.template?.scope === "shared" && template.scope === "private") {
              setConfirmUnshare(() => () => saveTemplate(template));
              return;
            }
            await saveTemplate(template);
          }}
        />
      )}
      <Dialog open={Boolean(confirmUnshare)} onOpenChange={(open) => !open && setConfirmUnshare(undefined)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Stop sharing?")}</DialogTitle>
            <DialogDescription>{t("This template will belong to the current account.")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">{t("Cancel")}</Button>
            </DialogClose>
            <Button
              onClick={() => {
                setConfirmUnshare(undefined);
                void confirmUnshare?.();
              }}
            >
              {t("Stop sharing")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function JobConfigTemplateEditor({
  editing,
  accountVariableNames,
  saving,
  onOpenChange,
  onSave
}: {
  editing: Editing;
  accountVariableNames: string[];
  saving: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (template: JobTemplateWrite) => Promise<void>;
}) {
  const t = useT();
  const resourceTemplates = useTemplates();
  const template = editing?.template;
  const now = new Date().toISOString();
  const catalog = useEksReleases();
  const latest = catalog.data?.[0];
  const [initial, setInitial] = useState(() => createEditorSnapshot(template ?? {
    payloadTemplate: defaultExamplePayload("Spark JAR", latest)
  }));
  const [incomplete,setIncomplete] = useState<Record<string,boolean>>({});
  const pending = Object.values(incomplete).some(Boolean);
  const markInvalid = (key:string,value:boolean)=>setIncomplete(state=>({...state,[key]:value}));
  const form = useRef<HTMLDivElement>(null);
  const variablePanel = useRef<HTMLDivElement>(null);
  const target = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const [search,setSearch]=useState("");
  const [formField,setFormField]=useState("");
  const [name, setName] = useState(initial.name);
  const [scope, setScope] = useState<NonNullable<JobConfigTemplate["scope"]>>(initial.scope ?? "private");
  const [description, setDescription] = useState(initial.description ?? "");
  const [payloadTemplate, setPayloadTemplate] = useState(initial.payloadTemplate);
  const [customVariables, setCustomVariables] = useState<TemplateVariableDefinition[]>(initial.customVariables);
  const [defaultResourceTemplateId, setDefaultResourceTemplateId] = useState(initial.defaultResourceTemplateId);
  const [variableEditorKey, setVariableEditorKey] = useState(0);
  const knownVariableNamesKey = [...customVariables.map((variable) => variable.name.trim()), ...accountVariableNames]
    .filter(Boolean)
    .join("\0");
  const knownVariables = useMemo(
    () => buildKnownTemplateVariables(knownVariableNamesKey ? knownVariableNamesKey.split("\0") : []),
    [knownVariableNamesKey]
  );

  const applyEditorSnapshot = (snapshot: TemplateEditorSnapshot) => {
    setName(snapshot.name);
    setScope(snapshot.scope ?? "private");
    setDescription(snapshot.description ?? "");
    setPayloadTemplate(snapshot.payloadTemplate);
    setCustomVariables(snapshot.customVariables);
    setDefaultResourceTemplateId(snapshot.defaultResourceTemplateId);
  };

  const editor = useRef<EditorView | null>(null);
  const [width, setWidth] = useState(320);
  const [showVariables, setShowVariables] = useState(true);
  const dirty = pending ||
    JSON.stringify(createEditorSnapshot({ name, description, scope, payloadTemplate, customVariables, defaultResourceTemplateId })) !==
      JSON.stringify(initial);
  useWorkspaceDraft(dirty);
  const referenced = useMemo(() => new Set(scanTemplateVariables(payloadTemplate).map((item) => item.name)), [payloadTemplate]);
  const unknown = [...referenced].filter((key) => !knownVariables.includes(key));
  const layout = { width, onResize: setWidth, expanded: showVariables, toggle: () => setShowVariables(value => !value) };
  const [view, setView] = useState("form");
  const preview = view === "preview";
  const previewScroll = useRef(0);
  const changeView = (value: string) => {
    if(pending && value!=="form")return;
    if (value === "preview") previewScroll.current = editor.current?.scrollDOM.scrollTop ?? 0;
    setView(value);
  };
  const [starter, setStarter] = useState<Starter>("Spark JAR");
  useEffect(()=>{
    if(template || !latest || payloadTemplate!==initial.payloadTemplate || pending)return;
    const next=setTemplateField(payloadTemplate,["releaseLabel"],latest);
    if(next===payloadTemplate)return;
    setInitial(state=>({...state,payloadTemplate:next}));
    setPayloadTemplate(next);
  },[latest,template,initial.payloadTemplate,payloadTemplate,pending]);
  const [help, setHelp] = useState(false);
  const [cursor, setCursor] = useState({ field: "", line: 1, column: 1 });
  const [testValues, setTestValues] = useState<TemplateResolveContext["customVariables"]>();
  const [clusterId, setClusterId] = useState<string>();
  const checks = useMemo(() => checkTemplate(payloadTemplate, customVariables, accountVariableNames),
    [payloadTemplate, customVariables, accountVariableNames, t]);
  const blocked = pending || checks.issues.some(issue => issue.severity === "error");
  const driver = useMemo(() => checks.format ? JSON.parse(payloadTemplate)?.jobDriver?.sparkSubmitJobDriver : undefined,
    [payloadTemplate, checks.format]);
  const canEditSpark = driver && typeof driver === "object" && !Array.isArray(driver) &&
    (driver.sparkSubmitParameters === undefined || typeof driver.sparkSubmitParameters === "string");
  const resources = resourceTemplates.data?.resourceTemplates ?? [];
  const recommendation = resources.find(item => item.id === defaultResourceTemplateId);
  const canApply = canEditSpark && !blocked;
  const applySpark = (change: Parameters<typeof sparkEdits>[1], defaults?: SparkDefaultsPatch) => {
    const changes = sparkEdits(payloadTemplate, change, defaults);
    if (!changes.length) return;
    if (view === "json" && editor.current) {
      editor.current.dispatch({ changes, userEvent: "input.complete" });
    } else {
      const state = EditorState.create({ doc: payloadTemplate });
      const updated=state.update({ changes }).state.doc.toString();
      if(defaults && Object.values(defaults).includes(null)){
        const overrides=JSON.parse(updated).configurationOverrides;
        if(overrides?.applicationConfiguration){
          overrides.applicationConfiguration=overrides.applicationConfiguration.filter((group: Record<string,unknown>)=>
            group.classification!=="spark-defaults" || !!group.configurations || Object.keys(group.properties??{}).length>0);
          setPayloadTemplate(updateOverrides(updated,overrides));
          return;
        }
      }
      setPayloadTemplate(updated);
    }
  };
  const chooseResource = (id: string) => {
    const resource = resources.find(item => item.id === id);
    if (resource && !canApply) return;
    if (resource) applySpark(resource.resources);
    setDefaultResourceTemplateId(resource?.id);
  };
  const draft: JobConfigTemplate = {
    scope, id: template?.id ?? "", name, description, payloadTemplate, customVariables, defaultResourceTemplateId,
    builtIn: template?.builtIn ?? false, createdAt: template?.createdAt ?? now, updatedAt: now
  };
  const { requestLeave, dialog: discardDialog } = useDiscardChanges();
  const cancel = () => requestLeave(dirty, () => onOpenChange(false));
  const save = () => {
    if (saving || blocked || !name.trim()) return;
    const args=driver?.entryPointArguments;
    const cleaned=Array.isArray(args) && args.some(arg=>typeof arg==="string" && !arg.trim())
      ? setTemplateField(payloadTemplate,["jobDriver","sparkSubmitJobDriver","entryPointArguments"],args.filter(arg=>typeof arg!=="string" || arg.trim()))
      : payloadTemplate;
    void onSave({ ...draft, payloadTemplate:cleaned, id: template?.id ?? crypto.randomUUID() });
  };
  const insert = (key: string) => {
    if(view==="form"){
      const input=target.current;
      const token="${"+key+"}";
      if(!input || !form.current?.contains(input) || input.closest("details:not([open])")){
        void navigator.clipboard.writeText(token).then(()=>toast.success(t("Copied"))).catch(()=>toast.error(t("Copy failed")));
        return;
      }
      input.focus();
      const start=input.selectionStart??input.value.length;
      const end=input.selectionEnd??start;
      input.setRangeText(token,start,end,"end");
      input.dispatchEvent(new Event("input",{bubbles:true}));
      return;
    }
    const cm = editor.current;
    if (!cm) return;
    cm.dispatch(cm.state.replaceSelection("${" + key + "}"), { scrollIntoView: true });
    cm.focus();
  };
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isImeComposing(event) ||
        document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]')) return;
      if (event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        if (!event.repeat) cancel();
        return;
      }
      if (event.key === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        // Form controls retain their normal tab order. The view tabs cycle when focused.
        if (pending || (event.target instanceof Element && event.target.closest("[data-template-form]"))) return;
        const views = blocked ? ["form", "json"] : ["form", "json", "preview"];
        const next = views[(views.indexOf(view) + (event.shiftKey ? -1 : 1) + views.length) % views.length];
        event.preventDefault();
        if (!event.repeat) {
          changeView(next);
          document.querySelector<HTMLButtonElement>('[data-template-view="' + next + '"]')?.focus();
        }
        return;
      }
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (!event.repeat) save();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });
  function locateIssue({ target }: TemplateIssue) {
    if (!target || !form.current) return false;
    const { field, key, index } = target;
    let control: HTMLElement | null | undefined;
    let expand: HTMLButtonElement | null = null;
    if (field === "variable" && index !== undefined) {
      const row = variablePanel.current?.querySelectorAll<HTMLElement>("[data-variable-row]")[index];
      if (!row) return false;
      setShowVariables(true);
      setHelp(false);
      if (row.hidden) setSearch("");
      expand = row.querySelector('[data-variable-toggle][aria-expanded="false"]');
      control = row.querySelector("[data-variable-name]");
    } else if (field === "entryPointArguments" && index !== undefined) {
      control = form.current.querySelectorAll<HTMLElement>('input[data-emr-field="entryPointArguments"]')[index]
        ?? form.current.querySelector('textarea[data-emr-field="entryPointArguments"]');
    } else if (field === "mainClass") {
      control = form.current.querySelector("[data-emr-main-class]");
    } else if (field === "sparkSubmitParameters" || field === "spark-defaults") {
      const group = form.current.querySelector<HTMLElement>(`[data-spark-group="${field}"]`);
      if (!group) return false;
      expand = group.querySelector('h3 button[aria-expanded="false"]');
      const row = Array.from(group.querySelectorAll<HTMLElement>("[data-spark-key]"))
        .filter(item => item.dataset.sparkKey === key).at(-1);
      control = row?.querySelector("input") ?? group.querySelector("textarea") ?? group.querySelector("input, button");
    } else {
      control = Array.from(form.current.querySelectorAll<HTMLElement>("[data-emr-field]"))
        .find(item => item.dataset.emrField === field);
    }
    if (!control) return false;
    for (let parent = control.parentElement; parent; parent = parent.parentElement) {
      if (parent instanceof HTMLDetailsElement) parent.open = true;
    }
    expand?.click();
    // Allow collapsed groups and the variable sidebar to render before moving focus.
    requestAnimationFrame(() => {
      if (!control.isConnected || control.closest("[hidden]")) return;
      control.focus({ preventScroll: true });
      control.scrollIntoView?.({ block: "nearest" });
      if (document.activeElement === control) {
        control.dataset.issueFocus = "";
        control.addEventListener("blur", () => { delete control.dataset.issueFocus; }, { once: true });
      }
      if (field === "entryPointArguments" && index !== undefined && control instanceof HTMLTextAreaElement) {
        const lines = control.value.split("\n");
        const start = lines.slice(0, index).reduce((sum, line) => sum + line.length + 1, 0);
        control.setSelectionRange(start, start + (lines[index]?.length ?? 0));
      }
      if (key && control instanceof HTMLTextAreaElement) {
        const start = control.value.lastIndexOf(key);
        if (start >= 0) control.setSelectionRange(start, start + key.length);
      }
    });
    return true;
  }
  const referenceGroups = [
    { title: t("Account Variables"), names: accountVariableNames },
    { title: t("Built-in variables"), names: BUILTIN_TEMPLATE_VARIABLES }
  ];
  const title = template ? t("Edit application config template") : t("Create application config template");
  return (
    <section
      data-template-editor
      aria-label={title}
      className="relative flex min-h-0 flex-1 flex-col gap-3 [&_[data-issue-focus]]:ring-2 [&_[data-issue-focus]]:ring-ring [&_input.h-10]:h-[34px] [&_button.h-10]:h-[34px] [&_label]:text-table"
    >
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" onClick={cancel}>
          <ArrowLeft className="size-4" />
          {t("Templates")}
        </Button>
        <span className="text-muted-foreground">/</span>
        <h1 className="truncate text-sm font-semibold">{name || title}</h1>
        {dirty && <span className="shrink-0 text-xs text-muted-foreground">· {t("Unsaved")}</span>}
        <kbd className="ml-auto rounded border bg-muted px-1.5 py-0.5 text-xs text-muted-foreground" title={t("Switch template view")}>Tab</kbd>
        <Tabs value={view} onValueChange={changeView}>
          <TabsList className="h-9">
            <TabsTrigger className="h-7 text-table" value="form" data-template-view="form">{t("Visual editor")}</TabsTrigger>
            <TabsTrigger className="h-7 text-table" value="json" disabled={pending} data-template-view="json">{t("Template JSON")}</TabsTrigger>
            <TabsTrigger className="h-7 text-table" value="preview" data-template-view="preview" disabled={blocked}>{t("Rendered preview")}</TabsTrigger>
          </TabsList>
        </Tabs>
        <Button variant="outline" size="sm" onClick={cancel} aria-keyshortcuts="Escape" title="Esc">
          {t("Cancel")}
        </Button>
        <Button size="sm" disabled={saving || blocked || !name.trim()} title={formatModShortcut("S")} onClick={save}>
          {t("Save")}
        </Button>
      </div>
      <div className="grid grid-cols-[minmax(0,1.1fr)_minmax(0,1.4fr)_minmax(0,1fr)_auto] [&_button[role=combobox]>span]:truncate items-end gap-4 rounded-xl border bg-card p-4">
        <Field label={t("Name")}>
          <Input required aria-label={t("Name")} placeholder={t("Template name")} value={name} onChange={(event) => setName(event.target.value)} {...TEMPLATE_EDITOR_TEXT_INPUT_PROPS} />
        </Field>
        <Field label={t("Description")}>
          <Input value={description} onChange={(event) => setDescription(event.target.value)} {...TEMPLATE_EDITOR_TEXT_INPUT_PROPS} />
        </Field>
        <Field label={t("Recommended Resource Template")}>
          <div className="flex items-center gap-1">
            <Select value={defaultResourceTemplateId || "__none__"} onValueChange={chooseResource}>
              <SelectTrigger className="min-w-0 flex-1" aria-label={t("Recommended Resource Template")}>
                <SelectValue placeholder={t("Optional recommended resource")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">{t("No recommendation · keep JSON")}</SelectItem>
                {resources.map(item => <SelectItem key={item.id} value={item.id} disabled={!canApply}>
                  {item.name}
                </SelectItem>)}
              </SelectContent>
            </Select>
            <Button variant="ghost" size="icon" className="size-8 shrink-0" disabled={!canApply || !recommendation}
              aria-label={t("Reapply resources to JSON")} title={t("Reapply resources to JSON")}
              onClick={() => recommendation && chooseResource(recommendation.id)}>
              <RotateCcw className="size-3.5" />
            </Button>
          </div>
        </Field>
        {!template?.builtIn ? (
          <div className="pb-1" title={t("All local accounts can use and edit a shared template.")}>
            <div className="flex items-center gap-2">
              <Switch
                id="job-template-shared"
                checked={scope === "shared"}
                onCheckedChange={(checked) => setScope(checked ? "shared" : "private")}
              />
              <Label htmlFor="job-template-shared">{t("Share with all accounts")}</Label>
            </div>
            <span className="sr-only">{t("All local accounts can use and edit a shared template.")}</span>
          </div>
        ) : null}
      </div>
      {preview && <TemplatePreview initialScroll={previewScroll.current} layout={layout} template={draft} values={testValues} onChange={setTestValues} clusterId={clusterId} selectCluster={setClusterId} />}
      <TemplateWorkspace layout={layout} hidden={preview}
        toolbar={view==="form" ? <>
          <Label className="mr-auto">{t("EMR on EKS job configuration")}</Label>
          <span className="text-xs text-muted-foreground">{t("Shift + + adds a row · F2 edits a choice")}</span>
        </> : <>

            {template ? <Label>{t("Payload JSON")}</Label> : (
              <Select value={starter} onValueChange={(kind: Starter) => {
                if (payloadTemplate !== defaultExamplePayload(starter,latest) && !window.confirm(t("Replace the current JSON with this starter?"))) return;
                setStarter(kind);
                const base = defaultExamplePayload(kind,latest);
                if (recommendation && kind !== "Blank JSON") {
                  const state = EditorState.create({ doc: base });
                  setPayloadTemplate(state.update({ changes: sparkEdits(base, recommendation.resources) }).state.doc.toString());
                } else {
                  setPayloadTemplate(base);
                  if (kind === "Blank JSON") setDefaultResourceTemplateId(undefined);
                }
              }}>
                <SelectTrigger className="h-8 w-fit gap-2 text-table" aria-label={t("Starter")}><SelectValue /></SelectTrigger>
                <SelectContent>{starters.map(kind => <SelectItem key={kind} value={kind}>{t(kind)}</SelectItem>)}</SelectContent>
              </Select>
            )}
            <div className="ml-auto flex shrink-0 items-center gap-1 [&_button:not([role=checkbox])]:h-8 [&_button:not([role=checkbox])]:px-2 [&_button]:text-table [&_svg]:size-3.5">
              <Button
                aria-label={t("Format JSON")} title={t("Format JSON")}
                size="sm"
                variant="ghost"
                disabled={!checks.format}
                onClick={() => setPayloadTemplate(JSON.stringify(JSON.parse(payloadTemplate), null, 2))}
              >
                <Braces />
                <span className="hidden @[540px]:inline">{t("Format JSON")}</span>
              </Button>
              <Button
                aria-label={t("Reset")} title={t("Reset")}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  const confirmed = window.confirm(
                    t("Reset will overwrite all current settings with the initial template state. Continue?")
                  );
                  if (!confirmed) return;
                  applyEditorSnapshot(initial);
                  setStarter("Spark JAR");
                  setTestValues(undefined);
                  setClusterId(undefined);
                  setVariableEditorKey((key) => key + 1);
                }}
              >
                <RotateCcw data-icon="inline-start" />
                <span className="hidden @[540px]:inline">{t("Reset")}</span>
              </Button>
            </div>
        </>}
        footer={pending ? <div className="border-t px-3 py-2 text-xs text-destructive">{t("Complete or remove unfinished parameters before switching views or saving.")}</div> :
          <TemplateDiagnostics visual={view==="form"} onLocate={locateIssue} onOpenJson={()=>changeView("json")} issues={checks.issues} editor={editor} line={cursor.line} column={cursor.column} />}
        side={<>
          <Tabs value={help ? "help" : "variables"} onValueChange={value => setHelp(value === "help")}>
            <TabsList className="h-9 w-full">
              <TabsTrigger value="variables" className="h-7 flex-1 text-table">{t("Variables")}</TabsTrigger>
              <TabsTrigger value="help" className="h-7 flex-1 text-table">{t("Field help")}</TabsTrigger>
            </TabsList>
          </Tabs>
          {help && <FieldHelp field={view==="form" ? formField : cursor.field} />}
          <div ref={variablePanel} hidden={help} className="space-y-3">
            <Input type="search" aria-label={t("Search variables")} placeholder={t("Search variables")} className="h-8" value={search} onChange={event=>setSearch(event.target.value)}/>
            <VariableEditor
              search={search}
              key={variableEditorKey}
              variables={customVariables}
              onChange={next => { setCustomVariables(next); setTestValues(undefined); }}
              unknown={unknown}
              referenced={referenced}
              onInsert={insert}
            />
            {referenceGroups.map(
              ({ title: label, names }) =>
                names.length > 0 && (
                  <details open={view==="form" || !!search} key={label} className="border-t pt-2 text-table">
                    <summary className="cursor-pointer py-1 font-medium">
                      {label} · {names.length}
                    </summary>
                    {names.filter(key=>key.toLowerCase().includes(search.toLowerCase())).map((key) => (
                      <Button
                        key={key}
                        variant="ghost"
                        size="sm"
                        className="h-8 w-full justify-between font-mono text-xs"
                        onClick={() => insert(key)}
                      >
                        {key}
                        <CornerDownLeft className="size-3.5" />
                      </Button>
                    ))}
                  </details>
                )
            )}
          </div>
        </>}
      >
        <div data-template-form ref={form} hidden={view!=="form"} className="workspace-scroll h-full overflow-auto" onFocusCapture={event=>{
          const field=event.target;
          if((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && !field.readOnly)target.current=field;
          const key=field.closest<HTMLElement>("[data-emr-field]")?.dataset.emrField;
          if(key)setFormField(key);
        }}>
          <TemplateVisualForm key={variableEditorKey} template={draft} values={testValues} clusterId={clusterId}
            catalog={catalog} invalid={markInvalid}
            update={(path,value)=>setPayloadTemplate(current=>setTemplateField(current,path,value))}
            changeOverrides={next=>setPayloadTemplate(current=>updateOverrides(current,next))}
            applySpark={applySpark} openJson={()=>changeView("json")}/>
        </div>
        <div hidden={view!=="json"} className="h-full">
            <JsonTemplateEditor
              editorRef={editor}
              value={payloadTemplate}
              onChange={setPayloadTemplate}
              knownVariables={knownVariables}
              issues={checks.issues}
              variableDetail={key => {
                if (accountVariableNames.includes(key)) return t("Account Variables") + " · string";
                const variable = customVariables.find(item => item.name === key);
                return variable ? t("Custom Variables") + " · " + variable.type : t("Built-in variables") + " · string";
              }}
              onCursor={(field, line, column) => setCursor({ field, line, column })}
              fillHeight
              className="rounded-none border-0"
            />
        </div>
      </TemplateWorkspace>
      {discardDialog}
    </section>
  );
}

function VariableEditor({
  search,
  onInsert,
  referenced,
  unknown,
  variables,
  onChange
}: {
  search:string;
  onInsert: (key: string) => void;
  referenced: Set<string>;
  unknown: string[];
  variables: TemplateVariableDefinition[];
  onChange: (variables: TemplateVariableDefinition[]) => void;
}) {
  const t = useT();
  const [rows, setRows] = useState<EditableVariable[]>(() => toEditableRows(variables));

  const commitRows = (nextRows: EditableVariable[]) => {
    setRows(nextRows);
    onChange(nextRows.map(stripEditorId));
  };

  const [expanded, setExpanded] = useState<string | undefined>(rows[0]?.editorId);
  const added = useRef<HTMLDivElement>(null);
  const dragging = useRef<string | null>(null);
  const add = (name: string) => {
    const editorId = crypto.randomUUID();
    commitRows([...rows, { editorId, name, type: "text", required: true }]);
    setExpanded(editorId);
    requestAnimationFrame(() => added.current?.querySelector("input")?.focus());
  };
  return (
    <div className="min-w-0 max-w-full space-y-2">
      <div className="flex items-center justify-between">
        <Label>
          {t("Custom Variables")} · {rows.length}
        </Label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 text-table"
          onClick={() => {
            let n = rows.length + 1;
            while (rows.some((row) => row.name === "VAR_" + n)) n++;
            add("VAR_" + n);
          }}
        >
          <Plus className="size-4" />
          {t("Add Variable")}
        </Button>
      </div>
      {unknown.length > 0 && (
        <div className="rounded-lg bg-muted p-2 text-xs text-muted-foreground">
          {t("Undefined variables")}
          {unknown.map((name) => (
            <Button
              key={name}
              variant="ghost"
              className="h-7 max-w-full px-1 font-mono text-xs text-primary"
              onClick={() => add(name)}
            >
              <Plus className="size-3" />
              <span className="truncate">{name}</span>
            </Button>
          ))}
        </div>
      )}
      {rows.map((variable, index) => (
        <div
          data-variable-row
          hidden={!variable.name.toLowerCase().includes(search.toLowerCase())}
          ref={expanded === variable.editorId ? added : null}
          key={variable.editorId}
          className="rounded-lg border"
          onDragOver={(event) => {
            if (dragging.current) event.preventDefault();
          }}
          onDrop={(event) => {
            const from = rows.findIndex((row) => row.editorId === dragging.current);
            if (from < 0) return;
            event.preventDefault();
            const next = [...rows];
            next.splice(index, 0, ...next.splice(from, 1));
            commitRows(next);
            dragging.current = null;
          }}
        >
          <div className="flex items-center gap-1 px-2 py-1 text-table">
            <span
              draggable
              className="cursor-grab text-xs text-muted-foreground"
              onDragStart={(event) => {
                dragging.current = variable.editorId;
                event.dataTransfer.setData("text/plain", variable.name);
              }}
              onDragEnd={() => {
                dragging.current = null;
              }}
            >
              #{index + 1}
            </span>
            <button
              className="flex min-w-0 flex-1 items-center gap-1 py-1.5"
              data-variable-toggle
              aria-expanded={expanded === variable.editorId}
              onClick={() => setExpanded(expanded === variable.editorId ? undefined : variable.editorId)}
            >
              <ChevronRight className={cn("size-3.5 shrink-0 transition-transform", expanded === variable.editorId && "rotate-90")} />
              <span className="truncate font-mono" title={variable.name}>
                {variable.name || "—"}
              </span>
              <span className="ml-auto text-xs text-muted-foreground">
                {referenced.has(variable.name) ? variable.type : t("Unused")}
              </span>
            </button>
            <Button
              size="icon"
              variant="ghost"
              className="size-7 text-muted-foreground"
              aria-label={t("Insert {name}", { name: variable.name })}
              title={t("Insert {name}", { name: variable.name })}
              onClick={() => onInsert(variable.name)}
            >
              <CornerDownLeft className="size-3.5" />
            </Button>
          </div>
          <div hidden={expanded !== variable.editorId}>
            <VariableRow
              key={variable.editorId}
              index={index}
              total={rows.length}
              variable={variable}
              onChange={(patch) => commitRows(rows.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)))}
              onMoveUp={() => {
                if (index === 0) return;
                const nextRows = [...rows];
                [nextRows[index - 1], nextRows[index]] = [nextRows[index], nextRows[index - 1]];
                commitRows(nextRows);
              }}
              onMoveDown={() => {
                if (index === rows.length - 1) return;
                const nextRows = [...rows];
                [nextRows[index], nextRows[index + 1]] = [nextRows[index + 1], nextRows[index]];
                commitRows(nextRows);
              }}
              onRemove={() => commitRows(rows.filter((_, rowIndex) => rowIndex !== index))}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function VariableRow({
  index,
  total,
  variable,
  onChange,
  onMoveUp,
  onMoveDown,
  onRemove
}: {
  index: number;
  total: number;
  variable: EditableVariable;
  onChange: (patch: Partial<EditableVariable>) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  const [optionsDraft, setOptionsDraft] = useState((variable.options ?? []).join(", "));

  useEffect(() => {
    setOptionsDraft((variable.options ?? []).join(", "));
  }, [variable.editorId, variable.options]);

  return (
    <div className="min-w-0 space-y-2 border-t p-2">
      <div className="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-2">
        <Input
          className="min-w-0"
          data-variable-name
          placeholder={t("Variable name")}
          value={variable.name}
          onChange={(event) => onChange({ name: event.target.value })}
          {...TEMPLATE_EDITOR_TEXT_INPUT_PROPS}
        />
        <Select
          value={variable.type}
          onValueChange={(value: TemplateVariableType) => {
            const format =
              value === "date" || value === "dateTime"
                ? defaultFormatForVariableType(value)
                : value === "boolean"
                  ? defaultBooleanOutputStyle()
                  : value === "enum"
                    ? inferEnumDisplayFormat(variable.options?.length ?? 0)
                    : undefined;
            const defaultValue = value === "boolean" ? false : undefined;

            onChange({
              type: value,
              defaultValue,
              options: undefined,
              format,
              description: value === "boolean" ? describeBooleanVariable(format, defaultValue) : undefined
            });
          }}
        >
          <SelectTrigger className="min-w-0 [&>span]:truncate">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(["text", "number", "boolean", "enum", "multiEnum", "date", "dateTime"] as const).map((type) => (
              <SelectItem key={type} value={type}>
                {type}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="col-span-2 min-w-0">
          <DefaultValueField variable={variable} onChange={onChange} />
        </div>
        <div className="col-span-2 flex shrink-0 flex-wrap items-center gap-1">
          <div className="flex items-center gap-1.5 whitespace-nowrap text-sm">
            <Checkbox aria-label={t("Required")} checked={Boolean(variable.required)} onCheckedChange={(checked) => onChange({ required: Boolean(checked) })} />
            {t("Required")}
          </div>
          <VariableDescriptionControl
            variableName={variable.name}
            description={variable.description}
            onChange={(description) => onChange({ description })}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={t("Move {name} up", { name: variable.name })}
            disabled={index === 0}
            onClick={onMoveUp}
          >
            <ArrowUp className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={t("Move {name} down", { name: variable.name })}
            disabled={index === total - 1}
            onClick={onMoveDown}
          >
            <ArrowDown className="size-4" />
          </Button>
          <DeleteVariableButton
            name={variable.name}
            className="size-8"
            label={t("Remove {name}", { name: variable.name })}
            onDelete={onRemove}
          />
        </div>
      </div>

      {variable.type === "enum" && (
        <div className="flex min-w-0 items-center gap-2">
          <Select
            value={variable.format ?? inferEnumDisplayFormat(variable.options?.length ?? 0)}
            onValueChange={(value) => onChange({ format: value })}
          >
            <SelectTrigger className="w-[8.5rem] shrink-0">
              <SelectValue placeholder={t("Format")} />
            </SelectTrigger>
            <SelectContent>
              {ENUM_DISPLAY_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            className="min-w-0 flex-1"
            placeholder={t("Options, comma-separated")}
            value={optionsDraft}
            onChange={(event) => setOptionsDraft(event.target.value)}
            {...TEMPLATE_EDITOR_TEXT_INPUT_PROPS}
            onBlur={() =>
              onChange({
                options: optionsDraft
                  .split(",")
                  .map((item) => item.trim())
                  .filter(Boolean)
              })
            }
          />
        </div>
      )}

      {variable.type === "multiEnum" && (
        <Input
          className="min-w-0"
          placeholder={t("Options, comma-separated")}
          value={optionsDraft}
          onChange={(event) => setOptionsDraft(event.target.value)}
          {...TEMPLATE_EDITOR_TEXT_INPUT_PROPS}
          onBlur={() =>
            onChange({
              options: optionsDraft
                .split(",")
                .map((item) => item.trim())
                .filter(Boolean)
            })
          }
        />
      )}

      {(variable.type === "date" || variable.type === "dateTime") && (
        <Input
          className="min-w-0 max-w-sm"
          placeholder={t("Format, e.g. YYYY-MM-DD")}
          value={variable.format ?? defaultFormatForVariableType(variable.type)}
          onChange={(event) => onChange({ format: event.target.value })}
          {...TEMPLATE_EDITOR_TEXT_INPUT_PROPS}
        />
      )}

      {variable.type === "boolean" && (
        <div className="flex min-w-0 flex-col gap-2">
          <Select
            value={variable.format ?? defaultBooleanOutputStyle()}
            onValueChange={(value) =>
              onChange({
                format: value,
                description: describeBooleanVariable(value, variable.defaultValue as boolean | undefined)
              })
            }
          >
            <SelectTrigger className="w-[11rem] shrink-0">
              <SelectValue placeholder={t("Output format")} />
            </SelectTrigger>
            <SelectContent className="w-[var(--radix-select-trigger-width)]">
              {BOOLEAN_OUTPUT_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="min-w-0 max-w-md text-xs leading-relaxed text-muted-foreground sm:pt-2">{variable.description}</p>
        </div>
      )}
    </div>
  );
}

function VariableDescriptionControl({
  variableName,
  description,
  onChange
}: {
  variableName: string;
  description?: string;
  onChange: (description: string | undefined) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(description ?? "");
  const tooltip = description?.trim() || t("Add variable description");

  const updateOpen = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) {
      setDraft(description ?? "");
    }
  };

  return (
    <Tooltip>
      <Popover open={open} onOpenChange={updateOpen}>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("Edit {name} description", { name: variableName })}
              className={cn("size-8", description ? "text-primary" : undefined)}
            >
              <CircleHelp className="size-4" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <PopoverContent align="end" className="w-80 space-y-3">
          <div className="space-y-1">
            <Label>{t("Description for {name}", { name: variableName })}</Label>
            <Textarea
              className="min-h-24"
              placeholder={t("Optional description shown on hover in Submit Job.")}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              {...TEMPLATE_EDITOR_TEXT_INPUT_PROPS}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => updateOpen(false)}>
              {t("Cancel")}
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                onChange(draft.trim() || undefined);
                setOpen(false);
              }}
            >
              {t("Confirm")}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}

function DefaultValueField({
  variable,
  onChange
}: {
  variable: EditableVariable;
  onChange: (patch: Partial<EditableVariable>) => void;
}) {
  const t = useT();

  if (variable.type === "boolean") {
    const format = parseBooleanOutputStyle(variable.format);
    const defaultValue = resolveBooleanDefaultValue(variable.defaultValue as boolean | undefined);
    const defaultOutput = formatBooleanValue(defaultValue, format);

    return (
      <div className="flex h-10 min-w-0 max-w-full items-center gap-2 overflow-hidden rounded-md border px-3 text-sm">
        <Checkbox aria-label={t("Default")}
          checked={defaultValue}
          onCheckedChange={(checked) =>
            onChange({
              defaultValue: Boolean(checked),
              description: describeBooleanVariable(variable.format, Boolean(checked))
            })
          }
        />
        <span className="shrink-0 text-muted-foreground">{t("Default")}</span>
        <span className="min-w-0 truncate font-mono text-foreground">{defaultOutput}</span>
      </div>
    );
  }

  if (variable.type === "number") {
    return (
      <Input
        className="min-w-0"
        type="number"
        placeholder={t("Default")}
        value={variable.defaultValue === undefined ? "" : String(variable.defaultValue)}
        onChange={(event) => onChange({ defaultValue: event.target.value === "" ? undefined : Number(event.target.value) })}
      />
    );
  }

  if (variable.type === "enum") {
    const options = variable.options ?? [];
    return (
      <Select
        value={variable.defaultValue === undefined ? "" : String(variable.defaultValue)}
        onValueChange={(value) => onChange({ defaultValue: value })}
      >
        <SelectTrigger className="min-w-0 [&>span]:truncate">
          <SelectValue placeholder={t("Default")} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option} value={option}>
              {option}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  if (variable.type === "multiEnum") {
    return (
      <Input
        className="min-w-0"
        placeholder={t("Default values")}
        value={Array.isArray(variable.defaultValue) ? variable.defaultValue.join(", ") : ""}
        {...TEMPLATE_EDITOR_TEXT_INPUT_PROPS}
        onChange={(event) =>
          onChange({
            defaultValue: event.target.value
              .split(",")
              .map((item) => item.trim())
              .filter(Boolean)
          })
        }
      />
    );
  }

  return (
    <Input
      className="min-w-0"
      placeholder={t("Default")}
      value={variable.defaultValue === undefined ? "" : String(variable.defaultValue)}
      onChange={(event) => onChange({ defaultValue: event.target.value || undefined })}
      {...TEMPLATE_EDITOR_TEXT_INPUT_PROPS}
    />
  );
}

function toEditableRows(variables: TemplateVariableDefinition[]): EditableVariable[] {
  return variables.map((variable) => {
    const format =
      variable.format ??
      (variable.type === "date" || variable.type === "dateTime"
        ? defaultFormatForVariableType(variable.type)
        : variable.type === "boolean"
          ? defaultBooleanOutputStyle()
          : variable.type === "enum"
            ? parseEnumDisplayFormat(undefined, variable.options ?? [])
            : undefined);

    return {
      ...variable,
      required: variable.required ?? true,
      format,
      description:
        variable.type === "boolean" && !variable.description?.trim()
          ? describeBooleanVariable(format, variable.defaultValue as boolean | undefined)
          : variable.description,
      editorId: crypto.randomUUID()
    };
  });
}

function stripEditorId(variable: EditableVariable): TemplateVariableDefinition {
  const { editorId: _editorId, ...definition } = variable;
  if (definition.type === "boolean") {
    const format = definition.format ?? defaultBooleanOutputStyle();
    return {
      ...definition,
      format,
      description: definition.description?.trim() || describeBooleanVariable(format, definition.defaultValue as boolean | undefined)
    };
  }
  if (definition.type === "enum") {
    return {
      ...definition,
      format: parseEnumDisplayFormat(definition.format, definition.options ?? [])
    };
  }
  return definition;
}

function createEditorSnapshot(template?: Partial<TemplateEditorSnapshot>): TemplateEditorSnapshot {
  return {
    name: template?.name ?? "",
    scope: template?.scope ?? "private",
    description: template?.description ?? "",
    payloadTemplate: template?.payloadTemplate ?? defaultExamplePayload("Spark JAR"),
    customVariables: template?.customVariables ?? [],
    defaultResourceTemplateId: template?.defaultResourceTemplateId
  };
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label>{label}</Label>
      {children}
    </div>
  );
}
