import { differenceInCalendarDays, endOfDay, format, isSameDay, startOfDay } from "date-fns";
import { ArrowRight, ChevronDown, Clock } from "lucide-react";
import { useState } from "react";
import { zhCN } from "react-day-picker/locale";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useLocale, useT } from "@/i18n";
import { cn } from "@/lib/utils";
import type { JobState } from "@/types/domain";

const quickStatuses = [
  { value: "all", label: "All" },
  { value: "active", label: "Running" },
  { value: "failed", label: "Failed" },
  { value: "completed", label: "Succeeded" }
] as const;
export const activeStates: readonly JobState[] = ["PENDING", "SUBMITTED", "RUNNING"];

export type HistoryStatus = typeof quickStatuses[number]["value"];

export function historyFilterStates(status: HistoryStatus): readonly JobState[] | undefined {
  switch (status) {
    case "all": return undefined;
    case "active": return activeStates;
    case "failed": return ["FAILED"];
    case "completed": return ["COMPLETED"];
  }
}

export function JobHistoryStatusFilter({ status, counts, onChange }: {
  status: HistoryStatus;
  counts?: { active: number; failed: number };
  onChange: (status: HistoryStatus) => void;
}) {
  const t = useT();
  return (
    <div className="flex h-9 shrink-0 items-center gap-0.5 rounded-md border p-0.5 text-xs" role="group" aria-label={t("Job state")}>
      {quickStatuses.map(({ value, label }) => (
        <Button
          key={value}
          type="button"
          variant="ghost"
          size="sm"
          className={cn(
            "h-7 gap-1 px-1.5 text-table font-medium text-slate-600",
            status === value && "bg-primary/10 text-job-running hover:bg-primary/10 hover:text-job-running"
          )}
          aria-label={t(label)}
          aria-description={counts && (value === "active" || value === "failed") ? String(counts[value]) : undefined}
          aria-pressed={status === value}
          onClick={() => onChange(value)}
        >
          {t(label)}
          {(value === "active" || value === "failed") && (
            <span className="flex w-9 justify-center">
              {counts && (
                <span title={String(counts[value])} className={cn(
                  "min-w-5 rounded-md px-0.5 text-center text-[11px] font-semibold tabular-nums leading-4",
                  counts[value] >= 10000 && "text-[10px]",
                  value === "active" ? "bg-blue-100 text-job-running" : "bg-red-100 text-job-failed"
                )}>
                  {counts[value]}
                </span>
              )}
            </span>
          )}
        </Button>
      ))}
    </div>
  );
}

const presets = [
  { hours: 24, label: "Last 24 hours" },
  { hours: 168, label: "Last 7 days" },
  { hours: 720, label: "Last 30 days" }
] as const;
export type HistoryTimeRange = { hours: typeof presets[number]["hours"] } | { from: string; to?: string; hourly?: boolean };

type FilterProps = {
  range: HistoryTimeRange;
  onChange: (range: HistoryTimeRange) => void;
};

function dateLabel(from: Date, to: Date, pattern: string) {
  if (isSameDay(from, to)) return format(from, pattern);
  return `${format(from, pattern)}-${format(to, pattern)}`;
}

export function JobHistoryTimeFilter({ range, onChange }: FilterProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  let label: string;
  let title: string | undefined;
  if ("hours" in range) {
    label = t(presets.find(({ hours }) => hours === range.hours)!.label);
  } else if (range.to) {
    const from = new Date(range.from);
    const to = new Date(range.to);
    if (range.hourly) {
      const end = new Date(to.getTime() + 1);
      const offset = from.getTimezoneOffset() !== end.getTimezoneOffset() ? " xxx" : "";
      title = `${format(from, "yyyy/MM/dd HH:mm" + offset)} – ${format(end, (isSameDay(from, end) ? "HH:mm" : "MM/dd HH:mm") + offset)}`;
    } else {
      title = dateLabel(from, to, "yyyy/MM/dd");
    }
    label = range.hourly ? format(from, "MM/dd HH:mm") : dateLabel(from, to, "MM/dd");
  } else {
    const from = new Date(range.from);
    title = t("Since {date}", { date: format(from, "yyyy-MM-dd") });
    label = t("Since {date}", { date: format(from, "MM/dd") });
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" title={title}
          className="shrink-0 gap-1 px-2 text-xs tabular-nums"
          aria-label={t("Creation time: {range}", { range: title ?? label })}>
          <Clock className="size-4 shrink-0" aria-hidden="true" />
          <span className="grid text-center before:invisible before:[grid-area:1/1] before:content-['12/01-12/15']">
            <span className="[grid-area:1/1]">{label}</span>
          </span>
          <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[336px] rounded-lg p-3">
        <HistoryCalendar range={range} onChange={(next) => {
          onChange(next);
          setOpen(false);
        }} />
      </PopoverContent>
    </Popover>
  );
}

