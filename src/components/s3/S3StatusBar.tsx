import { useT } from "@/i18n";
import { formatModShortcut } from "@/lib/keyboardShortcut";
import type { S3ObjectEntry } from "@/types/domain";
export function S3StatusBar({
  entries,
  editing,
  position,
  filtered
}: {
  entries: S3ObjectEntry[];
  editing: boolean;
  position: string;
  filtered: boolean;
}) {
  const t = useT();
  const folders = entries.filter((entry) => entry.kind === "folder").length;
  const hints = editing
    ? [
        [formatModShortcut("S"), t("Save")],
        [formatModShortcut("F"), t("Find")]
      ]
    : [
        ["↑↓", t("Select")],
        ["Enter", t("Open")],
        ["Esc", t("Up")],
        ["→", t("Edit")],
        ["F2", t("Rename")]
      ];
  return (
    <footer className="flex h-8 shrink-0 items-center gap-4 border-t bg-background px-3 text-xs text-muted-foreground">
      <span className="mr-auto truncate tabular-nums">
        {filtered ? t("Filtered") : t("Loaded")} ·{" "}
        {t("{folders} folders · {files} files", { folders, files: entries.length - folders })}
      </span>
      {hints.map(([key, label]) => (
        <span key={key} className="flex shrink-0 items-center gap-1">
          <kbd className="rounded border bg-card px-1 text-[11px] text-foreground">{key}</kbd>
          {label}
        </span>
      ))}
      {editing && <span className="font-mono tabular-nums">{position}</span>}
    </footer>
  );
}
