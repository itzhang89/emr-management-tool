import { ArrowLeft, X, PanelLeftClose, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";

/**
 * The catalogue toolbar every workspace shares: step back a level, filter what
 * is listed, refetch it, and get the panel out of the way.
 *
 * The buttons are optional by prop rather than by a `variant`, because that is
 * how the workspaces genuinely differ — one has a level to go back to and the
 * other may not, and a button that renders but does nothing is worse than one
 * that is absent.
 */
export function CatalogToolbar({
  backLabel,
  onBack,
  filter,
  onFilterChange,
  filterPlaceholder,
  onRefresh,
  refreshing,
  onCollapse,
  collapseShortcut
}: {
  /** The back button's accessible name; omitted → no back button. */
  backLabel?: string;
  onBack?: () => void;
  filter: string;
  onFilterChange: (value: string) => void;
  filterPlaceholder: string;
  onRefresh: () => void;
  refreshing: boolean;
  onCollapse?: () => void;
  collapseShortcut?: string;
}) {
  const t = useT();

  return (
    <div className="border-b">
      <div className="flex items-center h-10 px-2">
        {backLabel && onBack ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            data-back
            title={backLabel}
            aria-label={backLabel}
            onClick={onBack}
          >
            <ArrowLeft className="size-3.5" />
          </Button>
        ) : null}
        <span className="flex-1 px-1 text-[13px] font-semibold">{t("Data catalog")}</span>{" "}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={onRefresh}
          title={t("Refresh catalog")}
          aria-label={t("Refresh catalog")}
        >
          <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
        </Button>
        {onCollapse ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7"
                aria-label={t("Collapse catalog panel")}
                onClick={onCollapse}
              >
                <PanelLeftClose className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {t("Hide catalog")}
              {collapseShortcut ? ` · ${collapseShortcut}` : ""}
            </TooltipContent>
          </Tooltip>
        ) : null}
      </div>{" "}
      <div className="relative mx-2 mb-2">
        <Search className="pointer-events-none absolute top-2 left-2 size-3.5 text-muted-foreground" />
        <Input
          aria-label={filterPlaceholder}
          value={filter}
          onChange={(event) => onFilterChange(event.target.value)}
          placeholder={filterPlaceholder}
          className="h-8 pl-7 pr-8 text-xs"
        />
        {filter && (
          <Button
            data-clear
            type="button"
            variant="ghost"
            size="icon"
            className="absolute right-0.5 top-0.5 size-7"
            aria-label={t("Clear filter")}
            onClick={() => onFilterChange("")}
          >
            <X className="size-3.5" />
          </Button>
        )}
      </div>
    </div>
  );
}
