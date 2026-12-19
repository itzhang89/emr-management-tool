import { workspaceTools } from "@/hooks/useWorkspaces";
import { useActiveAwsAccount } from "@/hooks/useAwsSettings";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { tauriClient } from "@/services/tauriClient";
import { EMR_ASSISTANT } from "@/services/aiAnalyzeJob";
import { toolCategory, toolCategoryLabels, toolLabels, toolPolicyLabel } from "@/components/ai/toolPresentation";

export function ToolPermissions({
  assistantId,
  value,
  onChange
}: {
  assistantId?: string;
  value: string[] | null;
  onChange: (tools: string[] | null) => void;
}) {
  const t = useT();
  const { data: account } = useActiveAwsAccount();
  const [search, setSearch] = useState("");
  const tools = useQuery({
    queryKey: ["mcp-tools", account?.id, account?.region],
    queryFn: () => tauriClient.listMcpTools(),
    staleTime: 10000
  });
  const available = [
    ...(tools.data ?? []),
    ...Object.entries(workspaceTools).map(([name, description]) => ({ name, description, category: "workspace" }))
  ];
  // The built-in EMR assistant is always limited to the active account,
  // including installations with an older, customized permission list.
  const visible = (name: string) => assistantId !== EMR_ASSISTANT || name !== "list_accounts";
  const names = available.map((x) => x.name).filter(visible);
  const selected = value?.filter(visible) ?? names;
  const groups = { ...toolCategoryLabels, missing: "Unavailable" };
  const labels = Object.fromEntries(Object.entries(toolLabels).map(([key, label]) => [key, t(label)]));
  function toggle(keys: string[], checked: boolean) {
    onChange(checked ? [...new Set([...selected, ...keys])] : selected.filter((n) => !keys.includes(n)));
  }
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 text-[13px]">
      <div className="flex items-center gap-2">
        <Switch
          id="restrict-tools"
          checked={value !== null}
          disabled={!value && !names.length}
          onCheckedChange={(v) => onChange(v ? names : null)}
        />
        <label htmlFor="restrict-tools">{t("Restrict which tools this assistant may use")}</label>
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="ml-auto h-8 w-56"
          placeholder={t("Search tools")}
        />
        <span className="text-xs text-muted-foreground">{value === null ? t("All") : selected.length}</span>
      </div>
      <div className="workspace-scroll min-h-0 flex-1 overflow-y-auto rounded-lg border">
        {tools.isLoading ? (
          <p className="p-3">{t("Loading tools…")}</p>
        ) : tools.isError ? (
          <Button variant="ghost" onClick={() => tools.refetch()}>
            {t("Retry")}
          </Button>
        ) : (
          !names.length && <p className="p-3">{t("No tools advertised yet.")}</p>
        )}
        {Object.entries(groups).map(([key, label]) => {
          const title = t(label);
          const rows = [...new Set([...names, ...selected])].filter((name) => {
            const tool = available.find((x) => x.name === name);
            return (
              key === toolCategory(tool) &&
              [name, labels[name], title, tool?.description]
                .join(" ")
                .toLowerCase()
                .includes(search.trim().toLowerCase())
            );
          });
          if (!rows.length) return null;
          return (
            <details key={key} open>
              <summary className="cursor-pointer bg-muted/60 px-3 py-1.5 font-medium">
                {title} · {rows.length}
                {value && (
                  <button
                    className="float-right text-xs text-primary"
                    onClick={(e) => {
                      e.preventDefault();
                      toggle(rows, !rows.every((n) => selected.includes(n)));
                    }}
                  >
                    {rows.every((n) => selected.includes(n)) ? t("Clear") : t("Select all")}
                  </button>
                )}
              </summary>
              {rows.map((n) => (
                <div
                  key={n}
                  className="flex min-h-9 items-center gap-3 border-t px-3"
                  title={available.find((x) => x.name === n)?.description ?? n}
                >
                  <Checkbox
                    aria-label={n}
                    disabled={!value}
                    checked={selected.includes(n)}
                    onCheckedChange={(v) => toggle([n], v === true)}
                  />
                  <span>{labels[n]}</span>
                  <code className="min-w-0 truncate text-xs text-muted-foreground">{n}</code>
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                    {n === "propose_rerun_job"
                      ? t("Requires approval")
                      : key === "dbhub" || n === "execute_athena_sql"
                        ? t("SQL policy")
                        : key === "missing"
                          ? "—"
                          : t("Read only")}
                  </span>
                </div>
              ))}
            </details>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        {t("Approved rules can allow automatic reruns. SQL tools use their connection policies.")}
      </p>
    </div>
  );
}
