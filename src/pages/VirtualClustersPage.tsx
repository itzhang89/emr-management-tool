import { ChevronDown, Copy, RefreshCw, Search } from "lucide-react";
import { Fragment, useState } from "react";
import { toast } from "sonner";
import { VirtualClustersEmptyHint } from "@/components/emr/VirtualClustersEmptyHint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useClusterSelection } from "@/hooks/useClusterSelection";
import { localeTag, useLocale, useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { formatVirtualClustersError } from "@/services/appErrorMessage";
import type { VirtualCluster } from "@/types/domain";

function ClusterStatus({ state }: { state: VirtualCluster["state"] }) {
  const t = useT();
  const [label, color] = {
    RUNNING: [t("Running"), "bg-job-success/10 text-job-success"],
    TERMINATING: [t("Terminating"), "bg-amber-50 text-amber-800"],
    TERMINATED: [t("Terminated"), "bg-muted text-muted-foreground"],
    ARRESTED: [t("Abnormal"), "bg-job-failed/10 text-job-failed"],
    UNKNOWN: [state, "bg-muted text-muted-foreground"]
  }[state] ?? [state, "bg-muted text-muted-foreground"];
  return (
    <span title={state} className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium", color)}>
      <span className={cn("size-1.5 rounded-full bg-current", state === "TERMINATING" && "motion-safe:animate-job-running")} />
      {label}
    </span>
  );
}

function CopyValue({ value }: { value: string }) {
  const t = useT();
  const label = t("Copy {value}", { value });
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t("Copied"));
    } catch {
      toast.error(t("Could not copy to the clipboard."));
    }
  }
  return (
    <Button variant="ghost" size="icon" className="size-7 shrink-0 text-muted-foreground" title={label} aria-label={label} onClick={copy}>
      <Copy className="size-3.5" />
    </Button>
  );
}

function ClusterDetails({ cluster, region }: { cluster: VirtualCluster; region?: string }) {
  const t = useT();
  const locale = localeTag(useLocale());
  const fields = [
    [t("Virtual Cluster ID"), cluster.id],
    [t("Created Time"), formatTime(cluster.createdAt, locale, true)],
    [t("EKS Cluster"), cluster.eksClusterName],
    [t("Namespace"), cluster.namespace],
    [t("Region"), region],
    [t("Raw state"), cluster.state]
  ];
  return (
    <TableRow className="bg-muted/40">
      <TableCell colSpan={6} className="p-0">
        <dl className="grid grid-cols-2 gap-x-8 gap-y-2 px-5 py-4 motion-safe:animate-cluster-details">
          {fields.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="flex min-h-7 items-center gap-1 font-mono text-table">
                <span className="break-all">{value || "—"}</span>
                {value && <CopyValue value={value} />}
              </dd>
            </div>
          ))}
        </dl>
      </TableCell>
    </TableRow>
  );
}

function formatTime(value: string, locale: string, full = false) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return full ? date.toLocaleString(locale) : date.toLocaleDateString(locale);
}

