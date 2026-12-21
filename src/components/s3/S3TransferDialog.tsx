import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Copy, File, Folder, FolderInput, Info, Pencil, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isImeComposing } from "@/lib/keyboardShortcut";
import { cn } from "@/lib/utils";
import { S3DestinationPicker, nameAllowed, type Parent } from "./S3DestinationPicker";
import { useT } from "@/i18n";
import { formatAppError } from "@/services/appErrorMessage";
import { tauriClient } from "@/services/tauriClient";
import type { S3TransferLocation, S3TransferOperation, S3TransferRequest, S3TransferReview } from "@/types/s3Transfer";
import { formatUploadBytes as formatBytes } from "@/services/s3UploadProgress";

export interface S3TransferIntent {
  operation: S3TransferOperation;
  source: S3TransferLocation;
  sourceSize: number;
  returnFocus: () => void;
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
  const originalName = (source.key.endsWith("/") ? source.key.slice(0, -1) : source.key).split("/").at(-1) ?? "";
  const rename = operation === "rename";
  const [parent, setParent] = useState<Parent | null>(initial);
  const [draftFolder, setDraftFolder] = useState<string>();
  const [newFolder, setNewFolder] = useState(false);
  const [name, setName] = useState(originalName);
  const [checkedName, setCheckedName] = useState(originalName);
  useEffect(() => {
    const timer = window.setTimeout(() => setCheckedName(name), 250);
    return () => window.clearTimeout(timer);
  }, [name]);
  const [keepBoth, setKeepBoth] = useState(false);
  const [detailedVerification, setDetailedVerification] = useState(false);
  const [review, setReview] = useState<S3TransferReview>();
  const backRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const copy = operation === "copy";
  const Icon = copy ? Copy : rename ? Pencil : FolderInput;
  const title = t(copy ? "Copy S3 file" : rename ? "Rename S3 folder" : "Move S3 folder");
  const previewLabel = t(copy ? "Review copy" : rename ? "Review rename" : "Review move");
  const confirmLabel = t(copy ? "Confirm copy" : rename ? "Confirm rename" : "Confirm move");
  const targetKey = parent ? parent.prefix + name + (copy ? "" : "/") : "";
  const unchanged = parent?.bucket === source.bucket && targetKey === source.key;
  const blocked = Boolean(!copy && parent && overlaps(source, parent, targetKey));
  const tooLong = new TextEncoder().encode(targetKey).length > 1024;
  const request: S3TransferRequest | null = parent ? {
    accountId, operation, source, parentPrefix: parent.prefix, targetBucket: parent.bucket,
    name: copy ? undefined : name, keepBoth
  } : null;
  const waitingForName = name !== checkedName;
  const canProbe = Boolean(request && (copy || nameAllowed(name)) && !blocked && !tooLong && draftFolder === undefined);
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

  const navigate = (value: Parent | null, create = false) => {
    setParent(value);
    setKeepBoth(false);
    setDraftFolder(undefined);
    setNewFolder(create);
    prepare.reset();
  };

