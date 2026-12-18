import { create } from "zustand";
import { persist } from "zustand/middleware";
import { getEffectiveLocale } from "@/i18n/store";

export type ReplyLanguage = "app" | "zh" | "en" | "question";
interface Preferences {
  enabledAssistants: Record<string, boolean>;
  overrides: Record<string, ReplyLanguage | undefined>;
  structured: boolean;
  detailed: boolean;
  preserveTerms: boolean;
  collapseTools: boolean;
}
export const useAiPreferences = create<Preferences>()(
  persist<Preferences>(
    () => ({
      enabledAssistants: {},
      overrides: {},
      structured: true,
      detailed: false,
      preserveTerms: true,
      collapseTools: true
    }),
    { name: "emr-eks:ai-preferences" }
  )
);

export function replyPreferences(assistantId?: string) {
  const { overrides, detailed, preserveTerms } = useAiPreferences.getState();
  const selected = (assistantId && overrides[assistantId]) || "app";
  return {
    structured: assistantId === "emr-failure-analysis" && useAiPreferences.getState().structured,
    language: selected === "app" ? getEffectiveLocale() : selected,
    detailed,
    preserveTerms
  };
}

export function assistantEnabled(id: string, name: string, settings: Record<string, boolean>) {
  if (Object.hasOwn(settings, id)) return settings[id];
  if (id === "etl-daily-patrol" || id === "source-yb-reconcile") return false;
  return !(id.startsWith("dbhub-") && /^DB · (bigdata_etl|yellowbrick)$/i.test(name.trim()));
}
