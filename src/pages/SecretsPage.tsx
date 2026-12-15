import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderTree,
  KeyRound,
  List,
  Plus,
  RefreshCw,
  Search
} from "lucide-react";
import { KeyboardShortcutKey as Key } from "@/components/help/KeyboardShortcutKey";
import { SecretActions, type SecretAction } from "@/components/secrets/SecretControls";
import { SecretDrawer } from "@/components/secrets/SecretDrawer";
import { SecretEditorDialog, type EditorTarget } from "@/components/secrets/SecretEditorDialog";
import { MigrateSecretDialog } from "@/components/secrets/MigrateSecretDialog";
import { DeleteSecretDialog } from "@/components/secrets/DeleteSecretDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useActiveAwsAccount } from "@/hooks/useAwsSettings";
import { useSubmitUser } from "@/hooks/useJobConfigTemplates";
import { useSecrets } from "@/hooks/useSecrets";
import { useT } from "@/i18n";
import { formatModShortcut, historyShortcutBlocked, isFocusSearchKey } from "@/lib/keyboardShortcut";
import { cn } from "@/lib/utils";
import { formatAppError } from "@/services/appErrorMessage";
import { buildSecretTreeRows, type SecretTreeRow } from "@/services/secretNameTree";
import type { AwsAccountSummary, SecretSummary } from "@/types/domain";

export {
  defaultSecretKvPairs,
  pairsFromSecretJson,
  pairsToSecretJson,
  secretArnSegment,
  type SecretKvPair
} from "@/services/secretEditor";
export { deleteConfirmationMatches } from "@/components/secrets/DeleteSecretDialog";

function creator(secret: SecretSummary) {
  return secret.tags.find((tag) => tag.key === "createdBy")?.value;
}

export function isCreatedBy(secret: SecretSummary, localUser: string | undefined) {
  return !!localUser && creator(secret) === localUser;
}

function rowId(row: SecretTreeRow) {
  return "prefix" in row ? "folder:" + row.prefix : row.secret.arn;
}

function Highlight({ text, query }: { text: string; query: string }) {
  const index = text.toLowerCase().indexOf(query);
  if (!query || index < 0) return text;
  return (
    <>
      {text.slice(0, index)}
      <mark className="rounded-sm bg-primary/15 text-job-running">
        {text.slice(index, index + query.length)}
      </mark>
      {text.slice(index + query.length)}
    </>
  );
}

function Changed({ value }: { value?: string }) {
  const t = useT();
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const two = (n: number) => String(n).padStart(2, "0");
  const time = two(date.getHours()) + ":" + two(date.getMinutes());
  const day = two(date.getMonth() + 1) + "/" + two(date.getDate());
  let label = date.getFullYear() + "/" + day;
  if (date.toDateString() === today.toDateString()) label = time + ":" + two(date.getSeconds());
  else if (date.toDateString() === yesterday.toDateString()) label = t("Yesterday") + " " + time;
  else if (date.getFullYear() === today.getFullYear()) label = day + " " + time;
  return (
    <time dateTime={value} title={date.toLocaleString()}>
      {label}
    </time>
  );
}

export function SecretsPage() {
  const t = useT();
  const { data: account } = useActiveAwsAccount();
  if (!account)
    return (
      <div>
        <h1 className="text-xl font-bold">{t("Secrets")}</h1>
        <p className="mt-4 text-sm text-muted-foreground">
          {t("No active account. Configure Settings first.")}
        </p>
      </div>
    );
  return <AccountSecretsPage key={JSON.stringify([account.id, account.region])} account={account} />;
}

