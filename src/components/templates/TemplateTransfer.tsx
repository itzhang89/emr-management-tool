import { useState } from "react";
import { Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useAccountTemplateVariables } from "@/hooks/useAccountTemplateVariables";
import { useActiveAwsAccount } from "@/hooks/useAwsSettings";
import { useT } from "@/i18n";
import { formatAppError } from "@/services/appErrorMessage";
import { openTextFile, saveTextFile } from "@/services/fileDownload";
import {
  parseImportedJobConfigTemplate,
  planVariableImport,
  serializeJobConfigTemplate,
  type JobConfigTemplateExport
} from "@/services/jobConfigImportExport";
import type { AccountVariableImport, JobConfigTemplate } from "@/types/domain";

function VariableNames({ names }: { names: string[] }) {
  return (
    <ul className="flex max-h-40 flex-wrap gap-1.5 overflow-auto rounded-lg border bg-muted/40 p-3">
      {names.map((name) => (
        <li key={name} className="max-w-full break-all rounded border bg-card px-2 py-1 font-mono text-xs">
          {name}
        </li>
      ))}
    </ul>
  );
}

export function TemplateExportDialog({ template, onClose }: { template: JobConfigTemplate; onClose: () => void }) {
  const t = useT();
  const account = useActiveAwsAccount().data;
  const variables = useAccountTemplateVariables(account?.id);
  const names = Object.keys(variables.data ?? {});
  const [include, setInclude] = useState(false);
  const [busy, setBusy] = useState(false);
  const unavailable = variables.isError || variables.isFetching || !names.length;

  const save = async () => {
    setBusy(true);
    try {
      const saved = await saveTextFile(
        `${template.name.replace(/\s+/g, "-").toLowerCase()}.json`,
        serializeJobConfigTemplate({ ...template, accountVariables: include ? variables.data : undefined })
      );
      if (saved) {
        toast.success(t("Template exported."));
        onClose();
      }
    } catch (error) {
      toast.error(formatAppError(error, t("Failed to export template.")));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="bg-card">
        <DialogHeader>
          <DialogTitle>{t("Export JSON")}</DialogTitle>
          <DialogDescription className="break-all">
            {template.name} · {account?.name ?? account?.id}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label className="flex min-h-7 items-center gap-2">
            <Checkbox checked={include} disabled={busy || unavailable} onCheckedChange={(checked) => setInclude(checked === true)} />
            {t("Include account variables")} ({names.length})
          </Label>
          <p className="text-xs leading-5 text-muted-foreground">
            {variables.isError
              ? t("Could not load account template variables.")
              : variables.isFetching
                ? t("Loading…")
                : !names.length
                  ? t("No template variables for this account.")
                  : t("All saved custom variables will be written in plain text. Check for sensitive values before sharing.")}
          </p>
          {include && <VariableNames names={names} />}
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" disabled={busy} onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button size="sm" disabled={busy || (include && unavailable)} onClick={save}>
            {t("Export")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type ImportChoice = { payload: JobConfigTemplateExport; plan: AccountVariableImport };

export function TemplateImportButton({
  editor,
  disabled,
  variablesDirty,
  onImport
}: {
  editor?: boolean;
  disabled?: boolean;
  variablesDirty?: boolean;
  onImport: (payload: JobConfigTemplateExport, variableImport?: AccountVariableImport) => Promise<void> | void;
}) {
  const t = useT();
  const account = useActiveAwsAccount().data;
  const query = useAccountTemplateVariables(account?.id);
  const [include, setInclude] = useState(true);
  const [choice, setChoice] = useState<ImportChoice>();
  const [busy, setBusy] = useState(false);

  async function finish(payload: JobConfigTemplateExport, plan?: AccountVariableImport) {
    setBusy(true);
    try {
      await onImport(payload, plan && Object.keys(plan.variables).length ? plan : undefined);
      setChoice(undefined);
    } catch (error) {
      toast.error(formatAppError(error, t("Failed to import template.")));
    } finally {
      setBusy(false);
    }
  }

  async function read() {
    try {
      const raw = await openTextFile();
      if (!raw) return;
      const { accountVariables, ...payload } = parseImportedJobConfigTemplate(raw, include);
      if (!accountVariables || !Object.keys(accountVariables).length) return finish(payload);
      if (variablesDirty) {
        toast.error(t("Save or reset your account variable edits before importing variables."));
        return;
      }
      const current = query.isFetching || query.isError || !query.data ? await query.refetch({ cancelRefetch: false }) : query;
      if (!current.data || current.isError) {
        toast.error(t("Could not load account template variables."));
        return;
      }
      const plan = planVariableImport(current.data, accountVariables);
      if (Object.keys(plan.expected).length) setChoice({ payload, plan });
      else await finish(payload, plan);
    } catch (error) {
      toast.error(formatAppError(error, t("Failed to import template.")));
    }
  }

  return (
    <>
      <Label className="mr-1 flex min-h-7 shrink-0 items-center gap-1.5 text-xs font-normal text-muted-foreground">
        <Checkbox checked={include} disabled={busy || disabled} onCheckedChange={(checked) => setInclude(checked === true)} />
        {t("Import account variables")}
      </Label>
      <Button type="button" size="sm" variant="outline" disabled={busy || disabled} onClick={read}>
        <Upload data-icon="inline-start" />
        {editor ? t("Import JSON") : t("Import")}
      </Button>
      {choice && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setChoice(undefined);
          }}
        >
          <DialogContent className="bg-card">
            <DialogHeader>
              <DialogTitle>{t("Overwrite account variables?")}</DialogTitle>
              <DialogDescription className="break-words">
                {t("These variables differ in {account}. Overwriting them affects other templates in this account.", {
                  account: account?.name ?? account?.id ?? "—"
                })}
              </DialogDescription>
            </DialogHeader>
            <VariableNames names={Object.keys(choice.plan.expected)} />
            <p className="text-table text-muted-foreground">
              {t("Keeping local values still imports the template and new variables.")}{" "}
              {editor && t("Variables are applied when you save the template.")}
            </p>
            <DialogFooter>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setChoice(undefined)}>
                {t("Cancel")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  const variables = Object.fromEntries(
                    Object.entries(choice.plan.variables).filter(([key]) => !Object.hasOwn(choice.plan.expected, key))
                  );
                  void finish(choice.payload, { variables, expected: {} });
                }}
              >
                {t("Keep local values")}
              </Button>
              <Button size="sm" variant="destructive" disabled={busy} onClick={() => finish(choice.payload, choice.plan)}>
                {t("Overwrite")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
