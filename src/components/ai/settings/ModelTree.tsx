import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Choice, Confirm } from "../Controls";
import { Ellipsis, Copy } from "lucide-react";
import { useState } from "react";
import {
  AudioLines,
  ChevronDown,
  Eye,
  Lightbulb,
  Plus,
  RefreshCw,
  Settings2,
  Star,
  Trash2,
  Video,
  Wrench
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useDeleteLlmModel, useUpdateLlmModel } from "@/hooks/useLlmConfig";
import { useT } from "@/i18n";
import { groupBySeries } from "@/services/llmModelSeries";
import { cn } from "@/lib/utils";
import type { LlmModel, LlmModelCapabilities } from "@/types/domain";

/** Only the abilities a model has are shown, so a row reads as a summary. */
const CAPABILITY_ICONS: Array<{
  key: keyof LlmModelCapabilities;
  label: string;
  Icon: typeof Lightbulb;
}> = [
  { key: "reasoning", label: "Reasoning", Icon: Lightbulb },
  { key: "toolCalling", label: "Tool calling", Icon: Wrench },
  { key: "vision", label: "Vision", Icon: Eye },
  { key: "audio", label: "Audio", Icon: AudioLines },
  { key: "video", label: "Video", Icon: Video }
];

/**
 * The provider's models, grouped by the group label.
 *
 * Groups are collapsible because a synced gateway can contribute dozens of models
 * across a handful of families, and the flat list buries the two or three a user
 * actually picks between.
 */
