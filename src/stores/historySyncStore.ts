import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { isTauriRuntime } from "@/lib/tauriRuntime";
import { tauriClient } from "@/services/tauriClient";
import type { HistoryProgress } from "@/types/domain";

export function syncKey(task: HistoryProgress) {
  return JSON.stringify([task.accountId, task.region, task.virtualClusterId]);
}

// Coverage intervals in SQLite are disjoint and merged. Clip them to the visible range.
export function coveragePercent(task: HistoryProgress, since = task.target.start) {
  const { start, end } = task.target;
  const from = Math.max(start, since);
  if (from >= end) return 100;
  const covered = task.coverage.reduce((total, [a, b]) =>
    total + Math.max(0, Math.min(b, end) - Math.max(a, from)), 0);
  return Math.min(100, Math.floor(100 * covered / (end - from)));
}

export const useHistorySyncStore = create<{ tasks: HistoryProgress[] }>(() => ({ tasks: [] }));

export function connectHistorySync(onFailure: (task: HistoryProgress) => void) {
  const revisions = new Map<string, number>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let disposed = false;
  function accept(task: HistoryProgress, live: boolean) {
    const key = syncKey(task);
    // Listener registration precedes the snapshot. A late snapshot must never revive a completed job.
    if (disposed || (revisions.get(key) ?? 0) >= task.revision) return;
    revisions.set(key, task.revision);
    clearTimeout(timers.get(key));
    const visible = useHistorySyncStore.getState().tasks.some((item) =>
      syncKey(item) === key && item.status !== "failed" && item.startedAt === task.startedAt);
    function update(remove = false) {
      useHistorySyncStore.setState(({ tasks }) => {
        const rest = tasks.filter((item) => syncKey(item) !== key);
        return { tasks: remove ? rest : [...rest, task] };
      });
    }
    if (task.status === "complete") {
      update(!visible);
      if (visible) timers.set(key, setTimeout(() => update(true), 1500));
    } else if (task.status === "failed") {
      update();
      if (live) onFailure(task);
    } else {
      const delay = task.startedAt + 800 - Date.now();
      if (visible || delay <= 0) update();
      else timers.set(key, setTimeout(update, delay));
    }
  }
  if (!isTauriRuntime()) return;
  const subscription = listen<HistoryProgress>("job-history-sync-progress", ({ payload }) => accept(payload, true));
  void subscription.then(async () => {
    if (!disposed) (await tauriClient.listHistorySyncProgress()).forEach((task) => accept(task, false));
  }).catch((error) => console.warn("History sync status unavailable", error));
  return () => {
    disposed = true;
    timers.forEach(clearTimeout);
    void subscription.then((stop) => stop()).catch(() => undefined);
    useHistorySyncStore.setState({ tasks: [] });
  };
}
