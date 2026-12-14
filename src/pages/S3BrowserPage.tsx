import { ArrowDownWideNarrow, ArrowUp, Check, CircleAlert, Copy, Download, FileText, Folder, FolderOpen, FolderPlus, Lock, Save, Trash2, Upload } from "lucide-react";
import { type FormEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Progress } from "@/components/ui/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { S3PathPickerDialog } from "@/components/s3/S3PathPicker";
import { S3ObjectEditor, type S3ObjectEditorHandle } from "@/components/s3/S3ObjectEditor";
import { cn } from "@/lib/utils";
import { isImeComposing } from "@/lib/keyboardShortcut";
import { useActiveAwsAccount } from "@/hooks/useAwsSettings";
import {
  useCreateS3Folder,
  useDeleteS3Object,
  useDeleteS3Prefix,
  useRenameS3Object,
  useS3Buckets,
  useS3IamUsername,
  useS3Objects,
  useS3TextObject,
  useSaveS3TextObject
} from "@/hooks/useS3";
import { useT } from "@/i18n";
import { downloadS3ObjectToDisk, prepareS3UploadFromDisk, s3ObjectExists, uploadS3ObjectFromPath } from "@/services/fileDownload";
import { formatAppError, formatS3BrowserError } from "@/services/appErrorMessage";
import { s3Service } from "@/services/s3Service";
import { readLastS3Path, writeLastS3Path } from "@/services/s3PathStorage";
import {
  buildFolderKey,
  displayObjectName,
  formatCompactS3Path,
  formatS3Path,
  parentPrefix,
  parseS3PathInput,
  validateS3FolderPath
} from "@/services/s3PathUtils";
import { getS3ObjectEditability } from "@/services/s3Rules";
import {
  bindS3UploadProgress,
  formatUploadBytes,
  formatUploadPhase,
  type S3UploadProgress
} from "@/services/s3UploadProgress";
import { isValidUploadFileName, nextConflictFileName } from "@/services/s3UploadConflict";
import { useSessionStore } from "@/stores/sessionStore";
import type { S3ObjectEntry, S3PrefixDeletionSummary, S3UploadPrepareResult } from "@/types/domain";

type DeleteTarget = {
  bucket: string;
  key: string;
  kind: S3ObjectEntry["kind"];
};

const BROWSER_PANE_MIN_WIDTH = 220;
const BROWSER_PANE_MAX_WIDTH = 720;
const BROWSER_PANE_DEFAULT_WIDTH = 280;

type S3SortKey = "modified" | "name" | "size";

export interface S3ObjectIntent {
  accountId: string;
  bucket: string;
  prefix: string;
  key: string;
}

