import { Asterisk, Bot, Check, Diamond, History } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { parseAgent } from "@/hooks/useLocalAgent";
import { useT } from "@/i18n";
import type { ChatSession } from "@/types/domain";
import { conversationTimeLabel, engineLabel } from "./ConversationRow";
import type { ModelOption } from "./ModelSelect";

export function JobConversationHistory({
  activeId,
  runs,
  modelOptions,
  onSelect
}: {
  activeId: string;
  runs: ChatSession[];
  modelOptions: ModelOption[];
  onSelect: (id: string) => void;
}) {
  const t = useT();

  return (
    <Select value={activeId} onValueChange={onSelect}>
      <SelectTrigger
        aria-label={t("Analyzed runs")}
        title={t("Analyzed runs")}
        className="absolute right-3 top-1/2 z-10 size-8 -translate-y-1/2 justify-center rounded-full border-primary/15 bg-muted/75 p-0 text-muted-foreground shadow-xs backdrop-blur-md transition-colors hover:bg-accent hover:text-primary data-[state=open]:bg-accent [&>svg:last-child]:hidden"
      >
        <History aria-hidden="true" className="size-4" />
      </SelectTrigger>
      <SelectContent
        side="left"
        align="center"
        sideOffset={6}
        aria-label={t("Analyzed runs")}
        className="workspace-scroll max-h-[min(16rem,var(--radix-select-content-available-height))] w-[min(17rem,var(--radix-select-content-available-width))] min-w-0 translate-y-0 overflow-y-auto rounded-xl border-primary/15 bg-muted/85 shadow-sm backdrop-blur-xl"
      >
        {runs.map((run) => {
          const label = conversationTimeLabel(run, t("Yesterday"));
          const model = engineLabel(run, t("Default model"), modelOptions, true) || t("No model recorded");
          const agent = parseAgent(run.lastModel || run.modelId)?.kind;
          const Icon = agent === "codex" ? Diamond : agent === "claude" ? Asterisk : Bot;
          return (
            <SelectItem
              key={run.id}
              value={run.id}
              textValue={label + " · " + model}
              title={run.job?.jobId}
              className="group/run min-h-7 px-1.5 py-1 focus:bg-background/65 data-[state=checked]:bg-primary/10 data-[state=checked]:font-medium data-[highlighted]:ring-1 data-[highlighted]:ring-inset data-[highlighted]:ring-primary/40 [&>span:first-child]:hidden [&>span:last-child]:min-w-0 [&>span:last-child]:flex-1"
            >
              <span className="flex min-w-0 items-center gap-1.5 text-xs">
                <span className="flex shrink-0 items-center gap-0.5 whitespace-nowrap tabular-nums text-muted-foreground group-data-[state=checked]/run:text-primary">
                  {run.id === activeId && <Check aria-hidden="true" className="size-3 shrink-0" />}
                  {label}
                </span>{" "}
                <span className="flex min-w-0 items-center gap-1">
                  <Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 wrap-anywhere">{model}</span>
                </span>
              </span>
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}
