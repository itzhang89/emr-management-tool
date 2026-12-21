import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ListChecks, LoaderCircle } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { formatBytes } from "./s3Format";
import { useT } from "@/i18n";
import { formatAppError } from "@/services/appErrorMessage";
import { tauriClient } from "@/services/tauriClient";
import type { S3TransferAction, S3TransferOperation, S3TransferPhase, S3TransferStatus, S3TransferResolution } from "@/types/s3Transfer";

const phases: Record<S3TransferPhase, string> = {
  inspecting: "Checking S3 objects",
  waitingObject: "Object decision required",
  completedWithSkips: "Completed with skipped objects",
  verifying: "Verifying destination objects",
  waitingEncryption: "Destination encryption needs confirmation",
  encryptionUnknown: "Destination encryption is unknown",
  copying: "Copying and verifying",
  deleting: "Deleting verified sources",
  cleaning: "Cleaning up copies",
  paused: "Paused",
  failed: "Failed",
  completed: "Completed",
  cleaned: "Copies cleaned up",
  cleanupInterrupted: "Cleanup interrupted",
  cleanupFailed: "Cleanup failed"
};

const operations: Record<S3TransferOperation, string> = {
  move: "Move folder",
  rename: "Rename folder",
  copy: "Copy file"
};

function running(phase: S3TransferPhase) {
  return phase === "inspecting" || phase === "copying" || phase === "verifying" || phase === "deleting" || phase === "cleaning";
}

function needsEncryptionReview(phase: S3TransferPhase) {
  return phase === "waitingEncryption" || phase === "encryptionUnknown";
}

function actionable(phase: S3TransferPhase) {
  return running(phase) || needsEncryptionReview(phase) || phase === "waitingObject"
    || phase === "paused" || phase === "failed" || phase === "cleanupInterrupted"
    || phase === "cleanupFailed";
}

function phaseLabel(task: S3TransferStatus) {
  return task.phase === "copying" && task.review.verification === "quick" ? "Copying objects" : phases[task.phase];
}

function taskProgress(task: S3TransferStatus, t: ReturnType<typeof useT>) {
  const { phase, checked, copied, verified, deleted, review } = task;
  const total = review.total;
  const progress = (count: number, label: string, text: string) => ({
    value: total ? 100 * count / total : 0,
    label: t(label),
    text
  });
  if (phase === "cleaning" || phase === "cleanupInterrupted" || phase === "cleanupFailed") return undefined;
  if (task.committed) return progress(deleted, "Source deletion progress", t("{deleted} of {total} deleted", { deleted, total }));
  if (phase === "inspecting" || needsEncryptionReview(phase)) {
    return progress(checked, "Object check progress", t("{checked} of {total} checked", { checked, total }));
  }
  if (phase === "copying" && review.verification === "quick") {
    return progress(copied, "Object copy progress", t("{copied} of {total} copied", { copied, total }));
  }
  return progress(verified, "Object verification progress", t("{verified} of {total} verified", { verified, total }));
}

export function useS3TransferStatuses(accountId: string | undefined, open: boolean, openTasks: () => void) {
  const t = useT();
  const client = useQueryClient();
  const queryKey = ["s3-transfers", accountId] as const;
  const query = useQuery({
    queryKey,
    queryFn: () => tauriClient.listS3Transfers(accountId!),
    enabled: Boolean(accountId),
    refetchInterval: (state) => state.state.data?.some((task) => running(task.phase)) ? 1200 : false,
    refetchIntervalInBackground: true,
    retry: false
  });
  const { refetch } = query;
  useEffect(() => {
    if (open && accountId) void refetch();
  }, [accountId, open, refetch]);
  const previous = useRef({ accountId, initialized: false, phases: new Map<string, S3TransferPhase>() });
  useEffect(() => {
    if (previous.current.accountId !== accountId) {
      previous.current = { accountId, initialized: false, phases: new Map() };
    }
    if (!accountId || !query.data) return;
    let changed = false;
    for (const task of query.data) {
      const phase = previous.current.phases.get(task.review.id);
      if (previous.current.initialized && phase !== task.phase && task.phase === "completedWithSkips") {
        toast.info(t("{count} skipped. Source objects were kept.", { count: task.skipped }), {
          id: task.review.id, action: { label: t("Task details"), onClick: openTasks }
        });
      }
      if (phase !== task.phase && (phase || task.phase === "completed" || task.phase === "completedWithSkips" || task.phase === "cleaned")) {
        changed = true;
      }
      previous.current.phases.set(task.review.id, task.phase);
    }
    previous.current.initialized = true;
    if (changed) {
      void client.invalidateQueries({ queryKey: ["s3-objects", accountId] });
      void client.invalidateQueries({ queryKey: ["s3-text-object", accountId] });
    }
  }, [accountId, client, openTasks, query.data, t]);

  return query;
}

