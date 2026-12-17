import { formatModShortcut } from "@/lib/keyboardShortcut";
import { threadRows } from "@/services/aiAnalyzeJob";
import { useEffect, useMemo, useState } from "react";
import {
  Bot,
  ChevronRight,
  Search,
  Activity,
  Database,
  GitCompare,
  ScanSearch,
  MessageSquarePlus,
  Plus,
  Settings2,
  Trash2
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { format, isToday, isValid } from "date-fns";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import type { ChatAssistant, ChatSession } from "@/types/domain";

/**
 * Two levels: assistants (presets) with their conversations indented beneath.
 *
 * Filtering matches on both levels and keeps an assistant visible when one of
 * its sessions matches, so searching for a job id finds the conversation about
 * it without the user having to know which assistant it belongs to.
 */
export function AssistantSidebar({
  assistants,
  sessions,
  activeSessionId,
  onSelectSession,
  onAddAssistant,
  onEditAssistant,
  onDeleteAssistant,
  onNewSession,
  onDeleteSession
}: {
  assistants: ChatAssistant[];
  sessions: ChatSession[];
  activeSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  onAddAssistant: () => void;
  onEditAssistant: (assistant: ChatAssistant) => void;
  onDeleteAssistant: (assistant: ChatAssistant) => void;
  onNewSession: (assistantId: string) => void;
  onDeleteSession: (session: ChatSession) => void;
}) {
  const t = useT();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const activeId = sessions.find((s) => s.id === activeSessionId)?.assistantId;
  useEffect(() => {
    if (!activeId) return;
    setCollapsed((old) => ({ ...old, [activeId]: false }));
    const frame = requestAnimationFrame(() =>
      document.querySelector("#ai-sessions [aria-current=true]")?.scrollIntoView?.({ block: "nearest" })
    );
    return () => cancelAnimationFrame(frame);
  }, [activeSessionId, activeId]);
  const [filter, setFilter] = useState("");

  const groups = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return assistants
      .map((assistant) => {
        const own = sessions.filter((session) => session.assistantId === assistant.id);
        if (!needle) return { assistant, sessions: threadRows(own, activeSessionId), matched: true };

        const assistantMatches = (assistant.builtIn ? t(assistant.name) : assistant.name)
          .toLowerCase()
          .includes(needle);
        const matching = own.filter((session) =>
          [session.title, session.job?.jobName, session.job?.jobId, session.job?.virtualClusterName].some((value) =>
            value?.toLowerCase().includes(needle)
          )
        );
        return {
          assistant,
          // An assistant whose own name matches keeps all of its sessions.
          sessions: threadRows(assistantMatches ? own : matching, activeSessionId),
          matched: assistantMatches || matching.length > 0
        };
      })
      .filter((group) => group.matched);
  }, [assistants, sessions, filter, t, activeSessionId]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 pr-1">
      <div className="flex items-center gap-1">
        <div className="relative min-w-0 flex-1">
          <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
          <Input
            id="ai-filter"
            title={t("Filter conversations") + " · " + formatModShortcut("F")}
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label={t("Filter conversations")}
            placeholder={t("Search jobs or chats…")}
            className="h-8 pl-8 text-xs"
            onKeyDown={(event) => {
              if (event.key === "Escape" && filter) {
                event.preventDefault();
                setFilter("");
              }
            }}
          />
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          onClick={onAddAssistant}
          title={t("Add assistant")}
          aria-label={t("Add assistant")}
        >
          <Plus className="size-4" />
        </Button>
      </div>
      <div id="ai-sessions" className="workspace-scroll min-h-0 flex-1 overflow-y-auto">
        {groups.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {filter ? t("Nothing matches that filter.") : t("No assistants yet.")}
          </p>
        ) : (
          groups.map(({ assistant, sessions: own }, index) => {
            const name = assistant.builtIn ? t(assistant.name) : assistant.name;
            const Icon =
              assistant.id === "emr-failure-analysis"
                ? ScanSearch
                : assistant.id === "etl-daily-patrol"
                  ? Activity
                  : assistant.id === "source-yb-reconcile"
                    ? GitCompare
                    : assistant.id.startsWith("dbhub")
                      ? Database
                      : Bot;
            const open = Boolean(filter) || !(collapsed[assistant.id] ?? (index !== 0 && assistant.id !== activeId));
            return (
              <div key={assistant.id}>
                <div className="group flex h-9 items-center">
                  <button
                    type="button"
                    title={name}
                    aria-expanded={open}
                    onClick={() => {
                      setFilter("");
                      setCollapsed((old) => ({ ...old, [assistant.id]: open }));
                    }}
                    className="flex h-8 min-w-0 flex-1 items-center gap-1 text-[13px] font-semibold"
                  >
                    <ChevronRight
                      className={cn("size-3 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")}
                    />
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{name}</span>
                  </button>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-7 shrink-0 text-muted-foreground"
                        aria-label={t("New conversation with {name}", { name })}
                        onClick={() => onNewSession(assistant.id)}
                      >
                        <MessageSquarePlus className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{t("New conversation")}</TooltipContent>
                  </Tooltip>

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-7 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                        aria-label={t("Configure {name}", { name })}
                        onClick={() => onEditAssistant(assistant)}
                      >
                        <Settings2 className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{t("Configure")}</TooltipContent>
                  </Tooltip>

                  {/* The built-in assistant has no delete action — the backend
                    refuses, so offering the button would only produce an error. */}
                  {!assistant.builtIn && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-7 shrink-0 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100"
                          aria-label={t("Delete {name}", { name })}
                          onClick={() => onDeleteAssistant(assistant)}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{t("Delete assistant")}</TooltipContent>
                    </Tooltip>
                  )}
                </div>

                {!open ? null : own.length === 0 ? (
                  <p className="pl-6 text-xs text-muted-foreground">{t("No conversations yet.")}</p>
                ) : (
                  <div className="pl-2">
                    {own.map((session) => (
                      <div
                        key={session.id}
                        className={cn(
                          "group/session relative flex h-8 items-center rounded-md",
                          session.id === activeSessionId ? "bg-primary/10 font-medium text-primary" : "hover:bg-muted"
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectSession(session.id)}
                          aria-current={session.id === activeSessionId}
                          aria-label={session.title}
                          title={
                            session.job
                              ? [
                                  session.title,
                                  session.job.virtualClusterName ?? session.job.virtualClusterId,
                                  session.job.jobId
                                ].join(" · ")
                              : session.title
                          }
                          className="flex h-full min-w-0 flex-1 items-center gap-1 px-2 text-left text-[13px]"
                        >
                          <span className="flex-1 truncate">{session.title}</span>
                          {isValid(new Date(session.updatedAt)) && (
                            <span className="text-[11px] tabular-nums text-muted-foreground group-hover/session:invisible group-focus-within/session:invisible">
                              {format(
                                new Date(session.updatedAt),
                                isToday(new Date(session.updatedAt)) ? "HH:mm" : "MM/dd"
                              )}
                            </span>
                          )}
                        </button>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="absolute right-0 size-7 shrink-0 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover/session:opacity-100 focus-visible:opacity-100"
                              aria-label={t("Delete conversation {title}", { title: session.title })}
                              onClick={() => onDeleteSession(session)}
                            >
                              <Trash2 className="size-3" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>{t("Delete conversation")}</TooltipContent>
                        </Tooltip>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
