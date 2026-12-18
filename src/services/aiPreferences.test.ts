import { afterEach, expect, it } from "vitest";
import { getLanguagePreference, setLanguagePreference } from "@/i18n/store";
import { assistantEnabled, replyPreferences, useAiPreferences } from "./aiPreferences";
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
  useAiPreferences.setState({ overrides: { db: "question" } });
  expect(replyPreferences("db").language).toBe("question");
  expect(replyPreferences("emr-failure-analysis").language).toBe("en");
});

it("respects explicit enable and disable choices across assistant renames", () => {
  const settings = { "dbhub-1": true, "emr-failure-analysis": false };
  expect(assistantEnabled("dbhub-1", "DB · yellowbrick", settings)).toBe(true);
  expect(assistantEnabled("emr-failure-analysis", "Renamed", settings)).toBe(false);
});
