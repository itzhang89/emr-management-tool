import { useRef, useState } from "react";
import { format, isValid } from "date-fns";
import { Copy, Ellipsis, FileText, PanelRightOpen, Play, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { JobDetailsDrawer } from "@/components/emr/JobDetailsDrawer";
import { JobStateLabel } from "@/components/emr/JobStateLabel";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { engineLabel } from "./ConversationRow";
import type { ModelOption } from "./ModelSelect";
import { useT } from "@/i18n";
import { conversationTime, jobAnalysisPrompt } from "@/services/aiAnalyzeJob";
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

function timestamp(value: string, pattern = "MM/dd HH:mm") {
  const date = new Date(value);
  return isValid(date) ? format(date, pattern) : "—";
}

export function JobContext({
  session,
  runs,
  modelOptions,
  onSelect,
  nav,
  disabled,
  onAnalyze
}: {
  session: ChatSession;
  runs: ChatSession[];
  modelOptions: ModelOption[];
  onSelect: (id: string) => void;
  nav: JobNavigation;
  disabled: boolean;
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
        <span
          className="min-w-0 flex-1 truncate text-muted-foreground"
          title={[context.jobName, account, context.region, context.jobId].join(" · ")}
        >
          {account}
        </span>
        <Select value={session.id} onValueChange={onSelect}>
          <SelectTrigger aria-label={t("Analyzed runs")} className="h-7 w-auto shrink-0 gap-1 px-2 text-xs tabular-nums">
            <SelectValue>{timestamp(conversationTime(session))}</SelectValue>
          </SelectTrigger>
          <SelectContent
            align="end"
            className="workspace-scroll max-h-[min(18rem,var(--radix-select-content-available-height))] w-[min(34rem,var(--radix-select-content-available-width))] overflow-y-auto"
          >
            {runs.map((run) => {
              const time = conversationTime(run);
              const label = timestamp(time, "MM/dd HH:mm:ss");
              const model = engineLabel(run, t("Default model"), modelOptions) || t("No model recorded");
              const id = run.job!.jobId;
              return (
                <SelectItem
                  key={run.id}
                  value={run.id}
                  textValue={[label, model, id].join(" · ")}
                  title={[time, model, id].join(" · ")}
                  className="[&>span:last-child]:min-w-0 [&>span:last-child]:flex-1"
                >
                  <span className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 text-xs">
                    <span className="whitespace-nowrap tabular-nums text-muted-foreground">{label}</span>
                    <span className="truncate font-medium">{model}</span>
                    <span className="font-mono text-muted-foreground">{id}</span>
                  </span>
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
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