  const busy = prepare.isPending || start.isPending;
  const slot = canProbe && !waitingForName ? probe.data?.target : undefined;
  const canReview = canProbe && !waitingForName && !busy && probe.data && !probe.isFetching && !probe.error;
  const preview = () => {
    if (canReview && request) prepare.mutate({ ...request, detailedVerification });
  };
  const sourcePrefix = source.key.slice(0, source.key.length - originalName.length - (copy ? 0 : 1));
  const error = start.error ?? prepare.error ?? (canProbe && !waitingForName ? probe.error : null);
  let validation = "";
  if (!copy && name && !nameAllowed(name)) validation = t("Enter a folder name without slashes. '.' and '..' are reserved.");
  else if (tooLong) validation = t("S3 object keys are limited to 1,024 UTF-8 bytes.");
  else if (blocked && name && !unchanged) validation = t("Source and destination folders overlap.");
  const verificationHelp = t("Quick verification checks object counts and sizes. Detailed verification also checks metadata and content, and may download files.");
  return (
    <Dialog open onOpenChange={(open) => !open && !start.isPending && onClose()}>
      <DialogContent
        className={cn(
          "flex max-h-[calc(100dvh-2rem)] max-w-[600px] flex-col gap-0 overflow-hidden p-0 text-table",
          review || copy ? "h-[500px]" : rename ? "h-[264px] max-w-[520px]" : "h-[540px]"
        )}
        onEscapeKeyDown={(event) => {
          if (start.isPending) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          if (event.defaultPrevented) return;
          event.preventDefault();
          intent.returnFocus();
        }}
        showCloseButton={!start.isPending}
      >
        <DialogHeader className="shrink-0 px-5 pt-4 pb-3">
          <DialogTitle className="flex items-center gap-2 text-base font-semibold">
            <Icon className="size-[18px] text-muted-foreground" />{review ? previewLabel : title}
          </DialogTitle>
          <DialogDescription className={review ? "truncate text-xs" : "sr-only"}>
            {review ? accountName + " · " + review.owner : s3Path(source.bucket, source.key)}
          </DialogDescription>
        </DialogHeader>
        <div ref={bodyRef} className="workspace-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pb-3">
          {review ? <ReviewDetails review={review} /> : (
            <div className={cn("flex flex-1 flex-col", rename ? "gap-3" : "min-h-0 gap-2 [&>div]:shrink-0")}>
              {rename ? (
                <div className="flex items-center gap-3">
                  <span className="shrink-0 text-muted-foreground">{t("Location")}</span>
                  <S3Path bucket={source.bucket} path={sourcePrefix} />
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-3 rounded-md bg-muted/50 px-3 py-1.5">
                    {copy ? <File className="size-5 shrink-0 text-muted-foreground" /> :
                      <Folder className="size-5 shrink-0 fill-amber-100 text-amber-600" />}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium" title={originalName}>{originalName}</div>
                      <S3Path bucket={source.bucket} path={sourcePrefix} />
                    </div>
                    {copy && <span className="text-xs tabular-nums text-muted-foreground">{formatBytes(intent.sourceSize)}</span>}
                  </div>
                  <S3DestinationPicker parent={parent} sourceFolder={copy ? undefined : source} busy={busy}
                    draft={draftFolder} setDraft={setDraftFolder} newFolder={newFolder} navigate={navigate} />
                </>
              )}
              {!copy && (
                <div className={rename ? "space-y-1.5" : "flex items-center gap-3"}>
                  <Label className="shrink-0 text-table" htmlFor="s3-transfer-name">{t(rename ? "New folder name" : "Folder name")}</Label>
                  <Input id="s3-transfer-name" className="h-8 text-sm" autoFocus={rename} value={name} disabled={busy}
                    aria-invalid={Boolean(validation)} onFocus={(event) => { if (rename) event.target.select(); }}
                    onChange={(event) => { setName(event.target.value); prepare.reset(); }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !isImeComposing(event)) {
                        event.preventDefault();
                        preview();
                      }
                    }} />
                </div>
              )}
              <div className="space-y-1" aria-live="polite">
                <div className="flex h-5 items-center gap-3">
                  <span className="shrink-0 text-muted-foreground">{t("Final S3 path")}</span>
                  {parent && name ? <S3Path bucket={parent.bucket} path={slot?.key ?? targetKey} highlight /> : "—"}
                </div>
                <div className="flex min-h-5 items-center justify-between gap-2 text-xs text-muted-foreground">
                  {validation ? <span className="text-destructive">{validation}</span>
                    : canProbe && (waitingForName || probe.isFetching) ? t("Checking destination…")
                    : slot && probe.data?.occupied ? (
                      <>
                        <span>{t(copy ? "A file with this name already exists." : "Existing destination objects will be checked during the transfer.")}</span>
                        {copy && <Button variant="ghost" className="h-5 px-1 text-xs text-primary" disabled={busy}
                          onClick={() => { setKeepBoth(true); prepare.reset(); }}>{t("Keep both")}</Button>}
                      </>
                    ) : !rename && !copy && unchanged ? t("Choose another folder or change the name.") : null}
                </div>
              </div>
            </div>
          )}
          {error && (
            <div role="alert" className="mt-1 shrink-0 break-words text-xs text-destructive">
              {formatAppError(error, "S3 transfer failed.")}
              {!review && probe.error && <Button size="sm" variant="ghost" onClick={() => void probe.refetch()}>{t("Retry")}</Button>}
            </div>
          )}
        </div>
        <DialogFooter className="shrink-0 items-center border-t px-5 py-3 [&>button]:h-8 [&>button]:text-table">
          {!copy && !review && (
            <div className="mr-auto flex items-center gap-1">
              <Label className="flex items-center gap-2 text-table font-normal">
                <Checkbox checked={detailedVerification} disabled={busy}
                  onCheckedChange={(checked) => { setDetailedVerification(checked === true); prepare.reset(); }} />
                {t("Detailed verification")}
              </Label>
              <Tooltip>
                <TooltipTrigger aria-label={verificationHelp} className="rounded p-1 text-muted-foreground hover:text-foreground">
                  <Info className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent className="max-w-64">{verificationHelp}</TooltipContent>
              </Tooltip>
            </div>
          )}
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
            <Button disabled={!canReview} onClick={preview}>
              {prepare.isPending ? t("Inspecting S3 objects…") : previewLabel}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function S3Path({ bucket, path, highlight }: { bucket: string; path: string; highlight?: boolean }) {
  const full = s3Path(bucket, path);
  const last = path.replace(/\/$/, "").lastIndexOf("/") + 1;
  return (
    <span title={full} aria-label={full} className="flex min-w-0 font-mono text-xs text-muted-foreground">
      <span className="truncate">{s3Path(bucket, path.slice(0, last))}</span>
      <span className={cn("max-w-[65%] shrink-0 truncate", highlight && "text-foreground")}>{path.slice(last)}</span>
    </span>
  );
}

