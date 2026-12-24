import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { VirtualClusterSelect, useEffectiveVirtualClusterId } from "@/components/emr/VirtualClusterSelect";
import { JobStateLabel } from "@/components/emr/JobStateLabel";
import { KeyboardShortcutKey } from "@/components/help/KeyboardShortcutKey";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useDashboardJobRuns } from "@/hooks/useEmr";
import { useLocale, useT } from "@/i18n";
import { historyShortcutBlocked } from "@/lib/keyboardShortcut";
import { formatAppError } from "@/services/appErrorMessage";
import {
  FAILED_JOB_RANKING_LIMIT,
  STATS_RANGE_OPTIONS,
  historyBucketWindow,
  type DashboardView,
  aggregateDailyJobCounts,
  aggregateHourlyJobCounts,
  countFailedInLast24Hours,
  countRunningJobs,
  parseLocalDateKey,
  rangeStartDate,
  rankFailedJobs,
  recentJobStatsWindow,
  successRatePercent,
  toLocalDateKey,
  type DashboardHistoryQuery,
  type StatsRangeDays
} from "@/services/jobRunStats";
import { HistorySync } from "@/components/emr/HistorySync";
import type { AwsAccountSummary, DashboardJobRun } from "@/types/domain";

const emptyJobList: DashboardJobRun[] = [];
const rollingRange = "last-24-hours";
const loadTrendChart = () => import("@/components/emr/JobRunTrendChart");
const JobRunTrendChart = lazy(() => loadTrendChart().then(({ JobRunTrendChart }) => ({ default: JobRunTrendChart })));

export function preloadDashboardCharts() {
  void loadTrendChart().catch(() => undefined);
}

