import { ArrowUp, File, Folder, FolderOpen } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useS3IamUsername } from "@/hooks/useS3";
import { useS3PathPicker } from "@/hooks/useS3PathPicker";
import { useT } from "@/i18n";
import { formatAppError } from "@/services/appErrorMessage";
import { cn } from "@/lib/utils";
import { resolveAthenaOutputLocation } from "@/services/athenaOutputPath";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";

export function S3PathPicker({
  id,
  label,
  value,
  onChange,
  placeholder,
  compact = false
}: {
  id?: string;
  label?: string;
  value: string;
  onChange: (path: string) => void;
  placeholder?: string;
  compact?: boolean;
}) {
  const t = useT();
  const [dialogOpen, setDialogOpen] = useState(false);
  // Resolved in the body rather than as a default parameter: the default needs
  // the translator, which is only available after the hook call.
  const resolvedPlaceholder = placeholder ?? t("s3://bucket/prefix/");

  const dialog = (
    <S3PathPickerDialog
      open={dialogOpen}
      onOpenChange={setDialogOpen}
      initialPath={value}
      onSelect={(path) => {
        onChange(path);
        setDialogOpen(false);
      }}
    />
  );

  if (compact) {
    return (
      <>
        <Input
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={resolvedPlaceholder}
          className="min-w-[180px] flex-1 font-mono text-sm"
          title={value}
        />
        <Button type="button" variant="outline" size="icon" onClick={() => setDialogOpen(true)} aria-label={t("Browse S3")}>
          <FolderOpen className="size-4" />
        </Button>
        {dialog}
      </>
    );
  }

  return (
    <div className="space-y-1.5">
      {label ? <Label htmlFor={id}>{label}</Label> : null}
      <div className="flex gap-2">
        <Input
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={resolvedPlaceholder}
          className="font-mono text-sm"
        />
        <Button type="button" variant="outline" onClick={() => setDialogOpen(true)}>
          <FolderOpen data-icon="inline-start" />
          {t("Browse")}
        </Button>
      </div>
      {dialog}
    </div>
  );
}

