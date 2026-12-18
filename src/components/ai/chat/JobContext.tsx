import { useRef, useState } from "react";
import { Copy, Ellipsis, FileText, PanelRightOpen, Play, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { JobDetailsDrawer } from "@/components/emr/JobDetailsDrawer";
import { JobStateLabel } from "@/components/emr/JobStateLabel";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/i18n";
import { jobAnalysisPrompt } from "@/services/aiAnalyzeJob";
import { replyPreferences } from "@/services/aiPreferences";
import { emrService } from "@/services/emrService";
import { liveDescribeToStartJobPayload } from "@/services/startJobPayload";
import { useSessionStore } from "@/stores/sessionStore";
import type { AwsDescribedJobRun, ChatSession, JobRunSummary } from "@/types/domain";

export interface JobNavigation {
  account?: { id: string; region: string };
  onOpenLogs?: (job: JobRunSummary) => void;
  onOpenSubmit?: () => void;
  onOpenS3?: (uri: string) => void;
}

export function JobContext({
  session,
  runs,
  onSelect,
  nav,
  disabled,
  onDelete,
  onAnalyze
}: {
  session: ChatSession;
  runs: ChatSession[];
  onSelect: (id: string) => void;
  nav: JobNavigation;
  disabled: boolean;
  onDelete: (session: ChatSession) => void;
  onAnalyze: (text: string) => void;
}) {
  const t = useT();
  const [drawer, setDrawer] = useState(false);
  const [width, setWidth] = useState(560);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const details = useRef<HTMLButtonElement>(null);
  const current = useRef(session.id);
  current.current = session.id;
  const context = session.job!;
  const job: JobRunSummary = {
    id: context.jobId,
    name: context.jobName,
    virtualClusterId: context.virtualClusterId,
    accountId: context.accountId,
    region: context.region,
    state: "FAILED",
    createdAt: context.createdAt,
    durationSeconds: context.durationSeconds ?? undefined
  };
  const index = runs.findIndex((s) => s.id === session.id);
  async function rerun(source: JobRunSummary, detail?: AwsDescribedJobRun) {
    setMore(false);
    setLoading(true);
    try {
      const live =
        detail ??
        (
          JSON.parse(await emrService.describeJobRunJson(source.id, source.virtualClusterId, context.accountId)) as {
            jobRun: AwsDescribedJobRun;
          }
        ).jobRun;
      if (current.current !== session.id || !details.current?.isConnected) return;
      const payload = liveDescribeToStartJobPayload(source, live);
      useSessionStore.getState().setPendingSourceSubmit({ payload, virtualClusterId: source.virtualClusterId });
      nav.onOpenSubmit?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Failed to prepare rerun"));
    } finally {
      setLoading(false);
    }
  }
  const account = [
    context.accountName || context.accountId,
    context.virtualClusterName || context.virtualClusterId
  ].join(" · ");
  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b bg-muted/25 px-3 py-1.5 text-xs">
        <JobStateLabel state="FAILED" />
        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-muted-foreground">
          <span className="truncate" title={account}>{account}</span>
          <span aria-hidden="true">·</span>
          <code className="shrink-0 font-mono" title={context.jobId}>{context.jobId}</code>
        </div>
        <Button size="sm" className="h-7 gap-1 px-2 text-xs" variant="ghost" onClick={() => nav.onOpenLogs?.(job)}>
          <FileText className="size-3.5" />
          {t("Logs")}
        </Button>
        <Button
          ref={details}
          size="sm"
          className="h-7 gap-1 px-2 text-xs"
          variant="ghost"
          onClick={() => setDrawer(true)}
        >
          <PanelRightOpen className="size-3.5" />
          {t("Details")}
        </Button>
        <Popover open={more} onOpenChange={setMore}>
          <PopoverTrigger asChild>
            <Button size="icon" variant="ghost" className="size-7" aria-label={t("Job actions")}>
              <Ellipsis className="size-4" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="flex w-48 flex-col p-1 [&>button]:justify-start">
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={() => {
                setMore(false);
                onAnalyze(jobAnalysisPrompt(context, replyPreferences(session.assistantId).language));
              }}
            >
              <RefreshCw className="size-3.5" />
              {t("Analyze again")}
            </Button>
            <Button variant="ghost" size="sm" disabled={loading} onClick={() => void rerun(job)}>
              <Play className="size-3.5" />
              {t("Rerun")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setMore(false);
                void navigator.clipboard.writeText(job.id).then(
                  () => toast.success(t("Copied to clipboard")),
                  () => toast.error(t("Copy failed"))
                );
              }}
            >
              <Copy className="size-3.5" />
              {t("Copy ID")}
            </Button>
            <div className="my-1 border-t" />
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => {
                setMore(false);
                onDelete(session);
              }}
            >
              <Trash2 className="size-3.5" />
              {t("Delete conversation")}
            </Button>
          </PopoverContent>
        </Popover>
      </div>
      {drawer && (
        <JobDetailsDrawer
          job={job}
          width={width}
          onResize={(v) => setWidth(Math.max(480, Math.min(720, v)))}
          onRestoreFocus={() => details.current?.focus()}
          onClose={() => setDrawer(false)}
          count={runs.length}
          index={index}
          onStep={(d) => {
            const next = runs[index + d];
            if (next) onSelect(next.id);
          }}
          onOpenLogs={nav.onOpenLogs}
          onOpenS3={nav.onOpenS3}
          onRerun={rerun}
          rerunPending={loading}
        />
      )}
    </>
  );
}
