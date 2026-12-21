import { ArrowDownWideNarrow, Check, Search, X } from "lucide-react";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
  type ReactNode
} from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { isImeComposing, formatModShortcut } from "@/lib/keyboardShortcut";
import { useT } from "@/i18n";
import type { S3ObjectEntry } from "@/types/domain";
import type { ObjectActions } from "./S3ObjectActions";
import { S3ObjectRow } from "./S3ObjectRow";

export type S3SortKey = "modified" | "name" | "size";
export function S3ObjectList({
  listRef,
  filterRef,
  filter,
  onFilter,
  sort,
  onSort,
  entries,
  prefix,
  selectedKey,
  dirty,
  actions,
  onSelect,
  onEnter,
  onKeyDown,
  renamingKey,
  renameInput,
  children
}: {
  listRef: RefObject<HTMLElement | null>;
  filterRef: RefObject<HTMLInputElement | null>;
  filter: string;
  onFilter: (value: string) => void;
  sort: S3SortKey;
  onSort: (value: S3SortKey) => void;
  entries: S3ObjectEntry[];
  prefix: string;
  selectedKey?: string;
  dirty: (entry: S3ObjectEntry) => boolean;
  actions: ObjectActions;
  onSelect: (entry: S3ObjectEntry) => void;
  onEnter: (entry: S3ObjectEntry) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  renamingKey?: string;
  renameInput: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  // Keep row callbacks stable while CodeMirror updates its cursor and draft.
  const handlers = useRef({ actions, onSelect, onEnter });
  useLayoutEffect(() => {
    handlers.current = { actions, onSelect, onEnter };
  });
  const rowActions = useMemo(
    () => ({
      transfer: (...args: Parameters<ObjectActions["transfer"]>) => handlers.current.actions.transfer(...args),
      transferPending: actions.transferPending,
      deletePending: actions.deletePending,
      rename: (entry: S3ObjectEntry) => handlers.current.actions.rename(entry),
      copy: (entry: S3ObjectEntry) => handlers.current.actions.copy(entry),
      download: (entry: S3ObjectEntry) => handlers.current.actions.download(entry),
      remove: (entry: S3ObjectEntry) => handlers.current.actions.remove(entry),
      select: (entry: S3ObjectEntry) => handlers.current.onSelect(entry),
      enter: (entry: S3ObjectEntry) => handlers.current.onEnter(entry)
    }),
    [actions.transferPending, actions.deletePending]
  );
  return (
    <>
      <div className="flex h-14 shrink-0 items-center gap-2 border-b px-3">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-2 left-2 size-4 text-muted-foreground" />
          <Input
            ref={filterRef}
            className="h-8 bg-background pr-7 pl-8 text-table"
            aria-label={t("Filter loaded items")}
            placeholder={t("Filter loaded items")}
            title={formatModShortcut("F")}
            value={filter}
            onChange={(e) => onFilter(e.target.value)}
            onKeyDown={(e) => {
              if (isImeComposing(e)) return;
              if (e.key === "Escape") {
                onFilter("");
                listRef.current?.focus();
              }
              if ((e.key === "ArrowDown" || e.key === "Enter") && entries.length) {
                e.preventDefault();
                listRef.current?.focus();
                onSelect(entries[0]);
              }
            }}
          />
          {filter && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("Clear filter")}
              className="absolute top-0.5 right-0.5 size-7"
              onClick={() => {
                onFilter("");
                filterRef.current?.focus();
              }}
            >
              <X className="size-3.5" />
            </Button>
          )}
        </div>
        <SortMenu value={sort} onChange={onSort} />
      </div>
      <nav
        ref={listRef}
        aria-label={t("S3 objects")}
        className="workspace-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto py-1 outline-none focus-visible:[&_[data-selected=true]]:ring-1 focus-visible:[&_[data-selected=true]]:ring-inset focus-visible:[&_[data-selected=true]]:ring-primary/35"
        tabIndex={0}
        onKeyDown={onKeyDown}
      >
        {children}
        <ul>
          {entries.map((entry, i) => (
            <li
              key={entry.key}
              className={cn(entry.kind === "file" && entries[i - 1]?.kind === "folder" && "mt-1 border-t pt-1")}
            >
              {renamingKey === entry.key ? (
                <div className="flex h-11 items-center px-2">{renameInput}</div>
              ) : (
                <S3ObjectRow
                  entry={entry}
                  prefix={prefix}
                  active={entry.key === selectedKey}
                  dirty={dirty(entry)}
                  actions={rowActions}
                  select={rowActions.select}
                  enter={rowActions.enter}
                />
              )}
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}
function SortMenu({
  value,
  onChange,
  className
}: {
  value: S3SortKey;
  onChange: (next: S3SortKey) => void;
  className?: string;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const options: { key: S3SortKey; label: string }[] = [
    { key: "modified", label: t("Modified") },
    { key: "name", label: t("Name") },
    { key: "size", label: t("Size") }
  ];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={cn("h-8 px-2 text-muted-foreground", className)}
              aria-label={t("Sort objects")}
            >
              <ArrowDownWideNarrow className="size-4" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{t("Sort objects")}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-36 p-1">
        <ul>
          {options.map((option) => (
            <li key={option.key}>
              <button
                type="button"
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent",
                  value === option.key && "font-medium text-primary"
                )}
                onClick={() => {
                  onChange(option.key);
                  setOpen(false);
                }}
              >
                <span>{option.label}</span>
                {value === option.key ? <Check className="size-3.5 shrink-0" /> : null}
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
