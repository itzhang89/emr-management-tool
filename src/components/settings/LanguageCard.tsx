import { Languages } from "lucide-react";
import { resolveSystemLocale, setLanguagePreference, useLanguagePreference, useT } from "@/i18n";
import type { LanguagePreference } from "@/services/languagePreferences";
import { SettingsChoices } from "./SettingsChoices";

export function LanguageCard() {
  const t = useT();
  const preference = useLanguagePreference();
  const systemLabel = resolveSystemLocale() === "zh" ? "中文" : "English";

  return (
    <div className="flex items-center gap-3">
      <Languages className="size-4 text-muted-foreground" />
      <span
        className="mr-auto"
        title={t("Choose the language used by the app interface. Error messages and log output stay in English.")}
      >
        {t("Language")}
      </span>
      <SettingsChoices
        label={t("Language")}
        value={preference}
        onChange={(value) => setLanguagePreference(value as LanguagePreference)}
        choices={[
          {
            value: "system",
            label: t("Follow system language"),
            title: `${t("Follow system language")} (${systemLabel})`
          },
          { value: "zh", label: "中文" },
          { value: "en", label: "English" }
        ]}
      />
    </div>
  );
}
