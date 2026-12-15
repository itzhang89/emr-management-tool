import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import type { JobState } from "@/types/domain";

const neutral = { text: "text-slate-600", dot: "bg-slate-500", background: "bg-secondary" };
const states = {
  PENDING: { label: "Pending", ...neutral },
  SUBMITTED: { label: "Submitted", ...neutral },
  RUNNING: {
    label: "Running", text: "text-job-running", background: "bg-blue-50",
    dot: "bg-primary motion-safe:animate-job-running"
  },
  COMPLETED: { label: "Success", text: "text-job-success", dot: "bg-emerald-500", background: "bg-emerald-50" },
  FAILED: { label: "Failed", text: "text-job-failed", dot: "bg-red-600", background: "bg-red-50" },
  CANCEL_PENDING: { label: "Cancelling", ...neutral },
  CANCELLED: { label: "Cancelled", ...neutral }
} satisfies Record<JobState, { label: string } & typeof neutral>;

export function JobStateLabel({ state, pill = false, title }: { state: JobState; pill?: boolean; title?: string }) {
  const t = useT();
  const style = states[state];
  if (!style) return <span>{state || "—"}</span>;
  return (
    <span title={title ?? state} className={cn(
      "inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold",
      style.text, pill && ["rounded-full px-2 py-1", style.background]
    )}>
      <span aria-hidden="true" className={cn("size-[7px] shrink-0 rounded-full", style.dot)} />
      {t(style.label)}
    </span>
  );
}
