import { HistorySyncSidebar } from "@/components/emr/HistorySync";
import { useDiscardChanges } from "@/components/layout/DiscardChanges";
import { WorkspaceDraft } from "@/components/layout/WorkspaceDraft";
import type { TemplateDestination } from "@/components/templates/JobTemplatePicker";
import { writeSubmitJobLastTemplate } from "@/services/submitJobFormStorage";
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { Check, Cloud, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AboutDialog } from "@/components/help/AboutDialog";
import { KeyboardShortcutKey } from "@/components/help/KeyboardShortcutKey";
import { getNavigationShortcut, getShortcutPrimaryKey, SHORTCUT_IDS } from "@/data/keyboardShortcuts";
import { ShortcutsDialog } from "@/components/help/ShortcutsDialog";
import { UpdateDownloadPercentage } from "@/components/help/UpdateDownloadPercentage";
import { UpdateAvailableIcon } from "@/components/icons/UpdateAvailableIcon";
import { canActivateAwsAccount, useAwsAccountActivation } from "@/components/settings/AwsAccountActivation";
import { SessionExpiryLabel } from "@/components/settings/SessionExpiryLabel";
import { useAwsAccounts } from "@/hooks/useAwsSettings";
import { useT, type Translator } from "@/i18n";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { formatModShortcut, getPageNavigationIndex, isAccountSwitchKey, isFocusTraversalKey, isImeComposing, isPageCycleNextKey, isPageCyclePreviousKey, isSettingsShortcut, isShortcutsHelpKey, isSidebarToggleKey } from "@/lib/keyboardShortcut";
import { isTauriRuntime } from "@/lib/tauriRuntime";
import { SubmitJobPage } from "@/pages/SubmitJobPage";
import { bottomNavItems, navigationGroups, type NavItem, type PageId } from "@/pages/pageMeta";
import type { JobRunSummary } from "@/types/domain";
import type { GlueDrafts } from "@/components/dbhub/workspace/GlueCatalogTab";
import { OVERVIEW_TAB } from "@/components/dbhub/tabs";
import type { LogTabIntent } from "@/pages/JobHistoryPage";
import type { S3ObjectIntent } from "@/pages/S3BrowserPage";
import { DbHubSubNav } from "@/components/layout/DbHubSubNav";
import { PageLoader } from "@/components/layout/PageLoader";
import { appUpdater, type UpdateCheckResult } from "@/services/appUpdater";
import { getReleaseInfo } from "@/services/releaseInfo";
import { bindHelpMenuEvents } from "@/services/helpMenuEvents";
import { getAdjacentPageId, getPageIdByNavigationIndex } from "@/services/pageNavigation";
import type { DashboardHistoryIntent, DashboardHistoryQuery } from "@/services/jobRunStats";
import { parseS3PathInput, parseS3ObjectUri } from "@/services/s3PathUtils";
import { useSessionStore } from "@/stores/sessionStore";

const loadDashboardPage = () => import("@/pages/DashboardPage");
const DashboardPage = lazy(() => loadDashboardPage().then((module) => ({ default: module.DashboardPage })));
function preloadDashboard() {
  void loadDashboardPage().then(({ preloadDashboardCharts }) => preloadDashboardCharts()).catch(() => undefined);
}
const JobHistoryPage = lazy(() => import("@/pages/JobHistoryPage").then((module) => ({ default: module.JobHistoryPage })));
const TemplatesPage = lazy(() => import("@/pages/TemplatesPage").then((module) => ({ default: module.TemplatesPage })));
const VirtualClustersPage = lazy(() =>
  import("@/pages/VirtualClustersPage").then((module) => ({ default: module.VirtualClustersPage }))
);
const S3BrowserPage = lazy(() => import("@/pages/S3BrowserPage").then((module) => ({ default: module.S3BrowserPage })));
const DbHubPage = lazy(() =>
  import("@/pages/DbHubPage").then((module) => ({ default: module.DbHubPage }))
);
const SecretsPage = lazy(() =>
  import("@/pages/SecretsPage").then((module) => ({ default: module.SecretsPage }))
);
const SettingsPage = lazy(() => import("@/pages/SettingsPage").then((module) => ({ default: module.SettingsPage })));
const AiAssistantPage = lazy(() =>
  import("@/pages/AiAssistantPage").then((module) => ({ default: module.AiAssistantPage }))
);

