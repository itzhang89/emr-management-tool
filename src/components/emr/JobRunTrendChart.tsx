import { Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { useLocale, useT } from "@/i18n";
import { cn } from "@/lib/utils";
import type { DailyJobCount, HourlyJobCount } from "@/services/jobRunStats";

const completedColor = "color-mix(in oklab, var(--color-muted-foreground) 74%, var(--color-primary) 26%)";
const failedColor = "var(--color-destructive)";

export function JobRunLegend() {
  const t = useT();
  return (
    <div className="flex items-center gap-3 text-xs text-muted-foreground">
      {[[t("Completed"), completedColor], [t("Failed"), failedColor]].map(([label, color]) => (
        <span key={label} className="flex items-center gap-1.5">
          <span aria-hidden className="size-2 rounded-xs" style={{ backgroundColor: color }} />
          {label}
        </span>
      ))}
    </div>
  );
}

export function JobRunTrendChart({
  data,
  mode,
  label,
  selectedStart,
  onSelect,
  loading
}: {
  data: DailyJobCount[] | HourlyJobCount[];
  mode: "hourly" | "daily";
  label: string;
  selectedStart?: number;
  onSelect?: (start: number) => void;
  loading: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const hourly = mode === "hourly";
  const ticks = new Intl.DateTimeFormat(locale, hourly
    ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }
    : { month: "numeric", day: "numeric" });
  const tooltipDate = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    ...(hourly && { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
  });
  const config = {
    success: { label: t("Completed"), color: completedColor },
    failed: { label: t("Failed"), color: failedColor }
  } satisfies ChartConfig;
  const empty = !data.some(({ success, failed }) => success > 0 || failed > 0);
  const max = Math.max(1, ...data.map(({ success, failed }) => success + failed));

  return (
    <div className={cn("relative min-w-0", hourly ? "h-54" : "h-44")}>
      <ChartContainer config={config} className="aspect-auto h-full w-full">
        <BarChart<DailyJobCount | HourlyJobCount>
          accessibilityLayer
          aria-label={label}
          data={data}
          margin={{ top: 6, right: 8, bottom: 0, left: 0 }}
          maxBarSize={hourly ? 14 : 30}
          onClick={onSelect && ((state) => {
            if (state.activeLabel != null) onSelect(Number(state.activeLabel));
          })}
        >
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="start"
            tickFormatter={(start: number) => ticks.format(start)}
            axisLine={false}
            tickLine={false}
            tickMargin={7}
            interval="preserveStartEnd"
            minTickGap={hourly ? 28 : 22}
            height={23}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={38}
            allowDecimals={false}
            domain={[0, max > 1 ? "auto" : 1]}
            tickCount={4}
            tickFormatter={(value: number) => value >= 10000
              ? new Intl.NumberFormat(locale, { notation: "compact" }).format(value)
              : String(value)}
          />
          <ChartTooltip
            isAnimationActive={false}
            content={<ChartTooltipContent labelFormatter={(_, payload) => {
              const bucket = payload[0]?.payload as DailyJobCount | HourlyJobCount | undefined;
              if (!bucket) return null;
              return "end" in bucket
                ? `${tooltipDate.format(bucket.start)} – ${tooltipDate.format(bucket.end)}`
                : tooltipDate.format(bucket.start);
            }} />}
          />
          {(["success", "failed"] as const).map((key) => (
            <Bar
              key={key}
              dataKey={key}
              stackId="runs"
              fill={`var(--color-${key})`}
              isAnimationActive={false}
              cursor={onSelect ? "pointer" : undefined}
            >
              {selectedStart != null && data.map(({ start }) => (
                <Cell key={start} fillOpacity={start === selectedStart ? 1 : 0.55} />
              ))}
            </Bar>
          ))}
        </BarChart>
      </ChartContainer>
      {empty && (
        <p className="pointer-events-none absolute inset-0 grid place-items-center px-8 pb-5 text-center text-xs text-muted-foreground">
          {loading ? t("Syncing…") : t("No completed or failed runs in this range.")}
        </p>
      )}
    </div>
  );
}
