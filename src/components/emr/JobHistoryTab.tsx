import { useEffect, useMemo, useRef, useState } from "react";
import { JobAutoRefreshToggle } from "@/components/emr/JobAutoRefreshToggle";
import {
  activeStates, historyFilterStates, JobHistoryStatusFilter, JobHistoryTimeFilter,
  type HistoryStatus, type HistoryTimeRange
} from "@/components/emr/JobHistoryFilters";
import { JobRunsPanel } from "@/components/emr/JobRunsPanel";
import { VirtualClusterSelect, useEffectiveVirtualClusterId } from "@/components/emr/VirtualClusterSelect";
import { RecentSearchInput, type RecentSearchInputHandle } from "@/components/search/RecentSearchInput";
import { useActiveAwsAccount } from "@/hooks/useAwsSettings";
import { useJobRuns } from "@/hooks/useEmr";
import { useJobHistoryAutoRefresh } from "@/hooks/useJobHistoryAutoRefresh";
import { useT } from "@/i18n";
import { formatModShortcut, isFocusSearchKey } from "@/lib/keyboardShortcut";
import { jobGroupName, jobTitleKey } from "@/services/aiAnalyzeJob";
import { isLikelyEmrJobRunId, normalizeEmrJobRunId } from "@/services/emrJobId";
import { JOB_HISTORY_REFRESH_INTERVAL_SECONDS } from "@/services/jobHistoryConstants";
import type { FailedJobHistoryIntent } from "@/services/jobRunStats";
import {
  readJobHistorySearchHistory,
  rememberJobHistorySearch
} from "@/services/jobHistorySearchHistory";
import type { JobHistoryFilter, JobRunSummary } from "@/types/domain";

/**
 * The Job History tab: the job list as it was before logs moved in beside it.
 *
 * The only thing the tab treatment changed is Mod+F. The search box and every
 * open log tab's find bar listen on `window`, so an ungated handler here would
 * steal the shortcut from a log tab — ⌘F would jump to a search field the user
 * cannot even see.
 */
