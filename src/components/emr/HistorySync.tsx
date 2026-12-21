import { useEffect, useEffectEvent, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, Clock3, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useLocale, useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { emrService } from "@/services/emrService";
import { tauriClient } from "@/services/tauriClient";
import { connectHistorySync, coveragePercent, syncKey, useHistorySyncStore } from "@/stores/historySyncStore";
import type { AwsAccountSummary, HistoryProgress, ListVirtualClustersResponse } from "@/types/domain";

type Props = {
  accounts: AwsAccountSummary[];
  onHistory: () => void;
  collapsed?: boolean;
  dashboard?: { cluster: string; since: number };
};

function matches(task: HistoryProgress, account?: AwsAccountSummary) {
  return account?.id === task.accountId && account.region === task.region;
}

function days(task: HistoryProgress) {
  return Math.max(1, Math.round((task.target.end - task.target.start) / 86400));
}

export function HistorySyncSidebar(props: Props) {
  const t = useT();
  const failure = useEffectEvent((task: HistoryProgress) => {
    const name = props.accounts.find((a) => matches(task, a))?.name ?? task.accountId;
    toast.error(t("History sync failed for {name}", { name }), {
      id: syncKey(task),
      description: [task.region, task.virtualClusterId].join(" · "),
      action: {
        label: t("Retry"),
        onClick: async () => {
          try {
            const accounts = await tauriClient.listAwsAccounts();
            if (!accounts.some((a) => matches(task, a))) {
              toast.error(t("The account or region has changed."));
              return;
            }
            await emrService.syncJobRuns(task.virtualClusterId, task.accountId, days(task));
          } catch {
            toast.error(t("History sync failed for {name}", { name }));
          }
        }
      }
    });
  });
  useEffect(() => connectHistorySync(failure), []);
  return <HistorySync {...props} />;
}

export function HistorySync({ accounts, onHistory, collapsed, dashboard }: Props) {
  const tasks = useHistorySyncStore((state) => state.tasks);
  const active = accounts.find((account) => account.isActive);
  const relevant = tasks.filter((task) => dashboard
    ? matches(task, active) && dashboard.cluster === task.virtualClusterId && coveragePercent(task, dashboard.since) < 100
    : task.status !== "failed" && accounts.some((a) => matches(task, a))
  ).sort((a, b) => Number(matches(b, active)) - Number(matches(a, active)) || a.startedAt - b.startedAt);
  if (!relevant.length) return null;
  return <SyncPopover tasks={relevant} accounts={accounts} onHistory={onHistory} collapsed={collapsed} dashboard={dashboard} />;
}

function Bar({ percent, waiting }: { percent: number; waiting: boolean }) {
  return <span className="block h-[3px] overflow-hidden rounded-full bg-muted-foreground/15">
    <span className={cn("block h-full rounded-full bg-primary motion-safe:transition-[width]", waiting && "bg-amber-600")}
      style={{ width: percent + "%" }} />
  </span>;
}

function SyncPopover({ tasks, accounts, collapsed, dashboard, onHistory }: Props & { tasks: HistoryProgress[] }) {
  const t = useT();
  const locale = useLocale();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(Date.now);
  const active = accounts.find((a) => a.isActive);
  const first = tasks[0];
  const multiple = tasks.length > 1;
  const waiting = first.status === "waiting" && !multiple;
  const complete = tasks.every((task) => task.status === "complete");
  const failed = first.status === "failed";
  const percent = Math.floor(tasks.reduce((sum, task) => sum + coveragePercent(task, dashboard?.since), 0) / tasks.length);
  const Icon = complete ? Check : waiting ? Clock3 : RefreshCw;
  const label = failed ? t("Some history is missing") : complete ? t("History synced") :
    multiple ? t("History sync") : waiting ? t("Waiting to retry") : t("Syncing history");
  const remaining = (task: HistoryProgress) => Math.max(0, Math.ceil(((task.retryAt ?? now) - now) / 1000));
  const countdown = (task: HistoryProgress) => t("Retry in {seconds}s", { seconds: remaining(task) });
  const value = multiple ? String(tasks.length) : waiting ? t("{seconds}s", { seconds: remaining(first) }) : percent + "%";
  useEffect(() => {
    if (!open && !waiting) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [open, waiting]);

  const trigger = <Button type="button" variant="ghost" aria-label={label + " · " + value}
    className={cn("h-11 w-full justify-start gap-3 px-4 text-[13px] tabular-nums",
      collapsed && "justify-center px-0", dashboard && "h-6 w-auto gap-1.5 px-1 text-xs text-muted-foreground",
      waiting && "text-amber-700", complete && "text-job-success", failed && "text-destructive")}>
    <span className="relative grid shrink-0 place-items-center">
      {collapsed && <svg aria-hidden className="absolute size-7 -rotate-90" viewBox="0 0 32 32">
        <circle cx="16" cy="16" r="14" fill="none" stroke="currentColor" strokeWidth="2" pathLength="100" strokeDasharray={percent + " 100"} />
      </svg>}
      {!failed && <Icon className={cn("size-4", dashboard && "size-3", !waiting && !complete && "motion-safe:animate-spin")} />}
    </span>
    {!collapsed && <span className="min-w-0 flex-1 space-y-1.5">
      <span className="flex items-center justify-between gap-2">
        <span className="truncate">{label}</span>
        {!failed && <span className="text-xs font-normal">{value}</span>}
      </span>
      {!dashboard && <Bar percent={percent} waiting={waiting} />}
    </span>}
  </Button>;

  return <Popover open={open} onOpenChange={setOpen}>
    {collapsed ? <Tooltip>
      <TooltipTrigger asChild><PopoverTrigger asChild>{trigger}</PopoverTrigger></TooltipTrigger>
      <TooltipContent side="right">{label} · {value} · {t("{count} records processed", {
        count: tasks.reduce((sum, task) => sum + task.processed, 0).toLocaleString(locale)
      })}</TooltipContent>
    </Tooltip> : <PopoverTrigger asChild>{trigger}</PopoverTrigger>}
    <PopoverContent aria-label={t("History sync")} side={dashboard ? "bottom" : "right"} align={dashboard ? "start" : "end"}
      sideOffset={10} collisionPadding={12} className="flex max-h-[min(480px,var(--radix-popover-content-available-height))] w-[360px] flex-col p-0">
      <div className="flex items-center justify-between border-b py-2 pr-2 pl-4 text-sm font-semibold">
        {t("History sync")}
        <Button type="button" variant="ghost" size="icon" className="size-7" aria-label={t("Close")} onClick={() => setOpen(false)}><X className="size-4" /></Button>
      </div>
      <div className="min-h-0 divide-y overflow-y-auto">
        {tasks.map((task) => {
          const account = accounts.find((a) => matches(task, a));
          const clusters = client.getQueryData<ListVirtualClustersResponse>(["virtual-clusters", task.accountId, task.region, undefined]);
          const cluster = clusters?.clusters.find((c) => c.id === task.virtualClusterId);
          const seconds = Math.max(0, Math.floor((now - task.startedAt) / 1000));
          const progress = coveragePercent(task, dashboard?.since);
          const start = Math.max(task.target.start, dashboard?.since ?? 0);
          const date = (time: number) => new Date(time * 1000).toLocaleDateString(locale, { month: "short", day: "numeric" });
          return <section key={syncKey(task)} className="space-y-2.5 p-4 text-xs text-muted-foreground tabular-nums">
            <div>
              <div className="flex items-center justify-between gap-2">
                <strong className="truncate text-sm font-medium text-foreground" title={account?.name}>{account?.name}</strong>
                {account?.isActive && <span className="shrink-0 rounded bg-muted px-1.5 py-0.5">{t("Current account")}</span>}
              </div>
              <p className="mt-1 truncate" title={task.virtualClusterId}>{task.region} · {cluster?.name ?? task.virtualClusterId}</p>
            </div>
            <div className="space-y-1.5">
              <div className="flex justify-between text-foreground">
                <span>{date(start)} – {date(task.target.end)}</span>
                <span>{t("Time covered · {percent}%", { percent: progress })}</span>
              </div>
              <Bar percent={progress} waiting={task.status === "waiting"} />
            </div>
            <div className="flex justify-between">
              <span>{t("{count} records processed", { count: task.processed.toLocaleString(locale) })}</span>
              <span>{t("Elapsed {minutes}m {seconds}s", { minutes: Math.floor(seconds / 60), seconds: seconds % 60 })}</span>
            </div>
            {task.status === "waiting" ? <p className="text-amber-700">{countdown(task)}</p>
              : task.status === "failed" ? <p className="text-destructive">{t("Some history is missing")}</p>
              : task.status === "complete" ? <p className="text-job-success">{t("History synced")}</p>
              : task.current && <p>{t("Scanning {range}", { range: date(task.current.start) + " – " + date(task.current.end) })}</p>}
          </section>;
        })}
      </div>
      <div className="flex items-center justify-between gap-2 border-t px-4 py-2 text-xs text-muted-foreground">
        <span>{t("You can keep working.")}</span>
        {tasks.some((task) => matches(task, active)) && <Button type="button" size="sm" variant="ghost" className="h-7 px-1 text-xs text-foreground"
          onClick={() => { setOpen(false); onHistory(); }}>{t("View job history")}<ArrowRight className="size-3" /></Button>}
      </div>
    </PopoverContent>
  </Popover>;
}
