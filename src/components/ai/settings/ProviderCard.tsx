import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Plug, LoaderCircle } from "lucide-react";
import { useT } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Choice } from "../Controls";
import { ApiKeysDialog } from "./ApiKeysDialog";
import { CustomHeadersDialog } from "./CustomHeadersDialog";
import { useTestLlmProvider, useUpdateLlmProvider } from "@/hooks/useLlmConfig";
import { LLM_PROTOCOLS, defaultBaseUrl } from "@/services/llmProtocols";
import { isImeComposing } from "@/lib/keyboardShortcut";
import type { LlmProvider, LlmProtocol } from "@/types/domain";

export function ProviderCard({ provider: p, onDirty }: { provider: LlmProvider; onDirty: (dirty: boolean) => void }) {
  const t = useT();
  const update = useUpdateLlmProvider(),
    test = useTestLlmProvider();
  const [keys, showKeys] = useState(false),
    [headers, showHeaders] = useState(false);
  const [draft, edit] = useState<Pick<LlmProvider, "protocol" | "baseUrl">>();
  const { protocol, baseUrl } = draft ?? p;
  const dirty = protocol !== p.protocol || baseUrl.trim() !== p.baseUrl;
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
  const usable = p.apiKeys.filter((k) => k.status !== "unhealthy").length;
  const ready = !!p.baseUrl && p.apiKeys.length > 0;
  function save() {
    if (!dirty || update.isPending) return;
    update.mutate(
      {
        id: p.id,
        ...(protocol !== p.protocol ? { protocol } : {}),
        ...(baseUrl.trim() !== p.baseUrl ? { baseUrl: baseUrl.trim() } : {})
      },
      {
        onSuccess: () => {
          edit(undefined);
          test.reset();
          toast.success(t("{name} saved", { name: p.name }));
        },
        onError: (e) => toast.error(String(e))
      }
    );
  }
  return (
    <section
      className="rounded-xl border bg-card text-[13px]"
      onKeyDown={(e) => {
        if (isImeComposing(e) || !e.currentTarget.contains(e.target as Node)) return;
        if (e.key === "Escape") edit(undefined);
        if ((e.metaKey || e.ctrlKey) && e.key === "s") {
          e.preventDefault();
          save();
        }
      }}
    >
      <div className="flex items-center gap-2 border-b px-4 py-2.5">
        <h2 className="truncate text-sm font-semibold">{p.name}</h2>
        {p.builtIn && <span className="text-xs text-muted-foreground">{t("Preset")}</span>}
        <label htmlFor="enable-provider" className="ml-auto shrink-0 text-xs">
          {p.enabled ? t("Enabled") : t("Disabled")}
        </label>
        <Switch
          id="enable-provider"
          checked={p.enabled}
          disabled={update.isPending || dirty}
          onCheckedChange={(enabled) =>
            update.mutate({ id: p.id, enabled }, { onError: (e) => toast.error(String(e)) })
          }
        />
        <Button
          size="sm"
          variant="outline"
          disabled={dirty || !ready || test.isPending || update.isPending}
          onClick={() => test.mutate(p.id)}
        >
          {test.isPending ? (
            <LoaderCircle className="animate-spin" />
          ) : (
            <Plug className="size-4 shrink-0 stroke-[1.75]" />
          )}
          {t("Test connection")}
        </Button>
      </div>
      <div className="grid grid-cols-[max-content_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3">
        <span>{t("Protocol")}</span>
        <div className="col-span-2">
          <Choice
            label={t("Protocol")}
            value={protocol}
            onChange={(v) => {
              const next = v as LlmProtocol;
              edit({ protocol: next, baseUrl: baseUrl.trim() ? baseUrl : defaultBaseUrl(next) });
            }}
            disabled={update.isPending}
            options={Object.fromEntries(LLM_PROTOCOLS.map((o) => [o.value, o.label]))}
          />
        </div>
        <label htmlFor="api-url">{t("API address")}</label>
        <Input
          id="api-url"
          value={baseUrl}
          placeholder={defaultBaseUrl(protocol)}
          disabled={update.isPending}
          className="col-span-2 h-8 font-mono text-xs"
          onChange={(e) => edit({ baseUrl: e.target.value, protocol })}
        />
        {dirty && (
          <div className="col-span-full flex items-center gap-2">
            <span className="mr-auto text-xs text-muted-foreground">{t("Unsaved changes")}</span>
            <Button size="sm" className="h-8 text-[13px]" variant="ghost" onClick={() => edit(undefined)}>
              {t("Cancel")}
            </Button>
            <Button size="sm" className="h-8 text-[13px]" onClick={save} disabled={update.isPending}>
              {t("Save")}
            </Button>
          </div>
        )}
        <span>{t("API key")}</span>
        <span className="truncate text-xs text-muted-foreground">
          {p.apiKeys.length
            ? t("Manage keys — {usable} of {total} usable", { usable, total: p.apiKeys.length })
            : t("No key yet")}
        </span>
        <Button
          variant="ghost"
          size="sm"
          aria-label={t("Manage API keys")}
          disabled={dirty}
          onClick={() => showKeys(true)}
        >
          {t("Manage")}
        </Button>
        <span>{t("Custom request headers")}</span>
        <span className="truncate font-mono text-xs text-muted-foreground" title={p.headerNames.join(", ")}>
          {p.headerNames.join(", ") || "—"}
        </span>
        <Button
          variant="ghost"
          size="sm"
          aria-label={t("Custom request headers")}
          disabled={dirty}
          onClick={() => showHeaders(true)}
        >
          {t("Edit")}
        </Button>
        {!ready && (
          <p className="col-span-full text-xs text-muted-foreground">
            {p.baseUrl
              ? t("Add an API key to use this provider.")
              : t("Add an API address before enabling this provider.")}
          </p>
        )}
        {!dirty && (test.data || test.error) && (
          <p
            role="status"
            className={"col-span-full break-words text-xs " + (test.data?.ok ? "text-emerald-700" : "text-destructive")}
          >
            {test.data?.message ?? String(test.error)} {test.data?.ok && test.data.latencyMs + " ms"}
          </p>
        )}
      </div>
      <ApiKeysDialog
        provider={p}
        open={keys}
        onOpenChange={(v) => {
          showKeys(v);
          test.reset();
        }}
      />
      <CustomHeadersDialog
        provider={p}
        open={headers}
        onOpenChange={(v) => {
          showHeaders(v);
          test.reset();
        }}
      />
    </section>
  );
}
