import { Confirm, Choice } from "../Controls";
import { useWorkspaceDraft } from "@/components/layout/WorkspaceDraft";
import { useEffect, useMemo, useState } from "react";
import { Pencil, Plus, RotateCcw, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/i18n";
import type { RedactCategory, RedactRule, RedactTestResult } from "@/types/domain";
import { REDACT_CATEGORIES } from "@/types/domain";
import {
  useRedactConfig,
  useResetRedactConfig,
  useSaveRedactConfig,
  useTestRedactRules
} from "@/hooks/useRedactConfig";
import { applyReplacement, blankCustomRule } from "@/services/redactReplacements";

/** Fixed display label for each category, driven by the wire `category` value. */
const CATEGORY_LABELS: Record<RedactCategory, string> = {
  secret: "Secrets / Tokens",
  pii: "Personal info",
  network: "Network / paths",
  custom: "Custom"
};

/** Readable caption of a built-in's fixed conservative behaviour. */
const BUILTIN_HINTS: Record<string, string> = {
  "aws-access-key": "AWS access key IDs become [AWS_ACCESS_KEY_ID]",
  "credential-field": "Values of password, API key, AWS session token and Spark S3A credential fields become [CREDENTIAL]",
  authorization: "Bearer and Basic tokens in Authorization headers become [AUTH_TOKEN]",
  jwt: "JWTs become [JWT]",
  "aws-presigned-query": "AWS presigned URL credentials, signatures and security tokens become [AWS_SIGNED_VALUE]",
  "uri-userinfo": "The username and password in connection URLs become [USERINFO]",
  email: "Email addresses become [EMAIL]",
  arn: "a whole ARN (account + resource) becomes [ARN]",
  "s3-bucket": "Bucket names in s3://, s3a:// and s3n:// become [S3_BUCKET]",
  "account-id": "a standalone 12-digit account id becomes [AWS_ACCOUNT_ID]",
  ipv4: "an IPv4 address becomes [IP_ADDRESS]",
  "ec2-host": "an ip-…-…-…-….ec2.internal hostname becomes [HOSTNAME]",
  fqdn: "a hostname with ≥2 dots becomes [HOSTNAME]"
};

const TEST_BOOTSTRAP =
  "Spark input: s3a://example-bucket/jobs/input.parquet\n" +
  "--conf spark.hadoop.fs.s3a.secret.key=SAMPLE_VALUE\n" +
  "Authorization: Bearer sample-token\n" +
  "Contact: engineer@example.com";

/** The working copy (unsaved edits) of the rule set the panel edits. */
export function RedactionPanel({ onDirty }: { onDirty?: (dirty: boolean) => void }) {
  const t = useT();
  const source = useRedactConfig();
  const saveRule = useSaveRedactConfig();
  const reset = useResetRedactConfig();
  const test = useTestRedactRules();

  // Seeds from the backend on first answer; edits live here until Save / Reset /
  // Discard replace the slice with the authoritative one.
  const [rules, setRules] = useState<RedactRule[]>([]);
  const [loadedOnce, setLoadedOnce] = useState(false);

  useEffect(() => {
    if (source.data && !loadedOnce) {
      setRules(source.data.rules.map(clone));
      setLoadedOnce(true);
    }
  }, [source.data, loadedOnce]);

  const adopt = (from: RedactRule[]) => {
    setRules(from.map(clone));
  };

  const setEnabledById = (id: string, enabled: boolean) =>
    setRules((prev) => prev.map((rule) => (rule.id === id ? { ...rule, enabled } : rule)));

  const deleteById = (id: string) => setRules((prev) => prev.filter((rule) => rule.id !== id));

  const replaceOne = (draft: RedactRule) =>
    setRules((prev) => prev.map((rule) => (rule.id === draft.id ? { ...draft } : rule)));

  const addCustom = (draft: RedactRule) =>
    setRules((prev) => [...prev, { ...draft, id: newUuid(), kind: "custom" as const }]);

  const onSave = () => {
    saveRule.mutate(rules, {
      onSuccess: (config) => {
        adopt(config.rules);
        toast.success(t("Redaction rules saved"));
      },
      onError: (error: Error) => toast.error(error.message || "Failed to save redaction rules")
    });
  };

  const onReset = () => {
    reset.mutate(undefined, {
      onSuccess: (config) => {
        adopt(config.rules);
        toast.success(t("Restored the built-in defaults"));
      },
      onError: (error: Error) => toast.error(error.message || "Failed to reset")
    });
  };

  const onDiscard = () => {
    if (source.data) adopt(source.data.rules);
  };

  const [editor, setEditor] = useState<{ draft: RedactRule; isNew: boolean } | null>(null);

  const [search, filter] = useState(""),
    [kind, choose] = useState("all");
  const [confirm, ask] = useState<RedactRule | "reset">();
  const dirty = loadedOnce && hasLocalEdits(rules, source.data?.rules);
  useWorkspaceDraft(dirty);
  useEffect(() => {
    onDirty?.(dirty);
    return () => onDirty?.(false);
  }, [dirty, onDirty]);
  const visible = rules.filter(
    (r) =>
      (kind === "all" || kind === r.kind) &&
      [r.name, r.kind === "builtin" ? t(r.name) : "", r.pattern, t(CATEGORY_LABELS[r.category])]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase())
  );
  return (
    <div className="flex w-full flex-1 flex-col gap-3">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold leading-tight tracking-tight">{t("Redaction rules")}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("Mask sensitive values in MCP logs and diagnostic evidence before they reach an AI model.")}
          </p>
        </div>
        <Button
          size="sm"
          className="h-8 text-[13px]"
          onClick={() => setEditor({ draft: blankCustomRule(), isNew: true })}
        >
          <Plus className="size-4 shrink-0 stroke-[1.75]" />
          {t("Add custom rule")}
        </Button>
      </header>

      <div className="flex gap-2">
        <Choice
          label={t("Redaction rules")}
          value={kind}
          onChange={choose}
          options={{ all: t("All"), builtin: t("Built-in"), custom: t("Custom") }}
          className="h-8 w-32 text-xs"
        />
        <Input
          className="h-8 flex-1"
          placeholder={t("Search rules")}
          value={search}
          onChange={(e) => filter(e.target.value)}
        />
      </div>
      {confirm && (
        <Confirm
          title={confirm === "reset" ? t("Reset to defaults") : t("Delete {name}", { name: confirm.name })}
          description={
            confirm === "reset"
              ? t("This removes custom rules and replaces unsaved changes.")
              : t("Save changes to apply this removal.")
          }
          action={confirm === "reset" ? t("Reset") : t("Delete")}
          onClose={() => ask(undefined)}
          onConfirm={() => (confirm === "reset" ? onReset() : deleteById(confirm.id))}
        />
      )}
      {source.isError ? (
        <Button variant="outline" onClick={() => source.refetch()}>
          {t("Retry")}
        </Button>
      ) : !loadedOnce ? (
        <p className="text-sm text-muted-foreground">{t("Loading…")}</p>
      ) : (
        <div className="space-y-4">
          {!visible.length && <p className="text-xs text-muted-foreground">{t("Nothing matches.")}</p>}
          {REDACT_CATEGORIES.map((category) => {
            const rows = visible.filter((rule) => rule.category === category);
            if (rows.length === 0) return null;
            return (
              <RuleGroup key={category} label={t(CATEGORY_LABELS[category])}>
                {rows.map((rule) => (
                  <RuleRow
                    key={rule.id}
                    rule={rule}
                    onToggle={(enabled) => setEnabledById(rule.id, enabled)}
                    onEdit={rule.kind === "custom" ? () => setEditor({ draft: clone(rule), isNew: false }) : undefined}
                    onDelete={rule.kind === "custom" ? () => ask(rule) : undefined}
                  />
                ))}
              </RuleGroup>
            );
          })}
        </div>
      )}

      <details className="rounded-xl border bg-card p-3">
        <summary className="cursor-pointer text-sm font-medium">{t("Test against these rules")}</summary>
        <TestRules
          rules={rules}
          isTesting={test.isPending}
          result={test.data ?? null}
          onRun={(text) =>
            test.mutate({ text, rules }, { onError: (e: Error) => toast.error(e.message || "Test failed") })
          }
        />
      </details>

      {loadedOnce && (
        <div className="sticky bottom-0 z-10 mt-auto flex items-center gap-2 border-t bg-background py-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => ask("reset")}
            disabled={reset.isPending || saveRule.isPending}
            className="text-muted-foreground"
          >
            <RotateCcw className="size-4 shrink-0 stroke-[1.75]" />
            {t("Reset to defaults")}
          </Button>
          <Button variant="outline" size="sm" onClick={onDiscard} disabled={!hasLocalEdits(rules, source.data?.rules)}>
            {t("Discard")}
          </Button>
          <div className="flex-1" />
          <Button
            size="sm"
            className="h-8 text-[13px]"
            onClick={onSave}
            disabled={reset.isPending || saveRule.isPending || !hasLocalEdits(rules, source.data?.rules)}
          >
            <ShieldCheck className="size-4 shrink-0 stroke-[1.75]" />
            {saveRule.isPending ? t("Saving…") : t("Save changes")}
          </Button>
        </div>
      )}

      {editor ? (
        <RuleEditorDialog
          draft={editor.draft}
          isNew={editor.isNew}
          onClose={() => setEditor(null)}
          onCommit={(value) => {
            if (editor.isNew) {
              addCustom(value);
              filter("");
              choose("all");
            } else replaceOne(value);
            setEditor(null);
          }}
        />
      ) : null}
    </div>
  );
}

