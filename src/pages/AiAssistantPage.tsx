import { agentNames, parseAgent } from "@/hooks/useLocalAgent";
import { Fragment, useEffect, useLayoutEffect } from "react";
import { StoredConversations } from "@/components/ai/settings/StoredConversations";
import { useDiscardChanges } from "@/components/layout/DiscardChanges";
import { Copy, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Confirm } from "@/components/ai/Controls";
import { useModelOptions } from "@/components/ai/chat/ModelSelect";
import { useDeleteChatAssistant } from "@/hooks/useChat";
import { historyShortcutBlocked, isImeComposing } from "@/lib/keyboardShortcut";
import { Switch } from "@/components/ui/switch";
import { WorkspacePicker } from "@/components/ai/chat/WorkspacePicker";
import { assistantEnabled, useAiPreferences } from "@/services/aiPreferences";
import { useCallback, useRef, useState } from "react";
import { useT } from "@/i18n";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { RuleIntent } from "@/components/ai/chat/AnalysisActions";
import type { JobNavigation } from "@/components/ai/chat/JobContext";
import { ChatPanel } from "@/components/ai/chat/ChatPanel";
import { LlmSettingsPanel } from "@/components/ai/settings/LlmSettingsPanel";
import { McpServerPanel } from "@/components/ai/server/McpServerPanel";
import { McpAuditPanel } from "@/components/ai/server/McpAuditPanel";
import { RedactionPanel } from "@/components/ai/server/RedactionPanel";
import { RunbooksPanel } from "@/components/ai/runbooks/RunbooksPanel";

import { Settings2 } from "lucide-react";
import { WorkspaceSettings } from "@/components/ai/settings/WorkspaceSettings";
import { LocalAgentSettings } from "@/components/ai/settings/LocalAgentSettings";
import { ReplySettings } from "@/components/ai/settings/ReplySettings";
import { AssistantFormDialog } from "@/components/ai/chat/AssistantFormDialog";
import { useChatAssistants } from "@/hooks/useChat";
import type { ChatAssistant } from "@/types/domain";
import { Button } from "@/components/ui/button";

