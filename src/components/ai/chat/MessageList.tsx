import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, LoaderCircle } from "lucide-react";
import {
  AssistantMessage,
  ContextResetDivider,
  UserMessage,
  type ModelActionOption
} from "@/components/ai/chat/MessageBubble";
import { toolStepFromEvent, toolStepFromStored } from "@/components/ai/chat/ToolCallStep";
import { Button } from "@/components/ui/button";
import { historyShortcutBlocked } from "@/lib/keyboardShortcut";
import { useT } from "@/i18n";
import { smoothTranscriptWheel } from "./transcriptWheel";
import type { StreamingTurn } from "@/services/chatStream";
import { jobAnalysisPrompt } from "@/services/aiAnalyzeJob";
import type { JobAnalysisContext, ChatAssistant, ChatMessage } from "@/types/domain";

type MessageListProps = {
  job?: JobAnalysisContext | null;
  sessionId: string | null;
  messages: ChatMessage[];
  assistant?: ChatAssistant;
  streaming: StreamingTurn | null;
  isLoading: boolean;
  keyboardActive?: boolean;
  emptyHint: React.ReactNode;
  /** The models the "@" answer action offers. */
  modelOptions: ModelActionOption[];
  /** The user message being edited through the composer, dimmed in the transcript. */
  editingMessageId: string | null;
  onCopy: (message: ChatMessage) => void;
  onEdit: (message: ChatMessage) => void;
  /** Open the Providers tab for the provider of the conversation's current model. */
  onConfigureProvider: () => void;
  onDelete: (message: ChatMessage) => void;
  onRegenerate: (message: ChatMessage) => void;
  onRegenerateWithModel: (message: ChatMessage, modelId: string) => void;
  onSwitchVersion: (message: ChatMessage, versionId: string) => void;
};

/**
 * The transcript, oldest first, with the in-flight turn appended.
 *
 * This component owns its scroll container. It was previously scrolled by an
 * ancestor through `scrollIntoView`, which scrolls *every* scrollable ancestor —
 * so a long conversation moved the whole page rather than the transcript.
 *
 * Persisted messages and the streaming turn are rendered by the same components,
 * so a reply looks identical while it streams and after a restart.
 */
