import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { tauriClient, type AgentKind, type LocalAgentStatus } from "@/services/tauriClient";

export const agents = ["codex", "claude"] as const;
export const agentNames = { codex: "Codex CLI", claude: "Claude Code" };

export function agentId(kind: AgentKind, model = "", effort = "") {
  return ["agent", kind, model, effort].join(":");
}

export function parseAgent(id?: string | null) {
  const [type, kind, model, effort] = id?.split(":") ?? [];
  if (type !== "agent" || (kind !== "codex" && kind !== "claude")) return null;
  return { kind, model, effort } as const;
}

export function useLocalAgents() {
  const codex = useLocalAgent("codex");
  const claude = useLocalAgent("claude");
  return { codex, claude };
}

export function useLocalAgent(kind: AgentKind) {
  const key = ["local-agent", kind];
  const query = useQuery({
    queryKey: key,
    queryFn: () => tauriClient.localAgentStatus(kind),
    retry: false,
    staleTime: Infinity
  });
  const agent = query.data;
  return { ...query, ready: !!(agent?.enabled && agent.authenticated && !agent.error) };
}

export function useConfigureAgent(kind: AgentKind) {
  const key = ["local-agent", kind];
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (action: "enable" | "disable" | "pick" | "reset" | "test") =>
      action === "test"
        ? tauriClient.localAgentStatus(kind, true)
        : tauriClient.configureLocalAgent(kind, action === "enable", action === "pick", action === "reset"),
    onMutate: () => cache.cancelQueries({ queryKey: key }),
    onSuccess: (status: LocalAgentStatus) => cache.setQueryData(key, status)
  });
}
