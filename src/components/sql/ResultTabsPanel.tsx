import { useLayoutEffect, useRef } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";

/**
 * The result tab strip every workspace shares.
 *
 * It knows five scalar facts about a tab and nothing else. Athena's tabs carry
 * a query execution and a paged result set; a JDBC connection's carry a
 * materialised result and the moment it ran. Neither type is renamed or merged
 * — the strip takes the handful of fields it actually renders, and each side
 * hands its own body to `children`.
 */

export interface ResultTabStripItem {
  id: string;
  title: string;
  /** Revealed on hover — the full statement behind a shortened title. */
  tooltip?: string;
  /** Drives the amber "still going" marker on an inactive tab. */
  running?: boolean;
}

export function ResultTabsPanel<T extends ResultTabStripItem>({
  tabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  children,
  emptyLabel
}: {
  tabs: T[];
  activeTabId: string;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  /** The active tab's body. The strip owns the lookup, so callers needn't. */
  children: (activeTab: T) => React.ReactNode;
  emptyLabel?: string;
}) {
  const t = useT();
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    strip.current?.querySelector("[aria-current=true]")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeTabId]);
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? tabs[0];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        ref={strip}
        className="workspace-scroll mr-9 flex min-h-8 shrink-0 items-center gap-2 overflow-x-auto px-2"
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          const running = Boolean(tab.running);
          return (
            <div
              key={tab.id}
              className={cn(
                "group flex max-w-[140px] shrink-0 items-center gap-0 border-b-2 px-0.5 transition-colors",
                isActive ? "border-primary! text-primary" : "border-transparent! hover:bg-muted/60"
              )}
            >
              <button
                type="button"
                className={cn(
                  "h-8 min-w-0 truncate px-2 text-left text-xs",
                  isActive ? "font-medium text-primary" : "text-muted-foreground hover:text-foreground",
                  running && !isActive && "text-amber-600 dark:text-amber-400"
                )}
                aria-current={isActive || undefined}
                title={tab.tooltip || tab.title}
                onClick={() => onSelectTab(tab.id)}
              >
                {running ? "● " : ""}
                {tab.title}
              </button>
              {tabs.length > 1 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={cn(
                    "size-7 shrink-0",
                    !isActive && "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                  )}
                  aria-label={t("Close {title}", { title: tab.title })}
                  onClick={() => onCloseTab(tab.id)}
                >
                  <X className="size-3.5" />
                </Button>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-t">
        {activeTab ? (
          children(activeTab)
        ) : (
          <p className="p-3 text-xs text-muted-foreground">{emptyLabel ?? t("No result tabs.")}</p>
        )}
      </div>
    </div>
  );
}
