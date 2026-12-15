import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { VirtualClusterSelect, useEffectiveVirtualClusterId } from "@/components/emr/VirtualClusterSelect";
import { JobStateLabel } from "@/components/emr/JobStateLabel";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useDashboardJobRuns } from "@/hooks/useEmr";
import { useLocale, useT } from "@/i18n";
import { formatAppError } from "@/services/appErrorMessage";
import {
  FAILED_JOB_RANKING_LIMIT,
  STATS_RANGE_OPTIONS,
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
  type FailedJobHistoryQuery,
  type StatsRangeDays
} from "@/services/jobRunStats";
import type { DashboardJobRun } from "@/types/domain";

const emptyJobList: DashboardJobRun[] = [];
const rollingRange = "last-24-hours";
const loadTrendChart = () => import("@/components/emr/JobRunTrendChart");
const JobRunTrendChart = lazy(() => loadTrendChart().then(({ JobRunTrendChart }) => ({ default: JobRunTrendChart })));

export function preloadDashboardCharts() {
  void loadTrendChart().catch(() => undefined);
}

export function DashboardPage({ onOpenFailedJob }: {
  onOpenFailedJob?: (query: FailedJobHistoryQuery) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const virtualClusterId = useEffectiveVirtualClusterId();
  const [rangeDays, setRangeDays] = useState<StatsRangeDays>(7);
  const [selectedDate, setSelectedDate] = useState<string>();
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
    const timer = window.setInterval(() => setClock(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setSelectedDate(undefined);
  }, [virtualClusterId]);

  const daily = useMemo(() => aggregateDailyJobCounts(jobs, dayStart, rangeDays), [jobs, dayStart, rangeDays]);
  const recentDates = useMemo(() => [...daily].reverse(), [daily]);
  const selectedIndex = recentDates.findIndex(({ date }) => date === selectedDate);
  const selectedDay = recentDates[selectedIndex];
  const recentWindow = useMemo(
    () => selectedDay ? recentJobStatsWindow(dayStart, selectedDay.date) : recentJobStatsWindow(now),
    [dayStart, now, selectedDay]
  );
  const hourly = useMemo(() => aggregateHourlyJobCounts(jobs, recentWindow), [jobs, recentWindow]);
  const failedJobs = useMemo(() => rankFailedJobs(jobs, recentWindow, now.getTime()), [jobs, recentWindow, now]);
  const successRate = successRatePercent(daily);
  const running = useMemo(() => countRunningJobs(jobs), [jobs]);
  const recentFailures = useMemo(() => countFailedInLast24Hours(jobs, now), [jobs, now]);
  const dayLabel = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", year: "numeric" });
  const rankingTitle = t("Most frequent job failures");
  const selectDay = useCallback((start: number) => setSelectedDate(toLocalDateKey(new Date(start))), []);

  return (
    <div className="@container/dashboard flex min-w-0 flex-col gap-3 [--job-run-completed:color-mix(in_oklab,var(--color-muted-foreground)_74%,var(--color-primary)_26%)]">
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
                {jobsQuery.isFetching && (
                  <span role="status" className="text-xs text-muted-foreground">{t("Syncing…")}</span>
                )}
              </div>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-7"
                  aria-label={t("Previous day")}
                  disabled={selectedIndex === recentDates.length - 1}
                  onClick={() => setSelectedDate(recentDates[selectedIndex === -1 ? 1 : selectedIndex + 1]?.date)}
                >
                  <ChevronLeft aria-hidden />
                </Button>
                <Select
                  value={selectedDay?.date ?? rollingRange}
                  onValueChange={(value) => setSelectedDate(value === rollingRange ? undefined : value)}
                >
                  <SelectTrigger className="h-7 min-w-36 gap-2 px-2 text-xs" aria-label={t("Recent activity range")}>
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
                  disabled={!selectedDay}
                  onClick={() => setSelectedDate(recentDates[selectedIndex - 1]?.date)}
                >
                  <ChevronRight aria-hidden />
                </Button>
                {selectedDay && (
                  <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setSelectedDate(undefined)}>
                    {t("Back to last 24 hours")}
                  </Button>
                )}
              </div>
            </div>

            <div className="grid min-w-0 gap-3 @min-[44rem]/dashboard:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <Card className="min-w-0 p-3 shadow-none">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <CardTitle className="text-sm">{t("By hour")}</CardTitle>
                  <JobRunLegend />
                </div>
                <Suspense fallback={<ChartPlaceholder hourly />}>
                  {jobsQuery.data ? (
                    <JobRunTrendChart data={hourly} mode="hourly" label={t("By hour")} />
                  ) : <ChartPlaceholder hourly />}
                </Suspense>
              </Card>

              <Card className="min-w-0 p-3 shadow-none">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <CardTitle className="text-sm">{rankingTitle}</CardTitle>
                  <span className="shrink-0 text-xs text-muted-foreground">{t("Top {limit}", { limit: FAILED_JOB_RANKING_LIMIT })}</span>
                </div>
                {failedJobs.length > 0 ? (
                  <Table
                    aria-label={rankingTitle}
                    className="table-fixed"
                    containerClassName="max-h-56 overscroll-contain"
                  >
                    <TableHeader className="sticky top-0 z-10 bg-card">
                      <TableRow>
                        <TableHead scope="col" className="h-7 px-2 text-xs">{t("Job Name")}</TableHead>
                        <TableHead scope="col" className="h-7 w-24 px-2 text-xs" title={t("Latest run across all synced dates")}>
                          {t("Latest status")}
                        </TableHead>
                        <TableHead scope="col" className="h-7 w-20 px-2 text-right text-xs">{t("Failed runs")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {failedJobs.map(({ name, count, latest, lastFailure }) => (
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
                            <Button
                              type="button"
                              variant="link"
                              className="h-7 min-w-7 justify-end p-0 text-destructive tabular-nums"
                              title={t("View failures for {name}", { name })}
                              disabled={!onOpenFailedJob}
                              onClick={() => onOpenFailedJob?.({ name, virtualClusterId, window: recentWindow })}
                            >
                              {count}
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : !jobsQuery.isFetching && !jobsQuery.error ? (
                  <p className="pt-3 text-sm text-muted-foreground">{t("No failed jobs in this range.")}</p>
                ) : null}
              </Card>
            </div>
          </section>

          <Card className="min-w-0 p-3 shadow-none">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-sm">{t("Daily trend")}</CardTitle>
              <div className="flex flex-wrap items-center gap-3">
                <JobRunLegend />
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
                />
              ) : <ChartPlaceholder />}
            </Suspense>
          </Card>
        </>
      )}
    </div>
  );
}

function JobRunLegend() {
  const t = useT();
  return (
    <div className="flex items-center gap-3 text-xs text-muted-foreground">
      <span className="flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-xs bg-(--job-run-completed)" />{t("Completed")}</span>
      <span className="flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-xs bg-destructive" />{t("Failed")}</span>
    </div>
  );
}

function ChartPlaceholder({ hourly = false }: { hourly?: boolean }) {
  return <div aria-hidden className={hourly ? "h-54" : "h-44"} />;
}
