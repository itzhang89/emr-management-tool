import { useMutation, useQueryClient } from "@tanstack/react-query";
import { tauriClient } from "@/services/tauriClient";
import { WorkspaceS3Navigation } from "./WorkspaceFiles";
import { WorkspacePicker } from "./WorkspacePicker";
import { ConversationRow } from "./ConversationRow";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { LoaderCircle, PanelLeftClose, PanelLeftOpen, Plus, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { AssistantFormDialog } from "@/components/ai/chat/AssistantFormDialog";
import { AnalysisActions, type RuleIntent } from "./AnalysisActions";
import { JobContext, type JobNavigation } from "./JobContext";
import { JobConversationHistory } from "./JobConversationHistory";
import { AssistantSidebar } from "@/components/ai/chat/AssistantSidebar";
import { Composer } from "@/components/ai/chat/Composer";
import { MessageList } from "@/components/ai/chat/MessageList";
import {
  defaultModelOption,
  findModelOption,
  ModelSelect,
  useModelOptions,
  type ModelOption
} from "@/components/ai/chat/ModelSelect";
import { EnginePicker, AgentControls } from "./EnginePicker";
import { agentId, agentNames, parseAgent, useLocalAgents } from "@/hooks/useLocalAgent";
import { useLlmProviders } from "@/hooks/useLlmConfig";
import { isClearContextKey, isImeComposing } from "@/lib/keyboardShortcut";
import { assistantEnabled, replyPreferences, useAiPreferences } from "@/services/aiPreferences";
import { dbAnalysisPrompt, dbSessionTitle } from "@/services/aiAnalyzeDb";
import { formatAppError } from "@/services/appErrorMessage";
import { jobAnalysisPrompt, jobGroupName, EMR_ASSISTANT, findJobAnalysis, jobRuns } from "@/services/aiAnalyzeJob";
import { useSessionStore } from "@/stores/sessionStore";
import {
  CHAT_SESSIONS_KEY,
  useChatAssistants,
  useChatConversation,
  useChatSessions,
  useCreateChatSession,
  useDeleteChatAssistant,
  useDeleteChatSession,
  useEnsureDbhubChatAssistant,
  useUpdateChatSession
} from "@/hooks/useChat";
import type { ChatAssistant, ChatMessage, ChatSession } from "@/types/domain";

const SIDEBAR_MIN_WIDTH = 180;
const SIDEBAR_MAX_WIDTH = 480;
const SIDEBAR_DEFAULT_WIDTH = 304;

function clampSidebarWidth(width: number) {
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, width));
}

/**
 * The model this conversation runs on: its own stored choice, else the
 * assistant's default, else the app default.
 */
function resolveEffectiveModelId(
  activeSession: ChatSession | null,
  activeAssistant: ChatAssistant | null | undefined,
  options: ModelOption[]
): string | null {
  return activeSession?.modelId ?? activeAssistant?.defaultModelId ?? defaultModelOption(options)?.id ?? null;
}

/**
 * The Chat tab: assistants and conversations on the left, the selected
 * conversation on the right.
 *
 * Workspace tools are private to the current turn. Other advertised tools
 * reuse the in-process MCP client.
 */
