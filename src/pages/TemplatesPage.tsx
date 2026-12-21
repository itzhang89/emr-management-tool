import { Copy, Edit2, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { PersistMount } from "@/components/layout/PersistMount";
import { AccountTemplateVariablesEditor } from "@/components/templates/AccountTemplateVariablesEditor";
import { BuiltinTemplateVariables } from "@/components/templates/BuiltinTemplateVariables";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TemplateActions, TemplateSearch } from "@/components/templates/WorkspaceControls";
import type { TemplateDestination } from "@/components/templates/JobTemplatePicker";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useActiveAwsAccount } from "@/hooks/useAwsSettings";
import { isImeComposing } from "@/lib/keyboardShortcut";
import { useT } from "@/i18n";
import { useCreateTemplate, useDeleteTemplate, useDuplicateTemplate, useTemplates, useUpdateTemplate } from "@/hooks/useTemplates";
import { ApplicationConfigTemplatesPage } from "@/pages/ApplicationConfigTemplatesPage";
import type { ResourceTemplate, SparkResourceConfig } from "@/types/domain";

type Editing = { template?: ResourceTemplate } | undefined;

export function TemplatesPage({ initial = "appConfig", onUse }: { initial?: TemplateDestination; onUse?: (id: string) => void }) {
  const accountId = useActiveAwsAccount().data?.id;
  return <TemplateTabs key={accountId} initial={initial} onUse={onUse} />;
}

function TemplateTabs({ initial, onUse }: { initial: TemplateDestination; onUse?: (id: string) => void }) {
  const t = useT();
  const [tab, setTab] = useState(initial === "resources" ? "resources" : "appConfig");
  const [variablesDirty, setVariablesDirty] = useState(false);
  const [editing, setEditing] = useState(initial === "create");
  const tabList = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (editing) return;
    const cycle = (event: KeyboardEvent) => {
      if (
        event.key !== "Tab" || event.defaultPrevented || isImeComposing(event) ||
        event.metaKey || event.ctrlKey || event.altKey ||
        document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]')
      ) return;
      const tabs = Array.from(tabList.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? []);
      const index = tabs.findIndex(button => button.dataset.state === "active");
      if (index < 0) return;
      event.preventDefault();
      // Radix activates the focused trigger and keeps focus out of hidden panels.
      if (!event.repeat) tabs[(index + (event.shiftKey ? -1 : 1) + tabs.length) % tabs.length].focus();
    };
    document.addEventListener("keydown", cycle);
    return () => document.removeEventListener("keydown", cycle);
  }, [editing]);

  return (
    <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden">
      {!editing && (
        <TabsList
          ref={tabList}
          aria-label={t("Templates")}
          className="h-10 w-full shrink-0 justify-start gap-6 rounded-none border-b bg-transparent p-0"
        >
          {[
            ["appConfig", t("Application Config")],
            ["resources", t("Resource Templates")],
            ["accountVariables", t("Account Variables")]
          ].map(([value, label]) => (
            <TabsTrigger
              key={value}
              value={value}
              className="h-full rounded-none border-b-2 border-b-transparent! px-0 data-[state=active]:border-b-primary! data-[state=active]:bg-transparent data-[state=active]:text-primary data-[state=active]:shadow-none"
            >
              {label}
            </TabsTrigger>
          ))}
          <span className="ml-auto text-xs font-normal text-muted-foreground">{t("Tab / Shift+Tab · Switch tabs")}</span>
        </TabsList>
      )}
      <TabsContent value="appConfig" forceMount hidden={tab !== "appConfig"} className="mt-0 min-h-0 flex-1">
        <PersistMount visible={tab === "appConfig"} className="h-full">
          <ApplicationConfigTemplatesPage
            variablesDirty={variablesDirty}
            embedded
            onUse={onUse}
            createInitially={initial === "create"}
            onEditing={setEditing}
          />
        </PersistMount>
      </TabsContent>
      <TabsContent value="resources" forceMount hidden={tab !== "resources"} className="mt-0 min-h-0 flex-1">
        <PersistMount visible={tab === "resources"} className="h-full">
          <ResourceTemplatesPanel />
        </PersistMount>
      </TabsContent>
      <TabsContent
        value="accountVariables"
        forceMount
        hidden={tab !== "accountVariables"}
        className="mt-0 min-h-0 flex-1 overflow-auto"
      >
        <PersistMount visible={tab === "accountVariables"}>
          <AccountVariablesPanel onDirty={setVariablesDirty} />
        </PersistMount>
      </TabsContent>
    </Tabs>
  );
}