export function VirtualClustersPage() {
  const t = useT();
  const locale = localeTag(useLocale());
  const { account, query, running, current, select } = useClusterSelection();
  const [expanded, setExpanded] = useState<string>();
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const clusters = query.data?.clusters ?? [];
  const filters = [
    { id: "all", label: t("All"), count: clusters.length },
    { id: "running", label: t("Running"), count: running.length },
    { id: "other", label: t("Other"), count: clusters.length - running.length }
  ];
  const keyword = search.trim().toLowerCase();
  const visible = clusters.filter((cluster) =>
    (filter === "all" || (filter === "running") === (cluster.state === "RUNNING")) &&
    [cluster.name, cluster.id, cluster.eksClusterName, cluster.namespace].some((value) => value?.toLowerCase().includes(keyword))
  ).sort((a, b) => Number(b.state === "RUNNING") - Number(a.state === "RUNNING") ||
    Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const placeholder = t("Search cluster name or ID");

  return (
    <div className="flex min-h-0 flex-col gap-4">
      <header className="flex shrink-0 items-center gap-3">
        <h1 className="mr-auto text-xl font-bold tracking-tight">{t("Virtual Clusters")}</h1>
        <span className="font-mono text-xs text-muted-foreground">{account?.region}</span>
        <Button size="sm" variant="outline" className="h-8 text-table" disabled={query.isFetching} onClick={() => query.refetch()}>
          <RefreshCw className={cn("size-3.5", query.isFetching && "motion-safe:animate-spin")} />{t("Refresh")}
        </Button>
      </header>
      {query.error && <p role="alert" className="text-sm text-job-failed">{formatVirtualClustersError(query.error, account?.region)}</p>}
      {query.isLoading && <p className="text-sm text-muted-foreground">{t("Loading virtual clusters...")}</p>}
      {query.data && !clusters.length && !query.error && (
        <VirtualClustersEmptyHint accountName={account?.name} region={account?.region} awsAccountId={account?.identity?.account} />
      )}
      {clusters.length > 0 && (
        <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border bg-card shadow-xs">
          <div className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3">
            <div className="flex rounded-lg bg-muted p-0.5">
              {filters.map(({ id, label, count }) => (
                <Button key={id} variant="ghost" size="sm" aria-label={`${label} ${count}`} aria-pressed={filter === id} onClick={() => setFilter(id)}
                  className="h-7 gap-1.5 px-3 text-table text-muted-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs">
                  {label}<span className="text-xs tabular-nums text-muted-foreground">{count}</span>
                </Button>
              ))}
            </div>
            <div className="relative w-72">
              <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" />
              <Input type="search" className="h-8 bg-card pl-8 text-table" placeholder={placeholder} aria-label={placeholder}
                value={search} onChange={(event) => setSearch(event.target.value)} />
            </div>
          </div>
          <Table containerClassName="workspace-scroll min-h-0" className="table-fixed text-table [&_td]:py-1 [&_th]:h-9">
            <TableHeader className="sticky top-0 z-10 bg-muted">
              <TableRow>
                <TableHead className="w-[29%]">{t("Virtual Cluster")}</TableHead>
                <TableHead className="w-32">{t("State")}</TableHead>
                <TableHead className="w-[18%]">{t("EKS Cluster")}</TableHead>
                <TableHead>{t("Namespace")}</TableHead>
                <TableHead className="w-32">{t("Created Time")}</TableHead>
                <TableHead className="w-28 text-right">{t("Actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((cluster) => {
                const active = current?.id === cluster.id;
                const open = expanded === cluster.id;
                const toggle = () => setExpanded(open ? undefined : cluster.id);
                return (
                  <Fragment key={cluster.id}>
                    <TableRow className={cn("hover:bg-primary/5", open && "bg-primary/5")}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Button variant="link" className="h-7 min-w-0 justify-start px-0 text-table text-foreground"
                            title={cluster.name} aria-expanded={open} onClick={toggle}>
                            <span className="truncate">{cluster.name}</span>
                          </Button>
                          {active && <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-xs text-primary">{t("Current cluster")}</span>}
                        </div>
                        <div className="-mt-2 flex items-center gap-1 text-muted-foreground">
                          <span className="truncate font-mono text-xs" title={cluster.id}>{cluster.id}</span>
                          <CopyValue value={cluster.id} />
                        </div>
                      </TableCell>
                      <TableCell><ClusterStatus state={cluster.state} /></TableCell>
                      <TableCell className="truncate" title={cluster.eksClusterName}>{cluster.eksClusterName || "—"}</TableCell>
                      <TableCell className="truncate font-mono text-xs" title={cluster.namespace}>{cluster.namespace || "—"}</TableCell>
                      <TableCell className="tabular-nums" title={formatTime(cluster.createdAt, locale, true)}>{formatTime(cluster.createdAt, locale) || "—"}</TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-1">
                          {!active && !query.error && cluster.state === "RUNNING" && (
                            <Button variant="ghost" size="sm" className="h-7 px-2 text-table text-primary" onClick={() => {
                              select(cluster.id);
                              toast.success(t("Switched to {name}", { name: cluster.name }));
                            }}>{t("Use")}</Button>
                          )}
                          <Button variant="ghost" size="icon" className="size-7 text-muted-foreground" onClick={toggle}
                            aria-expanded={open} title={t("View Details")} aria-label={t("View Details")}>
                            <ChevronDown className={cn("size-4 motion-safe:transition-transform", open && "rotate-180")} />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                    {open && <ClusterDetails cluster={cluster} region={account?.region} />}
                  </Fragment>
                );
              })}
              {!visible.length && <TableRow><TableCell colSpan={6}><p className="py-10 text-center text-muted-foreground">{t("No matching clusters")}</p></TableCell></TableRow>}
            </TableBody>
          </Table>
        </section>
      )}
    </div>
  );
}
