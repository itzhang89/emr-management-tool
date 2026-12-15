import { ArrowUp, ChevronRight, Copy, FolderOpen, HardDrive, Pencil, RefreshCw } from "lucide-react";
import { useState, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/i18n";
import { formatModShortcut, isImeComposing } from "@/lib/keyboardShortcut";
import { formatS3Path, parseS3PathInput } from "@/services/s3PathUtils";
import { cn } from "@/lib/utils";

export function S3Breadcrumb({
  bucket,
  prefix,
  editRef,
  onNavigate,
  onBrowse,
  onCopy,
  onRefresh,
  refreshing,
  onUp
}: {
  bucket?: string;
  prefix: string;
  editRef: RefObject<HTMLButtonElement | null>;
  onNavigate: (path: string) => void;
  onBrowse: () => void;
  onCopy: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  onUp: () => void;
}) {
  const t = useT();
  const [input, setInput] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const path = formatS3Path(bucket, prefix) || "s3://";
  const parts = prefix ? prefix.replace(/\/$/, "").split("/") : [];
  const hidden = parts.length > 3 ? parts.length - 2 : 0;
  const editLabel = t("Edit S3 path") + " (" + formatModShortcut("L") + ")";
  function crumb(name: string, index: number) {
    const target = formatS3Path(bucket, index < 0 ? "" : parts.slice(0, index + 1).join("/") + "/");
    return (
      <button
        key={index}
        type="button"
        title={target}
        aria-current={target === path ? "location" : undefined}
        className="h-7 min-w-0 truncate rounded-sm px-1.5 hover:bg-accent aria-current:font-semibold aria-current:text-foreground"
        onClick={() => {
          setExpanded(false);
          if (target !== path) onNavigate(target);
        }}
      >
        {name || "/"}
      </button>
    );
  }
  return (
    <div className="flex h-10 shrink-0 items-center gap-1 border-b px-2 text-table text-muted-foreground [&_svg]:size-4">
      <Button
        variant="ghost"
        size="icon"
        className="size-7 shrink-0"
        title={t("Up")}
        aria-label={t("Up")}
        disabled={!prefix}
        onClick={onUp}
      >
        <ArrowUp />
      </Button>
      {input !== undefined ? (
        <Input
          className="h-7 min-w-0 flex-1 font-mono text-table"
          autoFocus
          aria-label={t("Edit S3 path")}
          value={input}
          onFocus={(e) => e.target.select()}
          onBlur={() => setInput(undefined)}
          onChange={(e) => {
            e.target.setCustomValidity("");
            setInput(e.target.value);
          }}
          onKeyDown={(e) => {
            if (isImeComposing(e)) return;
            if (e.key === "Escape") {
              setInput(undefined);
              requestAnimationFrame(() => editRef.current?.focus());
            }
            if (e.key !== "Enter") return;
            e.preventDefault();
            const parsed = parseS3PathInput(input);
            if (!parsed || parsed.bucket.includes(":")) {
              e.currentTarget.setCustomValidity(t("Enter a valid S3 path."));
              e.currentTarget.reportValidity();
              return;
            }
            setInput(undefined);
            onNavigate(input);
          }}
        />
      ) : (
        <nav aria-label={path} title={path} className="flex min-w-0 flex-1 items-center">
          <Button variant="ghost" size="sm" className="h-7 px-2" onClick={onBrowse}>
            <HardDrive />
            S3
          </Button>
          {bucket && (
            <>
              <ChevronRight className="shrink-0" />
              {crumb(bucket, -1)}
            </>
          )}
          {hidden > 0 && (
            <>
              <ChevronRight className="shrink-0" />
              <Popover open={expanded} onOpenChange={setExpanded}>
                <PopoverTrigger asChild>
                  <Button variant="ghost" size="icon" className="size-7 shrink-0" aria-label={t("Parent folders")}>
                    …
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="workspace-scroll max-h-60 overflow-auto p-1">
                  <div className="flex flex-col text-left text-table [&_button]:text-left">
                    {parts.slice(0, hidden).map(crumb)}
                  </div>
                </PopoverContent>
              </Popover>
            </>
          )}
          {parts.slice(hidden).map((name, i) => (
            <div key={i} className="flex min-w-0 items-center">
              <ChevronRight className="shrink-0" />
              {crumb(name, i + hidden)}
            </div>
          ))}
          <button
            type="button"
            className="flex h-7 min-w-8 flex-1 cursor-text items-center justify-end rounded-sm px-2 opacity-0 hover:bg-muted/50 hover:opacity-100 focus-visible:opacity-100"
            ref={editRef}
            aria-label={t("Edit S3 path")}
            title={editLabel}
            onClick={() => setInput(path)}
          >
            <Pencil aria-hidden/>
          </button>
        </nav>
      )}
      <Button
        variant="ghost"
        size="icon"
        className="size-7"
        aria-label={t("Copy folder path")}
        title={t("Copy folder path")}
        disabled={!bucket}
        onClick={onCopy}
      >
        <Copy />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-7"
        aria-label={t("Refresh")}
        title={t("Refresh")}
        disabled={refreshing}
        onClick={onRefresh}
      >
        <RefreshCw className={cn(refreshing && "motion-safe:animate-spin")} />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-7"
        aria-label={t("Browse S3 path")}
        title={t("Browse S3 path")}
        onClick={onBrowse}
      >
        <FolderOpen />
      </Button>
    </div>
  );
}
