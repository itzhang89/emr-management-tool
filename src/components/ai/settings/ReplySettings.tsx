import { useChatAssistants } from "@/hooks/useChat";
import { useT, useLocale } from "@/i18n";
import { useAiPreferences, type ReplyLanguage } from "@/services/aiPreferences";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

export function ReplySettings() {
  const t = useT();
  const locale = useLocale();
  const { data: assistants } = useChatAssistants();
  const prefs = useAiPreferences();
  const languages = {
    app: t("Follow app ({locale})", { locale: locale === "zh" ? "简体中文" : "English" }),
    zh: "简体中文",
    en: "English",
    question: t("Reply in the question's language")
  };
  function choice(label: string, value: string, options: Record<string, string>, onChange: (v: string) => void) {
    return (
      <div key={label} className="flex min-h-10 items-center justify-between gap-4 border-b px-4 text-sm">
        <span className="truncate">{label}</span>
        <Select value={value} onValueChange={onChange}>
          <SelectTrigger aria-label={label} className="h-8 w-56 shrink-0 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(options).map(([id, text]) => (
              <SelectItem key={id} value={id}>
                {text}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    );
  }
  return (
    <div className="max-w-3xl rounded-xl border bg-card pb-2">
      <h2 className="px-4 pt-4 pb-1 text-sm font-semibold">{t("Reply preferences")}</h2>
      {choice(t("Reply language"), prefs.language, languages, (v) =>
        useAiPreferences.setState({ language: v as ReplyLanguage })
      )}
      {choice(
        t("Answer length"),
        prefs.detailed ? "long" : "short",
        { short: t("Concise"), long: t("Detailed") },
        (v) => useAiPreferences.setState({ detailed: v === "long" })
      )}
      {(["structured", "preserveTerms", "collapseTools"] as const).map((key) => {
        const label =
          key === "structured"
            ? t("Structured EMR diagnosis")
            : key === "collapseTools"
              ? t("Collapse completed checks")
              : t("Keep technical terms verbatim");
        return (
          <div key={key} className="flex h-10 items-center justify-between border-b px-4 text-sm">
            {label}
            <Switch
              aria-label={label}
              checked={prefs[key]}
              onCheckedChange={(v) => useAiPreferences.setState({ [key]: v })}
            />
          </div>
        );
      })}
      <h3 className="px-4 pt-5 pb-1 text-xs text-muted-foreground">{t("Language by assistant")}</h3>
      {assistants
        ?.filter((a) => a.matchQuestionLanguage)
        .map((a) =>
          choice(
            a.builtIn ? t(a.name) : a.name,
            prefs.overrides[a.id] ?? "default",
            { default: t("Use default"), ...languages },
            (v) =>
              useAiPreferences.setState({
                overrides: { ...prefs.overrides, [a.id]: v === "default" ? undefined : (v as ReplyLanguage) }
              })
          )
        )}
    </div>
  );
}
