export type S3TransferOperation = "move" | "rename" | "copy";

export interface S3TransferLocation {
  bucket: string;
  key: string;
}

export interface S3TransferRequest {
  accountId: string;
  operation: S3TransferOperation;
  source: S3TransferLocation;
  targetBucket: string;
  parentPrefix: string;
  name?: string;
  keepBoth?: boolean;
  detailedVerification?: boolean;
}

export interface S3TransferDestination {
  target: S3TransferLocation;
  occupied: boolean;
}

export interface S3TransferReview {
  id: string;
  owner: string;
  operation: S3TransferOperation;
  source: S3TransferLocation;
  target: S3TransferLocation;
  sourceRegion: string;
  targetRegion: string;
  exampleSource: string;
  exampleTarget: string;
  total: number;
  bytes: number;
  streamBytes: number | null;
  verification: "quick" | "detailed";
  settings: {
    versioning: string | null;
    objectLock: string | null;
    policy: string | null;
    acl: string | null;
    publicAccess: boolean | null;
    ownership: string | null;
    encryption: { algorithm: string; key?: string } | null;
  };
  sourceVersioning: string | null;
  weakerEncryption: boolean;
  kms: boolean;
  archiveRestore: boolean;
}

export type S3TransferPhase = "waitingObject" | "completedWithSkips" | "inspecting" | "verifying" | "waitingEncryption" | "encryptionUnknown" | "copying" | "deleting" | "cleaning" | "paused" | "failed" | "completed" | "cleaned" | "cleanupInterrupted" | "cleanupFailed";
export type S3TransferAction = "start" | "resume" | "cancel" | "cleanup" | "approveEncryption" | "resolveObject";

export interface S3TransferJob {
  accountId: string;
  id: string;
}

export interface S3TransferStatus {
  review: S3TransferReview;
  phase: S3TransferPhase;
  committed: boolean;
  error: string | null;
  checked: number;
  copied: number;
  verified: number;
  deleted: number;
  skipped: number;
  problem: S3TransferProblem | null;
}

export interface S3TransferIssue {
  key: string;
  error: string | null;
}

export interface S3TransferProblem {
  id: string;
  source: string;
  target: string;
  message: string;
  destination: { snapshot: { size: number }; version?: string } | null;
}

export interface S3TransferResolution {
  problemId: string;
  decision: "skip" | "overwrite" | "retry";
  applyToRemaining: boolean;
}
