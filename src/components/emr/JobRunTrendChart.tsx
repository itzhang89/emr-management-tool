import { memo } from "react";
import { Bar, BarChart, type BarShapeProps, CartesianGrid, Cell, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { useLocale, useT } from "@/i18n";
import { cn } from "@/lib/utils";
import type { DailyJobCount, DashboardView, HourlyJobCount } from "@/services/jobRunStats";

const dailyKeys = ["success", "failed"] as const;
const hourlyKeys = ["success", "active", "cancelled", "failed"] as const;
type Bucket = DailyJobCount | HourlyJobCount;
const dailyAxis = { success: 0, failed: 1 } as const;

// Both scales share four grid intervals, with whole job counts even for rare failures.
function dailyScale(data: Bucket[], key: keyof typeof dailyAxis) {
  const peak = Math.max(1, ...data.map((row) => row[key]));
  const interval = Math.ceil(peak / 4);
  const unit = 10 ** Math.floor(Math.log10(interval));
  const step = Math.ceil(interval / unit) * unit;
  return { domain: [0, step * 4], ticks: [0, step, step * 2, step * 3, step * 4] };
}

export const JobRunTrendChart = memo(function JobRunTrendChart({
  data, mode, label, selectedStart, onSelect, onOpen, now, series = "both"
}: {
  data: DailyJobCount[] | HourlyJobCount[];
  mode: "hourly" | "daily";
  label: string;
  selectedStart?: number;
  onSelect?: (start: number) => void;
  onOpen: (start: number) => void;
  now: number;
  series?: DashboardView["series"];
}) {
  const t = useT();
  const locale = useLocale();
  const hourly = mode === "hourly";
  const date = new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric" });
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const config = {
    success: { label: t("Succeeded"), color: "var(--color-job-success)" },
    failed: { label: t("Failed"), color: "var(--color-destructive)" },
    active: { label: t("Running"), color: "var(--color-job-running)" },
    cancelled: { label: t("Cancellations"), color: "var(--color-muted-foreground)" }
  } satisfies ChartConfig;
  const compact = new Intl.NumberFormat(locale, { notation: "compact" });
  const formatCount = (value: number) => value >= 10000 ? compact.format(value) : String(value);
  const last = data.length - 1;
  const visible = dailyKeys.filter((key) => series === "both" || key === series);
  const gridAxis = !hourly && series === "failed" ? dailyAxis.failed : dailyAxis.success;
  const empty = !data.some((row) => "total" in row ? row.total : row.success + row.failed);
  const Chart = hourly ? BarChart : LineChart;
  const hint = hourly ? t("Double-click an hour to view all runs") : t("Click to select a day · Double-click to view all runs");
  const dayStep = data.length === 7 ? 1 : data.length === 15 ? 2 : 5;
  const ticks = data.filter(({ start }, index) => index === 0 || index === last ||
    (hourly ? new Date(start).getHours() % 4 === 0 : index % dayStep === 0));
  const currentIndex = data.findIndex((row) => "end" in row && row.start <= now && now < row.end);
  function hourBackground({ index, x, y, width, height }: BarShapeProps) {
    return index === currentIndex
      ? <rect x={x} y={y} width={width} height={height} rx={3} fill="var(--color-job-running)" opacity={0.09} />
      : <g />;
  }
  function tick(start: number) {
    if (!hourly) return start === data[last]?.start ? t("Today") : date.format(start);
    return new Date(start).getHours() === 0 ? date.format(start) : time.format(start);
  }

  function tooltip(row: Bucket) {
    const current = "end" in row ? row.start <= now && now < row.end : row.start === data[last]?.start;
    const total = row.success + row.failed;
    return (
      <div className="min-w-44 rounded-lg border bg-popover px-3 py-2 text-xs tabular-nums text-popover-foreground shadow-sm">
        <div className="mb-1 font-medium">
          {date.format(row.start)} {"end" in row && `${time.format(row.start)}–${time.format(Math.min(row.end, now))}`}
          {current && <span className="ml-2 text-muted-foreground">{t("In progress")}</span>}
        </div>
        {"total" in row && <div className="mb-1">{t("{count} runs", { count: row.total })}</div>}
        {("total" in row ? hourlyKeys : visible).map((key) => (
          <div className="flex items-center gap-2 leading-5" key={key}>
            <span className="size-2 rounded-full" style={{ backgroundColor: config[key].color }} />
            <span className="text-muted-foreground">{config[key].label}</span>
            <span className="ml-auto">{key === "success" || key === "failed" ? row[key] : "total" in row && row[key]}</span>
          </div>
        ))}
        <div className="mt-1 flex justify-between border-t pt-1">
          {t("Success rate")}<span>{total ? `${(100 * row.success / total).toFixed(2)}%` : "—"}</span>
        </div>
      </div>
    );
  }

  return (
    <div className={cn("relative flex min-w-0 flex-1 select-none flex-col", hourly ? "min-h-54" : "min-h-44")}>
      <ChartContainer config={config} className="min-h-0 flex-1 aspect-auto w-full cursor-pointer">
        <Chart<Bucket>
          throttledEvents={[]}
          accessibilityLayer
          aria-label={`${label} · ${hint}`}
          data={data}
          margin={{ top: 8, right: hourly ? 18 : 0, bottom: 0, left: 0 }}
          onClick={({ activeLabel }) => {
            if (activeLabel != null) onSelect?.(Number(activeLabel));
          }}
          onDoubleClick={({ activeLabel }) => {
            if (activeLabel != null) onOpen(Number(activeLabel));
          }}
        >
          <CartesianGrid yAxisId={gridAxis} vertical={false} />
          <XAxis dataKey="start" tickFormatter={tick} ticks={ticks.map(({ start }) => start)}
            axisLine={false} tickLine={false} tickMargin={6} interval="preserveStartEnd" minTickGap={10} height={24} />
          {hourly ? (
            <YAxis tickLine={false} axisLine={false} width={38} allowDecimals={false}
              domain={[0, (max: number) => Math.max(1, max)]} tickCount={4} tickFormatter={formatCount} />
          ) : dailyKeys.map((key) => (
            <YAxis key={key} yAxisId={dailyAxis[key]} orientation={key === "success" ? "left" : "right"}
              {...dailyScale(data, key)} tickFormatter={formatCount} interval={0}
              tick={visible.includes(key) && { style: { fill: key === "success" ? config.success.color : "var(--color-job-failed)" } }}
              tickLine={false} axisLine={false} width={48} allowDecimals={false} />
          ))}
          <ChartTooltip isAnimationActive={false} cursor={hourly ? { fillOpacity: 0.6 } : { strokeDasharray: "3 3" }}
            content={({ active, payload }) => {
              const row = payload?.[0]?.payload as Bucket | undefined;
              return active && row && row.start <= now ? tooltip(row) : null;
            }} />
          {selectedStart != null && <ReferenceLine yAxisId={gridAxis} x={selectedStart} stroke="var(--color-primary)" strokeDasharray="3 3" />}
          {hourly ? hourlyKeys.map((key) => (
            <Bar key={key} dataKey={key} stackId="runs" maxBarSize={18}
              background={key === "success" ? hourBackground : false} fill={config[key].color} isAnimationActive={false}>
              {(data as HourlyJobCount[]).map((row) => {
                const current = row.start <= now && now < row.end;
                const top = hourlyKeys.filter((item) => row[item] > 0).at(-1);
                return <Cell key={row.start} fillOpacity={current ? 0.65 : 1} radius={top === key ? 3 : 0} />;
              })}
            </Bar>
          )) : visible.map((key) => (
            <Line key={key} yAxisId={dailyAxis[key]} dataKey={(row: DailyJobCount) => row.start === data[last]?.start ? null : row[key]}
              type="monotone" stroke={config[key].color} strokeWidth={2} isAnimationActive={false}
              dot={data.length === 7 ? { r: 2.5, fill: config[key].color } : false}
              activeDot={{ r: 4, stroke: "var(--color-card)" }} />
          ))}
          {!hourly && visible.map((key) => (
            <Line key={`today-${key}`} yAxisId={dailyAxis[key]} dataKey={(row: DailyJobCount) => row.start >= data[last - 1]!.start ? row[key] : null}
              stroke={config[key].color} strokeWidth={2} strokeDasharray="4 4" isAnimationActive={false}
              dot={false} activeDot={{ r: 4, stroke: "var(--color-card)" }} />
          ))}
        </Chart>
      </ChartContainer>
      {empty && (
        <p className="pointer-events-none absolute inset-0 grid place-items-center px-8 pb-5 text-center text-xs text-muted-foreground">
          {hourly ? t("No runs in this range.") : t("No completed or failed runs in this range.")}
        </p>
      )}
      <p className="shrink-0 text-right text-xs leading-5 text-muted-foreground">{hint}</p>
    </div>
  );
});
