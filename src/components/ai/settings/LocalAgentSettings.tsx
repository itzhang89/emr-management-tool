import { useQueryClient, useMutation } from "@tanstack/react-query";
import { tauriClient, type AgentKind } from "@/services/tauriClient";
import { ChevronDown, RefreshCw, ShieldCheck, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { agents, agentNames, useConfigureAgent, useLocalAgent } from "@/hooks/useLocalAgent";
import { useT } from "@/i18n";

export function LocalAgentSettings() {
  return (
    <div className="space-y-3 pb-2">
      {agents.map((kind) => (
        <AgentCard key={kind} kind={kind} />
      ))}
    </div>
  );
}

function AgentCard({ kind }: { kind: AgentKind }) {
  const t = useT();
  const query = useLocalAgent(kind);
  const config = useConfigureAgent(kind);
  const agent = query.data;
  const cache = useQueryClient();
  const paths = useMutation({
    mutationFn: ({ directory, clear = false }: { directory: boolean; clear?: boolean }) =>
      tauriClient.configureClaudePath(directory, clear),
    onMutate: () => cache.cancelQueries({ queryKey: ["local-agent", "claude"] }),
    onSuccess: (data) => cache.setQueryData(["local-agent", "claude"], data)
  });
  const busy = query.isFetching || config.isPending || paths.isPending;
  const error = paths.error?.message || config.error?.message || query.error?.message || agent?.error;
  const status = busy
    ? t("Checking CLI…")
    : error
      ? t("CLI check failed")
      : !agent?.path
        ? t("Not detected")
        : agent.authenticated
          ? t("Authentication detected")
          : agent.version
            ? t("Sign-in required")
            : t("Not checked");
  return (
    <section className="rounded-xl border bg-card text-[13px]">
      <header className="flex items-center gap-2 border-b px-4 py-3">
        <Terminal className="size-4 text-muted-foreground" />
        <h2 className="text-sm font-semibold">{agentNames[kind]}</h2>
        <span className="text-xs text-muted-foreground">{agent?.version}</span>
        <span
          className={`ml-auto text-xs font-medium ${error ? "text-destructive" : agent?.authenticated ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}`}
          role="status"
        >
          {status}
        </span>
        <span className="ml-2 border-l pl-3 text-xs text-muted-foreground">{t("Enable in Chat")}</span>
        <Switch
          aria-label={agentNames[kind] + " · " + t("Enable in Chat")}
          checked={!!agent?.enabled}
          disabled={busy || !agent?.path}
          onCheckedChange={(checked) => config.mutate(checked ? "enable" : "disable")}
        />
      </header>
      <div className="space-y-2 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">{t("Executable")}</span>
          <code className="min-w-24 flex-1 truncate text-xs" title={agent?.path ?? ""}>
            {agent?.path || "—"}
          </code>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => config.mutate("pick")}>
            {t("Choose file")}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => config.mutate("reset")}>
            {t("Auto-detect")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !agent?.path}
            onClick={() => {
              paths.reset();
              config.mutate("test");
            }}
          >
            <RefreshCw className={busy ? "size-3.5 animate-spin" : "size-3.5"} />
            {t("Check status")}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <ShieldCheck className="size-3.5" />
          {t("Read-only EMR diagnosis · logs and matching rules")}
          {agent?.providerHost && <code className="truncate rounded bg-muted px-2 py-1">{agent.providerHost}</code>}
        </div>
        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {t(error)}
          </p>
        ) : (
          agent?.version &&
          !agent.authenticated && (
            <p className="text-xs">
              {t(
                kind === "codex"
                  ? "Run codex login in your terminal."
                  : "Configure Claude Code authentication in the CLI."
              )}
            </p>
          )
        )}
      </div>
      {kind === "claude" && (
        <details className="group border-t px-4">
          <summary className="flex cursor-pointer list-none items-center justify-between py-3 font-medium [&::-webkit-details-marker]:hidden">
            {t("Authentication and configuration (optional)")}
            <ChevronDown className="size-4 text-muted-foreground group-open:rotate-180" />
          </summary>
          <div className="space-y-2 pb-3">
            {(["directory", "settings"] as const).map((key) => {
              const directory = key === "directory";
              const value = agent?.claudePaths?.[key];
              return (
                <div key={key} className="flex items-center gap-2">
                  <span className="w-32 text-muted-foreground">
                    {t(directory ? "CLI config folder" : "Settings JSON")}
                  </span>
                  <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-2 py-1.5 text-xs" title={value ?? ""}>
                    {value || (directory ? "CLAUDE_CONFIG_DIR · ~/.claude" : t("Use CLI settings"))}
                  </code>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => paths.mutate({ directory })}>
                    {t(directory ? "Choose folder" : "Choose file")}
                  </Button>
                  {value && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => paths.mutate({ directory, clear: true })}
                    >
                      {t("Reset")}
                    </Button>
                  )}
                </div>
              );
            })}
            <p className="text-xs leading-5 text-muted-foreground">
              {t(
                "For DeepSeek and compatible providers, set ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN together in settings.json under env. A separate JSON with credentials replaces user settings. Only paths are saved here."
              )}
            </p>
          </div>
        </details>
      )}
      <p className="border-t px-4 py-3 text-xs leading-5 text-muted-foreground">
        {kind === "claude"
          ? t("Claude Code uses its own API key or cloud provider. Messages and redacted evidence go to its model.")
          : t(
              "Codex uses its own login. Messages and redacted tool results go to the model. Select Codex in Chat or set it as the assistant default."
            )}
      </p>
    </section>
  );
}
