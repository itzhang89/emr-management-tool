import { afterEach, expect, it } from "vitest";
import { getLanguagePreference, setLanguagePreference } from "@/i18n/store";
import { replyPreferences, useAiPreferences } from "./aiPreferences";
import { jobAnalysisPrompt } from "./aiAnalyzeJob";

const original = getLanguagePreference();
afterEach(() => {
  useAiPreferences.setState(useAiPreferences.getInitialState());
  setLanguagePreference(original);
});

it("resolves the live UI language and assistant overrides at send time", () => {
  setLanguagePreference("zh");
  expect(replyPreferences().language).toBe("zh");
  expect(jobAnalysisPrompt({ jobId: "job-1" }, replyPreferences().language)).toContain("失败原因");
  setLanguagePreference("en");
  expect(replyPreferences().language).toBe("en");
  useAiPreferences.setState({ language: "zh", overrides: { db: "question" } });
  expect(replyPreferences("db").language).toBe("question");
  expect(replyPreferences("emr-failure-analysis").language).toBe("zh");
});
