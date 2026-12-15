import { FileText, Play, Search, Skull, Sparkles, ZoomIn } from "lucide-react";
import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { toast } from "sonner";
import { JobStateLabel } from "@/components/emr/JobStateLabel";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { JobAutoRefreshToggle } from "@/components/emr/JobAutoRefreshToggle";
import { JobDetailAction } from "@/components/emr/JobDetailAction";
import { JobDetailsDrawer } from "@/components/emr/JobDetailsDrawer";
import { JobRunDuration, useJobRunClock } from "@/components/emr/JobRunDuration";
import {
  useCancelJobRun,
  useJobRuns,
  useStartJobRun,
  useSubmissionHistory,
  useVirtualClusters,
  type JobRunsQuery
} from "@/hooks/useEmr";
import { useActiveAwsAccount } from "@/hooks/useAwsSettings";
import { useLocale, useT, localeTag, type Translator } from "@/i18n";
import { isLikelyEmrJobRunId } from "@/services/emrJobId";
import { emrService } from "@/services/emrService";
import { formatAppError, formatJobHistoryError } from "@/services/appErrorMessage";
import {
  DEFAULT_JOB_HISTORY_PAGE_SIZE,
  JOB_HISTORY_PAGE_SIZE_OPTIONS,
  SUBMISSION_HISTORY_LIMIT
} from "@/services/jobHistoryConstants";
import { getJobRunDurationAverages, jobRunDurationGroup } from "@/services/jobRunDisplay";
import { describeJobToStartJobPayload, isSparkSubmitDescribe, liveDescribeToStartJobPayload } from "@/services/startJobPayload";
import { useSessionStore } from "@/stores/sessionStore";
import type { AwsDescribedJobRun, JobRunSummary } from "@/types/domain";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { historyShortcutBlocked } from "@/lib/keyboardShortcut";
import { cn } from "@/lib/utils";

const nameColumn = "hidden @[28rem]/job-runs:table-cell";
const stateColumn = "hidden @[48rem]/job-runs:table-cell";
const createdColumn = "hidden @[56rem]/job-runs:table-cell";
const durationColumn = "hidden @[62rem]/job-runs:table-cell";
const rowControlSelector = "button, a, input, select, textarea, [contenteditable]";

export interface HistoryPosition {
  pageStart: number;
  pageSize: number;
  selectedRowId: string;
  scrollTop: number;
}

