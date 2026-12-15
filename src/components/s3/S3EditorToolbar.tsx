import { Info, Copy, Download, Lock, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n";
import { displayObjectName } from "@/services/s3PathUtils";
import type { S3ObjectEntry } from "@/types/domain";
import { S3ObjectActions, type ObjectActions } from "./S3ObjectActions";
import { formatObjectListMeta, formatBytes, formatS3Timestamp } from "./s3Format";

export function S3EditorToolbar({
  entry,
  prefix,
  actions,
  dirty,
  readOnly,
  saving,
  save
}: {
  entry?: S3ObjectEntry;
  prefix: string;
  actions: ObjectActions;
  dirty: boolean;
  readOnly: boolean;
  saving: boolean;
  save: () => void;
}) {
  const t = useT();
  const file = entry?.kind === "file";
  return (
    <div className="flex h-14 shrink-0 items-center gap-1 border-b px-3 [&_svg]:size-4">
      <div className="mr-1 min-w-0 flex-1">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <span className={cn("truncate", readOnly && "text-muted-foreground")} title={entry?.key}>
            {entry ? displayObjectName(entry.key, prefix, entry.kind) : t("Select an object")}
          </span>
          {dirty && (
            <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-job-running">
              <span className="size-1.5 rounded-full bg-primary" />
              {t("Unsaved")}
            </span>
          )}
          {readOnly && (
            <span
              className="flex shrink-0 items-center gap-1 text-xs font-normal text-muted-foreground"
              aria-label={t("Object is read-only")}
            >
              <Lock />
              {t("Read only")}
            </span>
          )}
        </div>
        {file && (
          <div className="truncate text-xs tabular-nums text-muted-foreground">{formatObjectListMeta(entry)}</div>
        )}
      </div>
      {entry && (
        <>
          <ObjectProperties object={entry} />
          <Button
            variant="ghost"
            size="icon"
            className="size-7 text-muted-foreground"
            title={t("Copy S3 path")}
            aria-label={t("Copy S3 path")}
            onClick={() => actions.copy(entry)}
          >
            <Copy />
          </Button>
          {file && (
            <Button
              variant="ghost"
              size="icon"
              className="size-7 text-muted-foreground"
              title={t("Download")}
              aria-label={t("Download")}
              disabled={actions.transferPending}
              onClick={() => actions.download(entry)}
            >
              <Download />
            </Button>
          )}
          <S3ObjectActions entry={entry} actions={actions} dirty={dirty} />
          {file && !readOnly && (
            <Button className="ml-1 h-8 text-[13px]" size="sm" disabled={!dirty || saving} onClick={save}>
              <Save />
              {saving ? t("Saving...") : t("Save")}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
function ObjectProperties({ object }: { object?: S3ObjectEntry }) {
  const t = useT();

  if (!object || object.kind !== "file") return null;

  // "ETag" is a protocol term and stays untranslated.
  const properties = [
    [t("Size"), formatBytes(object.size)],
    [t("Last modified"), formatS3Timestamp(object.lastModified)],
    ["ETag", trimEtag(object.etag)]
  ].filter(([, value]) => Boolean(value));

  if (properties.length === 0) return null;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="size-7 shrink-0 px-1.5 text-muted-foreground"
          aria-label={t("Object details")}
          title={t("Object details")}
        >
          <Info className="size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto max-w-xs p-3">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          {properties.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="truncate font-mono" title={value}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  );
}

function trimEtag(value?: string) {
  return value?.replace(/^"|"$/g, "");
}
