import { memo } from "react";
import { Database, File, FileArchive, FileCode2, FileJson, FileSliders, FileText, Folder } from "lucide-react";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { displayObjectName } from "@/services/s3PathUtils";
import type { S3ObjectEntry } from "@/types/domain";
import { S3ObjectActions, S3RowMenu, type ObjectActions } from "./S3ObjectActions";
import { formatObjectListMeta, formatS3Timestamp } from "./s3Format";

const fileIcons = new Map([
  ["py", FileCode2],
  ["sql", Database],
  ["json", FileJson],
  ["jar", FileArchive],
  ["zip", FileArchive],
  ["gz", FileArchive],
  ["tar", FileArchive],
  ["yaml", FileSliders],
  ["yml", FileSliders],
  ["conf", FileSliders],
  ["properties", FileSliders],
  ["log", FileText],
  ["txt", FileText],
  ["csv", FileText]
]);

export function ObjectIcon({ entry, className }: { entry: S3ObjectEntry; className?: string }) {
  const ext = entry.key.split(".").at(-1)?.toLowerCase();
  const Icon = entry.kind === "folder" ? Folder : (fileIcons.get(ext ?? "") ?? File);
  return (
    <Icon
      aria-hidden
      strokeWidth={1.75}
      className={cn(
        "size-4 shrink-0 text-muted-foreground",
        Icon === Folder && "fill-amber-100 text-amber-600",
        Icon === FileCode2 && "text-primary",
        Icon === Database && "text-violet-600",
        Icon === FileJson && "text-amber-700",
        className
      )}
    />
  );
}

export const S3ObjectRow = memo(function S3ObjectRow({
  entry,
  actions,
  prefix,
  active,
  dirty,
  select,
  enter
}: {
  entry: S3ObjectEntry;
  actions: ObjectActions;
  prefix: string;
  active: boolean;
  dirty: boolean;
  select: (entry: S3ObjectEntry) => void;
  enter: (entry: S3ObjectEntry) => void;
}) {
  const t = useT();
  const name = displayObjectName(entry.key, prefix, entry.kind);
  const file = entry.kind === "file";
  const tail = file && name.length > 22 ? name.slice(-12) : "";
  return (
    <S3RowMenu entry={entry} actions={actions} dirty={dirty}>
      <div
        data-selected={active}
        className={cn(
          "group mx-1 flex items-center rounded-sm px-1 transition-colors hover:bg-muted data-[state=open]:bg-primary/10 has-[button[data-state=open]]:bg-primary/10",
          active && "bg-primary/10 text-job-running hover:bg-primary/10",
          file ? "h-11" : "h-8"
        )}
      >
        <button
          type="button"
          data-active={active}
          aria-pressed={active}
          aria-label={name}
          title={name}
          className="flex h-full min-w-0 flex-1 items-center gap-2 pl-1 text-left text-table"
          onClick={() => select(entry)}
          onDoubleClick={() => enter(entry)}
        >
          <ObjectIcon entry={entry} />
          <span className="min-w-0 flex-1">
            <span className={cn("flex items-center", (!file || active) && "font-medium")}>
              <span className="truncate">{tail ? name.slice(0, -tail.length) : name}</span>
              {tail && <span className="max-w-[75%] shrink-0 truncate">{tail}</span>}
              {dirty && (
                <span
                  title={t("Unsaved")}
                  aria-label={t("Unsaved")}
                  className="ml-2 size-1.5 shrink-0 rounded-full bg-primary"
                />
              )}
            </span>
            {file && (
              <span
                title={formatS3Timestamp(entry.lastModified)}
                className="block truncate text-xs tabular-nums text-muted-foreground"
              >
                {formatObjectListMeta(entry, t("Today"), t("Yesterday"))}
              </span>
            )}
          </span>
        </button>
        <S3ObjectActions row entry={entry} actions={actions} dirty={dirty} />
      </div>
    </S3RowMenu>
  );
});
