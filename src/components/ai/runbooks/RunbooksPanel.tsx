import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useT } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useDiscardChanges } from "@/components/layout/DiscardChanges";
import { useWorkspaceDraft } from "@/components/layout/WorkspaceDraft";
import { useAwsAccounts } from "@/hooks/useAwsSettings";
import { tauriClient } from "@/services/tauriClient";
import { isImeComposing, formatModShortcut } from "@/lib/keyboardShortcut";
import { cn } from "@/lib/utils";
import { Choice, Confirm } from "../Controls";
import type { RuleIntent } from "../chat/AnalysisActions";
import type { RemediationRunbook as Rule, RunbookMatch } from "@/types/domain";

const reruns = (r: Rule) => r.actions.some((a) => a.type === "rerunEmrJob");
const status = (r: Rule) =>
  !r.enabled ? "Disabled" : !reruns(r) ? "Advice only" : r.approved ? "Automatic rerun" : "Awaiting approval";
const fields = [
  ["currentStatusPrefix", "Status prefix", "currentStatus", "Status"],
  ["errorContains", "Error contains", "errorSummary", "Error"],
  ["jobNameRegex", "Job name regex", "jobName", "Job name"],
  ["projectName", "Exact project name", "projectName", "Project"]
] as const;
function newRule(accountId?: string, initial?: RuleIntent): Rule {
  const seed = initial && "draft" in initial ? initial.draft : null;
  return {
    id: "",
    name: seed?.name ?? "",
    priority: 100,
    enabled: false,
    approved: false,
    createdAt: "",
    updatedAt: "",
    matchRules: {
      ...(seed?.matchRules ?? { currentStatusPrefix: "FAILED" }),
      accountIds: accountId ? [accountId] : []
    },
    actions: seed?.actions ?? [{ type: "advise", message: "" }]
  };
}

