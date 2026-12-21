import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Folder, FolderPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useS3Buckets, useS3Objects } from "@/hooks/useS3";
import { useT } from "@/i18n";
import { formatAppError } from "@/services/appErrorMessage";
import { tauriClient } from "@/services/tauriClient";
import type { S3TransferLocation, S3TransferOperation, S3TransferRequest, S3TransferReview } from "@/types/s3Transfer";
import { formatBytes } from "./s3Format";

export interface S3TransferIntent {
  operation: S3TransferOperation;
  source: S3TransferLocation;
  returnFocus: () => void;
}

type Parent = { bucket: string; prefix: string };

function nameAllowed(name: string) {
  return Boolean(name.trim()) && !name.includes("/") && name !== "." && name !== "..";
}

function s3Path(bucket: string, key = "") {
  return `s3://${bucket}/${key}`;
}

function overlaps(source: S3TransferLocation, parent: Parent, targetKey: string) {
  return source.bucket === parent.bucket && (
    targetKey.startsWith(source.key) || source.key.startsWith(targetKey)
  );
}

export function S3TransferDialog({ accountId, accountName, initial, intent, onClose, onStarted }: {
  accountId: string;
  accountName: string;
  initial: Parent;
  intent: S3TransferIntent;
  onClose: () => void;
  onStarted: () => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const { operation, source } = intent;
  const [parent, setParent] = useState<Parent | null>(initial);
  const [draftFolder, setDraftFolder] = useState<string>();
  const [newFolder, setNewFolder] = useState<Parent>();
  const [rename, setRename] = useState(operation === "rename");
  const [name, setName] = useState("");
  const [checkedName, setCheckedName] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setCheckedName(name), 250);
    return () => window.clearTimeout(timer);
  }, [name]);
  const [keepBoth, setKeepBoth] = useState(false);
  const [detailedVerification, setDetailedVerification] = useState(false);
  const [review, setReview] = useState<S3TransferReview>();
  const backRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const originalName = (source.key.endsWith("/") ? source.key.slice(0, -1) : source.key).split("/").at(-1) ?? "";
  const copy = operation === "copy";
  const move = operation === "move";
  const title = t(copy ? "Copy S3 file" : operation === "move" ? "Move S3 folder" : "Rename S3 folder");
  const confirmLabel = t(copy ? "Copy to this folder" : operation === "move" ? "Move into this folder" : "Rename folder");
  const selectedName = rename ? name : originalName;
  const targetKey = parent ? parent.prefix + selectedName + (copy ? "" : "/") : "";
  const sameName = operation === "rename" && selectedName === originalName;
  const blocked = Boolean(!copy && parent && targetKey && overlaps(source, parent, targetKey));
  const tooLong = new TextEncoder().encode(targetKey).length > 1024;
  const request: S3TransferRequest | null = parent ? {
    accountId, operation, source, parentPrefix: parent.prefix, targetBucket: parent.bucket,
    name: rename ? name : undefined, keepBoth
  } : null;

  const buckets = useS3Buckets();
  const browse = operation !== "rename" && !review && !newFolder;
  const objects = useS3Objects(browse ? parent?.bucket : undefined, parent?.prefix);
  const waitingForName = rename && name !== checkedName;
  const canProbe = Boolean(request && (copy || nameAllowed(selectedName)) && !sameName && !blocked && !tooLong);
  const probe = useQuery({
    queryKey: ["s3-transfer-destination", request],
    queryFn: () => tauriClient.probeS3Transfer(request!),
    enabled: canProbe && !waitingForName && !review,
    retry: false,
    staleTime: 0
  });
  const prepare = useMutation({
    mutationFn: (request: S3TransferRequest) => tauriClient.prepareS3Transfer(request),
    onSuccess: (result) => {
      if (bodyRef.current) bodyRef.current.scrollTop = 0;
      setReview(result);
      requestAnimationFrame(() => backRef.current?.focus());
    }
  });
  const start = useMutation({
    mutationFn: (id: string) => tauriClient.controlS3Transfer({ accountId, id, action: "start" }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["s3-transfers", accountId] });
      onStarted();
    }
  });

  const navigate = (value: Parent | null) => {
    setParent(value);
    setKeepBoth(false);
    setDraftFolder(undefined);
    setNewFolder(undefined);
    prepare.reset();
  };

  const busy = prepare.isPending || start.isPending;
  const slot = canProbe && !waitingForName ? probe.data?.target : undefined;
  const loadError = parent ? objects.error : buckets.error;
  const loading = parent ? objects.isLoading : buckets.isLoading;
  const allowedBuckets = (buckets.data ?? []).filter((item) => !item.name.endsWith("--x-s3"));
  const folders = (objects.data ?? []).filter((item) => item.kind === "folder");
  const pathParts = parent?.prefix ? parent.prefix.slice(0, -1).split("/") : [];
  const saveNewFolder = () => {
    if (!parent || draftFolder === undefined || !nameAllowed(draftFolder)) return;
    const folder = { bucket: parent.bucket, prefix: `${parent.prefix}${draftFolder}/` };
    if (!copy && folder.bucket === source.bucket && folder.prefix.startsWith(source.key)) return;
    navigate(folder);
    if (!folders.some((item) => item.key === folder.prefix)) setNewFolder(folder);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !start.isPending && onClose()}>
      <DialogContent
        className={cn("max-h-[calc(100dvh-2rem)] max-w-xl", move
          ? "flex h-[min(42rem,calc(100dvh-2rem))] flex-col overflow-hidden"
          : "overflow-y-auto"
        )}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          intent.returnFocus();
        }}
        showCloseButton={!start.isPending}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t(copy
            ? "The file will be copied to the selected folder. The original file will be kept."
            : "All files and subfolders will be transferred. The original files will be deleted after verification."
          )}</DialogDescription>
        </DialogHeader>
        <div ref={bodyRef} className={move
          ? "workspace-scroll min-h-0 flex-1 space-y-3 overflow-y-auto px-1"
          : "contents"}
        >
          {review ? <ReviewDetails accountName={accountName} review={review} /> : (
            <div className="min-w-0 space-y-3">
              <p className="break-all font-mono text-xs text-muted-foreground">{s3Path(source.bucket, source.key)}</p>
              {operation !== "rename" && (
                <div className="rounded-md border">
                  <nav aria-label={t("Destination parent folder")}
                    className={cn("flex items-center gap-0.5 border-b p-2 text-xs",
                      move ? "workspace-scroll h-12 overflow-x-auto overflow-y-hidden" : "flex-wrap"
                    )}
                  >
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => navigate(null)}>{t("Buckets")}</Button>
                    {parent && (
                      <>
                        <ChevronRight aria-hidden className="size-3 shrink-0" />
                        <Button variant="ghost" size="sm" title={parent.bucket}
                          className={move ? "shrink-0" : "h-auto max-w-full whitespace-normal break-all"}
                          disabled={busy} onClick={() => navigate({ bucket: parent.bucket, prefix: "" })}>{parent.bucket}</Button>
                        {pathParts.map((part, index) => (
                          <div key={index} className={cn("flex max-w-full items-center gap-0.5", move && "shrink-0")}>
                            <ChevronRight aria-hidden className="size-3 shrink-0" />
                            <Button variant="ghost" size="sm" title={part || "/"}
                              className={move ? "max-w-48" : "h-auto min-w-0 whitespace-normal break-all"}
                              disabled={busy} aria-current={index === pathParts.length - 1 ? "location" : undefined}
                              onClick={() => navigate({ bucket: parent.bucket, prefix: pathParts.slice(0, index + 1).join("/") + "/" })}
                            ><span className={move ? "truncate" : undefined}>{part || "/"}</span></Button>
                          </div>
                        ))}
                      </>
                    )}
                  </nav>
                  <div key={parent ? s3Path(parent.bucket, parent.prefix) : "buckets"}
                    className={cn("workspace-scroll overflow-auto p-2", move ? "h-36" : "max-h-40")}
                  >
                    {newFolder ? (
                      <p className="px-2 py-1 text-sm text-muted-foreground">{t("This folder will be created by the transfer.")}</p>
                    ) : loading ? (
                      <p className="px-2 py-1 text-sm text-muted-foreground">{t("Loading...")}</p>
                    ) : loadError ? (
                      <p role="alert" className="px-2 py-1 text-sm text-destructive">{formatAppError(loadError, "Failed to load S3 objects.")}</p>
                    ) : parent ? (
                      folders.length ? folders.map((entry) => {
                        const unavailable = !copy && parent.bucket === source.bucket && entry.key.startsWith(source.key);
                        return (
                          <div key={entry.key} className="flex flex-col">
                            <Button variant="ghost" size="sm" className="justify-start" disabled={busy || unavailable}
                              onClick={() => navigate({ bucket: parent.bucket, prefix: entry.key })}>
                              <Folder aria-hidden className="size-4 shrink-0" />
                              <span className="truncate font-mono" title={entry.key}>{entry.key.slice(parent.prefix.length)}</span>
                            </Button>
                            {unavailable && <p className="px-3 pb-1 text-xs text-muted-foreground">{t("The source folder and its subfolders are unavailable.")}</p>}
                          </div>
                        );
                      }) : <p className="px-2 py-1 text-sm text-muted-foreground">{t("No matching folders under this prefix.")}</p>
                    ) : allowedBuckets.length ? allowedBuckets.map((entry) => (
                      <Button key={entry.name} variant="ghost" size="sm" className="flex w-full justify-start" disabled={busy}
                        onClick={() => navigate({ bucket: entry.name, prefix: "" })}>
                        <Folder aria-hidden className="size-4 shrink-0" /><span className="truncate font-mono">{entry.name}</span>
                        {entry.region && <small className="ml-auto shrink-0 text-muted-foreground">{entry.region}</small>}
                      </Button>
                    )) : <p className="px-2 py-1 text-sm text-muted-foreground">{t("No matching buckets.")}</p>}
                  </div>
                  {(move || (parent && !newFolder)) && (
                    <div className={cn("border-t p-2", move && "min-h-14")}>
                      {draftFolder === undefined ? (
                        <Button variant="ghost" size="sm" disabled={busy || !parent || Boolean(newFolder || loadError) || loading} onClick={() => setDraftFolder("")}>
                          <FolderPlus aria-hidden />{t("Create folder")}
                        </Button>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          <Input autoFocus aria-label={t("Folder name")} className="min-w-40 flex-1" value={draftFolder}
                            disabled={busy} onChange={(event) => setDraftFolder(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                                event.preventDefault();
                                saveNewFolder();
                              }
                            }} />
                          <Button variant="outline" size="sm" disabled={busy || !nameAllowed(draftFolder)}
                            onClick={saveNewFolder}>{t("Select new folder")}</Button>
                          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setDraftFolder(undefined)}>{t("Cancel")}</Button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
              {operation === "move" && (
                <Label className="flex items-center gap-2">
                  <Checkbox checked={rename} disabled={busy} onCheckedChange={(checked) => {
                    setRename(checked === true);
                    setName(checked === true ? originalName : "");
                    prepare.reset();
                  }} />
                  {t("Use a new name after moving")}
                </Label>
              )}
              {rename && (
                <div className="space-y-1.5">
                  <Label htmlFor="s3-transfer-name">{t("New folder name")}</Label>
                  <Input id="s3-transfer-name" autoFocus value={name} disabled={busy}
                    aria-invalid={Boolean(name && (!nameAllowed(name) || sameName || tooLong))}
                    onChange={(event) => { setName(event.target.value); prepare.reset(); }} />
                </div>
              )}
              {!copy && (
                <Label className="flex items-center gap-2">
                  <Checkbox checked={detailedVerification} disabled={busy}
                    onCheckedChange={(checked) => {
                      setDetailedVerification(checked === true);
                      prepare.reset();
                    }} />
                  {t("Detailed verification")}
                </Label>
              )}
              {parent && (
                <div className="space-y-1.5 text-sm" aria-live="polite">
                  <p className="font-medium">{t("Final S3 path")}</p>
                  <p className="break-all font-mono text-xs">{s3Path(parent.bucket, slot?.key ?? targetKey)}</p>
                  {sameName && <p className="text-destructive">{t("Enter a different folder name.")}</p>}
                  {blocked && !sameName && <p className="text-destructive">{t("Source and destination folders overlap.")}</p>}
                  {tooLong && <p className="text-destructive">{t("S3 object keys are limited to 1,024 UTF-8 bytes.")}</p>}
                  {name && !nameAllowed(name) && <p className="text-destructive">{t("Enter a folder name without slashes. '.' and '..' are reserved.")}</p>}
                  {canProbe && (waitingForName || probe.isFetching) && <p className="text-muted-foreground">{t("Checking destination…")}</p>}
                  {canProbe && !waitingForName && probe.data?.occupied && (
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-muted-foreground">{t(copy
                        ? "A file with this name already exists."
                        : "Existing destination objects will be checked during the transfer."
                      )}</p>
                      {copy && <Button size="sm" variant="outline" disabled={busy} onClick={() => { setKeepBoth(true); prepare.reset(); }}>
                        {t("Keep both")}
                      </Button>}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          {(probe.error || prepare.error || start.error) && (
            <div role="alert" className="space-y-2 break-words text-sm text-destructive">
              <p>{formatAppError(start.error ?? prepare.error ?? probe.error, "S3 transfer failed.")}</p>
              {!review && probe.error && <Button size="sm" variant="outline" onClick={() => void probe.refetch()}>{t("Retry")}</Button>}
            </div>
          )}
        </div>
        <DialogFooter className="shrink-0 flex-wrap">
          <Button variant="outline" disabled={start.isPending} onClick={onClose}>{t("Cancel")}</Button>
          {review ? (
            <>
              <Button ref={backRef} variant="outline" disabled={busy} onClick={() => { setReview(undefined); start.reset(); prepare.reset(); }}>
                {t("Back")}
              </Button>
              <Button onClick={() => start.mutate(review.id)} disabled={busy}>
                {start.isPending ? t("Starting transfer…") : confirmLabel}
              </Button>
            </>
          ) : (
            <Button disabled={!canProbe || waitingForName || busy || !probe.data || probe.isFetching || Boolean(probe.error)}
              onClick={() => request && prepare.mutate({ ...request, detailedVerification })}>
              {prepare.isPending ? t("Inspecting S3 objects…") : t("Review transfer")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const settingLabels: Record<string, string> = {
  Disabled: "Disabled", Enabled: "Enabled", Suspended: "Suspended",
  "Default retention": "Default retention",
  "Conditional writes required": "Conditional writes required",
  Present: "Present", None: "None",
  "Public grants": "Public grants", "No public grants": "No public grants"
};

function ReviewDetails({ review, accountName }: { review: S3TransferReview; accountName: string }) {
  const t = useT();
  const copy = review.operation === "copy";
  const cross = review.sourceRegion !== review.targetRegion;
  const settings = review.settings;
  const setting = (value: string | null) => value ? t(settingLabels[value] ?? value) : t("Unknown");
  const warnings = [
    cross && t("Cross-region transfers can incur data transfer charges."),
    cross && review.verification === "detailed" && (review.streamBytes === null || review.streamBytes > 0) && t("Streaming verification downloads both copies to this desktop and can add transfer charges and time."),
    settings.publicAccess === true && t("The destination Bucket has a public policy or public ACL grants."),
    settings.publicAccess === null && t("Public access for the destination Bucket could not be verified."),
    review.archiveRestore && t("Streaming verification of an archived copy may require an S3 restore and incur retrieval charges."),
    review.weakerEncryption && t("The destination default encryption is weaker than the source encryption."),
    review.kms && t("KMS permissions are required. S3 validates destination key access when it writes."),
    settings.policy === "Conditional writes required" && t("The Bucket policy uses conditional writes and may reject CopyObject."),
    settings.objectLock === "Default retention" && t("Default retention may prevent cleanup of new destination copies."),
    !copy && review.sourceVersioning !== "Disabled" && t("Versioned source objects receive delete markers. Previous versions and storage charges may remain.")
  ].filter(Boolean);
  return (
    <div className="min-w-0 space-y-3 text-sm">
      <p className="font-medium">{accountName} · {review.owner}</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2">
        <dt>{t("Source path")}</dt><dd className="break-all font-mono text-xs">{s3Path(review.source.bucket, review.source.key)} · {review.sourceRegion}</dd>
        <dt>{t("Destination path")}</dt><dd className="break-all font-mono text-xs">{s3Path(review.target.bucket, review.target.key)} · {review.targetRegion}</dd>
        {!copy && <><dt>{t("Example mapping")}</dt><dd className="break-all font-mono text-xs">{review.exampleSource} → {review.exampleTarget}</dd></>}
        <dt>{t("Objects and size")}</dt><dd>{t("{count} objects · {size}", { count: review.total, size: formatBytes(review.bytes) })}</dd>
        <dt>{t("Verification")}</dt>
        <dd>{t(review.verification === "detailed" ? "Detailed verification" : "Quick verification")}</dd>
        <dt>{t("Streaming downloads")}</dt>
        <dd>{review.streamBytes === null ? t("Estimated after object checks") : formatBytes(review.streamBytes)}</dd>
        <dt>{t("Destination encryption")}</dt>
        <dd>{cross
          ? t("Bucket default ({algorithm})", { algorithm: settings.encryption?.algorithm ?? t("Unknown") })
          : t("Source encryption and same-region KMS key")}</dd>
      </dl>
      <div className="rounded-md border bg-muted/30 p-3">
        <p className="mb-1 font-medium">{t("Destination Bucket settings")}</p>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
          <dt>{t("Versioning")}</dt><dd>{setting(settings.versioning)}</dd>
          <dt>Object Lock</dt><dd>{setting(settings.objectLock)}</dd>
          <dt>{t("Bucket policy")}</dt><dd>{setting(settings.policy)}</dd>
          <dt>ACL</dt><dd>{setting(settings.acl)}</dd>
          <dt>{t("Object ownership")}</dt><dd>{setting(settings.ownership)}</dd>
        </dl>
        <p className="mt-2 text-xs text-muted-foreground">{t("Object ACLs are not carried over. The destination Bucket controls lifecycle, replication and notifications.")}</p>
      </div>
      {warnings.length > 0 && (
        <ul className="list-disc space-y-1 rounded-md border border-amber-500/35 bg-amber-500/10 py-2 pr-2 pl-7 text-foreground">
          {warnings.map((warning) => <li key={String(warning)}>{warning}</li>)}
        </ul>
      )}
      {!copy && (
        <div className="space-y-1 text-muted-foreground">
          <p>{t("Source objects are deleted automatically after every object passes verification. Pause writes to both prefixes during the transfer.")}</p>
          <p>{t("An empty source parent folder without a folder marker will disappear from the browser.")}</p>
        </div>
      )}
    </div>
  );
}
