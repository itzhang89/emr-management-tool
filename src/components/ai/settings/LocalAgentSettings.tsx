import { RefreshCw, ShieldCheck, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useConfigureAgent, useLocalAgent } from "@/hooks/useLocalAgent";
import { useT } from "@/i18n";

export function LocalAgentSettings() {
  const t = useT();
  const query = useLocalAgent();
  const config = useConfigureAgent();
  const agent = query.data;
  const busy = query.isFetching || config.isPending;
  const error = config.error?.message || query.error?.message || agent?.error;
  const status = busy
    ? t("Checking CLI…")
    : error
      ? t("Unavailable")
      : !agent?.path
        ? t("Not detected")
        : agent.authenticated
          ? t("Signed in")
          : agent.version
            ? t("Sign-in required")
            : t("Not checked");
  return (
    <section className="rounded-xl border bg-card text-[13px]">
      <header className="flex items-center gap-2 border-b px-4 py-3">
        <Terminal className="size-4 text-muted-foreground" />
        <h2 className="text-sm font-semibold">Codex CLI</h2>
        <span className="text-xs text-muted-foreground">{agent?.version}</span>
        <span className="ml-auto text-xs text-muted-foreground">{t("Enable in Chat")}</span>
        <Switch
          aria-label={t("Enable in Chat")}
          checked={!!agent?.enabled}
          disabled={busy || !agent?.path}
          onCheckedChange={(checked) => config.mutate(checked ? "enable" : "disable")}
        />
      </header>
      <div className="grid grid-cols-[96px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 p-4">
        <span className="text-muted-foreground">{t("Executable")}</span>
        <code className="truncate text-xs" title={agent?.path ?? ""}>
          {agent?.path || "—"}
        </code>
        <div className="flex justify-end gap-1">
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => config.mutate("reset")}>
            {t("Auto-detect")}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => config.mutate("pick")}>
            {t("Choose file")}
          </Button>
        </div>
        <span className="text-muted-foreground">{t("CLI login")}</span>
        <span
          className={error ? "text-destructive" : agent?.authenticated ? "text-emerald-700" : "text-muted-foreground"}
        >
          {status}
        </span>
        <Button
          size="sm"
          variant="outline"
          className="justify-self-end"
          disabled={busy || !agent?.path}
          onClick={() => config.mutate("test")}
        >
          <RefreshCw className={busy ? "size-3.5 animate-spin" : "size-3.5"} />
          {t("Check connection")}
        </Button>
        {error && (
          <p role="alert" className="col-start-2 col-span-2 text-xs text-destructive">
            {t(error)}
          </p>
        )}
        {agent?.version && !agent.authenticated && (
          <p className="col-start-2 col-span-2">{t("Run codex login in your terminal.")}</p>
        )}
        <span className="text-muted-foreground">{t("Access")}</span>
        <span className="col-span-2 flex items-center gap-1.5">
          <ShieldCheck className="size-4 text-primary" />
          {t("Read-only EMR diagnosis · logs and matching rules")}
        </span>
      </div>
      <p className="border-t px-4 py-3 text-xs leading-5 text-muted-foreground">
        {t(
          "Codex uses its own login. Messages and redacted tool results go to the model. Select Codex in Chat or set it as the assistant default."
        )}
      </p>
    </section>
  );
}
