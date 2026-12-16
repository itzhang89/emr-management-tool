import { create } from "zustand";
import type { DbAnalyzeIntent } from "@/services/aiAnalyzeDb";
import type { JobAnalyzeIntent } from "@/services/aiAnalyzeJob";
import type { StartJobPayloadJson } from "@/services/startJobPayload";
import type { StartJobRunRequest } from "@/types/domain";

/** A failed job the user asked the AI assistant to analyze from Job History. */
export type PendingAiAnalyze = JobAnalyzeIntent;

interface SessionState {
  region: string;
  selectedVirtualClusterId?: string;
  virtualClusterScope?: string;
  selectedJobId?: string;
  selectedJobVirtualClusterId?: string;
  selectedS3Bucket?: string;
  selectedS3Prefix?: string;
  clonedJobRequest?: StartJobRunRequest;
  pendingSourceSubmit?: { payload: StartJobPayloadJson; virtualClusterId: string };
  pendingAiAnalyze?: PendingAiAnalyze;
  /** DBHub workspace → Chat: analyze with a user instruction. */
  pendingDbAnalyze?: DbAnalyzeIntent;
  setRegion: (region: string) => void;
  setSelectedVirtualClusterId: (id?: string, scope?: string) => void;
  setSelectedJobId: (id?: string) => void;
  setSelectedJobForLogs: (jobId: string, virtualClusterId?: string) => void;
  setSelectedS3Location: (bucket: string, prefix?: string) => void;
  setClonedJobRequest: (request?: StartJobRunRequest) => void;
  setPendingSourceSubmit: (value?: { payload: StartJobPayloadJson; virtualClusterId: string }) => void;
  setPendingAiAnalyze: (value?: PendingAiAnalyze) => void;
  setPendingDbAnalyze: (value?: DbAnalyzeIntent) => void;
  resetAccountScopedSession: () => void;
}

export const useSessionStore = create<SessionState>((set) => ({
  region: "us-east-1",
  selectedVirtualClusterId: undefined,
  selectedJobId: undefined,
  selectedJobVirtualClusterId: undefined,
  selectedS3Bucket: undefined,
  selectedS3Prefix: undefined,
  clonedJobRequest: undefined,
  pendingSourceSubmit: undefined,
  setRegion: (region) => set({ region }),
  setSelectedVirtualClusterId: (selectedVirtualClusterId, virtualClusterScope) => set({ selectedVirtualClusterId, virtualClusterScope }),
  setSelectedJobId: (selectedJobId) => set({ selectedJobId }),
  setSelectedJobForLogs: (selectedJobId, selectedJobVirtualClusterId) =>
    set({
      selectedJobId,
      selectedJobVirtualClusterId,
      selectedS3Bucket: undefined,
      selectedS3Prefix: undefined
    }),
  setSelectedS3Location: (selectedS3Bucket, selectedS3Prefix) =>
    set({ selectedS3Bucket, selectedS3Prefix }),
  setClonedJobRequest: (clonedJobRequest) => set({ clonedJobRequest }),
  setPendingSourceSubmit: (pendingSourceSubmit) => set({ pendingSourceSubmit }),
  setPendingAiAnalyze: (pendingAiAnalyze) => set({ pendingAiAnalyze }),
  setPendingDbAnalyze: (pendingDbAnalyze) => set({ pendingDbAnalyze }),
  resetAccountScopedSession: () =>
    set({
      selectedVirtualClusterId: undefined,
      virtualClusterScope: undefined,
      selectedJobId: undefined,
      selectedJobVirtualClusterId: undefined,
      selectedS3Bucket: undefined,
      selectedS3Prefix: undefined,
      clonedJobRequest: undefined,
      pendingSourceSubmit: undefined,
      pendingAiAnalyze: undefined,
      pendingDbAnalyze: undefined
    })
}));
