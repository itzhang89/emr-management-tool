import { useEffect, useState } from "react";
import { GlueCatalogTab, type GlueDrafts } from "@/components/dbhub/workspace/GlueCatalogTab";
import { ConnectionQueryTab } from "@/components/dbhub/workspace/ConnectionQueryTab";
import { OverviewPanel } from "@/components/dbhub/overview/OverviewPanel";
import { DbKindIcon } from "@/components/dbhub/DbKindIcon";
import { PersistMount } from "@/components/layout/PersistMount";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDbConnections } from "@/hooks/useDbHub";
import { useT } from "@/i18n";

import { GLUE_TAB, OVERVIEW_TAB, connectionTabValue } from "@/components/dbhub/tabs";

export function DbHubPage({
  initialTab,
  glueDrafts,
  onTabChange,
  onOpenS3,
  onOpenAiAssistant
}: {
  /** Sidebar navigation and the workspace strip share a single selected source. */
  initialTab?: string;
  glueDrafts?: GlueDrafts;
  onTabChange?: (tab: string) => void;
  onOpenS3?: (uri: string) => void;
  onOpenAiAssistant?: () => void;
}) {
  const t = useT();
  const connectionsQuery = useDbConnections();
  const connections = connectionsQuery.data ?? [];
  const [activeTab, setActiveTab] = useState(initialTab ?? OVERVIEW_TAB);

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);

  const selectTab = (tab: string) => {
    setActiveTab(tab);
    onTabChange?.(tab);
  };
  const [opened, setOpened] = useState<string[]>(() =>
    initialTab?.startsWith("connection:") ? [initialTab.slice(11)] : []
  );
  const dynamicTabs = connections.filter((connection) => connection.showAsTab || opened.includes(connection.id));
  const openConnection = (id: string) => {
    if (!connections.some((item) => item.id === id && item.showAsTab))
      setOpened((current) => (current.includes(id) ? current : [...current, id]));
    selectTab(connectionTabValue(id));
  };
  useEffect(() => {
    if (
      connectionsQuery.isFetched &&
      activeTab.startsWith("connection:") &&
      !dynamicTabs.some((c) => connectionTabValue(c.id) === activeTab)
    ) {
      setActiveTab(OVERVIEW_TAB);
      onTabChange?.(OVERVIEW_TAB);
    }
  }, [connectionsQuery.isFetched, activeTab, dynamicTabs, onTabChange]);
  const tabStyle =
    "h-9 shrink-0 rounded-none border-b-2 border-transparent! px-1 text-[13px] data-[state=active]:bg-transparent data-[state=active]:text-primary data-[state=active]:border-primary! data-[state=active]:shadow-none";

  return (
    // `h-full`, not `calc(100vh-3rem)`: the shell pins itself to the viewport
    // and `main` is the only thing between them, so the page now measures
    // whatever `main` actually has instead of re-deriving it from the window
    // (which silently went stale as soon as anything else changed the shell's
    // height). Every tab then scrolls inside itself and the page never hands
    // its overflow to the window.
    <div className="flex h-full min-h-0 min-w-0 flex-col gap-2 overflow-hidden">
      <Tabs value={activeTab} onValueChange={selectTab} className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
        <TabsList className="workspace-scroll h-auto min-h-9 w-full shrink-0 justify-start gap-5 overflow-x-auto rounded-none border-b bg-transparent p-0">
          <TabsTrigger className={tabStyle} value={OVERVIEW_TAB}>
            {t("Overview")}
          </TabsTrigger>
          <TabsTrigger className={tabStyle} value={GLUE_TAB}>
            {t("Glue Catalog")}
          </TabsTrigger>
          {dynamicTabs.map((connection) => (
            <TabsTrigger className={tabStyle} key={connection.id} value={connectionTabValue(connection.id)}>
              <DbKindIcon kind={connection.kind} className="mr-1.5 size-3.5" />
              <span className="max-w-48 truncate" title={connection.name}>
                {connection.name}
              </span>
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent
          value={OVERVIEW_TAB}
          forceMount
          className="mt-0 min-h-0 min-w-0 flex-1 overflow-hidden data-[state=inactive]:hidden"
        >
          <PersistMount visible={activeTab === OVERVIEW_TAB} className="h-full min-h-0">
            <OverviewPanel onOpen={openConnection} />
          </PersistMount>
        </TabsContent>

        <TabsContent
          value={GLUE_TAB}
          forceMount
          className="mt-0 hidden min-h-0 min-w-0 flex-1 overflow-hidden data-[state=active]:flex"
        >
          <PersistMount visible={activeTab === GLUE_TAB} className="flex min-h-0 w-full flex-col">
            <GlueCatalogTab drafts={glueDrafts} onOpenS3={onOpenS3} active={activeTab === GLUE_TAB} />
          </PersistMount>
        </TabsContent>

        {dynamicTabs.map((connection) => {
          const value = connectionTabValue(connection.id);
          return (
            <TabsContent
              key={connection.id}
              value={value}
              forceMount
              className="mt-0 hidden min-h-0 min-w-0 flex-1 overflow-hidden data-[state=active]:flex"
            >
              <PersistMount visible={activeTab === value} className="flex min-h-0 w-full flex-col">
                <ConnectionQueryTab
                  connection={connection}
                  active={activeTab === value}
                  onOpenAiAssistant={onOpenAiAssistant}
                />
              </PersistMount>
            </TabsContent>
          );
        })}
      </Tabs>
    </div>
  );
}