const settingLabels: Record<string, string> = {
  Disabled: "Disabled", Enabled: "Enabled", Suspended: "Suspended",
  "Default retention": "Default retention",
  "Conditional writes required": "Conditional writes required",
  Present: "Present", None: "None",
  "Public grants": "Public grants", "No public grants": "No public grants"
};

function ReviewDetails({ review }: { review: S3TransferReview }) {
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
  const stats = [
    [t("Objects"), review.total.toLocaleString()],
    [t("Total size"), formatBytes(review.bytes)],
    [t("Verification"), t(review.verification === "detailed" ? "Detailed verification" : "Quick verification")]
  ];
  return (
    <div className="space-y-3">
      <div className="divide-y rounded-md border bg-muted/30 px-3">
        {[review.source, review.target].map((location, index) => (
          <div key={index} className="flex items-center gap-3 py-2">
            <span className="w-28 shrink-0 font-medium">{t(index ? "Destination path" : "Source path")}</span>
            <div className="min-w-0">
              <S3Path bucket={location.bucket} path={location.key} highlight />
              <p className="text-xs text-muted-foreground">{index ? review.targetRegion : review.sourceRegion}</p>
            </div>
          </div>
        ))}
      </div>
      <dl className="grid grid-cols-[1fr_1fr_1.3fr] gap-2 px-3">
        {stats.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-base font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {warnings.length > 0 && (
        <ul className="space-y-1 rounded-md border border-amber-500/35 bg-amber-500/10 p-2 text-xs">
          {warnings.map((warning) => (
            <li key={String(warning)} className="flex gap-2">
              <TriangleAlert className="size-4 shrink-0 text-amber-600" />{warning}
            </li>
          ))}
        </ul>
      )}
      {!copy && (
        <div className="space-y-1 text-xs">
          <p className="font-medium">{t("Verified source objects will be deleted. Skipped objects will remain at the source. Pause writes to both prefixes during the transfer.")}</p>
          <p className="text-muted-foreground">{t("An empty source parent folder without a folder marker will disappear from the browser.")}</p>
        </div>
      )}
      <div className="divide-y border-y [&_summary]:flex [&_summary]:cursor-pointer [&_summary]:items-center [&_summary]:gap-1.5 [&_summary]:py-2 [&_summary]:font-medium">
        <details className="group open:pb-2">
          <summary><ChevronRight className="size-4 group-open:rotate-90" />{t("Destination Bucket settings")}</summary>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 pl-5 text-xs [&>dt]:text-muted-foreground">
            <dt>{t("Destination encryption")}</dt>
            <dd>{cross
              ? t("Bucket default ({algorithm})", { algorithm: settings.encryption?.algorithm ?? t("Unknown") })
              : t("Source encryption and same-region KMS key")}</dd>
            <dt>{t("Streaming downloads")}</dt>
            <dd>{review.streamBytes === null ? t("Estimated after object checks") : formatBytes(review.streamBytes)}</dd>
            <dt>{t("Versioning")}</dt><dd>{setting(settings.versioning)}</dd>
            <dt>Object Lock</dt><dd>{setting(settings.objectLock)}</dd>
            <dt>{t("Bucket policy")}</dt><dd>{setting(settings.policy)}</dd>
            <dt>ACL</dt><dd>{setting(settings.acl)}</dd>
            <dt>{t("Object ownership")}</dt><dd>{setting(settings.ownership)}</dd>
          </dl>
          <p className="mt-2 text-xs text-muted-foreground">{t("Object ACLs are not carried over. The destination Bucket controls lifecycle, replication and notifications.")}</p>
        </details>
        {!copy && (
          <details className="group open:pb-2">
            <summary><ChevronRight className="size-4 group-open:rotate-90" />{t("Example mapping")}</summary>
            <p className="break-all pl-5 font-mono text-xs">{review.exampleSource} → {review.exampleTarget}</p>
          </details>
        )}
      </div>
    </div>
  );
}
