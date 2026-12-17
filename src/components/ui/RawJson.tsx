import { Fragment, useState } from "react";
import { Copy } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
export function RawJson({
  raw,
  onCopy,
  title = "DescribeJobRun"
}: {
  title?: string;
  raw: string;
  onCopy: (raw: string) => void;
}) {
  const t = useT();
  const [search, setSearch] = useState("");
  const displayed = raw;
  const parts = search
    ? displayed.split(new RegExp(`(${search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi"))
    : [displayed];
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Input
          type="search"
          aria-label={t("Search JSON")}
          placeholder={t("Search JSON")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Button variant="outline" size="sm" onClick={() => onCopy(raw)}>
          <Copy className={"size-4 text-muted-foreground"} />
          {t("Copy JSON")}
        </Button>
      </div>
      {search ? (
        <p role="status" className="text-xs text-muted-foreground">
          {t("{count} matches", { count: (parts.length - 1) / 2 })}
        </p>
      ) : null}
      <details open className="rounded-[10px] border bg-muted/50 p-4">
        <summary className="min-h-7 cursor-pointer text-sm font-medium">{title}</summary>
        <pre className="font-mono text-[13px] wrap-anywhere whitespace-pre-wrap">
          {parts.map((part, index) =>
            index % 2 ? <mark key={index}>{part}</mark> : <Fragment key={index}>{part}</Fragment>
          )}
        </pre>
      </details>
    </div>
  );
}
