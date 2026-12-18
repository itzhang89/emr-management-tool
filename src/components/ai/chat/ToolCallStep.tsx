import { workspaceTools } from "@/hooks/useWorkspaces";
import { WorkspaceFiles } from "./WorkspaceFiles";
import { AuditDrawer } from "../server/McpAuditPanel";
import { useEffect, useState } from "react";
import { ChevronRight, CircleAlert, LoaderCircle, Wrench } from "lucide-react";
import { toast } from "sonner";
import { CopyJsonButton } from "@/components/ui/CopyJsonButton";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { formatDuration, formatJson } from "@/lib/format";
import { formatElapsed, useLiveClock } from "@/hooks/useLiveClock";
import { cn } from "@/lib/utils";
import { formatAppError } from "@/services/appErrorMessage";
import { tauriClient } from "@/services/tauriClient";
import type { ChatToolCall } from "@/types/domain";
import type { LiveToolCall } from "@/services/chatStream";

/** A tool step, from either a live stream event or a persisted message. */
export type ToolStep = {
  auditId?: string | null;
  callId: string;
  tool: string;
  args: Record<string, unknown>;
  result?: Record<string, unknown> | null;
  error?: string | null;
  durationMs?: number | null;
  /** Stamped when the "start" event arrives, so a running step can show a clock. */
  startedAt?: number | null;
  running: boolean;
};

export function toolStepFromEvent(event: LiveToolCall): ToolStep {
  return {
    auditId: event.auditId,
    callId: event.callId,
    tool: event.tool,
    args: event.args,
    result: event.result,
    error: event.error,
    durationMs: event.durationMs,
    startedAt: event.phase === "start" ? (event.startedAt ?? Date.now()) : null,
    running: event.phase === "start"
  };
}

export function toolStepFromStored(call: ChatToolCall): ToolStep {
  return {
    auditId: call.auditId,
    callId: call.callId,
    tool: call.tool,
    args: call.args,
    result: call.result,
    error: call.error,
    durationMs: call.durationMs,
    running: false
  };
}

/**
 * One collapsible tool step. Collapsed it is a single, quiet line — an automatic
 * step the model took, no louder than needed; expanded it shows the arguments
 * and result.
 *
 * Tool activity is deliberately visible rather than hidden: the model reaches
 * into the user's AWS accounts, and they should be able to see which reads it
 * performed. This is the same transparency the Audit tab gives external agents,
 * and it reuses that tab's JSON rendering so both read alike.
 */
function confirmationFromResult(result: Record<string, unknown> | null | undefined): {
  confirmationId: string;
  sql: string;
  reason: string;
} | null {
  if (!result || result.status !== "needsConfirmation") return null;
  const confirmationId = result.confirmationId;
  const sql = result.sql;
  if (typeof confirmationId !== "string" || typeof sql !== "string") return null;
  const reason = typeof result.reason === "string" ? result.reason : "";
  return { confirmationId, sql, reason };
}

const toolLabels: Record<string, string> = {
  ...workspaceTools,
  find_job: "Locate job",
  analyze_job_failure: "Inspect job failure",
  inspect_job_source: "Inspect ETL source",
  list_job_log_objects: "Find logs",
  get_job_log_text: "Read job logs",
  match_runbooks: "Match runbooks",
  propose_rerun_job: "Check rerun policy"
};

