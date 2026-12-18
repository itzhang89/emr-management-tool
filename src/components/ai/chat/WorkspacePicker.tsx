import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { tauriClient } from "@/services/tauriClient";
import { useState } from "react";
import { ChevronDown, Cloud, Folder, FolderSearch, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { useT } from "@/i18n";
import { useWorkspaces, workspaceKey, selectedWorkspaces, type WorkspaceAccount, workspaceTools } from "@/hooks/useWorkspaces";
import type { ChatSession } from "@/types/domain";

export function WorkspacePicker({
  account,
  assistant,
  session = null,
  disabled,
  manage,
  draft,
  update,
  permissions
}: {
  account: WorkspaceAccount;
  assistant?: string;
  session?: ChatSession | null;
  disabled: boolean;
  manage?: () => void;
  draft?: string[] | null;
  update?: (ids: string[] | null) => void;
  permissions?: string[] | null;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const query = useWorkspaces(account);
  const cache = useQueryClient();
  const change = useMutation({
    mutationFn: ({ id, selected }: { id: string; selected: boolean }) =>
      tauriClient.setAssistantWorkspace(account.id, account.region, assistant!, id, selected),
    onMutate: () => cache.cancelQueries({ queryKey: workspaceKey(account) }),
    onSuccess: (items) => cache.setQueryData(workspaceKey(account), items),
    onError: (error) => toast.error(t(error.message))
  });
  const rows = query.data?.filter((w) => w.config.enabled) ?? [];
  const enabled = rows.map((w) => w.id);
  const allowed =
    !permissions ||
    Object.keys(workspaceTools).some((name) =>
      permissions.some((p) => (p.endsWith("*") ? name.startsWith(p.slice(0, -1)) : p === name))
    );
  const owner = assistant ?? session?.assistantId ?? "emr-failure-analysis";
  const defaults = rows.filter((w) => w.config.assistantIds?.includes(owner)).map((w) => w.id);
  const ids = allowed ? selectedWorkspaces(session, enabled, draft, defaults) : [];
  const custom = draft === undefined
    ? session?.workspaceIds != null || !!(session && !session.scopeAccount && !session.job)
    : draft !== null;
  const label = t("Workspaces") + (ids.length ? " " + ids.length : "");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant="ghost"
          disabled={disabled}
          className="h-7 gap-1.5 px-2 text-xs font-normal"
          aria-label={label}
        >
          <FolderSearch className="size-3.5" />
          {assistant ? (allowed ? t("Folders") : t("Disabled")) : t("Workspaces")}
          {!assistant && custom && !ids.length && <span className="text-muted-foreground">{t("Off")}</span>}
          {!!ids.length && <span className="rounded bg-primary/10 px-1.5 text-primary tabular-nums">{ids.length}</span>}
          <ChevronDown className="size-3" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 space-y-1.5 rounded-xl p-2 text-[13px]" side="top" align="start">
        <header className="px-2 py-1">
          <div className="flex items-center justify-between font-semibold">
            {assistant ? t("Assistant defaults") : t("This conversation")}
            {update && !!ids.length && (
              <Button
                size="sm"
                variant="ghost"
                disabled={disabled}
                className="h-7 text-xs text-primary"
                onClick={() => update([])}
              >
                {t("Disable for this chat")}
              </Button>
            )}
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {account.name || account.id} · {account.region}
          </p>
        </header>
        {update && allowed && (
          <div className="flex items-center justify-between rounded-md bg-muted/60 px-2 py-1 text-xs">
            {custom ? (ids.length ? t("Custom selection") : t("Off")) : t("Following assistant")}
            {custom && (
              <Button size="sm" variant="ghost" className="h-7 text-xs text-primary" disabled={disabled}
                onClick={() => update(null)}>{t("Restore defaults")}</Button>
            )}
          </div>
        )}
        {!allowed || !rows.length ? (
          <p className="px-2 py-1 text-xs text-muted-foreground">
            {!allowed
              ? t("Workspace tools are disabled for this assistant.")
              : query.isLoading
                ? t("Loading…")
                : query.error
                  ? t(query.error.message)
                  : t("No enabled folders.")}
          </p>
        ) : (
          <div className="workspace-scroll max-h-56 overflow-y-auto">
            {rows.map((w) => {
              const Icon = w.root.startsWith("s3://") ? Cloud : Folder;
              return (
                <label
                  key={w.id}
                  title={w.root}
                  className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 hover:bg-muted"
                >
                  <Checkbox
                    disabled={disabled || change.isPending}
                    checked={ids.includes(w.id)}
                    onCheckedChange={(v) => {
                      if (assistant) change.mutate({ id: w.id, selected: v === true });
                      else update?.(v ? [...ids, w.id] : ids.filter((i) => i !== w.id));
                    }}
                  />
                  <span className="min-w-0 flex-1 truncate">{w.config.name}</span>
                  {!assistant && defaults.includes(w.id) && (
                    <span className="text-xs text-muted-foreground">{t("Default")}</span>
                  )}
                  <Icon className="size-3.5 text-muted-foreground" />
                  {w.root.startsWith("s3://") ? "S3" : t("Local")}
                </label>
              );
            })}
          </div>
        )}
        <p className="border-t px-2 pt-2 text-xs leading-5 text-muted-foreground">
          {assistant
            ? t("Changes apply immediately to chats following this assistant in this account and region.")
            : t("Adjust folders for this chat only. Restore defaults to follow the assistant again.")}
          {" "}{t("Folders are read only. Excerpts may be sent to the model.")}
        </p>
        {manage && (
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start px-2"
            onClick={() => {
              setOpen(false);
              manage();
            }}
          >
            <Settings2 className="size-4" />
            {t("Manage workspaces")}
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