export function ModelTree({
  models,
  onAddModel,
  onEditModel,
  onSyncModels,
  canSync,
  syncing
}: {
  models: LlmModel[];
  onAddModel: () => void;
  onEditModel: (model: LlmModel) => void;
  onSyncModels: () => void;
  canSync: boolean;
  syncing: boolean;
}) {
  const t = useT();
  const [query, search] = useState(""),
    [kind, filter] = useState("all");
  const grouped = groupBySeries(
    models.filter(
      (m) =>
        (kind === "all" || m.modelType === kind) &&
        [m.modelId, m.series, m.displayName].join(" ").toLowerCase().includes(query.toLowerCase().trim())
    )
  );
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const toggleGroup = (group: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(group)) {
        next.delete(group);
      } else {
        next.add(group);
      }
      return next;
    });
  };

  return (
    <div className="space-y-3 rounded-xl border bg-card p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">{t("Models")}</p>
        <div className="flex gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button type="button" variant="outline" size="sm" onClick={onSyncModels} disabled={!canSync || syncing}>
                <RefreshCw className={cn("mr-1.5 size-3.5", syncing && "animate-spin")} />
                {syncing ? t("Fetching...") : t("Fetch model list")}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {canSync
                ? t("Fetch the model list from this provider")
                : t("Add an API address and key to this provider first")}
            </TooltipContent>
          </Tooltip>
          <Button type="button" variant="ghost" size="sm" onClick={onAddModel} aria-label={t("Add model")}>
            <Plus className="size-3.5" />
          </Button>
        </div>
      </div>

      {models.length > 0 && (
        <div className="flex gap-2">
          <Input
            className="h-8 flex-1"
            placeholder={t("Filter by model id or series")}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <Choice
            className="h-8 w-32 text-xs"
            label={t("Model type")}
            options={{ all: t("All"), ...Object.fromEntries(models.map((m) => [m.modelType, m.modelType])) }}
            value={kind}
            onChange={filter}
          />
        </div>
      )}
      {models.length > 0 && !grouped.length && <p className="text-xs text-muted-foreground">{t("Nothing matches.")}</p>}
      {models.length === 0 ? (
        <p className="rounded-md border border-dashed p-4 text-xs text-muted-foreground">
          {t("No models yet. Fetch the list this provider offers, or add one by name.")}
        </p>
      ) : (
        <div className="divide-y rounded-md border">
          {grouped.map(([group, groupModels]) => (
            <div key={group}>
              <button
                type="button"
                onClick={() => toggleGroup(group)}
                aria-expanded={!collapsed.has(group)}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/50"
              >
                <ChevronDown
                  className={cn(
                    "size-3.5 text-muted-foreground transition-transform",
                    collapsed.has(group) && "-rotate-90"
                  )}
                />
                <span className="font-medium">{group}</span>
                <Badge variant="secondary" className="text-[10px]">
                  {groupModels.length}
                </Badge>
              </button>

              {!collapsed.has(group) && (
                <div className="divide-y border-t bg-muted/20">
                  {groupModels.map((model) => (
                    <ModelRow key={model.id} model={model} onEdit={() => onEditModel(model)} />
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ModelRow({ model, onEdit }: { model: LlmModel; onEdit: () => void }) {
  const t = useT();
  const updateModel = useUpdateLlmModel();
  const [confirm, ask] = useState(false);
  const [menu, open] = useState(false);
  const deleteModel = useDeleteLlmModel();

  return (
    <div className="flex items-center gap-2 py-1 pl-5 pr-2 hover:bg-muted/50">
      <span className="min-w-0 flex-1 truncate font-mono text-xs">{model.modelId}</span>
      {model.displayName && (
        <span className="hidden truncate text-xs text-muted-foreground sm:block">{model.displayName}</span>
      )}

      <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
        {CAPABILITY_ICONS.filter(({ key }) => model.capabilities[key]).map(({ key, label, Icon }) => (
          <Tooltip key={key}>
            <TooltipTrigger asChild>
              <Icon aria-label={t(label)} className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent>{t(label)}</TooltipContent>
          </Tooltip>
        ))}
      </span>

      <span className="text-xs tabular-nums text-muted-foreground" title={t("Context window")}>
        {model.contextWindow?.toLocaleString() ?? "—"}
      </span>
      {model.isDefault ? (
        <Badge variant="secondary" className="shrink-0 text-[10px]">
          {t("Default")}
        </Badge>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7 shrink-0"
              aria-label={t("Make {model} the default model", { model: model.modelId })}
              disabled={updateModel.isPending}
              onClick={() =>
                updateModel.mutate(
                  { id: model.id, isDefault: true },
                  {
                    onSuccess: () => toast.success(t("{model} is now the default", { model: model.modelId })),
                    onError: (error: Error) => toast.error(error.message || "Failed to set the default")
                  }
                )
              }
            >
              <Star className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t("Use as the default model for new chats")}</TooltipContent>
        </Tooltip>
      )}

      <Button
        variant="ghost"
        size="icon"
        className="size-7"
        aria-label={t("Edit {model}", { model: model.modelId })}
        onClick={onEdit}
      >
        <Settings2 className="size-4 shrink-0 stroke-[1.75]" />
      </Button>
      <Popover open={menu} onOpenChange={open}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={t("More")} className="size-7">
            <Ellipsis className="size-4 shrink-0 stroke-[1.75]" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="grid w-48 p-1">
          <Button
            size="sm"
            variant="ghost"
            className="justify-start"
            onClick={() => {
              open(false);
              navigator.clipboard.writeText(model.modelId).then(
                () => toast.success(t("Copied to clipboard")),
                () => toast.error(t("Copy failed"))
              );
            }}
          >
            <Copy className="size-4 shrink-0 stroke-[1.75]" />
            {t("Copy model ID")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="justify-start text-destructive"
            onClick={() => {
              open(false);
              ask(true);
            }}
          >
            <Trash2 className="size-4 shrink-0 stroke-[1.75]" />
            {t("Remove from this provider")}
          </Button>
        </PopoverContent>
      </Popover>
      {confirm && (
        <Confirm
          title={t("Remove from this provider")}
          description={model.modelId}
          action={t("Delete")}
          onClose={() => ask(false)}
          onConfirm={() => deleteModel.mutate(model.id, { onError: (e) => toast.error(String(e)) })}
        />
      )}
    </div>
  );
}
