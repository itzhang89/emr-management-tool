import { useActiveAwsAccount } from "@/hooks/useAwsSettings";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Copy, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

import { useT } from "@/i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { tauriClient } from "@/services/tauriClient";
import type { McpStatus, McpToolInfo } from "@/types/domain";

const DEFAULT_MCP_PORT = 5175;

// --- Per-agent MCP config generation -------------------------------------

type AgentTool = {
  id: string;
  label: string;
  file: string;
  note: string;
  lang: "bash" | "json" | "toml";
  build: (endpointUrl: string) => string;
};

const SERVER_KEY = "emr-eks";

function claudeCodeConfig(endpointUrl: string): string {
  return `claude mcp add --transport http ${SERVER_KEY} ${endpointUrl}`;
}

function mcpJsonConfig(endpointUrl: string): string {
  return JSON.stringify({ mcpServers: { [SERVER_KEY]: { type: "http", url: endpointUrl } } }, null, 2);
}

function cursorConfig(endpointUrl: string): string {
  return JSON.stringify({ mcpServers: { [SERVER_KEY]: { url: endpointUrl } } }, null, 2);
}

function codexConfig(endpointUrl: string): string {
  return [`[mcp_servers.${SERVER_KEY}]`, `url = "${endpointUrl}"`].join("\n");
}

const AGENTS: AgentTool[] = [
  {
    id: "claude-code",
    label: "Claude Code",
    file: "Terminal command (writes to ~/.claude.json)",
    note: "Registers the server with the Claude Code CLI. Run once, then restart any open sessions.",
    lang: "bash",
    build: claudeCodeConfig
  },
  {
    id: "cursor",
    label: "Cursor",
    file: "~/.cursor/mcp.json (or .cursor/mcp.json per-project)",
    note: "Add under mcpServers, then reload Cursor.",
    lang: "json",
    build: cursorConfig
  },
  {
    id: "codex",
    label: "Codex",
    file: "~/.codex/config.toml",
    note: "Codex uses TOML. Add this table, then restart Codex.",
    lang: "toml",
    build: codexConfig
  },
  {
    id: "pi",
    label: "pi",
    file: "~/.config/pi/mcp.json",
    note: "pi reads standard MCP JSON. Add under mcpServers.",
    lang: "json",
    build: mcpJsonConfig
  },
  {
    id: "opencode",
    label: "OpenCode",
    file: "~/.config/opencode/mcp.json",
    note: "Standard MCP JSON format. Add under mcpServers.",
    lang: "json",
    build: mcpJsonConfig
  }
];

/**
 * The Streamable HTTP endpoint external agents connect to. The Chat tab does
 * not need this — it talks to the same tools in-process — so this panel is only
 * about letting other tools in.
 */
