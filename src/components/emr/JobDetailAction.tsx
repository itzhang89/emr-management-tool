import { Copy, Download, ZoomIn } from "lucide-react";
import { useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { JobRunDuration, useJobRunClock } from "@/components/emr/JobRunDuration";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useActiveAwsAccount } from "@/hooks/useAwsSettings";
import { useDescribeJobRun } from "@/hooks/useEmr";
import { localeTag, useLocale, useT, type EffectiveLocale } from "@/i18n";
import { cn } from "@/lib/utils";
import { formatAppError } from "@/services/appErrorMessage";
import { emrService } from "@/services/emrService";
import { saveTextFile } from "@/services/fileDownload";
import { getJobRunDurationSeconds } from "@/services/jobRunDisplay";
import type { JobRunSummary } from "@/types/domain";

const jobDetailPopoverDefaultWidth = 520;
const jobDetailPopoverMinWidth = 400;
const jobDetailPopoverMaxWidth = 900;

export function JobDetailAction({
  job,
  averageDuration,
  open,
  onOpenChange,
  buttonSize = "sm"
}: {
  job: JobRunSummary;
  averageDuration?: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  buttonSize?: "sm" | "icon";
}) {
  const t = useT();

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size={buttonSize === "icon" ? "icon" : "sm"}
          className={buttonSize === "icon" ? "size-7" : undefined}
          aria-label={t("Job details")}
          onClick={() => onOpenChange(true)}
        >
          <ZoomIn className={buttonSize === "icon" ? "size-3.5" : undefined} data-icon={buttonSize === "sm" ? "inline-start" : undefined} />
          {buttonSize === "sm" ? t("Detail") : null}
        </Button>
      </PopoverTrigger>
      {open ? <JobDetailPopoverContent job={job} averageDuration={averageDuration} onClose={() => onOpenChange(false)} /> : null}
    </Popover>
  );
}

