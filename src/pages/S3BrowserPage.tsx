import { FolderPlus, Upload } from "lucide-react";
import { S3ObjectList, type S3SortKey } from "@/components/s3/S3ObjectList";
import { S3EditorToolbar } from "@/components/s3/S3EditorToolbar";
import { S3StatusBar } from "@/components/s3/S3StatusBar";
import { S3Breadcrumb } from "@/components/s3/S3Breadcrumb";
import { ObjectIcon } from "@/components/s3/S3ObjectRow";
import type { ObjectActions } from "@/components/s3/S3ObjectActions";
import { useBrowserPane } from "@/hooks/useBrowserPane";
import { formatBytes } from "@/components/s3/s3Format";
import { type FormEvent, type KeyboardEvent, useCallback, useLayoutEffect, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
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
import { Progress } from "@/components/ui/progress";
import { S3TransferDialog, type S3TransferIntent } from "@/components/s3/S3TransferDialog";
import { S3TransferStatusStrip, S3TransferTasks, useS3TransferStatuses } from "@/components/s3/S3TransferTasks";
import { S3PathPickerDialog } from "@/components/s3/S3PathPicker";
import { S3ObjectEditor, type S3ObjectEditorHandle } from "@/components/s3/S3ObjectEditor";

import { isImeComposing, isFocusSearchKey } from "@/lib/keyboardShortcut";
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
import {
  downloadS3ObjectToDisk,
  prepareS3UploadFromDisk,
  s3ObjectExists,
  uploadS3ObjectFromPath
} from "@/services/fileDownload";
import { formatAppError, formatS3BrowserError } from "@/services/appErrorMessage";
import { s3Service } from "@/services/s3Service";
import { readLastS3Path, writeLastS3Path } from "@/services/s3PathStorage";
import {
  buildFolderKey,
  displayObjectName,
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
import type { S3TextObject, S3ObjectEntry, S3PrefixDeletionSummary, S3UploadPrepareResult } from "@/types/domain";

type DeleteTarget = {
  bucket: string;
  key: string;
  kind: S3ObjectEntry["kind"];
};

export interface S3ObjectIntent {
  accountId: string;
  bucket: string;
  prefix: string;
  key: string;
}

export function S3BrowserPage({
  objectIntent,
  onConsumeObjectIntent
}: {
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
  const pendingEditorFocus = useRef<string | undefined>(undefined);
  const selectedBucket = bucket ?? selectedS3Bucket ?? (buckets.isSuccess ? buckets.data?.[0]?.name : undefined);
  const currentS3Path = formatS3Path(selectedBucket, prefix) || "s3://";
  const [pathPickerOpen, setPathPickerOpen] = useState(false);
  const [transferIntent, setTransferIntent] = useState<(S3TransferIntent & {
    accountId: string;
    prefix: string;
  })>();
  const [transferTasksAccount, setTransferTasksAccount] = useState<string>();
  const transferTasksOpen = Boolean(accountId && transferTasksAccount === accountId);
  const openTransferTasks = useCallback(() => setTransferTasksAccount(accountId), [accountId]);
  const transferStatuses = useS3TransferStatuses(accountId, transferTasksOpen, openTransferTasks);
  const activeTransfer = accountId && transferIntent?.accountId === accountId ? transferIntent : undefined;
  const shownTransferProblem = useRef<string | undefined>(undefined);
  const pendingTransferProblem = transferStatuses.data?.find((task) => task.phase === "waitingObject")?.problem?.id;
  useEffect(() => {
    if (accountId && pendingTransferProblem && !activeTransfer && shownTransferProblem.current !== pendingTransferProblem) {
      shownTransferProblem.current = pendingTransferProblem;
      setTransferTasksAccount(accountId);
    }
  }, [accountId, activeTransfer, pendingTransferProblem]);

  const pane = useBrowserPane();
  const filterRef = useRef<HTMLInputElement>(null);
  const editPathRef = useRef<HTMLButtonElement>(null);
  const scrollBeforeFilter = useRef(0);
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState(false);
  const [position, setPosition] = useState("Ln 1, Col 1");
  const objects = useS3Objects(selectedBucket, prefix);
  const [selectedKey, setSelectedKey] = useState<string>();
  const [openedObject, setOpenedObject] = useState<S3ObjectIntent>();
  const isOpenedObject =
    openedObject &&
    openedObject.accountId === accountId &&
    openedObject.bucket === selectedBucket &&
    openedObject.prefix === prefix &&
    openedObject.key === selectedKey;
  // A large folder's first page may not include the linked entry file.
  const lookupExactObject =
    isOpenedObject && objects.data && !objects.data.some((object) => object.key === selectedKey);
  const exactObjects = useS3Objects(
    lookupExactObject ? selectedBucket : undefined,
    lookupExactObject ? selectedKey : undefined
  );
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
  const awsUsername =
    appendAwsUsername && !iamUsername.isFetching && !iamUsername.error ? iamUsername.data : undefined;
  const folderKey = buildFolderKey(prefix, newFolderName, awsUsername);
  const folderPreviewReady = !appendAwsUsername || Boolean(awsUsername);
  const [renamingKey, setRenamingKey] = useState<string>();
  const [renameValue, setRenameValue] = useState("");
  const [sortKey, setSortKey] = useState<S3SortKey>("modified");
  const selectedObject = useMemo(
    () => objects.data?.find((object) => object.key === selectedKey) ?? exactObject,
    [exactObject, objects.data, selectedKey]
  );
  const saveObject = useSaveS3TextObject();
  const deleteObject = useDeleteS3Object();
  const deletePrefix = useDeleteS3Prefix();
  const createFolder = useCreateS3Folder();
  const renameObject = useRenameS3Object();

  const [drafts, setDrafts] = useState(new Map<string, { content: string; baseline: S3TextObject }>());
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
    const rows = exactObject ? [...(objects.data ?? []), exactObject] : (objects.data ?? []);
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

  const textObject = useS3TextObject(
    selectedBucket,
    selectedObject?.kind === "file" && editability?.previewable ? selectedKey : undefined
  );
  const draftId = (key?: string) => JSON.stringify([accountId, selectedBucket, key]);
  const id = draftId(selectedKey);
  const draft = drafts.get(id);
  const baseline = draft?.baseline ?? textObject.data;
  const content = draft?.content ?? baseline?.content ?? "";
  const isContentDirty = Boolean(draft);
  useEffect(() => {
    if (pendingEditorFocus.current !== id || textObject.error) {
      pendingEditorFocus.current = undefined;
    } else if (baseline && editorRef.current) {
      if (document.activeElement === objectListRef.current) editorRef.current.focus();
      pendingEditorFocus.current = undefined;
    }
  }, [id, baseline, textObject.error]);
  const changeContent = (value: string) => {
    if (!baseline || !editability?.editable) return;
    setDrafts((previous) => {
      const next = new Map(previous);
      if (value === baseline.content) next.delete(id);
      else next.set(id, { content: value, baseline });
      return next;
    });
  };
  const visibleObjects = useMemo(() => {
    const query = filter.trim().toLowerCase();
    return query
      ? sortedObjects.filter((entry) =>
          displayObjectName(entry.key, prefix, entry.kind).toLowerCase().includes(query)
        )
      : sortedObjects;
  }, [sortedObjects, filter, prefix]);
  const updateFilter = (value: string) => {
    const list = objectListRef.current;
    if (!filter && list) scrollBeforeFilter.current = list.scrollTop;
    setFilter(value);
  };
  useLayoutEffect(() => {
    if (objectListRef.current) objectListRef.current.scrollTop = filter ? 0 : scrollBeforeFilter.current;
  }, [filter]);
  useLayoutEffect(() => {
    scrollBeforeFilter.current = 0;
    setFilter("");
    setRenamingKey(undefined);
    if (objectListRef.current) objectListRef.current.scrollTop = 0;
  }, [accountId, selectedBucket, prefix]);
  useLayoutEffect(() => {
    setPosition("Ln 1, Col 1");
    objectListRef.current?.querySelector('[data-active="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [id]);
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
    setDeleteTarget(undefined);
    setCreateFolderOpen(false);
    setUploadConflict(null);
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
      setOpenedObject(objectIntent.key ? objectIntent : undefined);
      setBucket(objectIntent.bucket);
      setPrefix(objectIntent.prefix);
      setSelectedKey(objectIntent.key || undefined);
    }
    onConsumeObjectIntent?.(objectIntent);
  }, [accountId, objectIntent, onConsumeObjectIntent]);

  const save = async () => {
    if (!baseline || !editability?.editable || !draft || saveObject.isPending) return;
    try {
      const saved = await saveObject.mutateAsync({ ...baseline, content });
      setDrafts((previous) => {
        const next = new Map(previous);
        const current = previous.get(id);
        if (current === draft) next.delete(id);
        else if (current) next.set(id, { ...current, baseline: saved });
        return next;
      });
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

  const download = async (key: string) => {
    if (!selectedBucket) return;
    setTransferPending(true);
    try {
      const savedPath = await downloadS3ObjectToDisk(selectedBucket, key);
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

    setPathPickerOpen(false);
    objectListRef.current?.focus();
  };

  const goUp = () => {
    objectListRef.current?.focus();
    const parent = parentPrefix(prefix);
    setPrefix(parent);
    setSelectedKey(undefined);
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

  const actions: ObjectActions = {
    transfer: (entry, operation, returnFocus) => {
      if (!accountId || !selectedBucket) return;
      if (operation !== "copy" && [...drafts].some(([id, draft]) =>
        id === draftId(draft.baseline.key) && draft.baseline.key.startsWith(entry.key)
      )) {
        toast.info(t("Save changes first"));
        return;
      }
      const sourceParent = entry.key.slice(0, entry.key.slice(0, -1).lastIndexOf("/") + 1);
      setTransferIntent({
        accountId,
        operation,
        source: { bucket: selectedBucket, key: entry.key },
        sourceSize: entry.size,
        prefix: operation === "rename" ? sourceParent : prefix,
        returnFocus: () => {
          returnFocus();
          if (document.activeElement === document.body) objectListRef.current?.focus();
        }
      });
    },
    copy: (entry) => void copyS3Path(formatS3Path(selectedBucket, entry.key)),
    download: (entry) => void download(entry.key),
    remove: (entry) => {
      if (selectedBucket) void openDeleteDialog({ bucket: selectedBucket, key: entry.key, kind: entry.kind });
    },
    rename: (entry) => {
      if (entry.kind !== "file" || drafts.has(draftId(entry.key))) return;
      if (!visibleObjects.some((item) => item.key === entry.key)) updateFilter("");
      startRename(entry);
    },
    transferPending,
    deletePending: deleteObject.isPending || deletePrefix.isPending || deleteSummaryLoading
  };
  const requestDeleteSelected = () => {
    if (selectedObject) actions.remove(selectedObject);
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

        const removed = (key: string) =>
          key === target.key || (target.kind === "folder" && key.startsWith(target.key));
        setDrafts((previous) => {
          const next = new Map(previous);
          for (const [draftKey, item] of previous) {
            if (draftKey === draftId(item.baseline.key) && removed(item.baseline.key)) next.delete(draftKey);
          }
          return next;
        });
        if (selectedKey && removed(selectedKey)) {
          setSelectedKey(undefined);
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

  const renameInFlight = useRef(false);
  const submitRename = async (sourceKey: string) => {
    if (!selectedBucket || renameInFlight.current) return;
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
      renameInFlight.current = true;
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
      renameInFlight.current = false;
      cancelRename();
    }
  };

  const handleRenameKeyDown = (event: KeyboardEvent<HTMLInputElement>, sourceKey: string) => {
    if (isImeComposing(event) || renameObject.isPending) return;
    if (event.key === "Enter") {
      event.preventDefault();
      void submitRename(sourceKey);
    }
    if (event.key === "Escape") {
      event.preventDefault();
      cancelRename();
      // Focusing before the input unmounts would commit the canceled name on blur.
      requestAnimationFrame(() => objectListRef.current?.focus());
    }
  };

  const handleObjectListKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const currentObjects = visibleObjects;
    if (
      isImeComposing(event) ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      renamingKey ||
      !event.currentTarget.contains(event.target as Node)
    )
      return;
    if (event.target instanceof HTMLButtonElement && !event.target.hasAttribute("data-active")) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (prefix) goUp();
      return;
    }
    if (!currentObjects.length) return;
    const current = currentObjects.find((entry) => entry.key === selectedKey);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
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

    if (!current) return;
    if (event.key === "F2") {
      event.preventDefault();
      if (current.kind === "folder") {
        actions.transfer(current, "rename", () => objectListRef.current?.focus());
      } else {
        actions.rename(current);
      }
      return;
    }
    if (event.key === "ArrowRight" || event.key === "Enter") {
      event.preventDefault();
      if (current.kind === "folder" && event.key === "Enter")
        applySelectedPath(formatS3Path(selectedBucket, current.key));
      else if (editorRef.current) editorRef.current.focus();
      else if (textObject.isLoading) {
        event.currentTarget.focus({ preventScroll: true });
        pendingEditorFocus.current = id;
      }
      return;
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      requestDeleteSelected();
    }
  };

  const selectedObjectPath = selectedBucket && selectedKey ? `s3://${selectedBucket}/${selectedKey}` : undefined;

  const folderDeleteIsNonEmpty =
    deleteSummary != null && (deleteSummary.fileCount > 0 || deleteSummary.folderCount > 0);

  const browserPaneWidth = pane.width;
  const resizeStart = useRef<{ x: number; width: number } | undefined>(undefined);
  const workspaceKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || isImeComposing(event) || !event.currentTarget.contains(event.target as Node))
      return;
    const target = event.target as HTMLElement;
    if (
      target.closest(".s3-object-editor") ||
      (target instanceof HTMLInputElement && target !== filterRef.current)
    )
      return;
    if (isFocusSearchKey(event)) {
      event.preventDefault();
      filterRef.current?.focus();
      filterRef.current?.select();
    }
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "l") {
      event.preventDefault();
      editPathRef.current?.click();
    }
  };
  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden"
      onKeyDown={workspaceKeys}
      onFocus={(event) => setEditing(Boolean((event.target as HTMLElement).closest(".s3-object-editor")))}
    >
      <header className="flex shrink-0 items-center gap-2">
        <h1 className="mr-auto shrink-0 text-xl font-bold tracking-tight">{t("S3 Browser")}</h1>
        {uploadProgress && (
          <div className="flex min-w-0 flex-1 items-center justify-end gap-2 overflow-hidden whitespace-nowrap text-xs text-muted-foreground">
            <span className="truncate" title={uploadProgress.fileName}>
              {t(formatUploadPhase(uploadProgress.phase))}
              {uploadProgress.fileName && uploadProgress.fileName !== "…" ? ` · ${uploadProgress.fileName}` : ""}
            </span>
            <span className="shrink-0 tabular-nums">
              {uploadProgress.totalBytes > 0
                ? `${formatUploadBytes(uploadProgress.bytesUploaded)} / ${formatUploadBytes(uploadProgress.totalBytes)}`
                : t("Waiting for file…")}
            </span>
          </div>
        )}
        <S3TransferStatusStrip tasks={transferStatuses.data} onOpen={openTransferTasks} />
        {accountId && (
          <S3TransferTasks
            key={accountId}
            accountId={accountId}
            accountName={activeAccount.data?.name ?? accountId}
            open={transferTasksOpen}
            query={transferStatuses}
            onOpenChange={(open) => setTransferTasksAccount(open ? accountId : undefined)}
          />
        )}
        <Button
          variant="outline"
          size="sm"
          className="h-8 shrink-0 bg-card text-table"
          disabled={!selectedBucket || createFolder.isPending}
          onClick={() => {
            setNewFolderName("");
            setAppendAwsUsername(false);
            setCreateFolderOpen(true);
          }}
        >
          <FolderPlus className="size-4" />
          {t("Create folder")}
        </Button>
        <div className="relative w-24 shrink-0">
          <Button
            size="sm"
            className="h-8 w-full text-[13px] tabular-nums"
            disabled={!selectedBucket || transferPending}
            onClick={upload}
            aria-label={uploadProgress ? t("Uploading {percent}%", { percent: uploadProgress.percent }) : undefined}
          >
            <Upload className="size-4" />
            {uploadProgress ? `${uploadProgress.percent}%` : t("Upload")}
          </Button>
          {uploadProgress && (
            <Progress
              className="absolute inset-x-2 bottom-0.5 h-0.5 w-auto bg-primary-foreground/50"
              value={uploadProgress.percent}
              aria-label={t("Upload progress")}
              aria-valuenow={uploadProgress.percent}
            />
          )}
        </div>
      </header>
      {activeTransfer && accountId && (
        <S3TransferDialog
          key={accountId}
          accountId={accountId}
          accountName={activeAccount.data?.name ?? accountId}
          initial={{ bucket: activeTransfer.source.bucket, prefix: activeTransfer.prefix }}
          intent={activeTransfer}
          onClose={() => setTransferIntent(undefined)}
          onStarted={() => setTransferIntent(undefined)}
        />
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border bg-card shadow-xs">
        <S3Breadcrumb
          key={currentS3Path}
          bucket={selectedBucket}
          prefix={prefix}
          editRef={editPathRef}
          onNavigate={applySelectedPath}
          onBrowse={() => setPathPickerOpen(true)}
          onCopy={() => void copyS3Path(currentS3Path)}
          onRefresh={() => void (selectedBucket ? objects.refetch() : buckets.refetch())}
          refreshing={Boolean(objects.isFetching || buckets.isFetching)}
          onUp={goUp}
        />
        <div className="flex min-h-0 flex-1" ref={pane.ref}>
          <div className="flex min-h-0 shrink-0 flex-col" style={{ width: browserPaneWidth }}>
            <S3ObjectList
              listRef={objectListRef}
              filterRef={filterRef}
              filter={filter}
              onFilter={updateFilter}
              sort={sortKey}
              onSort={setSortKey}
              entries={visibleObjects}
              prefix={prefix}
              selectedKey={selectedKey}
              dirty={(entry) => drafts.has(draftId(entry.key))}
              actions={actions}
              onSelect={(entry) => setSelectedKey(entry.key)}
              onEnter={(entry) =>
                entry.kind === "folder"
                  ? applySelectedPath(formatS3Path(selectedBucket, entry.key))
                  : actions.rename(entry)
              }
              onKeyDown={handleObjectListKeyDown}
              renamingKey={renamingKey}
              renameInput={
                renamingKey && (
                  <Input
                    autoFocus
                    className="h-8 text-[13px]"
                    value={renameValue}
                    onChange={(event) => setRenameValue(event.target.value)}
                    onBlur={() => {
                      if (!renameObject.isPending) void submitRename(renamingKey);
                    }}
                    onKeyDown={(event) => handleRenameKeyDown(event, renamingKey)}
                  />
                )
              }
            >
              <div className="px-3 text-xs text-muted-foreground [&_p]:my-3">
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

                {objects.data && !visibleObjects.length && !objects.error && (
                  <p>{filter ? t("No matching items in this folder.") : t("No objects under this prefix.")}</p>
                )}
              </div>
            </S3ObjectList>
          </div>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t("Resize browser pane")}
            aria-valuemin={pane.min}
            aria-valuemax={pane.max}
            aria-valuenow={browserPaneWidth}
            tabIndex={0}
            className="group relative z-10 -mr-2 w-2 shrink-0 touch-none cursor-col-resize"
            onDoubleClick={() => pane.resize()}
            onPointerDown={(event) => {
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              resizeStart.current = { x: event.clientX, width: browserPaneWidth };
            }}
            onPointerMove={(event) => {
              const start = resizeStart.current;
              if (start) pane.resize(start.width + event.clientX - start.x);
            }}
            onLostPointerCapture={() => {
              resizeStart.current = undefined;
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                event.preventDefault();
                pane.resize(browserPaneWidth + (event.key === "ArrowLeft" ? -16 : 16));
              }
            }}
          >
            <div className="absolute inset-y-0 left-0 w-px bg-border transition-colors group-hover:bg-primary/60 group-focus-visible:bg-primary" />
          </div>
          <section
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
            aria-label={t("Selected S3 object")}
          >
            <S3EditorToolbar
              entry={selectedObject}
              prefix={prefix}
              actions={actions}
              dirty={isContentDirty}
              readOnly={selectedObject?.kind === "file" && !editability?.editable}
              saving={saveObject.isPending}
              save={save}
            />
            <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden text-xs [&>p]:m-4">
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

              {selectedObject?.kind === "file" && editability?.previewable && baseline ? (
                <S3ObjectEditor
                  key={id}
                  ref={editorRef}
                  className="min-h-0 flex-1 rounded-none border-0"
                  value={content}
                  baseline={baseline.content}
                  fileKey={selectedKey}
                  readOnly={!editability.editable}
                  onChange={changeContent}
                  onSave={() => void save()}
                  onFocusList={() => objectListRef.current?.focus()}
                  onReadOnlyInput={notifyReadOnlyEditAttempt}
                  onPosition={setPosition}
                />
              ) : (
                !textObject.isLoading &&
                !textObject.error &&
                !(lookupExactObject && !exactObject) && (
                  <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
                    {selectedObject && <ObjectIcon entry={selectedObject} className="size-9" />}
                    {selectedObject?.kind === "file" ? (
                      <>
                        <span>{t("Text preview unavailable for this file.")}</span>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={transferPending}
                          onClick={() => actions.download(selectedObject)}
                        >
                          {t("Download file")}
                        </Button>
                      </>
                    ) : selectedObject ? (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => applySelectedPath(formatS3Path(selectedBucket, selectedObject.key))}
                      >
                        {t("Open folder")}
                      </Button>
                    ) : (
                      t("Select an object")
                    )}
                  </div>
                )
              )}
            </div>
          </section>
        </div>
        <S3StatusBar entries={visibleObjects} filtered={Boolean(filter)} editing={editing} position={position} />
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
                  conflictBusy || transferPending || !uploadConflict || !isValidUploadFileName(conflictRenameValue)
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
                    <span className="mb-2 block font-medium text-foreground">
                      {activeAccount.data?.name} · {activeAccount.data?.region}
                    </span>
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
            <Button variant="destructive" disabled={deleteSummaryLoading} onClick={confirmDelete}>
              {t("Delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
