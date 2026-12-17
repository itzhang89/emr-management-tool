import { useEffect, useMemo } from "react";
import { toast } from "sonner";
import { useActiveAwsAccount } from "@/hooks/useAwsSettings";
import { useVirtualClusters } from "@/hooks/useEmr";
import { useT } from "@/i18n";
import { useSessionStore } from "@/stores/sessionStore";
import type { VirtualCluster } from "@/types/domain";

function remembered(scope?: string) {
  try {
    return scope ? localStorage.getItem(scope) ?? undefined : undefined;
  } catch {
    return undefined;
  }
}

function runningClusters(clusters: VirtualCluster[]) {
  const time = (cluster: VirtualCluster) => Date.parse(cluster.createdAt) || 0;
  return clusters.filter((cluster) => cluster.state === "RUNNING")
    .sort((a, b) => time(b) - time(a) || a.id.localeCompare(b.id));
}

export function useClusterSelection({ persist = true } = {}) {
  const t = useT();
  const account = useActiveAwsAccount().data;
  const query = useVirtualClusters();
  const scope = account && `emr.cluster:${account.id}:${account.region}`;
  const sessionId = useSessionStore((state) => state.selectedVirtualClusterId);
  const sessionScope = useSessionStore((state) => state.virtualClusterScope);
  const setSelection = useSessionStore((state) => state.setSelectedVirtualClusterId);
  const running = useMemo(() => runningClusters(query.data?.clusters ?? []), [query.data]);
  // Rerun and deep-link intents are unscoped. Never let a stale intent
  // displace a valid saved choice for this account and region.
  const preferred = !sessionScope || sessionScope === scope ? sessionId : undefined;
  const saved = useMemo(() => sessionScope === scope ? undefined : remembered(scope), [scope, sessionScope]);
  const find = (id?: string) => running.find((cluster) => cluster.id === id);
  const current = !scope || query.error ? undefined : find(preferred) ?? find(saved) ?? running[0];

  useEffect(() => {
    if (!persist || !scope || !current) return;
    if (current.id !== preferred || sessionScope !== scope) {
      setSelection(current.id, scope);
    }
    if ((preferred ?? saved) && (preferred ?? saved) !== current.id) {
      toast.success(t("Previous cluster unavailable. Selected {name}.", { name: current.name }), { id: scope });
    }
    try {
      if (remembered(scope) !== current.id) localStorage.setItem(scope, current.id);
    } catch {
      // Session selection still works when persistent storage is unavailable.
    }
  }, [persist, scope, current, preferred, saved, sessionScope, setSelection, t]);

  function select(id: string) {
    if (!query.error && find(id)) setSelection(id, scope);
  }

  return { account, query, running, current, select };
}
