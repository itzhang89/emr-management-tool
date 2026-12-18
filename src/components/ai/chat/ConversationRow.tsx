import { format, isToday, isValid, isYesterday, isThisYear } from "date-fns";
import { Bot, Copy, Terminal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { agentNames, parseAgent } from "@/hooks/useLocalAgent";
import { findModelOption, type ModelOption } from "./ModelSelect";
import { useT } from "@/i18n";
import { conversationTime } from "@/services/aiAnalyzeJob";
import type { ChatSession } from "@/types/domain";

export function engineLabel(
  s: ChatSession,
  defaultModel: string,
  modelOptions: ModelOption[] = [],
  compact = false
) {
  const local = parseAgent(s.lastModel || s.modelId);
  if (local) {
    const name = compact && local.kind === "codex" ? "Codex" : agentNames[local.kind];
    return name + " / " + (s.actual || local.model || defaultModel);
  }
  if (!s.lastModel && !s.actual) {
    const model = findModelOption(modelOptions, s.modelId);
    return model ? model.providerName + " / " + model.modelId : "";
  }
  return [s.engine, s.actual || s.lastModel].filter(Boolean).join(" / ");
}

export function conversationTimeLabel(s: ChatSession, yesterday: string) {
  const date = new Date(conversationTime(s));
  if (!isValid(date)) return "—";
  if (isToday(date)) return format(date, "HH:mm");
  if (isYesterday(date)) return yesterday + " " + format(date, "HH:mm");
  return format(date, isThisYear(date) ? "MM/dd HH:mm" : "yyyy/MM/dd");
}

export function ConversationRow({
  session: s,
  onClick
}: {
  session: ChatSession;
  onClick: () => void;
}) {
  const t = useT();
  const date = new Date(conversationTime(s));
  const valid = isValid(date);
  const label = conversationTimeLabel(s, t("Yesterday"));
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
        aria-label={t("Open recent · {name}", { name: s.title })}
        aria-description={title}
        title={title}
        className="flex h-12 min-w-0 flex-1 flex-col justify-center gap-0.5 rounded-md px-2 pr-9 text-left"
      >
        <span className="flex w-full min-w-0 items-center gap-2 text-xs">
          <span className="w-28 shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">{label}</span>
          <span className="flex min-w-0 items-center gap-1.5">
            {engine && <Icon className="size-3.5 shrink-0 text-muted-foreground" />}
            <span className="truncate font-medium tracking-tight">{engine || t("No model recorded")}</span>
          </span>
          {job && <span className="ml-auto shrink-0 font-mono text-xs">{job.jobId}</span>}
        </span>
        <span className="block w-full truncate pl-[120px] text-[13px] text-muted-foreground">
          {job?.jobName || s.title}
        </span>
      </button>
      {job && (
        <Button
          size="icon"
          variant="ghost"
          className="absolute right-1 size-7 text-muted-foreground opacity-0 hover:text-primary group-hover/session:opacity-100 focus-visible:opacity-100"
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
