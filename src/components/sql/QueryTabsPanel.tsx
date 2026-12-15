import { useLayoutEffect, useRef } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";

/**
 * The SQL editor's own tab strip — one entry per open editor.
 *
 * Same shape as `ResultTabsPanel`, deliberately: the two strips sit one above
 * the other, and a result tab and an editor tab that looked different would
 * read as different kinds of thing when they are the same gesture.
 *
 * It lives beside `ResultTabsPanel` rather than inside either workspace because
 * both of them keep editors this way: the JDBC connections and the Glue
 * catalog. Which is also why nothing here knows what an editor *is* — the tabs
 * arrive as a title and a tooltip, and the body arrives as `children`.
 *
 * The `+` is part of the strip rather than the toolbar because that is where
 * the tabs are — a new editor is a new tab, and nothing else on the page is.
 */

export interface QueryTabStripItem {
  id: string;
  title: string;
  /** Revealed on hover — enough of the statement to tell two apart. */
  sql?: string;
  resultTabs?: readonly unknown[];
  /**
   * False pins the tab open. The strip already hides the X when it holds a
   * single tab, but a workspace can also mix in tabs of another kind — Glue's
   * metadata pane sits in the same strip — and then "the last editor" is not
   * "the last tab", which only the workspace knows.
   */
  closable?: boolean;
}

/** An untouched starter statement can be replaced, a restored or edited draft cannot. */
export function needsNewEditor(tab: QueryTabStripItem, edited: ReadonlySet<string>) {
  if (!tab.sql?.trim()) return false;
  return tab.sql !== "SELECT 1;" || edited.has(tab.id) || Boolean(tab.resultTabs?.length);
}

/**
 * What the next editor tab is called. Numbered from the highest one in use
 * rather than from the count, so closing "Query 2" does not hand its name to
 * the next tab while a "Query 3" is still open beside it.
 *
 * It is here rather than in a workspace because the name is the strip's to
 * give: both workspaces open editors into the same strip, and two of them
 * numbering tabs differently would show.
 */
export function nextQueryTitle(tabs: ReadonlyArray<{ title: string }>): string {
  const used = tabs
    .map((tab) => /^Query (\d+)$/.exec(tab.title)?.[1])
    .filter((index): index is string => index !== undefined)
    .map(Number);
  return `Query ${(used.length ? Math.max(...used) : 0) + 1}`;
}

export function QueryTabsPanel<T extends QueryTabStripItem>({
  tabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onNewTab,
  newTabShortcut,
  children
}: {
  tabs: T[];
  activeTabId: string;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onNewTab: () => void;
  /** Named in the `+` tooltip, so the button teaches the key that does it. */
  newTabShortcut?: string;
  /** The active tab's body. The strip owns the lookup, so callers needn't. */
  children: (activeTab: T) => React.ReactNode;
}) {
  const t = useT();
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    strip.current?.querySelector("[aria-current=true]")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeTabId]);
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? tabs[0];

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-[10px] border bg-card">
      <div className="flex shrink-0 items-center border-b bg-muted/50">
        <div ref={strip} className="workspace-scroll flex min-w-0 items-center overflow-x-auto">
          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            return (
              <div
                key={tab.id}
                className={cn(
                  "group flex max-w-[150px] shrink-0 items-center gap-0 border-r px-1 transition-colors",
                  isActive ? "border-border bg-card" : "border-transparent hover:bg-muted/60"
                )}
              >
                <button
                  type="button"
                  className={cn(
                    "h-8 min-w-0 truncate px-2 text-left text-xs",
                    isActive ? "font-semibold text-primary" : "text-muted-foreground hover:text-foreground"
                  )}
                  aria-current={isActive || undefined}
                  title={tab.sql?.trim() || tab.title}
                  onClick={() => onSelectTab(tab.id)}
                >
                  {tab.title}
                </button>
                {tab.closable !== false && tabs.length > 1 ? (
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
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7 shrink-0"
              aria-label={t("New query tab")}
              onClick={onNewTab}
            >
              <Plus className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {t("New query tab")}
            {newTabShortcut ? ` · ${newTabShortcut}` : ""}
          </TooltipContent>
        </Tooltip>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{activeTab ? children(activeTab) : null}</div>
    </div>
  );
}