function JobDetailPopoverContent({
  job,
  averageDuration,
  onClose
}: {
  job: JobRunSummary;
  averageDuration?: number;
  onClose: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [width, setWidth] = useState(jobDetailPopoverDefaultWidth);
  const [downloading, setDownloading] = useState(false);
  const { data: account } = useActiveAwsAccount();
  const describedJob = useDescribeJobRun(job.id, job.virtualClusterId);
  const detail = describedJob.data;
  const now = useJobRunClock(detail?.state === "RUNNING");
  const timing = detail?.state && detail.createdAt
    ? { state: detail.state, createdAt: detail.createdAt, finishedAt: detail.finishedAt }
    : undefined;
  const currentAttempts = detail?.retryPolicyExecution?.currentAttemptCount;
  const maxAttempts = detail?.retryPolicyConfiguration?.maxAttempts;

  const copyJobId = async () => {
    await navigator.clipboard?.writeText(job.id);
    toast.success(t("Job ID copied."));
    onClose();
  };

  const downloadDescription = async () => {
    if (!account || downloading) return;
    setDownloading(true);
    try {
      const response = await emrService.describeJobRunJson(job.id, job.virtualClusterId, account.id);
      const savedPath = await saveTextFile(`${job.id}-description.json`, response);
      if (savedPath) {
        toast.success(t("Saved to {path}", { path: savedPath }));
      }
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setDownloading(false);
    }
  };

  const beginResize = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;

    const onMouseMove = (moveEvent: globalThis.MouseEvent) => {
      const nextWidth = Math.min(
        jobDetailPopoverMaxWidth,
        Math.max(jobDetailPopoverMinWidth, startWidth + (startX - moveEvent.clientX))
      );
      setWidth(nextWidth);
    };

    const onMouseUp = () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
  };

  return (
    <PopoverContent
      side="left"
      align="center"
      sideOffset={8}
      collisionPadding={16}
      aria-label={t("Job run details")}
      style={{ width }}
      className="relative flex max-h-[var(--radix-popover-content-available-height)] flex-col overflow-hidden p-0"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t("Resize job details panel")}
        className="absolute inset-y-0 left-0 z-10 w-1.5 cursor-col-resize touch-none hover:bg-border/80"
        onMouseDown={beginResize}
      />
      <div className="flex shrink-0 justify-end gap-1 border-b bg-popover px-3 py-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label={t("Download JSON")}
          aria-busy={downloading}
          disabled={!account || downloading}
          onClick={() => void downloadDescription()}
        >
          <Download className="size-4" />
        </Button>
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t("Copy Job ID")} onClick={() => void copyJobId()}>
          <Copy className="size-4" />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {describedJob.isLoading ? <p className="text-sm text-muted-foreground">{t("Loading job details...")}</p> : null}
        {describedJob.error ? (
          <p className="mb-3 rounded-md border border-destructive/30 bg-destructive/10 p-2 text-sm text-destructive">
            {errorMessage(describedJob.error)}
          </p>
        ) : null}
        {detail ? (
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <Detail label={t("Job Name")} value={detail.name} span="full" />
            <Detail label={t("State")} value={detail.state} span="full" />
            <Detail label={t("Created Time")} value={formatTimestamp(detail.createdAt, locale)} />
            {timing && getJobRunDurationSeconds(timing, now) !== undefined ? (
              <Detail label={t("Duration")} value={<JobRunDuration job={timing} now={now} average={averageDuration} />} />
            ) : null}
            <Detail label={t("Finished")} value={formatTimestamp(detail.finishedAt, locale)} />
            <Detail label={t("Release Label")} value={detail.releaseLabel} />
            <Detail label={t("Retry Attempts")} value={currentAttempts} />
            <Detail label={t("Maximum Attempts")} value={maxAttempts} />
            <Detail label={t("State Details")} value={detail.stateDetails} span="full" />
            <Detail label={t("Failure Reason")} value={detail.failureReason} span="full" />
            <Detail label="ARN" value={detail.arn} span="full" />
            <Detail label={t("Execution Role")} value={detail.executionRoleArn} span="full" />
            <Detail label={t("Created By")} value={detail.createdBy} />
            <Detail label={t("Client Token")} value={detail.clientToken} />
            <Detail label={t("Job Driver")} value={formatJson(detail.jobDriver)} span="full" multiline />
            <Detail label={t("Tags")} value={formatJson(detail.tags)} span="full" multiline />
            <Detail label={t("Configuration Overrides")} value={formatJson(detail.configurationOverrides)} span="full" multiline />
          </div>
        ) : null}
      </div>
    </PopoverContent>
  );
}

function Detail({
  label,
  value,
  multiline = false,
  span = "half"
}: {
  label: string;
  value?: ReactNode;
  multiline?: boolean;
  span?: "half" | "full";
}) {
  if (value == null || value === "") return null;

  return (
    <div className={span === "full" ? "col-span-2" : undefined}>
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn(multiline ? "whitespace-pre-wrap break-all font-medium" : "break-all font-medium")}>{value}</p>
    </div>
  );
}

function formatTimestamp(value: string | undefined, locale: EffectiveLocale) {
  if (!value) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toLocaleString(localeTag(locale)) : value;
}

function formatJson(value: unknown) {
  return JSON.stringify(omitMissingValues(value), null, 2);
}

function omitMissingValues(value: unknown): unknown {
  if (value == null) return undefined;
  if (Array.isArray(value)) {
    const entries = value.map(omitMissingValues).filter((entry) => entry !== undefined);
    return entries.length ? entries : undefined;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value)
      .map(([key, entry]) => [key, omitMissingValues(entry)] as const)
      .filter(([, entry]) => entry !== undefined);
    return entries.length ? Object.fromEntries(entries) : undefined;
  }
  return value;
}

function errorMessage(error: unknown) {
  return formatAppError(error, "Job operation failed.");
}