export function S3TransferStatusStrip({ tasks, onOpen }: { tasks: S3TransferStatus[] | undefined; onOpen: () => void }) {
  const t = useT();
  const task = tasks?.find((task) => task.phase === "waitingObject" || needsEncryptionReview(task.phase))
    ?? tasks?.find((task) => running(task.phase));
  if (!task) return null;

  const { review, phase } = task;
  const path = `s3://${review.source.bucket}/${review.source.key}`;
  const progress = taskProgress(task, t);
  const needsReview = needsEncryptionReview(phase) || phase === "waitingObject";
  return (
    <section aria-label={t("Active S3 transfers")}
      className="flex min-w-0 max-w-[28rem] items-center gap-2 overflow-hidden text-xs text-muted-foreground"
      title={path}
    >
      <span className="min-w-0 truncate">{t(phaseLabel(task))}</span>
      {needsReview ? (
        <Button size="sm" variant="ghost" onClick={onOpen}>{t("Task details")}</Button>
      ) : progress ? (
        <div className="flex shrink-0 items-center gap-2">
          <Progress className="h-1.5 w-16" value={progress.value}
            aria-label={progress.label} aria-valuetext={progress.text} />
          <span className="tabular-nums">{progress.text}</span>
        </div>
      ) : (
        <LoaderCircle aria-hidden className="size-3 shrink-0 motion-safe:animate-spin" />
      )}
    </section>
  );
}

export function S3TransferTasks({ accountId, accountName, open, onOpenChange, query }: {
  accountId: string;
  accountName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  query: ReturnType<typeof useS3TransferStatuses>;
}) {
  const t = useT();
  const active = query.data?.filter((task) => actionable(task.phase)).length ?? 0;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {active > 0 && (
        <DialogTrigger asChild>
          <Button variant="outline" size="sm" className="h-8 shrink-0 bg-card text-table">
            <ListChecks aria-hidden className="size-4" />
            {t("S3 transfers ({count})", { count: active })}
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("S3 transfers")}</DialogTitle>
          <DialogDescription>{accountName}</DialogDescription>
        </DialogHeader>
        {query.isLoading && <p className="text-sm text-muted-foreground">{t("Loading...")}</p>}
        {query.error && (
          <div role="alert" className="space-y-2 text-sm text-destructive">
            <p>{formatAppError(query.error, "Failed to load S3 transfers.")}</p>
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>{t("Retry")}</Button>
          </div>
        )}
        {query.data?.length === 0 && <p className="text-sm text-muted-foreground">{t("No S3 transfers for this account.")}</p>}
        {query.data && query.data.length > 0 && (
          <ul className="space-y-2">
            {query.data.map((task) => <li key={task.review.id}><Task accountId={accountId} task={task} /></li>)}
          </ul>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("Close")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Task({ accountId, task }: { accountId: string; task: S3TransferStatus }) {
  const t = useT();
  const client = useQueryClient();
  const { review, phase } = task;
  const [details, setDetails] = useState(false);
  const [confirmCleanup, setConfirmCleanup] = useState(false);
  const request = { accountId, id: review.id };
  const action = useMutation({
    mutationFn: (choice: S3TransferAction | S3TransferResolution) => typeof choice === "string"
      ? tauriClient.controlS3Transfer({ ...request, action: choice })
      : tauriClient.controlS3Transfer({ ...request, action: "resolveObject", resolution: choice }),
    onSuccess: () => {
      setConfirmCleanup(false);
      void client.invalidateQueries({ queryKey: ["s3-transfers", accountId] });
      void client.invalidateQueries({ queryKey: ["s3-transfer-issues", accountId, review.id] });
    }
  });
  const issues = useQuery({
    queryKey: ["s3-transfer-issues", accountId, review.id, phase, task.verified, task.deleted],
    queryFn: () => tauriClient.listS3TransferIssues(request),
    enabled: details && !running(phase),
    retry: false
  });
  const progress = taskProgress(task, t);
  const needsReview = needsEncryptionReview(phase) || phase === "waitingObject";
  const cleanupFailed = phase === "cleanupInterrupted" || phase === "cleanupFailed";
  const failed = phase === "failed" || phase === "paused" || cleanupFailed;
  const canClean = (failed || needsReview) && !task.committed;
  const canCancel = running(phase) && phase !== "cleaning" && !task.committed;
  return (
    <article className="space-y-2 rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="font-medium">{t(operations[review.operation])}</p>
        <p className={failed ? "text-destructive" : "text-muted-foreground"}>{t(phaseLabel(task))}</p>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1">
        <dt className="text-muted-foreground">{t("Source path")}</dt>
        <dd className="break-all font-mono text-xs">s3://{review.source.bucket}/{review.source.key} · {review.sourceRegion}</dd>
        <dt className="text-muted-foreground">{t("Destination path")}</dt>
        <dd className="break-all font-mono text-xs">s3://{review.target.bucket}/{review.target.key} · {review.targetRegion}</dd>
      </dl>
      {(running(phase) || failed || needsReview) && progress && (
        <>
          <Progress value={progress.value} aria-label={progress.label} aria-valuetext={progress.text} />
          <p className="text-xs text-muted-foreground">{progress.text}</p>
        </>
      )}
      {review.verification === "detailed" && (
        <p className="text-xs text-muted-foreground">
          {t("Streaming downloads")} · {review.streamBytes === null ? t("Estimated after object checks") : formatBytes(review.streamBytes)}
        </p>
      )}
      {phase === "waitingEncryption" && (
        <div className="space-y-2 rounded-md border border-amber-500/35 bg-amber-500/10 p-3">
          <p>{t("The destination default encryption is weaker than the source encryption.")} · {review.settings.encryption?.algorithm}</p>
          <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate("approveEncryption")}>
            {t("Continue with destination encryption")}
          </Button>
        </div>
      )}
      {task.problem && (
        <ObjectDecision key={task.problem.id} problem={task.problem} busy={action.isPending}
          onDecision={(resolution) => action.mutate(resolution)} />
      )}
      {task.skipped > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-muted-foreground">{t("{count} skipped. Source objects were kept.", { count: task.skipped })}</p>
          {phase === "completedWithSkips" && (
            <Button size="sm" variant="ghost" aria-expanded={details} onClick={() => setDetails(!details)}>{t("Task details")}</Button>
          )}
        </div>
      )}
      {task.error && !task.problem && <p className="break-words text-destructive" role="alert">{task.error}</p>}
      {action.error && <p className="break-words text-destructive" role="alert">{formatAppError(action.error, "S3 transfer action failed.")}</p>}
      {(canCancel || failed || needsReview || task.error) && (
        <div className="flex flex-wrap gap-2">
          {canCancel && (
            <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate("cancel")}>
              {t("Cancel transfer")}
            </Button>
          )}
          {((failed && !cleanupFailed) || phase === "encryptionUnknown") && (
            <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate("resume")}>
              {t("Resume transfer")}
            </Button>
          )}
          {canClean && (
            <Button size="sm" variant="outline" disabled={action.isPending} aria-expanded={confirmCleanup}
              onClick={() => setConfirmCleanup(!confirmCleanup)}>{t("Clean up copies")}</Button>
          )}
          {!running(phase) && (
            <Button size="sm" variant="ghost" aria-expanded={details} onClick={() => setDetails(!details)}>
              {t(task.committed ? "Remaining source objects" : "Task details")}
            </Button>
          )}
        </div>
      )}
      {confirmCleanup && canClean && (
        <div className="space-y-2 rounded-md border p-2">
          <p>{t("Delete the destination copies written by this task?")}</p>
          <Button size="sm" variant="destructive" disabled={action.isPending} onClick={() => action.mutate("cleanup")}>
            {t("Delete task copies")}
          </Button>
        </div>
      )}
      {details && !running(phase) && (
        <div className="workspace-scroll max-h-40 overflow-auto rounded-md border p-2">
          {issues.isLoading && <p>{t("Loading...")}</p>}
          {issues.error && <p role="alert">{formatAppError(issues.error, "Failed to load S3 transfer details.")}</p>}
          {issues.data?.length === 0 && <p className="text-muted-foreground">{t("No per-object issues reported.")}</p>}
          {issues.data && issues.data.length > 0 && (
            <ul className="space-y-1">
              {issues.data.map((issue) => <li key={issue.key} className="break-all font-mono text-xs">{issue.key}{issue.error && ` · ${issue.error}`}</li>)}
            </ul>
          )}
        </div>
      )}
    </article>
  );
}

