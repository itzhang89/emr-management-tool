import {useT} from "@/i18n";
import type { ReactNode } from "react";
import { Table2 } from "lucide-react";
import { DbKindIcon } from "@/components/dbhub/DbKindIcon";
import { useDbConnections } from "@/hooks/useDbHub";
import { GLUE_TAB, connectionTabValue } from "@/components/dbhub/tabs";
import { cn } from "@/lib/utils";

/**
 * The second-level list under the DBHub sidebar item (user request: "DBHub
 * 二级展示 Glue Catalog 和其它 enable 的数据库"): one entry for the Glue
 * workspace plus one per connection pinned with Show-as-tab, so the user can
 * jump straight to a database's query page without landing on the Overview
 * first. Renders only while DBHub is the active page; the parent keeps it
 * mounted to avoid refetch churn on every page switch.
 */
export function DbHubSubNav({
  activeSubTab,
  onSelect,
  collapsed
}: {
  /** The DbHubPage tab value currently shown; undefined when DBHub is inactive. */
  activeSubTab?: string;
  onSelect: (tabValue: string) => void;
  collapsed: boolean;
}) {
  const t=useT();
  const connectionsQuery = useDbConnections();
  const connections = (connectionsQuery.data ?? []).filter(
    (connection) => connection.showAsTab
  );

  // Each connection carries its engine's own glyph — the same `DbKindIcon` the
  // tab bar and the Overview card use — so the list reads MySQL / PostgreSQL / SQL Server /
  // Yellowbrick at a glance instead of three identical cylinders.
  const entries: { value: string; label: string; icon: ReactNode }[] = [
    {
      value: GLUE_TAB,
      label: t("Glue Catalog"),
      icon: <Table2 className="size-3 shrink-0" aria-hidden />
    },
    ...connections.map((connection) => ({
      value: connectionTabValue(connection.id),
      label: connection.name,
      icon: <DbKindIcon kind={connection.kind} className="size-3 max-w-none" />
    }))
  ];

  return (
    <div className="ml-5 space-y-0.5 border-l pl-1" role="list" aria-label="DBHub data sources">
      {entries.map((entry) => {
        const active = entry.value === activeSubTab;
        return (
          <button
            key={entry.value}
            type="button"
            role="listitem"
            aria-label={entry.label}
            title={entry.label}
            onClick={() => onSelect(entry.value)}
            className={cn(
              "flex h-7 w-full items-center gap-2 overflow-hidden rounded-md px-1.5 text-left text-xs transition-colors",
              active
                ? "bg-primary/10 font-medium text-primary"
                : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            )}
          >
            {entry.icon}
            <span
              className="min-w-0 truncate transition-opacity duration-200 aria-hidden:opacity-0 motion-reduce:transition-none"
              aria-hidden={collapsed}
            >
              {entry.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}