type AvailableUpdate = Extract<UpdateCheckResult, { status: "available" }>;

const sidebarTextClass = "min-w-0 overflow-hidden transition-opacity delay-[80ms] duration-100 aria-hidden:pointer-events-none aria-hidden:opacity-0 aria-hidden:delay-0 motion-reduce:transition-none";

export function AppShell() {
  const t = useT();
  const releaseInfo = getReleaseInfo();
  const [activePage, setActivePage] = useState<PageId>("submit");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [accountDialogOpen, setAccountDialogOpen] = useState(false);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const accountListRef = useRef<HTMLDivElement>(null);
  const selectedAccountRef = useRef<HTMLDivElement>(null);
  const accountOptionId = useId();
  const [shortcutsDialogOpen, setShortcutsDialogOpen] = useState(false);
  const [aboutDialogOpen, setAboutDialogOpen] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<AvailableUpdate | null>(null);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [downloadPercent, setDownloadPercent] = useState<number | null>(null);
  // Keep sidebar navigation in sync with data source tabs.
  const [dbHubTabIntent, setDbHubTabIntent] = useState<string>();
  // Which job's logs the Job History page should open, as a one-shot token.
  // The job itself also rides in the session store (JobRunsPanel writes it);
  // the nonce is what makes each request distinct, so a tab the user closed
  // does not come back the next time the page re-renders.
  const [logTabIntent, setLogTabIntent] = useState<LogTabIntent>();
  const [failureHistoryIntent, setFailureHistoryIntent] = useState<DashboardHistoryIntent>();
  const [s3ObjectIntent, setS3ObjectIntent] = useState<S3ObjectIntent>();
  const [, startPageTransition] = useTransition();
  const accounts = useAwsAccounts();
  const accountList = accounts.data ?? [];
  const activeAccount = accountList.find((account) => account.isActive);
  const selectedAccount = accountList.find((account) => account.id === selectedAccountId) ?? activeAccount ?? accountList[0];
  const { activateAccount: requestAccountActivation, authenticationDialog, isActivating } = useAwsAccountActivation();
  const glueDrafts = useMemo<GlueDrafts>(() => ({ tabs: [] }), [activeAccount?.id]);
  const draft = useRef(0);
  const { requestLeave, dialog: discardDialog } = useDiscardChanges();
  const leaveWorkspace = useCallback((leave: () => void, stay?: () => void) => {
    requestLeave(draft.current > 0, leave, stay);
  }, [requestLeave]);
  const [destination, setDestination] = useState<TemplateDestination>("appConfig");
  const manageTemplates = useCallback((next: TemplateDestination) => {
    leaveWorkspace(() => {
      setDestination(next);
      startPageTransition(() => setActivePage("templates"));
    });
  }, [leaveWorkspace]);
  const applyTemplate = useCallback((id: string) => {
    if (!activeAccount) return;
    leaveWorkspace(() => {
      writeSubmitJobLastTemplate(activeAccount.id, id);
      startPageTransition(() => setActivePage("submit"));
    });
  }, [activeAccount, leaveWorkspace]);
  // Logs live inside Job History now: go there and ask for a tab.
  const openLogsPage = useCallback((job: JobRunSummary) => {
    leaveWorkspace(() => {
      setFailureHistoryIntent(undefined);
      setLogTabIntent((current) => ({
        jobId: job.id,
        virtualClusterId: job.virtualClusterId,
        nonce: (current?.nonce ?? 0) + 1
      }));
      startPageTransition(() => setActivePage("history"));
    });
  }, [leaveWorkspace]);
  const openSubmitPage = useCallback(() => {
    startPageTransition(() => setActivePage("submit"));
  }, []);
  const openS3Object = useCallback((uri: string) => {
    const object = parseS3ObjectUri(uri);
    if (!activeAccount || !object) return;
    leaveWorkspace(() => {
      startPageTransition(() => {
        setS3ObjectIntent({ ...object, accountId: activeAccount.id });
        setActivePage("s3");
      });
    });
  }, [activeAccount, leaveWorkspace]);
  const openS3Folder = useCallback((uri: string) => {
    const folder = parseS3PathInput(uri);
    if (!folder || !activeAccount) return;
    leaveWorkspace(() => {
      startPageTransition(() => {
        setS3ObjectIntent({ ...folder, key: "", accountId: activeAccount.id });
        setActivePage("s3");
      });
    });
  }, [activeAccount, leaveWorkspace]);
  const consumeS3ObjectIntent = useCallback((intent: S3ObjectIntent) => {
    setS3ObjectIntent((current) => current === intent ? undefined : current);
  }, []);
  const openFailedJobHistory = useCallback((query: DashboardHistoryQuery) => {
    if (!activeAccount) return;
    startPageTransition(() => {
      useSessionStore.getState().setSelectedVirtualClusterId(query.virtualClusterId);
      setLogTabIntent(undefined);
      setFailureHistoryIntent({ ...query, accountId: activeAccount.id });
      setActivePage("history");
    });
  }, [activeAccount]);
  const openAiAssistantPage = useCallback(() => {
    leaveWorkspace(
      () => startPageTransition(() => setActivePage("ai")),
      () => useSessionStore.getState().setPendingAiAnalyze(undefined)
    );
  }, [leaveWorkspace]);
  const navigateToPage = useCallback((page: PageId) => {
    if (page === activePage) return;
    leaveWorkspace(() => {
      setDestination("appConfig");
      startPageTransition(() => {
        setFailureHistoryIntent(undefined);
        setActivePage(page);
      });
    });
  }, [activePage, leaveWorkspace]);
  // Sidebar sub-navigation: jump straight into a DBHub tab (Glue Catalog or a
  // pinned connection's workspace).
  const openDbHubTab = useCallback((tabValue: string) => {
    leaveWorkspace(() => {
      startPageTransition(() => {
        setDbHubTabIntent(tabValue);
        setActivePage("glue");
      });
    });
  }, [leaveWorkspace]);
  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((collapsed) => !collapsed);
  }, []);
  const initializeAccountSelection = useCallback(() => {
    const activeId = accounts.data?.find((account) => account.isActive)?.id;
    setSelectedAccountId(activeId ?? accounts.data?.[0]?.id ?? null);
  }, [accounts.data]);
  const openAccountDialog = useCallback(() => {
    initializeAccountSelection();
    setAccountDialogOpen(true);
  }, [initializeAccountSelection]);
  const handleAccountDialogOpenChange = useCallback(
    (open: boolean) => {
      if (open) {
        initializeAccountSelection();
      } else {
        setSelectedAccountId(null);
      }
      setAccountDialogOpen(open);
    },
    [initializeAccountSelection]
  );
  const activateAccount = useCallback(
    (accountId: string) => {
      const account = accounts.data?.find((item) => item.id === accountId);
      if (isActivating || !account) return;
      if (!canActivateAwsAccount(account)) {
        handleAccountDialogOpenChange(false);
        return;
      }

      leaveWorkspace(() => {
        requestAccountActivation(account, {
          onSuccess: () => handleAccountDialogOpenChange(false),
          onAuthRequired: () => handleAccountDialogOpenChange(false)
        });
      });
    },
    [accounts.data, leaveWorkspace, handleAccountDialogOpenChange, isActivating, requestAccountActivation]
  );
  const cycleAccountSelection = useCallback((direction: 1 | -1 = 1) => {
    if (accountList.length === 0) return;
    const currentIndex = accountList.findIndex((account) => account.id === selectedAccount?.id);
    const nextIndex = (currentIndex + direction + accountList.length) % accountList.length;
    setSelectedAccountId(accountList[nextIndex]?.id ?? null);
    accountListRef.current?.focus({ preventScroll: true });
  }, [accountList, selectedAccount?.id]);
  const sidebarToggleShortcut = formatModShortcut("/");
  const accountSwitchShortcut = getShortcutPrimaryKey(SHORTCUT_IDS.ACCOUNT_SWITCH);

  useEffect(() => {
    if (accountDialogOpen) selectedAccountRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [accountDialogOpen, selectedAccount?.id]);

  useEffect(() => {
    let unbindMenuEvents = () => {};

    void bindHelpMenuEvents({
      onShowShortcuts: () => setShortcutsDialogOpen(true),
      onShowAbout: () => setAboutDialogOpen(true)
    }).then((unbind) => {
      unbindMenuEvents = unbind;
    });

    return () => {
      unbindMenuEvents();
    };
  }, []);

  // Check once after launch; only surface a button when a newer build exists.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await appUpdater.checkForUpdate();
        if (cancelled || result.status !== "available") return;
        setAvailableUpdate(result);
      } catch {
        // Startup checks stay silent — the user can still update from About.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const installAvailableUpdate = useCallback(async () => {
    if (!availableUpdate || installingUpdate) return;
    setInstallingUpdate(true);
    try {
      await availableUpdate.install(setDownloadPercent);
      setAvailableUpdate(null);
      toast.success(t("Update installed. Restart the app to use the new version."));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to install update.");
    } finally {
      setInstallingUpdate(false);
      setDownloadPercent(null);
    }
  }, [availableUpdate, installingUpdate, t]);

  useEffect(() => {
    function preventUnhandledTab(event: KeyboardEvent) {
      if (event.defaultPrevented || isImeComposing(event) || !isFocusTraversalKey(event)) return;
      if (document.querySelector("[data-control-navigation]")) return;
      event.preventDefault();
    }

    // Page shortcuts run on document before the event reaches this fallback.
    window.addEventListener("keydown", preventUnhandledTab);
    return () => window.removeEventListener("keydown", preventUnhandledTab);
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isSidebarToggleKey(event)) {
        event.preventDefault();
        toggleSidebar();
        return;
      }

      if (isAccountSwitchKey(event)) {
        if (!accountDialogOpen && event.target instanceof Element && event.target.closest('[role="dialog"]')) return;
        event.preventDefault();
        event.stopPropagation();
        if (isActivating) return;
        if (accountDialogOpen) {
          cycleAccountSelection();
        } else {
          openAccountDialog();
        }
        return;
      }

      if (!accountDialogOpen && !shortcutsDialogOpen && !document.querySelector('[role="dialog"], [role="alertdialog"]')) {
        if (isSettingsShortcut(event)) {
          event.preventDefault();
          navigateToPage("settings");
          return;
        }

        if (isPageCyclePreviousKey(event)) {
          event.preventDefault();
          navigateToPage(getAdjacentPageId(activePage, -1));
          return;
        }

        if (isPageCycleNextKey(event)) {
          event.preventDefault();
          navigateToPage(getAdjacentPageId(activePage, 1));
          return;
        }

        const navigationIndex = getPageNavigationIndex(event);
        if (navigationIndex !== null) {
          const pageId = getPageIdByNavigationIndex(navigationIndex);
          if (pageId) {
            event.preventDefault();
            navigateToPage(pageId);
          }
          return;
        }
      }

      if (isTauriRuntime()) return;
      if (!isShortcutsHelpKey(event)) return;

      event.preventDefault();
      setShortcutsDialogOpen(true);
    };

    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, [
    accountDialogOpen,
    activePage,
    cycleAccountSelection,
    isActivating,
    navigateToPage,
    openAccountDialog,
    shortcutsDialogOpen,
    toggleSidebar
  ]);

  const activePageContent = useMemo(() => {
    switch (activePage) {
      case "dashboard":
        return <DashboardPage accounts={accountList} onHistory={() => navigateToPage("history")} initialView={failureHistoryIntent?.accountId === activeAccount?.id ? failureHistoryIntent?.view : undefined} onOpenFailedJob={openFailedJobHistory} />;
      case "submit":
        return <SubmitJobPage onOpenClusters={() => navigateToPage("clusters")} onManage={manageTemplates} onOpenS3={openS3Object} onOpenLogs={openLogsPage} onOpenAiAssistant={openAiAssistantPage} />;
      case "history":
        return (
          <JobHistoryPage
            logTabIntent={logTabIntent}
            initialFailureQuery={failureHistoryIntent}
            onBackToDashboard={() => startPageTransition(() => setActivePage("dashboard"))}
            onOpenSubmit={openSubmitPage}
            onOpenS3={openS3Object}
            onOpenAiAssistant={openAiAssistantPage}
          />
        );
      case "templates":
        return <TemplatesPage initial={destination} onUse={applyTemplate} />;
      case "clusters":
        return <VirtualClustersPage />;
      case "s3":
        return <S3BrowserPage objectIntent={s3ObjectIntent} onConsumeObjectIntent={consumeS3ObjectIntent} />;
      case "glue":
        return (
          <DbHubPage glueDrafts={glueDrafts} onTabChange={setDbHubTabIntent} key={activeAccount?.id} onOpenS3={openS3Folder} initialTab={dbHubTabIntent} onOpenAiAssistant={openAiAssistantPage} />
        );
      case "ai":
        return <AiAssistantPage key={JSON.stringify([activeAccount?.id,activeAccount?.region])} account={activeAccount} onOpenSubmit={openSubmitPage} onOpenLogs={openLogsPage} onOpenS3={openS3Object} />;
      case "secrets":
        return <SecretsPage />;
      case "settings":
        return <SettingsPage />;
      default:
        return <SubmitJobPage onOpenClusters={() => navigateToPage("clusters")} onManage={manageTemplates} onOpenS3={openS3Object} onOpenLogs={openLogsPage} onOpenAiAssistant={openAiAssistantPage} />;
    }
  }, [accounts.data, navigateToPage, activeAccount?.id, activeAccount?.region, glueDrafts, activePage, destination, manageTemplates, applyTemplate, dbHubTabIntent, failureHistoryIntent, logTabIntent, openFailedJobHistory, openLogsPage, openSubmitPage, openAiAssistantPage,
    s3ObjectIntent, openS3Object, openS3Folder, consumeS3ObjectIntent]);

  return (
    // `h-screen overflow-hidden`, not `min-h-screen`: the shell owns the
    // viewport, so the window itself never scrolls. Pages that are taller than
    // the window (Dashboard, Settings, …) scroll inside `main`; pages that pin
    // themselves to the viewport (DBHub, Job History, S3, Submit) fit it exactly.
    // With
    // `min-h-screen` any tall child — the sidebar with the DBHub second level
    // expanded is the usual one — grew the document past 100vh and dragged a
    // window scrollbar in, leaving the pinned pages short of the bottom edge.
    <div className="flex h-screen overflow-hidden bg-background text-foreground">
      <aside className={cn(
        "flex shrink-0 flex-col overflow-hidden border-r bg-card transition-[width] duration-200 ease-out motion-reduce:transition-none",
        sidebarCollapsed ? "w-20" : "w-60"
      )}>
        <div className="flex h-16 shrink-0 items-center gap-3 overflow-hidden px-5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="shrink-0"
            aria-label={sidebarCollapsed ? t("Expand navigation") : t("Collapse navigation")}
            aria-expanded={!sidebarCollapsed}
            title={
              sidebarCollapsed
                ? `${t("Expand navigation")} (${sidebarToggleShortcut})`
                : `${t("Collapse navigation")} (${sidebarToggleShortcut})`
            }
            onClick={toggleSidebar}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="size-5" /> : <PanelLeftClose className="size-5" />}
          </Button>
          <div className={sidebarTextClass} aria-hidden={sidebarCollapsed}>
            <div className="truncate font-semibold">EMR on EKS</div>
            <div className="truncate text-xs text-muted-foreground">Management Tool</div>
          </div>
        </div>
        <Separator />
        <div className="shrink-0 px-3 py-2">
          <button
            type="button"
            className="flex w-full items-center gap-2.5 overflow-hidden rounded-lg bg-secondary/60 py-3 pr-3 pl-4.5 text-left shadow-none transition-colors hover:bg-secondary"
            aria-label={t("Switch AWS account")}
            aria-keyshortcuts={accountSwitchShortcut.replace("⌘", "Meta").replace("Ctrl", "Control")}
            title={[`${t("Switch AWS account")} (${accountSwitchShortcut})`, activeAccount?.name, activeAccount?.region]
              .filter(Boolean).join(" · ")}
            onClick={openAccountDialog}
          >
            <Cloud className="size-5 shrink-0 text-muted-foreground" />
            <div className={cn(sidebarTextClass, "flex-1")} aria-hidden={sidebarCollapsed}>
              <div className="flex items-center justify-between gap-1">
                <span className="truncate text-xs font-medium text-muted-foreground">{t("Current Account")}</span>
                <KeyboardShortcutKey className="min-h-4 shrink-0 border-0 bg-transparent px-0 font-sans font-normal text-muted-foreground">
                  {accountSwitchShortcut}
                </KeyboardShortcutKey>
              </div>
              <div className="mt-1 truncate text-sm font-semibold">
                {activeAccount?.name ?? t("No active account")}
              </div>
              <div className="truncate text-xs text-muted-foreground">
                {activeAccount?.region ?? t("Configure Settings first")}
              </div>
              {activeAccount?.authMethod && activeAccount.authMethod !== "accessKey" ? (
                <SessionExpiryLabel
                  expiresAt={activeAccount.sessionExpiresAt}
                  className="mt-0.5 block truncate"
                />
              ) : null}
            </div>
          </button>
        </div>
        <nav className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overflow-x-hidden px-3 pb-3 [scrollbar-width:thin]" aria-label={t("Primary")}>
          {navigationGroups.map((group) => (
            <div key={group.label} role="group" aria-label={t(group.label)} className="shrink-0">
              <div className="relative flex h-6 items-center pl-5" aria-hidden="true">
                <span className={cn(sidebarTextClass, "text-[11px] font-semibold text-muted-foreground")} aria-hidden={sidebarCollapsed}>
                  {t(group.label)}
                </span>
                <Separator className={cn("absolute left-4 w-6 transition-opacity duration-100 motion-reduce:transition-none",
                  sidebarCollapsed ? "delay-100" : "opacity-0")} />
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => (
                  <div key={item.id}>
                    {renderNavButton({ item, activePage, setActivePage: navigateToPage, sidebarCollapsed, t })}
                    {item.id === "glue" && activePage === "glue" ? (
                      <DbHubSubNav
                        activeSubTab={dbHubTabIntent ?? OVERVIEW_TAB}
                        onSelect={openDbHubTab}
                        collapsed={sidebarCollapsed}
                      />
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </nav>
        <div className="shrink-0 px-3 has-[button]:pb-2">
          <HistorySyncSidebar accounts={accountList} collapsed={sidebarCollapsed} onHistory={() => navigateToPage("history")} />
        </div>
        {/* Pinned below the scrolling list, so the entry stays put no matter how
            many pages (or DBHub connections) the nav above grows to hold. */}
        <div className="shrink-0 space-y-0.5 border-t px-3 py-3">
          {bottomNavItems.map((item) =>
            renderNavButton({
              item,
              activePage,
              setActivePage: navigateToPage,
              sidebarCollapsed,
              t
            })
          )}
          {/* Which build is on screen matters most when it is not a stable one,
              so the channel is named whenever it differs. The title carries it
              either way. The update control stays visible until the user installs. */}
          <div
            className={cn(
              "flex h-8 items-center pt-2",
              sidebarCollapsed && installingUpdate ? "gap-1" : "gap-2 pr-3 pl-4"
            )}
          >
            {availableUpdate ? (
              <UpdateAvailableButton
                version={availableUpdate.version}
                installing={installingUpdate}
                downloadPercent={downloadPercent}
                onInstall={installAvailableUpdate}
                t={t}
              />
            ) : null}
            {installingUpdate ? <UpdateDownloadPercentage percent={downloadPercent} /> : null}
            <p
              className={cn(
                sidebarTextClass,
                "truncate text-[11px] leading-4 text-muted-foreground",
                sidebarCollapsed && installingUpdate && "hidden"
              )}
              aria-hidden={sidebarCollapsed}
              title={`${t("Version:")} ${releaseInfo.version} · ${t(releaseInfo.channelLabel)}`}
              data-testid="sidebar-version"
            >
              {t("Version:")} {releaseInfo.version}
              {releaseInfo.channelLabel === "Stable" ? null : ` · ${t(releaseInfo.channelLabel)}`}
            </p>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* `overflow-y-auto` rather than `hidden`: the window no longer scrolls,
            so the content area has to be the scroll container for the
            document-style pages. Pinned pages are exactly this box's height, so
            they never trigger it. */}
        <main className="flex min-h-0 flex-1 flex-col overflow-y-auto p-6">
          <Suspense fallback={<PageLoader />}>
            <div className="flex min-h-0 flex-1 flex-col"><WorkspaceDraft.Provider value={draft}>{activePageContent}</WorkspaceDraft.Provider></div>
          </Suspense>
        </main>
      </div>
      {discardDialog}
      <Dialog open={accountDialogOpen} onOpenChange={handleAccountDialogOpenChange}>
        <DialogContent
          className="max-h-[calc(100dvh-3rem)] grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] gap-3 bg-card p-4"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            accountListRef.current?.focus({ preventScroll: true });
            selectedAccountRef.current?.scrollIntoView?.({ block: "nearest", behavior: "instant" });
          }}
          onKeyDown={(event) => {
            // Keep the underlying workspace's keyboard handlers out of the modal.
            event.stopPropagation();
            if (isImeComposing(event) || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
            const isArrow = event.key === "ArrowUp" || event.key === "ArrowDown";
            const isListEnter = event.key === "Enter" && event.target === accountListRef.current;
            if (!isArrow && !isListEnter) return;
            event.preventDefault();
            if (isActivating || !selectedAccount) return;
            if (isArrow) {
              cycleAccountSelection(event.key === "ArrowDown" ? 1 : -1);
            } else {
              activateAccount(selectedAccount.id);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle className="px-1 pr-8">{t("Switch AWS Account")}</DialogTitle>
            <DialogDescription className="sr-only">
              {t("Choose the active AWS account used by EMR, CloudWatch, and S3.")}
            </DialogDescription>
          </DialogHeader>
          <div
            ref={accountListRef}
            className="account-switch-list min-h-0 max-h-[476px] min-w-0 space-y-1 overflow-y-auto overscroll-contain pr-1 outline-none motion-safe:scroll-smooth"
            role="listbox"
            tabIndex={0}
            aria-label={t("AWS accounts")}
            aria-activedescendant={selectedAccount ? accountOptionId : undefined}
          >
            {accounts.isLoading ? (
              <p className="text-sm text-muted-foreground">{t("Loading accounts...")}</p>
            ) : null}
            {/* Kept in English: error and failure text is out of the localization scope. */}
            {accounts.error ? <p className="text-sm text-destructive">Failed to load AWS accounts.</p> : null}
            {accounts.data?.length === 0 ? (
              <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
                {t("No AWS accounts are configured yet. Open Settings to add one.")}
              </p>
            ) : null}
            {accounts.data?.map((account) => {
              const selected = account.id === selectedAccount?.id;
              const canActivate = canActivateAwsAccount(account);
              return (
                <div
                  key={account.id}
                  id={selected ? accountOptionId : undefined}
                  ref={selected ? selectedAccountRef : undefined}
                  role="option"
                  aria-selected={selected}
                  aria-label={account.name}
                  tabIndex={-1}
                  className={cn(
                    "flex h-14 cursor-pointer items-center gap-3 rounded-md px-3 motion-safe:transition-[background-color,box-shadow] motion-safe:duration-[140ms]",
                    selected ? "bg-primary/[0.07] inset-ring inset-ring-primary/40" : "hover:bg-muted/70"
                  )}
                  onClick={() => {
                    setSelectedAccountId(account.id);
                    accountListRef.current?.focus({ preventScroll: true });
                  }}
                  onDoubleClick={() => activateAccount(account.id)}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-medium" title={account.name}>{account.name}</p>
                      {account.isActive && canActivate ? (
                        <Badge className="shrink-0 bg-emerald-50 px-2 text-job-success">{t("Active")}</Badge>
                      ) : null}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">{account.region}</p>
                  </div>
                  {canActivate ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className={cn("h-7 shrink-0 px-2 text-table", selected ? "text-blue-700" : "text-muted-foreground")}
                      disabled={isActivating}
                      onClick={(event) => {
                        event.stopPropagation();
                        activateAccount(account.id);
                      }}
                    >
                      {t("Use")}
                    </Button>
                  ) : (
                    <span className="inline-flex shrink-0 items-center gap-1 px-2 text-table font-medium text-job-success">
                      <Check className="size-4" aria-hidden />
                      {t("Active")}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          <DialogFooter className="flex-wrap justify-start gap-x-4 gap-y-2 border-t px-1 pt-3 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <KeyboardShortcutKey>↑</KeyboardShortcutKey>
              <KeyboardShortcutKey>↓</KeyboardShortcutKey>
              {t("Select account")}
            </span>
            <span className="inline-flex items-center gap-1">
              <KeyboardShortcutKey>{accountSwitchShortcut}</KeyboardShortcutKey>
              {t("Next account")}
            </span>
            <span className="inline-flex items-center gap-1">
              <KeyboardShortcutKey>Enter</KeyboardShortcutKey>
              {t("Activate account")}
            </span>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {authenticationDialog}
      <ShortcutsDialog open={shortcutsDialogOpen} onOpenChange={setShortcutsDialogOpen} />
      <AboutDialog open={aboutDialogOpen} onOpenChange={setAboutDialogOpen} />
    </div>
  );
}

function UpdateAvailableButton({
  version,
  installing,
  downloadPercent,
  onInstall,
  t
}: {
  version: string;
  installing: boolean;
  downloadPercent: number | null;
  onInstall: () => void;
  t: Translator;
}) {
  const label = installing
    ? t(downloadPercent === 100 ? "Installing..." : "Downloading update...")
    : t("Version {version} is available.", { version });

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-6 shrink-0"
          disabled={installing}
          aria-label={label}
          data-testid="sidebar-update-button"
          onClick={onInstall}
        >
          <UpdateAvailableIcon className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function renderNavButton({
  item,
  activePage,
  setActivePage,
  sidebarCollapsed,
  t
}: {
  item: NavItem;
  activePage: PageId;
  setActivePage: (page: PageId) => void;
  sidebarCollapsed: boolean;
  /** Threaded in because this helper is not a component and cannot call hooks. */
  t: Translator;
}) {
  const Icon = item.icon;
  const active = item.id === activePage;
  const shortcut = getNavigationShortcut(item.id);
  const label = t(item.label);

  return (
    <Tooltip key={item.id} delayDuration={350}>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          type="button"
          onClick={() => setActivePage(item.id)}
          onPointerEnter={item.id === "dashboard" ? preloadDashboard : undefined}
          onFocus={item.id === "dashboard" ? preloadDashboard : undefined}
          className={cn(
            "h-9 w-full justify-start gap-3 overflow-hidden rounded-lg pr-2 pl-[19px] text-left text-slate-600",
            active && "bg-primary/10 font-semibold text-blue-700 hover:bg-primary/10 hover:text-blue-700"
          )}
          aria-label={label}
          aria-current={active ? "page" : undefined}
          aria-keyshortcuts={shortcut?.replace("⌘", "Meta").replace("Ctrl", "Control")}
        >
          <Icon className="size-[18px] shrink-0" strokeWidth={1.75} aria-hidden />
          <span className={cn(sidebarTextClass, "flex w-[158px] shrink-0 items-center justify-between gap-1")} aria-hidden={sidebarCollapsed}>
            <span className="truncate">{label}</span>
            {shortcut && (
              <KeyboardShortcutKey className={cn(
                "min-h-5 shrink-0 border-0 bg-transparent px-1 font-sans text-xs font-normal text-muted-foreground tabular-nums",
                active && "text-blue-700"
              )}>{shortcut}</KeyboardShortcutKey>
            )}
          </span>
        </Button>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={12}>
        <div className="flex items-center justify-between gap-4 font-medium">
          {label}
          {shortcut && <kbd className="font-sans tabular-nums">{shortcut}</kbd>}
        </div>
        <p className="mt-0.5 text-background/85">{t(item.description)}</p>
      </TooltipContent>
    </Tooltip>
  );
}