export function ChatPanel({
  visible = true,
  onRule,
  onConfigureModels,
  onConfigureAgents,
  onConfigureWorkspaces,
  ...nav
}: JobNavigation & {
  visible?: boolean;
  onRule?: (value: RuleIntent) => void;
  /** Jump to the Providers tab, optionally with a specific provider preselected. */
  onConfigureAgents?: () => void;
  onConfigureWorkspaces?: () => void;
  onConfigureModels: (providerId?: string) => void;
}) {
  const t = useT();
  const { account } = nav;
  const assistants = useChatAssistants();
  const sessions = useChatSessions();
  const sessionsUnavailable = sessions.isError && !sessions.data;
  const createSession = useCreateChatSession();
  const ensureDbhubAssistant = useEnsureDbhubChatAssistant();
  const updateSession = useUpdateChatSession();
  const deleteSession = useDeleteChatSession();
  const deleteAssistant = useDeleteChatAssistant();
  const modelOptions = useModelOptions();
  const llmProviders = useLlmProviders();
  const status = useLocalAgents();
  const defaultLocal = status.codex.ready ? agentId("codex") : status.claude.ready ? agentId("claude") : null;
  const noProviders = modelOptions.length === 0;
  const [draftEngine, setDraftEngine] = useState<string | null>(null);
  const [engineDraft, setEngineDraft] = useState<{ sessionId: string; modelId: string; workspaceIds?: string[] | null }>();
  const [preparingFirstMessage, setPreparingFirstMessage] = useState(false);

  /**
   * Which provider a model reference belongs to, accepting either a model row id
   * (what a session/assistant stores) or an API-facing model id like
   * "claude-opus-4-8". Row ids and API ids live in different namespaces, so both
   * are keyed in the same map.
   */
  const providerIdByModelRef = useMemo(() => {
    const map = new Map<string, string>();
    for (const provider of llmProviders.data ?? []) {
      for (const model of provider.models) {
        map.set(model.id, provider.id);
        map.set(model.modelId, provider.id);
      }
    }
    return map;
  }, [llmProviders.data]);
  const providerForModelRef = (modelRef: string | null | undefined): string | null =>
    modelRef ? (providerIdByModelRef.get(modelRef) ?? null) : null;

  const [sidebarVisible, setSidebarVisible] = useState(() => localStorage.getItem("ai-sidebar-hidden") !== "yes");
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR_DEFAULT_WIDTH);
  const selectionKey = JSON.stringify(["ai-last", account?.id, account?.region]);
  const currentSelectionKey = useRef(selectionKey);
  currentSelectionKey.current = selectionKey;
  const client = useQueryClient();
  const [draftFolders, setDraftFolders] = useState<{ key: string; ids: string[] }>();
  const draftIds = draftFolders?.key === selectionKey ? draftFolders.ids : undefined;
  const folders = useMutation({
    mutationFn: async ({ session, ids, copy }: { session: string; ids: string[] | null; copy?: boolean }) => {
      if (!account) throw new Error("Select an AWS account first.");
      // When switching engines, keep an explicit opt-out even if all previously
      // selected folders have since been disabled or removed.
      if (copy && ids?.length) {
        const available = await tauriClient.workspaces(account.id, account.region);
        ids = ids.filter((id) => available.some((w) => w.config.enabled && w.id === id));
      }
      await tauriClient.selectWorkspaces(account.id, account.region, session, ids);
    },
    onSuccess: () => client.invalidateQueries({ queryKey: CHAT_SESSIONS_KEY }),
    onError: (e) => toast.error(t(e.message))
  });
  const [activeSessionId, setActiveSessionId] = useState<string | null>(() =>
    account ? localStorage.getItem(selectionKey) : null
  );
  const enabled = useAiPreferences((state) => state.enabledAssistants);
  const assistantList = useMemo(
    () => (assistants.data ?? []).filter((a) => assistantEnabled(a.id, a.name, enabled)),
    [assistants.data, enabled]
  );
  const sessionList = useMemo(
    () =>
      (sessions.data ?? []).filter(
        (s) =>
          assistantList.some((a) => a.id === s.assistantId) &&
          (!s.scopeAccount || (s.scopeAccount === account?.id && s.scopeRegion === account.region)) &&
          (!s.job || (s.job.accountId === account?.id && s.job.region === account.region))
      ),
    [sessions.data, assistantList, account?.id, account?.region]
  );
  useEffect(() => {
    if (!account || !sessions.data || !assistants.data) return;
    if (activeSessionId && sessionList.some((s) => s.id === activeSessionId))
      localStorage.setItem(selectionKey, activeSessionId);
    else localStorage.removeItem(selectionKey);
  }, [account, activeSessionId, selectionKey, sessions.data, sessionList]);


  const activeSession = useMemo(
    () => sessionList.find((session) => session.id === activeSessionId) ?? null,
    [sessionList, activeSessionId]
  );
  const runs = useMemo(
    () => (activeSession?.job ? jobRuns(sessionList, activeSession) : []),
    [sessionList, activeSession]
  );
  const activeAssistant = useMemo(
    () => assistantList.find((assistant) => assistant.id === activeSession?.assistantId),
    [assistantList, activeSession]
  );

  const emrAssistant = assistantList.find((a) => a.id === EMR_ASSISTANT);
  const emrDefault = emrAssistant?.defaultModelId;
  const defaultApi = defaultModelOption(modelOptions)?.id;
  const defaultEngine = defaultApi ?? defaultLocal;
  const storedModelId = resolveEffectiveModelId(activeSession, activeAssistant, modelOptions);
  const pendingEngine = engineDraft?.sessionId === activeSession?.id ? engineDraft : undefined;
  const effectiveModelId = activeSession
    ? pendingEngine?.modelId ?? storedModelId
    : draftEngine ?? emrDefault ?? defaultEngine;
  const local = parseAgent(effectiveModelId)?.kind;
  const [setupNeeded, setSetupNeeded] = useState(false);
  const available = (id: string | null | undefined) => {
    const kind = parseAgent(id)?.kind;
    return kind ? status[kind].ready : modelOptions.some((m) => m.id === id || m.modelId === id);
  };
  const noModels = !available(effectiveModelId);

  // The last model any conversation ran on, so an auto-created analysis session
  // can start on the model the user was just using. The sessions list is ordered
  // most-recently-active first, so the first session that names a still-available
  // model is that model.
  const lastUsedModelId = useMemo(() => {
    for (const session of sessionList) {
      if (session.modelId && findModelOption(modelOptions, session.modelId)) {
        return session.modelId;
      }
    }
    return null;
  }, [sessionList, modelOptions]);

  // The provider half of the effective model, so the settings link can open the
  // right provider's row when no explicit provider was requested.
  const effectiveProviderId = providerForModelRef(effectiveModelId);

  const [assistantDialog, setAssistantDialog] = useState<{
    open: boolean;
    assistant: ChatAssistant | null;
  }>({ open: false, assistant: null });
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: "session" | "assistant"; id: string; name: string } | null>(
    null
  );
  // A message queued for deletion, or null when the confirm dialog is closed.
  const [messageDeleteTarget, setMessageDeleteTarget] = useState<ChatMessage | null>(null);
  // The composer's draft, owned here so "Edit" on a past question can load its
  // text into the same box that sends new messages.
  const [composerText, setComposerText] = useState("");
  // The user message being edited through the composer (greyed out in the
  // transcript), or null when the composer is just composing.
  const [editingMessage, setEditingMessage] = useState<ChatMessage | null>(null);

  const conversation = useChatConversation(activeSession?.id ?? null, activeSession?.assistantId);

  // Each job run gets an isolated conversation, even when grouped under the same logical job.
  const pendingAiAnalyze = useSessionStore((state) => state.pendingAiAnalyze);
  // DBHub workspace → AI: always a *new* session with the user's instruction.
  const pendingDbAnalyze = useSessionStore((state) => state.pendingDbAnalyze);
  const [queuedAnalyze, setQueuedAnalyze] = useState<{
    sessionId: string;
    text: string;
  } | null>(null);
  const [pendingNewSession, setPendingNewSession] = useState<{
    sessionId: string;
    text: string;
  } | null>(null);
  // The send must run against the conversation bound to whatever session becomes
  // active, so the latest bound functions are read through a ref rather than a
  // stale effect closure.
  const conversationRef = useRef(conversation);
  conversationRef.current = conversation;

  useEffect(() => {
    if (!pendingAiAnalyze) return;
    // Wait for the real lists so the find-or-reuse decision is made against
    // loaded data, not an empty first render.
    const preferred = parseAgent(emrDefault)?.kind;
    if (preferred && status[preferred].isLoading) return;
    if (!emrDefault && noProviders && (status.codex.isLoading || status.claude.isLoading)) return;
    if (assistants.isLoading || sessions.isLoading || sessionsUnavailable || llmProviders.isLoading) return;

    // Consume the intent atomically. Reading through getState() and clearing
    // there means StrictMode's double-invoked effect — or a remount — sees the
    // value once, because the second pass reads the store as already cleared.
    const data = useSessionStore.getState().pendingAiAnalyze;
    if (!data) return;
    useSessionStore.getState().setPendingAiAnalyze(undefined);

    if (!account || data.accountId !== account.id || data.region !== account.region) {
      toast.error(t("The job belongs to another account or region."));
      return;
    }
    const existing = findJobAnalysis(sessionList, data);
    if (existing) {
      setActiveSessionId(existing.id);
      return;
    }
    const assistantId = EMR_ASSISTANT;
    if (!assistantList.some((a) => a.id === assistantId)) {
      toast.error(t("EMR failure analysis is unavailable."));
      return;
    }
    const title = jobGroupName(data.jobName, data.jobId);
    const text = jobAnalysisPrompt(data, replyPreferences(assistantId).language);
    const modelId = emrDefault ?? findModelOption(modelOptions, lastUsedModelId)?.id ?? defaultEngine;
    if (!available(modelId)) {
      setSetupNeeded(true);
      return;
    }
    createSession
      .mutateAsync({ assistantId, job: data, title, modelId: modelId ?? undefined })
      .then((sessionId) => setPendingNewSession({ sessionId, text }))
      .catch((error: Error) => toast.error(error?.message || "Failed to start the AI analysis"));
  }, [
    pendingAiAnalyze,
    assistantList,
    sessionList,
    assistants.isLoading,
    sessions.isLoading,
    sessionsUnavailable,
    llmProviders.isLoading,
    status.codex.isLoading,
    status.claude.isLoading,
    status.codex.ready,
    status.claude.ready,
    noProviders,
    emrDefault,
    defaultEngine,
    account,
    createSession,
    lastUsedModelId,
    modelOptions
  ]);

  // DBHub → AI: ensure a per-connection assistant, create a fresh session under
  // it (so chats aggregate by connection), then auto-send.
  useEffect(() => {
    if (!pendingDbAnalyze || status.codex.isLoading || status.claude.isLoading) return;
    if (assistants.isLoading || sessions.isLoading || sessionsUnavailable || llmProviders.isLoading) return;

    const data = useSessionStore.getState().pendingDbAnalyze;
    if (!data) return;
    useSessionStore.getState().setPendingDbAnalyze(undefined);

    const dbId = "dbhub-" + data.connectionId.trim();
    const dbAssistant = assistants.data?.find((a) => a.id === dbId);
    const name = "DB · " + data.connectionName.trim();
    if (dbAssistant && !assistantEnabled(dbId, dbAssistant.name, enabled)) {
      toast.error(t("Enable this assistant in Manage assistants first."));
      return;
    }
    const title = dbSessionTitle(data);
    const text = dbAnalysisPrompt(data);

    void (async () => {
      try {
        const assistantId = await ensureDbhubAssistant.mutateAsync({
          connectionId: data.connectionId,
          connectionName: data.connectionName,
          toolName: data.toolName
        });
        // Register a new connection in settings even if it starts disabled.
        if (!assistantEnabled(assistantId, name, useAiPreferences.getState().enabledAssistants)) {
          toast.error(t("Enable this assistant in Manage assistants first."));
          return;
        }
        if (selectionKey !== currentSelectionKey.current) return;
        const modelId = dbAssistant?.defaultModelId ?? lastUsedModelId ?? defaultEngine;
        if (!available(modelId)) {
          setSetupNeeded(true);
          return;
        }
        const sessionId = await createSession.mutateAsync({
          assistantId,
          title,
          modelId: modelId ?? undefined
        });
        setPendingNewSession({ sessionId, text });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to start the database analysis");
      }
    })();
  }, [
    pendingDbAnalyze,
    status.codex.isLoading,
    status.claude.isLoading,
    assistants.isLoading,
    sessions.isLoading,
    sessionsUnavailable,
    llmProviders.isLoading,
    noProviders,
    createSession,
    ensureDbhubAssistant,
    lastUsedModelId,
    modelOptions
  ]);

  // A freshly created session only appears in the sessions query after it
  // refetches; select it then, when it is actually in the list, so the
  // keep-selection-on-delete effect below cannot clear the choice first.
  useEffect(() => {
    if (!pendingNewSession) return;
    if (!sessionList.some((session) => session.id === pendingNewSession.sessionId)) {
      const pending = sessions.data?.find((s) => s.id === pendingNewSession.sessionId);
      if (pending && assistants.data?.some((a) => a.id === pending.assistantId)) setPendingNewSession(null);
      return;
    }
    const { sessionId, text } = pendingNewSession;
    setPendingNewSession(null);
    setActiveSessionId(sessionId);
    if (text) setQueuedAnalyze({ sessionId, text });
  }, [pendingNewSession, sessionList, sessions.data, assistants.data]);

  const streamingActive = conversation.streaming !== null;
  // Fires the queued analysis once the target session is actually selected and
  // idle (its messages loaded, no stream in flight).
  useEffect(() => {
    if (!queuedAnalyze) return;
    const queued = queuedAnalyze;
    if (!sessionList.some((s) => s.id === queued.sessionId)) {
      setQueuedAnalyze(null);
      return;
    }
    if (activeSession?.id !== queued.sessionId) return;
    if (conversation.isLoading || conversation.sending || streamingActive) return;
    setQueuedAnalyze(null);
    void (async () => {
      const current = conversationRef.current;

      try {
        await current.send(queued.text);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to send the job for analysis");
      }
    })();
  }, [queuedAnalyze, sessionList, activeSession?.id, conversation.isLoading, conversation.sending, streamingActive]);

  // Keep the selection on a session that still exists after a delete.
  useEffect(() => {
    if (assistants.data && sessions.data && activeSessionId && !sessionList.some((session) => session.id === activeSessionId)) {
      setActiveSessionId(null);
    }
  }, [sessionList, activeSessionId, sessions.data, assistants.data]);

  // An in-progress edit belongs to one conversation; switching conversations
  // abandons it so the next conversation does not open mid-edit.
  const drafts = useRef(new Map<string, string>());
  const previousSessionRef = useRef(activeSession?.id ?? null);
  useEffect(() => {
    const sessionId = activeSession?.id ?? null;
    if (previousSessionRef.current !== sessionId) {
      if (previousSessionRef.current && !editingMessage) drafts.current.set(previousSessionRef.current, composerText);
      previousSessionRef.current = sessionId;
      setEditingMessage(null);
      setComposerText(sessionId ? (drafts.current.get(sessionId) ?? "") : "");
    }
  }, [activeSession]);

  const startSession = useCallback(
    (assistantId: string, selected?: string | null) => {
      const assistant = assistantList.find((a) => a.id === assistantId);
      if (!assistant) return;
      const modelId = selected ?? assistant.defaultModelId ?? draftEngine ?? defaultEngine;
      if (!available(modelId)) {
        setSetupNeeded(true);
        return;
      }
      createSession.mutate(
        { assistantId, ...(modelId ? { modelId } : {}) },
        {
          onSuccess: async (sessionId) => {
            if (!activeSession && account && draftIds && assistantId === EMR_ASSISTANT) {
              try {
                await folders.mutateAsync({ session: sessionId, ids: draftIds });
                setDraftFolders(undefined);
              } catch {
                await deleteSession.mutateAsync(sessionId);
                return;
              }
            }
            setPendingNewSession({ sessionId, text: "" });
          },
          onError: (error: Error) => toast.error(error.message || "Failed to start a conversation")
        }
      );
    },
    [createSession, assistantList, defaultEngine, draftEngine, modelOptions, status, activeSession, account, draftIds, folders, deleteSession]
  );

  const requestSessionDeletion = (session: ChatSession) => {
    const job = session.job;
    setDeleteTarget({
      kind: "session",
      id: session.id,
      name: job ? [jobGroupName(job.jobName, job.jobId), job.jobId].join(" · ") : session.title
    });
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    const mutation = deleteTarget.kind === "session" ? deleteSession : deleteAssistant;
    const fallback = deleteTarget.kind === "session" && activeSession?.id === deleteTarget.id
      ? runs.find((run) => run.id !== deleteTarget.id)?.id ?? null
      : null;
    mutation.mutate(deleteTarget.id, {
      onSuccess: () => {
        toast.success(t("{name} deleted", { name: deleteTarget.name }));
        setActiveSessionId((id) =>
          id === deleteTarget.id || (deleteTarget.kind === "assistant" && activeAssistant?.id === deleteTarget.id)
            ? fallback
            : id
        );
        setDeleteTarget(null);
      },
      onError: (error: Error) => toast.error(error.message || "Failed to delete")
    });
  };

  const handleClearContext = async () => {
    const cleared = await conversation.clearContext();
    toast[cleared ? "success" : "info"](
      cleared ? t("Context cleared. Earlier messages stay visible.") : t("Nothing to clear yet.")
    );
  };

  // Cmd+K clears the context from anywhere on the chat page. The listener is
  // bound once and reads the latest handler and streaming/session state through
  // refs, so re-rendering never churns the DOM listener. Clearing mid-reply or
  // with nothing to work on would be confusing, so the shortcut stays quiet in
  // those cases — the same cases that disable the toolbar button.
  const handleClearContextRef = useRef(handleClearContext);
  handleClearContextRef.current = handleClearContext;
  const isStreamingRef = useRef(conversation.streaming !== null || conversation.sending);
  isStreamingRef.current = conversation.streaming !== null || conversation.sending;
  const noModelsRef = useRef(noModels);
  noModelsRef.current = noModels;
  const activeSessionRef = useRef(activeSession);
  activeSessionRef.current = activeSession;
  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        isImeComposing(event) ||
        document.querySelector('[role="dialog"],[role="menu"],[role="listbox"]')
      )
        return;
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setSidebarVisible(true);
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>("#ai-filter")?.select());
        return;
      }
      if (event.key === "Escape" && isStreamingRef.current) {
        event.preventDefault();
        void conversationRef.current.cancel();
        return;
      }
      if (!isClearContextKey(event)) return;
      if (isStreamingRef.current || noModelsRef.current || !activeSessionRef.current) return;
      event.preventDefault();
      void handleClearContextRef.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [visible]);

  const handleRename = () => {
    if (!renaming) return;
    const title = renaming.title.trim();
    if (!title) {
      toast.error("Enter a title.");
      return;
    }
    updateSession.mutate(
      { id: renaming.id, title },
      {
        onSuccess: () => setRenaming(null),
        onError: (error: Error) => toast.error(error.message || "Failed to rename")
      }
    );
  };

  // Per-message actions, kept in handlers here so MessageList stays presentational.
  const handleCopy = useCallback((message: ChatMessage) => {
    const text = message.content;
    if (!text) return;
    navigator.clipboard.writeText(text).then(
      () => toast.success(t("Copied to clipboard")),
      () => toast.error("Failed to copy to clipboard")
    );
  }, [t]);

  /** Edit clicked on a past question: pull its text into the composer and grey it out. */
  const handleEditRequest = useCallback((message: ChatMessage) => {
    setEditingMessage(message);
    setComposerText(message.content ?? "");
  }, []);

  /** Esc or the composer's ✕: leave edit mode without touching the message. */
  const handleCancelEdit = () => {
    setEditingMessage(null);
    setComposerText("");
  };

  /**
   * The composer's send. While a past question is being edited, the box re-answers
   * that question instead of sending a new one — mirroring the old inline editor.
   * Re-answering always runs, even when the wording is unchanged: in edit mode the
   * send action means "regenerate", and an unchanged-text no-op would read as the
   * button being dead.
   */
  const handleComposerSend = async (text: string) => {
    if (!activeSession && !emrAssistant) return;
    if (editingMessage) {
      const original = editingMessage.content?.trim() ?? "";
      const message = editingMessage;
      const target = text.trim();
      setEditingMessage(null);
      setComposerText("");
      try {
        await conversation.edit(message.id, target);
        // An unchanged text is still a regenerate; the fresh stream already shows
        // that, so only an actual wording change earns a success toast.
        if (target !== original) {
          toast.success(t("Question updated and answered again"));
        }
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to update the message");
      }
      return;
    }
    if ((pendingEngine || (!activeSession && local)) && effectiveModelId) {
      if (preparingFirstMessage || pendingNewSession) return;
      setPreparingFirstMessage(true);
      const source = pendingEngine ? activeSession : null;
      // null restores inheritance, undefined keeps the source chat's choice.
      const workspaceIds = pendingEngine?.workspaceIds !== undefined
        ? pendingEngine.workspaceIds
        : source ? source.workspaceIds : draftIds;
      let sessionId: string | undefined;
      try {
        sessionId = await createSession.mutateAsync({
          assistantId: source?.assistantId ?? EMR_ASSISTANT,
          ...(source ? { title: source.title, job: source.job ?? undefined } : {}),
          modelId: effectiveModelId
        });
        if (currentSelectionKey.current !== selectionKey) throw new Error(t("AWS account changed."));
        if (account && workspaceIds) {
          await folders.mutateAsync({ session: sessionId, ids: workspaceIds, copy: !!source });
          if (currentSelectionKey.current !== selectionKey) throw new Error(t("AWS account changed."));
        }
        if (source) setEngineDraft(undefined);
        else setDraftFolders(undefined);
        setPendingNewSession({ sessionId, text });
      } catch (error) {
        if (sessionId) {
          try {
            await deleteSession.mutateAsync(sessionId);
          } catch {
            toast.error(t("Could not remove the unfinished conversation."));
          }
        }
        if (currentSelectionKey.current === selectionKey && activeSessionRef.current?.id === activeSession?.id) {
          setComposerText(text);
        } else if (source) {
          drafts.current.set(source.id, text);
        }
        toast.error(formatAppError(error, t("Failed to start a conversation")));
      } finally {
        setPreparingFirstMessage(false);
      }
      return;
    }
    try {
      await conversation.send(text);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to send the message");
    }
  };

  /** Jump to the Providers tab with the provider of the session's currently selected model. */
  const handleConfigureProvider = useCallback(() => {
    if (local) {
      if (onConfigureAgents) onConfigureAgents();
      else onConfigureModels();
      return;
    }
    onConfigureModels(effectiveProviderId ?? undefined);
  }, [local, onConfigureAgents, onConfigureModels, effectiveProviderId]);

  const beginSidebarResize = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = sidebarWidth;

    const onMouseMove = (moveEvent: MouseEvent) => {
      setSidebarWidth(clampSidebarWidth(startWidth + moveEvent.clientX - startX));
    };
    const onMouseUp = () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
  };

  const nudgeSidebarWidth = (delta: number) => {
    setSidebarWidth((current) => clampSidebarWidth(current + delta));
  };

  const handleRegenerate = useCallback(async (message: ChatMessage) => {
    try {
      await conversation.regenerate(message.id);
    } catch (error) {
      toast.error(errorMessage(error, "Failed to regenerate the answer"));
    }
  }, [conversation.regenerate]);

  const handleRegenerateWithModel = useCallback(async (message: ChatMessage, modelId: string) => {
    try {
      await conversation.regenerate(message.id, modelId);
    } catch (error) {
      toast.error(errorMessage(error, "Failed to regenerate the answer"));
    }
  }, [conversation.regenerate]);

  /** Switch which recorded answer of a message is displayed. */
  const handleSwitchVersion = useCallback(async (message: ChatMessage, versionId: string) => {
    try {
      await conversation.switchVersion(message.id, versionId);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to switch the answer version");
    }
  }, [conversation.switchVersion]);

  const handleMessageDelete = async () => {
    if (!messageDeleteTarget) return;
    try {
      await conversation.deleteMessage(messageDeleteTarget.id);
      toast.success(t("Message deleted"));
      setMessageDeleteTarget(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to delete the message");
    }
  };

  if (assistants.isLoading || sessions.isLoading) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" />
        {t("Loading conversations...")}
      </p>
    );
  }

  if (sessionsUnavailable) {
    return (
      <div className="flex items-start gap-3 rounded-md border border-destructive/30 p-3">
        <div role="alert" className="min-w-0 flex-1 space-y-1 text-sm">
          <p className="font-medium text-destructive">{t("Could not load conversations.")}</p>
          <p className="break-words text-muted-foreground">{formatAppError(sessions.error, "")}</p>
        </div>
        <Button type="button" size="sm" variant="outline" disabled={sessions.isFetching} onClick={() => void sessions.refetch()}>
          {t("Retry")}
        </Button>
      </div>
    );
  }

  const busy =
    folders.isPending || streamingActive || conversation.sending || updateSession.isPending ||
    createSession.isPending || preparingFirstMessage || !!pendingNewSession || !!queuedAnalyze;
  const changeModel = (modelId: string) => {
    if (!activeSession) return setDraftEngine(modelId);
    const currentEngine = parseAgent(storedModelId)?.kind ?? providerForModelRef(storedModelId) ?? storedModelId;
    const nextEngine = parseAgent(modelId)?.kind ?? providerForModelRef(modelId) ?? modelId;
    if (currentEngine !== nextEngine && (activeSession.messageCount || conversation.messages.length)) {
      setEngineDraft({ sessionId: activeSession.id, modelId, workspaceIds: pendingEngine?.workspaceIds });
      return;
    }
    setEngineDraft(undefined);
    if (modelId === storedModelId) return;
    updateSession.mutate({ id: activeSession.id, modelId }, { onError: (error: Error) => toast.error(error.message) });
  };
  const hasRunHistory = !!activeSession?.job && runs.length > 1;
  const draftModel = pendingEngine && findModelOption(modelOptions, pendingEngine.modelId);
  const targetName = local ? agentNames[local] : draftModel?.providerName ?? t("AI providers");
  const openAgents = () => (onConfigureAgents ? onConfigureAgents() : onConfigureModels());

  return (
    <div data-chat-keyboard-scope className="flex min-h-0 min-w-0 flex-1 gap-0 overflow-hidden">
      <Dialog open={setupNeeded} onOpenChange={setSetupNeeded}>
        <DialogContent className="max-w-md">
          <DialogTitle>{t("Choose a model or agent")}</DialogTitle>
          <DialogDescription>
            {t("Configure an available model or select a local agent before starting a conversation.")}
          </DialogDescription>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => { setSetupNeeded(false); openAgents(); }}>
              {t("Agent settings")}
            </Button>
            <Button size="sm" onClick={() => { setSetupNeeded(false); onConfigureModels(); }}>
              {t("Configure a provider")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {sidebarVisible ? (
        <>
          <div
            className="flex min-h-0 shrink-0 flex-col overflow-hidden bg-muted/20 p-2"
            style={{ width: sidebarWidth }}
          >
            <AssistantSidebar
              assistants={assistantList}
              sessions={sessionList}
              activeSessionId={activeSession?.id ?? null}
              onSelectSession={setActiveSessionId}
              onAddAssistant={() => setAssistantDialog({ open: true, assistant: null })}
              onEditAssistant={(assistant) => setAssistantDialog({ open: true, assistant })}
              onDeleteAssistant={(assistant) =>
                setDeleteTarget({ kind: "assistant", id: assistant.id, name: assistant.name })
              }
              onNewSession={startSession}
              onDeleteSession={requestSessionDeletion}
            />
          </div>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t("Resize assistant sidebar")}
            aria-valuemin={SIDEBAR_MIN_WIDTH}
            aria-valuemax={SIDEBAR_MAX_WIDTH}
            aria-valuenow={sidebarWidth}
            tabIndex={0}
            className="group relative w-2 shrink-0 cursor-col-resize touch-none"
            onMouseDown={beginSidebarResize}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft") {
                event.preventDefault();
                nudgeSidebarWidth(-16);
              }
              if (event.key === "ArrowRight") {
                event.preventDefault();
                nudgeSidebarWidth(16);
              }
            }}
          >
            <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border transition-colors group-hover:bg-primary/50 group-focus-visible:bg-primary" />
          </div>
        </>
      ) : null}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex shrink-0 items-center gap-2 border-b p-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8 shrink-0"
                aria-label={sidebarVisible ? t("Hide the sidebar") : t("Show the sidebar")}
                onClick={() => {
                  localStorage.setItem("ai-sidebar-hidden", sidebarVisible ? "yes" : "no");
                  setSidebarVisible(!sidebarVisible);
                }}
              >
                {sidebarVisible ? <PanelLeftClose className="size-4" /> : <PanelLeftOpen className="size-4" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{sidebarVisible ? t("Hide sidebar") : t("Show sidebar")}</TooltipContent>
          </Tooltip>

          <EnginePicker
            value={effectiveModelId}
            apiId={storedModelId && !parseAgent(storedModelId) ? storedModelId : defaultApi}
            disabled={busy || conversation.isLoading || !!editingMessage}
            onChange={(id) => {
              const kind = parseAgent(id)?.kind;
              changeModel(kind && kind === parseAgent(storedModelId)?.kind && storedModelId ? storedModelId : id);
            }}
            onSettings={openAgents}
          />
          {activeSession ? (
            <>
              <button
                type="button"
                onDoubleClick={() => setRenaming({ id: activeSession.id, title: activeSession.title })}
                className="min-w-0 flex-1 truncate rounded px-1 text-left text-sm font-medium hover:bg-muted/60"
                title={t("Double-click to rename")}
              >
                {activeSession.title}
              </button>
            </>
          ) : (
            <span className="flex-1 text-sm text-muted-foreground">{t("No conversation selected")}</span>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 text-primary"
            aria-label={t("Start a new chat")}
            title={t("Start a new chat")}
            disabled={busy || (!activeSession && !emrAssistant)}
            onClick={() => startSession(activeSession?.assistantId ?? EMR_ASSISTANT, effectiveModelId)}
          >
            <Plus className="size-4" />
          </Button>
        </div>

        {activeSession?.job && (
          <JobContext
            nav={nav}
            session={activeSession}
            runs={runs}
            onSelect={setActiveSessionId}
            disabled={noModels || busy || conversation.isLoading || !!editingMessage}
            onDelete={requestSessionDeletion}
            onAnalyze={async (text) => {
              if (pendingEngine) return handleComposerSend(text);
              try {
                await conversation.clearContext();
                await conversation.send(text);
              } catch (e) {
                toast.error(e instanceof Error ? e.message : t("Analysis failed"));
              }
            }}
          />
        )}
        <div className="relative flex min-h-0 min-w-0 flex-1">
          {/* The transcript owns its own scrolling — see MessageList. */}
          <WorkspaceS3Navigation.Provider value={nav.onOpenS3}>
            <MessageList
              job={activeSession?.job}
              sessionId={activeSession?.id ?? null}
              messages={conversation.messages}
              assistant={activeAssistant}
              streaming={conversation.streaming}
              isLoading={conversation.isLoading}
              keyboardActive={visible}
              modelOptions={modelOptions}
              editingMessageId={editingMessage?.id ?? null}
              onCopy={handleCopy}
              onEdit={handleEditRequest}
              onConfigureProvider={handleConfigureProvider}
              onDelete={setMessageDeleteTarget}
              onRegenerate={handleRegenerate}
              onRegenerateWithModel={handleRegenerateWithModel}
              onSwitchVersion={handleSwitchVersion}
              emptyHint={
                !assistantList.length ? (
                  <p className="text-sm text-muted-foreground">{t("Enable this assistant in Manage assistants first.")}</p>
                ) : !activeSession && !emrAssistant && !noModels ? (
                  <p className="text-sm text-muted-foreground">{t("Select an assistant to start a conversation.")}</p>
                ) : local && !status[local].ready ? (
                  <Button variant="outline" size="sm" onClick={openAgents}>
                    {t("Configure in Agent settings")}
                  </Button>
                ) : noModels ? (
                  <div className="space-y-3 text-sm">
                    <div className="flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-xs dark:bg-amber-950/30">
                      <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
                      <p>
                        {t(
                          "No model is configured yet. Chat sends your messages and tool results — including log excerpts — to the provider you configure. Until now this app sent nothing anywhere except AWS."
                        )}
                      </p>
                    </div>
                    <Button type="button" size="sm" variant="outline" className="mr-2" onClick={openAgents}>
                      {t("Agent settings")}
                    </Button>
                    <Button type="button" size="sm" onClick={() => onConfigureModels()}>
                      {t("Configure a provider")}
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-1 text-sm text-muted-foreground">
                    {!local && !activeSession && assistantList.some((a) => a.id === EMR_ASSISTANT) && (
                      <Button
                        type="button"
                        size="sm"
                        className="mb-2"
                        disabled={createSession.isPending}
                        onClick={() => startSession(EMR_ASSISTANT, effectiveModelId)}
                      >
                        {t("Start EMR analysis")}
                      </Button>
                    )}
                    {activeSession?.job ? (
                      <p>{t("Use Job actions → Analyze again to start a new diagnosis.")}</p>
                    ) : activeSession && activeSession.assistantId !== EMR_ASSISTANT ? (
                      <p>{t("Ask the assistant…")}</p>
                    ) : (
                      <>
                        <p>{t("Paste a job id and ask why it failed.")}</p>
                        <p className="text-xs">
                          {local
                            ? t("Read-only EMR diagnosis · logs and matching rules")
                            : t("Check the job, inspect logs and review the evidence. Reruns follow approved rules.")}
                        </p>
                      </>
                    )}
                  </div>
                )
              }
            />
          </WorkspaceS3Navigation.Provider>
          {hasRunHistory && (
            <JobConversationHistory
              activeId={activeSession.id}
              runs={runs}
              modelOptions={modelOptions}
              onSelect={setActiveSessionId}
            />
          )}
        </div>

        {visible &&
          activeSession?.job &&
          onRule &&
          !noModels &&
          !composerText &&
          !editingMessage &&
          !busy && (
            <AnalysisActions
              key={activeSession.id}
              session={activeSession}
              runs={runs}
              messages={conversation.messages}
              onRule={onRule}
              ask={(text) => void handleComposerSend(text)}
            />
          )}
        {!activeSession && !sidebarVisible && sessionList.length > 0 && (
          <div className="mx-5 mb-3 min-h-0 overflow-hidden text-xs">
            <div className="mb-1 flex items-center justify-between text-muted-foreground">
              <span>{t("Recent conversations")}</span>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={() => {
                  setSidebarVisible(true);
                  localStorage.setItem("ai-sidebar-hidden", "no");
                }}
              >
                {t("View all")}
              </Button>
            </div>
            {sessionList.slice(0, 5).map((session, i) => (
              <div
                key={session.id}
                className={
                  "group/session relative flex items-center rounded-lg hover:bg-muted " +
                  (i >= 3 ? "[@media(max-height:740px)]:hidden" : "")
                }
              >
                <ConversationRow session={session} onClick={() => setActiveSessionId(session.id)} />
              </div>
            ))}
          </div>
        )}
        {pendingEngine && !editingMessage && (
          <p role="status" className="mx-4 mb-1 text-xs text-muted-foreground">
            {t("Sending will start a new conversation with {name}.", { name: targetName })}
          </p>
        )}
        <Composer
          controls={
            <>
              {local ? (
                status[local].ready ? (
                  <AgentControls value={effectiveModelId} disabled={busy || !!editingMessage} onChange={changeModel} />
                ) : (
                  <Button variant="ghost" size="sm" onClick={openAgents}>
                    {t("Agent settings")}
                  </Button>
                )
              ) : (
                !noProviders && (
                  <ModelSelect
                    options={modelOptions}
                    value={effectiveModelId}
                    disabled={busy || !!editingMessage}
                    onChange={changeModel}
                    className="h-7 w-auto max-w-52 gap-2 border-transparent bg-transparent px-2 text-xs shadow-none hover:bg-muted"
                  />
                )
              )}
              {account && (activeSession || emrAssistant) && (
                <WorkspacePicker
                  account={account}
                  key={selectionKey + (activeSession?.id ?? "")}
                  session={activeSession}
                  disabled={busy}
                  draft={activeSession ? pendingEngine?.workspaceIds : draftIds}
                  permissions={(activeAssistant ?? emrAssistant)?.enabledTools}
                  update={(ids) => {
                    if (pendingEngine) setEngineDraft({ ...pendingEngine, workspaceIds: ids });
                    else if (activeSession) folders.mutate({ session: activeSession.id, ids });
                    else setDraftFolders(ids ? { key: selectionKey, ids } : undefined);
                  }}
                  manage={onConfigureWorkspaces}
                />
              )}
            </>
          }
          placeholder={
            !activeSession && local
              ? t("Message {agent} or paste a failed job ID…", { agent: agentNames[local] })
              : activeSession?.job
                ? t("Ask a follow-up about this run…")
                : activeSession?.assistantId !== EMR_ASSISTANT
                  ? t("Ask the assistant…")
                  : undefined
          }
          disabled={
            (!activeSession && (!local || !emrAssistant)) ||
            noModels ||
            folders.isPending ||
            createSession.isPending ||
            updateSession.isPending ||
            preparingFirstMessage ||
            !!pendingNewSession ||
            !!queuedAnalyze
          }
          streaming={conversation.sending || conversation.streaming !== null}
          value={composerText}
          onValueChange={setComposerText}
          editing={editingMessage !== null}
          onSend={(text) => void handleComposerSend(text)}
          onCancel={() => void conversation.cancel()}
          onClearContext={() => void handleClearContext()}
          onCancelEdit={handleCancelEdit}
        />
      </div>

      <AssistantFormDialog
        assistant={assistantDialog.assistant}
        open={assistantDialog.open}
        onOpenChange={(open) => setAssistantDialog((current) => ({ ...current, open }))}
      />

      <Dialog open={renaming !== null} onOpenChange={(open) => !open && setRenaming(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("Rename conversation")}</DialogTitle>
          </DialogHeader>
          <Input
            value={renaming?.title ?? ""}
            onChange={(event) => setRenaming((current) => (current ? { ...current, title: event.target.value } : null))}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                if (isImeComposing(event)) return;
                event.preventDefault();
                handleRename();
              }
            }}
            aria-label={t("Conversation title")}
            autoFocus
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRenaming(null)}>
              {t("Cancel")}
            </Button>
            <Button type="button" onClick={handleRename} disabled={updateSession.isPending}>
              {t("Save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {deleteTarget?.kind === "session" ? t("Delete conversation?") : t("Delete assistant?")}
            </DialogTitle>
            <DialogDescription>
              {t("This permanently removes")} <span className="font-medium text-foreground">{deleteTarget?.name}</span>
              {deleteTarget?.kind === "assistant"
                ? t("and every conversation belonging to it, including any log excerpts stored with them.")
                : t("and its messages, including any log excerpts stored with them.")}{" "}
              {t("This cannot be undone.")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleteTarget(null)}>
              {t("Cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteSession.isPending || deleteAssistant.isPending}
              onClick={confirmDelete}
            >
              {t("Delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={messageDeleteTarget !== null} onOpenChange={(open) => !open && setMessageDeleteTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Delete this message?")}</DialogTitle>
            <DialogDescription>
              {t(
                "The message and any answer it produced are removed. Tool results that read job logs are stored locally, so this also clears whatever they brought back. This cannot be undone."
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setMessageDeleteTarget(null)}>
              {t("Cancel")}
            </Button>
            <Button type="button" variant="destructive" onClick={() => void handleMessageDelete()}>
              {t("Delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Picks the message off an error of any shape (Tauri errors are plain objects). */
function errorMessage(error: unknown, fallback: string) {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return fallback;
}
