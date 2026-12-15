import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { dbKindLabel } from "../DbKindIcon";
import { useState } from "react";
import { Network, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import {
  useDbConnections,
  useDbGateOverrides,
  useDeleteDbConnection,
  useGateLadder,
  useNetworkProfiles,
  useSetDbGateOverrides
} from "@/hooks/useDbHub";
import { useActiveAwsAccount } from "@/hooks/useAwsSettings";
import { useT } from "@/i18n";
import { clearDbWorkspace } from "@/services/dbWorkspaceCache";
import { formatAppError } from "@/services/appErrorMessage";
import type { DbConnection } from "@/types/domain";
import { ConnectionRow } from "./ConnectionRow";
import { ConnectionFormDialog } from "./ConnectionFormDialog";
import { NetworkProfilesSection } from "./NetworkProfilesSection";
import { GateRulesDialog } from "@/components/dbhub/GateRulesDialog";

export function OverviewPanel({ onOpen }: { onOpen?: (id: string) => void } = {}) {
  const t = useT();
  const connectionsQuery = useDbConnections();
  const profilesQuery = useNetworkProfiles();
  const deleteConnection = useDeleteDbConnection();
  const activeAccount = useActiveAwsAccount();
  const accountId = activeAccount.data?.id;
  const connections = connectionsQuery.data ?? [];
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("all");
  const filtered = connections.filter(
    (item) =>
      (kind === "all" || item.kind === kind) &&
      [item.name, item.host + ":" + item.port, item.database]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase())
  );
  const profiles = profilesQuery.data ?? [];

  const [wizardOpen, setWizardOpen] = useState(false);
  const [editing, setEditing] = useState<DbConnection>();
  const [profilesOpen, setProfilesOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const ladder = useGateLadder();
  const gateOverrides = useDbGateOverrides();
  const setGateOverrides = useSetDbGateOverrides();
  const [pendingDelete, setPendingDelete] = useState<DbConnection>();

  const openCreate = () => {
    setEditing(undefined);
    setWizardOpen(true);
  };
  const openEdit = (connection: DbConnection) => {
    setEditing(connection);
    setWizardOpen(true);
  };
  const openDelete = (connection: DbConnection) => {
    setEditing(undefined);
    setPendingDelete(connection);
  };
  const confirmDelete = () => {
    if (!pendingDelete) return;
    deleteConnection.mutate(pendingDelete.id, {
      onSuccess: () => {
        toast.success(t('Connection "{name}" deleted.', { name: pendingDelete.name }));
        // Its dynamic tab is gone; drop the cached workspace so a stale draft
        // never reappears if the user later recreates the connection.
        if (accountId) clearDbWorkspace(accountId, pendingDelete.id);
        setPendingDelete(undefined);
      },
      onError: (error) => toast.error(formatAppError(error, "Failed to delete connection."))
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <section aria-label={t("Database connections")} className="flex min-h-0 flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold">{t("Database connections")}</h2>
            <p className="text-xs text-muted-foreground">
              {connections.length === 0
                ? t("No connections for this AWS account yet.")
                : t("{count} connection(s), pinned to tabs: {pinned}", {
                    count: connections.length,
                    pinned: connections.filter((connection) => connection.showAsTab).length
                  })}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={t("Manage Network Profiles")}
                  onClick={() => setProfilesOpen(true)}
                >
                  <Network className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {t("Network Profiles ({count}) — SSH tunnels & SOCKS5 proxies", {
                  count: profiles.length
                })}
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={t("Gate rules")}
                  onClick={() => setRulesOpen(true)}
                >
                  <ShieldCheck className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {t("Gate rules ({count}) — what every database may run", {
                  count: Object.keys(gateOverrides.data ?? {}).length
                })}
              </TooltipContent>
            </Tooltip>
            <Button type="button" size="sm" onClick={openCreate}>
              {t("Add Connection")}
            </Button>
          </div>
        </div>
        {connectionsQuery.isLoading ? (
          <p className="text-xs text-muted-foreground">{t("Loading connections…")}</p>
        ) : null}
        {connectionsQuery.error ? <p className="text-sm text-destructive">Failed to load connections.</p> : null}
        {connections.length > 0 ? (
          <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border bg-card">
            <div className="flex items-center gap-2 p-2 border-b">
              <Input
                aria-label={t("Search connections")}
                placeholder={t("Search by name or address")}
                className="h-8 max-w-xs"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <Select value={kind} onValueChange={setKind}>
                <SelectTrigger aria-label={t("Database type")} className="h-8 w-40 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("All types")}</SelectItem>
                  {Array.from(new Set(connections.map((item) => item.kind))).map((value) => (
                    <SelectItem key={value} value={value}>
                      {dbKindLabel(value)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="workspace-scroll overflow-auto">
              <table className="w-full table-fixed text-left">
                <thead className="sticky top-0 z-10 h-9 bg-muted text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4">{t("Connection")}</th>
                    <th className="w-[22%] px-2">{t("Network")}</th>
                    <th className="w-24 px-2">{t("Access")}</th>
                    <th className="w-24 px-2">AI</th>
                    <th className="w-48 pr-4 text-right">{t("Actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-sm text-muted-foreground">
                        {t("No matching connections")}
                      </td>
                    </tr>
                  )}
                  {filtered.map((connection) => (
                    <ConnectionRow
                      key={connection.id}
                      onOpen={onOpen}
                      connection={connection}
                      profiles={profiles}
                      onEdit={openEdit}
                      onDelete={openDelete}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </section>

      <Dialog open={profilesOpen} onOpenChange={setProfilesOpen}>
        {/* Same clamp as the connection form: the board is tall enough to run
            off a laptop screen, and it must not touch the window edges. */}
        <DialogContent className="max-h-[85vh] workspace-scroll w-[calc(100vw-2rem)] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("Network Profiles")}</DialogTitle>
            <DialogDescription>
              {t("SSH tunnels and SOCKS5 proxies this account's connections can dial through.")}
            </DialogDescription>
          </DialogHeader>
          <NetworkProfilesSection />
        </DialogContent>
      </Dialog>

      <ConnectionFormDialog open={wizardOpen} onOpenChange={setWizardOpen} connection={editing} />

      <Dialog open={Boolean(pendingDelete)} onOpenChange={(open) => !open && setPendingDelete(undefined)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Delete connection?")}</DialogTitle>
            <DialogDescription>
              {t('Delete "{name}"?', { name: pendingDelete?.name ?? "" })}{" "}
              {t(
                "This removes the saved connection and its passwords, hides its query tab, and drops its cached workspace. Read-only AI queries to it are disabled too. This cannot be undone."
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPendingDelete(undefined)}>
              {t("Cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteConnection.isPending}
              onClick={confirmDelete}
            >
              {t("Delete connection")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <GateRulesDialog
        open={rulesOpen}
        onOpenChange={setRulesOpen}
        scopeLabel={t("All databases")}
        overrides={gateOverrides.data ?? {}}
        ladder={ladder.data ?? []}
        pending={setGateOverrides.isPending}
        onSave={(next) =>
          setGateOverrides.mutate(next, {
            onSuccess: () => {
              setRulesOpen(false);
              toast.success(t("Account rules saved."));
            },
            onError: (error) => toast.error(formatAppError(error, "Failed to save the rules."))
          })
        }
      />
    </div>
  );
}