function AssistantSettings({ account, manage }: Pick<JobNavigation, "account"> & { manage: () => void }) {
  const { data = [], isLoading, isError, refetch } = useChatAssistants();
  const t = useT();
  const models = useModelOptions();
  const prefs = useAiPreferences();
  const remove = useDeleteChatAssistant();
  const [selected, select] = useState<string>();
  const [editing, edit] = useState<ChatAssistant | null>();
  const [duplicate, copy] = useState(false);
  const [deleting, del] = useState<ChatAssistant>();
  function configure(a: ChatAssistant | null, d = false) {
    copy(d);
    edit(a);
  }
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey ||
        isImeComposing(e) ||
        document.querySelector('[role="dialog"],[role="listbox"]')
      )
        return;
      if (e.target instanceof HTMLElement && e.target.closest("input,textarea,[contenteditable]")) return;
      const focused = document.activeElement?.closest("[data-assistant]")?.getAttribute("data-assistant");
      const index = data.findIndex((a) => a.id === (focused ?? selected));
      if (e.key === "e" && index >= 0) {
        e.preventDefault();
        configure(data[index]);
      }
      if (["ArrowUp", "ArrowDown"].includes(e.key)) {
        e.preventDefault();
        const buttons = document.querySelectorAll<HTMLButtonElement>("[data-assistant]");
        buttons[index < 0 ? 0 : index + (e.key === "ArrowUp" ? -1 : 1)]?.focus();
      }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  });
  const languages = {
    app: t("Follow app"),
    en: "English",
    zh: "简体中文",
    question: t("Reply in the question's language")
  };
  const display = (a: ChatAssistant) => (a.builtIn ? t(a.name) : a.name);
  return (
    <div className="rounded-xl border bg-card text-[13px]">
      <div className="flex items-center justify-between p-3">
        <h2 className="text-sm font-semibold">{t("Manage assistants")}</h2>
        <Button size="sm" onClick={() => configure(null)}>
          {t("Add assistant")}
        </Button>
      </div>
      {isError ? (
        <Button variant="ghost" onClick={() => refetch()}>
          {t("Retry")}
        </Button>
      ) : (
        isLoading && <p className="p-3">{t("Loading…")}</p>
      )}
      <div className="grid grid-cols-[minmax(148px,1.6fr)_minmax(92px,1fr)_minmax(92px,1fr)_116px_74px_72px_132px] items-center overflow-x-auto">
        {[t("Name"), t("Default model"), t("Reply language"), t("Workspaces"), t("Tools"), t("Enabled"), t("Actions")].map((label) => (
          <span className="self-stretch bg-muted/60 px-3 py-2 text-xs text-muted-foreground" key={label}>
            {label}
          </span>
        ))}
        {data.map((a) => {
          const language = a.matchQuestionLanguage
            ? languages[prefs.overrides[a.id] ?? "app"]
            : t("Use instructions");
          const agent = parseAgent(a.defaultModelId);
          const model = agent ? agentNames[agent.kind]
            : a.defaultModelId
              ? models.find((m) => m.id === a.defaultModelId)?.modelId ?? t("Unavailable")
              : t("None");
          const enabled = assistantEnabled(a.id, a.name, prefs.enabledAssistants);
          return (
            <div
              key={a.id}
              className="col-span-full grid grid-cols-subgrid items-center border-t hover:bg-muted/40 data-[selected=true]:bg-primary/10"
              data-selected={a.id === selected}
              onClick={(e) => {
                select(a.id);
                if (e.currentTarget.contains(e.target as Node) && !(e.target as HTMLElement).closest("button"))
                  e.currentTarget.querySelector<HTMLButtonElement>("[data-assistant]")?.focus();
              }}
              onDoubleClick={(e) => {
                if (!(e.target as HTMLElement).closest("button:not([data-assistant])")) configure(a);
              }}
            >
              <button
                title={display(a)}
                className="truncate px-3 py-2.5 text-left font-medium data-[enabled=false]:text-muted-foreground"
                data-enabled={enabled}
                data-assistant={a.id}
                onFocus={() => select(a.id)}
                onKeyDown={(e) => {
                  if (e.metaKey || e.altKey || e.ctrlKey || isImeComposing(e)) return;
                  if (["Enter", "e"].includes(e.key)) {
                    e.preventDefault();
                    configure(a);
                  }
                }}
              >
                {display(a)}
                {a.builtIn && <span className="ml-2 text-xs font-normal text-muted-foreground">{t("Built-in")}</span>}
              </button>
              <span className="truncate px-3 font-mono text-xs" title={model}>{model}</span>
              <span className="truncate px-3" title={language}>{language}</span>
              <div className="px-1">
                {account ? (
                  <WorkspacePicker
                    key={JSON.stringify([account.id, account.region, a.id])}
                    account={account}
                    assistant={a.id}
                    permissions={a.enabledTools}
                    manage={manage}
                    disabled={false}
                  />
                ) : <span title={t("Select an AWS account first.")}>—</span>}
              </div>
              <span title={t("Tool permissions")} className="px-3 tabular-nums">{a.enabledTools?.length ?? t("All")}</span>
              <Switch
                className="ml-3"
                aria-label={t("Enabled") + " · " + display(a)}
                checked={enabled}
                onCheckedChange={(value) => useAiPreferences.setState((p) => ({
                  enabledAssistants: { ...p.enabledAssistants, [a.id]: value }
                }))}
              />
              <div className="flex justify-end pr-2" onDoubleClick={(e) => e.stopPropagation()}>
                <Button variant="ghost" size="sm" onClick={() => configure(a)}>
                  {t("Configure")}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  title={t("Duplicate")}
                  aria-label={t("Duplicate")}
                  onClick={() => configure(a, true)}
                >
                  <Copy className="size-4 text-muted-foreground" />
                </Button>
                {!a.builtIn && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label={t("Delete")}
                    onClick={() => del(a)}
                  >
                    <Trash2 className="size-4 text-muted-foreground" />
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="border-t p-3 text-xs text-muted-foreground">{t("↑↓ Select · E / Enter Edit")}</div>
      <AssistantFormDialog
        duplicate={duplicate}
        assistant={editing ?? null}
        open={editing !== undefined}
        onOpenChange={(open) => !open && edit(undefined)}
      />
      {deleting && (
        <Confirm
          title={t("Delete assistant")}
          description={display(deleting) + " · " + t("All conversations with this assistant will be deleted.")}
          action={t("Delete")}
          onClose={() => del(undefined)}
          onConfirm={() => remove.mutate(deleting.id, { onError: (e) => toast.error(String(e)) })}
        />
      )}
    </div>
  );
}
export function AiAssistantPage(nav: JobNavigation) {
  const t = useT();
  const [dirty, setDirty] = useState(false);
  const { requestLeave, dialog } = useDiscardChanges();
  const [rule, setRule] = useState<RuleIntent>();
  const [tab, setTab] = useState("chat");
  const [section, setSection] = useState("providers");
  const [provider, setProvider] = useState<string | null>(null);
  const clear = useCallback(() => setProvider(null), []);
  const pageRef = useRef<HTMLDivElement>(null);
  const focusPrimaryTab = useRef(false);
  const switchPage = useCallback((next: string, focusTab = false) =>
    requestLeave(dirty, () => {
      focusPrimaryTab.current = focusTab;
      setRule(undefined);
      setTab(next);
    }), [dirty, requestLeave]);

  useLayoutEffect(() => {
    if (!focusPrimaryTab.current) return;
    focusPrimaryTab.current = false;
    pageRef.current?.querySelector<HTMLButtonElement>('[data-ai-primary-tab][aria-selected="true"]')
      ?.focus({ preventScroll: true });
  }, [tab]);

  useEffect(() => {
    if (tab !== "chat" && tab !== "runbooks") return;
    const cycle = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || e.metaKey || e.ctrlKey || e.altKey || historyShortcutBlocked(e)) return;
      const target = e.target;
      if (target !== document.body) {
        if (!(target instanceof Element) || !pageRef.current?.contains(target)) return;
        const primaryTab = target.closest("[data-ai-primary-tab]");
        const ruleRow = target.closest("[data-rule]");
        // The top-level shortcut runs from the reading area and rule list.
        // Leave focus alone inside forms, toolbars and nested tab lists.
        if (!primaryTab && !ruleRow && target.closest(
          'input, textarea, select, [contenteditable], button, a[href], [role="tablist"], [role="combobox"]'
        )) return;
      }
      e.preventDefault();
      if (!e.repeat) {
        const focusTab = target instanceof Element && Boolean(target.closest("[data-ai-primary-tab]"));
        switchPage(tab === "chat" ? "runbooks" : "chat", focusTab);
      }
    };
    document.addEventListener("keydown", cycle);
    return () => document.removeEventListener("keydown", cycle);
  }, [tab, switchPage]);
  const panels = [
    [
      "providers",
      t("Providers"),
      <LlmSettingsPanel onDirty={setDirty} preselectProviderId={provider} onPreselectHandled={clear} />
    ],
    ["agents", t("Local agents"), <LocalAgentSettings />],
    ["assistants", t("Manage assistants"), <AssistantSettings account={nav.account} manage={() => setSection("workspaces")} />],
    ["preferences", t("Reply preferences"), <ReplySettings />],
    ["workspaces", t("Workspaces"), <WorkspaceSettings />],
    ["redact", t("Redaction"), <RedactionPanel onDirty={setDirty} />],
    ["server", t("MCP Server"), <McpServerPanel onAudit={() => setSection("audit")} />],
    ["audit", t("Audit"), <McpAuditPanel />],
    ["data", t("Local data"), <StoredConversations />]
  ] as const;
  return (
    <Tabs
      ref={pageRef}
      value={tab}
      onValueChange={switchPage}
      className="flex h-[calc(100vh-3rem)] min-h-0 min-w-0 flex-col gap-3 overflow-hidden"
    >
      {dialog}
      <div className="flex items-center gap-5">
        <h1 className="text-xl font-bold tracking-tight">{t("AI Assistant")}</h1>
        <TabsList className="h-9 flex-1 justify-start bg-transparent p-0">
          <TabsTrigger
            value="chat"
            data-ai-primary-tab="chat"
            aria-keyshortcuts="Tab Shift+Tab"
            className="rounded-l-md bg-muted data-[state=active]:bg-primary/10 data-[state=active]:text-primary"
          >
            {t("Chat")}
          </TabsTrigger>
          <TabsTrigger
            value="runbooks"
            data-ai-primary-tab="runbooks"
            aria-keyshortcuts="Tab Shift+Tab"
            className="rounded-r-md bg-muted data-[state=active]:bg-primary/10 data-[state=active]:text-primary"
          >
            {t("Runbooks")}
          </TabsTrigger>
          {tab !== "settings" && (
            <span className="ml-3 hidden text-xs text-muted-foreground lg:inline">
              {tab === "chat"
                ? t("↑↓ Scroll · PgUp / PgDn Page · Tab / Shift+Tab Switch")
                : t("Tab / Shift+Tab Switch")}
            </span>
          )}
          <TabsTrigger
            value="settings"
            className="ml-auto gap-1.5 rounded-md border data-[state=active]:bg-primary/10 data-[state=active]:text-primary"
          >
            <Settings2 className="size-4" />
            {t("AI settings")}
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent
        forceMount
        value="chat"
        className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card data-[state=inactive]:hidden"
      >
        <ChatPanel
          {...nav}
          onRule={(intent) => {
            setRule(intent);
            setTab("runbooks");
          }}
          visible={tab === "chat"}
          onConfigureWorkspaces={() => {
            setSection("workspaces");
            setTab("settings");
          }}
          onConfigureAgents={() => {
            setSection("agents");
            setTab("settings");
          }}
          onConfigureModels={(id) => {
            setProvider(id ?? null);
            setSection("providers");
            setTab("settings");
          }}
        />
      </TabsContent>
      <TabsContent value="runbooks" className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden">
        <RunbooksPanel initial={rule} accountId={nav.account?.id} onDirty={setDirty} />
      </TabsContent>
      <TabsContent value="settings" className="mt-0 min-h-0 flex-1">
        <Tabs
          orientation="vertical"
          value={section}
          onValueChange={(next) => requestLeave(dirty, () => setSection(next))}
          className="flex h-full gap-4"
        >
          <TabsList className="workspace-scroll h-fit max-h-full overflow-y-auto w-40 shrink-0 flex-col items-stretch gap-1 rounded-xl border bg-card p-2">
            {panels.map(([id, label]) => (
              <Fragment key={id}>
                {["providers", "workspaces", "data"].includes(id) && (
                  <span className="px-3 pb-1 pt-2 text-[11px] text-muted-foreground">
                    {id === "providers"
                      ? t("Basics")
                      : id === "workspaces"
                        ? t("Tools & security")
                        : t("Data management")}
                  </span>
                )}
                <TabsTrigger
                  key={id}
                  value={id}
                  className="h-9 justify-start rounded-md text-[13px] hover:bg-muted data-[state=active]:bg-primary/10 data-[state=active]:text-primary data-[state=active]:shadow-none"
                >
                  {label}
                </TabsTrigger>
              </Fragment>
            ))}
          </TabsList>
          {panels.map(([id, , panel]) => (
            <TabsContent
              key={id}
              value={id}
              className="workspace-scroll mt-0 flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto"
            >
              {panel}
            </TabsContent>
          ))}
        </Tabs>
      </TabsContent>
    </Tabs>
  );
}