export function S3BrowserPage({ objectIntent, onConsumeObjectIntent }: {
  objectIntent?: S3ObjectIntent;
  onConsumeObjectIntent?: (intent: S3ObjectIntent) => void;
}) {
  const t = useT();
  const activeAccount = useActiveAwsAccount();
  const accountId = activeAccount.data?.id;
  const selectedS3Bucket = useSessionStore((state) => state.selectedS3Bucket);
  const selectedS3Prefix = useSessionStore((state) => state.selectedS3Prefix);
  const buckets = useS3Buckets();
  const [bucket, setBucket] = useState<string | undefined>();
  const [prefix, setPrefix] = useState("");
  const skipPathPersistRef = useRef(false);
  const objectListRef = useRef<HTMLElement>(null);
  const editorRef = useRef<S3ObjectEditorHandle>(null);
  const selectedBucket = bucket ?? selectedS3Bucket ?? (buckets.isSuccess ? buckets.data?.[0]?.name : undefined);
  const currentS3Path = formatS3Path(selectedBucket, prefix) || "s3://";
  const displayedS3Path = formatCompactS3Path(selectedBucket, prefix);
  const [pathPickerOpen, setPathPickerOpen] = useState(false);
  const [browserPaneWidth, setBrowserPaneWidth] = useState(BROWSER_PANE_DEFAULT_WIDTH);
  const objects = useS3Objects(selectedBucket, prefix);
  const [selectedKey, setSelectedKey] = useState<string>();
  const [openedObject, setOpenedObject] = useState<S3ObjectIntent>();
  const isOpenedObject = openedObject && openedObject.accountId === accountId && openedObject.bucket === selectedBucket &&
    openedObject.prefix === prefix && openedObject.key === selectedKey;
  // A large folder's first page may not include the linked entry file.
  const lookupExactObject = isOpenedObject && objects.data && !objects.data.some((object) => object.key === selectedKey);
  const exactObjects = useS3Objects(lookupExactObject ? selectedBucket : undefined, lookupExactObject ? selectedKey : undefined);
  const exactObject = lookupExactObject
    ? exactObjects.data?.find((object) => object.kind === "file" && object.key === selectedKey)
    : undefined;
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget>();
  const [deleteSummary, setDeleteSummary] = useState<S3PrefixDeletionSummary>();
  const [deleteSummaryLoading, setDeleteSummaryLoading] = useState(false);
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [appendAwsUsername, setAppendAwsUsername] = useState(false);
  const iamUsername = useS3IamUsername(createFolderOpen && appendAwsUsername);
  const awsUsername = appendAwsUsername && !iamUsername.isFetching && !iamUsername.error
    ? iamUsername.data
    : undefined;
  const folderKey = buildFolderKey(prefix, newFolderName, awsUsername);
  const folderPreviewReady = !appendAwsUsername || Boolean(awsUsername);
  const [renamingKey, setRenamingKey] = useState<string>();
  const [renameValue, setRenameValue] = useState("");
  const [sortKey, setSortKey] = useState<S3SortKey>("modified");
  const selectedObject = useMemo(
    () => objects.data?.find((object) => object.key === selectedKey) ?? exactObject,
    [exactObject, objects.data, selectedKey]
  );
  const textObject = useS3TextObject(selectedBucket, selectedObject?.kind === "file" ? selectedKey : undefined);
  const saveObject = useSaveS3TextObject();
  const deleteObject = useDeleteS3Object();
  const deletePrefix = useDeleteS3Prefix();
  const createFolder = useCreateS3Folder();
  const renameObject = useRenameS3Object();
  const [content, setContent] = useState("");
  const [baselineContent, setBaselineContent] = useState("");
  const [transferPending, setTransferPending] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<S3UploadProgress | null>(null);
  const [uploadConflict, setUploadConflict] = useState<S3UploadPrepareResult | null>(null);
  const [conflictRenameValue, setConflictRenameValue] = useState("");
  const [conflictBusy, setConflictBusy] = useState(false);
  const resolvingUploadConflictRef = useRef(false);
  const editability = selectedObject
    ? getS3ObjectEditability({ key: selectedObject.key, size: selectedObject.size })
    : undefined;

  // Folders always lead the list — they are the way down the tree, not data — so
  // the sort only orders within each of the two groups. "modified" newest-first
  // is the default because the reason to open a prefix is usually the run that
  // just landed in it; name and size are the alternatives.
  const sortedObjects = useMemo(() => {
    const rows = exactObject ? [...(objects.data ?? []), exactObject] : objects.data ?? [];
    const byName = (a: S3ObjectEntry, b: S3ObjectEntry) =>
      a.key.localeCompare(b.key, undefined, { numeric: true, sensitivity: "base" });
    const byModified = (a: S3ObjectEntry, b: S3ObjectEntry) => {
      const at = a.lastModified ? Date.parse(a.lastModified) : 0;
      const bt = b.lastModified ? Date.parse(b.lastModified) : 0;
      if (at === bt) return byName(a, b);
      return bt - at;
    };
    const bySize = (a: S3ObjectEntry, b: S3ObjectEntry) => {
      if (a.size === b.size) return byName(a, b);
      return b.size - a.size;
    };
    const compare = sortKey === "name" ? byName : sortKey === "size" ? bySize : byModified;
    return [...rows].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
      return compare(a, b);
    });
  }, [exactObject, objects.data, sortKey]);

  useEffect(() => {
    let disposed = false;
    let unbind: (() => void) | undefined;
    void bindS3UploadProgress((progress) => {
      if (!disposed) {
        setUploadProgress(progress);
      }
    }).then((unsubscribe) => {
      if (disposed) {
        unsubscribe();
        return;
      }
      unbind = unsubscribe;
    });
    return () => {
      disposed = true;
      unbind?.();
    };
  }, []);

  useEffect(() => {
    if (!accountId) return;
    skipPathPersistRef.current = true;
    const lastPath = readLastS3Path(accountId);
    setBucket(lastPath?.bucket);
    setPrefix(lastPath?.prefix ?? "");
    setSelectedKey(undefined);
  }, [accountId]);

  useEffect(() => {
    objectListRef.current?.focus();
  }, []);

  useEffect(() => {
    if (selectedS3Bucket) {
      setBucket(selectedS3Bucket);
    }
  }, [selectedS3Bucket]);

  useEffect(() => {
    if (selectedS3Bucket !== undefined || selectedS3Prefix !== undefined) {
      setPrefix(selectedS3Prefix ?? "");
      setSelectedKey(undefined);
    }
  }, [selectedS3Bucket, selectedS3Prefix]);

  useEffect(() => {
    if (!accountId || !selectedBucket) return;
    if (skipPathPersistRef.current) {
      skipPathPersistRef.current = false;
      return;
    }
    writeLastS3Path(accountId, selectedBucket, prefix);
  }, [accountId, prefix, selectedBucket]);

  useEffect(() => {
    if (!selectedKey && sortedObjects[0]) {
      setSelectedKey(sortedObjects[0].key);
    }
  }, [sortedObjects, selectedKey]);

  useEffect(() => {
    if (!objectIntent || !accountId) return;
    if (objectIntent.accountId === accountId) {
      setOpenedObject(objectIntent);
      setBucket(objectIntent.bucket);
      setPrefix(objectIntent.prefix);
      setSelectedKey(objectIntent.key);
      setContent("");
      setBaselineContent("");
    }
    onConsumeObjectIntent?.(objectIntent);
  }, [accountId, objectIntent, onConsumeObjectIntent]);

  useEffect(() => {
    if (textObject.data?.content !== undefined) {
      setContent(textObject.data.content);
      setBaselineContent(textObject.data.content);
      return;
    }
    if (selectedKey && selectedObject?.kind === "file" && !textObject.isLoading) {
      setContent("");
      setBaselineContent("");
    }
  }, [textObject.data?.content, textObject.isLoading, selectedKey, selectedObject?.kind]);

  const isContentDirty = editability?.editable === true && content !== baselineContent;

  const save = async () => {
    if (!textObject.data || !editability?.editable || !isContentDirty) return;
    try {
      const saved = await saveObject.mutateAsync({ ...textObject.data, content });
      setBaselineContent(content);
      toast.success(t("Saved {key}", { key: saved.key }));
    } catch (error) {
      toast.error(formatAppError(error, "Failed to save object."));
    }
  };

  const notifyReadOnlyEditAttempt = () => {
    if (!selectedObject || selectedObject.kind !== "file" || editability?.editable) return;
    toast.error(editability?.reason ?? "Object is read-only.");
  };

  const copyS3Path = async (path: string) => {
    try {
      await navigator.clipboard?.writeText(path);
      toast.success(t("S3 path copied."));
    } catch (error) {
      toast.error(formatAppError(error, "Failed to copy S3 path."));
    }
  };

  const executeUpload = async (prepared: S3UploadPrepareResult, key: string) => {
    resolvingUploadConflictRef.current = true;
    setUploadConflict(null);
    setConflictRenameValue("");
    setConflictBusy(false);
    setTransferPending(true);
    setUploadProgress({
      fileName: key.split("/").at(-1) || prepared.fileName,
      key,
      phase: "preparing",
      bytesUploaded: 0,
      totalBytes: prepared.totalBytes,
      percent: 0
    });
    try {
      const uploaded = await uploadS3ObjectFromPath({
        bucket: prepared.bucket,
        key,
        localPath: prepared.localPath
      });
      await objects.refetch();
      setSelectedKey(uploaded.key);
      toast.success(t("Uploaded {key}", { key: uploaded.key }));
    } catch (error) {
      toast.error(formatAppError(error, "Failed to upload object."));
    } finally {
      resolvingUploadConflictRef.current = false;
      setTransferPending(false);
      setUploadProgress(null);
    }
  };

  const closeUploadConflict = (options?: { canceled?: boolean }) => {
    setUploadConflict(null);
    setConflictRenameValue("");
    setConflictBusy(false);
    setTransferPending(false);
    setUploadProgress(null);
    if (options?.canceled) {
      toast.info(t("Upload canceled."));
    }
  };

  const upload = async () => {
    if (!selectedBucket) return;
    setTransferPending(true);
    setUploadProgress({
      fileName: "…",
      key: "",
      phase: "preparing",
      bytesUploaded: 0,
      totalBytes: 0,
      percent: 0
    });
    try {
      const prepared = await prepareS3UploadFromDisk(selectedBucket, prefix);
      if (!prepared) {
        toast.info(t("Upload canceled."));
        setTransferPending(false);
        setUploadProgress(null);
        return;
      }
      if (prepared.exists) {
        setUploadConflict(prepared);
        setConflictRenameValue(prepared.suggestedFileName ?? nextConflictFileName(prepared.fileName));
        setTransferPending(false);
        setUploadProgress(null);
        return;
      }
      await executeUpload(prepared, prepared.key);
    } catch (error) {
      toast.error(formatAppError(error, "Failed to upload object."));
      setTransferPending(false);
      setUploadProgress(null);
    }
  };

  const overwriteConflictUpload = () => {
    if (!uploadConflict) return;
    void executeUpload(uploadConflict, uploadConflict.key);
  };

  const renameConflictUpload = async () => {
    if (!uploadConflict) return;
    const renamed = conflictRenameValue.trim();
    if (!isValidUploadFileName(renamed)) {
      toast.error("Enter a valid file name without path separators.");
      return;
    }
    const key = `${prefix}${renamed}`;
    setConflictBusy(true);
    try {
      const exists = await s3ObjectExists(uploadConflict.bucket, key);
      if (exists) {
        const suggestion = nextConflictFileName(renamed);
        setConflictRenameValue(suggestion);
        toast.error(`s3://${uploadConflict.bucket}/${key} already exists. Try ${suggestion}.`);
        return;
      }
      await executeUpload(uploadConflict, key);
    } catch (error) {
      toast.error(formatAppError(error, "Failed to check existing object."));
    } finally {
      setConflictBusy(false);
    }
  };

  const download = async () => {
    if (!selectedBucket || !selectedKey) return;
    setTransferPending(true);
    try {
      const savedPath = await downloadS3ObjectToDisk(selectedBucket, selectedKey);
      if (!savedPath) return;
      toast.success(t("Saved to {path}", { path: savedPath }));
    } catch (error) {
      toast.error(formatAppError(error, "Failed to download object."));
    } finally {
      setTransferPending(false);
    }
  };

  const applySelectedPath = (path: string) => {
    const parsed = parseS3PathInput(path);
    if (!parsed) return;
    setBucket(parsed.bucket);
    setPrefix(parsed.prefix);
    setSelectedKey(undefined);
    setContent("");
    setBaselineContent("");
    setPathPickerOpen(false);
  };

  const goUp = () => {
    const parent = parentPrefix(prefix);
    setPrefix(parent);
    setSelectedKey(undefined);
    setContent("");
    setBaselineContent("");
  };

  const closeDeleteDialog = () => {
    setDeleteTarget(undefined);
    setDeleteSummary(undefined);
    setDeleteSummaryLoading(false);
  };

  const openDeleteDialog = async (target: DeleteTarget) => {
    setDeleteTarget(target);
    setDeleteSummary(undefined);
    if (target.kind !== "folder") return;

    if (!accountId) {
      toast.error("Select an AWS account first.");
      closeDeleteDialog();
      return;
    }

    setDeleteSummaryLoading(true);
    try {
      const summary = await s3Service.describePrefixDeletion(accountId, target.bucket, target.key);
      setDeleteSummary(summary);
    } catch (error) {
      toast.error(formatAppError(error, "Failed to inspect folder contents."));
      closeDeleteDialog();
    } finally {
      setDeleteSummaryLoading(false);
    }
  };

  const requestDeleteSelected = () => {
    if (!selectedBucket || !selectedKey) return;
    const object = objects.data?.find((entry) => entry.key === selectedKey);
    if (!object) return;
    void openDeleteDialog({ bucket: selectedBucket, key: object.key, kind: object.kind });
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    closeDeleteDialog();

    void (async () => {
      try {
        if (target.kind === "folder") {
          await deletePrefix.mutateAsync({ bucket: target.bucket, key: target.key });
        } else {
          await deleteObject.mutateAsync({ bucket: target.bucket, key: target.key });
        }

        if (selectedKey === target.key || selectedKey?.startsWith(target.key)) {
          setSelectedKey(undefined);
          setContent("");
          setBaselineContent("");
        }
        if (target.kind === "folder" && prefix.startsWith(target.key)) {
          setPrefix(parentPrefix(target.key));
        }

        await objects.refetch();
        toast.success(
          target.kind === "folder"
            ? t("Deleted folder {key}", { key: target.key })
            : t("Deleted {key}", { key: target.key })
        );
      } catch (error) {
        toast.error(formatAppError(error, "Failed to delete object."));
      }
    })();
  };

  const submitCreateFolder = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedBucket || !folderPreviewReady) return;

    const validationError = validateS3FolderPath(newFolderName, appendAwsUsername);
    if (validationError) {
      toast.error(validationError);
      return;
    }

    if (objects.data?.some((object) => object.key === folderKey)) {
      toast.error(`Folder "${folderKey.slice(prefix.length)}" already exists.`);
      return;
    }

    try {
      const folder = await createFolder.mutateAsync({
        bucket: selectedBucket,
        parentPrefix: prefix,
        folderName: newFolderName.trim(),
        appendAwsUsername
      });
      toast.success(t("Created {name}/", { name: folder.key.slice(prefix.length, -1) }));
      setCreateFolderOpen(false);
      setNewFolderName("");
    } catch (error) {
      toast.error(formatAppError(error, "Failed to create folder."));
    }
  };

  const startRename = (object: S3ObjectEntry) => {
    if (object.kind !== "file") return;
    setRenamingKey(object.key);
    setRenameValue(displayObjectName(object.key, prefix, object.kind));
  };

  const cancelRename = () => {
    setRenamingKey(undefined);
    setRenameValue("");
  };

  const submitRename = async (sourceKey: string) => {
    if (!selectedBucket) return;
    const trimmed = renameValue.trim();
    if (!trimmed) {
      cancelRename();
      return;
    }
    if (trimmed.includes("/")) {
      toast.error("File name cannot contain '/'.");
      return;
    }

    const parent = sourceKey.includes("/") ? sourceKey.slice(0, sourceKey.lastIndexOf("/") + 1) : "";
    const destinationKey = `${parent}${trimmed}`;
    if (destinationKey === sourceKey) {
      cancelRename();
      return;
    }

    try {
      const renamed = await renameObject.mutateAsync({
        bucket: selectedBucket,
        sourceKey,
        destinationKey
      });
      await objects.refetch();
      if (selectedKey === sourceKey) {
        setSelectedKey(renamed.key);
      }
      toast.success(t("Renamed to {name}", { name: trimmed }));
    } catch (error) {
      toast.error(formatAppError(error, "Failed to rename object."));
    } finally {
      cancelRename();
    }
  };

  const handleRenameKeyDown = (event: KeyboardEvent<HTMLInputElement>, sourceKey: string) => {
    if (event.key === "Enter") {
      if (isImeComposing(event)) return;
      event.preventDefault();
      void submitRename(sourceKey);
    }
    if (event.key === "Escape") {
      event.preventDefault();
      cancelRename();
    }
  };

  const handleObjectListKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const currentObjects = sortedObjects;
    if (currentObjects.length === 0) return;

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const currentIndex = currentObjects.findIndex((object) => object.key === selectedKey);
      const fallbackIndex = event.key === "ArrowDown" ? 0 : currentObjects.length - 1;
      const nextIndex =
        currentIndex === -1
          ? fallbackIndex
          : event.key === "ArrowDown"
            ? Math.min(currentIndex + 1, currentObjects.length - 1)
            : Math.max(currentIndex - 1, 0);
      setSelectedKey(currentObjects[nextIndex]?.key);
      return;
    }

    if (event.key === "ArrowRight") {
      event.preventDefault();
      editorRef.current?.focus();
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      const selected = currentObjects.find((object) => object.key === selectedKey);
      if (selected?.kind === "folder") {
        setPrefix(selected.key);
        setSelectedKey(undefined);
        setContent("");
        setBaselineContent("");
      }
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      if (prefix) {
        goUp();
      }
      return;
    }

    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      requestDeleteSelected();
    }
  };

  const selectedObjectPath =
    selectedBucket && selectedKey ? `s3://${selectedBucket}/${selectedKey}` : undefined;

  const deletePending = deleteObject.isPending || deletePrefix.isPending;
  const folderDeleteIsNonEmpty =
    deleteSummary != null && (deleteSummary.fileCount > 0 || deleteSummary.folderCount > 0);

  const beginBrowserPaneResize = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = browserPaneWidth;

    const onMouseMove = (moveEvent: globalThis.MouseEvent) => {
      const nextWidth = Math.min(
        BROWSER_PANE_MAX_WIDTH,
        Math.max(BROWSER_PANE_MIN_WIDTH, startWidth + moveEvent.clientX - startX)
      );
      setBrowserPaneWidth(nextWidth);
    };

    const onMouseUp = () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
  };

  const nudgeBrowserPaneWidth = (delta: number) => {
    setBrowserPaneWidth((current) => Math.min(BROWSER_PANE_MAX_WIDTH, Math.max(BROWSER_PANE_MIN_WIDTH, current + delta)));
  };

  return (
    <div className="flex h-[calc(100vh-3rem)] min-h-0 flex-col gap-4 overflow-hidden">
      {uploadProgress ? (
        <Card className="shrink-0 border-primary/20 bg-primary/5 py-3">
          <CardContent className="space-y-2 px-4 py-0">
            <div className="flex items-center justify-between gap-3 text-xs">
              <p className="min-w-0 truncate font-medium">
                {formatUploadPhase(uploadProgress.phase)}
                {uploadProgress.fileName && uploadProgress.fileName !== "…"
                  ? ` · ${uploadProgress.fileName}`
                  : ""}
              </p>
              <p className="shrink-0 tabular-nums text-muted-foreground">
                {uploadProgress.totalBytes > 0
                  ? `${formatUploadBytes(uploadProgress.bytesUploaded)} / ${formatUploadBytes(uploadProgress.totalBytes)} · ${uploadProgress.percent}%`
                  : t("Waiting for file…")}
              </p>
            </div>
            <Progress value={uploadProgress.percent} aria-label={t("Upload progress")} />
          </CardContent>
        </Card>
      ) : null}
      <div className="flex min-h-0 min-w-0 flex-1">
        <Card className="flex shrink-0 flex-col overflow-hidden" style={{ width: browserPaneWidth }}>
          <CardHeader className="shrink-0 space-y-1.5 p-4">
            <CardTitle className="flex min-w-0 items-center gap-1 text-sm">
              <span title={currentS3Path} className="min-w-0 flex-1 truncate font-mono text-xs font-normal">
                {displayedS3Path}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-1.5"
                aria-label={t("Browse S3 path")}
                onClick={() => setPathPickerOpen(true)}
              >
                <FolderOpen className="size-4" />
              </Button>
            </CardTitle>
            <CardDescription className="text-xs">
              {selectedS3Prefix
                ? t("Opened from job monitoring configuration.")
                : t("Supported text files can be edited in place.")}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden p-4 pt-0">
            <div className="flex shrink-0 items-center gap-2">
              <Button type="button" variant="outline" size="sm" className="h-7 px-2" aria-label={t("Up")} disabled={!prefix} onClick={goUp}>
                <ArrowUp className="size-4" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2"
                aria-label={t("Create folder")}
                disabled={!selectedBucket || createFolder.isPending}
                onClick={() => {
                  setNewFolderName("");
                  setAppendAwsUsername(false);
                  setCreateFolderOpen(true);
                }}
              >
                <FolderPlus className="size-4" />
              </Button>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2"
                    aria-label={
                      uploadProgress
                        ? t("Uploading {percent}%", { percent: uploadProgress.percent })
                        : t("Upload")
                    }
                    disabled={!selectedBucket || transferPending}
                    onClick={upload}
                  >
                    <Upload className="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {uploadProgress
                    ? t("Uploading {percent}%", { percent: uploadProgress.percent })
                    : t("Upload")}
                </TooltipContent>
              </Tooltip>
              <SortMenu value={sortKey} onChange={setSortKey} className="ml-auto" />
            </div>
            {buckets.isLoading || objects.isLoading ? (
              <p className="shrink-0 text-xs text-muted-foreground">{t("Loading S3 objects...")}</p>
            ) : null}
            {buckets.error || objects.error ? (
              <p className="shrink-0 rounded-md border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">
                {buckets.error
                  ? formatS3BrowserError(buckets.error, "listBuckets")
                  : formatS3BrowserError(objects.error, "listObjects", currentS3Path)}
              </p>
            ) : null}
            <nav
              aria-label={t("S3 objects")}
              className="min-h-0 flex-1 overflow-y-auto rounded-md border text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              tabIndex={0}
              ref={objectListRef}
              onKeyDown={handleObjectListKeyDown}
            >
              <ul className="divide-y">
                {sortedObjects.map((object) => {
                  const objectName = displayObjectName(object.key, prefix, object.kind);
                  const isRenaming = renamingKey === object.key;

                  if (isRenaming) {
                    return (
                      <li key={object.key} className="px-1.5 py-0.5">
                        <Input
                          autoFocus
                          className="h-7 font-mono text-xs"
                          value={renameValue}
                          onChange={(event) => setRenameValue(event.target.value)}
                          onBlur={() => void submitRename(object.key)}
                          onKeyDown={(event) => handleRenameKeyDown(event, object.key)}
                        />
                      </li>
                    );
                  }

                  return (
                    <li key={object.key}>
                      <div
                        className={cn(
                          "group flex w-full items-center gap-1 px-1.5 py-0.5 hover:bg-accent",
                          object.key === selectedKey && "bg-primary/10 text-primary"
                        )}
                      >
                        <button
                          className={cn(
                            "flex min-w-0 w-full flex-1 flex-col items-start gap-0.5 px-1 py-1 text-left text-xs",
                            object.kind === "file" && "font-mono"
                          )}
                          type="button"
                          data-active={object.key === selectedKey}
                          title={objectName}
                          onClick={() => setSelectedKey(object.key)}
                          onDoubleClick={() => {
                            if (object.kind === "folder") {
                              setPrefix(object.key);
                              setSelectedKey(undefined);
                              setContent("");
                              setBaselineContent("");
                              return;
                            }
                            startRename(object);
                          }}
                        >
                          <span className="flex min-w-0 w-full items-center gap-1.5">
                            {object.kind === "folder" ? (
                              <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                            ) : (
                              <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                            )}
                            <span className={cn("min-w-0 truncate", object.kind === "folder" && "font-medium")}>
                              {objectName}
                            </span>
                          </span>
                          {object.kind === "file" ? (
                            <span className="w-full truncate pl-5 text-[10px] leading-tight text-muted-foreground">
                              {formatObjectListMeta(object)}
                            </span>
                          ) : null}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </nav>
            {objects.data?.length === 0 ? (
              <p className="shrink-0 text-xs text-muted-foreground">{t("No objects under this prefix.")}</p>
            ) : null}
          </CardContent>
        </Card>
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t("Resize browser pane")}
          aria-valuemin={BROWSER_PANE_MIN_WIDTH}
          aria-valuemax={BROWSER_PANE_MAX_WIDTH}
          aria-valuenow={browserPaneWidth}
          tabIndex={0}
          className="group relative w-2 shrink-0 cursor-col-resize touch-none"
          onMouseDown={beginBrowserPaneResize}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft") {
              event.preventDefault();
              nudgeBrowserPaneWidth(-16);
            }
            if (event.key === "ArrowRight") {
              event.preventDefault();
              nudgeBrowserPaneWidth(16);
            }
          }}
        >
          <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border transition-colors group-hover:bg-primary/50 group-focus-visible:bg-primary" />
        </div>
        <Card
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          role="region"
          aria-label={t("Selected S3 object")}
        >
          <CardHeader className="shrink-0 flex-row items-center gap-2 py-3">
            <CardTitle className="flex min-w-0 flex-1 items-center gap-1.5 font-mono text-base">
              <span
                className={cn(
                  "min-w-0 flex-1 truncate",
                  selectedObject?.kind === "file" && !editability?.editable && "text-muted-foreground"
                )}
                title={selectedKey}
              >
                {selectedKey ?? t("Select an object")}
              </span>
              {selectedObject?.kind === "file" && !editability?.editable ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      aria-label={t("Object is read-only")}
                      className="inline-flex shrink-0 text-muted-foreground"
                    >
                      <Lock className="size-3.5" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>{editability?.reason ?? "Object is read-only."}</TooltipContent>
                </Tooltip>
              ) : null}
            </CardTitle>
            {selectedObjectPath ? (
              <div className="flex shrink-0 items-center gap-0.5">
                <ObjectProperties object={selectedObject} />
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 shrink-0 px-1.5"
                      aria-label={t("Copy S3 path")}
                      onClick={() => void copyS3Path(selectedObjectPath)}
                    >
                      <Copy className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t("Copy S3 path")}</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 shrink-0 px-1.5"
                      aria-label={t("Download")}
                      disabled={!selectedBucket || !selectedKey || transferPending}
                      onClick={() => void download()}
                    >
                      <Download className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t("Download")}</TooltipContent>
                </Tooltip>
              </div>
            ) : null}
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden">
            {lookupExactObject && !exactObject && (exactObjects.data || exactObjects.error) ? (
              <p role="status" className="shrink-0 text-xs text-muted-foreground">
                {exactObjects.error
                  ? formatS3BrowserError(exactObjects.error, "listObjects", selectedObjectPath)
                  : t("The linked S3 object was not found.")}
              </p>
            ) : null}
            {textObject.error ? (
              <p className="shrink-0 rounded-md border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">
                {formatS3BrowserError(textObject.error, "getObject", selectedObjectPath)}
              </p>
            ) : null}
            {textObject.isLoading && selectedObject?.kind === "file" ? (
              <p className="shrink-0 text-xs text-muted-foreground">{t("Loading object content...")}</p>
            ) : null}
            <div className="relative min-h-0 flex-1">
              <S3ObjectEditor
                ref={editorRef}
                className="h-full"
                value={content}
                baseline={baselineContent}
                fileKey={selectedKey}
                readOnly={!editability?.editable}
                onChange={setContent}
                onSave={() => void save()}
                onFocusList={() => objectListRef.current?.focus()}
                onReadOnlyInput={notifyReadOnlyEditAttempt}
              />
            </div>
            <div className="flex shrink-0 justify-end gap-2">
              <Button
                variant="outline"
                disabled={!selectedBucket || !selectedKey || deletePending || deleteSummaryLoading}
                onClick={requestDeleteSelected}
              >
                <Trash2 data-icon="inline-start" />
                {t("Delete")}
              </Button>
              <Button disabled={!isContentDirty || saveObject.isPending} onClick={save}>
                <Save data-icon="inline-start" />
                {saveObject.isPending ? t("Saving...") : t("Save")}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
      {pathPickerOpen ? (
        <S3PathPickerDialog
          open={pathPickerOpen}
          onOpenChange={setPathPickerOpen}
          initialPath={currentS3Path}
          onSelect={applySelectedPath}
        />
      ) : null}
      <Dialog open={createFolderOpen} onOpenChange={(open) => !open && setCreateFolderOpen(false)}>
        <DialogContent>
          <form onSubmit={(event) => void submitCreateFolder(event)}>
            <DialogHeader>
              <DialogTitle>{t("Create folder")}</DialogTitle>
              <DialogDescription>
                {selectedBucket
                  ? t("Create a new folder under {path}", {
                      path: `s3://${selectedBucket}/${prefix}`
                    })
                  : t("Select a bucket first.")}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-4">
              <Input
                autoFocus
                aria-label={t("Relative folder path")}
                value={newFolderName}
                placeholder={t("users or team/reports")}
                className="font-mono text-sm"
                onChange={(event) => setNewFolderName(event.target.value)}
              />
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={appendAwsUsername}
                  onCheckedChange={(checked) => setAppendAwsUsername(checked === true)}
                />
                {t("Append AWS username")}
              </label>
              {folderPreviewReady ? (
                <p className="break-all font-mono text-xs text-muted-foreground" aria-live="polite">
                  {formatS3Path(selectedBucket, folderKey)}
                </p>
              ) : iamUsername.error ? (
                <p role="alert" className="text-xs text-destructive">
                  {formatAppError(iamUsername.error, "Failed to resolve the AWS username.")}
                </p>
              ) : (
                <p role="status" className="text-xs text-muted-foreground">
                  {accountId ? t("Resolving AWS username…") : t("Select an AWS account to resolve the username.")}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateFolderOpen(false)}>
                {t("Cancel")}
              </Button>
              <Button type="submit" disabled={createFolder.isPending || !selectedBucket || !folderPreviewReady}>
                {createFolder.isPending ? t("Creating...") : t("Create")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(uploadConflict)}
        onOpenChange={(open) => {
          if (!open && !resolvingUploadConflictRef.current && !conflictBusy && !transferPending) {
            closeUploadConflict({ canceled: true });
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("Object already exists")}</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>{t("An object already exists at this location:")}</p>
                {uploadConflict ? (
                  <p className="break-all font-mono text-foreground">
                    s3://{uploadConflict.bucket}/{uploadConflict.key}
                  </p>
                ) : null}
                <p>{t("Overwrite it, upload under a new name, or cancel.")}</p>
              </div>
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-2">
            <label htmlFor="upload-conflict-rename" className="text-sm font-medium">
              {t("Upload as")}
            </label>
            <Input
              id="upload-conflict-rename"
              autoFocus
              value={conflictRenameValue}
              className="font-mono text-sm"
              disabled={conflictBusy || transferPending}
              onChange={(event) => setConflictRenameValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  if (isImeComposing(event)) return;
                  event.preventDefault();
                  void renameConflictUpload();
                }
              }}
            />
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            <Button
              type="button"
              variant="outline"
              disabled={conflictBusy || transferPending}
              onClick={() => closeUploadConflict({ canceled: true })}
            >
              {t("Cancel")}
            </Button>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={conflictBusy || transferPending || !uploadConflict}
                onClick={overwriteConflictUpload}
              >
                {t("Overwrite")}
              </Button>
              <Button
                type="button"
                disabled={
                  conflictBusy ||
                  transferPending ||
                  !uploadConflict ||
                  !isValidUploadFileName(conflictRenameValue)
                }
                onClick={() => void renameConflictUpload()}
              >
                {conflictBusy ? t("Checking…") : t("Rename & upload")}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && closeDeleteDialog()}>
        <DialogContent className="max-w-lg overflow-hidden">
          <DialogHeader>
            <DialogTitle>
              {deleteTarget?.kind === "folder" ? t("Delete S3 folder?") : t("Delete S3 object?")}
            </DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-3 text-sm text-muted-foreground">
                {deleteTarget ? (
                  <p>
                    {t("This will permanently delete")}{" "}
                    <span className="block break-all font-mono text-foreground">
                      s3://{deleteTarget.bucket}/{deleteTarget.key}
                    </span>
                  </p>
                ) : null}
                {deleteTarget?.kind === "folder" && deleteSummaryLoading ? (
                  <p>{t("Inspecting folder contents...")}</p>
                ) : null}
                {deleteTarget?.kind === "folder" && deleteSummary && folderDeleteIsNonEmpty ? (
                  <div className="rounded-md border bg-muted/30 p-3 text-foreground">
                    <p className="font-medium">{t("Expected deletion summary")}</p>
                    <ul className="mt-2 space-y-1 font-mono text-xs">
                      <li>{t("Files: {count}", { count: deleteSummary.fileCount })}</li>
                      <li>{t("Subfolders: {count}", { count: deleteSummary.folderCount })}</li>
                      <li>{t("Total objects: {count}", { count: deleteSummary.totalObjectCount })}</li>
                      <li>{t("Total size: {size}", { size: formatBytes(deleteSummary.totalBytes) })}</li>
                    </ul>
                    {deleteSummary.truncated ? (
                      <p className="mt-2 text-xs text-amber-600">
                        {t("Preview is truncated. The folder may contain more objects than shown.")}
                      </p>
                    ) : null}
                    <p className="mt-2 text-xs">
                      {t("All files and subfolders under this prefix will be deleted.")}
                    </p>
                  </div>
                ) : null}
                {deleteTarget?.kind === "folder" && deleteSummary && !folderDeleteIsNonEmpty ? (
                  <p>{t("This folder appears empty and will be removed.")}</p>
                ) : null}
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={closeDeleteDialog}>
              {t("Cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={deleteSummaryLoading}
              onClick={confirmDelete}
            >
              {t("Delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function formatObjectListMeta(object: S3ObjectEntry) {
  const parts = [formatBytes(object.size)];
  const modified = formatS3Timestamp(object.lastModified);
  if (modified) parts.push(modified);
  return parts.join(" · ");
}

/**
 * Orders the object list. Folders stay grouped ahead of files regardless — the
 * choice here only reorders within each group. "modified" (newest first) is the
 * default because a prefix is usually opened for the run that just landed in it.
 */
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
              variant="outline"
              size="sm"
              className={cn("h-7 px-2", className)}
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
          className="h-6 shrink-0 px-1.5"
          aria-label={t("Object details")}
        >
          <CircleAlert className="size-3.5" />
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

function formatBytes(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function formatS3Timestamp(value?: string) {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function trimEtag(value?: string) {
  return value?.replace(/^"|"$/g, "");
}
