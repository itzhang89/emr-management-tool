import type { JobHistoryFilter, ListVirtualClustersRequest, StartJobRunRequest } from "@/types/domain";
import { tauriClient } from "./tauriClient";

export const emrService = {
  listVirtualClusters: (request: ListVirtualClustersRequest = {}) => tauriClient.listVirtualClusters(request),
  listJobRuns: (
    virtualClusterId?: string,
    accountId?: string,
    keyword?: string,
    createdAfterDays?: number,
    historyFilter?: JobHistoryFilter
  ) => tauriClient.listJobRuns({ virtualClusterId, accountId, keyword, createdAfterDays, historyFilter }),
  listDashboardJobRuns: (accountId: string, virtualClusterId: string, createdAfter: string) =>
    tauriClient.listDashboardJobRuns({ accountId, virtualClusterId, createdAfter }),
  syncJobRuns: (virtualClusterId: string, accountId?: string, createdAfterDays?: number) =>
    tauriClient.syncJobRuns({ virtualClusterId, accountId, createdAfterDays }),
  listSubmissionHistory: (virtualClusterId?: string, accountId?: string) =>
    tauriClient.listSubmissionHistory({ virtualClusterId, accountId }),
  describeJobRun: (id: string, virtualClusterId: string, accountId?: string) =>
    tauriClient.describeJobRun({ id, virtualClusterId, accountId }),
  describeJobRunLive: (id: string, virtualClusterId: string, accountId: string) =>
    tauriClient.describeJobRunLive({ id, virtualClusterId, accountId }),
  downloadJobRunJson: (id: string, virtualClusterId: string, accountId: string) =>
    tauriClient.downloadJobRunJson({ id, virtualClusterId, accountId }),
  getJobLogConfiguration: (id: string, virtualClusterId: string, accountId: string) =>
    tauriClient.getJobLogConfiguration({ id, virtualClusterId, accountId }),
  startJobRun: (request: StartJobRunRequest) => tauriClient.startJobRun(request),
  cancelJobRun: (id: string, virtualClusterId: string, accountId?: string) =>
    tauriClient.cancelJobRun({ id, virtualClusterId, accountId })
};