export function ToolCallStep({ step }: { step: ToolStep }) {
  const t = useT();
  const [audit, setAudit] = useState(false);
  const [expanded, setExpanded] = useState(Boolean(step.error));
  const [confirmState, setConfirmState] = useState<"idle" | "running" | "done" | "dismissed">("idle");
  const [confirmResult, setConfirmResult] = useState<Record<string, unknown> | null>(null);
  const failed = Boolean(step.error);
  useEffect(() => {
    if (failed) setExpanded(true);
  }, [failed]);
  const clock = useLiveClock(step.running && step.startedAt != null);
  const runningMs = step.running && step.startedAt != null && clock != null ? clock - step.startedAt : null;
  const confirmation = confirmationFromResult(step.result);
  const awaitingConfirm = Boolean(confirmation) && confirmState === "idle";

  const runConfirm = async () => {
    if (!confirmation) return;
    setConfirmState("running");
    try {
      const result = await tauriClient.confirmAiDbSql(confirmation.confirmationId);
      setConfirmResult(result);
      setConfirmState("done");
      toast.success(t("Statement ran after confirmation."));
    } catch (error) {
      setConfirmState("idle");
      toast.error(formatAppError(error, t("Failed to run the confirmed statement.")));
    }
  };

  const dismissConfirm = async () => {
    if (!confirmation) return;
    try {
      await tauriClient.dismissAiDbSql(confirmation.confirmationId);
      setConfirmState("dismissed");
    } catch (error) {
      toast.error(formatAppError(error, t("Failed to dismiss the confirmation.")));
    }
  };

  return (
    <div className="overflow-hidden rounded-md border bg-muted/25">
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        className="flex min-h-7 w-full items-center gap-1.5 px-1.5 py-1 text-left text-sm hover:bg-muted/60"
      >
        <ChevronRight
          className={cn("size-3 shrink-0 text-muted-foreground/70 transition-transform", expanded && "rotate-90")}
        />
        {step.running || confirmState === "running" ? (
          <LoaderCircle className="size-3 shrink-0 animate-spin text-muted-foreground/70" />
        ) : failed ? (
          <CircleAlert className="size-3 shrink-0 text-destructive/80" />
        ) : (
          <Wrench className="size-3 shrink-0 text-muted-foreground/70" />
        )}
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {toolLabels[step.tool] && <span className="mr-2 text-foreground">{t(toolLabels[step.tool])}</span>}
          <span className="font-mono">{step.tool}</span>
        </span>
        {runningMs != null ? (
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground/70">{formatElapsed(runningMs)}</span>
        ) : step.durationMs != null ? (
          <span className="shrink-0 text-xs text-muted-foreground/70">{formatDuration(step.durationMs)}</span>
        ) : null}
        <span
          className={cn(
            "shrink-0 text-[10px] uppercase tracking-wide",
            step.running || confirmState === "running"
              ? "text-muted-foreground/70"
              : failed
                ? "text-destructive/80"
                : awaitingConfirm
                  ? "text-amber-700 dark:text-amber-400"
                  : "text-muted-foreground"
          )}
        >
          {step.running || confirmState === "running"
            ? t("Running")
            : failed
              ? t("Failed")
              : awaitingConfirm
                ? t("Needs confirmation")
                : confirmState === "done"
                  ? t("Confirmed")
                  : confirmState === "dismissed"
                    ? t("Dismissed")
                    : t("Done")}
        </span>
      </button>

      {step.tool in workspaceTools && step.result && <WorkspaceFiles result={step.result} />}
      {(failed || (expanded && step.tool in workspaceTools)) && step.auditId && (
        <Button size="sm" variant="link" onClick={() => setAudit(true)}>
          {t("Call details")}
        </Button>
      )}
      {audit && step.auditId && <AuditDrawer id={step.auditId} onClose={() => setAudit(false)} />}
      {awaitingConfirm && (
        <div className="space-y-2 border-t px-1.5 py-1.5">
          <p className="text-xs text-muted-foreground">
            {confirmation?.reason || t("This statement needs your confirmation before it runs.")}
          </p>
          <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 font-mono text-xs leading-relaxed">
            {confirmation?.sql}
          </pre>
          <div className="flex items-center gap-1.5">
            <Button type="button" size="sm" className="h-7" onClick={() => void runConfirm()}>
              {t("Confirm and run")}
            </Button>
            <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => void dismissConfirm()}>
              {t("Dismiss")}
            </Button>
          </div>
        </div>
      )}

      {confirmState === "done" && confirmResult && (
        <div className="space-y-1 border-t px-1.5 py-1.5">
          <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{t("Result")}</p>
          <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 font-mono text-xs leading-relaxed">
            {formatJson(confirmResult)}
          </pre>
        </div>
      )}

      {expanded && (
        <div className="space-y-2 border-t px-1.5 py-1.5">
          <div className="space-y-1">
            <div className="flex h-6 items-center justify-between gap-2">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{t("Arguments")}</p>
              <CopyJsonButton value={step.args} label={t("Arguments")} />
            </div>
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 font-mono text-xs leading-relaxed">
              {formatJson(step.args)}
            </pre>
          </div>

          {step.error ? (
            <div className="space-y-1">
              <p className="text-[10px] font-medium uppercase tracking-wide text-destructive">{t("Error")}</p>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded bg-destructive/10 p-2 font-mono text-xs leading-relaxed text-destructive">
                {t(step.error)}
              </pre>
            </div>
          ) : step.result != null ? (
            <div className="space-y-1">
              <div className="flex h-6 items-center justify-between gap-2">
                <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{t("Result")}</p>
                <CopyJsonButton value={step.result} label={t("Result")} />
              </div>
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 font-mono text-xs leading-relaxed">
                {formatJson(step.result)}
              </pre>
            </div>
          ) : (
            !step.running && <p className="text-xs text-muted-foreground">{t("No output.")}</p>
          )}
        </div>
      )}
    </div>
  );
}