function AccountSecretsPage({ account }: { account: AwsAccountSummary }) {
  const t = useT();
  const query = useSecrets();
  const { data: user } = useSubmitUser();
  const context = account.name + " · " + account.region;
  const [search, setSearch] = useState("");
  const needle = search.trim().toLowerCase();
  const [mine, setMine] = useState(false);
  const treeKey = "emr-eks:secrets-tree-view:" + account.id;
  const [tree, setTree] = useState(() => {
    try {
      return localStorage.getItem(treeKey) === "true";
    } catch {
      return false;
    }
  });
  const [folders, setFolders] = useState(new Set<string>());
  const [searchFolders, setSearchFolders] = useState(new Set<string>());
  const collapsed = needle ? searchFolders : folders;
  const setCollapsed = needle ? setSearchFolders : setFolders;
  const [selected, setSelected] = useState("");
  const [drawer, setDrawer] = useState(false);
  const [revision, setRevision] = useState(0);
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const [deleting, setDeleting] = useState<SecretSummary | null>(null);
  const [migration, setMigration] = useState<{ source: SecretSummary; destination?: SecretSummary } | null>(
    null
  );
  const viewport = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = viewport.current!;
    const measure = () => setWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const matches = useMemo(
    () =>
      (query.data ?? []).filter(
        (secret) =>
          !needle ||
          [secret.name, secret.arn, secret.description].some((text) => text?.toLowerCase().includes(needle))
      ),
    [query.data, needle]
  );
  const own = useMemo(() => matches.filter((secret) => isCreatedBy(secret, user)), [matches, user]);
  const filtered = mine ? own : matches;
  const allRows = useMemo<SecretTreeRow[]>(
    () =>
      tree
        ? buildSecretTreeRows(filtered)
        : filtered.map((secret) => ({ secret, label: secret.name, depth: 0 })),
    [tree, filtered]
  );
  const rows = useMemo(() => {
    let hiddenAfter = Infinity;
    return allRows.filter((row) => {
      if (row.depth > hiddenAfter) return false;
      hiddenAfter = "prefix" in row && collapsed.has(row.prefix) ? row.depth : Infinity;
      return true;
    });
  }, [allRows, collapsed]);
  const leaves = useMemo(() => rows.flatMap((row) => ("secret" in row ? [row.secret] : [])), [rows]);
  const index = leaves.findIndex((secret) => secret.arn === selected);
  const current = drawer ? leaves[index] : undefined;
  const showTime = width >= (current ? 460 : 650);
  const showCreator = width >= 850 && !current;
  const showDescription = width >= 1000 && !current;
  const columns = 1 + Number(!current) + Number(showTime) + Number(showCreator) + Number(showDescription);
  useLayoutEffect(() => {
    if (drawer && !current) setDrawer(false);
    viewport.current
      ?.querySelector<HTMLElement>('tr[aria-selected="true"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [selected, drawer, current]);
  function resetPosition() {
    setSelected("");
    if (viewport.current) viewport.current.scrollTop = 0;
  }
  function changeSearch(value: string) {
    setSearch(value);
    setSearchFolders(new Set());
    resetPosition();
  }
  function toggleFolder(prefix: string) {
    const next = new Set(collapsed);
    if (next.has(prefix)) next.delete(prefix);
    else next.add(prefix);
    setCollapsed(next);
  }
  const action = useCallback((secret: SecretSummary, kind: SecretAction) => {
    setSelected(secret.arn);
    if (kind === "view") setDrawer(true);
    else if (kind === "migrate") setMigration({ source: secret });
    else if (kind === "delete") setDeleting(secret);
    else setEditor({ mode: kind, secret });
  }, []);
  function closeDrawer() {
    setDrawer(false);
    viewport.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (historyShortcutBlocked(event) || drawer || editor || deleting || migration) return;
      if (isFocusSearchKey(event)) {
        event.preventDefault();
        searchInput.current?.select();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target as HTMLElement;
      if (target === searchInput.current && event.key === "Escape") {
        event.preventDefault();
        changeSearch("");
        viewport.current?.focus();
        return;
      }
      if (target.closest?.("input,textarea,select,[contenteditable],[role=tablist]")) return;
      const position = rows.findIndex((row) => rowId(row) === selected);
      const row = rows[position];
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (!rows.length) return;
        event.preventDefault();
        const next =
          position < 0
            ? 0
            : Math.max(0, Math.min(rows.length - 1, position + (event.key === "ArrowDown" ? 1 : -1)));
        viewport.current?.focus({ preventScroll: true });
        setSelected(rowId(rows[next]));
      } else if (row && event.key === "Enter" && !target.closest?.("button,a")) {
        event.preventDefault();
        if ("secret" in row) action(row.secret, "view");
        else toggleFolder(row.prefix);
      } else if (row && "prefix" in row && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
        event.preventDefault();
        if (collapsed.has(row.prefix) === (event.key === "ArrowRight")) toggleFolder(row.prefix);
      }
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  });
  const groups = allRows.flatMap((row) => ("prefix" in row ? [row.prefix] : []));
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      <header className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight">{t("Secrets")}</h1>
          <p className="mt-1 truncate text-xs text-muted-foreground" title={context}>
            {context}
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="icon"
            className="size-9 bg-card"
            disabled={query.isFetching}
            title={t("Refresh")}
            aria-label={t("Refresh")}
            onClick={() => query.refetch()}
          >
            <RefreshCw className={cn("size-4", query.isFetching && "animate-spin")} />
          </Button>
          <Button size="sm" onClick={() => setEditor({ mode: "create" })}>
            <Plus className="size-4" />
            {t("Create Secret")}
          </Button>
        </div>
      </header>
      <div className="flex items-center gap-3 [&_[role=tablist]]:h-9 [&_[role=tab]]:h-7 [&_[role=tab]]:gap-1.5 [&_[role=tab]]:px-2.5 [&_[role=tab]]:text-table">
        <Tabs
          value={mine ? "mine" : "all"}
          onValueChange={(value) => {
            setMine(value === "mine");
            resetPosition();
          }}
        >
          <TabsList aria-label={t("Creator")}>
            <TabsTrigger value="all">
              {t("All")}
              <span className="text-xs tabular-nums text-muted-foreground">
                {query.data ? matches.length : "—"}
              </span>
            </TabsTrigger>
            <TabsTrigger value="mine" disabled={!user}>
              {t("Mine only")}
              <span className="text-xs tabular-nums text-muted-foreground">
                {user && query.data ? own.length : "—"}
              </span>
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <Tabs
          value={tree ? "tree" : "list"}
          onValueChange={(value) => {
            setTree(value === "tree");
            resetPosition();
            try {
              localStorage.setItem(treeKey, String(value === "tree"));
            } catch {
              /* Storage is optional. */
            }
          }}
        >
          <TabsList aria-label={t("View")}>
            <TabsTrigger value="list">
              <List className="size-3.5" />
              {t("List")}
            </TabsTrigger>
            <TabsTrigger value="tree">
              <FolderTree className="size-3.5" />
              {t("Tree view")}
            </TabsTrigger>
          </TabsList>
        </Tabs>
        {tree && !current && (
          <div className="flex text-muted-foreground [&_button]:h-8 [&_button]:px-2 [&_button]:text-xs">
            <Button
              variant="ghost"
              size="sm"
              disabled={!collapsed.size}
              onClick={() => setCollapsed(new Set())}
            >
              {t("Expand all")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={!groups.length}
              onClick={() => {
                setCollapsed(new Set(groups));
                resetPosition();
              }}
            >
              {t("Collapse all")}
            </Button>
          </div>
        )}
        <div className="relative ml-auto w-80 min-w-0">
          <Search className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
          <Input
            ref={searchInput}
            type="search"
            placeholder={t("Search name, description or ARN")}
            aria-label={t("Search name, description or ARN")}
            value={search}
            onChange={(event) => changeSearch(event.target.value)}
            className="h-9 bg-card pr-14 pl-9 text-table"
          />
          <Key className="pointer-events-none absolute right-2 top-1.5">{formatModShortcut("F")}</Key>
        </div>
      </div>
      {query.isError && (
        <div
          role="alert"
          className="flex items-center justify-between rounded-md border p-2 text-table text-job-failed"
        >
          {formatAppError(query.error, "Failed to list secrets.")}
          <Button variant="outline" size="sm" onClick={() => query.refetch()}>
            {t("Retry")}
          </Button>
        </div>
      )}
      <section
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border bg-card shadow-xs",
          current && "mr-[520px]"
        )}
      >
        <div
          ref={viewport}
          tabIndex={0}
          role="region"
          aria-label={t("Secrets")}
          className="min-h-0 flex-1 scroll-pt-9 overflow-auto outline-none [scrollbar-width:thin] focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary/30"
        >
          <table className="w-full table-fixed text-left text-table">
            <thead className="sticky top-0 z-10 bg-muted text-xs text-muted-foreground [&_th]:h-9 [&_th]:px-3 [&_th]:font-medium">
              <tr>
                <th>{t("Name")}</th>
                {showDescription && <th className="w-[20%]">{t("Description")}</th>}
                {showCreator && <th className="w-[15%]">{t("Creator")}</th>}
                {showTime && <th className="w-36">{t("Last changed")}</th>}
                {!current && <th className="w-40">{t("Actions")}</th>}
              </tr>
            </thead>
            <tbody>
              {!rows.length && !query.isError && (
                <tr>
                  <td colSpan={columns} className="py-14 text-center text-muted-foreground">
                    {query.isLoading ? (
                      t("Loading secrets…")
                    ) : needle || mine ? (
                      <>
                        {t("No matching secrets")}{" "}
                        <Button
                          variant="link"
                          size="sm"
                          onClick={() => {
                            setMine(false);
                            changeSearch("");
                          }}
                        >
                          {t("Clear filters")}
                        </Button>
                      </>
                    ) : (
                      t("No secrets in this account region yet.")
                    )}
                  </td>
                </tr>
              )}
              {rows.map((row) => {
                const id = rowId(row);
                const selectedRow = selected === id;
                const indent = { paddingLeft: Math.min(row.depth * 16, width * 0.2) };
                const guide = row.depth > 0 && (
                  <span
                    aria-hidden
                    className="absolute inset-y-0 border-l"
                    style={{ left: indent.paddingLeft - 9 }}
                  />
                );
                const style = cn(
                  "border-b last:border-0 hover:bg-primary/5",
                  selectedRow && "bg-primary/10 hover:bg-primary/10"
                );
                if ("prefix" in row) {
                  const open = !collapsed.has(row.prefix);
                  const Chevron = open ? ChevronDown : ChevronRight;
                  return (
                    <tr key={id} aria-selected={selectedRow} className={cn("bg-muted/30", style)}>
                      <td colSpan={columns} className="px-3 py-0">
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-label={row.label}
                          title={row.prefix}
                          style={indent}
                          className="relative flex h-[33px] w-full cursor-pointer items-center gap-2 font-medium [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground"
                          onClick={() => {
                            setSelected(id);
                            toggleFolder(row.prefix);
                          }}
                        >
                          {guide}
                          <Chevron />
                          <Folder />
                          <span className="truncate">
                            <Highlight text={row.label} query={needle} />
                          </span>
                          <span className="text-xs text-muted-foreground">{row.count}</span>
                        </button>
                      </td>
                    </tr>
                  );
                }
                const { secret, label } = row;
                const split = label.endsWith("/") ? 0 : label.lastIndexOf("/") + 1;
                const author = creator(secret);
                return (
                  <tr
                    key={id}
                    aria-selected={selectedRow}
                    className={cn(style, "h-10 cursor-pointer [&_td]:px-3 [&_td]:py-0")}
                    onClick={() => {
                      setSelected(id);
                      viewport.current?.focus({ preventScroll: true });
                    }}
                    onDoubleClick={() => action(secret, "view")}
                  >
                    <td>
                      <div className="relative flex h-[39px] min-w-0 items-center gap-2" style={indent}>
                        {guide}
                        <KeyRound className="size-3.5 shrink-0 text-muted-foreground" />
                        <span
                          className={cn(
                            "flex min-w-0 font-medium",
                            selectedRow && "font-semibold text-job-running"
                          )}
                          title={secret.name}
                        >
                          {split > 0 && (
                            <span className="min-w-0 truncate font-normal text-muted-foreground">
                              <Highlight text={label.slice(0, split)} query={needle} />
                            </span>
                          )}
                          <span className="max-w-full shrink-0 truncate">
                            <Highlight text={label.slice(split)} query={needle} />
                          </span>
                        </span>
                      </div>
                    </td>
                    {showDescription && (
                      <td className="truncate text-muted-foreground" title={secret.description}>
                        <Highlight text={secret.description || "—"} query={needle} />
                      </td>
                    )}
                    {showCreator && (
                      <td>
                        <div className="flex items-center gap-1">
                          <span className="truncate" title={author}>
                            {author || "—"}
                          </span>
                          {isCreatedBy(secret, user) && (
                            <span className="rounded bg-primary/10 px-1 text-xs text-job-running">
                              {t("Me")}
                            </span>
                          )}
                        </div>
                      </td>
                    )}
                    {showTime && (
                      <td className="text-muted-foreground tabular-nums">
                        <Changed value={secret.lastChangedDate} />
                      </td>
                    )}
                    {!current && (
                      <td
                        onClick={(event) => event.stopPropagation()}
                        onDoubleClick={(event) => event.stopPropagation()}
                      >
                        <SecretActions secret={secret} onAction={action} />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <footer className="flex h-10 shrink-0 items-center justify-between border-t bg-muted/40 px-3 text-xs text-muted-foreground">
          <span>{query.data ? t("{count} secrets", { count: filtered.length }) : "—"}</span>
          {!current && (
            <div className="flex items-center gap-2">
              <Key>↑</Key>
              <Key>↓</Key>
              {t("Select")}
              <Key>Enter</Key>
              {t("View details")}
              <Key>{formatModShortcut("F")}</Key>
              {t("Search")}
            </div>
          )}
        </footer>
      </section>
      {current && (
        <SecretDrawer
          account={account}
          secret={current}
          index={index}
          count={leaves.length}
          step={(offset) => {
            const next = leaves[index + offset];
            if (next) setSelected(next.arn);
          }}
          close={closeDrawer}
          busy={!!editor || !!deleting || !!migration}
          revision={revision}
          onAction={action}
        />
      )}
      {editor && (
        <SecretEditorDialog
          target={editor}
          context={context}
          user={user}
          close={() => setEditor(null)}
          saved={() => {
            if (editor.mode === "edit") setRevision((value) => value + 1);
            setEditor(null);
          }}
        />
      )}
      {migration && !migration.destination && (
        <MigrateSecretDialog
          source={migration.source}
          account={account}
          close={() => setMigration(null)}
          created={(destination) => setMigration({ source: migration.source, destination })}
        />
      )}
      {migration?.destination && (
        <DeleteSecretDialog
          pendingDelete={migration.source}
          context={context}
          migration={{ destination: migration.destination, accountId: account.id, region: account.region }}
          closeDelete={() => setMigration(null)}
          onDeleted={() => {
            setMigration(null);
            closeDrawer();
            setSelected("");
          }}
        />
      )}
      {deleting && (
        <DeleteSecretDialog
          pendingDelete={deleting}
          context={context}
          closeDelete={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            closeDrawer();
            setSelected("");
          }}
        />
      )}
    </div>
  );
}
