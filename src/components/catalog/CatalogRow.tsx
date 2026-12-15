import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem
} from "@/components/ui/context-menu";
import { useT } from "@/i18n";
import { toast } from "sonner";
import type { ReactNode } from "react";
import { Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * One row of a catalogue level — a database, a schema, a table.
 *
 * The trailing details button is optional in the strongest sense: a workspace
 * with no metadata to show passes no `onShowInfo` and gets no button, rather
 * than a disabled one inviting a click that goes nowhere.
 */
export function CatalogRow({
  name,
  icon,
  selected = false,
  emphasis = false,
  onSelect,
  infoLabel,
  infoTooltip,
  menu,
  onNewQuery,
  qualified,
  onShowInfo
}: {
  name: string;
  icon?: ReactNode;
  selected?: boolean;
  /** Heavier weight for the names that are containers rather than data. */
  emphasis?: boolean;
  onSelect: () => void;
  /** The button's accessible name; omitted → no details button. */
  infoLabel?: string;
  infoTooltip?: string;
  menu?: ReactNode;
  onNewQuery?: () => void;
  qualified?: string;
  onShowInfo?: () => void;
}) {
  const t = useT();
  const copy = useCopy();
  const row = (
    <div
      className={cn(
        "group flex h-8 w-full items-center rounded-md px-1 hover:bg-muted focus-within:bg-muted",
        selected && "bg-primary/10 text-primary hover:bg-primary/10 focus-within:bg-primary/10"
      )}
    >
      <button
        data-entry
        title={name}
        aria-label={name}
        aria-current={selected || undefined}
        type="button"
        className="flex min-w-0 flex-1 items-center h-full scroll-mt-9 gap-2 px-1 text-left text-[13px]"
        onClick={onSelect}
      >
        {icon}
        <span className={cn("flex min-w-0", emphasis && "font-medium")}>
          <span className="truncate">{name.length > 22 ? name.slice(0, -9) : name}</span>
          {name.length > 22 && <span className="shrink-0">{name.slice(-9)}</span>}
        </span>
      </button>
      {onShowInfo ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={cn(
                "size-7 shrink-0 text-muted-foreground",
                !selected && "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
              )}
              aria-label={infoLabel}
              onClick={(event) => {
                event.stopPropagation();
                onShowInfo();
              }}
            >
              <Info className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{infoTooltip}</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
      <ContextMenuContent>
        {onNewQuery && <ContextMenuItem onSelect={onNewQuery}>{t("Generate SELECT in new tab")}</ContextMenuItem>}
        {onShowInfo && <ContextMenuItem onSelect={onShowInfo}>{infoTooltip}</ContextMenuItem>}
        <ContextMenuItem onSelect={() => void copy(name)}>{t("Copy name")}</ContextMenuItem>
        {qualified && (
          <ContextMenuItem onSelect={() => void copy(qualified)}>{t("Copy qualified name")}</ContextMenuItem>
        )}
        {menu}
      </ContextMenuContent>
    </ContextMenu>
  );
}

function useCopy() {
  const t = useT();
  return async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t("Copied"));
    } catch {
      toast.error(t("Copy failed"));
    }
  };
}
export function DdlMenuItem({ ddl }: { ddl: string }) {
  const t = useT();
  const copy = useCopy();
  return <ContextMenuItem onSelect={() => void copy(ddl)}>{t("Copy DDL")}</ContextMenuItem>;
}