export function RunbooksPanel({
  initial,
  accountId,
  onDirty
}: {
  initial?: RuleIntent;
  accountId?: string;
  onDirty?: (dirty: boolean) => void;
}) {
  const t = useT(),
    client = useQueryClient();
  const accounts = useAwsAccounts();
  const queryKey = ["remediation-runbooks"];
  const list = useQuery({ queryKey, queryFn: () => tauriClient.listRemediationRunbooks() });
  const rules = list.data ?? [];
  const [id, select] = useState(initial && "id" in initial ? initial.id : undefined);
  const [draft, set] = useState<Rule | undefined>(() =>
    initial && "draft" in initial ? newRule(accountId, initial) : undefined
  );
  const [search, filter] = useState(""),
    [mode, change] = useState("all"),
    [tab, switchTab] = useState("config");
  const [confirm, ask] = useState<"delete" | "approve">();
  const [pending, busy] = useState(false);
  const [snapshot, capture] = useState<Rule>();
  const { requestLeave, dialog } = useDiscardChanges();
  const input = useRef<HTMLInputElement>(null);
  const name = useRef<HTMLInputElement>(null);
  const filtered = rules.filter(
    (r) =>
      (mode === "all" || r.enabled === (mode === "enabled")) &&
      r.name.toLowerCase().includes(search.trim().toLowerCase())
  );
  const current =
    filtered.find((r) => r.id === id) ?? (id && !rules.some((r) => r.id === id) ? undefined : filtered[0]);
  const r = draft ?? current;
  const dirty = !!draft && (!draft.id || JSON.stringify(draft) !== JSON.stringify(snapshot));
  useWorkspaceDraft(dirty);
  useEffect(() => {
    onDirty?.(dirty);
    return () => onDirty?.(false);
  }, [dirty, onDirty]);
  const choose = (next?: string) => {
    if (pending) return;
    requestLeave(dirty, () => {
      select(next);
      set(next ? undefined : newRule(accountId));
      capture(undefined);
      switchTab("config");
      if (!next) requestAnimationFrame(() => name.current?.focus());
    });
  };
  const ids = r?.matchRules.accountIds;
  const accountName = (id: string) => accounts.data?.find((a) => a.id === id)?.name ?? id;
  const scope = ids ? ids.map(accountName).join(", ") || t("Select accounts") : t("All accounts");
  const patch = (values: Partial<Rule>) => {
    if (!r) return;
    if (!draft) capture(r);
    set({
      ...r,
      ...values,
      ...(values.matchRules || (values.actions && reruns(r) !== reruns({ ...r, ...values })) ? { approved: false } : {})
    });
  };
  const match = (values: Partial<RunbookMatch>) => {
    const matchRules = { ...r?.matchRules, ...values };
    if (JSON.stringify(r?.matchRules) !== JSON.stringify(matchRules)) patch({ matchRules });
  };
  const advice = r?.actions.find((a) => a.type === "advise")?.message ?? "";
  async function save(action: "save" | "approve" | "delete" = "save") {
    if (!r || pending) return;
    busy(true);
    try {
      if (action === "delete") {
        await tauriClient.deleteRemediationRunbook(r.id);
        select(undefined);
      } else {
        const data = {
          name: r.name.trim(),
          enabled: r.enabled,
          approved: action === "approve" || r.approved,
          priority: r.priority,
          matchRules: r.matchRules,
          allAccounts: !ids,
          actions: r.actions
        };
        const saved = r.id
          ? await tauriClient.updateRemediationRunbook(r.id, data)
          : await tauriClient.createRemediationRunbook(data);
        select(saved.id);
        change("all");
        filter("");
      }
      await client.invalidateQueries({ queryKey });
      set(undefined);
      capture(undefined);
      toast.success(action === "delete" ? t("Runbook deleted") : t("Runbook saved"));
    } catch (e) {
      toast.error(String(e));
    } finally {
      busy(false);
    }
  }
  const valid =
    dirty &&
    r?.name.trim() &&
    advice.trim() &&
    (!ids || ids.length > 0) &&
    fields.some(([key]) => r.matchRules[key]?.trim());
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || isImeComposing(e) || document.querySelector('[role="dialog"],[role="listbox"]')) return;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        input.current?.focus();
        return;
      }
      if (
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey ||
        (e.target instanceof HTMLElement && e.target.closest("input,textarea,button,[contenteditable]"))
      )
        return;
      if (["ArrowUp", "ArrowDown"].includes(e.key)) {
        const first = input.current?.parentElement?.querySelector<HTMLButtonElement>("[data-rule]");
        if (first) {
          e.preventDefault();
          first.focus();
          first.click();
        }
      }
      if (e.key === "e" && r) {
        e.preventDefault();
        switchTab("config");
        requestAnimationFrame(() => name.current?.focus());
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  return (
    <div
      className="grid min-h-0 flex-1 grid-cols-[248px_minmax(0,1fr)] overflow-hidden rounded-xl border bg-card text-[13px]"
      onKeyDown={(e) => {
        if (isImeComposing(e) || (e.target instanceof HTMLElement && e.target.closest('[role="dialog"]'))) return;
        if (e.metaKey || e.ctrlKey) {
          if (e.key === "f") {
            e.preventDefault();
            input.current?.focus();
          }
          if (e.key === "s") {
            e.preventDefault();
            if (valid) void save();
          }
        }
      }}
    >
      <aside className="flex min-h-0 flex-col gap-2 border-r p-3">
        <div className="flex items-center justify-between font-semibold">
          {t("Runbooks")}
          <Button size="sm" className="h-8 text-[13px]" variant="outline" onClick={() => choose()}>
            <Plus className="size-4 shrink-0 stroke-[1.75]" />
            {t("Add")}
          </Button>
        </div>
        <Input
          className="h-8"
          ref={input}
          placeholder={t("Search rules")}
          value={search}
          onChange={(e) => filter(e.target.value)}
        />
        <Tabs value={mode} onValueChange={change}>
          <TabsList className="h-8 w-full">
            {[
              ["all", t("All")],
              ["enabled", t("Enabled")],
              ["off", t("Disabled")]
            ].map(([k, s]) => (
              <TabsTrigger className="flex-1 px-2 text-xs" key={k} value={k}>
                {s}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="workspace-scroll min-h-0 flex-1 overflow-y-auto">
          {list.isError ? (
            <Button variant="ghost" onClick={() => list.refetch()}>
              {t("Retry")}
            </Button>
          ) : list.isLoading ? (
            t("Loading runbooks…")
          ) : !filtered.length ? (
            t("Nothing matches.")
          ) : null}
          {filtered.map((item, i) => (
            <button
              data-rule
              key={item.id}
              className={cn(
                "block w-full rounded-lg p-2 text-left hover:bg-muted",
                item.id === r?.id && "bg-primary/10 text-primary"
              )}
              onClick={() => item.id !== r?.id && choose(item.id)}
              onKeyDown={(e) => {
                if (e.altKey || e.ctrlKey || e.metaKey || isImeComposing(e)) return;
                if (e.key === "e" || e.key === "Enter") {
                  e.preventDefault();
                  if (r?.id !== item.id) choose(item.id);
                  switchTab("config");
                  requestAnimationFrame(() => name.current?.focus());
                }
                if (["ArrowUp", "ArrowDown"].includes(e.key)) {
                  e.preventDefault();
                  const target = i + (e.key === "ArrowDown" ? 1 : -1);
                  if (filtered[target]) {
                    (e.currentTarget.parentElement?.children[target] as HTMLElement)?.focus();
                    choose(filtered[target].id);
                  }
                }
              }}
            >
              <span className="block truncate font-medium">{item.name}</span>
              <span className="mt-1 flex justify-between text-xs text-muted-foreground">
                <span className={item.enabled && reruns(item) ? "text-amber-700" : undefined}>● {t(status(item))}</span>
                P{item.priority}
              </span>
            </button>
          ))}
        </div>
        <span className="border-t pt-2 text-xs text-muted-foreground">{t("↑↓ Select · E / Enter Edit")}</span>
      </aside>
      {r ? (
        <Tabs value={tab} onValueChange={switchTab} className="flex min-h-0 flex-col">
          <div className="flex items-center gap-3 border-b px-4 py-3">
            <TabsList className="h-8">
              <TabsTrigger value="config">{t("Rule settings")}</TabsTrigger>
              <TabsTrigger value="test">{t("Match test")}</TabsTrigger>
            </TabsList>
            <span className="ml-auto text-xs">{t(status(r))}</span>
            <Switch
              aria-label={t("Enabled")}
              checked={r.enabled}
              disabled={pending}
              onCheckedChange={(enabled) => patch({ enabled })}
            />
            {r.id && (
              <Button
                variant="ghost"
                size="icon"
                disabled={pending}
                aria-label={t("Delete")}
                onClick={() => ask("delete")}
              >
                <Trash2 className="size-4 shrink-0 stroke-[1.75]" />
              </Button>
            )}
          </div>
          <TabsContent value="config" className="workspace-scroll mt-0 min-h-0 flex-1 overflow-y-auto">
            <fieldset disabled={pending} className="flex min-h-full min-w-0 flex-col gap-3 p-4">
              <div className="grid grid-cols-[1fr_110px] gap-3">
                <label className="grid gap-1">
                  {t("Name")}
                  <Input ref={name} className="h-8" value={r.name} onChange={(e) => patch({ name: e.target.value })} />
                </label>
                <label className="grid gap-1" title={t("Lower numbers come first")}>
                  {t("Priority")}
                  <Input
                    className="h-8"
                    type="number"
                    value={r.priority}
                    onChange={(e) => patch({ priority: Number(e.target.value) })}
                  />
                </label>
              </div>
              <div className="grid grid-cols-[145px_1fr] items-center gap-2">
                {t("Account scope")}
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" className="h-8 min-w-0 justify-start font-normal">
                      <span className="truncate">{scope} ▾</span>
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="workspace-scroll max-h-64 overflow-auto p-2 text-[13px]">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!accountId}
                      onClick={() => accountId && match({ accountIds: [accountId] })}
                    >
                      {t("Current account")}
                    </Button>
                    <Button
                      size="sm"
                      variant={!ids ? "secondary" : "ghost"}
                      onClick={() => match({ accountIds: undefined })}
                    >
                      {t("All accounts")}
                    </Button>
                    {[...new Set([...(accounts.data ?? []).map((a) => a.id), ...(ids ?? [])])].map((id) => (
                      <label key={id} className="flex items-center gap-2 break-all p-2">
                        <Checkbox
                          checked={ids?.includes(id) ?? false}
                          onCheckedChange={(checked) =>
                            match({ accountIds: checked ? [...(ids ?? []), id] : ids?.filter((a) => a !== id) })
                          }
                        />
                        {accountName(id)}
                      </label>
                    ))}
                  </PopoverContent>
                </Popover>
              </div>
              <h3 className="border-t pt-3 font-semibold">{t("Match all conditions")}</h3>
              <div className="grid grid-cols-[145px_1fr] items-center gap-2">
                {fields.map(([key, label]) => (
                  <label className="contents" key={key}>
                    {t(label)}
                    <Input
                      className="h-8 font-mono text-xs"
                      value={r.matchRules[key] ?? ""}
                      onChange={(e) => match({ [key]: e.target.value || undefined })}
                    />
                  </label>
                ))}
              </div>
              <div className="flex items-center gap-2 border-t pt-3">
                <h3 className="mr-auto font-semibold">{t("Advice")}</h3>
                <Choice
                  label={t("Action")}
                  className="h-8 w-auto text-xs"
                  value={reruns(r) ? "auto" : "advise"}
                  options={{ advise: t("Advice only"), auto: t("Advice and rerun") }}
                  onChange={(v) =>
                    patch({
                      actions:
                        v === "auto"
                          ? [...r.actions, { type: "rerunEmrJob" }]
                          : r.actions.filter((a) => a.type !== "rerunEmrJob")
                    })
                  }
                />
                {reruns(r) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!r.id || dirty}
                    onClick={() => (r.approved ? patch({ approved: false }) : ask("approve"))}
                  >
                    {r.approved ? t("Revoke approval") : t("Approve")}
                  </Button>
                )}
              </div>
              {reruns(r) && !r.approved && (
                <p className="text-xs text-muted-foreground">
                  {t("Save first, then approve. Changing conditions or scope resets approval.")}
                </p>
              )}
              <Textarea
                aria-label={t("Advice")}
                className="workspace-scroll min-h-24 flex-1 resize-none text-[13px]"
                value={advice}
                onChange={(e) =>
                  patch({
                    actions: [
                      { type: "advise", message: e.target.value },
                      ...r.actions.filter((a) => a.type !== "advise")
                    ]
                  })
                }
              />
            </fieldset>
          </TabsContent>
          <TabsContent value="test" className="workspace-scroll mt-0 min-h-0 flex-1 overflow-y-auto p-4">
            <MatchTest key={r.id} rules={r.matchRules} accountId={accountId} />
          </TabsContent>
          <footer className="flex items-center gap-2 border-t px-4 py-2">
            <span className="mr-auto text-xs text-muted-foreground">
              {dirty && t("Unsaved changes") + " · "}
              {formatModShortcut("S")} {t("Save")}
            </span>
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-[13px]"
              disabled={pending || !draft}
              onClick={() =>
                requestLeave(dirty, () => {
                  set(undefined);
                  capture(undefined);
                })
              }
            >
              {t("Cancel")}
            </Button>
            <Button size="sm" className="h-8 text-[13px]" disabled={!valid || pending} onClick={() => save()}>
              {t("Save")}
            </Button>
          </footer>
        </Tabs>
      ) : (
        <p className="m-auto text-muted-foreground">
          {list.isLoading
            ? t("Loading runbooks…")
            : rules.length && filtered.length === 0
              ? t("Nothing matches.")
              : id
                ? t("This runbook no longer exists.")
                : t("No runbooks yet. Add one to get started.")}
        </p>
      )}
      {dialog}
      {confirm && r && (
        <Confirm
          title={confirm === "delete" ? t("Delete runbook “{name}”?", { name: r.name }) : t("Approve automatic rerun?")}
          description={
            r.name +
            " · " +
            scope +
            (confirm === "approve"
              ? "\n" + t("Matching jobs may be submitted again without manual confirmation and incur charges.")
              : "")
          }
          action={confirm === "approve" ? t("Approve") : t("Delete")}
          onClose={() => ask(undefined)}
          onConfirm={() => save(confirm)}
        />
      )}
    </div>
  );
}
function MatchTest({ rules, accountId }: { rules: RunbookMatch; accountId?: string }) {
  const t = useT();
  const [context, edit] = useState<Record<string, string>>({ currentStatus: "FAILED" });
  const [result, show] = useState<(boolean | null)[]>();
  const [job, select] = useState("");
  const jobs = useQuery({
    queryKey: ["rule-failures", accountId],
    enabled: !!accountId,
    queryFn: () => tauriClient.listJobRuns({ accountId, historyFilter: { states: ["FAILED"], createdWithinHours: 24 } })
  });
  return (
    <div className="grid gap-3">
      <p className="text-xs text-muted-foreground">{t("Local test only. No AI calls or reruns.")}</p>
      {jobs.isError && (
        <Button variant="outline" onClick={() => jobs.refetch()}>
          {t("Retry")}
        </Button>
      )}
      <Choice
        label={t("Job History")}
        options={{
          manual: t("Recent failures · 24h"),
          ...Object.fromEntries((jobs.data ?? []).slice(0, 100).map((j) => [j.id, j.name + " · " + j.id]))
        }}
        value={job || "manual"}
        onChange={(id) => {
          const j = jobs.data?.find((j) => j.id === id);
          show(undefined);
          select(id);
          edit({
            currentStatus: "FAILED",
            jobName: j?.name ?? "",
            errorSummary: j?.describeDetails?.stateDetails ?? j?.describeDetails?.failureReason ?? ""
          });
        }}
      />
      {fields.map(([key, , , label], i) => {
        const field = fields[i][2];
        const Control = field === "errorSummary" ? Textarea : Input;
        return (
          <label key={key} className="grid grid-cols-[120px_1fr] items-center">
            {t(label)}
            <Control
              value={context[field] ?? ""}
              onChange={(e) => {
                show(undefined);
                edit({ ...context, [field]: e.target.value });
              }}
            />
          </label>
        );
      })}
      <Button
        size="sm"
        className="justify-self-end"
        onClick={async () => {
          try {
            show(await tauriClient.testRemediationRule({ matchRules: rules, context, accountId }));
          } catch (e) {
            toast.error(String(e));
          }
        }}
      >
        {t("Test match")}
      </Button>
      {result && (
        <div className="rounded-lg bg-muted/60 p-3">
          <strong>{result.includes(false) ? t("No match") : t("Matched")}</strong>
          {result.map((ok, i) => (
            <div className="mt-2 flex justify-between" key={i}>
              {i ? t(fields[i - 1][1]) : t("Account scope")}
              <span>{ok === null ? "—" : ok ? t("Matched") : t("No match")}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
