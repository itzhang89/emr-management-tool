import { useT } from "@/i18n";
import { useAiPreferences } from "@/services/aiPreferences";
import { Choice } from "../Controls";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";

export function ReplySettings() {
  const t = useT();
  const prefs = useAiPreferences();
  return (
    <div className="w-full min-w-0 space-y-3">
      <Card className="rounded-xl shadow-none">
        <h2 className="px-4 py-3 text-sm font-semibold">{t("Reply preferences")}</h2>
        <div className="flex min-h-10 items-center justify-between gap-4 border-t px-4 py-1 text-sm">
          {t("Answer length")}
          <Choice
            label={t("Answer length")}
            value={prefs.detailed ? "long" : "short"}
            options={{ short: t("Concise"), long: t("Detailed") }}
            onChange={(v) => useAiPreferences.setState({ detailed: v === "long" })}
            className="h-8 w-56 max-w-[55%] shrink-0 text-xs"
          />
        </div>
        {(["structured", "preserveTerms", "collapseTools"] as const).map((key) => {
          const label =
            key === "structured"
              ? t("Structured EMR diagnosis")
              : key === "collapseTools"
                ? t("Collapse completed checks")
                : t("Keep technical terms verbatim");
          return (
            <label key={key} className="flex min-h-10 items-center justify-between gap-4 border-t px-4 py-1 text-sm">
              {label}
              <Switch checked={prefs[key]} onCheckedChange={(v) => useAiPreferences.setState({ [key]: v })} />
            </label>
          );
        })}
      </Card>
    </div>
  );
}
