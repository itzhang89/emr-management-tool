import { useEffect, useLayoutEffect, useRef } from "react";
import { LoaderCircle } from "lucide-react";
import {
  AssistantMessage,
  ContextResetDivider,
  UserMessage,
  type ModelActionOption
} from "@/components/ai/chat/MessageBubble";
import { toolStepFromEvent, toolStepFromStored } from "@/components/ai/chat/ToolCallStep";
import { useT } from "@/i18n";
import type { StreamingTurn } from "@/services/chatStream";
import { jobAnalysisPrompt } from "@/services/aiAnalyzeJob";
import type { JobAnalysisContext, ChatAssistant, ChatMessage } from "@/types/domain";

/**
 * How far from the bottom still counts as "following the conversation". Auto-
 * scrolling someone who scrolled up to re-read a log excerpt would fight them, so
 * streamed tokens only pull the view down while they are already at the end.
 */
const FOLLOW_THRESHOLD_PX = 80;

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
}: {
  job?: JobAnalysisContext | null;
  sessionId: string | null;
  messages: ChatMessage[];
  assistant?: ChatAssistant;
  streaming: StreamingTurn | null;
  isLoading: boolean;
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
}) {
  const t = useT();
  const scrollRef = useRef<HTMLDivElement>(null);
  const assistantName = assistant?.builtIn ? t(assistant.name) : (assistant?.name ?? t("Assistant"));

  const scrollToBottom = () => {
    const container = scrollRef.current;
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  };

  // Opening a conversation shows its most recent messages, not its oldest. Before
  // paint, so it does not read as a scroll down from the top.
  useLayoutEffect(scrollToBottom, [sessionId, isLoading]);

  // A new message always pulls the view down: it is either the user's own, or the
  // start of the answer they just asked for.
  useEffect(scrollToBottom, [messages.length]);

  // Streamed tokens follow only from the bottom, so reading back through the
  // transcript is not interrupted mid-reply.
  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
    if (distanceFromBottom <= FOLLOW_THRESHOLD_PX) {
      scrollToBottom();
    }
  }, [streaming?.text, streaming?.toolCalls.length]);

  // While a turn is streaming for this conversation the live bubble below is the
  // single representation of the answer in flight. The persisted assistant row
  // the backend reserved for it (an empty placeholder, still unwritten until the
  // turn finishes) must not render underneath as a ghost — that happens when the
  // user switches back to a conversation that kept generating in the background,
  // whose transcript is refetched mid-stream. Match it by id once known, and by
  // "empty tail placeholder" before the first delta assigns an id.
  const lastSeq = messages.length > 0 ? messages[messages.length - 1].seq : -1;
  const isInFlight = (message: ChatMessage): boolean => {
    if (!streaming || message.role !== "assistant") return false;
    if (streaming.messageId && message.id === streaming.messageId) return true;
    const isEmptyPlaceholder =
      message.seq === lastSeq && !(message.content ?? "").trim() && !message.error && message.toolCalls.length === 0;
    return isEmptyPlaceholder;
  };

  return (
    // overscroll-contain keeps a wheel gesture that reaches the end of the
    // transcript from continuing into whatever scrolls behind it.
    <div
      ref={scrollRef}
      data-testid="chat-transcript"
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
        <div className="space-y-4 p-4">
          {messages.map((message) => {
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
          })}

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
  );
}
