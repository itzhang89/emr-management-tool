import { useEffect, useRef } from "react";
import { Eraser, ArrowUp, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/i18n";
import { formatModShortcut, isImeComposing } from "@/lib/keyboardShortcut";

/**
 * The input area: message box, clear-context, and send/stop.
 *
 * Enter sends and Shift+Enter breaks the line — the convention for chat inputs,
 * where sending is the common action and a multi-line message the exception.
 *
 * The draft is controlled by the parent so clicking "Edit" on a past question can
 * load its text here and reuse this box to re-answer it. While `editing` is true
 * the banner explains what Enter does and how to back out, and Esc cancels.
 */
export function Composer({
  controls,
  placeholder,
  disabled,
  streaming,
  value,
  onValueChange,
  editing,
  onSend,
  onCancel,
  onClearContext,
  onCancelEdit
}: {
  controls?: React.ReactNode;
  placeholder?: string;
  disabled: boolean;
  streaming: boolean;
  value: string;
  onValueChange: (value: string) => void;
  editing: boolean;
  onSend: (text: string) => void;
  onCancel: () => void;
  onClearContext: () => void;
  onCancelEdit: () => void;
}) {
  const t = useT();
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Editing starts from the composer, so it should take focus there.
  useEffect(() => {
    if (editing) {
      textareaRef.current?.focus();
    }
  }, [editing]);

  const trimmed = value.trim();

  const submit = () => {
    if (!trimmed || disabled || streaming) return;
    onValueChange("");
    onSend(trimmed);
  };

  return (
    <div className="mx-3 mb-3 shrink-0 rounded-xl border bg-background p-2 focus-within:border-primary/60">
      {editing && (
        <div className="flex items-center justify-between gap-2 rounded-md bg-accent/60 px-2 py-1 text-xs text-muted-foreground">
          <span>{t("Editing a message — Enter re-answers · Esc cancels")}</span>
          <button
            type="button"
            aria-label={t("Cancel editing")}
            onClick={onCancelEdit}
            className="flex size-5 items-center justify-center rounded text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}
      <Textarea
        ref={textareaRef}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            // An Enter that confirms an IME candidate is not a send.
            if (isImeComposing(event)) return;
            event.preventDefault();
            submit();
          } else if (event.key === "Escape" && editing) {
            event.preventDefault();
            onCancelEdit();
          }
        }}
        placeholder={
          editing
            ? t("Edit the question…")
            : disabled
              ? t("Select or create a conversation to start")
              : (placeholder ?? t("Ask why a job failed — paste its job id"))
        }
        disabled={disabled}
        aria-label={t("Message")}
        className="workspace-scroll min-h-14 max-h-[180px] resize-none border-0 bg-transparent py-2 text-sm shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 [field-sizing:content]"
      />
      <div className="flex flex-wrap items-center gap-1 text-muted-foreground">
        {controls}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7"
              title={t("Clear context")}
              aria-label={t("Clear context")}
              onClick={onClearContext}
              disabled={disabled || streaming}
            >
              <Eraser className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {t("Keep the history visible but stop sending it to the model ({shortcut})", {
              shortcut: formatModShortcut("K")
            })}
          </TooltipContent>
        </Tooltip>

        <span className="ml-auto px-1 text-[11px]">{streaming ? "Esc" : "Shift + Enter · " + t("New line")}</span>
        {streaming ? (
          <Button type="button" variant="outline" size="sm" onClick={onCancel}>
            <Square className="mr-1.5 size-3.5" />
            {t("Stop")}
          </Button>
        ) : (
          <Button
            type="button"
            size="icon"
            className="size-8 rounded-full"
            aria-label={t("Send")}
            onClick={submit}
            disabled={disabled || !trimmed}
          >
            <ArrowUp className="size-4" />
          </Button>
        )}
      </div>
    </div>
  );
}