type Endpoint = "from" | "to";
type Dates = { from?: Date; to?: Date };

function orderedDates(first: Date, second: Date) {
  return first <= second ? { from: first, to: second } : { from: second, to: first };
}

function HistoryCalendar({ range, onChange }: FilterProps) {
  const t = useT();
  const locale = useLocale();
  const today = startOfDay(new Date());
  const [dates, setDates] = useState<Dates>(() => "from" in range ? {
    from: startOfDay(new Date(range.from)),
    to: range.to ? startOfDay(new Date(range.to)) : today
  } : {});
  const [month, setMonth] = useState(dates.to ?? today);
  const [editing, setEditing] = useState<Endpoint>();
  const [hover, setHover] = useState<Date>();
  const anchor = editing === "from" ? dates.to : editing === "to" ? dates.from : undefined;
  const preview = anchor && hover ? orderedDates(anchor, hover) : undefined;
  const shown = preview ?? dates;
  const first = shown.from ?? shown.to;
  const count = shown.from && shown.to ? differenceInCalendarDays(shown.to, shown.from) + 1 : 0;

  function apply(first: Date, second: Date) {
    const { from, to } = orderedDates(first, second);
    onChange({ from: startOfDay(from).toISOString(), to: endOfDay(to).toISOString() });
  }

  function selectDay(day: Date) {
    if (anchor) {
      apply(anchor, day);
      return;
    }
    const endpoint = editing ?? "from";
    setDates({ [endpoint]: day });
    setEditing(endpoint === "from" ? "to" : "from");
    setHover(undefined);
  }

  function dateField(endpoint: Endpoint, label: string) {
    const date = dates[endpoint];
    const active = editing === endpoint || (!editing && !dates.from && endpoint === "from");
    return (
      <Button type="button" variant="outline" aria-pressed={active}
        className={cn("h-13 flex-1 flex-col items-start gap-0.5 bg-card px-3 text-table tabular-nums",
          active && "border-primary bg-primary/5 hover:bg-primary/5")}
        onClick={() => {
          setEditing(endpoint);
          setMonth(date ?? month);
          setHover(undefined);
        }}>
        <span className={cn("text-xs font-normal text-muted-foreground", active && "text-job-running")}>{label}</span>
        <span>{date ? format(date, "yyyy-MM-dd") : "—"}</span>
      </Button>
    );
  }

  let hint = editing === "to" ? t("Select an end date") : t("Select a start date");
  if (preview || (!editing && count)) {
    hint = count === 1 ? t("1 day selected") : t("{count} days selected", { count });
  }

  return (
    <>
      <div className="grid grid-cols-3 rounded-md bg-muted p-0.5">
        {presets.map(({ hours, label }) => {
          const active = "hours" in range && range.hours === hours && !dates.from && !dates.to;
          return (
            <Button key={hours} type="button" variant="ghost" size="sm" aria-pressed={active}
              className={cn("h-8 px-1 text-xs", active && "bg-primary/10 text-job-running hover:bg-primary/10 hover:text-job-running")}
              onClick={() => onChange({ hours })}>
              {t(label)}
            </Button>
          );
        })}
      </div>
      <div className="my-3 flex items-center gap-2">
        {dateField("from", t("Start date"))}
        <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />
        {dateField("to", t("End date"))}
      </div>
      <Calendar
        mode="range"
        fixedWeeks
        month={month}
        onMonthChange={setMonth}
        endMonth={today}
        disabled={{ after: today }}
        navLayout="around"
        weekStartsOn={1}
        locale={locale === "zh" ? zhCN : undefined}
        selected={first ? { from: first, to: shown.to ?? first } : undefined}
        onSelect={(_, day) => selectDay(day)}
        onDayMouseEnter={(day, modifiers) => {
          if (anchor && !modifiers.disabled) setHover(day);
        }}
        onDayMouseLeave={() => setHover(undefined)}
        className={cn("history-calendar mx-auto w-fit border-0 p-0 text-table tabular-nums", preview && "is-preview")}
      />
      <div className="mt-2 flex items-center justify-between border-t pt-2 text-xs text-muted-foreground">
        <span role="status">{hint}</span>
        <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs text-job-running"
          onClick={() => apply(today, today)}>{t("Today")}</Button>
      </div>
    </>
  );
}
