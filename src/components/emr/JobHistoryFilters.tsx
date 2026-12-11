import { format } from "date-fns";
import { ChevronDown, Clock } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/i18n";
import type { JobState } from "@/types/domain";

const quickStatuses = [
  { value: "all", label: "All" },
  { value: "active", label: "Running" },
  { value: "failed", label: "Failed" },
  { value: "completed", label: "Succeeded" }
] as const;
const activeStates: readonly JobState[] = ["PENDING", "SUBMITTED", "RUNNING"];

export type HistoryStatus = typeof quickStatuses[number]["value"];

export function historyFilterStates(status: HistoryStatus): readonly JobState[] | undefined {
  switch (status) {
    case "all": return undefined;
    case "active": return activeStates;
    case "failed": return ["FAILED"];
    case "completed": return ["COMPLETED"];
  }
}

export function JobHistoryStatusFilter({ status, onChange }: { status: HistoryStatus; onChange: (status: HistoryStatus) => void }) {
  const t = useT();
  return (
    <div className="flex h-9 shrink-0 items-center gap-0.5 rounded-md border p-0.5 text-xs" role="group" aria-label={t("Job state")}>
      {quickStatuses.map(({ value, label }) => (
        <Button
          key={value}
          type="button"
          variant={status === value ? "default" : "ghost"}
          size="sm"
          className="h-7 px-1.5 text-xs"
          aria-pressed={status === value}
          onClick={() => onChange(value)}
        >
          {t(label)}
        </Button>
      ))}
    </div>
  );
}

const presets = [
  { hours: 1, label: "Last hour" },
  { hours: 6, label: "Last 6 hours" },
  { hours: 24, label: "Last 24 hours" },
  { hours: 168, label: "Last 7 days" }
] as const;
export type HistoryTimeRange = { hours: typeof presets[number]["hours"] } | { from: string; to: string };

function dateTimeInputValue(value: string): string {
  return format(new Date(value), "yyyy-MM-dd'T'HH:mm:ss.SSS");
}

export function JobHistoryTimeFilter({ range, onChange }: { range: HistoryTimeRange; onChange: (range: HistoryTimeRange) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [editingCustom, setEditingCustom] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const preset = "hours" in range ? presets.find(({ hours }) => hours === range.hours) : undefined;
  const label = t(preset?.label ?? "Custom range");
  const invalidRange = Boolean(from && to && Date.parse(from) >= Date.parse(to));

  function updateRange(start: string, end: string) {
    setFrom(start);
    setTo(end);
    if (Date.parse(start) < Date.parse(end)) onChange({ from: start, to: end });
  }

  return (
    <Popover open={open} onOpenChange={(next) => {
      setOpen(next);
      if (next) {
        setEditingCustom("from" in range);
        setFrom("from" in range ? dateTimeInputValue(range.from) : "");
        setTo("to" in range ? dateTimeInputValue(range.to) : "");
      }
    }}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="shrink-0 gap-1 px-2 text-xs" aria-label={t("Creation time: {range}", { range: label })}>
          <Clock className="size-4" aria-hidden="true" />
          <span className="text-xs">{label}</span>
          <ChevronDown className="size-3.5" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-2">
        {presets.map(({ hours, label: text }) => (
          <Button
            key={hours}
            type="button"
            variant={preset?.hours === hours ? "secondary" : "ghost"}
            size="sm"
            className="w-full justify-start"
            onClick={() => { onChange({ hours }); setOpen(false); }}
          >
            {t(text)}
          </Button>
        ))}
        <Button type="button" variant={editingCustom ? "secondary" : "ghost"} size="sm" className="w-full justify-start" onClick={() => setEditingCustom(true)}>
          {t("Custom range")}
        </Button>
        {editingCustom ? (
          <div className="space-y-2 border-t p-2 text-sm">
            <label className="block">
              {t("From")}
              <Input type="datetime-local" value={from} onChange={(event) => updateRange(event.target.value, to)} />
            </label>
            <label className="block">
              {t("To")}
              <Input type="datetime-local" value={to} onChange={(event) => updateRange(from, event.target.value)} />
            </label>
            {invalidRange ? <p role="alert" className="text-destructive">{t("End time must be after start time.")}</p> : null}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