export function DashboardPage({ onOpenFailedJob, initialView, accounts, onHistory }: {
  accounts?: AwsAccountSummary[];
  onHistory?: () => void;
  initialView?: DashboardView;
  onOpenFailedJob?: (query: DashboardHistoryQuery) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const virtualClusterId = useEffectiveVirtualClusterId();
  const [rangeDays, setRangeDays] = useState<StatsRangeDays>(initialView?.rangeDays ?? 7);
  const [selectedDate, setSelectedDate] = useState<string | undefined>(initialView?.selectedDate);
  const [series, setSeries] = useState<DashboardView["series"]>(initialView?.series ?? "both");
  const [clock, setClock] = useState(Date.now);
  const localDate = toLocalDateKey(new Date(clock));
  const dayStart = useMemo(() => parseLocalDateKey(localDate), [localDate]);
  const createdAfter = rangeStartDate(dayStart, rangeDays).toISOString();
  const jobsQuery = useDashboardJobRuns(virtualClusterId, createdAfter, rangeDays);
  const jobs = jobsQuery.data ?? emptyJobList;
  const now = useMemo(
    () => new Date(jobsQuery.data ? Math.max(clock, Date.now()) : clock),
    [clock, jobsQuery.data]
  );

  useEffect(() => {
    preloadDashboardCharts();
    let timer: number;
    function scheduleMinute() {
      timer = window.setTimeout(() => {
        setClock(Date.now());
        scheduleMinute();
      }, 60_000 - Date.now() % 60_000);
    }
    scheduleMinute();
    return () => window.clearTimeout(timer);
  }, []);

  const [viewCluster, setViewCluster] = useState(virtualClusterId);
  useEffect(() => {
    if (viewCluster && virtualClusterId !== viewCluster) setSelectedDate(undefined);
    setViewCluster(virtualClusterId);
  }, [virtualClusterId, viewCluster]);

  const daily = useMemo(() => aggregateDailyJobCounts(jobs, dayStart, rangeDays), [jobs, dayStart, rangeDays]);
  const recentDates = useMemo(() => [...daily].reverse(), [daily]);
  const selectedIndex = recentDates.findIndex(({ date }) => date === selectedDate);
  const selectedDay = recentDates[selectedIndex];
  // The rolling range follows today. Going back from it starts at yesterday.
  const previousDay = recentDates[Math.max(0, selectedIndex) + 1];
  const nextDay = recentDates[selectedIndex - 1];
  const handleDateKey = useEffectEvent((event: KeyboardEvent) => {
    const { key } = event;
    if (key !== "ArrowLeft" && key !== "ArrowRight" && key !== "Backspace") return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || historyShortcutBlocked(event)) return;
    const target = event.target instanceof Element ? event.target : document.activeElement;
    if (target?.closest('input, textarea, select, [contenteditable], [role="textbox"], [role="listbox"], [role="slider"], [aria-expanded="true"][role="combobox"]')) return;

    event.preventDefault();
    // A focused Recharts surface would also move the tooltip with the same arrow.
    if (target?.closest('[data-slot="chart"]')) event.stopPropagation();
    if (key === "ArrowLeft") {
      if (previousDay) setSelectedDate(previousDay.date);
    } else if (selectedDay) {
      setSelectedDate(key === "ArrowRight" ? nextDay?.date : undefined);
    }
  });

  useEffect(() => {
    if (!virtualClusterId) return;
    window.addEventListener("keydown", handleDateKey, true);
    return () => window.removeEventListener("keydown", handleDateKey, true);
  }, [virtualClusterId]);

  const recentWindow = useMemo(
    () => selectedDay ? recentJobStatsWindow(dayStart, selectedDay.date) : recentJobStatsWindow(now),
    [dayStart, now, selectedDay]
  );
  const hourly = useMemo(() => aggregateHourlyJobCounts(jobs, recentWindow), [jobs, recentWindow]);
  const failedJobs = useMemo(() => rankFailedJobs(jobs, recentWindow, now.getTime()), [jobs, recentWindow, now]);
  const failureDigits = Math.max(2, ...failedJobs.map(({ count }) => String(count).length));
  const totalDigits = Math.max(2, ...failedJobs.map(({ total }) => String(total).length));
  const successRate = successRatePercent(daily);
  const running = useMemo(() => countRunningJobs(jobs), [jobs]);
  const recentFailures = useMemo(() => countFailedInLast24Hours(jobs, now), [jobs, now]);
  const dayLabel = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", year: "numeric" });
  const rankingTitle = t("Most frequent job failures");
  const selectDay = useCallback((start: number) => setSelectedDate(toLocalDateKey(new Date(start))), []);

  function openBucket(start: number, bucket: "hour" | "day") {
    if (!virtualClusterId || start > Date.now()) return;
    onOpenFailedJob?.({
      virtualClusterId, bucket, window: historyBucketWindow(start, bucket),
      view: { rangeDays, selectedDate: bucket === "day" ? toLocalDateKey(new Date(start)) : selectedDate, series }
    });
  }
  const totals = hourly.reduce((sum, row) => ({
    total: sum.total + row.total, active: sum.active + row.active, cancelled: sum.cancelled + row.cancelled,
    success: sum.success + row.success, failed: sum.failed + row.failed
  }), { total: 0, success: 0, failed: 0, active: 0, cancelled: 0 });

  return (
    <div className="@container/dashboard flex min-w-0 flex-col gap-3">
      <PageHeader pageId="dashboard" actions={<VirtualClusterSelect className="h-8 w-44" />} />

      {!virtualClusterId ? (
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">{t("Select a virtual cluster to view job statistics.")}</p>
          </CardContent>
        </Card>
      ) : (
        <>
          <dl className="grid grid-cols-3 divide-x rounded-lg border bg-card py-2">
            {[
              { label: t("Running"), value: running },
              { label: t("Failed (24h)"), value: recentFailures, failed: true },
              { label: t("Success Rate ({days}d)", { days: rangeDays }), value: successRate == null || jobsQuery.isPlaceholderData ? "—" : `${successRate}%` }
            ].map(({ label, value, failed }) => (
              <div key={label} className="flex min-w-0 items-baseline justify-between gap-2 px-4">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className={`shrink-0 text-lg font-semibold tabular-nums ${failed && value ? "text-destructive" : ""}`}>
                  {jobsQuery.data ? value : "—"}
                </dd>
              </div>
            ))}
          </dl>

          {jobsQuery.error && (
            <div className="flex items-center justify-between gap-3 rounded-md border border-destructive/30 px-3 py-1.5">
              <p role="alert" className="text-sm text-destructive">
                {formatAppError(jobsQuery.error, t("Could not load job history."))}
              </p>
              <Button type="button" size="sm" variant="outline" disabled={jobsQuery.isFetching} onClick={() => void jobsQuery.refetch()}>
                {t("Retry")}
              </Button>
            </div>
          )}

          <section aria-labelledby="recent-jobs-title" className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 id="recent-jobs-title" className="text-sm font-semibold">{t("Recent activity")}</h2>
                {accounts && onHistory && <HistorySync accounts={accounts} onHistory={onHistory}
                  dashboard={{ cluster: virtualClusterId, since: Date.parse(createdAfter) / 1000 }} />}
                {jobsQuery.isFetching && !jobsQuery.data && (
                  <span role="status" className="text-xs text-muted-foreground">{t("Syncing…")}</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <div className="mr-2 flex items-center gap-2 whitespace-nowrap text-xs text-muted-foreground [&_kbd]:min-h-5 [&_kbd]:min-w-5 [&_kbd]:bg-muted/50 [&_kbd]:px-1">
                  <span><KeyboardShortcutKey>←</KeyboardShortcutKey> {t("Previous day")}</span>
                  <span><KeyboardShortcutKey>→</KeyboardShortcutKey> {t("Next day")}</span>
                  <Button type="button" variant="ghost" size="sm" className="h-7 gap-1 px-1 text-xs font-normal disabled:opacity-100"
                    aria-label={t("Back to last 24 hours")} aria-keyshortcuts="Backspace"
                    disabled={!selectedDay} onClick={() => setSelectedDate(undefined)}>
                    <KeyboardShortcutKey>Backspace</KeyboardShortcutKey> {t("Back to last 24 hours")}
                  </Button>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-7"
                  aria-label={t("Previous day")}
                  aria-keyshortcuts="ArrowLeft"
                  disabled={!previousDay}
                  onClick={() => setSelectedDate(previousDay?.date)}
                >
                  <ChevronLeft aria-hidden />
                </Button>
                <Select
                  value={selectedDay?.date ?? rollingRange}
                  onValueChange={(value) => setSelectedDate(value === rollingRange ? undefined : value)}
                >
                  <SelectTrigger className="h-7 w-auto min-w-36 gap-2 px-2 text-xs" aria-label={t("Recent activity range")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    <SelectItem value={rollingRange}>{t("Last 24 hours")}</SelectItem>
                    {recentDates.map(({ date, start }) => (
                      <SelectItem key={date} value={date}>{dayLabel.format(start)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-7"
                  aria-label={t("Next day")}
                  aria-keyshortcuts="ArrowRight"
                  title={selectedDay && !nextDay ? t("Back to last 24 hours") : t("Next day")}
                  disabled={!selectedDay}
                  onClick={() => setSelectedDate(nextDay?.date)}
                >
                  <ChevronRight aria-hidden />
                </Button>
              </div>
            </div>

            <div className="grid min-w-0 gap-3 @min-[44rem]/dashboard:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <Card className="flex min-w-0 flex-col p-3 shadow-none">
                <div className="mb-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <CardTitle className="text-sm">{t("By hour")}</CardTitle>
                  {jobsQuery.data && (
                    <div className="flex flex-wrap gap-x-2 text-xs tabular-nums text-muted-foreground">
                      <span>{t("{count} runs", { count: totals.total })}</span>
                      <LegendItem color="bg-job-success" label={t("Succeeded")} count={totals.success} />
                      <LegendItem color="bg-destructive" label={t("Failed")} count={totals.failed} />
                      <LegendItem color="bg-job-running" label={t("Running")} count={totals.active} />
                      <LegendItem color="bg-muted-foreground" label={t("Cancellations")} count={totals.cancelled} />
                    </div>
                  )}
                </div>
                <Suspense fallback={<ChartPlaceholder hourly />}>
                  {jobsQuery.data ? (
                    <JobRunTrendChart data={hourly} mode="hourly" label={t("By hour")} now={now.getTime()} onOpen={(start) => openBucket(start, "hour")} />
                  ) : <ChartPlaceholder hourly />}
                </Suspense>
              </Card>

              <Card className="flex min-w-0 flex-col p-3 shadow-none">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <CardTitle className="text-sm">{rankingTitle}</CardTitle>
                  <span className="shrink-0 text-xs text-muted-foreground">{t("Top {limit}", { limit: FAILED_JOB_RANKING_LIMIT })}</span>
                </div>
                {failedJobs.length > 0 ? (
                  <>
                    <Table
                      aria-label={rankingTitle}
                      className="table-fixed"
                      containerClassName="workspace-scroll max-h-56 overscroll-contain"
                    >
                      <TableHeader className="sticky top-0 z-10 bg-card">
                        <TableRow>
                          <TableHead scope="col" className="h-7 px-2 text-xs">{t("Job Name")}</TableHead>
                          <TableHead scope="col" className="h-7 w-24 px-2 text-xs" title={t("Latest run across all synced dates")}>
                            {t("Latest status")}
                          </TableHead>
                          <TableHead scope="col" className="h-7 w-28 px-2 text-right text-xs">{t("Failed / total")}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {failedJobs.map(({ name, count, total, latest, lastFailure }) => (
                          <TableRow key={name}>
                            <TableCell className="h-7 px-2 py-0">
                              <Button
                                type="button"
                                variant="link"
                                title={t("View run history for {name}", { name })}
                                disabled={!onOpenFailedJob}
                                className="block h-7 w-full truncate rounded-sm p-0 text-left text-sm"
                                onClick={() => onOpenFailedJob?.({ name, virtualClusterId, window: recentWindow, allStatesSince: lastFailure })}
                              >
                                {name}
                              </Button>
                            </TableCell>
                            <TableCell className="h-7 px-2 py-0">
                              <JobStateLabel state={latest.state} title={t("Latest run: {name} · {time}", {
                                name: latest.name || latest.id, time: new Date(latest.createdAt).toLocaleString(locale)
                              })} />
                            </TableCell>
                            <TableCell className="h-7 px-2 py-0 text-right">
                              <div
                                className="inline-grid items-center gap-x-1 whitespace-nowrap text-xs tabular-nums"
                                style={{ gridTemplateColumns: `max(28px, ${failureDigits}ch) auto ${totalDigits}ch` }}
                              >
                                <Button
                                  type="button"
                                  variant="link"
                                  className="h-7 min-w-7 justify-end p-0 text-xs text-destructive"
                                  title={t("View failures for {name}", { name })}
                                  disabled={!onOpenFailedJob}
                                  onClick={() => onOpenFailedJob?.({ name, virtualClusterId, window: recentWindow })}
                                >
                                  {count}
                                </Button>
                                <span className="text-muted-foreground"> / </span>
                                {" "}<span className="text-muted-foreground">{total}</span>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    {onOpenFailedJob && (
                      <p className="mt-auto border-t px-2 pt-2 text-xs leading-5 text-muted-foreground">
                        {t("Click a job name for its run history or the failure count for failed runs.")}
                      </p>
                    )}
                  </>
                ) : !jobsQuery.isFetching && !jobsQuery.error ? (
                  <p className="pt-3 text-sm text-muted-foreground">{t("No failed jobs in this range.")}</p>
                ) : null}
              </Card>
            </div>
          </section>

          <Card className="flex min-w-0 flex-col p-3 shadow-none">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-sm">{t("Daily trend")}</CardTitle>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center">
                  {(["success", "failed"] as const).map((key) => (
                    <Button key={key} size="sm" variant="ghost" className="h-7 px-2 text-xs font-normal text-muted-foreground aria-[pressed=false]:opacity-50"
                      aria-pressed={series === "both" || series === key}
                      onClick={() => setSeries(series === "both" ? (key === "success" ? "failed" : "success") : "both")}>
                      <LegendItem color={key === "success" ? "bg-job-success" : "bg-destructive"}
                        label={key === "success" ? t("Succeeded · left axis") : t("Failed · right axis")} />
                    </Button>
                  ))}
                </div>
                <div role="group" aria-label={t("Daily trend range")} className="flex gap-0.5 rounded-md border p-0.5">
                  {STATS_RANGE_OPTIONS.map((days) => (
                    <Button
                      key={days}
                      type="button"
                      size="sm"
                      variant={rangeDays === days ? "secondary" : "ghost"}
                      className="h-6 px-2 text-xs"
                      aria-pressed={rangeDays === days}
                      onClick={() => {
                        setRangeDays(days);
                        if (selectedDate && selectedDate < toLocalDateKey(rangeStartDate(now, days))) {
                          setSelectedDate(undefined);
                        }
                      }}
                    >
                      {t("{days}d", { days })}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
            <Suspense fallback={<ChartPlaceholder />}>
              {jobsQuery.data && !jobsQuery.isPlaceholderData ? (
                <JobRunTrendChart
                  label={t("Daily trend")}
                  data={daily}
                  mode="daily"
                  selectedStart={selectedDay?.start}
                  onSelect={selectDay}
                  now={now.getTime()}
                  series={series}
                  onOpen={(start) => openBucket(start, "day")}
                />
              ) : <ChartPlaceholder />}
            </Suspense>
          </Card>
        </>
      )}
    </div>
  );
}

function LegendItem({ color, label, count }: { color: string; label: string; count?: number }) {
  return <span className="inline-flex items-center gap-1"><span aria-hidden className={`size-2 rounded-full ${color}`} />{label} {count}</span>;
}

function ChartPlaceholder({ hourly = false }: { hourly?: boolean }) {
  return <div aria-hidden className={hourly ? "h-54" : "h-44"} />;
}
