import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useActiveAwsAccount } from "@/hooks/useAwsSettings";
import { updateSubmission, useSubmissionHistory } from "@/hooks/useEmr";
import { isAwsThrottleError } from "@/services/appErrorMessage";
import { emrService } from "@/services/emrService";
import { AWS_THROTTLE_PAUSE_MS } from "@/services/jobHistoryConstants";
import { isInFlightJobState, submissionInterval } from "@/services/jobRunState";
import type { JobRunSummary } from "@/types/domain";

const MAX_CONCURRENT_CHECKS = 3;

type Track = {
  firstCheck: boolean;
  state: JobRunSummary["state"];
  since: number;
  due: number;
  failures: number;
};

export function useSubmitJobSubmissionHistory(virtualClusterId?: string) {
  const { data: account } = useActiveAwsAccount();
  const accountId = account?.id;
  const region = account?.region;
  const client = useQueryClient();
  const submissionJobs = useSubmissionHistory(virtualClusterId);
  const [delayed, setDelayed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const tracker = useRef<{
    sync: (rows: JobRunSummary[], force?: boolean) => void;
  } | null>(null);

  useEffect(() => {
    setDelayed(false);
    setRefreshing(false);
    if (!accountId || !region || !virtualClusterId) return;

    // One wake-up timer, independent deadlines. A slow job occupies only one slot.
    const cluster = virtualClusterId;
    const tracks = new Map<string, Track>();
    const running = new Set<string>();
    let order: string[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    let paused = document.hidden;
    let throttleUntil = 0;

    function schedule() {
      clearTimeout(timer);
      if (disposed) return;
      setDelayed([...tracks.values()].some((track) => track.failures > 0));
      if (paused || running.size >= MAX_CONCURRENT_CHECKS) return;
      const now = Date.now();
      let next = Infinity;
      // Give new submissions their first check, then serve the oldest deadline first.
      const pending = order.filter((id) => tracks.has(id) && !running.has(id));
      pending.sort((a, b) => {
        const left = tracks.get(a)!;
        const right = tracks.get(b)!;
        return Number(right.firstCheck) - Number(left.firstCheck) || left.due - right.due;
      });
      for (const id of pending) {
        const track = tracks.get(id)!;
        const due = Math.max(track.due, throttleUntil);
        if (due > now) {
          next = Math.min(next, due);
          continue;
        }
        track.firstCheck = false;
        running.add(id);
        void check(id, track);
        if (running.size >= MAX_CONCURRENT_CHECKS) return;
      }
      if (next < Infinity) timer = setTimeout(schedule, next - now);
      if (throttleUntil > now || !running.size) setRefreshing(false);
    }

    async function check(id: string, track: Track) {
      try {
        const job = await emrService.describeJobRun(id, cluster, accountId);
        if (disposed || tracks.get(id) !== track) return;
        const now = Date.now();
        if (job.state !== track.state) {
          track.state = job.state;
          track.since = now;
          void client.invalidateQueries({ queryKey: ["job-runs", accountId] });
        }
        track.failures = 0;
        if (isInFlightJobState(job.state)) {
          track.due = now + submissionInterval(job.state, now - track.since);
        } else {
          tracks.delete(id);
        }
        updateSubmission(client, job);
      } catch (error) {
        if (disposed || tracks.get(id) !== track) return;
        if (isAwsThrottleError(error)) throttleUntil = Date.now() + AWS_THROTTLE_PAUSE_MS;
        track.due = Date.now() + Math.min(60_000, 2_000 * 2 ** track.failures++);
      } finally {
        running.delete(id);
        if (!disposed) schedule();
      }
    }

    function sync(rows: JobRunSummary[], force = false) {
      const active = rows.filter((job) => isInFlightJobState(job.state));
      order = active.map((job) => job.id);
      for (const id of tracks.keys()) if (!order.includes(id)) tracks.delete(id);
      const now = Date.now();
      for (const job of active) {
        const previous = tracks.get(job.id);
        if (previous?.state === job.state) continue;
        const created = Date.parse(job.createdAt);
        const started = Date.parse(job.startedAt ?? job.createdAt);
        const since = job.state === "CANCEL_PENDING" ? now : job.state === "RUNNING" ? started : created;
        const due = job.state === "SUBMITTED" && Number.isFinite(created)
          ? Math.min(now + 1000, created + 1000) : now;
        tracks.set(job.id, {
          firstCheck: true, state: job.state, since: Number.isFinite(since) ? since : now, due, failures: 0
        });
      }
      if (force) refresh();
      else schedule();
    }

    function refresh() {
      for (const [id, track] of tracks) if (!running.has(id)) track.due = 0;
      schedule();
    }
    function pause() {
      paused = true;
      clearTimeout(timer);
    }
    function resume() {
      if (!paused || document.hidden) return;
      paused = false;
      refresh();
    }
    const visibility = () => document.hidden ? pause() : resume();
    tracker.current = { sync };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("blur", pause);
    window.addEventListener("focus", resume);
    return () => {
      disposed = true;
      tracker.current = null;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("blur", pause);
      window.removeEventListener("focus", resume);
    };
  }, [client, accountId, region, virtualClusterId]);

  useEffect(() => {
    tracker.current?.sync(submissionJobs.data ?? []);
  }, [submissionJobs.data, accountId, region, virtualClusterId]);

  async function refresh() {
    const current = tracker.current;
    if (!current) return;
    setRefreshing(true);
    const result = await submissionJobs.refetch();
    if (tracker.current !== current) return;
    current.sync(result.data ?? [], true);
  }

  const trackingCount = submissionJobs.data?.filter((job) => isInFlightJobState(job.state)).length ?? 0;
  return { submissionJobs, trackingCount, delayed, refreshing, refresh };
}
