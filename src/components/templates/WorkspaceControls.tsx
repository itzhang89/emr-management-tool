import { Ellipsis, Search } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/i18n";

export function TemplateSearch({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  const t = useT();
  return (
    <div className="relative w-80 max-w-full">
      <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
      <Input
        type="search"
        className="h-9 pl-9"
        placeholder={t("Search templates")}
        aria-label={t("Search templates")}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

export function TemplateActions({ name, children }: { name: string; children: ReactNode }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="size-8" aria-label={t("More actions for {name}", { name })}>
          <Ellipsis className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="flex w-fit min-w-44 flex-col p-1 [&_button]:h-8 [&_button]:w-full [&_button]:justify-start [&_button]:px-3 [&_button]:text-table [&_svg]:size-4"
        onClick={(event) => {
          if ((event.target as Element).closest("button")) setOpen(false);
        }}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

export function ColumnDivider({
  width,
  min,
  max,
  onChange
}: {
  width: number;
  min: number;
  max: number;
  onChange: (width: number) => void;
}) {
  const t = useT();
  const resize = (next: number) => onChange(Math.min(max, Math.max(min, next)));
  return (
    <div
      role="separator"
      aria-label={t("Resize side panel")}
      aria-orientation="vertical"
      tabIndex={0}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      className="mx-1 flex w-2 shrink-0 cursor-col-resize touch-none items-center justify-center rounded hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring"
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          const parent = event.currentTarget.parentElement!;
          resize(parent.getBoundingClientRect().right - event.clientX - parseFloat(getComputedStyle(parent).paddingRight) - 8);
        }
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        resize(width + (event.key === "ArrowLeft" ? 20 : -20));
      }}
    >
      <span className="h-10 w-1 rounded-full bg-border" />
    </div>
  );
}
