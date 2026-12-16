import { render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { aggregateDailyJobCounts } from "@/services/jobRunStats";
import { JobRunTrendChart } from "./JobRunTrendChart";

afterEach(() => { vi.restoreAllMocks(); });

it("scales failures independently and keeps the selected day when toggling either axis", () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 900, 160));
  const now = new Date(2026, 11, 16, 14);
  const data = aggregateDailyJobCounts([], now, 7).map((day, i) => ({
    ...day, success: 2000 + i * 100, failed: i
  }));
  const chart = (series: "both" | "failed" | "success") => (
    <JobRunTrendChart data={data} mode="daily" label="Daily trend" selectedStart={data[2]!.start}
      now={now.getTime()} series={series} onOpen={() => {}} />
  );
  const { container, rerender } = render(chart("both"));
  const ticks = () => Array.from(container.querySelectorAll(".recharts-yAxis-tick-labels text"),
    (tick) => Number(tick.textContent));
  const [left, right] = [ticks().slice(0, 5), ticks().slice(5)];
  expect(Math.max(...left)).toBeGreaterThanOrEqual(2600);
  expect(Math.max(...right)).toBeGreaterThanOrEqual(6);
  expect(Math.max(...right)).toBeLessThan(10);
  for (const series of ["failed", "success"] as const) {
    rerender(chart(series));
    expect(ticks()).toEqual(series === "failed" ? right : left);
    expect(container.querySelector(".recharts-reference-line-line")).toBeInTheDocument();
    expect(container.querySelectorAll(".recharts-cartesian-grid-horizontal line")).toHaveLength(5);
  }
});
