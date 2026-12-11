import { TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { formatDurationSeconds, getJobRunDurationSeconds } from "@/services/jobRunDisplay";
import type { JobRunSummary } from "@/types/domain";

const longRunRatio = 1.5;

export function useJobRunClock(running: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  return now;
}

export function JobRunDuration({ job, now, average }: { job: JobRunSummary; now: number; average?: number }) {
  const t = useT();
  const seconds = getJobRunDurationSeconds(job, now);
  const duration = formatDurationSeconds(seconds);
  const running = job.state === "RUNNING" && seconds !== undefined;
  const warning = running && average !== undefined && seconds > average * longRunRatio
    ? t("Longer than usual · historical average {duration}", { duration: formatDurationSeconds(Math.round(average)) })
    : undefined;
  const estimated = running && !Number.isFinite(Date.parse(job.startedAt ?? ""))
    ? t("Estimated from submission time")
    : undefined;

  return (
    <span
      className={cn("inline-flex max-w-full items-center gap-1 tabular-nums", warning && "font-semibold text-orange-700")}
      title={[duration, warning, estimated].filter(Boolean).join(" · ")}
    >
      {warning ? <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" /> : null}
      <span className="truncate">{duration}</span>
      {warning || estimated ? <span className="sr-only">{[warning, estimated].filter(Boolean).join(". ")}</span> : null}
    </span>
  );
}