export function S3PathPickerDialog({
  open,
  onOpenChange,
  initialPath,
  onSelect,
  appendAwsUsername,
  onAppendAwsUsernameChange,
  selectFile = false
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialPath: string;
  onSelect: (path: string) => void;
  appendAwsUsername?: boolean;
  onAppendAwsUsernameChange?: (value: boolean) => void;
  selectFile?: boolean;
}) {
  const t = useT();
  const picker = useS3PathPicker({ open, initialPath, appendAwsUsername, includeFiles: selectFile });
  const iamUsername = useS3IamUsername(open && Boolean(onAppendAwsUsernameChange) && picker.appendUser);
  const awsUsername = iamUsername.isFetching || iamUsername.error ? undefined : iamUsername.data;
  const effectivePath = resolveAthenaOutputLocation(picker.currentPath, awsUsername, picker.appendUser);
  const usernameUnavailable = picker.appendUser && !awsUsername;

  const hasFile = !!picker.parsedPathInput?.prefix && !picker.parsedPathInput.prefix.endsWith("/");
  const confirmSelection = () => {
    if (selectFile && !hasFile) return;
    if (!picker.parsedPathInput?.bucket) {
      toast.error("Select an S3 bucket first.");
      return;
    }
    if (onAppendAwsUsernameChange && picker.appendUser !== appendAwsUsername) {
      onAppendAwsUsernameChange(picker.appendUser);
    }
    onSelect(picker.currentPath);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg overflow-hidden">
        <DialogHeader>
          <DialogTitle>{t(selectFile ? "Select S3 file" : "Select S3 path")}</DialogTitle>
          <DialogDescription>{t(selectFile ? "Browse buckets and folders to choose a file." : "Browse buckets and folders, or type a path directly.")}</DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-3 overflow-hidden">
          <div className="relative flex min-w-0 gap-2 overflow-hidden">
            <Input
              value={picker.pathInput}
              onChange={(event) => picker.onPathInputChange(event.target.value)}
              onFocus={() => picker.setSuggestionsOpen(true)}
              onBlur={() => {
                window.setTimeout(() => picker.setSuggestionsOpen(false), 150);
              }}
              onKeyDown={picker.handlePathKeyDown}
              placeholder={t("bucket/folder/")}
              className="min-w-0 flex-1 font-mono text-sm"
              autoComplete="off"
            />
            <Button
              type="button"
              variant="outline"
              className="shrink-0"
              onClick={() => picker.navigateTo(picker.pathInput, "commit")}
            >
              {t("Go")}
            </Button>
            {picker.suggestionsOpen && picker.suggestions.length > 0 ? (
              <ul
                className="absolute top-full z-50 mt-1 w-full overflow-hidden rounded-md border bg-popover shadow-md"
                role="listbox"
              >
                {picker.suggestions.map((suggestion, index) => (
                  <li key={suggestion}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={index === picker.highlightIndex}
                      className={cn(
                        "block w-full px-3 py-2 text-left font-mono text-sm hover:bg-accent",
                        index === picker.highlightIndex && "bg-accent"
                      )}
                      onMouseDown={(event) => {
                        event.preventDefault();
                        picker.selectOption(suggestion);
                      }}
                    >
                      {suggestion}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <div className="rounded-md border">
            <div className="flex min-w-0 items-center justify-between gap-2 border-b px-3 py-2">
              <p className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground" title={picker.browsePath}>
                {picker.browsePath}
              </p>
              <Button type="button" variant="ghost" size="sm" disabled={!picker.canGoUp} onClick={picker.goUp}>
                <ArrowUp data-icon="inline-start" />
                {t("Up")}
              </Button>
            </div>
            <div className="workspace-scroll max-h-64 overflow-auto p-2">
              {picker.isLoading ? (
                <p className="px-2 py-1 text-sm text-muted-foreground">{t("Loading...")}</p>
              ) : null}
              {picker.error ? (
                <p className="px-2 py-1 text-sm text-destructive">
                  {formatAppError(picker.error, "Failed to load S3 objects.")}
                </p>
              ) : null}
              {picker.options.map((item) => (
                <button
                  key={item.pathInput}
                  type="button"
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                  onClick={() => picker.selectOption(item.pathInput)}
                >
                  {item.type === "file" ? <File className="size-4 shrink-0 text-muted-foreground" /> : <Folder className="size-4 shrink-0 text-muted-foreground" />}
                  <span className="truncate font-mono text-xs">{item.label}</span>
                </button>
              ))}
              {picker.options.length === 0 && !picker.isLoading ? (
                <p className="px-2 py-1 text-sm text-muted-foreground">
                  {picker.context.mode === "bucket"
                    ? t("No matching buckets.")
                    : t(selectFile ? "No matching files or folders." : "No matching folders under this prefix.")}
                </p>
              ) : null}
            </div>
          </div>

          {onAppendAwsUsernameChange ? (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={picker.appendUser}
                onCheckedChange={(checked) => picker.setAppendUser(checked === true)}
              />
              {t("Append AWS username")}
            </label>
          ) : null}

          {onAppendAwsUsernameChange ? (
            <p className="overflow-hidden text-xs text-muted-foreground" aria-live="polite">
              {t("Athena results path:")}{" "}
              <span className="block truncate font-mono text-foreground" title={effectivePath || undefined}>
                {usernameUnavailable
                  ? !iamUsername.isFetching && iamUsername.error
                    ? formatAppError(iamUsername.error, "Failed to resolve the AWS username.")
                    : t("Resolving AWS username…")
                  : effectivePath || "—"}
              </span>
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button type="button" disabled={selectFile && !hasFile} onClick={confirmSelection}>
            {t("Use path")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
