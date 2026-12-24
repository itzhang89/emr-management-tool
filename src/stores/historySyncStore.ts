import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { isTauriRuntime } from "@/lib/tauriRuntime";
import { tauriClient } from "@/services/tauriClient";
import type { HistoryProgress } from "@/types/domain";

export function syncKey(task: HistoryProgress) {
  return JSON.stringify([task.accountId, task.region, task.virtualClusterId]);
}

// Weight clusters by their initial missing time. Page filters never change a batch.
export function syncPercent(tasks: HistoryProgress[]) {
  let total = 0;
  let remaining = 0;
  for (const { target, coverage, pendingSeconds } of tasks) {
    const covered = coverage.reduce((sum, [a, b]) =>
      sum + Math.max(0, Math.min(b, target.end) - Math.max(a, target.start)), 0);
    total += pendingSeconds;
    remaining += Math.max(0, Math.min(pendingSeconds, target.end - target.start - covered));
  }
  return total === 0 ? 100 : Math.floor(100 * (total - remaining) / total);
}

export const useHistorySyncStore = create<{ tasks: HistoryProgress[] }>(() => ({ tasks: [] }));

export function connectHistorySync() {
  const revisions = new Map<string, number>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let disposed = false;
  function accept(task: HistoryProgress) {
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
    if (task.status === "removed") {
      update(true);
    } else if (task.status === "complete") {
      update(!visible);
      if (visible) timers.set(key, setTimeout(() => update(true), 1500));
    } else if (task.status === "failed") {
      update();
    } else {
      const delay = task.startedAt + 800 - Date.now();
      if (visible || delay <= 0) update();
      else timers.set(key, setTimeout(update, delay));
    }
  }
  if (!isTauriRuntime()) return;
  const subscription = listen<HistoryProgress>("job-history-sync-progress", ({ payload }) => accept(payload));
  void subscription.then(async () => {
    if (!disposed) (await tauriClient.listHistorySyncProgress()).forEach(accept);
  }).catch((error) => console.warn("History sync status unavailable", error));
  return () => {
    disposed = true;
    timers.forEach(clearTimeout);
    void subscription.then((stop) => stop()).catch(() => undefined);
    useHistorySyncStore.setState({ tasks: [] });
  };
}
