import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Copy, Ellipsis, Info, LogOut, Pencil, Search, Shield, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from "@/components/ui/table";
import { KeyboardShortcutKey } from "@/components/help/KeyboardShortcutKey";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { formatModShortcut, isFocusSearchKey, isImeComposing } from "@/lib/keyboardShortcut";
import { authMethodLabel } from "@/services/credentialValidation";
import type { AwsAccountSummary as Account } from "@/types/domain";
import { canActivateAwsAccount } from "./AwsAccountActivation";
import { useSessionRemaining } from "./SessionExpiryLabel";

type Actions = {
  activate: (account: Account) => void;
  edit: (account: Account) => void;
  remove: (account: Account) => void;
  signIn: (account: Account) => void;
  signOut: (account: Account) => void;
  verify: (account: Account) => void;
  signingIn?: string;
  cancelLogin: (account: Account) => void;
  busy: boolean;
};

function accountId(account: Account) {
  return account.identity?.account || account.ssoAccountId;
}

function AccountSession({
  account,
  actions,
  onInfo,
  copy
}: {
  account: Account;
  actions: Actions;
  onInfo: () => void;
  copy: (value: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const id = accountId(account);
  const arn = account.identity?.arn;
  const sso = account.authMethod === "sso";
  const mfa =
    account.authMethod === "mfaSession" || (account.authMethod === "assumeRole" && Boolean(account.mfaSerial));
  const session = useSessionRemaining(account.sessionExpiresAt);
  const expired = session?.tone === "expired";
  const signIn = sso && (!account.identity || expired || account.isActive);
  const verify = mfa && (expired || !account.sessionExpiresAt || account.isActive);
  const primary = account.isActive ? t("Reauthenticate") : signIn ? t("Sign in") : verify ? t("Verify") : t("Use");
  const name = account.name;
  return (
    <>
      <TableCell className="text-muted-foreground">
        {account.authMethod === "mfaSession" ? "MFA" : authMethodLabel(account.authMethod)}
        {session ? (
          <span
            title={new Date(account.sessionExpiresAt!).toLocaleString()}
            className={cn("text-xs", expired && "text-destructive", session.tone === "warn" && "text-amber-700")}
          >
            {" "}
            · {expired ? t("Expired") : session.durationLabel}
          </span>
        ) : sso && !account.identity ? (
          <span className="text-xs"> · {t("Signed out")}</span>
        ) : null}
      </TableCell>
      <TableCell>
        <div
          className="flex items-center justify-end gap-1"
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {actions.signingIn === account.id ? (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 px-1 text-table"
              onClick={() => actions.cancelLogin(account)}
            >
              {t("Cancel login")}
            </Button>
          ) : (
            canActivateAwsAccount(account) && (
              <Button
                variant="ghost"
                size="sm"
                className="h-8 px-1 text-table text-job-running"
                disabled={actions.busy}
                aria-label={t("{action} {name}", { action: primary, name })}
                onClick={() => (signIn ? actions.signIn : verify ? actions.verify : actions.activate)(account)}
              >
                {primary}
              </Button>
            )
          )}
          <Button
            size="icon"
            variant="ghost"
            className="size-7 text-muted-foreground"
            title={t("Edit")}
            aria-label={t("Edit {name}", { name })}
            onClick={() => actions.edit(account)}
          >
            <Pencil className="size-4" />
          </Button>
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                className="size-7 text-muted-foreground"
                title={t("More actions")}
                aria-label={t("More actions for {name}", { name })}
              >
                <Ellipsis className="size-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              aria-label={t("More actions for {name}", { name })}
              className="flex w-52 flex-col rounded-lg p-1 [&_button]:h-8 [&_button]:justify-start [&_button]:px-2 [&_button]:text-table [&_svg]:size-4"
              onClick={() => setOpen(false)}
            >
              <Button variant="ghost" onClick={onInfo}>
                <Info />
                {t("Account details")}
              </Button>
              {id && (
                <Button variant="ghost" onClick={() => copy(id)}>
                  <Copy />
                  {t("Copy account ID")}
                </Button>
              )}
              {arn && (
                <Button variant="ghost" onClick={() => copy(arn)}>
                  <Copy />
                  {t("Copy ARN")}
                </Button>
              )}
              {mfa && (
                <Button variant="ghost" disabled={actions.busy} onClick={() => actions.verify(account)}>
                  <Shield />
                  {t("Enter MFA code")}
                </Button>
              )}
              {sso && account.identity && (
                <Button variant="ghost" disabled={actions.busy} onClick={() => actions.signOut(account)}>
                  <LogOut />
                  {t("Sign out")}
                </Button>
              )}
              <div className="my-1 border-t" />
              <Button
                variant="ghost"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={() => actions.remove(account)}
              >
                <Trash2 />
                {t("Delete account")}
              </Button>
            </PopoverContent>
          </Popover>
        </div>
      </TableCell>
    </>
  );
}

export function AccountList({
  accounts,
  actions,
  loading,
  error
}: {
  accounts: Account[];
  actions: Actions;
  loading: boolean;
  error: ReactNode;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string>();
  const [infoId, setInfoId] = useState<string>();
  const info = accounts.find((a) => a.id === infoId);
  const input = useRef<HTMLInputElement>(null);
  const table = useRef<HTMLTableElement>(null);
  // Size from the full list so filtering never moves the preferences below it.
  const visibleRows = accounts.length ? Math.min(accounts.length, 10) : 2;
  const term = query.trim().toLowerCase();
  const rows = term
    ? accounts.filter((a) =>
        [a.name, accountId(a), a.region, a.accessKeyIdMasked, authMethodLabel(a.authMethod)].some((v) =>
          v?.toLowerCase().includes(term)
        )
      )
    : accounts;
  function search(value: string) {
    setQuery(value);
    setSelected(undefined);
    if (table.current?.parentElement) table.current.parentElement.scrollTop = 0;
  }
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t("Copied"));
    } catch {
      toast.error(t("Copy failed"));
    }
  }
  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        isImeComposing(e) ||
        document.querySelector('[role="dialog"],[role="menu"],[role="listbox"]')
      )
        return;
      if (isFocusSearchKey(e)) {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const target = e.target;
      const arrow = e.key === "ArrowDown" || e.key === "ArrowUp";
      if (
        target instanceof Element &&
        !(arrow && target.closest("aside")) &&
        target.closest('input,textarea,select,button,a,[contenteditable="true"],[role="radiogroup"]')
      )
        return;
      const index = rows.findIndex((a) => a.id === selected);
      if (e.key === "Escape") {
        if (query) search("");
        else setSelected(undefined);
        return;
      }
      if (index >= 0 && !e.repeat && e.key.toLowerCase() === "e") {
        e.preventDefault();
        actions.edit(rows[index]);
        return;
      }
      if (e.key === "Enter" && index >= 0 && !actions.busy && !e.repeat) {
        e.preventDefault();
        actions.activate(rows[index]);
        return;
      }
      if (!rows.length || !arrow) return;
      e.preventDefault();
      const next = index < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, index + (e.key === "ArrowDown" ? 1 : -1)));
      setSelected(rows[next].id);
      const row = table.current?.tBodies[0].rows[next];
      row?.focus({ preventScroll: true });
      row?.scrollIntoView?.({ block: "nearest" });
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  });
  return (
    <section className="flex min-h-0 flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          {t("AWS accounts")}
          <span className="rounded-md bg-muted px-1.5 text-xs font-medium tabular-nums text-muted-foreground">
            {accounts.length}
          </span>
        </h2>
        <div className="relative flex w-80 items-center">
          <Search className="pointer-events-none absolute left-3 size-4 text-muted-foreground" />
          <Input
            ref={input}
            value={query}
            onChange={(e) => search(e.target.value)}
            className="h-9 rounded-lg bg-card pl-9 pr-14 text-table"
            aria-label={t("Search accounts")}
            placeholder={t("Search by name, ID or region")}
            onKeyDown={(e) => {
              if (e.key === "Escape" && !isImeComposing(e)) {
                e.stopPropagation();
                if (query) search("");
                else input.current?.blur();
              }
            }}
          />
          {query ? (
            <Button
              variant="ghost"
              size="icon"
              className="absolute right-1 size-7"
              aria-label={t("Clear search")}
              onClick={() => {
                search("");
                input.current?.focus();
              }}
            >
              <X className="size-4" />
            </Button>
          ) : (
            <KeyboardShortcutKey className="pointer-events-none absolute right-2">
              {formatModShortcut("F")}
            </KeyboardShortcutKey>
          )}
        </div>
      </div>
      <div
        className="@container/accounts flex min-h-0 flex-col overflow-hidden rounded-xl border bg-card"
        style={{ "--account-rows": visibleRows } as CSSProperties}
      >
        {error}
        <Table
          ref={table}
          aria-label={t("AWS accounts")}
          className="table-fixed text-table tabular-nums"
          containerClassName="account-switch-list min-h-0 h-[calc(var(--spacing)*(9+10*var(--account-rows)))]"
        >
          <TableHeader className="sticky top-0 z-10 bg-muted text-xs">
            <TableRow className="[&>th]:h-9 [&>th]:px-3">
              <TableHead>{t("Account Name")}</TableHead>
              <TableHead className="hidden w-36 @[56rem]/accounts:table-cell">{t("AWS account ID")}</TableHead>
              <TableHead className="hidden w-36 @[45rem]/accounts:table-cell">{t("Region")}</TableHead>
              <TableHead className="w-40">{t("Auth method")}</TableHead>
              <TableHead className="w-44 text-right">{t("Actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((a) => {
              const id = accountId(a);
              return (
                <TableRow
                  key={a.id}
                  tabIndex={-1}
                  aria-selected={a.id === selected}
                  className={cn(
                    "scroll-mt-9 cursor-default [&>td]:h-10 [&>td]:px-3 [&>td]:py-0.5",
                    a.isActive && "bg-primary/8 hover:bg-primary/10",
                    a.id === selected && "outline-2 -outline-offset-2 outline-ring/70"
                  )}
                  onClick={(e) => {
                    setSelected(a.id);
                    e.currentTarget.focus({ preventScroll: true });
                  }}
                  onDoubleClick={() => {
                    if (!actions.busy) actions.activate(a);
                  }}
                >
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <span title={a.name} className={cn("truncate font-medium", a.isActive && "font-semibold")}>
                        {a.name}
                      </span>
                      {a.isActive && (
                        <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-job-running">
                          <span className="size-1.5 rounded-full bg-primary" />
                          {t("Current")}
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell
                    className="hidden font-mono @[56rem]/accounts:table-cell"
                    onDoubleClick={(e) => e.stopPropagation()}
                  >
                    {id ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t("Copy account ID") + " " + id}
                        className="group -ml-1 h-8 gap-1 px-1 font-mono text-table font-normal"
                        title={t("Copy account ID")}
                        onClick={(e) => {
                          e.stopPropagation();
                          void copy(id);
                        }}
                      >
                        {id}
                        <Copy className="size-3.5 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
                      </Button>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell
                    className="hidden truncate font-mono text-muted-foreground @[45rem]/accounts:table-cell"
                    title={a.region}
                  >
                    {a.region}
                  </TableCell>
                  <AccountSession account={a} actions={actions} copy={copy} onInfo={() => setInfoId(a.id)} />
                </TableRow>
              );
            })}
            {!rows.length && !error && (
              <TableRow>
                <TableCell colSpan={5} className={cn("py-0 text-center text-muted-foreground", accounts.length ? "h-10" : "h-20")}>
                  {loading
                    ? t("Loading accounts...")
                    : term
                      ? t("No matching AWS accounts")
                      : t("Add an AWS account or import a CLI profile to get started.")}
                  {term && (
                    <Button variant="link" size="sm" onClick={() => search("")}>
                      {t("Clear search")}
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        <footer className="flex h-9 shrink-0 items-center gap-2 border-t bg-muted/30 px-3 text-xs text-muted-foreground">
          <span className="mr-auto tabular-nums">{t("{count} accounts", { count: rows.length })}</span>
          <span className="hidden @[48rem]/accounts:inline">{t("Double-click to activate")}</span>
          <KeyboardShortcutKey>↑ ↓</KeyboardShortcutKey>
          {t("Select")}
          <KeyboardShortcutKey>Enter</KeyboardShortcutKey>
          {t("Activate")}
          <KeyboardShortcutKey>E</KeyboardShortcutKey>
          {t("Edit")}
        </footer>
      </div>
      <Dialog
        open={!!info}
        onOpenChange={(open) => {
          if (!open) setInfoId(undefined);
        }}
      >
        {info && (
          <DialogContent className="max-h-[85vh] overflow-y-auto rounded-xl bg-card p-5">
            <DialogHeader>
              <DialogTitle>{t("Account details")}</DialogTitle>
              <DialogDescription className="break-all">{info.name}</DialogDescription>
            </DialogHeader>
            <dl className="divide-y text-table">
              {[
                [t("AWS account ID"), accountId(info)],
                [t("Region"), info.region],
                [t("Auth method"), authMethodLabel(info.authMethod)],
                [t("Access Key ID (masked)"), info.accessKeyIdMasked],
                ["ARN", info.identity?.arn],
                [t("Role ARN"), info.roleArn]
              ].map(
                ([label, value]) =>
                  value && (
                    <div className="grid grid-cols-[9rem_1fr] gap-3 py-2" key={label}>
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="select-text break-all font-mono">{value}</dd>
                    </div>
                  )
              )}
            </dl>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}
