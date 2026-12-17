import { create } from "zustand";
import { persist } from "zustand/middleware";
import { getEffectiveLocale } from "@/i18n/store";

export type ReplyLanguage = "app" | "zh" | "en" | "question";
interface Preferences {
  language: ReplyLanguage;
  overrides: Record<string, ReplyLanguage | undefined>;
  structured: boolean;
  detailed: boolean;
  preserveTerms: boolean;
  collapseTools: boolean;
}
export const useAiPreferences = create<Preferences>()(
  persist<Preferences>(
    () => ({
      language: "app" as ReplyLanguage,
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
  const { language, overrides, detailed, preserveTerms } = useAiPreferences.getState();
  const selected = (assistantId && overrides[assistantId]) || language;
  return {
    structured: assistantId === "emr-failure-analysis" && useAiPreferences.getState().structured,
    language: selected === "app" ? getEffectiveLocale() : selected,
    detailed,
    preserveTerms
  };
}
