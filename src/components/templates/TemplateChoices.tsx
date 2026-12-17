import { useQuery } from "@tanstack/react-query";
import { ChevronDown, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Command, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/i18n";
import { tauriClient } from "@/services/tauriClient";

const cacheKey = "emr.eks.releaseLabels.v1";
const day = 86400000;
export function releaseLabels(directory: string) {
  const matches = directory.matchAll(/\]\(emr-eks-(spark-)?(\d+\.\d+\.\d+)\.md\)/g);
  const versions = Array.from(matches, ([, runtime, version]) => ({ runtime, version }));
  versions.sort((a, b) => b.version.localeCompare(a.version, "en", { numeric: true }));
  return [...new Set(versions.map(({ runtime, version }) => "emr-" + (runtime ?? "") + version + "-latest"))];
}
function cachedCatalog() {
  try {
    const data = JSON.parse(localStorage.getItem(cacheKey) ?? "null");
    if (
      Array.isArray(data?.labels) &&
      data.labels.every((item: unknown) => typeof item === "string") &&
      Number.isFinite(data.updated)
    )
      return data as { labels: string[]; updated: number };
  } catch {
    /* Storage may be disabled. */
  }
}
export function useEksReleases() {
  const [cached] = useState(cachedCatalog);
  return useQuery({
    queryKey: ["eks-release-labels"],
    staleTime: day,
    retry: false,
    initialData: cached?.labels,
    initialDataUpdatedAt: cached?.updated,
    queryFn: async () => {
      const labels = releaseLabels(await tauriClient.listEksReleases());
      if (!labels.length) throw new Error("Empty EKS release catalog");
      try {
        localStorage.setItem(cacheKey, JSON.stringify({ labels, updated: Date.now() }));
      } catch {
        /* memory cache only */
      }
      return labels;
    }
  });
}
const common = ["Asia/Shanghai", "Asia/Manila", "Asia/Colombo", "Asia/Nicosia", "Europe/Berlin", "UTC"];
const zones = [...new Set([...common, ...(Intl.supportedValuesOf?.("timeZone") ?? [])])];
export function TemplateChoice({
  value,
  onChange,
  catalog
}: {
  value: string;
  onChange: (value: string) => void;
  catalog?: ReturnType<typeof useEksReleases>;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [query, search] = useState("");
  const label = t(catalog ? "EMR release" : "Spark session time zone");
  const options = new Set(catalog ? [value, ...(catalog.data ?? [])] : ["", value, ...zones]);
  const custom = query.trim();
  if (custom && (catalog || /^\$\{\w+\}$/.test(custom))) options.add(custom);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        search("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          data-emr-field={catalog ? "releaseLabel" : "applicationConfiguration"}
          aria-label={label}
          variant="outline"
          className="h-8 w-full min-w-0 justify-between px-2 font-mono text-xs font-normal"
        >
          <span className="truncate">{value || t("Unset")}</span>
          <ChevronDown className="size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        <Command shouldFilter={false}>
          <CommandInput value={query} onValueChange={search} placeholder={label} />
          <CommandList>
            {[...options]
              .filter((item) => (item || !catalog) && item.toLowerCase().includes(custom.toLowerCase()))
              .map((item) => (
                <CommandItem
                  key={item}
                  value={item || "__unset"}
                  onSelect={() => {
                    onChange(item);
                    setOpen(false);
                  }}
                  className="justify-between font-mono text-xs"
                >
                  {item || t("Unset")}
                  {!catalog && open && common.includes(item) && (
                    <span className="ml-auto mr-2 text-muted-foreground">
                      {new Intl.DateTimeFormat("en", { timeZone: item, timeZoneName: "longOffset" })
                        .formatToParts()
                        .find((part) => part.type === "timeZoneName")
                        ?.value.replace("GMT", "UTC")}
                    </span>
                  )}
                  {item === value && <span>✓</span>}
                  {catalog && item === custom && !catalog.data?.includes(item) && <span>{t("Custom value")}</span>}
                </CommandItem>
              ))}
          </CommandList>
        </Command>
        {catalog && (
          <div className="flex items-center justify-between gap-2 border-t px-2 text-xs text-muted-foreground">
            {catalog.isError ? t("Release catalog unavailable. Enter a label or retry.") : "AWS · EMR on EKS"}
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("Refresh")}
              disabled={catalog.isFetching}
              onClick={() => void catalog.refetch()}
            >
              <RefreshCw className={catalog.isFetching ? "size-4 animate-spin" : "size-4"} />
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
