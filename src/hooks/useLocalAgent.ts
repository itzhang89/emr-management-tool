import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { tauriClient, type LocalAgentStatus } from "@/services/tauriClient";

const key = ["local-agent", "codex"] as const;
const prefix = "agent:codex:";

export function codexId(model = "", effort = "") {
  return prefix + model + ":" + effort;
}

export function parseCodex(id?: string | null) {
  if (!id?.startsWith(prefix)) return null;
  const [model, effort] = id.slice(prefix.length).split(":");
  return { model, effort };
}

export function useLocalAgent() {
  const query = useQuery({
    queryKey: key,
    queryFn: () => tauriClient.localAgentStatus(),
    retry: false,
    staleTime: Infinity
  });
  const agent = query.data;
  return { ...query, ready: !!(agent?.enabled && agent.authenticated && !agent.error) };
}

export function useConfigureAgent() {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (action: "enable" | "disable" | "pick" | "reset" | "test") =>
      action === "test"
        ? tauriClient.localAgentStatus(true)
        : tauriClient.configureLocalAgent(action === "enable", action === "pick", action === "reset"),
    onMutate: () => cache.cancelQueries({ queryKey: key }),
    onSuccess: (status: LocalAgentStatus) => cache.setQueryData(key, status)
  });
}