function AccountVariablesPanel({ onDirty }: { onDirty: (dirty: boolean) => void }) {
  const t = useT();
  const activeAccount = useActiveAwsAccount();
  const [expanded, setExpanded] = useState(false);
  const account = activeAccount.data;

  if (activeAccount.isLoading) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t("Loading…")}
      </p>
    );
  }
  if (activeAccount.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {t("Could not load AWS accounts.")}
      </p>
    );
  }
  if (!account) {
    return <p className="text-sm text-muted-foreground">{t("Activate an AWS account to manage its template variables.")}</p>;
  }
  return (
    <div key={account.id} className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {t("Current account: {name}", { name: account.name })} · {account.region}
      </p>
      <section className="rounded-xl border bg-card p-4">
        <AccountTemplateVariablesEditor accountId={account.id} onDirty={onDirty} />
      </section>
      <details onToggle={(event) => setExpanded(event.currentTarget.open)} className="rounded-xl border bg-card p-4">
        <summary className="cursor-pointer text-sm font-medium">{t("Built-in variables")}</summary>
        {expanded && (
          <div className="mt-3 [&_h2]:hidden">
            <BuiltinTemplateVariables account={account} />
          </div>
        )}
      </details>
    </div>
  );
}

function ResourceTemplatesPanel() {
  const t = useT();
  const templates = useTemplates();
  const createTemplate = useCreateTemplate();
  const updateTemplate = useUpdateTemplate();
  const deleteTemplate = useDeleteTemplate();
  const duplicate = useDuplicateTemplate();
  const [editing, setEditing] = useState<Editing>();
  const [query, setQuery] = useState("");
  const resources = (templates.data?.resourceTemplates ?? []).filter((item) =>
    item.name.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex justify-between gap-2">
        <TemplateSearch value={query} onChange={setQuery} />
        <Button size="sm" onClick={() => setEditing({})}>
          <Plus className="size-4" />
          {t("Resource Template")}
        </Button>
      </div>
      <Table
        containerClassName="min-h-0 rounded-xl border bg-card"
        className="table-fixed text-table tabular-nums [&_th]:h-9 [&_td]:px-4 [&_td]:py-1.5"
      >
        <TableHeader className="sticky top-0 bg-muted text-xs">
          <TableRow>
            <TableHead rowSpan={2} className="w-[27%]">
              {t("Name")}
            </TableHead>
            <TableHead colSpan={2} className="border-x text-center">
              Driver
            </TableHead>
            <TableHead colSpan={3} className="border-r text-center">
              Executor
            </TableHead>
            <TableHead rowSpan={2} className="w-28 text-right">
              {t("Actions")}
            </TableHead>
          </TableRow>
          <TableRow>
            <TableHead className="border-l">CPU</TableHead>
            <TableHead>{t("Memory")}</TableHead>
            <TableHead className="border-l">{t("Instances")}</TableHead>
            <TableHead>CPU</TableHead>
            <TableHead className="border-r">{t("Memory")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {resources.map((template) => {
            const r = template.resources;
            return (
              <TableRow key={template.id} className="hover:bg-primary/5">
                <TableCell>
                  <div className="flex items-center gap-2">
                    <button
                      className="truncate py-1 font-medium hover:text-primary"
                      title={template.name}
                      onClick={() => setEditing({ template })}
                    >
                      {template.name}
                    </button>
                    {template.builtIn && <Badge variant="secondary">{t("Built-in")}</Badge>}
                  </div>
                </TableCell>
                <TableCell className="border-l">{r.driverCores}</TableCell>
                <TableCell>{r.driverMemory}</TableCell>
                <TableCell className="border-l">{r.executorInstances}</TableCell>
                <TableCell>{r.executorCores}</TableCell>
                <TableCell className="border-r">{r.executorMemory}</TableCell>
                <TableCell>
                  <div className="flex justify-end text-muted-foreground">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      aria-label={t("Edit {name}", { name: template.name })}
                      onClick={() => setEditing({ template })}
                    >
                      <Edit2 className="size-4" />
                    </Button>
                    <TemplateActions name={template.name}>
                      <Button variant="ghost" onClick={() => duplicate.mutate({ id: template.id, type: "resource" })}>
                        <Copy />
                        {t("Duplicate")}
                      </Button>
                      {!template.builtIn && (
                        <Button
                          variant="ghost"
                          className="text-destructive"
                          onClick={async () => {
                            if (!window.confirm(t("Delete {name}?", { name: template.name }))) return;
                            try {
                              await deleteTemplate.mutateAsync({ id: template.id, type: "resource" });
                              toast.success(t("Resource template deleted."));
                            } catch (error) {
                              toast.error(error instanceof Error ? error.message : "Failed to delete resource template.");
                            }
                          }}
                        >
                          <Trash2 />
                          {t("Delete")}
                        </Button>
                      )}
                    </TemplateActions>
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
          {!resources.length && (
            <TableRow>
              <TableCell colSpan={7} className="h-28 text-center text-muted-foreground">
                {templates.isLoading
                  ? t("Loading…")
                  : templates.isError
                    ? t("Could not load templates")
                    : query
                      ? t("No matching templates")
                      : t("No resource templates")}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      <ResourceTemplateDialog
        editing={editing}
        onOpenChange={(open) => !open && setEditing(undefined)}
        onSave={async (template) => {
          try {
            if (editing?.template) {
              await updateTemplate.mutateAsync(template);
            } else {
              await createTemplate.mutateAsync(template);
            }
            toast.success(t("Resource template saved."));
            setEditing(undefined);
          } catch (error) {
            toast.error(error instanceof Error ? error.message : "Failed to save template.");
          }
        }}
      />
    </div>
  );
}

function ResourceTemplateDialog({
  editing,
  onOpenChange,
  onSave
}: {
  editing: Editing;
  onOpenChange: (open: boolean) => void;
  onSave: (template: ResourceTemplate) => Promise<void>;
}) {
  const t = useT();
  const [name, setName] = useState("");
  const [resources, setResources] = useState<SparkResourceConfig>(defaultResources());
  const template = editing?.template;
  const now = new Date().toISOString();

  useEffect(() => {
    setName(template?.name ?? "");
    setResources(template?.resources ?? defaultResources());
  }, [template]);

  if (!editing) return null;
  const totalCores = resources.driverCores + resources.executorInstances * resources.executorCores;
  const memory = (value: string) => {
    const match = /^(\d+(?:\.\d+)?)\s*([gm])b?$/i.exec(value.trim());
    return match ? Number(match[1]) / (match[2].toLowerCase() === "m" ? 1024 : 1) : NaN;
  };
  const totalMemory = memory(resources.driverMemory) + resources.executorInstances * memory(resources.executorMemory);

  return (
    <Dialog open={Boolean(editing)} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{template ? t("Edit resource template") : t("Create resource template")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <Field label={t("Name")}>
            <Input value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label={t("Driver Cores")}>
              <Input
                type="number"
                value={resources.driverCores}
                onChange={(event) => setResources((current) => ({ ...current, driverCores: Number(event.target.value) }))}
              />
            </Field>
            <Field label={t("Driver Memory")}>
              <Input
                value={resources.driverMemory}
                onChange={(event) => setResources((current) => ({ ...current, driverMemory: event.target.value }))}
              />
            </Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label={t("Executor Cores")}>
              <Input
                type="number"
                value={resources.executorCores}
                onChange={(event) => setResources((current) => ({ ...current, executorCores: Number(event.target.value) }))}
              />
            </Field>
            <Field label={t("Executor Memory")}>
              <Input
                value={resources.executorMemory}
                onChange={(event) => setResources((current) => ({ ...current, executorMemory: event.target.value }))}
              />
            </Field>
            <Field label={t("Executor Instances")}>
              <Input
                type="number"
                value={resources.executorInstances}
                onChange={(event) => setResources((current) => ({ ...current, executorInstances: Number(event.target.value) }))}
              />
            </Field>
          </div>
        </div>
        <div className="rounded-lg bg-muted px-3 py-2 text-table tabular-nums">
          {t("Configured total")} · {totalCores} CPU {Number.isFinite(totalMemory) && <>· {Number(totalMemory.toFixed(3))} GB</>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button
            onClick={() =>
              void onSave({
                id: template?.id ?? crypto.randomUUID(),
                name,
                resources,
                builtIn: template?.builtIn ?? false,
                createdAt: template?.createdAt ?? now,
                updatedAt: now
              })
            }
          >
            {t("Save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      {children}
    </div>
  );
}

function defaultResources(): SparkResourceConfig {
  return { driverCores: 1, driverMemory: "1G", executorCores: 1, executorMemory: "1G", executorInstances: 1 };
}
