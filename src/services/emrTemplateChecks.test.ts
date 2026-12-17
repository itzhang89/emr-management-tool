import { describe, expect, it } from "vitest";
import { EditorView } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { CompletionContext } from "@codemirror/autocomplete";
import { json } from "@codemirror/lang-json";
import { defaultExamplePayload } from "./jobConfigExamples";
import { checkTemplate } from "./emrTemplateChecks";
import { emrCompletions } from "./emrFields";

const sample = defaultExamplePayload();
const checks = (text: string) => checkTemplate(text, [], ["executionRoleArn", "region"]);
const errors = (text: string) => checks(text).issues.filter((issue) => issue.severity === "error");

describe("EMR template diagnostics", () => {
  it("accepts valid starters and defers account variables and enum placeholders", () => {
    expect(checks(sample).issues).toEqual([]);
    expect(errors(defaultExamplePayload("Spark JAR"))).toEqual([]);
    expect(errors(defaultExamplePayload("Minimal"))).toEqual([]);
    expect(checkTemplate(sample.replace("ENABLED", "${UI}"), [], []).issues.map((i) => i.severity)).toEqual([
      "info",
      "info",
      "info",
      "info"
    ]);
  });

  it("detects duplicate keys before formatting and retains the first value on repair", () => {
    const text = sample.replace("{", '{"name":"first",');
    expect(checks(text).format).toBe(false);
    const change = errors(text)[0].fix!;
    const fixed = EditorState.create({ doc: text }).update({ changes: change }).state.doc.toString();
    expect(JSON.parse(fixed).name).toBe("first");
    expect(errors(fixed)).toEqual([]);
  });

  it.each([
    sample.replace("ENABLED", "yes"),
    sample.replace("${region}", "${}"),
    sample.replace("${region}", "${bad-key}"),
    sample.replace("${template_name}", "space here"),
    sample.replace("[]", "false"),
    sample.replace("s3://", "http://"),
    sample.replace("{", '{"resources":{},'),
    '{"name":123}',
    "null",
    "[]",
    "{}",
    "{"
  ])("blocks invalid JSON or unsupported configurations %#", (text) => {
    expect(errors(text).length).toBeGreaterThan(0);
  });

  it("offers valid edits for casing, missing and unsupported fields", () => {
    for (const text of [
      sample.replace("persistentAppUI", "persistentAppUi").replace("ENABLED", "Enabled"),
      sample.replace("releaseLabel", "ReleaseLabel"),
      sample.replace("{", '{"resources":{},'),
      sample.replace(/"name".*\n/, "")
    ]) {
      const issue = checks(text).issues[0];
      expect(issue.fix).toBeDefined();
      const fixed = EditorState.create({ doc: text }).update({ changes: issue.fix }).state.doc.toString();
      expect(checks(fixed).issues).toEqual([]);
    }
  });

  it("checks reserved and duplicate variables and warns about conflicting Spark options", () => {
    const defs = ["date", "x", "x"].map((name) => ({ name, type: "text" as const }));
    const result = checkTemplate(sample.replace('""', '"--conf a=1 --conf a=2"'), defs, []);
    expect(result.issues.filter((issue) => issue.severity === "error")).toHaveLength(2);
    expect(result.issues.some((issue) => issue.message.includes("Spark"))).toBe(true);
  });
});

describe("EMR completion", () => {
  async function options(doc: string) {
    const pos = doc.indexOf("|");
    const state = EditorState.create({ doc: doc.replace("|", ""), extensions: [json()] });
    const result = await emrCompletions(new CompletionContext(state, pos, true));
    return result?.options.map((option) => option.label);
  }
  it.each([
    ['{"jobDriver":{"sp|"}}', "sparkSubmitJobDriver", '{"jobDriver":{"sparkSubmitJobDriver":'],
    ['{"persistentAppUI":"En|abled"}', "ENABLED", '{"persistentAppUI":"ENABLED"}'],
    ['{"rele|ase":"custom"}', "releaseLabel", '{"releaseLabel":"custom"}']
  ])("inserts a completion into %s without corrupting JSON", async (doc, key, expected) => {
    const pos = doc.indexOf("|");
    const view = new EditorView({ doc: doc.replace("|", ""), extensions: [json()] });
    try {
      const result = await emrCompletions(new CompletionContext(view.state, pos, true));
      const option = result?.options.find((item) => item.label === key);
      if (!result || !option || typeof option.apply !== "function") throw new Error("Missing EMR completion");
      option.apply(view, option, result.from, pos);
      const output = view.state.doc.toString();
      expect(output).toContain(expected);
      expect(JSON.parse(output)).toBeDefined();
    } finally {
      view.destroy();
    }
  });

  it("offers keys for the current object only and excludes existing keys", async () => {
    expect(await options('{"name":"abc", "|"}')).not.toContain("name");
    expect(await options('{"jobDriver":{"sp|"}}')).toEqual(["sparkSubmitJobDriver"]);
    expect(await options('{"jobDriver":{"sparkSubmitJobDriver":{|}}}')).toContain("entryPoint");
    expect(await options('{"tags":{"|"}}')).toBeUndefined();
    expect(await options('{"persistentAppUI":"|"}')).toEqual(["ENABLED", "DISABLED"]);
  });
});
