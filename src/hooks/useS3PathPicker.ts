import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useS3Buckets, useS3Objects } from "@/hooks/useS3";
import { isImeComposing } from "@/lib/keyboardShortcut";
import {
  appendSlashForMatching,
  formatPathInput,
  formatS3Path,
  listS3PathOptions,
  listS3PathSuggestions,
  parentPrefix,
  parsePathInputForSuggestions,
  parseS3PathInput,
  parseS3ObjectUri,
  stripS3Scheme,
  resolvePathInputEnterAction
} from "@/services/s3PathUtils";

function parsePickerInput(input: string, files: boolean) {
  if (files) {
    const file = parseS3ObjectUri("s3://" + stripS3Scheme(input));
    if (file) return { bucket: file.bucket, prefix: file.key };
  }
  return parseS3PathInput(input);
}

export function useS3PathPicker({
  open,
  initialPath,
  appendAwsUsername,
  includeFiles = false
}: {
  open: boolean;
  initialPath: string;
  appendAwsUsername?: boolean;
  includeFiles?: boolean;
}) {
  const buckets = useS3Buckets();
  const [pathInput, setPathInput] = useState("");
  const [appendUser, setAppendUser] = useState(appendAwsUsername ?? false);
  const [highlightIndex, setHighlightIndex] = useState(-1);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);

  const initializing = useRef(false);
  const initialized = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!open) {
      initialized.current = undefined;
      return;
    }
    if (includeFiles && initialized.current === initialPath) return;
    const parsed = parsePickerInput(initialPath, includeFiles);
    if (
      includeFiles &&
      (!parsed || parsed.bucket.includes("${") || (initialPath.includes("://") && !initialPath.startsWith("s3://")))
    ) {
      setPathInput("");
      initialized.current = initialPath;
      return;
    }
    initialized.current = initialPath;
    initializing.current = includeFiles;

    const fallbackBucket = parsed?.bucket ?? buckets.data?.[0]?.name;
    setPathInput(formatPathInput(fallbackBucket, parsed?.prefix ?? ""));
    setAppendUser(appendAwsUsername ?? false);
    setHighlightIndex(-1);
    setSuggestionsOpen(false);
  }, [open, initialPath, buckets.data, appendAwsUsername, includeFiles]);

  const context = useMemo(() => parsePathInputForSuggestions(pathInput), [pathInput]);
  const folderObjects = useS3Objects(
    open && context.mode === "folder" ? context.bucket : undefined,
    context.mode === "folder" ? context.parentPrefix : undefined
  );

  // Only recover the initial location. Never override typing or manual navigation.
  useEffect(() => {
    if (
      !open ||
      !includeFiles ||
      !initializing.current ||
      context.mode !== "folder" ||
      folderObjects.isFetching ||
      (!folderObjects.data && !folderObjects.error)
    )
      return;
    const { bucket, parentPrefix: prefix } = context;
    if (folderObjects.error || !folderObjects.data?.length) {
      if (prefix) {
        setPathInput(formatPathInput(bucket, parentPrefix(prefix)));
        return;
      }
      if (folderObjects.error) setPathInput("");
      else setPathInput(formatPathInput(bucket, ""));
    } else if (
      context.needle &&
      !folderObjects.data.some((item) => item.kind === "file" && formatPathInput(bucket, item.key) === pathInput)
    ) {
      setPathInput(formatPathInput(bucket, prefix));
    }
    initializing.current = false;
  }, [context, folderObjects.data, folderObjects.error, folderObjects.isFetching, open, includeFiles, pathInput]);

  const bucketNames = useMemo(() => (buckets.data ?? []).map((entry) => entry.name), [buckets.data]);

  const options = useMemo(
    () => listS3PathOptions(context, bucketNames, folderObjects.data ?? [], includeFiles),
    [context, bucketNames, folderObjects.data, includeFiles]
  );

  const suggestions = useMemo(() => listS3PathSuggestions(options), [options]);

  const parsedPathInput = useMemo(() => parsePickerInput(pathInput, includeFiles), [pathInput, includeFiles]);
  const browsePath = context.mode === "folder" ? formatS3Path(context.bucket, context.parentPrefix) : "s3://";
  const currentPath = formatS3Path(parsedPathInput?.bucket, parsedPathInput?.prefix ?? "");

  const isLoading = context.mode === "bucket" ? buckets.isLoading : folderObjects.isLoading;
  const error = context.mode === "bucket" ? buckets.error : folderObjects.error;
  const canGoUp = context.mode === "folder" && (includeFiles || Boolean(context.parentPrefix));

  const navigateTo = useCallback(
    (raw: string, mode: "commit" | "continue") => {
      initializing.current = false;
      const parsed = parsePickerInput(mode === "commit" ? raw : appendSlashForMatching(raw), includeFiles);
      if (!parsed) {
        toast.error("Enter a valid S3 path like bucket/folder/");
        return false;
      }
      setPathInput(formatPathInput(parsed.bucket, parsed.prefix));
      setSuggestionsOpen(mode === "continue");
      setHighlightIndex(-1);
      return true;
    },
    [includeFiles]
  );

  const selectOption = useCallback(
    (optionPathInput: string) => {
      const file = options.some((option) => option.type === "file" && option.pathInput === optionPathInput);
      navigateTo(optionPathInput, file ? "commit" : "continue");
    },
    [navigateTo, options]
  );

  const submitPathInput = useCallback(
    (raw: string) => {
      const action = resolvePathInputEnterAction(raw, suggestions.length);
      if (action === "select-suggestion") {
        selectOption(suggestions[0]);
        return;
      }
      if (action === "navigate") {
        navigateTo(raw, "continue");
        return;
      }
      setSuggestionsOpen(true);
    },
    [navigateTo, selectOption, suggestions]
  );

  const goUp = useCallback(() => {
    initializing.current = false;
    if (context.mode !== "folder") return;
    if (!context.parentPrefix) {
      if (includeFiles) setPathInput("");
      return;
    }
    const parent = parentPrefix(context.parentPrefix);
    setPathInput(formatPathInput(context.bucket, parent));
    setSuggestionsOpen(true);
    setHighlightIndex(-1);
  }, [context, includeFiles]);

  const handlePathKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (!suggestionsOpen && (event.key === "ArrowDown" || event.key === "ArrowUp") && suggestions.length > 0) {
        event.preventDefault();
        setSuggestionsOpen(true);
        setHighlightIndex(event.key === "ArrowDown" ? 0 : suggestions.length - 1);
        return;
      }

      if (!suggestionsOpen || suggestions.length === 0) {
        if (event.key === "Enter") {
          if (isImeComposing(event)) return;
          event.preventDefault();
          submitPathInput(event.currentTarget.value);
        }
        return;
      }

      if (event.key === "ArrowDown") {
        event.preventDefault();
        setHighlightIndex((current) => (current + 1) % suggestions.length);
        return;
      }

      if (event.key === "ArrowUp") {
        event.preventDefault();
        setHighlightIndex((current) => (current <= 0 ? suggestions.length - 1 : current - 1));
        return;
      }

      if (event.key === "Enter") {
        if (isImeComposing(event)) return;
        event.preventDefault();
        if (highlightIndex >= 0 && highlightIndex < suggestions.length) {
          selectOption(suggestions[highlightIndex]);
          return;
        }
        submitPathInput(event.currentTarget.value);
        return;
      }

      if (event.key === "Escape") {
        setSuggestionsOpen(false);
        setHighlightIndex(-1);
      }
    },
    [highlightIndex, selectOption, submitPathInput, suggestions, suggestionsOpen]
  );

  const onPathInputChange = useCallback((value: string) => {
    initializing.current = false;
    setPathInput(value);
    setSuggestionsOpen(true);
    setHighlightIndex(-1);
  }, []);

  return {
    pathInput,
    appendUser,
    setAppendUser,
    highlightIndex,
    suggestionsOpen,
    setSuggestionsOpen,
    context,
    options,
    suggestions,
    browsePath,
    currentPath,
    parsedPathInput,
    isLoading,
    error,
    canGoUp,
    navigateTo,
    selectOption,
    goUp,
    handlePathKeyDown,
    onPathInputChange
  };
}
