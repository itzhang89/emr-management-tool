import { format, isToday, isValid, isYesterday, isThisYear } from "date-fns";
import { Bot, Copy, Terminal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { agentNames, parseAgent } from "@/hooks/useLocalAgent";
import { useT } from "@/i18n";
import type { ChatSession } from "@/types/domain";

export function engineLabel(s: ChatSession, defaultModel: string) {
  const local = parseAgent(s.lastModel);
  if (local) return agentNames[local.kind] + " / " + (s.actual || local.model || defaultModel);
  if (!s.lastModel && !s.actual) return "";
  return [s.engine, s.actual || s.lastModel].filter(Boolean).join(" / ");
}

export function ConversationRow({
  session: s,
  recent = false,
  active,
  onClick
}: {
  session: ChatSession;
  recent?: boolean;
  active?: boolean;
  onClick: () => void;
}) {
  const t = useT();
  const date = new Date(s.analyzedAt || s.updatedAt);
  const valid = isValid(date);
  const label = !valid
    ? "—"
    : isToday(date)
      ? format(date, "HH:mm")
      : isYesterday(date)
        ? t("Yesterday") + " " + format(date, "HH:mm")
        : format(date, isThisYear(date) ? "MM/dd HH:mm" : "yyyy/MM/dd");
  const engine = engineLabel(s, t("Default model"));
  const Icon = parseAgent(s.lastModel) ? Terminal : Bot;
  const title = [
    s.title,
    engine,
    s.job?.jobName,
    s.job?.jobId,
    s.job?.accountName,
    s.job?.virtualClusterName ?? s.job?.virtualClusterId,
    valid && format(date, "yyyy/MM/dd HH:mm:ss"),
    s.job?.createdAt &&
      isValid(new Date(s.job.createdAt)) &&
      t("Created") + " " + format(new Date(s.job.createdAt), "yyyy/MM/dd HH:mm:ss")
  ]
    .filter(Boolean)
    .join("\n");
  const job = s.job;
  return (
    <>
      <button
        type="button"
        onClick={onClick}
        aria-current={active}
        aria-label={recent ? t("Open recent · {name}", { name: s.title }) : s.title}
        aria-description={title}
        title={title}
        className={
          "flex h-12 min-w-0 flex-1 flex-col justify-center gap-0.5 rounded-md px-2 text-left " +
          (recent ? "pr-9" : "pr-2")
        }
      >
        <span className="flex w-full min-w-0 items-center gap-2 text-xs">
          <span
            className={
              "shrink-0 whitespace-nowrap tabular-nums text-muted-foreground " + (recent ? "w-28" : "text-[11px]")
            }
          >
            {label}
          </span>
          <span className="flex min-w-0 items-center gap-1.5">
            {recent && engine && <Icon className="size-3.5 shrink-0 text-muted-foreground" />}
            <span className="truncate font-medium tracking-tight">{engine || t("No model recorded")}</span>
          </span>
          {recent && job && <span className="ml-auto shrink-0 font-mono text-xs">{job.jobId}</span>}
        </span>
        <span
          className={
            "block w-full truncate " +
            (job && !recent ? "font-mono text-xs" : "text-[13px]") +
            (recent ? " pl-[120px] text-muted-foreground" : "")
          }
        >
          {job ? (recent ? job.jobName : job.jobId) : s.title}
        </span>
      </button>
      {job && (
        <Button
          size="icon"
          variant="ghost"
          className={
            "absolute size-7 text-muted-foreground opacity-0 hover:text-primary group-hover/session:opacity-100 focus-visible:opacity-100 " +
            (recent ? "right-1" : "bottom-0 right-8 bg-muted")
          }
          aria-label={t("Copy ID") + " · " + job.jobId}
          onClick={() =>
            void navigator.clipboard.writeText(job.jobId).then(
              () => toast.success(t("Copied")),
              () => toast.error(t("Copy failed"))
            )
          }
        >
          <Copy className="size-3" />
        </Button>
      )}
    </>
  );
}