function ObjectDecision({ problem, busy, onDecision }: {
  problem: NonNullable<S3TransferStatus["problem"]>;
  busy: boolean;
  onDecision: (resolution: S3TransferResolution) => void;
}) {
  const t = useT();
  const [applyToRemaining, setApplyToRemaining] = useState(false);
  const label = useId();
  return (
    <section aria-labelledby={label} className="space-y-2 rounded-md border border-amber-500/35 bg-amber-500/10 p-3">
      <h3 id={label} className="font-medium">{t(problem.destination ? "Object already exists" : "This object could not be transferred")}</h3>
      <p className="break-words">{problem.message}</p>
      <p className="break-all font-mono text-xs">{problem.source} → {problem.target}</p>
      <p className="text-xs text-muted-foreground">{t("Skipping keeps the source object.")}</p>
      {problem.destination && (
        <p className="text-xs">{t("Overwriting replaces the current destination object. A previous version may be unavailable.")}</p>
      )}
      <label className="flex items-center gap-2">
        <Checkbox checked={applyToRemaining} disabled={busy} onCheckedChange={(value) => setApplyToRemaining(value === true)} />
        {t(problem.destination ? "Apply to remaining name conflicts in this task" : "Skip remaining object errors in this task")}
      </label>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy}
          onClick={() => onDecision({ problemId: problem.id, decision: "skip", applyToRemaining })}>
          {t("Skip object")}
        </Button>
        {!problem.destination && (
          <Button size="sm" variant="outline" disabled={busy}
            onClick={() => onDecision({ problemId: problem.id, decision: "retry", applyToRemaining: false })}>
            {t("Retry")}
          </Button>
        )}
        {problem.destination && (
          <Button size="sm" variant="destructive" disabled={busy}
            onClick={() => onDecision({ problemId: problem.id, decision: "overwrite", applyToRemaining })}>
            {t("Overwrite")}
          </Button>
        )}
      </div>
    </section>
  );
}
