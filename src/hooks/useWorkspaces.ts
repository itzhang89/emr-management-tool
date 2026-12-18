import { useQuery } from "@tanstack/react-query";
import { tauriClient } from "@/services/tauriClient";
import type { ChatSession } from "@/types/domain";

export const workspaceTools = {
  list_workspaces: "List workspaces",
  list_workspace_files: "List workspace folder",
  find_workspace_files: "Find workspace files",
  search_workspace: "Search file contents",
  read_workspace_file: "Read file excerpt"
};

export type WorkspaceAccount = { id: string; region: string; name?: string };
export const workspaceKey = (a: WorkspaceAccount) => ["workspaces", a.id, a.region] as const;
export function useWorkspaces(account: WorkspaceAccount) {
  return useQuery({
    queryKey: workspaceKey(account),
    queryFn: () => tauriClient.workspaces(account.id, account.region),
    retry: false
  });
}
export function selectedWorkspaces(
  session: ChatSession | null,
  enabled: string[],
  draft?: string[] | null,
  defaults: string[] = []
) {
  const override = draft === undefined ? session?.workspaceIds : draft;
  // Legacy conversations without an account must opt in before using its folders.
  const unbound = session && !session.scopeAccount && !session.job && draft === undefined;
  const ids = override ?? (unbound ? [] : defaults);
  return enabled.filter((id) => ids.includes(id));
}
