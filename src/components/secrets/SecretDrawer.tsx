import { useState } from "react";
import { ChevronLeft, ChevronRight, KeyRound, Maximize2, Minimize2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { KeyboardShortcutKey as Key } from "@/components/help/KeyboardShortcutKey";
import { useT } from "@/i18n";
import { isImeComposing } from "@/lib/keyboardShortcut";
import { firstLevelSecretFields } from "@/services/secretJson";
import type { AwsAccountSummary, SecretSummary } from "@/types/domain";
import { CopyButton, RevealButton, SecretActions, useSecretRead, type SecretAction } from "./SecretControls";

function SecretValues({ arn }: { arn: string }) {
  const t = useT();
  const { value, error, retry } = useSecretRead(arn);
  if (error)
    return (
      <div role="alert" className="text-job-failed">
        {error}{" "}
        <Button variant="outline" size="sm" onClick={retry}>
          {t("Retry")}
        </Button>
      </div>
    );
  if (value === undefined) return <p className="text-muted-foreground">{t("Loading secret fields…")}</p>;
  const parsed = firstLevelSecretFields(value);
  const fields = parsed.kind === "object" ? parsed.fields : [{ key: t("Value"), value }];
  return (
    <>
      <div className="mb-2 flex items-center justify-between">
        <span className="font-medium">
          {t("Fields")} <span className="text-muted-foreground">{fields.length}</span>
        </span>
        <CopyButton
          value={value}
          label={t("Copy entire secret")}
          className="h-8 px-2 text-table text-primary"
        >
          {t("Copy entire secret")}
        </CopyButton>
      </div>
      <div className="divide-y rounded-lg border">
        {fields.map((field) => (
          <Field key={field.key} label={field.key} value={field.value} />
        ))}
        {!fields.length && <p className="p-3">{t("Empty JSON object.")}</p>}
      </div>
    </>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  const t = useT();
  const [shown, setShown] = useState(false);
  return (
    <div className="flex items-center gap-2 px-3 py-2 font-mono">
      <span className="w-1/3 wrap-anywhere font-medium">{label}</span>
      <span className="min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere">{shown ? value : "••••••••"}</span>
      <RevealButton shown={shown} toggle={() => setShown(!shown)} />
      <CopyButton label={t('Copy "{key}"', { key: label })} value={value} />
    </div>
  );
}

function Properties({ items }: { items: [string, string | undefined][] }) {
  const t = useT();
  return (
    <dl className="space-y-4">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt className="wrap-anywhere text-xs text-muted-foreground">{label}</dt>
          <dd className="flex min-h-7 items-center justify-between gap-2 font-mono wrap-anywhere">
            {value || "—"}
            {value && <CopyButton value={value} label={t('Copy "{key}"', { key: label })} />}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const tabs = ["Secret value", "Basic information", "Tags"] as const;

export function SecretDrawer({
  account,
  secret,
  index,
  count,
  step,
  close,
  onAction,
  revision,
  busy
}: {
  account: AwsAccountSummary;
  secret: SecretSummary;
  index: number;
  count: number;
  step: (offset: number) => void;
  close: () => void;
  onAction: (secret: SecretSummary, action: SecretAction) => void;
  revision: number;
  busy: boolean;
}) {
  const t = useT();
  const [full, setFull] = useState(false);
  const [tab, setTab] = useState<string>(tabs[0]);
  const title = secret.name.split("/").pop() || secret.name;
  const FullIcon = full ? Minimize2 : Maximize2;
  const fullLabel = full ? t("Exit fullscreen") : t("Fullscreen");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        showCloseButton={false}
        overlayClassName="bg-black/10"
        className="left-auto right-0 top-0 flex h-dvh max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-y-0 border-r-0 bg-card p-0 shadow-sm outline-none motion-safe:animate-secret-drawer"
        style={{ width: full ? "100vw" : 520 }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          if (
            busy ||
            event.defaultPrevented ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            isImeComposing(event) ||
            (event.target as HTMLElement).closest('[role="dialog"]') !== event.currentTarget
          )
            return;
          if (event.key === "j" || event.key === "k") {
            event.preventDefault();
            step(event.key === "j" ? 1 : -1);
          }
          if (/^[123]$/.test(event.key)) setTab(tabs[Number(event.key) - 1]);
        }}
      >
        <header className="flex h-12 shrink-0 items-center justify-between border-b px-4 text-muted-foreground [&_button]:size-8 [&_svg]:size-4">
          <div className="flex items-center gap-2">
            <Button
              size="icon"
              variant="ghost"
              aria-label={t("Previous secret")}
              disabled={!index}
              onClick={() => step(-1)}
            >
              <ChevronLeft />
            </Button>
            <span className="text-xs tabular-nums">
              {index + 1} / {count}
            </span>
            <Button
              size="icon"
              variant="ghost"
              aria-label={t("Next secret")}
              disabled={index === count - 1}
              onClick={() => step(1)}
            >
              <ChevronRight />
            </Button>
          </div>
          <div className="flex gap-1">
            <Button
              size="icon"
              variant="ghost"
              aria-label={fullLabel}
              title={fullLabel}
              onClick={() => setFull(!full)}
            >
              <FullIcon />
            </Button>
            <Button size="icon" variant="ghost" aria-label={t("Close")} onClick={close}>
              <X />
            </Button>
          </div>
        </header>
        <div className="space-y-3 px-5 pt-5">
          <DialogTitle className="flex items-center gap-2 text-xl font-bold">
            <KeyRound className="size-5 shrink-0 text-muted-foreground" />
            <span className="truncate" title={title}>
              {title}
            </span>
          </DialogTitle>
          <DialogDescription className="flex items-center gap-2 font-mono text-xs">
            <span className="truncate" title={secret.name}>
              {secret.name}
            </span>
            <CopyButton label={t("Copy secret name")} value={secret.name} />
          </DialogDescription>
          <SecretActions key={secret.arn} secret={secret} onAction={onAction} drawer />
        </div>
        <Tabs value={tab} onValueChange={setTab} className="mt-3 flex min-h-0 flex-1 flex-col text-table">
          <TabsList className="h-11 shrink-0 justify-start gap-5 rounded-none border-b bg-card px-5 py-0">
            {tabs.map((label) => (
              <TabsTrigger
                key={label}
                value={label}
                className="h-full rounded-none px-0 text-[13px] data-[state=active]:shadow-[inset_0_-2px_0_var(--color-primary)] data-[state=active]:bg-transparent data-[state=active]:text-primary"
              >
                {t(label)}
              </TabsTrigger>
            ))}
          </TabsList>
          <div key={secret.arn} className="min-h-0 flex-1 overflow-auto p-5">
            <TabsContent value={tabs[0]} className="mt-0">
              <SecretValues key={revision} arn={secret.arn} />
            </TabsContent>
            <TabsContent value={tabs[1]} className="mt-0">
              <Properties
                items={[
                  [t("Name"), secret.name],
                  ["ARN", secret.arn],
                  [t("Description"), secret.description],
                  [t("Account"), account.name],
                  [t("Region"), account.region],
                  [
                    t("Last changed"),
                    secret.lastChangedDate && new Date(secret.lastChangedDate).toLocaleString()
                  ]
                ]}
              />
            </TabsContent>
            <TabsContent value={tabs[2]} className="mt-0">
              {secret.tags.length ? (
                <Properties items={secret.tags.map((tag) => [tag.key, tag.value])} />
              ) : (
                t("untagged")
              )}
            </TabsContent>
          </div>
        </Tabs>
        <footer className="flex h-10 shrink-0 items-center gap-2 border-t bg-muted/40 px-5 text-xs text-muted-foreground">
          <Key>J</Key>
          <Key>K</Key>
          {t("Switch secrets")} <Key>1–3</Key>
          {t("Switch tabs")} <Key>Esc</Key>
          {t("Close")}
        </footer>
      </DialogContent>
    </Dialog>
  );
}
