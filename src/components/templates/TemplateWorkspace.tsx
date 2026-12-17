import type { ReactNode } from "react";
import { PanelRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { ColumnDivider } from "./WorkspaceControls";

export type WorkspaceLayout = {
  width: number;
  onResize: (width: number) => void;
  expanded: boolean;
  toggle: () => void;
};

export function TemplateWorkspace({
  layout,
  toolbar,
  children,
  footer,
  side,
  hidden
}: {
  layout: WorkspaceLayout;
  toolbar: ReactNode;
  children: ReactNode;
  footer: ReactNode;
  side: ReactNode;
  hidden?: boolean;
}) {
  const t = useT();
  return (
    <div hidden={hidden} className={hidden ? "hidden" : "flex min-h-0 flex-1"}>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card">
        <div className="@container flex h-10 shrink-0 items-center gap-1 border-b px-3 text-table">
          {toolbar}
          <Button
            size="icon"
            variant="ghost"
            className="size-8 shrink-0"
            aria-pressed={layout.expanded}
            aria-label={t("Variables")}
            onClick={layout.toggle}
          >
            <PanelRight className="size-3.5" />
          </Button>
        </div>
        <div className="min-h-0 flex-1">{children}</div>
        {footer}
      </div>
      {layout.expanded && <ColumnDivider width={layout.width} min={280} max={520} onChange={layout.onResize} />}
      <div
        hidden={!layout.expanded}
        className="workspace-scroll shrink-0 space-y-3 overflow-auto rounded-xl border bg-card p-3"
        style={{ width: `min(${layout.width}px, 48%)` }}
      >
        {side}
      </div>
    </div>
  );
}
