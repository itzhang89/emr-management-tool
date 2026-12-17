import { useState, useEffect, useRef } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { format, isToday } from "date-fns";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableRow, TableHeader, TableHead, TableCell } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Tabs, TabsTrigger, TabsList, TabsContent } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { RawJson } from "@/components/ui/RawJson";
import { Choice } from "../Controls";
import { useT } from "@/i18n";
import { formatDuration, formatJson } from "@/lib/format";
import { isImeComposing } from "@/lib/keyboardShortcut";
import { useActiveAwsAccount } from "@/hooks/useAwsSettings";
import { useLlmProviders } from "@/hooks/useLlmConfig";
import { tauriClient } from "@/services/tauriClient";

function stamp(value: string, full = false) {
  const date = new Date(value);
  return isNaN(+date)
    ? value
    : format(date, full ? "yyyy-MM-dd HH:mm:ss" : isToday(date) ? "HH:mm:ss" : "MM/dd HH:mm:ss");
}
function Status({ status }: { status: string }) {
  const t = useT();
  return status === "error" ? (
    <span className="text-destructive">● {t("Error")}</span>
  ) : (
    <span className="text-emerald-700 dark:text-emerald-400">● {t("Success")}</span>
  );
}
const detailTabs = ["overview", "args", "result"] as const;

