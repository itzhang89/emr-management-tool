import { Copy, Download, Ellipsis, FolderInput, Pencil, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import type { S3ObjectEntry } from "@/types/domain";
import type { S3TransferOperation } from "@/types/s3Transfer";

export interface ObjectActions {
  copy: (entry: S3ObjectEntry) => void;
  download: (entry: S3ObjectEntry) => void;
  rename: (entry: S3ObjectEntry) => void;
  remove: (entry: S3ObjectEntry) => void;
  transfer: (entry: S3ObjectEntry, operation: S3TransferOperation, returnFocus: () => void) => void;
  transferPending: boolean;
  deletePending: boolean;
}
export function S3ObjectActions({
  entry,
  actions,
  row = false,
  dirty
}: {
  entry: S3ObjectEntry;
  actions: ObjectActions;
  row?: boolean;
  dirty: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const file = entry.kind === "file";
  const run = (action: (entry: S3ObjectEntry) => void) => {
    setOpen(false);
    action(entry);
  };
  const transfer = (operation: S3TransferOperation) => {
    setOpen(false);
    actions.transfer(entry, operation, () => trigger.current?.focus());
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          ref={trigger}
          size="icon"
          variant="ghost"
          className={cn(
            "size-7 shrink-0 text-muted-foreground",
            row &&
              "opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
          )}
          aria-label={row ? t("Actions for {name}", { name: entry.key }) : t("More actions")}
          title={t("More actions")}
        >
          <Ellipsis className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="flex w-44 flex-col p-1 [&_button]:h-8 [&_button]:justify-start [&_button]:px-2 [&_button]:text-table [&_svg]:size-4"
        onCloseAutoFocus={(event) => {
          if (document.activeElement?.tagName === "INPUT") event.preventDefault();
        }}
      >
        <Button variant="ghost" onClick={() => run(actions.copy)}>
          <Copy />
          {t("Copy S3 path")}
        </Button>
        {row && (
          <Button variant="ghost" onClick={() => transfer(file ? "copy" : "move")}>
            {file ? <Copy /> : <FolderInput />}
            {t(file ? "Copy to…" : "Move")}
          </Button>
        )}
        {row && !file && (
          <Button variant="ghost" onClick={() => transfer("rename")}>
            <Pencil />
            {t("Rename")}
          </Button>
        )}
        {row && file && (
          <Button variant="ghost" disabled={actions.transferPending} onClick={() => run(actions.download)}>
            <Download />
            {t("Download")}
          </Button>
        )}
        {file && (
          <Button
            variant="ghost"
            disabled={dirty}
            title={dirty ? t("Save changes first") : undefined}
            onClick={() => run(actions.rename)}
          >
            <Pencil />
            {t("Rename")}
          </Button>
        )}
        <div className="my-1 border-t" />
        <Button
          variant="ghost"
          className="text-job-failed hover:text-job-failed"
          disabled={actions.deletePending}
          onClick={() => run(actions.remove)}
        >
          <Trash2 />
          {t("Delete")}
        </Button>
      </PopoverContent>
    </Popover>
  );
}