export function JobRunsPanel({
  onViewHistory,
  onBackToSearch,
  restorePosition,
  virtualClusterId,
  keyword,
  onOpenLogs,
  historyActive,
  controlNavigation,
  onOpenS3,
  title,
  headerActions,
  collapsed,
  highlightId,
  protectSource,
  className,
  autoRefresh = false,
  onAutoRefreshChange,
  refreshCountdown = 0,
  showAutoRefreshControl = false,
  showFindInAws = false,
  searchedJobId,
  findInAwsSignal,
  filterKey,
  historySyncing,
  emptyFilterMessage,
  onExpandTimeRange,
  submittedOnly = false,
  clusterJobsQuery,
  historyJobs,
  submissionJobsQuery,
  onSubmissionStarted,
  onOpenSubmit,
  onOpenAiAssistant
}: {
  onBackToSearch?: () => void;
  onViewHistory?: (job: JobRunSummary, position: HistoryPosition) => void;
  restorePosition?: HistoryPosition;
  virtualClusterId?: string;
  keyword?: string;
  /** Carries the job whose Logs button was pressed, so the caller does not have
   *  to re-read the session store to find out which one it was. */
  onOpenLogs?: (job: JobRunSummary, preferredLog?: "driver") => void;
  historyActive?: boolean;
  controlNavigation?: boolean;
  onOpenS3?: (uri: string) => void;
  title?: string;
  headerActions?: React.ReactNode;
  collapsed?: boolean;
  highlightId?: string;
  protectSource?: boolean;
  className?: string;
  autoRefresh?: boolean;
  onAutoRefreshChange?: (enabled: boolean) => void;
  refreshCountdown?: number;
  showAutoRefreshControl?: boolean;
  showFindInAws?: boolean;
  searchedJobId?: string;
  findInAwsSignal?: number;
  filterKey?: string;
  historySyncing?: boolean;
  emptyFilterMessage?: string;
  onExpandTimeRange?: () => void;
  submittedOnly?: boolean;
  clusterJobsQuery?: JobRunsQuery;
  historyJobs?: readonly JobRunSummary[];
  submissionJobsQuery?: JobRunsQuery;
  onSubmissionStarted?: () => void;
  onOpenSubmit?: () => void;
  /** When provided, FAILED rows gain an "Analyze" action that sends the job to
      the AI assistant for failure analysis. Optional so the panel's other
      hosts (submit page, dashboard) stay unchanged. */
  onOpenAiAssistant?: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [detailJobId, setDetailJobId] = useState<string>();
  const [drawerSelection, setDrawerSelection] = useState<{ key: string; job: JobRunSummary }>();
  const [drawerWidth, setDrawerWidth] = useState(560);
  const detailTrigger = useRef<HTMLElement>(null);
  const [selectedRowId, setSelectedRowId] = useState<string>();
  const shortcutHintId = useId();
  const [pageAnchor, setPageAnchor] = useState(0);
  const [pageSize, setPageSize] = useState(DEFAULT_JOB_HISTORY_PAGE_SIZE);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [remoteJob, setRemoteJob] = useState<{ scope: string; job: JobRunSummary }>();
  const handledFindInAwsSignal = useRef(0);
  const [remoteLookupPending, setRemoteLookupPending] = useState(false);
  const [remoteLookupError, setRemoteLookupError] = useState<string>();
  const [resubmitPending, setResubmitPending] = useState(false);
  const cancelJob = useCancelJobRun();
  const startJob = useStartJobRun();
  const clusters = useVirtualClusters();
  const activeAccount = useActiveAwsAccount();
  const accountId = activeAccount.data?.id;
  const drawerKey = JSON.stringify([accountId, activeAccount.data?.region, virtualClusterId]);
  const usesDrawer = historyActive !== undefined;
  const drawerJob = historyActive && drawerSelection?.key === drawerKey ? drawerSelection.job : undefined;
  const lookupScope = JSON.stringify([accountId, virtualClusterId, searchedJobId]);
  const currentLookupScope = useRef(lookupScope);
  currentLookupScope.current = lookupScope;
  const setPendingSourceSubmit = useSessionStore((state) => state.setPendingSourceSubmit);
  const setPendingAiAnalyze = useSessionStore((state) => state.setPendingAiAnalyze);
  const setSelectedJobForLogs = useSessionStore((state) => state.setSelectedJobForLogs);

  const submittedKeyword = keyword?.trim() || undefined;
  const useExternalClusterQuery = Boolean(clusterJobsQuery && !submittedOnly);
  const useExternalSubmissionQuery = Boolean(submissionJobsQuery && submittedOnly);
  const internalClusterJobs = useJobRuns(
    virtualClusterId,
    autoRefresh,
    submittedKeyword,
    !submittedOnly && !useExternalClusterQuery
  );
  const internalSubmissionJobs = useSubmissionHistory(
    virtualClusterId,
    autoRefresh,
    submittedOnly && !useExternalSubmissionQuery
  );
  const jobs = submittedOnly
    ? (submissionJobsQuery ?? internalSubmissionJobs)
    : (clusterJobsQuery ?? internalClusterJobs);

  const isSyncingJobs = submittedOnly
    ? jobs.isLoading
    : jobs.isLoading || historySyncing || (clusters.isLoading && virtualClusterId === undefined);

  const allJobs = useMemo(() => {
    const localJobs = jobs.data ?? [];
    if (submittedOnly || remoteJob?.scope !== lookupScope) return localJobs;
    if (localJobs.some((job) => job.id === remoteJob.job.id)) return localJobs;
    return [remoteJob.job, ...localJobs];
  }, [jobs.data, lookupScope, remoteJob, submittedOnly]);

  const pageCount = Math.max(1, Math.ceil(allJobs.length / pageSize));
  // Keep the current position in view when the user selects a different page size.
  const page = Math.min(Math.floor(pageAnchor / pageSize) + 1, pageCount);
  const pageStart = (page - 1) * pageSize;
  const visibleJobs = submittedOnly
    ? allJobs
    : allJobs.slice(pageStart, pageStart + pageSize);
  const drawerIndex = drawerJob ? visibleJobs.findIndex((job) => job.id === drawerJob.id &&
    job.virtualClusterId === drawerJob.virtualClusterId) : -1;
  const rowShortcuts = !submittedOnly && historyActive && !drawerJob && visibleJobs.length > 0;
  const selectedRowIndex = visibleJobs.findIndex((job) => job.id === selectedRowId);
  const drawerNameColumn = "table-cell truncate";
  const drawerStateColumn = "hidden w-28 @[18rem]/job-runs:table-cell";
  const drawerDurationColumn = "hidden w-24 @[30rem]/job-runs:table-cell";
  const tableRows = submittedOnly ? SUBMISSION_HISTORY_LIMIT : pageSize;
  const tableStyle = {
    "--job-header-height": "2rem",
    "--job-row-height": `calc((100cqh - var(--job-header-height)) / ${tableRows})`
  } as CSSProperties;

  useLayoutEffect(() => {
    if (!submittedOnly && viewportRef.current) viewportRef.current.scrollTop = 0;
    setSelectedRowId(undefined);
  }, [accountId, filterKey, keyword, pageSize, pageStart, submittedOnly, virtualClusterId]);

  useLayoutEffect(() => {
    if (highlightId && viewportRef.current) viewportRef.current.scrollTop = 0;
  }, [highlightId]);

  const now = useJobRunClock(!collapsed && visibleJobs.some((job) => job.state === "RUNNING"));
  const averages = useMemo(() => getJobRunDurationAverages(historyJobs ?? []), [historyJobs]);
  const canFindInAws = Boolean(
    !submittedOnly && showFindInAws && searchedJobId && !jobs.isLoading && !jobs.error &&
    allJobs.length === 0 && isLikelyEmrJobRunId(searchedJobId)
  );

  const findJobInAws = async () => {
    if (remoteLookupPending || !searchedJobId || allJobs.length > 0 || !virtualClusterId) {
      if (!virtualClusterId) {
        toast.error("Select a virtual cluster before looking up a job in AWS.");
      }
      return;
    }

    setRemoteLookupPending(true);
    setRemoteLookupError(undefined);
    try {
      const job = await emrService.describeJobRun(searchedJobId, virtualClusterId);
      if (currentLookupScope.current !== lookupScope) return;
      setRemoteJob({ scope: lookupScope, job });
      if (usesDrawer) setDrawerSelection({ key: drawerKey, job });
      else setDetailJobId(job.id);
      setPageAnchor(0);
      void jobs.refetch?.();
      toast.success(t("Found {name}", { name: job.name }));
    } catch (error) {
      if (currentLookupScope.current !== lookupScope) return;
      const message = remoteLookupErrorMessage(error, searchedJobId, virtualClusterId);
      setRemoteLookupError(message);
      toast.error(message);
    } finally {
      if (currentLookupScope.current === lookupScope) setRemoteLookupPending(false);
    }
  };

  useEffect(() => {
    setRemoteLookupPending(false);
    setRemoteLookupError(undefined);
  }, [lookupScope]);

  useEffect(() => {
    if (!findInAwsSignal || findInAwsSignal === handledFindInAwsSignal.current) return;
    handledFindInAwsSignal.current = findInAwsSignal;
    if (canFindInAws) void findJobInAws();
  }, [findInAwsSignal, canFindInAws]);

  useEffect(() => {
    if (allJobs.length > 0 && pageAnchor >= allJobs.length) setPageAnchor(pageStart);
  }, [allJobs.length, pageAnchor, pageStart]);

  const pendingPosition = useRef<HistoryPosition | undefined>(undefined);
  useLayoutEffect(() => {
    pendingPosition.current = undefined;
    setPageAnchor(0);
  }, [drawerKey, filterKey, keyword, submittedOnly]);

  useLayoutEffect(() => {
    if (!restorePosition) return;
    pendingPosition.current = restorePosition;
    setPageSize(restorePosition.pageSize);
    setPageAnchor(restorePosition.pageStart);
  }, [restorePosition]);

  // Wait for both the original query and the requested page before restoring focus.
  useLayoutEffect(() => {
    const position = pendingPosition.current;
    const viewport = viewportRef.current;
    if (!position || !viewport || jobs.isLoading || pageSize !== position.pageSize ||
        pageStart !== Math.min(position.pageStart, (pageCount - 1) * pageSize)) return;
    pendingPosition.current = undefined;
    const index = visibleJobs.findIndex(job => job.id === position.selectedRowId);
    if (index >= 0) {
      setSelectedRowId(position.selectedRowId);
      viewport.querySelectorAll<HTMLTableRowElement>("tbody tr[tabindex]")[index]?.focus({ preventScroll: true });
    }
    viewport.scrollTop = position.scrollTop;
  });

  useEffect(() => {
    setDrawerSelection(undefined);
  }, [drawerKey, historyActive]);

  const openDrawer = (job: JobRunSummary, trigger: HTMLElement) => {
    detailTrigger.current = trigger;
    setSelectedRowId(job.id);
    setDrawerSelection({ key: drawerKey, job });
  };

  const canGoBack = Boolean(historyActive && !drawerJob && onBackToSearch);
  const handleHistoryKey = useEffectEvent((event: KeyboardEvent) => {
    const { key } = event;
    const arrow = key === "ArrowDown" || key === "ArrowUp";
    const back = key === "Backspace" || key === "BrowserBack";
    if (!back && !arrow && key !== "Enter" && key !== "Escape") return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || historyShortcutBlocked(event)) return;

    const target = event.target instanceof Element ? event.target : document.activeElement;
    const fromSearch = target?.matches('input[aria-autocomplete="list"][aria-expanded="false"]');
    if (target?.closest('textarea, select, [contenteditable], input, [role="combobox"]') &&
        !(fromSearch && key === "ArrowDown")) return;
    if (back) {
      if (!canGoBack || target?.closest('[role="textbox"], [role="searchbox"]')) return;
      event.preventDefault();
      if (!event.repeat) onBackToSearch?.();
      return;
    }
    const rows = viewportRef.current?.querySelectorAll<HTMLTableRowElement>("tbody tr[tabindex]");
    if (!rows?.length) return;
    const selected = rows[selectedRowIndex];
    if (controlNavigation && target !== selected) return;

    if (arrow) {
      // Capture before the tab strip can move focus between its triggers.
      event.preventDefault();
      event.stopPropagation();
      const index = fromSearch || !selected ? 0 : selectedRowIndex + (key === "ArrowDown" ? 1 : -1);
      const next = rows[index];
      next?.focus({ preventScroll: true });
      next?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      return;
    }
    if (!selected) return;
    if (key === "Escape") {
      event.preventDefault();
      setSelectedRowId(undefined);
      selected.blur();
      return;
    }
    if (target !== selected && target !== document.body && !target?.matches('[role="tab"][aria-selected="true"]')) return;
    event.preventDefault();
    if (!event.repeat) openDrawer(visibleJobs[selectedRowIndex], selected);
  });

  useEffect(() => {
    if (!rowShortcuts && !canGoBack) return;
    window.addEventListener("keydown", handleHistoryKey, true);
    return () => window.removeEventListener("keydown", handleHistoryKey, true);
  }, [rowShortcuts, canGoBack]);

  const openLogs = (job: JobRunSummary, preferredLog?: "driver") => {
    setSelectedJobForLogs(job.id, job.virtualClusterId);
    onOpenLogs?.(job, preferredLog);
  };

  const analyzeJob = (job: JobRunSummary) => {
    if (!onOpenAiAssistant) return;
    setPendingAiAnalyze({
      jobId: job.id,
      jobName: job.name,
      virtualClusterId: job.virtualClusterId
    });
    onOpenAiAssistant();
  };

  async function handleResubmit(job: JobRunSummary, detail?: AwsDescribedJobRun) {
    if (job.sourceRequest) {
      const templateLabel = job.sourceRequest.templateName?.trim() || job.name;
      startJob.mutate(job.sourceRequest, {
        onSuccess: () => {
          toast.success(t("Rerun · {name}", { name: templateLabel }));
          onSubmissionStarted?.();
        },
        onError: (error) => toast.error(errorMessage(error))
      });
      return;
    }

    if (protectSource && !window.confirm(t("Discard unsaved changes?"))) return;
    setResubmitPending(true);
    try {
      if (detail) {
        const payload = liveDescribeToStartJobPayload(job, detail);
        setDrawerSelection(undefined);
        setPendingSourceSubmit({ payload, virtualClusterId: job.virtualClusterId });
        onOpenSubmit?.();
        return;
      }
      let detailed = job;
      if (!job.describeDetails?.jobDriver) {
        detailed = await emrService.describeJobRun(job.id, job.virtualClusterId, accountId);
      }
      if (!isSparkSubmitDescribe(detailed)) {
        toast.error("Source Rerun currently supports sparkSubmit jobs only.");
        return;
      }
      const payload = describeJobToStartJobPayload(detailed);
      setPendingSourceSubmit({ payload, virtualClusterId: detailed.virtualClusterId });
      onOpenSubmit?.();
    } catch (error) {
      toast.error(formatAppError(error, "Failed to load job for Rerun."));
    } finally {
      setResubmitPending(false);
    }
  }

  return (
    <div className={cn("flex min-h-0 min-w-0 flex-col gap-2", className)}>
      {title || showAutoRefreshControl ? (
        <div className="flex shrink-0 items-center justify-between gap-2">
          {title ? (
            <h2 className="text-sm font-semibold">{title}</h2>
          ) : (
            <span className="text-sm text-muted-foreground">
              {t("{count} jobs", { count: allJobs.length })}
            </span>
          )}
          <div className="ml-auto flex items-center gap-1">
            {showAutoRefreshControl && onAutoRefreshChange ? (
              <JobAutoRefreshToggle
                id="submit-job-auto-refresh"
                autoRefresh={autoRefresh}
                onAutoRefreshChange={onAutoRefreshChange}
                isFetching={jobs.isFetching}
                refreshCountdown={refreshCountdown}
              />
            ) : null}
            {headerActions}
          </div>
        </div>
      ) : null}

      {!collapsed && jobs.isLoading && allJobs.length === 0 ? (
        <p className="shrink-0 text-sm text-muted-foreground">
          {submittedOnly ? t("Loading recent submissions...") : t("Loading job history...")}
        </p>
      ) : null}
      {!collapsed && jobs.error ? (
        <p className="shrink-0 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
          {formatJobHistoryError(jobs.error)}
        </p>
      ) : null}

      <div className={cn("@container/job-runs flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border", collapsed && "hidden")}
        style={drawerJob ? { width: `max(0px, calc(100% - ${drawerWidth}px))` } : undefined}>
        <div ref={viewportRef} className="min-h-0 flex-1 overflow-auto [container-type:size]">
          <Table className="table-fixed bg-card text-table tabular-nums" containerClassName="overflow-visible" style={tableStyle}
            aria-describedby={rowShortcuts ? shortcutHintId : undefined}>
            <TableHeader className="sticky top-0 z-10 bg-muted text-xs">
              <TableRow className="[&>th]:h-(--job-header-height) [&>th]:px-3">
                <TableHead className={drawerJob ? drawerNameColumn : cn(nameColumn, "truncate")}>{t("Job Name")}</TableHead>
                <TableHead className={drawerJob ? drawerStateColumn : cn(stateColumn, "w-36")}>{t("State")}</TableHead>
                <TableHead className={drawerJob ? "hidden" : cn(createdColumn, "w-48")}>{t("Created Time")}</TableHead>
                <TableHead className={drawerJob ? drawerDurationColumn : cn(durationColumn, "w-28")}>{t("Duration")}</TableHead>
                <TableHead className={drawerJob ? "hidden" : "w-48 @[44rem]/job-runs:w-[23rem]"}>
                  {t("Actions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleJobs.map((job, index) => (
                <TableRow
                  key={job.id}
                  data-state={(drawerJob ? drawerIndex === index : rowShortcuts && selectedRowIndex === index) ? "selected" : undefined}
                  tabIndex={rowShortcuts ? (index === Math.max(0, selectedRowIndex) ? 0 : -1) : undefined}
                  onFocus={rowShortcuts ? (event) => {
                    if (event.target === event.currentTarget) setSelectedRowId(job.id);
                  } : undefined}
                  onClick={rowShortcuts ? (event) => {
                    if (!(event.target as Element).closest(rowControlSelector)) {
                      event.currentTarget.focus({ preventScroll: true });
                    }
                  } : undefined}
                  onDoubleClick={rowShortcuts ? (event) => {
                    if (!(event.target as Element).closest(rowControlSelector)) {
                      openDrawer(job, event.currentTarget);
                    }
                  } : undefined}
                  className={cn("group/run h-[max(4.25rem,var(--job-row-height))] @[44rem]/job-runs:h-[max(2rem,var(--job-row-height))] [&>td]:px-3 [&>td]:py-0.5",
                    job.id === highlightId && "bg-primary/10",
                    usesDrawer && "data-[state=selected]:bg-primary/10 data-[state=selected]:text-primary",
                    rowShortcuts && "scroll-mt-(--job-header-height) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary",
                    drawerJob && "h-[max(2rem,var(--job-row-height))]")}
                >
                  <TableCell className={drawerJob ? drawerNameColumn : nameColumn}>
                    <div className="flex items-center gap-1">
                      <div className="min-w-0 truncate font-medium" title={job.name}>{job.name}</div>
                      {onViewHistory && !drawerJob && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          title={t("View run history for {name}", { name: job.name })}
                          aria-label={t("View run history for {name}", { name: job.name })}
                          className="size-7 shrink-0 text-muted-foreground opacity-0 transition-opacity duration-[120ms] group-hover/run:opacity-100 group-data-[state=selected]/run:opacity-100 focus-visible:opacity-100 hover:bg-primary/10 hover:text-primary motion-reduce:transition-none"
                          onClick={() => onViewHistory(job, {
                            pageStart, pageSize, selectedRowId: job.id, scrollTop: viewportRef.current?.scrollTop ?? 0
                          })}
                        >
                          <Search className="size-3.5" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className={drawerJob ? drawerStateColumn : stateColumn}>
                    <JobStateLabel state={job.state} />
                  </TableCell>
                  <TableCell className={drawerJob ? "hidden" : cn(createdColumn, "truncate")}>{new Date(job.createdAt).toLocaleString(localeTag(locale))}</TableCell>
                  <TableCell className={drawerJob ? drawerDurationColumn : durationColumn}>
                    <JobRunDuration job={job} now={now} average={averages.get(jobRunDurationGroup(job))} />
                  </TableCell>
                  <TableCell aria-label={job.name} className={drawerJob ? "hidden" : undefined}>
                    <div className="flex flex-wrap items-center gap-1 [&>button]:text-table [&>button]:h-7 [&>button]:gap-1 [&>button]:px-2 [&_svg]:size-4">
                      {usesDrawer ? (
                        <Button variant="ghost" size="sm" aria-label={t("Job details")} aria-haspopup="dialog"
                          onClick={(event) => openDrawer(job, event.currentTarget)}>
                          <ZoomIn data-icon="inline-start" />{t("Detail")}
                        </Button>
                      ) : <JobDetailAction
                        job={job}
                        averageDuration={averages.get(jobRunDurationGroup(job))}
                        open={detailJobId === job.id}
                        onOpenChange={(open) => setDetailJobId(open ? job.id : undefined)}
                      />}
                      <Button variant="ghost" size="sm" onClick={() => openLogs(job)}>
                        <FileText data-icon="inline-start" />{t("Logs")}
                      </Button>
                      {job.state === "FAILED" && onOpenAiAssistant ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => analyzeJob(job)}
                        >
                          <Sparkles data-icon="inline-start" />
                          {t("Analyze")}
                        </Button>
                      ) : null}
                      {job.state === "RUNNING" ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={cancelJob.isPending}
                          onClick={() =>
                            cancelJob.mutate(
                              { id: job.id, virtualClusterId: job.virtualClusterId },
                              {
                                onSuccess: () => toast.success(t("Kill requested.")),
                                onError: (error) => toast.error(errorMessage(error))
                              }
                            )
                          }
                        >
                          <Skull data-icon="inline-start" />
                          {t("Kill")}
                        </Button>
                      ) : null}
                      {(job.state === "FAILED" || job.state === "CANCELLED") ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={startJob.isPending || resubmitPending}
                          onClick={() => {
                            void handleResubmit(job);
                          }}
                        >
                          <Play data-icon="inline-start" />
                          {t("Rerun")}
                        </Button>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
              {allJobs.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-12 text-center text-muted-foreground">
                    <div className="flex flex-col items-center gap-3">
                      <span>
                        {emptyJobsMessage({
                          submittedKeyword,
                          effectiveVirtualClusterId: virtualClusterId,
                          isSyncingJobs,
                          autoRefresh,
                          submittedOnly,
                          emptyFilterMessage,
                          t
                        })}
                      </span>
                      {canFindInAws ? (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={remoteLookupPending}
                          onClick={() => void findJobInAws()}
                        >
                          <Search data-icon="inline-start" />
                          {remoteLookupPending ? t("Finding...") : t("Find in AWS")}
                        </Button>
                      ) : null}
                      {!isSyncingJobs && !jobs.error && virtualClusterId && onExpandTimeRange ? (
                        <Button type="button" variant="outline" onClick={onExpandTimeRange}>
                          {t("Expand to 7 days")}
                        </Button>
                      ) : null}
                      {remoteLookupError ? (
                        <span className="max-w-md text-sm text-destructive">{remoteLookupError}</span>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </div>
        {!submittedOnly ? (
          <nav
            aria-label={t("Job history pagination")}
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-3 py-1.5"
          >
            <p className="text-sm tabular-nums text-muted-foreground" aria-live="polite">
              {t("Page {page} of {pageCount}", { page, pageCount })}
            </p>
            {rowShortcuts || canGoBack ? (
              <p id={shortcutHintId} className="hidden @[46rem]/job-runs:flex items-center gap-3 whitespace-nowrap text-xs text-muted-foreground [&_kbd]:rounded [&_kbd]:border [&_kbd]:bg-muted/50 [&_kbd]:px-1">
                {rowShortcuts && <>
                  <span><kbd>↑</kbd><kbd>↓</kbd> {t("Select job")}</span>
                  <span><kbd>Enter</kbd> {t("View details")}</span>
                </>}
                {canGoBack && <span><kbd>Backspace</kbd> {t("Previous search")}</span>}
                <span className={canGoBack ? "hidden @[70rem]/job-runs:inline" : "hidden @[58rem]/job-runs:inline"}>
                  {controlNavigation ? <><kbd>F6</kbd> {t("Exit control navigation")}</> :
                    <><kbd>Tab</kbd> / <kbd>⇧Tab</kbd> {t("Switch tabs")}</>}
                </span>
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted-foreground">{t("Rows per page")}</span>
              <Select value={String(pageSize)} onValueChange={(value) => setPageSize(Number(value))}>
                <SelectTrigger aria-label={t("Rows per page")} className="h-8 w-auto gap-2 px-2 py-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end">
                  {JOB_HISTORY_PAGE_SIZE_OPTIONS.map((size) => (
                    <SelectItem key={size} value={String(size)}>{size}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                size="sm"
                className="h-8"
                disabled={page === 1}
                onClick={() => setPageAnchor(pageStart - pageSize)}
              >
                {t("Previous")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-8"
                disabled={page === pageCount}
                onClick={() => setPageAnchor(pageStart + pageSize)}
              >
                {t("Next")}
              </Button>
            </div>
          </nav>
        ) : null}
      </div>
      {drawerJob ? (
        <JobDetailsDrawer
          job={drawerJob}
          width={drawerWidth}
          onResize={(width) => setDrawerWidth(Math.min(720, Math.max(480, width)))}
          onClose={() => setDrawerSelection(undefined)}
          onRestoreFocus={() => detailTrigger.current?.focus()}
          index={drawerIndex}
          count={visibleJobs.length}
          onStep={(direction) => {
            const job = visibleJobs[drawerIndex + direction];
            if (job) setDrawerSelection({ key: drawerKey, job });
          }}
          onOpenLogs={onOpenLogs ? openLogs : undefined}
          onAnalyze={onOpenAiAssistant ? analyzeJob : undefined}
          onRerun={onOpenSubmit ? (job, detail) => { void handleResubmit(job, detail); } : undefined}
          rerunPending={startJob.isPending || resubmitPending}
          onOpenS3={onOpenS3}
        />
      ) : null}
    </div>
  );
}

function errorMessage(error: unknown) {
  return formatAppError(error, "Job operation failed.");
}

function remoteLookupErrorMessage(error: unknown, jobId: string, virtualClusterId: string) {
  const appError = error as { kind?: string; message?: string; code?: string; service?: string };
  const rawMessage = appError.message ?? "";
  if (
    appError.kind === "aws" &&
    (/service error/i.test(rawMessage) || /not.?found/i.test(rawMessage) || /resource.*not.*found/i.test(rawMessage))
  ) {
    return `Job ${jobId} was not found in AWS EMR for virtual cluster ${virtualClusterId}. Check the Job ID and selected Virtual Cluster.`;
  }
  return errorMessage(error);
}

function emptyJobsMessage({
  submittedKeyword,
  effectiveVirtualClusterId,
  isSyncingJobs,
  autoRefresh,
  submittedOnly = false,
  emptyFilterMessage,
  t
}: {
  submittedKeyword?: string;
  effectiveVirtualClusterId?: string;
  isSyncingJobs: boolean;
  autoRefresh: boolean;
  submittedOnly?: boolean;
  emptyFilterMessage?: string;
  /** Threaded in because this helper is not a component and cannot call hooks. */
  t: Translator;
}) {
  if (isSyncingJobs) {
    return submittedOnly
      ? t("Loading recent submissions...")
      : autoRefresh
        ? t("Syncing job runs from AWS. Auto refresh is enabled.")
        : t("Loading job runs from AWS...");
  }
  if (!effectiveVirtualClusterId) {
    return submittedOnly
      ? t("Select a virtual cluster to see jobs submitted from this app.")
      : t("Select a virtual cluster to sync job runs from AWS.");
  }
  if (submittedOnly) {
    return autoRefresh
      ? t("No jobs submitted from this app yet. Auto refresh is enabled.")
      : t("No jobs submitted from this app for the selected virtual cluster.");
  }
  if (submittedKeyword || emptyFilterMessage) {
    return emptyFilterMessage ?? t("No jobs match the current filters.");
  }
  return autoRefresh
    ? t("No job runs found yet. Auto refresh will keep checking AWS.")
    : t("No job runs found for the selected virtual cluster.");
}