export function McpServerPanel({ onAudit }: { onAudit?: () => void }) {
  const t = useT();
  const { data: account } = useActiveAwsAccount();
  const queryClient = useQueryClient();
  const [port, setPort] = useState(String(DEFAULT_MCP_PORT));
  const valid = Number.isInteger(+port) && +port >= 1024 && +port <= 65535;
  const [expanded, expand] = useState(false);
  const [activeAgent, setActiveAgent] = useState(AGENTS[0].id);

  const {
    data: status,
    isLoading,
    isError,
    refetch
  } = useQuery({
    queryKey: ["mcp-status"],
    queryFn: () => tauriClient.mcpStatus(),
    refetchInterval: (query) => {
      const current = query.state.data;
      if (!current) return 1000;
      if (current.running) return 2000;
      return false;
    }
  });

  const {
    data: tools = [],
    isLoading: toolsLoading,
    isError: toolsError,
    refetch: reloadTools
  } = useQuery({
    queryKey: ["mcp-tools", account?.id, account?.region],
    queryFn: () => tauriClient.listMcpTools(),
    enabled: expanded,
    refetchInterval: 5_000
  });

  const builtinTools = useMemo(() => tools.filter((tool) => !tool.isDbhub), [tools]);
  const dbhubTools = useMemo(() => tools.filter((tool) => tool.isDbhub), [tools]);

  const isRunning = status?.running ?? false;
  const mcpPort = status?.mcpPort ?? +port;
  const endpointUrl = (isRunning ? status?.endpointUrl : undefined) ?? `http://127.0.0.1:${mcpPort}/mcp`;

  const startMcp = useMutation({
    mutationFn: () => tauriClient.mcpStart({ port: +port }),
    onSuccess: (result: McpStatus) => {
      queryClient.setQueryData(["mcp-status"], result);
      toast.success(t("MCP server started on port {port}", { port: result.mcpPort ?? +port }));
    },
    onError: (err: Error) => {
      void refetch();
      toast.error(err.message || "Failed to start MCP server");
    }
  });

  const stopMcp = useMutation({
    mutationFn: () => tauriClient.mcpStop(),
    onSuccess: () => {
      queryClient.setQueryData(["mcp-status"], { running: false } as McpStatus);
      toast.success(t("MCP server stopped"));
    },
    onError: (err: Error) => {
      toast.error(err.message || "Failed to stop MCP server");
    }
  });

  const busy = startMcp.isPending || stopMcp.isPending;

  const handleToggle = useCallback(
    (checked: boolean) => {
      if (checked) {
        startMcp.mutate();
      } else {
        stopMcp.mutate();
      }
    },
    [startMcp, stopMcp]
  );

  useEffect(() => {
    if (isRunning && status?.mcpPort) setPort(String(status.mcpPort));
  }, [isRunning, status?.mcpPort]);

  const agent = AGENTS.find((a) => a.id === activeAgent) ?? AGENTS[0];
  const agentConfig = useMemo(() => agent.build(endpointUrl), [agent, endpointUrl]);

  const copyConfig = useCallback(() => {
    navigator.clipboard.writeText(agentConfig).then(
      () => toast.success(t("{name} config copied", { name: agent.label })),
      () => toast.error("Failed to copy to clipboard")
    );
  }, [agentConfig, agent.label, t]);

  const copyEndpoint = useCallback(() => {
    navigator.clipboard.writeText(endpointUrl).then(
      () => toast.success(t("Copied to clipboard")),
      () => toast.error("Failed to copy")
    );
  }, [endpointUrl, t]);

  return (
    <div className="min-w-0 space-y-3 text-[13px]">
      <Card className="rounded-xl p-4 shadow-none">
        <header className="flex items-center gap-3 border-b pb-3">
          <h2 className="mr-auto text-sm font-semibold">{t("MCP Server")}</h2>
          {onAudit && (
            <Button size="sm" className="h-8 text-[13px]" variant="ghost" onClick={onAudit}>
              {t("Audit")}
            </Button>
          )}
          <Label htmlFor="mcp-toggle" className="text-xs">
            {isError ? t("Unavailable") : isLoading ? t("Loading…") : isRunning ? t("Running") : t("Stopped")}
          </Label>
          <Switch
            id="mcp-toggle"
            checked={isRunning}
            onCheckedChange={handleToggle}
            disabled={busy || isLoading || isError || (!isRunning && !valid)}
          />
        </header>
        {isError && (
          <Button variant="outline" onClick={() => refetch()}>
            {t("Retry")}
          </Button>
        )}
        <div className="grid grid-cols-[110px_1fr] items-center gap-3 pt-3">
          <Label className="text-[13px]" htmlFor="mcp-port">
            {t("MCP Port")}
          </Label>
          <div className="flex items-center gap-2">
            <Input
              id="mcp-port"
              className="h-8 w-28 font-mono"
              type="number"
              min={1024}
              max={65535}
              value={port}
              disabled={busy || isLoading}
              onChange={(e) => setPort(e.target.value)}
            />
            {!valid ? (
              <span className="text-xs text-destructive">1024 – 65535</span>
            ) : (
              isRunning &&
              +port !== mcpPort && (
                <Button
                  size="sm"
                  className="h-8 text-[13px]"
                  variant="outline"
                  disabled={busy}
                  onClick={() => startMcp.mutate()}
                >
                  {t("Restart with new port")}
                </Button>
              )
            )}
          </div>
          <span>{t("Endpoint")}</span>
          <div className="flex items-center gap-2">
            <code className="truncate text-xs">{!valid && !isRunning ? "—" : endpointUrl}</code>
            <Button
              size="icon"
              aria-label={t("Copy")}
              disabled={!isRunning && !valid}
              variant="ghost"
              className="size-7"
              onClick={copyEndpoint}
            >
              <Copy className="size-4 shrink-0 stroke-[1.75]" />
            </Button>
          </div>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {t("Local clients only. Chat works even when the MCP server is stopped.")}
        </p>
      </Card>
      <Card className="rounded-xl p-4 shadow-none">
        <h3 className="mb-3 text-sm font-semibold">{t("Configure Your AI Assistant")}</h3>
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {AGENTS.map((a) => (
              <Button
                key={a.id}
                type="button"
                size="sm"
                variant="ghost"
                aria-pressed={activeAgent === a.id}
                className="aria-pressed:bg-primary/10 aria-pressed:text-primary"
                onClick={() => setActiveAgent(a.id)}
              >
                {a.label}
              </Button>
            ))}
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <Label className="block">{agent.lang === "bash" ? t("Command") : t("Configuration")}</Label>
                <p className="truncate font-mono text-xs text-muted-foreground">{agent.file}</p>
              </div>
              <Button variant="ghost" size="sm" onClick={copyConfig} className="shrink-0">
                <Copy className="mr-2 size-3" />
                {t("Copy")}
              </Button>
            </div>
            <Textarea
              readOnly
              value={agentConfig}
              aria-label={t("Configuration")}
              className="workspace-scroll h-32 resize-none bg-muted/50 font-mono text-xs"
            />
            <p className="text-xs text-muted-foreground">{t(agent.note)}</p>
          </div>
        </div>
      </Card>
      <details onToggle={(e) => expand(e.currentTarget.open)} className="rounded-xl border bg-card p-4">
        <summary className="cursor-pointer text-sm font-medium">{t("Available tools")}</summary>
        <div className="mt-3 space-y-3">
          {toolsError ? (
            <Button variant="outline" onClick={() => reloadTools()}>
              {t("Retry")}
            </Button>
          ) : toolsLoading && tools.length === 0 ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" />
              {t("Loading tools…")}
            </div>
          ) : (
            <>
              <ToolGroup title={t("Built-in")} tools={builtinTools} />
              <ToolGroup
                title={t("DBHub (active account)")}
                empty={t("No AI-enabled connections. Turn on Enabled for AI on a DBHub connection card.")}
                tools={dbhubTools}
              />
            </>
          )}
        </div>
      </details>
      <details className="rounded-xl border bg-card p-4">
        <summary className="cursor-pointer text-sm font-medium">{t("Security")}</summary>
        <p className="mt-2 text-muted-foreground">
          {t("The MCP server listens on {address} only — it is not accessible from any other device on your network.", {
            address: "127.0.0.1"
          })}
        </p>
        <p className="mt-2 text-muted-foreground">
          {t("Review enabled DBHub connections and masking rules before connecting an external client.")}
        </p>
      </details>

      {busy && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" />
          {startMcp.isPending ? t("Starting MCP server...") : t("Stopping MCP server...")}
        </div>
      )}
    </div>
  );
}

function ToolGroup({ title, tools, empty }: { title: string; tools: McpToolInfo[]; empty?: string }) {
  const t = useT();
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <Label>{t(title)}</Label>
        <Badge variant="secondary">{tools.length}</Badge>
      </div>
      {tools.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(empty ?? "None.")}</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {tools.map((tool) => (
            <li key={tool.name} className="space-y-1 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <code className="text-sm font-medium">{tool.name}</code>
                <Badge variant={tool.enabled ? "default" : "outline"}>
                  {tool.enabled ? t("enabled") : t("disabled")}
                </Badge>
              </div>
              {tool.description ? <p className="text-xs text-muted-foreground">{tool.description}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
