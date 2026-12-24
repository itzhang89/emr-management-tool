import { isInFlightJobState } from "@/services/jobRunState";
import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { skipToken, useMutation, useQuery, useQueryClient, type QueryClient, type UseQueryResult } from "@tanstack/react-query";
import type { AwsDescribedJobRun, JobHistoryFilter, JobRunSummary, ListVirtualClustersRequest, StartJobRunRequest } from "@/types/domain";
import { isTauriRuntime } from "@/lib/tauriRuntime";
import { useActiveAwsAccount } from "@/hooks/useAwsSettings";
import { emrService } from "@/services/emrService";
import { SUBMISSION_HISTORY_LIMIT } from "@/services/jobHistoryConstants";

function useActiveAccountId() {
  const activeAccount = useActiveAwsAccount();
  return activeAccount.data?.id;
}

export function useVirtualClusters(request: ListVirtualClustersRequest = {}) {
  const activeAccount = useActiveAwsAccount();
  const accountId = activeAccount.data?.id;
  const region = activeAccount.data?.region;

  return useQuery({
    queryKey: ["virtual-clusters", accountId ?? request.accountId, region, request.nextToken],
    queryFn: () => emrService.listVirtualClusters({ ...request, accountId: request.accountId ?? accountId }),
    enabled: Boolean(accountId ?? request.accountId)
  });
}

export function useJobRuns(
  virtualClusterId?: string,
  autoRefresh = false,
  keyword?: string,
  enabled = true,
  createdAfterDays?: number,
  historyFilter?: JobHistoryFilter
) {
  const activeAccount = useActiveAwsAccount();
  const accountId = activeAccount.data?.id;
  const region = activeAccount.data?.region;
  const normalizedVirtualClusterId = virtualClusterId?.trim() || undefined;
  const normalizedKeyword = keyword?.trim() || undefined;

  const query = useQuery({
    queryKey: ["job-runs", accountId, normalizedVirtualClusterId, normalizedKeyword, createdAfterDays, region, historyFilter],
    queryFn: () =>
      emrService.listJobRuns(normalizedVirtualClusterId, accountId, normalizedKeyword, createdAfterDays, historyFilter),
    enabled: enabled && Boolean(accountId && normalizedVirtualClusterId),
    staleTime: autoRefresh ? 0 : undefined,
    structuralSharing: !autoRefresh,
    // AWS synchronization is owned by the application scheduler.
    refetchInterval: false
  });
  useJobRunCacheUpdates(accountId, region, normalizedVirtualClusterId, enabled);
  return query;
}

export function useDashboardJobRuns(virtualClusterId: string | undefined, createdAfter: string) {
  const { data: account } = useActiveAwsAccount();
  const accountId = account?.id;
  const region = account?.region;
  const enabled = Boolean(accountId && virtualClusterId);
  const query = useQuery({
    queryKey: ["job-runs", accountId, virtualClusterId, "dashboard", region, createdAfter],
    queryFn: accountId && virtualClusterId
      ? () => emrService.listDashboardJobRuns(accountId, virtualClusterId, createdAfter)
      : skipToken,
    enabled,
    staleTime: 0,
    placeholderData: (previous, previousQuery) => {
      const key = previousQuery?.queryKey;
      return key && key[1] === accountId && key[2] === virtualClusterId && key[4] === region
        ? previous
        : undefined;
    }
  });
  useJobRunCacheUpdates(accountId, region, virtualClusterId, enabled, 450);
  return query;
}

function useJobRunCacheUpdates(
  accountId: string | undefined,
  region: string | undefined,
  virtualClusterId: string | undefined,
  enabled: boolean,
  delay = 150
) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled || !accountId || !virtualClusterId || !isTauriRuntime()) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const subscription = listen<{ accountId: string; region: string; virtualClusterId: string }>(
      "job-runs-changed",
      ({ payload }) => {
        if (
          cancelled ||
          payload.accountId !== accountId ||
          payload.region !== region ||
          payload.virtualClusterId !== virtualClusterId ||
          timer
        ) return;
        timer = setTimeout(() => {
          timer = undefined;
          void queryClient.invalidateQueries({
            queryKey: ["job-runs", accountId, virtualClusterId]
          });
        }, delay);
      }
    ).catch(() => undefined);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      void subscription.then((unlisten) => unlisten?.());
    };
  }, [accountId, delay, enabled, virtualClusterId, queryClient, region]);
}

