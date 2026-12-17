import type { EditorView } from "@codemirror/view";
import { useEffect, useMemo, useRef, useState } from "react";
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
import { TemplateWorkspace, type WorkspaceLayout } from "./TemplateWorkspace";
import { TemplatePreviewClusterHelp } from "./TemplatePreviewClusterHelp";
import { TemplateOnlineChecks } from "./TemplateOnlineChecks";
import { TemplateVariableFields } from "./TemplateVariableFields";

export function TemplatePreview({
  layout,
  initialScroll,
  template,
  values,
  onChange,
  clusterId,
  selectCluster
}: {
  layout: WorkspaceLayout;
  initialScroll: number;
  template: JobConfigTemplate;
  values?: TemplateResolveContext["customVariables"];
  onChange: (next: TemplateResolveContext["customVariables"]) => void;
  clusterId?: string;
  selectCluster: (id: string) => void;
}) {
  const t = useT();
  const editor = useRef<EditorView | null>(null);
  useEffect(() => {
    if (editor.current) editor.current.scrollDOM.scrollTop = initialScroll;
  }, [initialScroll]);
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
      return { text: JSON.stringify(payload, null, 2), errors, payload };
    } catch (error) {
      if (error instanceof MissingTemplateVariablesError) {
        return { errors: error.variables.map((key) => t("Missing variable · {key}", { key })) };
      }
      return { errors: [error instanceof Error ? error.message : t("Could not resolve template JSON.")] };
    }
  }
  const result = renderPreview();
  const target = result.payload;
  const entry = target?.jobDriver.sparkSubmitJobDriver.entryPoint;
  return (
    <TemplateWorkspace
      layout={layout}
      toolbar={
        <>
          <span className="hidden truncate @[500px]:inline" title={account?.name}>
            {account?.name}
          </span>
          <ClusterPicker {...selection} current={cluster} select={selectCluster} className="h-8 w-48 text-table" />
          <TemplatePreviewClusterHelp />
          <Button
            className="ml-auto h-8 shrink-0"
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
        </>
      }
      footer={
        <div role="status" className="workspace-scroll h-[37px] shrink-0 overflow-auto border-t px-3 py-2 text-xs">
          {!result.text && <span className="float-right ml-2 text-muted-foreground">{t("Not rendered")}</span>}
          {result.errors.length ? (
            result.errors.map((error, i) => (
              <p key={i} className="break-all text-destructive">
                {error}
              </p>
            ))
          ) : (
            <span className="text-job-success">{t("Local validation passed")}</span>
          )}
        </div>
      }
      side={
        <>
          <div className="flex h-9 items-center justify-between rounded-md bg-muted px-2 text-table font-medium">
            {t("Test values")}
            <Button className="h-7 text-xs" size="sm" variant="ghost" onClick={() => onChange(defaults)}>
              {t("Restore defaults")}
            </Button>
          </div>
          {!result.text && (
            <p className="rounded-md bg-muted p-2 text-xs">
              {t("Showing the unrendered template until all inputs are available.")}
            </p>
          )}
          <p className="text-xs text-muted-foreground">{t("Preview only. Test values do not change template defaults.")}</p>
          <TemplateVariableFields variables={fields} values={input} defaults={defaults} onChange={onChange} />
          {target && account && entry && !result.errors.length && (
            <TemplateOnlineChecks
              key={JSON.stringify([account.id, entry, target.executionRoleArn])}
              accountId={account.id}
              entry={entry}
              arn={target.executionRoleArn}
            />
          )}
        </>
      }
    >
      <JsonTemplateEditor
        editorRef={editor}
        value={result.text ?? template.payloadTemplate}
        onChange={() => {}}
        fillHeight
        readOnly
        enableTemplateVariables={false}
        className="rounded-none border-0"
      />
    </TemplateWorkspace>
  );
}