export function MessageList({
  sessionId,
  job,
  messages,
  assistant,
  streaming,
  isLoading,
  keyboardActive = true,
  emptyHint,
  modelOptions,
  editingMessageId,
  onCopy,
  onEdit,
  onConfigureProvider,
  onDelete,
  onRegenerate,
  onRegenerateWithModel,
  onSwitchVersion
}: MessageListProps) {
  const t = useT();
  const assistantName = assistant?.builtIn ? t(assistant.name) : (assistant?.name ?? t("Assistant"));
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const lastScrollTop = useRef(0);
  const lastSeq = messages.at(-1)?.seq ?? -1;
  const hasContent = messages.length > 0 || streaming !== null;
  const previousSeq = useRef(lastSeq);
  const [showLatest, setShowLatest] = useState(false);

  const scrollToBottom = () => {
    const container = scrollRef.current;
    if (!container) return;
    const bottom = Math.max(0, container.scrollHeight - container.clientHeight);
    container.scrollTop = bottom;
    lastScrollTop.current = container.scrollTop;
  };

  const followLatest = () => {
    following.current = true;
    setShowLatest(false);
    scrollToBottom();
  };

  // A session switch or initial load opens at the newest messages.
  useLayoutEffect(() => {
    previousSeq.current = lastSeq;
    followLatest();
  }, [sessionId, isLoading]);

  useLayoutEffect(() => {
    let newQuestion = false;
    for (let i = messages.length - 1; i >= 0 && messages[i].seq > previousSeq.current; i--) {
      if (messages[i].role === "user") {
        newQuestion = true;
        break;
      }
    }
    previousSeq.current = lastSeq;
    if (newQuestion) followLatest();
    else if (following.current && typeof ResizeObserver === "undefined") scrollToBottom();
  }, [messages, lastSeq]);

  useLayoutEffect(() => {
    if (following.current && typeof ResizeObserver === "undefined") scrollToBottom();
  }, [streaming]);

  // Stream growth, expanded tools and viewport resizes share one callback
  // after layout. Keep the scroll position when the user is reading history.
  useLayoutEffect(() => {
    const content = contentRef.current;
    const viewport = scrollRef.current;
    if (!content || !viewport || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (following.current) scrollToBottom();
    });
    observer.observe(content);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [sessionId, isLoading, hasContent]);

  useLayoutEffect(() => {
    const viewport = scrollRef.current;
    if (!viewport) return;
    return smoothTranscriptWheel(viewport, () => {
      if (!following.current) return;
      following.current = false;
      setShowLatest(true);
    });
  }, [sessionId]);

  useEffect(() => {
    if (!keyboardActive || isLoading || !hasContent) return;
    const viewport = scrollRef.current;
    if (!viewport) return;
    const scope = viewport.closest("[data-chat-keyboard-scope]") ?? viewport;
    const panel = scope.closest('[role="tabpanel"]');

    const scrollWithKey = (event: KeyboardEvent) => {
      if (!["ArrowUp", "ArrowDown", "PageUp", "PageDown"].includes(event.key)) return;
      if (historyShortcutBlocked(event) || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (target instanceof Element && target !== document.body) {
        if (target !== panel && !scope.contains(target) && !target.matches('[data-ai-primary-tab="chat"]')) return;
        if (target.closest('input, textarea, select, [contenteditable], [role="combobox"], [role="slider"]')) return;
      }

      const bottom = viewport.scrollHeight - viewport.clientHeight;
      if (bottom <= 0) return;
      event.preventDefault();
      const line = 40;
      const distance = event.key.startsWith("Page") ? Math.max(line, viewport.clientHeight - line) : line;
      const direction = event.key.endsWith("Up") ? -1 : 1;
      const next = Math.min(bottom, Math.max(0, viewport.scrollTop + direction * distance));
      const atBottom = bottom - next <= 1;
      following.current = atBottom;
      setShowLatest(!atBottom);
      viewport.scrollTop = next;
      lastScrollTop.current = viewport.scrollTop;
    };

    document.addEventListener("keydown", scrollWithKey);
    return () => document.removeEventListener("keydown", scrollWithKey);
  }, [keyboardActive, isLoading, hasContent]);

  const handleScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
    const atBottom = scrollHeight - scrollTop - clientHeight <= 1;
    // Only an actual move away from the bottom pauses following. A height
    // change can increase the distance to the bottom without moving the user.
    if (atBottom || scrollTop < lastScrollTop.current) {
      if (following.current !== atBottom) {
        following.current = atBottom;
        setShowLatest(!atBottom);
      }
    }
    lastScrollTop.current = scrollTop;
  };

  return (
    // overscroll-contain keeps a wheel gesture that reaches the end of the
    // transcript from continuing into whatever scrolls behind it.
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        data-testid="chat-transcript"
        aria-keyshortcuts="ArrowUp ArrowDown PageUp PageDown"
        className="workspace-scroll min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain"
      >
        {isLoading ? (
          <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" />
            {t("Loading conversation...")}
          </p>
        ) : messages.length === 0 && !streaming ? (
          <div className="grid min-h-full place-items-center p-4 text-center">{emptyHint}</div>
        ) : (
          <div ref={contentRef} className="space-y-4 p-4">
            <MessageHistory
              job={job}
              messages={messages}
              assistant={assistant}
              inFlightId={streaming?.messageId}
              hasStreamingTurn={streaming !== null}
              modelOptions={modelOptions}
              editingMessageId={editingMessageId}
              onCopy={onCopy}
              onEdit={onEdit}
              onConfigureProvider={onConfigureProvider}
              onDelete={onDelete}
              onRegenerate={onRegenerate}
              onRegenerateWithModel={onRegenerateWithModel}
              onSwitchVersion={onSwitchVersion}
            />

            {streaming && (
              <AssistantMessage
                assistantName={assistantName}
                accent={assistant?.accent}
                text={streaming.text || null}
                toolSteps={streaming.toolCalls.map(toolStepFromEvent)}
                error={streaming.error}
                errorDetails={streaming.errorDetails ?? null}
                streaming
                startedAt={streaming.startedAt}
                versions={[]}
                modelOptions={modelOptions}
                onCopy={() => {}}
                onRegenerate={() => {}}
                onRegenerateWithModel={() => {}}
                onSwitchVersion={() => {}}
                onDelete={() => {}}
              />
            )}
          </div>
        )}
      </div>
      {showLatest && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full shadow-sm"
          onClick={followLatest}
        >
          <ArrowDown aria-hidden="true" className="size-4" />
          {t("Jump to latest")}
        </Button>
      )}
    </div>
  );
}