function newUuid(): string {
  // Match the backend's uuid v4 format for new custom rules.
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Math.floor(Date.now() * Math.random()).toString(16)}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
}

function hasLocalEdits(rules: RedactRule[], base: RedactRule[] | undefined): boolean {
  if (!base) return true;
  if (rules.length !== base.length) return true;
  const differs = (at: number) => {
    const a = rules[at];
    const b = base[at];
    return (
      a.enabled !== b.enabled ||
      a.name !== b.name ||
      a.category !== b.category ||
      a.pattern !== b.pattern ||
      a.replacement !== b.replacement ||
      a.sample !== b.sample
    );
  };
  return rules.some((_, at) => differs(at));
}

function clone(rule: RedactRule): RedactRule {
  return { ...rule };
}

function RuleGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader className="border-b px-4 py-2.5">
        <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</CardTitle>
      </CardHeader>
      <CardContent className="grid p-0">{children}</CardContent>
    </Card>
  );
}

function RuleRow({
  rule,
  onToggle,
  onEdit,
  onDelete
}: {
  rule: RedactRule;
  onToggle: (enabled: boolean) => void;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const t = useT();
  const builtin = rule.kind === "builtin";
  const name = builtin ? t(rule.name) : rule.name;
  const hint = builtin ? t(BUILTIN_HINTS[rule.id] ?? "") : t("pattern {pattern}", { pattern: rule.pattern ?? "" });
  return (
    <div className="flex items-center gap-3 border-b border-muted/40 px-4 py-1.5 last:border-b-0">
      <div className="grid min-w-0 flex-1 grid-cols-[minmax(150px,40%)_1fr] items-center gap-3">
        <div className="flex items-center gap-2">
          <span className="truncate text-[13px] font-medium">{name}</span>
          {builtin ? <Badge variant="secondary">{t("Built-in")}</Badge> : null}
          {!rule.enabled ? <span className="text-xs text-muted-foreground">{t("off")}</span> : null}
        </div>
        <p title={hint} className="truncate text-xs text-muted-foreground">
          {builtin
            ? hint
            : rule.replacement === "__MASK_ALL__"
              ? t("equal-length stars")
              : rule.replacement?.startsWith("__KEEP_HEAD_TAIL_")
                ? t("keep head + tail")
                : rule.replacement}
        </p>
      </div>
      <Switch
        className={builtin ? "mr-[88px]" : ""}
        checked={rule.enabled}
        onCheckedChange={onToggle}
        aria-label={t("Toggle {name}", { name })}
      />
      {onEdit ? (
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label={t("Edit {name}", { name: rule.name })}
          onClick={onEdit}
        >
          <Pencil className="size-4" />
        </Button>
      ) : null}
      {onDelete ? (
        <Button
          variant="ghost"
          size="icon"
          className="size-8 text-muted-foreground hover:text-destructive"
          aria-label={t("Delete {name}", { name: rule.name })}
          onClick={onDelete}
        >
          <Trash2 className="size-4" />
        </Button>
      ) : null}
    </div>
  );
}

function TestRules({
  rules,
  isTesting,
  result,
  onRun
}: {
  rules: RedactRule[];
  isTesting: boolean;
  result: RedactTestResult | null;
  onRun: (text: string) => void;
}) {
  const t = useT();
  const [text, setText] = useState(TEST_BOOTSTRAP);
  const [tested, setTested] = useState<{ text: string; rules: RedactRule[] }>();
  if (tested?.text !== text || tested.rules !== rules) result = null;
  return (
    <Card className="border-0 shadow-none">
      <CardHeader className="px-0 py-3">
        <CardDescription className="text-xs">
          {t("Runs over the current (unsaved) set — add a token your custom rule matches.")}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-2 gap-3 p-0 [&>div:first-of-type]:row-start-2 [&>div:first-of-type]:col-span-2">
        <Textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={4}
          aria-label={t("Sample text (optional)")}
          className="workspace-scroll h-36 resize-none font-mono text-xs"
          data-testid="redact-test-input"
        />
        <div className="flex justify-end">
          <Button
            size="sm"
            variant="outline"
            disabled={isTesting}
            onClick={() => {
              setTested({ text, rules });
              onRun(text);
            }}
            data-testid="redact-test-run"
          >
            {isTesting ? t("Running…") : t("Preview masking")}
          </Button>
        </div>
        {result ? (
          <div>
            <p className="mb-1 text-xs font-medium text-muted-foreground">{t("Masked")}</p>
            <pre
              className="workspace-scroll max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 font-mono text-xs text-foreground"
              data-testid="redact-test-masked"
            >
              {result.masked.trim() === "" ? t("(empty)") : highlightMask(text, result.masked)}
            </pre>
            <p className="mt-2 text-xs text-muted-foreground" data-testid="redact-test-meta">
              {result.count > 0 ? (
                <>
                  {t("Replaced")} <span className="font-medium text-foreground">{result.count}</span> {t("spans")}
                  {result.hits.length > 0 ? (
                    <>
                      {" · "}
                      {result.hits.map((hit) => (
                        <Badge key={hit} variant="outline" className="mx-0.5 px-1.5 text-[10px] font-normal">
                        {rules.some((rule) => rule.kind === "builtin" && rule.name === hit) ? t(hit) : hit}
                        </Badge>
                      ))}
                    </>
                  ) : null}
                </>
              ) : (
                t("Nothing matched")
              )}
            </p>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">{t("Nothing run yet.")}</p>
        )}
      </CardContent>
    </Card>
  );
}

function RuleEditorDialog({
  draft,
  isNew,
  onClose,
  onCommit
}: {
  draft: RedactRule;
  isNew: boolean;
  onClose: () => void;
  onCommit: (rule: RedactRule) => void;
}) {
  const t = useT();
  const [name, setName] = useState(draft.name ?? "");
  const [category, setCategory] = useState<RedactCategory>(draft.category ?? "custom");
  const [pattern, setPattern] = useState(draft.pattern ?? "");
  const [replacement, setReplacement] = useState(draft.replacement ?? "__MASK_ALL__");
  const [sample, setSample] = useState(draft.sample ?? "");

  const sampleView = sample.trim() || SAMPLE_BY_CATEGORY[category];
  const patternOk = useMemo(() => {
    if (!pattern.trim()) return false;
    try {
      // eslint-disable-next-line no-new
      new RegExp(pattern);
      return true;
    } catch {
      return false;
    }
  }, [pattern]);

  const preview = useMemo(() => {
    if (!patternOk || !sampleView) return null;
    try {
      const re = new RegExp(pattern, "g");
      const after = sampleView.replace(re, (token) => applyReplacement(token, replacement));
      if (after === sampleView) return null;
      return { before: sampleView, after };
    } catch {
      return null;
    }
  }, [patternOk, pattern, replacement, sampleView]);

  const commit = () => {
    if (!name.trim()) return toast.error("Give the rule a name.");
    if (!pattern.trim()) return toast.error("Pattern is required.");
    if (!patternOk) return toast.error("Pattern is not a valid regular expression.");
    if (!replacement.trim()) return toast.error("Replacement cannot be empty.");
    onCommit({
      id: draft.id,
      kind: "custom",
      enabled: true,
      sortOrder: draft.sortOrder,
      name: name.trim(),
      category,
      pattern: pattern.trim(),
      replacement: replacement.trim(),
      sample: sample.trim() || undefined
    });
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{isNew ? t("Add a custom rule") : t("Edit rule")}</DialogTitle>
          <DialogDescription>
            {t(
              "Matches a whole value with a regular expression and replaces it. Built-ins can only be switched on or off."
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-2">
          <div className="grid grid-cols-[1fr_auto] items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="rule-name">{t("Name")}</Label>
              <Input
                id="rule-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t("e.g. Internal ticket id")}
                data-testid="rule-name"
              />
            </div>
            <div className="space-y-1.5">
              <Label>{t("Category")}</Label>
              <Select value={category} onValueChange={(value) => setCategory(value as RedactCategory)}>
                <SelectTrigger className="w-44" data-testid="rule-category">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REDACT_CATEGORIES.map((value) => (
                    <SelectItem key={value} value={value}>
                      {t(CATEGORY_LABELS[value])}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="rule-pattern">{t("Pattern (regular expression)")}</Label>
            <Input
              id="rule-pattern"
              className="font-mono"
              value={pattern}
              onChange={(event) => setPattern(event.target.value)}
              placeholder="TICKET-\d{6}"
              data-testid="rule-pattern"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="rule-replacement">{t("Replacement")}</Label>
            <Input
              id="rule-replacement"
              className="font-mono"
              value={replacement}
              onChange={(event) => setReplacement(event.target.value)}
              data-testid="rule-replacement"
            />
            <p className="text-xs text-muted-foreground">
              <Code>__MASK_ALL__</Code> {t("equal-length stars")} · <Code>__KEEP_HEAD_TAIL_3_4__</Code>{" "}
              {t("keep head + tail")} · {t("or a literal like")} <Code>[REDACTED]</Code>
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="rule-sample">{t("Sample text (optional)")}</Label>
            <Input
              id="rule-sample"
              className="font-mono"
              value={sample}
              onChange={(event) => setSample(event.target.value)}
              placeholder={t("A value this rule should redact")}
              data-testid="rule-sample"
            />
          </div>

          <div className="space-y-1.5 rounded-lg border bg-muted/40 p-3">
            <p className="text-xs font-medium text-muted-foreground">{t("Preview")}</p>
            {patternOk ? (
              preview ? (
                <p className="flex flex-wrap items-center gap-2 font-mono text-xs">
                  <span className="break-all text-muted-foreground">{preview.before}</span>
                  <span className="text-muted-foreground">→</span>
                  <span className="break-all text-emerald-600">{preview.after}</span>
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">{t("Pattern didn’t match the sample.")}</p>
              )
            ) : (
              <p className="text-xs text-muted-foreground">{t("Awaiting a pattern to preview.")}</p>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button onClick={commit}>{t("Save rule")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Code({ children }: { children: React.ReactNode }) {
  return <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">{children}</code>;
}

const SAMPLE_BY_CATEGORY: Record<RedactCategory, string> = {
  secret: "Bearer sk-proj-xxxxxxxxxxxxxxxxxxxxx",
  pii: "They called 13812345678",
  network: "Connecting to 192.168.1.100:8080",
  custom: "assigned to TICKET-123456"
};

// Highlight changed tokens without rendering unmasked values in the result.
function highlightMask(input: string, masked: string) {
  const before = input.split(/(\s+)/),
    after = masked.split(/(\s+)/);
  if (before.length !== after.length || after.length > 4000) return <mark>{masked}</mark>;
  return after.map((part, i) => (before[i] === part ? part : <mark key={i}>{part}</mark>));
}
