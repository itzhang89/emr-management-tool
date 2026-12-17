import { describe, expect, it } from "vitest";
import { setTemplateField, sparkFormFlag } from "./templateForm";

describe("template form edits", () => {
  it("updates only the selected field and preserves unrelated options and template variables", () => {
    const source = '{"jobDriver":{"sparkSubmitJobDriver":{"entryPoint":"old.py"}},"tags":{"keep":"$' + '{variable}"}}';
    const next = setTemplateField(source, ["jobDriver", "sparkSubmitJobDriver", "entryPoint"], "local:///new.py");
    expect(next).toBe(source.replace("old.py", "local:///new.py"));
    expect(JSON.parse(setTemplateField(next, ["jobDriver", "sparkSubmitJobDriver", "entryPointArguments"], ["two words", ""])))
      .toMatchObject({ jobDriver: { sparkSubmitJobDriver: { entryPointArguments: ["two words", ""] } } });
  });

  it("preserves opaque Spark options and declines to rewrite ambiguous dependency flags", () => {
    const source = '--conf "custom.value= --jars a"  --jars a --class com.example.Main';
    expect(sparkFormFlag(source, "--jars")?.replace("s3://bucket/lib.jar"))
      .toBe('--conf "custom.value= --jars a"  --jars s3://bucket/lib.jar --class com.example.Main');
    expect(sparkFormFlag("--jars a --jars b", "--jars")).toBeUndefined();
    expect(sparkFormFlag('--jars "s3://bucket/a b.jar"', "--jars")).toBeUndefined();
  });
});