const MessageHistory = memo(function MessageHistory({
  job,
  messages,
  assistant,
  inFlightId,
  hasStreamingTurn,
  modelOptions,
  editingMessageId,
  onCopy,
  onEdit,
  onConfigureProvider,
  onDelete,
  onRegenerate,
  onRegenerateWithModel,
  onSwitchVersion
}: Omit<MessageListProps, "sessionId" | "streaming" | "isLoading" | "keyboardActive" | "emptyHint"> & {
  inFlightId?: string | null;
  hasStreamingTurn: boolean;
}) {
  const t = useT();
  const assistantName = assistant?.builtIn ? t(assistant.name) : (assistant?.name ?? t("Assistant"));
  const lastSeq = messages.at(-1)?.seq;
  const isInFlight = (message: ChatMessage) =>
    hasStreamingTurn && (
      message.id === inFlightId ||
      (message.seq === lastSeq && !(message.content ?? "").trim() && !message.error && !message.toolCalls.length)
    );

  return messages.map((message) => {
    if (message.role === "context_reset") {
      return <ContextResetDivider key={message.id} />;
    }
    if (message.role === "user") {
      return (
        <UserMessage
          key={message.id}
          summary={
            job && [jobAnalysisPrompt(job, "zh"), jobAnalysisPrompt(job, "en")].includes(message.content ?? "")
              ? t("Analyze failure · {job}", { job: job.jobId })
              : undefined
          }
          text={message.content ?? ""}
          dimmed={editingMessageId === message.id}
          createdAt={message.createdAt}
          onCopy={() => onCopy(message)}
          onEdit={() => onEdit(message)}
          onDelete={() => onDelete(message)}
        />
      );
    }
    if (message.role === "assistant") {
      if (isInFlight(message)) return null;
      return (
        <AssistantMessage
          key={message.id}
          assistantName={assistantName}
          accent={assistant?.accent}
          modelId={message.modelId}
          text={message.content}
          toolSteps={message.toolCalls.map(toolStepFromStored)}
          durationMs={message.durationMs}
          error={message.error}
          errorDetails={message.errorDetails}
          versions={message.versions ?? []}
          modelOptions={modelOptions}
          createdAt={message.createdAt}
          // The settings link opens the provider of the conversation's
          // current model — which errored is the point, and the panel
          // itself resolves that provider.
          onConfigureProvider={onConfigureProvider}
          onCopy={() => onCopy(message)}
          onRegenerate={() => onRegenerate(message)}
          onRegenerateWithModel={(modelId) => onRegenerateWithModel(message, modelId)}
          onSwitchVersion={(versionId) => onSwitchVersion(message, versionId)}
          onDelete={() => onDelete(message)}
        />
      );
    }
    // Tool rows are folded into their assistant message, so nothing to draw.
    return null;
  });
});
