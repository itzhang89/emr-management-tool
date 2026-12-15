import { type ReactNode, useRef, useLayoutEffect, useState } from "react";
import { PanelLeftOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBrowserPane } from "@/hooks/useBrowserPane";
import { useT } from "@/i18n";
import { isFocusSearchKey, isImeComposing } from "@/lib/keyboardShortcut";

export function CatalogWorkspace({
  collapsed,
  expand,
  shortcut,
  catalog,
  children
}: {
  collapsed: boolean;
  expand: () => void;
  shortcut: string;
  catalog: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  const pane = useBrowserPane(true);
  const drag = useRef<number | undefined>(undefined);
  return (
    <div ref={pane.ref} className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
      {collapsed && (
        <Button
          variant="outline"
          size="icon"
          className="mr-2 size-8 shrink-0"
          title={t("Show catalog") + " · " + shortcut}
          aria-label={t("Expand catalog panel")}
          onClick={expand}
        >
          <PanelLeftOpen className="size-4" />
        </Button>
      )}
      <section
        hidden={collapsed}
        style={{ width: pane.width }}
        className="min-h-0 shrink-0 overflow-hidden rounded-[10px] border bg-card"
        onKeyDown={(e) => {
          if (e.defaultPrevented || isImeComposing(e) || !e.currentTarget.contains(e.target as Node)) return;
          const input = e.currentTarget.querySelector("input");
          if (isFocusSearchKey(e)) {
            e.preventDefault();
            input?.focus();
            input?.select();
            return;
          }
          if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
          if (e.key === "Escape") {
            e.preventDefault();
            const action = e.currentTarget.querySelector<HTMLButtonElement>(
              input?.value ? "[data-clear]" : "[data-back]"
            );
            action?.click();
            input?.focus();
            return;
          }
          if (!["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return;
          const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-entry]"));
          if (!rows.length) return;
          const current = rows.indexOf(e.target as HTMLButtonElement);
          if (e.key === "Enter") {
            const target = e.target === input ? rows[0] : rows[current];
            if (target) {
              e.preventDefault();
              target.click();
              if (!target.isConnected) input?.focus();
              else
                requestAnimationFrame(() => {
                  if (!target.isConnected) input?.focus();
                });
            }
            return;
          }
          e.preventDefault();
          const next = rows[Math.max(0, Math.min(rows.length - 1, current + (e.key === "ArrowDown" ? 1 : -1)))];
          next.focus({ preventScroll: true });
          next.scrollIntoView?.({ block: "nearest" });
        }}
      >
        {catalog}
      </section>
      {!collapsed && (
        <div
          role="separator"
          tabIndex={0}
          aria-label={t("Resize catalog")}
          aria-orientation="vertical"
          aria-valuenow={pane.width}
          aria-valuemin={pane.min}
          aria-valuemax={pane.max}
          className="group relative w-2 shrink-0 touch-none cursor-col-resize"
          onDoubleClick={() => pane.resize()}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              pane.resize(pane.width + (e.key === "ArrowRight" ? 16 : -16));
            } else if (e.key === "Enter") pane.resize();
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            drag.current = e.clientX - pane.width;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onLostPointerCapture={() => {
            drag.current = undefined;
          }}
          onPointerMove={(e) => {
            if (drag.current !== undefined && e.currentTarget.hasPointerCapture(e.pointerId))
              pane.resize(e.clientX - drag.current);
          }}
        >
          <div className="absolute inset-y-0 left-1/2 w-px group-hover:bg-primary/60" />
        </div>
      )}
      {children}
    </div>
  );
}

// Preserve both filter and position when returning to a parent level.
export function useCatalogLevel(path: string, loading: boolean) {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const filter = filters[path] ?? "";
  const ref = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const list = ref.current;
    if (!list || loading) return;
    const key = JSON.stringify([path, filter]);
    list.scrollTop = positions.current.get(key) ?? 0;
    const save = () => positions.current.set(key, list.scrollTop);
    list.addEventListener("scroll", save);
    return () => list.removeEventListener("scroll", save);
  }, [path, filter, loading]);
  return { filter, setFilter: (value: string) => setFilters((current) => ({ ...current, [path]: value })), ref };
}
