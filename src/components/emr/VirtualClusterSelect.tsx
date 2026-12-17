import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useClusterSelection } from "@/hooks/useClusterSelection";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { formatVirtualClustersError } from "@/services/appErrorMessage";

export function VirtualClusterSelect({ className }: { className?: string }) {
  const selection = useClusterSelection();
  return <ClusterPicker {...selection} className={className} />;
}

export function ClusterPicker({ query, account, current, running, select, className }:
  ReturnType<typeof useClusterSelection> & { className?: string }) {
  const t = useT();
  const style = cn("flex h-10 w-[160px] min-w-0 items-center gap-2 rounded-md border bg-background px-3 text-sm", className);
  if (!current) {
    const label = query.isLoading ? t("Loading virtual clusters...") :
      query.error ? t("Retry") : t("No running clusters");
    const hint = query.error ? formatVirtualClustersError(query.error, account?.region) : label;
    return (
      <Button variant="outline" className={cn(style, "justify-between px-2 text-xs text-muted-foreground")}
        title={hint} aria-label={hint} disabled={query.isFetching} onClick={() => query.refetch()}>
        <span className="truncate">{label}</span>
        <RefreshCw className={cn("size-3.5 shrink-0", query.isFetching && "motion-safe:animate-spin")} />
      </Button>
    );
  }

  const name = (
    <span className="flex min-w-0 items-center gap-2">
      <span className="size-1.5 shrink-0 rounded-full bg-job-success" />
      <span className="truncate">{current.name}</span>
    </span>
  );
  if (running.length === 1) {
    return <div className={style} title={t("Only running cluster: {name}", { name: current.name })}>{name}</div>;
  }
  return (
    <Select value={current.id} onValueChange={select}>
      <SelectTrigger className={style} aria-label={t("Virtual Cluster")} title={current.name}>
        <SelectValue>{name}</SelectValue>
      </SelectTrigger>
      <SelectContent className="workspace-scroll max-h-[min(360px,var(--radix-select-content-available-height))] min-w-56 max-w-96 overflow-y-auto">
        {running.map((cluster) => (
          <SelectItem key={cluster.id} value={cluster.id} textValue={cluster.name}>
            <span className="block break-all">{cluster.name}</span>
            <span className="block break-all text-xs text-muted-foreground">{cluster.eksClusterName || "—"} · {cluster.namespace || "—"}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function useEffectiveVirtualClusterId() {
  return useClusterSelection().current?.id;
}
