import { useMemo, useState } from "react";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ClusterPicker } from "@/components/emr/VirtualClusterSelect";
import { useAccountTemplateVariables } from "@/hooks/useAccountTemplateVariables";
import { useClusterSelection } from "@/hooks/useClusterSelection";
import { useSubmitUser } from "@/hooks/useJobConfigTemplates";
import { useT } from "@/i18n";
import {
  getDefaultCustomVariableValues,
  MissingTemplateVariablesError,
  resolveTemplatePayload,
  toStartJobRunRequest,
  validateSubmitPayload
} from "@/services/templateEngine";
import type { JobConfigTemplate, TemplateResolveContext } from "@/types/domain";
import { JsonTemplateEditor } from "./JsonTemplateEditor";
import { TemplateVariableFields } from "./TemplateVariableFields";

export function TemplatePreview({
  template,
  values,
  onChange,
  clusterId,
  selectCluster
}: {
  template: JobConfigTemplate;
  values?: TemplateResolveContext["customVariables"];
  onChange: (next: TemplateResolveContext["customVariables"]) => void;
  clusterId?: string;
  selectCluster: (id: string) => void;
}) {
  const t = useT();
  const selection = useClusterSelection({ persist: false });
  const { account, query, current, running } = selection;
  const cluster = running.find((item) => item.id === clusterId) ?? current;
  const variables = useAccountTemplateVariables(account?.id);
  const user = useSubmitUser();
  const [now] = useState(() => new Date());
  const defaults = useMemo(() => getDefaultCustomVariableValues(template), [template]);
  const fields = template.customVariables.filter((field) => !Object.hasOwn(variables.data ?? {}, field.name));
  const input = values ?? defaults;
  function renderPreview() {
    if (query.isLoading || variables.isLoading || user.isLoading) return { errors: [t("Loading…")] };
    if (!account || !cluster || query.error) return { errors: [t("Select a running virtual cluster.")] };
    if (!variables.data) return { errors: [t("Could not load account template variables.")] };
    try {
      const payload = toStartJobRunRequest(
        resolveTemplatePayload(template, {
          account,
          accountVariables: variables.data,
          customVariables: input,
          virtualClusterId: cluster.id,
          now,
          submitUser: user.data ?? "user"
        })
      );
      const errors = validateSubmitPayload(payload, fields, input).errors.map((message) => {
        const missing = /^(.+) is required\.$/.exec(message);
        return missing ? t("Required value · {key}", { key: missing[1] }) : t(message);
      });
      if (cluster.id !== payload.virtualClusterId) errors.push(t("The rendered cluster differs from the selected cluster."));
      return { text: JSON.stringify(payload, null, 2), errors };
    } catch (error) {
      if (error instanceof MissingTemplateVariablesError) {
        return { errors: error.variables.map((key) => t("Missing variable · {key}", { key })) };
      }
      return { errors: [error instanceof Error ? error.message : t("Could not resolve template JSON.")] };
    }
  }
  const result = renderPreview();
  return (
    <div className="flex min-h-0 flex-1 gap-3">
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card">
        <div className="flex items-center gap-2 border-b px-3 py-2 text-table">
          <span className="truncate" title={account?.name}>
            {account?.name}
          </span>
          <ClusterPicker {...selection} current={cluster} select={selectCluster} className="h-8 w-48 text-table" />
          <Button
            className="ml-auto"
            size="sm"
            variant="outline"
            disabled={!result.text || !!result.errors.length}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(result.text!);
                toast.success(t("Copied"));
              } catch {
                toast.error(t("Copy failed"));
              }
            }}
          >
            <Copy className="size-3.5" />
            {t("Copy JSON")}
          </Button>
        </div>
        {result.text && (
          <div className="min-h-0 flex-1">
            <JsonTemplateEditor
              value={result.text}
              onChange={() => {}}
              fillHeight
              readOnly
              enableTemplateVariables={false}
              className="rounded-none border-0"
            />
          </div>
        )}
        <div role="status" className="workspace-scroll max-h-40 overflow-auto border-t px-3 py-2 text-xs">
          {result.errors.length ? (
            result.errors.map((error, i) => (
              <p className="break-all text-destructive" key={i}>
                {error}
              </p>
            ))
          ) : (
            <span className="text-job-success">{t("Local validation passed")}</span>
          )}
        </div>
      </div>
      <div className="workspace-scroll w-[364px] max-w-[45%] shrink-0 space-y-3 overflow-auto rounded-xl border bg-card p-3">
        <div className="flex items-center justify-between text-table font-medium">
          {t("Test values")}
          <Button size="sm" variant="ghost" onClick={() => onChange(defaults)}>
            {t("Restore defaults")}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t("Preview only. Test values do not change template defaults.")}</p>
        <TemplateVariableFields variables={fields} values={input} defaults={defaults} onChange={onChange} />
      </div>
    </div>
  );
}
