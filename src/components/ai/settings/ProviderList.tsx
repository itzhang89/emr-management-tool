import { useMemo, useState } from "react";
import { Check, Copy, EllipsisVertical, Filter, Plus, Search, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import type { LlmProvider } from "@/types/domain";

type EnabledFilter = "all" | "enabled" | "disabled";

const FILTER_OPTIONS: Array<{ value: EnabledFilter; label: string }> = [
  { value: "all", label: "All providers" },
  { value: "enabled", label: "Enabled only" },
  { value: "disabled", label: "Disabled only" }
];

/**
 * Level one: which providers exist. Selecting one drives the configuration column
 * beside it. Search narrows by name and the filter keeps only enabled or disabled
 * rows; both stay local to the list.
 *
 * The dot reads as "usable in Chat": a provider that is switched off, or has no
 * key, cannot answer. It stays listed either way, because a preset waiting for a
 * key is the normal starting state.
 *
 * The model count and row actions share the same space.
 */
export function ProviderList({
  providers,
  selectedId,
  onSelect,
  onAdd,
  onDuplicate,
  onDelete
}: {
  providers: LlmProvider[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onDuplicate: (provider: LlmProvider) => void;
  onDelete: (provider: LlmProvider) => void;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [enabledFilter, setEnabledFilter] = useState<EnabledFilter>("all");
  const [filterOpen, setFilterOpen] = useState(false);
  const [actionsId, setActionsId] = useState<string | null>(null);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return providers.filter((provider) => {
      if (needle && !provider.name.toLowerCase().includes(needle)) return false;
      if (enabledFilter === "enabled" && !provider.enabled) return false;
      if (enabledFilter === "disabled" && provider.enabled) return false;
      return true;
    });
  }, [providers, query, enabledFilter]);

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <div className="flex items-center gap-1">
        <div className="relative min-w-0 flex-1">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Search providers")}
            aria-label={t("Search providers")}
            className="h-8 w-full pl-6 pr-1 text-xs"
          />
        </div>
        <Popover open={filterOpen} onOpenChange={setFilterOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("Filter providers")}
              aria-pressed={enabledFilter !== "all"}
              className="size-8 shrink-0"
            >
              <Filter className={cn("size-3.5", enabledFilter !== "all" && "text-foreground")} />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-44 p-1">
            {FILTER_OPTIONS.map((option) => {
              const active = enabledFilter === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => {
                    setEnabledFilter(option.value);
                    setFilterOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors",
                    active ? "bg-primary/10 text-primary font-medium" : "text-muted-foreground hover:bg-muted"
                  )}
                >
                  <Check className={cn("size-3.5", active ? "opacity-100" : "opacity-0")} />
                  {t(option.label)}
                </button>
              );
            })}
          </PopoverContent>
        </Popover>
      </div>

      <div className="min-h-0 flex-1 space-y-1 workspace-scroll overflow-y-auto pr-1">
        {providers.length === 0 ? (
          <p className="px-2 py-1 text-xs text-muted-foreground">{t("No providers yet.")}</p>
        ) : visible.length === 0 ? (
          <p className="px-2 py-1 text-xs text-muted-foreground">{t("Nothing matches.")}</p>
        ) : (
          visible.map((provider) => {
            const usable = provider.enabled && provider.apiKeys.length > 0;
            const isSelected = provider.id === selectedId;
            return (
              <div
                key={provider.id}
                className={cn(
                  "group/provider flex w-full items-center gap-1 rounded-md transition-colors",
                  isSelected ? "bg-primary/10 text-primary font-medium" : "hover:bg-muted/60"
                )}
              >
                <button
                  type="button"
                  onClick={() => onSelect(provider.id)}
                  aria-current={isSelected}
                  title={provider.name}
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-2 rounded-md py-2 pl-2 text-left text-[13px]",
                    !usable && !isSelected && "text-muted-foreground"
                  )}
                >
                  <span
                    aria-hidden
                    className={cn("size-1.5 shrink-0 rounded-full", usable ? "bg-green-500" : "bg-muted-foreground/40")}
                  />
                  <span className="truncate">{provider.name}</span>
                </button>

                <div className="group/actions relative grid h-7 min-w-8 shrink-0 place-items-center">
                  <Badge
                    variant="secondary"
                    className={cn(
                      "px-1.5 text-[10px] tabular-nums transition-opacity group-hover/provider:opacity-0 group-focus-within/actions:opacity-0",
                      actionsId === provider.id && "opacity-0"
                    )}
                    aria-label={t("{name} models", { name: provider.name })}
                  >
                    {provider.models.length}
                  </Badge>
                  <Popover
                    open={actionsId === provider.id}
                    onOpenChange={(open) => setActionsId(open ? provider.id : null)}
                  >
                    <PopoverTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="absolute inset-y-0 left-1/2 -translate-x-1/2 size-7 text-muted-foreground opacity-0 transition-opacity group-hover/provider:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                        aria-label={t("Actions for {name}", { name: provider.name })}
                        title={t("More actions")}
                      >
                        <EllipsisVertical className="size-4" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent
                      align="end"
                      className="flex w-40 flex-col p-1 [&_button]:h-8 [&_button]:justify-start"
                    >
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setActionsId(null);
                          onDuplicate(provider);
                        }}
                      >
                        <Copy className="size-3.5" />
                        {t("Duplicate")}
                      </Button>
                      <Button
                        variant="ghost"
                        className="text-destructive hover:text-destructive"
                        onClick={() => {
                          setActionsId(null);
                          onDelete(provider);
                        }}
                      >
                        <Trash2 className="size-3.5" />
                        {t("Delete")}
                      </Button>
                    </PopoverContent>
                  </Popover>
                </div>
              </div>
            );
          })
        )}
      </div>

      <Button type="button" variant="outline" size="sm" onClick={onAdd} className="shrink-0">
        <Plus className="mr-1.5 size-3.5" />
        {t("Add provider")}
      </Button>
    </div>
  );
}
