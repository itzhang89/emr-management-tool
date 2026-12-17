import { CircleHelp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/i18n";

export function TemplatePreviewClusterHelp({ readOnly = false }: { readOnly?: boolean }) {
  const t = useT();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" className="size-7 shrink-0" aria-label={t("Preview cluster help")}>
          <CircleHelp className="size-3.5 text-muted-foreground" />
        </Button>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">
        {readOnly
          ? t("Cluster values are read-only here. Switch clusters in rendered preview.")
          : t(
              "This selection only affects preview. Variable-based templates save ${virtualClusterId}. Existing fixed IDs are kept."
            )}
      </TooltipContent>
    </Tooltip>
  );
}