function submissionKey(accountId?: string, region?: string, cluster?: string) {
  return ["submission-history", accountId, region, cluster];
}

export function useSubmissionHistory(virtualClusterId?: string, enabled = true) {
  const { data: account } = useActiveAwsAccount();
  const cluster = virtualClusterId?.trim();
  return useQuery({
    queryKey: submissionKey(account?.id, account?.region, cluster),
    queryFn: () => emrService.listSubmissionHistory(cluster, account?.id),
    enabled: enabled && Boolean(account && cluster),
    refetchOnMount: "always",
    refetchOnWindowFocus: false
  });
}

// All three commands persist before returning. A concurrent SQLite snapshot may predate that write.
export function updateSubmission(client: QueryClient, job: JobRunSummary, insert = false) {
  const key = submissionKey(job.accountId, job.region, job.virtualClusterId);
  const reading = client.isFetching({ queryKey: key }) > 0;
  if (reading) void client.cancelQueries({ queryKey: key });
  client.setQueryData<JobRunSummary[]>(key, (rows) => {
    const current = rows?.find((row) => row.id === job.id);
    if (!current && !insert) return undefined;
    if (current && (!isInFlightJobState(current.state) ||
      (current.state === "CANCEL_PENDING" && isInFlightJobState(job.state) && job.state !== current.state))) return rows;
    if (insert) return [job, ...(rows ?? []).filter((row) => row.id !== job.id)].slice(0, SUBMISSION_HISTORY_LIMIT);
    return rows?.map((row) => row.id === job.id ? job : row);
  });
  if (reading) void client.invalidateQueries({ queryKey: key });
}

export function useDescribeJobRun(id?: string, virtualClusterId?: string) {
  const { data: account } = useActiveAwsAccount();

  const query = useQuery({
    queryKey: ["job-run-live", account?.id, account?.region, id, virtualClusterId],
    queryFn: account && id && virtualClusterId
      ? async () => {
          const response = await emrService.describeJobRunJson(id, virtualClusterId, account.id);
          const { jobRun } = JSON.parse(response) as { jobRun: AwsDescribedJobRun };
          if (!jobRun || typeof jobRun !== "object" || Array.isArray(jobRun)) {
            throw new Error("AWS did not return a job run.");
          }
          return { jobRun, response };
        }
      : skipToken,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  });
  return { ...query, data: query.data?.jobRun, rawJson: query.data?.response };
}

export function useJobLogConfiguration(id?: string, virtualClusterId?: string, active = true) {
  const { data: account } = useActiveAwsAccount();

  return useQuery({
    queryKey: ["job-log-configuration", account?.id, account?.region, id, virtualClusterId],
    queryFn: active && account && id && virtualClusterId
      ? () => emrService.getJobLogConfiguration(id, virtualClusterId, account.id)
      : skipToken,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  });
}

export function useStartJobRun() {
  const accountId = useActiveAccountId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (request: StartJobRunRequest) =>
      emrService.startJobRun({ ...request, accountId: request.accountId ?? accountId }),
    onSuccess: (job) => {
      updateSubmission(queryClient, job, true);
      void queryClient.invalidateQueries({ queryKey: ["job-runs", job.accountId] });
    }
  });
}

export function useCancelJobRun() {
  const accountId = useActiveAccountId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, virtualClusterId }: { id: string; virtualClusterId: string }) =>
      emrService.cancelJobRun(id, virtualClusterId, accountId),
    onSuccess: (job) => {
      updateSubmission(queryClient, job);
      void queryClient.invalidateQueries({ queryKey: ["job-runs", job.accountId] });
    }
  });
}

export type JobRunsQuery = UseQueryResult<JobRunSummary[]>;