export function AuditDrawer({
  id,
  accountId,
  onClose,
  prev,
  next
}: {
  id: string;
  accountId?: string;
  onClose: () => void;
  prev?: () => void;
  next?: () => void;
}) {
  const t = useT();
  const [tab, setTab] = useState<string>(detailTabs[0]);
  const drawer = useRef<HTMLDivElement>(null);
  const detail = useQuery({
    queryKey: ["audit-detail", accountId, id],
    queryFn: () => tauriClient.auditDetail(id, accountId),
    gcTime: 0,
    retry: 1
  });
  const entry = detail.data;
  const providers = useLlmProviders();
  const copy = (raw: string) =>
    navigator.clipboard.writeText(raw).then(
      () => toast.success(t("Copied to clipboard")),
      () => toast.error(t("Copy failed"))
    );
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        ref={drawer}
        aria-describedby={undefined}
        overlayClassName="bg-black/15"
        className="inset-y-0 right-0 left-auto flex h-screen max-w-[560px] translate-x-0 translate-y-0 flex-col gap-3 rounded-none p-5 outline-none"
        onKeyDown={(event) => {
          const target = event.target;
          if (
            event.defaultPrevented ||
            isImeComposing(event) ||
            event.metaKey ||
            event.ctrlKey ||
            event.altKey ||
            (target instanceof HTMLElement && target.closest("input, textarea, select, [contenteditable]"))
          )
            return;
          const key = event.key.toLowerCase();
          if (key === "j" || key === "k" || key === "arrowup" || key === "arrowdown") {
            const navigate = key === "j" || key === "arrowdown" ? next : prev;
            if (!navigate) return;
            event.preventDefault();
            drawer.current?.focus({ preventScroll: true });
            navigate();
          } else if (/^[1-3]$/.test(key)) {
            event.preventDefault();
            setTab(detailTabs[Number(key) - 1]);
          }
        }}
      >
        <div className="flex items-center gap-2">
          {(prev || next) && (
            <>
              <Button
                size="icon"
                variant="ghost"
                className="size-7"
                disabled={!prev}
                aria-label={t("Previous")}
                onClick={prev}
              >
                <ChevronLeft className="size-4 shrink-0 stroke-[1.75]" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="size-7"
                disabled={!next}
                aria-label={t("Next")}
                onClick={next}
              >
                <ChevronRight className="size-4 shrink-0 stroke-[1.75]" />
              </Button>
            </>
          )}
          <DialogTitle className="text-sm">{t("Call details")}</DialogTitle>
        </div>
        {detail.isLoading ? (
          t("Loading…")
        ) : !entry ? (
          <div className="text-sm">
            {detail.isError ? String(detail.error) : t("Audit entry unavailable")}{" "}
            <Button size="sm" className="h-8 text-[13px]" onClick={() => detail.refetch()}>
              {t("Retry")}
            </Button>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3 text-sm">
              <h3 className="min-w-0 break-all font-mono text-base font-semibold">{entry.tool}</h3>
              <Status status={entry.status} />
            </div>
            <p className="text-xs text-muted-foreground">
              {stamp(entry.timestamp, true)} · {formatDuration(entry.durationMs)}
            </p>
            {entry.error && (
              <pre className="workspace-scroll max-h-36 overflow-auto rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-xs whitespace-pre-wrap break-all text-destructive">
                {entry.error}
              </pre>
            )}
            <Tabs key={id} value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col gap-3">
              <TabsList className="self-start">
                <TabsTrigger value="overview">{t("Overview")}</TabsTrigger>
                <TabsTrigger value="args">{t("Request arguments")}</TabsTrigger>
                <TabsTrigger value="result">{t("Response content")}</TabsTrigger>
              </TabsList>
              <TabsContent value="overview" className="workspace-scroll mt-0 space-y-3 overflow-auto">
                <dl className="grid grid-cols-[110px_1fr] gap-2 break-all text-[13px]">
                  <dt>{t("Client")}</dt>
                  <dd>{entry.client ?? (entry.modelId ? t("Chat") : t("External MCP"))}</dd>
                  <dt>{t("Providers")}</dt>
                  <dd>{providers.data?.find((p) => p.id === entry.providerId)?.name ?? "—"}</dd>
                  <dt>{t("Model")}</dt>
                  <dd className="font-mono">{entry.modelId ?? "—"}</dd>
                  <dt>{t("Call ID")}</dt>
                  <dd className="font-mono">{entry.id}</dd>
                </dl>
                <RawJson title={t("Request arguments")} raw={formatJson(entry.args)} onCopy={copy} />
              </TabsContent>
              {(["args", "result"] as const).map((k) => (
                <TabsContent value={k} key={k} className="workspace-scroll mt-0 overflow-auto">
                  <RawJson
                    title={k === "args" ? t("Request arguments") : t("Response content")}
                    raw={formatJson(entry[k])}
                    onCopy={copy}
                  />
                </TabsContent>
              ))}
            </Tabs>
          </>
        )}
        <footer className="mt-auto flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t pt-3 text-xs text-muted-foreground [&_kbd]:rounded [&_kbd]:border [&_kbd]:bg-muted/50 [&_kbd]:px-1">
          {(prev || next) && (
            <span>
              <kbd>J</kbd> <kbd>K</kbd> {t("Switch entries")}
            </span>
          )}
          <span>
            <kbd>1–3</kbd> {t("Switch detail tabs")}
          </span>
          <span>
            <kbd>Esc</kbd> {t("Close")}
          </span>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
const defaults = { status: "all", hours: "24", tool: "all", source: "all", search: "" };
export function McpAuditPanel() {
  const t = useT();
  const account = useActiveAwsAccount();
  if (account.data) {
    return <AccountAudit key={account.data.id} accountId={account.data.id} accountName={account.data.name} />;
  }
  return (
    <div className="flex items-center gap-2 rounded-xl border bg-card p-4 text-sm text-muted-foreground">
      {account.isLoading ? (
        t("Loading accounts...")
      ) : account.isError ? (
        <>
          <span role="alert">{t("Could not load AWS accounts.")}</span>
          <Button size="sm" variant="outline" onClick={() => account.refetch()}>
            {t("Retry")}
          </Button>
        </>
      ) : (
        t("Activate an AWS account to view its audit records.")
      )}
    </div>
  );
}

function AccountAudit({ accountId, accountName }: { accountId: string; accountName: string }) {
  const t = useT();
  const [filters, setFilters] = useState(defaults);
  const [auto, toggle] = useState(true),
    [page, go] = useState(0),
    [limit, size] = useState(20);
  const [selected, select] = useState<string>(),
    [open, show] = useState(false),
    [anchor, freeze] = useState<number>();
  const [search, type] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const providers = useLlmProviders();
  const { status, hours, source, tool } = filters;
  const request = {
    accountId,
    limit,
    offset: page * limit,
    anchor,
    status: status === "all" ? undefined : status,
    hours: Number(hours) || undefined,
    source: source === "all" ? undefined : source,
    tool: tool === "all" ? undefined : tool,
    search: filters.search || undefined
  };
  const list = useQuery({
    queryKey: ["audit-page", request],
    queryFn: () => tauriClient.auditPage(request),
    refetchInterval: auto ? 5000 : false,
    refetchOnWindowFocus: auto,
    placeholderData: keepPreviousData
  });
  const rows = list.data?.entries ?? [];
  const index = rows.findIndex((e) => e.id === selected);
  function reset() {
    go(0);
    freeze(undefined);
    select(undefined);
    show(false);
    const box = root.current?.querySelector("[data-list] > div");
    if (box) box.scrollTop = 0;
  }
  function change(patch: Partial<typeof defaults>) {
    reset();
    setFilters((v) => ({ ...v, ...patch }));
  }
  useEffect(() => {
    if (filters.search === search.trim()) return;
    const timer = setTimeout(() => change({ search: search.trim() }), 240);
    return () => clearTimeout(timer);
  }, [search, filters.search]);
  const choose = (i: number) => {
    if (!rows[i]) return;
    freeze(list.data?.anchor);
    select(rows[i].id);
    const row = root.current?.querySelectorAll("tbody tr")[i];
    if (!open) row?.querySelector("button")?.focus({ preventScroll: true });
    row?.scrollIntoView?.({ block: "nearest" });
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isImeComposing(e) || open || document.querySelector('[role="dialog"],[role="listbox"]'))
        return;
      if ((e.metaKey || e.ctrlKey) && e.key === "f") {
        e.preventDefault();
        root.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || e.target instanceof HTMLInputElement) return;
      if (["ArrowDown", "ArrowUp"].includes(e.key)) {
        e.preventDefault();
        choose(index < 0 ? 0 : index + (e.key === "ArrowDown" ? 1 : -1));
      }
      if (e.key === "Enter" && index >= 0 && !(e.target instanceof HTMLElement && e.target.closest("button"))) {
        e.preventDefault();
        show(true);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const pages = Math.max(1, Math.ceil((list.data?.total ?? 0) / limit));
  return (
    <div ref={root} className="flex min-h-0 flex-1 flex-col gap-3 text-[13px]">
      <header className="flex items-center gap-2">
        <div className="mr-auto flex min-w-0 items-center gap-2">
          <h2 className="shrink-0 text-sm font-semibold">{t("Audit")}</h2>
          <span className="truncate text-xs text-muted-foreground" title={accountName}>
            {t("Current account: {name}", { name: accountName })}
          </span>
        </div>
        {list.data?.newer ? (
          <Button variant="ghost" size="sm" className="text-primary" onClick={reset}>
            {t("{count} new calls", { count: list.data.newer })}
          </Button>
        ) : null}
        <label htmlFor="audit-refresh" className="text-xs">
          {t("Auto refresh")} · 5s
        </label>
        <Switch id="audit-refresh" checked={auto} onCheckedChange={toggle} />
        <Button
          variant="outline"
          size="icon"
          aria-label={t("Refresh")}
          className="size-8"
          onClick={() => {
            reset();
            if (anchor === undefined) list.refetch();
          }}
        >
          <RefreshCw className="size-4 shrink-0 stroke-[1.75]" />
        </Button>
      </header>
      <div className="flex flex-wrap gap-2">
        <Tabs value={status} onValueChange={(v) => change({ status: v })}>
          <TabsList className="h-8">
            {[
              ["all", t("All")],
              ["success", t("Success")],
              ["error", t("Error")]
            ].map(([k, v]) => (
              <TabsTrigger key={k} className="px-2 text-xs" value={k}>
                {v}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <Choice
          label={t("Time")}
          value={hours}
          onChange={(v) => change({ hours: v })}
          className="h-8 w-auto text-xs"
          options={{ 24: t("Last 24 hours"), 168: t("Last 7 days"), all: t("All") }}
        />
        <Choice
          label={t("Tool")}
          value={tool}
          onChange={(v) => change({ tool: v })}
          className="h-8 w-36 text-xs"
          options={{ all: t("All tools"), ...Object.fromEntries((list.data?.tools ?? []).map((x) => [x, x])) }}
        />
        <Choice
          label={t("Client")}
          value={source}
          onChange={(v) => change({ source: v })}
          className="h-8 w-auto text-xs"
          options={{ all: t("All sources"), chat: t("Chat"), external: t("External MCP") }}
        />
        <Input
          className="h-8 min-w-36 flex-1 text-xs"
          type="search"
          placeholder={t("Tool, model, error or ID")}
          value={search}
          onChange={(e) => type(e.target.value)}
        />
      </div>
      {list.isError && (
        <div role="alert" className="text-destructive">
          {String(list.error)}{" "}
          <Button size="sm" className="h-8 text-[13px]" variant="outline" onClick={() => list.refetch()}>
            {t("Retry")}
          </Button>
        </div>
      )}
      <div
        data-list
        className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card"
        onScrollCapture={(e) => {
          if (e.target instanceof HTMLElement && e.target.scrollTop > 0) freeze(list.data?.anchor);
        }}
      >
        <Table
          containerClassName="workspace-scroll min-h-0 flex-1"
          className="table-fixed text-[13px] [&_td]:h-9 [&_td]:truncate [&_td]:px-3 [&_td]:py-0 [&_th]:h-9 [&_th]:px-3 [&_th]:text-xs"
        >
          <TableHeader className="sticky top-0 bg-muted">
            <TableRow>
              <TableHead className="w-32">{t("Time")}</TableHead>
              <TableHead className="w-24">{t("Status")}</TableHead>
              <TableHead>{t("Tool")}</TableHead>
              <TableHead>{t("Provider / Model")}</TableHead>
              <TableHead className="w-24 text-right">{t("Duration")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((e, i) => {
              const provider = providers.data?.find((p) => p.id === e.providerId);
              const source = e.modelId
                ? [provider?.name, e.modelId].filter(Boolean).join(" · ")
                : e.client || t("External MCP");
              return (
                <TableRow
                  key={e.id}
                  aria-selected={i === index}
                  className="cursor-pointer aria-selected:bg-primary/10"
                  onClick={() => choose(i)}
                  onDoubleClick={() => {
                    choose(i);
                    show(true);
                  }}
                >
                  <TableCell title={stamp(e.timestamp, true)} className="tabular-nums">
                    {stamp(e.timestamp)}
                  </TableCell>
                  <TableCell>
                    <Status status={e.status} />
                  </TableCell>
                  <TableCell>
                    <button
                      title={e.tool}
                      data-ai-row
                      className="block h-8 w-full truncate text-left font-mono text-xs hover:text-primary"
                      onClick={() => {
                        choose(i);
                        show(true);
                      }}
                    >
                      {e.tool}
                    </button>
                  </TableCell>
                  <TableCell title={source}>{source}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatDuration(e.durationMs)}</TableCell>
                </TableRow>
              );
            })}
            {!rows.length && !list.isError && (
              <TableRow>
                <TableCell colSpan={5} className="text-center text-muted-foreground">
                  {list.isLoading ? t("Loading entries...") : t("No calls match these filters.")}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        <footer className="flex items-center gap-2 border-t px-3 py-2 text-xs text-muted-foreground">
          <span className="mr-auto">{t("↑↓ Select · Enter Details")}</span>
          <Choice
            label={t("Page size")}
            className="h-7 w-auto text-xs"
            value={String(limit)}
            onChange={(v) => {
              reset();
              size(+v);
            }}
            options={{ 10: "10", 20: "20", 50: "50", 100: "100" }}
          />
          <span>
            {page + 1} / {pages}
          </span>
          {[-1, 1].map((n) => (
            <Button
              key={n}
              size="icon"
              variant="outline"
              aria-label={n === 1 ? t("Next") : t("Previous")}
              className="size-7"
              disabled={list.isPlaceholderData || page + n < 0 || page + n >= pages}
              onClick={() => {
                select(undefined);
                freeze(list.data?.anchor);
                go(page + n);
                const box = root.current?.querySelector("[data-list] > div");
                if (box) box.scrollTop = 0;
              }}
            >
              {n === 1 ? (
                <ChevronRight className="size-4 shrink-0 stroke-[1.75]" />
              ) : (
                <ChevronLeft className="size-4 shrink-0 stroke-[1.75]" />
              )}
            </Button>
          ))}
        </footer>
      </div>
      {selected && open && (
        <AuditDrawer
          id={selected}
          accountId={accountId}
          prev={index > 0 ? () => choose(index - 1) : undefined}
          next={index >= 0 && index < rows.length - 1 ? () => choose(index + 1) : undefined}
          onClose={() => show(false)}
        />
      )}
    </div>
  );
}
