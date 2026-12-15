import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { JsonTemplateEditor } from "@/components/templates/JsonTemplateEditor";
import { useCreateSecret, useUpdateSecret } from "@/hooks/useSecrets";
import { useT } from "@/i18n";
import { formatAppError } from "@/services/appErrorMessage";
import {
  defaultSecretKvPairs,
  formatSecretJson,
  inspectSecretJson,
  pairsFromSecretJson,
  pairsToSecretJson,
  type SecretKvPair
} from "@/services/secretEditor";
import type { SecretSummary } from "@/types/domain";
import { CopyButton, RevealButton, useSecretRead } from "./SecretControls";

export type EditorTarget =
  | { mode: "create"; secret?: undefined }
  | { mode: "edit" | "clone"; secret: SecretSummary };

type EditorProps = {
  target: EditorTarget;
  context: string;
  user?: string;
  close: () => void;
  saved: () => void;
};

export function SecretEditorDialog(props: EditorProps) {
  const t = useT();
  const {
    target: { mode, secret },
    close,
    context
  } = props;
  const { value, error, retry } = useSecretRead(secret?.arn);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="flex max-h-[90vh] max-w-[620px] flex-col gap-0 overflow-hidden bg-card p-0">
        <DialogHeader className="border-b p-5">
          <DialogTitle>
            {mode === "edit" ? t("Edit Secret") : mode === "clone" ? t("Clone Secret") : t("Create Secret")}
          </DialogTitle>
          <DialogDescription className="truncate pr-6 text-xs" title={context}>
            {context}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="p-5 text-sm text-job-failed">
            {error}{" "}
            <Button variant="outline" size="sm" onClick={retry}>
              {t("Retry")}
            </Button>
          </p>
        ) : secret && value === undefined ? (
          <p className="p-5 text-sm">{t("Loading secret fields…")}</p>
        ) : (
          <Editor {...props} initial={value} setBusy={setBusy} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function Editor({
  target: { mode, secret },
  initial,
  user,
  close,
  saved,
  setBusy
}: EditorProps & { initial?: string; setBusy: (v: boolean) => void }) {
  const t = useT();
  const create = useCreateSecret();
  const update = useUpdateSecret();
  const busy = update.isPending || create.isPending;
  const [name, setName] = useState(mode === "clone" ? secret.name + "-copy" : (secret?.name ?? ""));
  const [description, setDescription] = useState(secret?.description ?? "");
  const [raw, setRaw] = useState(initial ?? "");
  const [pairs, setPairs] = useState(() => {
    if (initial === undefined) return defaultSecretKvPairs();
    const info = inspectSecretJson(initial);
    return info.editable && !info.error ? pairsFromSecretJson(initial) : [];
  });
  const [json, setJson] = useState(!pairs.length);
  const [visible, setVisible] = useState(false);
  const [autoTag, setAutoTag] = useState(true);
  const [attempted, setAttempted] = useState(false);
  const info = json ? inspectSecretJson(raw) : null;
  const keys = pairs.map((pair) => pair.key.trim());
  const errors = keys.map((key, index) => {
    if (!key) return t("Key is required.");
    if (keys.indexOf(key) !== index) return t('Duplicate key "{key}".', { key });
    if (
      key === "port" &&
      (!/^-?\d+$/.test(pairs[index].value.trim()) || !Number.isSafeInteger(Number(pairs[index].value)))
    )
      return t("Invalid port.");
    return "";
  });
  const invalid = errors.some(Boolean);
  function changeMode(next: string) {
    if (next === "json" && !json) {
      if (invalid) {
        setAttempted(true);
        return;
      }
      setRaw(formatSecretJson(pairsToSecretJson(pairs)));
      setVisible(initial === undefined);
      setJson(true);
    } else if (next === "pairs" && json && info?.editable && !info.error) {
      setPairs(pairsFromSecretJson(raw));
      setJson(false);
    }
  }
  async function submit() {
    setAttempted(true);
    if (busy || !name.trim() || (json ? info?.error : invalid)) return;
    const secretString = json ? raw : pairsToSecretJson(pairs);
    setBusy(true);
    try {
      if (mode === "edit") {
        await update.mutateAsync({ secretId: secret.arn, secretString, description: description.trim() });
        toast.success(t('Secret "{name}" updated.', { name: secret.name }));
      } else {
        await create.mutateAsync({
          name: name.trim(),
          secretString,
          autoTag,
          description: description.trim() || undefined
        });
        toast.success(
          mode === "clone"
            ? t('Secret "{name}" cloned.', { name: name.trim() })
            : t('Secret "{name}" created.', { name: name.trim() })
        );
      }
      saved();
    } catch (error) {
      toast.error(
        formatAppError(
          error,
          mode === "edit"
            ? "Failed to update secret."
            : mode === "clone"
              ? "Failed to clone secret."
              : "Failed to create secret."
        )
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <fieldset disabled={busy} className="min-h-0 min-w-0 space-y-4 overflow-y-auto p-5 text-table">
        <div className="space-y-1.5">
          <Label htmlFor="secret-name">{t("Secret name")} *</Label>
          <Input
            id="secret-name"
            className="h-9 font-mono text-table"
            disabled={mode === "edit"}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="prod/database/mysql"
          />
          {attempted && !name.trim() && (
            <p role="alert" className="text-xs text-job-failed">
              {t("Secret name is required.")}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="secret-description">{t("Description")}</Label>
          <Input
            id="secret-description"
            className="h-9"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">{t("Secret value")}</span>
            <Tabs value={json ? "json" : "pairs"} onValueChange={changeMode}>
              <TabsList className="h-8 p-0.5 [&_button]:h-7 [&_button]:text-xs">
                <TabsTrigger value="pairs" disabled={json && (!info?.editable || !!info.error)}>
                  {t("Key-value")}
                </TabsTrigger>
                <TabsTrigger value="json">JSON</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
          {json ? (
            <>
              <div className="flex items-center gap-2">
                <RevealButton shown={visible} toggle={() => setVisible(!visible)} />
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  disabled={!!info?.error || !visible}
                  onClick={() => setRaw(formatSecretJson(raw))}
                >
                  {t("Format JSON")}
                </Button>
                <CopyButton value={raw} label={t("Copy entire secret")} />
              </div>
              {visible ? (
                <JsonTemplateEditor
                  value={raw}
                  onChange={setRaw}
                  enableTemplateVariables={false}
                  className="h-64"
                  fillHeight
                  readOnly={busy}
                />
              ) : (
                <Button
                  variant="outline"
                  className="h-20 w-full text-muted-foreground"
                  onClick={() => setVisible(true)}
                >
                  •••••••• {t("Reveal value")}
                </Button>
              )}
              {info?.error ? (
                <p role="alert" className="text-xs text-job-failed">
                  {t(info.error)}
                </p>
              ) : (
                !info?.editable && (
                  <p className="text-xs text-muted-foreground">
                    {t("Use JSON to preserve these field types.")}
                  </p>
                )
              )}
            </>
          ) : (
            <div className="space-y-2 rounded-lg border p-3">
              <div className="flex gap-2 text-xs text-muted-foreground">
                <span className="w-40">{t("Key")}</span>
                {t("Value")}
              </div>
              {pairs.map((pair, index) => (
                <PairRow
                  key={pair.id}
                  pair={pair}
                  error={attempted ? errors[index] : ""}
                  change={(patch) =>
                    setPairs((previous) =>
                      previous.map((item) => (item.id === pair.id ? { ...item, ...patch } : item))
                    )
                  }
                  remove={
                    pairs.length > 1
                      ? () => setPairs((previous) => previous.filter((item) => item.id !== pair.id))
                      : undefined
                  }
                />
              ))}
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-1 text-table text-primary"
                onClick={() =>
                  setPairs((previous) => [...previous, { id: crypto.randomUUID(), key: "", value: "" }])
                }
              >
                <Plus className="size-4" />
                {t("Add field")}
              </Button>
            </div>
          )}
        </div>
        {mode === "edit" ? (
          <p className="text-xs text-muted-foreground">
            {t("Auto tags")} · lastModifiedBy={user ?? "…"}
          </p>
        ) : (
          <label className="flex min-h-7 cursor-pointer items-center gap-2 text-table">
            <Checkbox checked={autoTag} onCheckedChange={(checked) => setAutoTag(checked === true)} />
            {t("Auto tags")}
            <span className="font-mono text-xs text-muted-foreground">createdBy={user ?? "…"}</span>
          </label>
        )}
      </fieldset>
      <DialogFooter className="shrink-0 border-t px-5 py-3">
        <Button variant="outline" size="sm" disabled={busy} onClick={close}>
          {t("Cancel")}
        </Button>
        <Button size="sm" disabled={busy || !!info?.error} onClick={submit}>
          {mode === "edit" ? t("Save") : mode === "clone" ? t("Clone Secret") : t("Create Secret")}
        </Button>
      </DialogFooter>
    </>
  );
}

function PairRow({
  pair,
  error,
  change,
  remove
}: {
  pair: SecretKvPair;
  error: string;
  change: (patch: Partial<SecretKvPair>) => void;
  remove?: () => void;
}) {
  const t = useT();
  const [shown, setShown] = useState(false);
  return (
    <div>
      <div className="flex items-center gap-2 [&_input]:h-8 [&_input]:font-mono [&_input]:text-table">
        <Input
          className="w-40"
          aria-label={t("Key")}
          placeholder={t("Key")}
          value={pair.key}
          onChange={(event) => change({ key: event.target.value })}
        />
        <Input
          className="min-w-0 flex-1"
          aria-label={t("Value")}
          placeholder={t("Value")}
          value={pair.value}
          autoComplete="new-password"
          spellCheck={false}
          type={shown ? "text" : "password"}
          onChange={(event) => change({ value: event.target.value })}
        />
        <RevealButton shown={shown} toggle={() => setShown(!shown)} />
        <Button
          variant="ghost"
          size="icon"
          className="size-7 text-muted-foreground hover:text-job-failed"
          disabled={!remove}
          aria-label={t("Remove field")}
          onClick={remove}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-1 text-xs text-job-failed">
          {error}
        </p>
      )}
    </div>
  );
}
