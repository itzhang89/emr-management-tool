import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Cloud, Folder, Plus, Pencil, Trash2, ShieldCheck, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { S3PathPickerDialog } from "@/components/s3/S3PathPicker";
import { useActiveAwsAccount } from "@/hooks/useAwsSettings";
import { useWorkspaces, workspaceKey, type WorkspaceAccount } from "@/hooks/useWorkspaces";
import { useT } from "@/i18n";
import { tauriClient, type Workspace, type WorkspaceChange, type WorkspaceConfig } from "@/services/tauriClient";
import { Confirm } from "../Controls";

const defaults: WorkspaceConfig = {
  name: "",
  description: "",
  instructions: "",
  extensions: "py,scala,java,sql,hql,properties,conf,xml,yaml,yml,json,ini,toml,md,txt,sh",
  ignore: "target,build,node_modules,venv,dist,__pycache__",
  priority: 10,
  enabled: true,
  recursive: true,
  search: true,
  read: true
};
export function WorkspaceSettings() {
  const { data } = useActiveAwsAccount();
  const t = useT();
  if (!data) return <p className="p-4 text-sm text-muted-foreground">{t("Select an AWS account first.")}</p>;
  return <Directories key={JSON.stringify([data.id, data.region])} account={data} />;
}
function Directories({ account }: { account: WorkspaceAccount }) {
  const t = useT();
  const query = useWorkspaces(account);
  const cache = useQueryClient();
  const [editor, edit] = useState<Workspace | null>();
  const [deleting, remove] = useState<Workspace>();
  const change = useMutation({
    mutationFn: (input: WorkspaceChange) => tauriClient.changeWorkspace(account.id, account.region, input),
    onMutate: () => cache.cancelQueries({ queryKey: workspaceKey(account) }),
    onSuccess: (items, input) => {
      cache.setQueryData(workspaceKey(account), items);
      if (input.action !== "local" || items.length > (query.data?.length ?? 0)) edit(undefined);
    },
    onError: (e) => toast.error(t(e.message))
  });
  return (
    <div className="space-y-3 text-[13px]">
      <section className="rounded-xl border bg-card">
        <header className="flex items-center gap-3 border-b px-4 py-3">
          <h2 className="shrink-0 font-semibold text-sm">{t("Workspaces")}</h2>
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {account.name} · {account.region}
          </span>
          <Button size="sm" className="ml-auto" disabled={change.isPending || !query.data} onClick={() => edit(null)}>
            <Plus className="size-4" />
            {t("Add folder")}
          </Button>
        </header>
        {query.isLoading ? (
          <p className="p-4">{t("Loading…")}</p>
        ) : query.error ? (
          <p className="p-4 text-destructive">{t(query.error.message)}</p>
        ) : !query.data?.length ? (
          <div className="grid justify-items-center gap-2 px-6 py-10 text-center">
            <Folder className="size-6 text-muted-foreground" />
            <strong className="font-medium">{t("No folders authorized for this account and region.")}</strong>
            <p className="text-xs text-muted-foreground">
              {t("Add a local project or an S3 prefix to search during analysis.")}
            </p>
          </div>
        ) : (
          <div className="divide-y">
            {query.data.map((w) => {
              const c = w.config;
              const s3 = w.root.startsWith("s3://");
              const Icon = s3 ? Cloud : Folder;
              return (
                <div className="flex items-center gap-3 px-4 py-3 hover:bg-muted/40" key={w.id}>
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium" title={c.name}>
                        {c.name}
                      </span>
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[11px]">{s3 ? "S3" : t("Local")}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {t("Priority")} {c.priority}
                      </span>
                    </div>
                    <p className="truncate font-mono text-xs text-muted-foreground" title={w.root}>
                      {w.root}
                    </p>
                    {(c.description || c.instructions) && (
                      <p className="truncate text-xs text-muted-foreground" title={c.instructions}>
                        {c.description || c.instructions}
                      </p>
                    )}
                  </div>
                  <Switch
                    aria-label={t("Enable") + " · " + c.name}
                    checked={c.enabled}
                    disabled={change.isPending}
                    onCheckedChange={(enabled) =>
                      change.mutate({ action: "edit", id: w.id, config: { ...c, enabled } })
                    }
                  />
                  <div className="flex gap-0.5">
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-8"
                      aria-label={t("Edit") + " · " + c.name}
                      onClick={() => edit(w)}
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-8 hover:text-destructive"
                      aria-label={t("Remove") + " · " + c.name}
                      onClick={() => remove(w)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <footer className="flex items-start gap-2 border-t bg-muted/30 px-4 py-3 text-xs leading-5 text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" />
          {t(
            "Read only. Failure analysis uses enabled folders automatically. Other conversations require a selection. File excerpts go to the selected model. Keep secrets outside these folders."
          )}
        </footer>
      </section>
      <section className="rounded-xl border bg-card p-4 leading-5">
        <h3 className="mb-1 font-medium">{t("Search rules")}</h3>
        <p className="text-xs text-muted-foreground">
          {t(
            "Higher priorities appear first. Each folder has its own instructions, extensions and exclusions. File lists are cached for five minutes. Content searches check up to eight matching files and return up to 30 results."
          )}
        </p>
      </section>
      {editor !== undefined && (
        <FolderEditor
          current={editor}
          account={account}
          busy={change.isPending}
          save={change.mutate}
          close={() => edit(undefined)}
        />
      )}
      {deleting && (
        <Confirm
          title={t("Remove folder access?")}
          description={[account.name, deleting.config.name, deleting.root, t("Files will stay in place.")].join("\n")}
          action={t("Remove")}
          onClose={() => remove(undefined)}
          onConfirm={() => change.mutate({ id: deleting.id, action: "remove" })}
        />
      )}
    </div>
  );
}
function FolderEditor({
  current,
  account,
  busy,
  save,
  close
}: {
  current: Workspace | null;
  account: WorkspaceAccount;
  busy: boolean;
  save: (c: WorkspaceChange) => void;
  close: () => void;
}) {
  const t = useT();
  const [config, set] = useState(current?.config ?? defaults);
  const [s3, type] = useState(false);
  const [browse, setBrowse] = useState(false);
  const [uri, path] = useState("");
  const local = !current && !s3;
  const flags = {
    recursive: "Include subfolders",
    search: "Search file contents",
    read: "Read file excerpts",
    enabled: "Enable folder"
  };
  return (
    <Dialog open onOpenChange={(v) => !v && !busy && close()}>
      <DialogContent className="max-w-[540px] gap-3 text-[13px]">
        <DialogTitle>{t(current ? "Edit folder" : "Add folder")}</DialogTitle>
        <DialogDescription className="truncate">
          {account.name} · {account.region}
        </DialogDescription>
        <div className="workspace-scroll max-h-[60vh] overflow-y-auto space-y-3 p-1">
          {current ? (
            <code className="block break-all rounded-md bg-muted p-2 text-xs">{current.root}</code>
          ) : (
            <div className="flex rounded-lg bg-muted p-1">
              {[false, true].map((v) => (
                <Button
                  key={String(v)}
                  size="sm"
                  variant={v === s3 ? "outline" : "ghost"}
                  aria-pressed={v === s3}
                  className="flex-1"
                  onClick={() => type(v)}
                >
                  {t(v ? "S3 folder" : "Local folder")}
                </Button>
              ))}
            </div>
          )}
          {s3 && (
            <div className="flex items-center gap-2">
              <Input
                className="h-8 font-mono text-xs"
                aria-label={t("S3 folder")}
                placeholder="s3://bucket/prefix/"
                value={uri}
                onChange={(e) => path(e.target.value)}
              />
              <Button variant="outline" size="sm" onClick={() => setBrowse(true)}>
                {t("Browse")}
              </Button>
              {browse && (
                <S3PathPickerDialog
                  open
                  initialPath={uri}
                  onOpenChange={setBrowse}
                  onSelect={(value) => {
                    path(value);
                    setBrowse(false);
                  }}
                />
              )}
            </div>
          )}
          <label className="grid gap-1">
            {t("Name")}
            <Input
              autoFocus
              className="h-8"
              value={config.name}
              maxLength={64}
              placeholder={t("e.g. Production SQL")}
              onChange={(e) => set({ ...config, name: e.target.value })}
            />
          </label>
          <label className="grid gap-1">
            {t("Purpose")}
            <Input
              className="h-8"
              maxLength={300}
              value={config.description}
              onChange={(e) => set({ ...config, description: e.target.value })}
              placeholder={t("Describe when this folder should be used.")}
            />
          </label>
          <label className="grid gap-1">
            {t("Search instructions")}
            <Textarea
              className="min-h-16 text-[13px]"
              maxLength={800}
              value={config.instructions}
              onChange={(e) => set({ ...config, instructions: e.target.value })}
              placeholder={t("Look for SQL under resources/sql and match by job name.")}
            />
          </label>
          <details className="group rounded-lg border">
            <summary className="flex cursor-pointer items-center gap-1 px-3 py-2 font-medium">
              {t("Advanced settings")}
              <ChevronDown className="ml-auto size-4 group-open:rotate-180" />
            </summary>
            <div className="grid gap-2 border-t p-3">
              {(["extensions", "ignore", "priority"] as const).map((key) => (
                <label className="grid grid-cols-[130px_1fr] items-center gap-2" key={key}>
                  {t({ extensions: "File extensions", ignore: "Excluded folders", priority: "Priority" }[key])}
                  <Input
                    className="h-8 text-xs"
                    type={key === "priority" ? "number" : "text"}
                    value={config[key]}
                    onChange={(e) =>
                      set({ ...config, [key]: key === "priority" ? Number(e.target.value) : e.target.value })
                    }
                  />
                </label>
              ))}
              <p className="text-xs text-muted-foreground">
                {t("Separate extensions and folder names with commas. Hidden files and symbolic links are excluded.")}
              </p>
            </div>
          </details>
          <div className="grid grid-cols-2 gap-x-2">
            {(Object.keys(flags) as (keyof typeof flags)[]).map((key) => (
              <label key={key} className="flex min-h-8 items-center gap-2">
                <Checkbox checked={config[key]} onCheckedChange={(v) => set({ ...config, [key]: v === true })} />
                {t(flags[key])}
              </label>
            ))}
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            {t("File excerpts and search results can be sent to your model. Only authorize folders without secrets.")}
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={close} disabled={busy}>
            {t("Cancel")}
          </Button>
          <Button
            size="sm"
            disabled={busy || !config.name.trim() || !config.extensions.trim() || (s3 && !uri.startsWith("s3://"))}
            onClick={() =>
              save({
                action: current ? "edit" : s3 ? "s3" : "local",
                id: current?.id,
                uri: s3 ? uri : undefined,
                config: { ...config, name: config.name.trim() }
              })
            }
          >
            {t(local ? "Choose folder and add" : "Save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