export function JobHistoryTab({
  active,
  controlNavigation,
  initialFailureQuery,
  onOpenLogs,
  onOpenS3,
  onOpenSubmit,
  onOpenAiAssistant
}: {
  active: boolean;
  controlNavigation: boolean;
  initialFailureQuery?: FailedJobHistoryIntent;
  /** Opens (or focuses) a tab for the job whose Logs button was pressed. */
  onOpenLogs?: (job: JobRunSummary, preferredLog?: "driver") => void;
  onOpenS3?: (uri: string) => void;
  onOpenSubmit?: () => void;
  onOpenAiAssistant?: () => void;
}) {
  const t = useT();
  const effectiveVirtualClusterId = useEffectiveVirtualClusterId();
  const activeAccount = useActiveAwsAccount();
  const accountId = activeAccount.data?.id;
  const [groupQuery, setGroupQuery] = useState(initialFailureQuery);
  const [searchInput, setSearchInput] = useState(initialFailureQuery?.name ?? "");
  const [submittedSearch, setSubmittedSearch] = useState("");
  const [status, setStatus] = useState<HistoryStatus>(initialFailureQuery ? "failed" : "all");
  const [timeRange, setTimeRange] = useState<HistoryTimeRange>(() => initialFailureQuery ? {
    from: new Date(initialFailureQuery.window.from).toISOString(),
    to: new Date(initialFailureQuery.window.to).toISOString()
  } : { hours: 24 });
  const [findInAwsSignal, setFindInAwsSignal] = useState(0);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const searchInputRef = useRef<RecentSearchInputHandle>(null);
  const activeGroup = groupQuery?.accountId === accountId && groupQuery?.virtualClusterId === effectiveVirtualClusterId
    ? groupQuery
    : undefined;
  const submittedKeyword = submittedSearch.trim() || undefined;
  const exactId = submittedKeyword && isLikelyEmrJobRunId(submittedKeyword) ? submittedKeyword : undefined;
  const historyFilter = useMemo<JobHistoryFilter>(() => {
    return {
      exactId,
      ...("hours" in timeRange ? { createdWithinHours: timeRange.hours } : {
        createdAfter: new Date(timeRange.from).toISOString(),
        createdBefore: new Date(timeRange.to).toISOString()
      })
    };
  }, [exactId, timeRange]);
  const { autoRefresh, setAutoRefresh, refreshCountdown, setRefreshCountdown } = useJobHistoryAutoRefresh();
  const history = useJobRuns(effectiveVirtualClusterId, autoRefresh, undefined);
  const jobs = useJobRuns(effectiveVirtualClusterId, autoRefresh, submittedKeyword, true, undefined, historyFilter);
  const matchingJobs = useMemo(() => {
    if (!activeGroup) return jobs.data;
    // Apply the ranking's grouping rule to all matching runs before pagination.
    const groupKey = jobTitleKey(activeGroup.name);
    return jobs.data?.filter((job) => jobTitleKey(jobGroupName(job.name, job.id)) === groupKey);
  }, [activeGroup, jobs.data]);
  const exactSearch = Boolean(exactId && (!jobs.data?.length || jobs.data.some((job) => job.id === exactId)));

  // Both counters and the selected state use the same local snapshot, before pagination.
  const counts = useMemo(() => {
    if (!matchingJobs || exactSearch) return undefined;
    let active = 0;
    let failed = 0;
    for (const job of matchingJobs) {
      if (activeStates.includes(job.state)) active++;
      if (job.state === "FAILED") failed++;
    }
    return { active, failed };
  }, [matchingJobs, exactSearch]);
  const filteredJobs = useMemo(() => {
    const states = historyFilterStates(status);
    if (exactSearch || !states) return matchingJobs;
    return matchingJobs?.filter((job) => states.includes(job.state));
  }, [matchingJobs, exactSearch, status]);

  useEffect(() => {
    if (!accountId) {
      setRecentSearches([]);
      return;
    }
    setRecentSearches(activeGroup
      ? rememberJobHistorySearch(accountId, activeGroup.name)
      : readJobHistorySearchHistory(accountId));
  }, [accountId, activeGroup]);

  useEffect(() => {
    if (groupQuery && accountId && effectiveVirtualClusterId && !activeGroup) {
      setGroupQuery(undefined);
      setSearchInput("");
    }
  }, [accountId, activeGroup, effectiveVirtualClusterId, groupQuery]);

  useEffect(() => {
    if (!autoRefresh) return;
    setRefreshCountdown(JOB_HISTORY_REFRESH_INTERVAL_SECONDS);
  }, [autoRefresh, jobs.dataUpdatedAt, setRefreshCountdown]);

  useEffect(() => {
    if (!active) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isFocusSearchKey(event)) return;
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [active]);

  const submitLocalSearch = (rawQuery: string) => {
    const original = rawQuery.trim();
    if (original && accountId) {
      setRecentSearches(rememberJobHistorySearch(accountId, original));
    }
    if (activeGroup && jobTitleKey(original) === jobTitleKey(activeGroup.name)) return;
    setGroupQuery(undefined);
    const normalized = isLikelyEmrJobRunId(original) ? normalizeEmrJobRunId(original) : original;
    if (
      normalized === submittedSearch.trim() &&
      normalized &&
      isLikelyEmrJobRunId(normalized) &&
      !jobs.isLoading &&
      (jobs.data ?? []).length === 0
    ) {
      setFindInAwsSignal((value) => value + 1);
      return;
    }
    setSubmittedSearch(normalized);
  };

  const emptyMessage = status === "failed" && "hours" in timeRange && timeRange.hours === 24 && !submittedKeyword
    ? t("No failed jobs in the last 24 hours.")
    : t("No jobs match the current filters.");

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      <div className="flex min-w-0 shrink-0 items-center gap-2">
        <JobHistoryStatusFilter status={status} counts={counts} onChange={setStatus} />
        <JobHistoryTimeFilter range={timeRange} onChange={setTimeRange} />
        <RecentSearchInput
          ref={searchInputRef}
          className="@container min-w-0 flex-1 text-xs [&_kbd]:@max-[231px]:hidden"
          inputClassName="pl-8 pr-2 text-table @[231px]:pr-12"
          shortcutHint={formatModShortcut("F")}
          value={searchInput}
          onChange={(value) => {
            setSearchInput(value);
            if (!value.trim()) {
              setSubmittedSearch("");
              setGroupQuery(undefined);
            }
          }}
          onSubmit={submitLocalSearch}
          recentSearches={recentSearches}
          placeholder={t("Search job names or IDs")}
          listLabel={t("Recent job searches")}
        />
        <JobAutoRefreshToggle
          id="job-history-auto-refresh"
          autoRefresh={autoRefresh}
          onAutoRefreshChange={setAutoRefresh}
          isFetching={history.isFetching || jobs.isFetching}
          refreshCountdown={refreshCountdown}
        />
        <VirtualClusterSelect className="h-9 w-28 shrink-0 text-table [&>span]:truncate" />
      </div>
      {exactSearch ? (
        <p className="shrink-0 text-xs text-muted-foreground">{t("Exact ID search includes all states and creation times.")}</p>
      ) : null}

      <JobRunsPanel
        className="flex-1"
        historyActive={active}
        controlNavigation={controlNavigation}
        onOpenS3={onOpenS3}
        virtualClusterId={effectiveVirtualClusterId}
        keyword={submittedKeyword}
        autoRefresh={autoRefresh}
        onOpenLogs={onOpenLogs}
        onOpenSubmit={onOpenSubmit}
        onOpenAiAssistant={onOpenAiAssistant}
        showFindInAws
        searchedJobId={exactId}
        findInAwsSignal={findInAwsSignal}
        filterKey={JSON.stringify([historyFilter, status, activeGroup?.name])}
        historySyncing={history.isFetching && !exactSearch}
        emptyFilterMessage={emptyMessage}
        onExpandTimeRange={!exactSearch && "hours" in timeRange && timeRange.hours < 168
          ? () => setTimeRange({ hours: 168 })
          : undefined}
        clusterJobsQuery={jobs.data && filteredJobs ? { ...jobs, data: filteredJobs } : jobs}
        historyJobs={history.data}
      />
    </div>
  );
}
