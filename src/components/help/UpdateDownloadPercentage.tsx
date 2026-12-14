import { LoaderCircle } from "lucide-react";
import { useT } from "@/i18n";

export function UpdateDownloadPercentage({ percent }: { percent: number | null }) {
  const t = useT();

  return (
    <span
      role="progressbar"
      aria-label={t("Update download progress")}
      aria-valuenow={percent ?? undefined}
      className="shrink-0 text-xs text-muted-foreground tabular-nums"
    >
      {percent === null ? (
        <LoaderCircle aria-hidden className="size-3.5 motion-safe:animate-spin" />
      ) : `${percent}%`}
    </span>
  );
}
