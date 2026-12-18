import { useState } from "react";
import { Bot, Check, ChevronDown, Settings2, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { agentId, agents, agentNames, parseAgent, useLocalAgents, useLocalAgent } from "@/hooks/useLocalAgent";
import { Choice } from "../Controls";

interface Props {
  value?: string | null;
  disabled?: boolean;
  onChange: (id: string) => void;
}

export function EnginePicker({
  value,
  disabled,
  onChange,
  apiId,
  onSettings
}: Props & {
  apiId?: string;
  onSettings: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const local = parseAgent(value)?.kind;
  const status = useLocalAgents();
  const select = (id: string) => {
    setOpen(false);
    if (local !== parseAgent(id)?.kind) onChange(id);
  };
  const title = local ? agentNames[local] : t("AI providers");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant="ghost"
          disabled={disabled}
          aria-label={t("Engine") + " · " + title}
          title={title}
          className="h-8 w-36 shrink-0 justify-start gap-1.5 rounded-lg bg-muted/60 px-2 text-left text-[13px] font-medium data-[state=open]:bg-primary/10"
        >
          {local ? <Terminal className="size-4 shrink-0" /> : <Bot className="size-4 shrink-0" />}
          <span className="min-w-0 flex-1 truncate">{title}</span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 max-w-[var(--radix-popover-content-available-width)] rounded-xl p-1.5 text-[13px]" align="start">
        <Button
          variant="ghost"
          disabled={!apiId}
          onClick={() => apiId && select(apiId)}
          className="w-full justify-start px-2 font-normal"
        >
          <Bot className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">{t("AI providers")}</span>
          <Check aria-hidden="true" className={cn("size-4 shrink-0 text-primary", local && "invisible")} />
        </Button>
        <div className="mt-1 border-t px-2 pb-1 pt-2 text-xs text-muted-foreground">{t("Local agents")}</div>
        {agents.map((kind) => {
          const { ready, data } = status[kind];
          return (
            <Button
              key={kind}
              variant="ghost"
              disabled={!ready}
              className="h-12 w-full justify-start px-2 text-left font-normal"
              onClick={() => select(agentId(kind))}
            >
              <Terminal className="size-4 shrink-0" />
              <span className="grid min-w-0 flex-1">
                {agentNames[kind]}
                <span className="truncate text-xs text-muted-foreground" title={data?.path ?? ""}>
                  {ready ? data?.path : t("Configure in Agent settings")}
                </span>
              </span>
              <Check aria-hidden="true" className={cn("size-4 shrink-0 text-primary", local !== kind && "invisible")} />
            </Button>
          );
        })}
        <div className="mt-1 border-t pt-1">
          <Button
            variant="ghost"
            className="w-full justify-start px-2 font-normal"
            onClick={() => {
              setOpen(false);
              onSettings();
            }}
          >
            <Settings2 className="size-4" />
            {t("Agent settings")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function AgentControls({ value, disabled, onChange }: Props) {
  const t = useT();
  const { kind, model, effort } = parseAgent(value)!;
  const { data } = useLocalAgent(kind);
  const models = data?.models ?? [];
  const efforts = models.find((m) => m.id === model)?.efforts ?? models[0]?.efforts ?? [];
  const choices: Record<string, string> = {
    auto: t("Reasoning effort"),
    ...Object.fromEntries(efforts.map((e) => [e, t(e)]))
  };
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      <Choice
        label={t("Model")}
        value={model || "auto"}
        disabled={disabled}
        className="h-7 w-auto min-w-0 max-w-44 gap-2 border-transparent bg-transparent px-1.5 text-xs shadow-none hover:bg-muted"
        options={{
          auto: t("Agent default"),
          ...Object.fromEntries(models.map((m) => [m.id, m.id])),
          ...(model ? { [model]: model } : {})
        }}
        onChange={(name) => onChange(agentId(kind, name === "auto" ? "" : name))}
      />
      {kind === "codex" && (
        <Choice
          label={t("Reasoning effort")}
          value={effort || "auto"}
          disabled={disabled}
          className="h-7 w-auto gap-2 border-transparent bg-transparent px-1.5 text-xs shadow-none hover:bg-muted"
          options={choices}
          onChange={(e) => onChange(agentId(kind, model, e === "auto" ? "" : e))}
        />
      )}
      <span className="px-1 text-xs text-muted-foreground">{t("Read-only diagnosis")}</span>
    </div>
  );
}
