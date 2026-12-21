import { Copy, Download, Ellipsis, FolderInput, Link2, Pencil, Trash2 } from "lucide-react";
import { useRef, type ReactElement } from "react";
import { DropdownMenu } from "radix-ui";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu";
import { useOverlayFocus } from "@/components/ui/overlayKeyboard";
import { isMacPlatform } from "@/lib/keyboardShortcut";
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

const menuStyle = "z-50 w-48 rounded-md border bg-popover p-1 text-popover-foreground shadow-md";
const itemStyle = "flex h-[30px] cursor-default select-none items-center gap-2 rounded-sm px-2 text-table outline-none data-[highlighted]:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:size-[15px] [&_svg]:text-muted-foreground";

type ActionProps = {
  entry: S3ObjectEntry;
  actions: ObjectActions;
  dirty: boolean;
};

function ActionItems({ entry, actions, dirty, context, returnFocus }: ActionProps & {
  context?: boolean;
  returnFocus: () => void;
}) {
  const t = useT();
  const Item = context ? ContextMenuItem : DropdownMenu.Item;
  const file = entry.kind === "file";
  const transfer = (operation: S3TransferOperation) => actions.transfer(entry, operation, returnFocus);
  return (
    <>
      <Item className={itemStyle} onSelect={() => actions.copy(entry)}>
        <Link2 />{t("Copy S3 path")}
      </Item>
      {file && (
        <Item className={itemStyle} disabled={actions.transferPending} onSelect={() => actions.download(entry)}>
          <Download />{t("Download")}
        </Item>
      )}
      <div role="separator" className="my-1 h-px bg-border" />
      <Item className={itemStyle} onSelect={() => transfer(file ? "copy" : "move")}>
        {file ? <Copy /> : <FolderInput />}{t(file ? "Copy to…" : "Move to…")}
      </Item>
      <Item className={itemStyle} disabled={file && dirty} title={dirty ? t("Save changes first") : undefined}
        onSelect={() => file ? actions.rename(entry) : transfer("rename")}>
        <Pencil />{t(file ? "Rename" : "Rename…")}
        <kbd aria-hidden className="ml-auto font-sans text-xs text-muted-foreground">F2</kbd>
      </Item>
      <div role="separator" className="my-1 h-px bg-border" />
      <Item disabled={actions.deletePending} onSelect={() => actions.remove(entry)}
        className={cn(itemStyle, "text-destructive focus:text-destructive data-[highlighted]:bg-destructive/10 [&_svg]:text-destructive")}>
        <Trash2 />{t("Delete")}
        <kbd aria-hidden className="ml-auto font-sans text-xs opacity-80">{isMacPlatform() ? "⌫" : "Del"}</kbd>
      </Item>
    </>
  );
}

function preserveEditorFocus(event: Event) {
  if (document.activeElement?.closest("input, [role=dialog]")) event.preventDefault();
}

export function S3RowMenu({ children, ...props }: ActionProps & { children: ReactElement }) {
  const row = useRef<HTMLDivElement>(null);
  return (
    <ContextMenu modal={false}>
      <ContextMenuTrigger asChild ref={row}>{children}</ContextMenuTrigger>
      <ContextMenuContent className={menuStyle} onCloseAutoFocus={preserveEditorFocus}>
        <ActionItems {...props} context returnFocus={() => row.current?.querySelector("button")?.focus()} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function S3ObjectActions({ row, ...props }: ActionProps & { row?: boolean }) {
  const t = useT();
  const trigger = useRef<HTMLButtonElement>(null);
  const focus = useOverlayFocus({ onCloseAutoFocus: preserveEditorFocus });
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <Button ref={trigger} size="icon" variant="ghost"
          className={cn(
            "size-7 shrink-0 text-muted-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground",
            row && "opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
          )}
          aria-label={row ? t("Actions for {name}", { name: props.entry.key }) : t("More actions")}
          title={t("More actions")}
        >
          <Ellipsis className="size-4" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} collisionPadding={8} className={menuStyle} {...focus}>
          <ActionItems {...props} returnFocus={() => trigger.current?.focus()} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
