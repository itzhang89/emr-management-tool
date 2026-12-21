import { ArrowUp, ChevronRight, Database, Folder, FolderPlus } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useS3Buckets, useS3Objects } from "@/hooks/useS3";
import { useT } from "@/i18n";
import { isImeComposing } from "@/lib/keyboardShortcut";
import { formatAppError } from "@/services/appErrorMessage";
import type { S3TransferLocation } from "@/types/s3Transfer";

export type Parent = { bucket: string; prefix: string };

export function nameAllowed(name: string) {
  return Boolean(name.trim()) && !name.includes("/") && name !== "." && name !== "..";
}

export function S3DestinationPicker({ parent, sourceFolder, busy, draft, setDraft, newFolder, navigate }: {
  parent: Parent | null;
  sourceFolder?: S3TransferLocation;
  busy: boolean;
  draft?: string;
  setDraft: (value?: string) => void;
  newFolder: boolean;
  navigate: (value: Parent | null, create?: boolean) => void;
}) {
  const t = useT();
  const buckets = useS3Buckets();
  const objects = useS3Objects(newFolder ? undefined : parent?.bucket, parent?.prefix);
  const listing = parent ? objects : buckets;
  const folders = (objects.data ?? []).filter((entry) => entry.kind === "folder");
  const allowedBuckets = (buckets.data ?? []).filter((entry) => !entry.name.endsWith("--x-s3"));
  const parts = parent?.prefix ? parent.prefix.slice(0, -1).split("/") : [];
  const crumbs = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (crumbs.current) crumbs.current.scrollLeft = crumbs.current.scrollWidth;
  }, [parent]);
  const unavailable = (key: string) => Boolean(sourceFolder && sourceFolder.bucket === parent?.bucket && key.startsWith(sourceFolder.key));
  const draftKey = parent && draft ? parent.prefix + draft + "/" : "";
  const valid = draft && nameAllowed(draft) && !unavailable(draftKey) && new TextEncoder().encode(draftKey).length <= 1024;
  const save = () => {
    if (!parent || !valid || busy) return;
    navigate({ bucket: parent.bucket, prefix: draftKey }, !folders.some((entry) => entry.key === draftKey));
  };
  const empty = parent ? !folders.length : !allowedBuckets.length;
  const up = parent && parts.length ? { bucket: parent.bucket, prefix: parts.slice(0, -1).map((part) => part + "/").join("") } : null;
  return (
    <section className="flex min-h-36 flex-1 flex-col gap-1">
      <div className="flex h-7 items-center justify-between">
        <span className="font-medium">{t("Destination folder")}</span>
        <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-table"
          disabled={busy || !parent || newFolder || listing.isLoading || Boolean(listing.error) || draft !== undefined}
          onClick={() => setDraft("")}>
          <FolderPlus className="size-4" />{t("Create folder")}
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border">
        <div className="flex h-9 shrink-0 items-center gap-1 border-b bg-muted/40 px-1.5">
          <Button variant="ghost" size="icon" className="size-7 shrink-0" disabled={!parent || busy}
            aria-label={t("Up one level")} title={t("Up one level")} onClick={() => navigate(up)}>
            <ArrowUp className="size-4" />
          </Button>
          <nav ref={crumbs} aria-label={t("Destination parent folder")}
            className="workspace-scroll flex min-w-0 items-center overflow-x-auto [&_button]:h-7 [&_button]:shrink-0 [&_button]:px-1.5 [&_button]:text-table">
            <Button variant="ghost" disabled={busy} onClick={() => navigate(null)}>{t("Buckets")}</Button>
            {parent && [parent.bucket, ...parts].map((part, index) => (
              <div key={index} className="flex shrink-0 items-center">
                <ChevronRight className="size-3 text-muted-foreground" />
                <Button variant="ghost" className="max-w-48" title={part || "/"} disabled={busy}
                  aria-current={index === parts.length ? "location" : undefined}
                  onClick={() => navigate({ bucket: parent.bucket, prefix: index ? parts.slice(0, index).join("/") + "/" : "" })}>
                  <span className="truncate">{part || "/"}</span>
                </Button>
              </div>
            ))}
          </nav>
        </div>
        {draft !== undefined && (
          <div className="flex items-center gap-1 border-b p-1">
            <Input autoFocus aria-label={t("New subfolder name")} className="h-8 min-w-0 flex-1" value={draft}
              aria-invalid={Boolean(draft && !valid)} disabled={busy} onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !isImeComposing(event)) {
                  event.preventDefault();
                  save();
                }
              }} />
            <Button variant="outline" className="h-8 text-table" disabled={busy || !valid} onClick={save}>{t("Select new folder")}</Button>
            <Button variant="ghost" className="h-8 text-table" disabled={busy} onClick={() => setDraft()}>{t("Cancel")}</Button>
          </div>
        )}
        <div key={parent ? parent.bucket + "/" + parent.prefix : "buckets"}
          className="workspace-scroll min-h-0 flex-1 overflow-auto p-1 [&>button]:flex [&>button]:h-8 [&>button]:w-full [&>button]:justify-start [&>button]:px-2 [&>button]:text-table [&>button]:font-normal [&>p]:p-2 [&>p]:text-xs">
          {newFolder ? (
            <p className="text-muted-foreground">{t("This folder will be created by the transfer.")}</p>
          ) : listing.isLoading ? (
            <p className="text-muted-foreground">{t("Loading...")}</p>
          ) : listing.error ? (
            <p role="alert" className="text-destructive">{formatAppError(listing.error, "Failed to load S3 objects.")}</p>
          ) : empty ? (
            <p className="text-muted-foreground">{t(parent ? "No matching folders under this prefix." : "No matching buckets.")}</p>
          ) : parent ? folders.map((entry) => (
            <Button key={entry.key} variant="ghost" disabled={busy || unavailable(entry.key)}
              onClick={() => navigate({ bucket: parent.bucket, prefix: entry.key })}>
              <Folder className="size-4 shrink-0 fill-amber-100 text-amber-600" />
              <span className="truncate" title={entry.key}>{entry.key.slice(parent.prefix.length)}</span>
              {unavailable(entry.key)
                ? <span aria-hidden className="ml-auto truncate text-xs text-muted-foreground">{t("Source folder")}</span>
                : <ChevronRight className="ml-auto size-3.5 shrink-0 text-muted-foreground" />}
            </Button>
          )) : allowedBuckets.map((entry) => (
            <Button key={entry.name} variant="ghost" disabled={busy} onClick={() => navigate({ bucket: entry.name, prefix: "" })}>
              <Database className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{entry.name}</span>
              {entry.region && <small className="ml-auto text-xs text-muted-foreground">{entry.region}</small>}
            </Button>
          ))}
        </div>
      </div>
    </section>
  );
}
