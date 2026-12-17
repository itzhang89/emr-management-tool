import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { defaultExamplePayload } from "./jobConfigExamples";
import { sparkOptions, sparkEdits, joinSparkRows, sparkRows, sparkRowError } from "./templateSpark";

const glueDefaults = Object.fromEntries(
  [
    "spark.dynamicAllocation.enabled",
    "spark.kubernetes.container.image",
    "spark.hadoop.hive.metastore.client.factory.class",
    "spark.sql.catalogImplementation"
  ].map((key) => [key, sparkOptions[key].value])
);

const resources = { driverCores: 2, driverMemory: "4G", executorCores: 3, executorMemory: "8G", executorInstances: 5 };
function update(text: string, change: typeof resources | string) {
  return EditorState.create({ doc: text })
    .update({ changes: sparkEdits(text, change) })
    .state.doc.toString();
}

describe("Spark template changes", () => {
  it("round trips all common flags and suggested values", () => {
    const keys = [
      "--deploy-mode",
      "--class",
      "spark.driver.userClassPathFirst",
      "spark.executor.userClassPathFirst",
      "spark.log.level"
    ];
    const rows = keys.map((key) => ({ key, value: sparkOptions[key].value }));
    const output = joinSparkRows(rows);
    expect(output).toBe(
      "--deploy-mode cluster --class com.etl.spark.ExecuteJobMain --conf spark.driver.userClassPathFirst=true --conf spark.executor.userClassPathFirst=true --conf spark.log.level=WARN"
    );
    expect(sparkRows(output)?.map(({ key, value }) => ({ key, value }))).toEqual(rows);
  });

  it.each(
    [
      undefined,
      [],
      [{ classification: "spark-env" }],
      [{ classification: "spark-defaults" }],
      [
        {
          classification: "spark-defaults",
          properties: { "spark.sql.catalogImplementation": "in-memory", "spark.test": "x" }
        }
      ]
    ].map((groups) => ({ groups }))
  )("merges Glue defaults without replacing other groups · $groups", ({ groups }) => {
    const raw = JSON.parse(defaultExamplePayload("Minimal"));
    if (groups) raw.configurationOverrides = { applicationConfiguration: groups };
    const text = JSON.stringify(raw);
    const edited = EditorState.create({ doc: text })
      .update({ changes: sparkEdits(text, "", glueDefaults) })
      .state.doc.toString();
    const result = JSON.parse(edited);
    const configs = result.configurationOverrides.applicationConfiguration;
    expect(configs.filter((item: { classification: string }) => item.classification === "spark-defaults")).toHaveLength(1);
    expect(configs.at(-1).properties).toMatchObject(glueDefaults);
    if (text.includes("spark.test")) expect(configs.at(-1).properties["spark.test"]).toBe("x");
    if (text.includes("spark-env")) expect(configs[0]).toEqual({ classification: "spark-env" });
    expect(result.jobDriver).toEqual(raw.jobDriver);
    expect(sparkEdits(edited, "", glueDefaults)).toEqual([]);
  });

  it("removes defaults from their own groups without deleting other entries", () => {
    const raw = JSON.parse(defaultExamplePayload());
    raw.configurationOverrides.applicationConfiguration = [
      { classification: "spark-defaults", properties: { old: "1", keep: "has spaces" } },
      { classification: "spark-env", properties: { old: "2" } },
      { classification: "spark-defaults", properties: { another: "3" } }
    ];
    const text = JSON.stringify(raw);
    const changes = sparkEdits(text, "", { old: null, renamed: "1", another: "4" });
    const result = EditorState.create({ doc: text }).update({ changes }).state.doc.toString();
    expect(
      JSON.parse(result).configurationOverrides.applicationConfiguration.map(
        (group: { properties: unknown }) => group.properties
      )
    ).toEqual([{ keep: "has spaces", renamed: "1" }, { old: "2" }, { another: "4" }]);
  });

  it("suggests the session, driver and executor time zones", () => {
    expect(sparkOptions["spark.sql.session.timeZone"].value).toBe("Asia/Shanghai");
    for (const process of ["driver", "executor"]) {
      const key = "spark." + process + ".extraJavaOptions";
      const value = sparkOptions[key].value;
      expect(value).toBe("-Duser.timezone=Asia/Shanghai");
      expect(sparkRows(joinSparkRows([{ key, value }]))?.[0]).toMatchObject({ key, value });
    }
  });

  it("only changes resource settings and respects existing switches, quotes and variables", () => {
    const text = defaultExamplePayload().replace(
      '""',
      JSON.stringify('--class Main --executor-memory 1g --conf spark.driver.memory="2g" --conf x=${value}')
    );
    const edited = update(text, resources);
    const params = JSON.parse(edited).jobDriver.sparkSubmitJobDriver.sparkSubmitParameters;
    expect(params).toContain('--class Main --executor-memory 8G --conf spark.driver.memory="4G" --conf x=${value}');
    expect(params).not.toContain("spark.executor.memory");
    expect(edited).toContain("arn:aws:iam::${AWS_ACCOUNT_ID}:role/EMRContainers-JobExecutionRole");
    expect(update(edited, resources)).toBe(edited);
  });
  it("adds missing flags even in minimal JSON", () => {
    const edited = update(defaultExamplePayload("Minimal"), resources);
    expect(JSON.parse(edited).jobDriver.sparkSubmitJobDriver.sparkSubmitParameters).toContain("spark.executor.cores=3");
  });
  it("updates spark-defaults in place and leaves unrelated properties unchanged", () => {
    const raw = JSON.parse(defaultExamplePayload());
    raw.configurationOverrides.applicationConfiguration = [
      { classification: "spark-defaults", properties: { "spark.driver.cores": "1", other: "test" } }
    ];
    const edited = JSON.parse(update(JSON.stringify(raw), resources));
    expect(edited.configurationOverrides.applicationConfiguration[0].properties).toMatchObject({
      "spark.driver.cores": "2",
      "spark.executor.instances": "5",
      other: "test"
    });
    expect(edited.jobDriver.sparkSubmitJobDriver.sparkSubmitParameters).toBe("");
  });
  it("round trips complex options and requires raw editing for unsupported syntax", () => {
    const raw = '--conf "spark.app.name=a b" --unknown value --conf spark.driver.memory=${memory} --class example.Main';
    const rows = sparkRows(raw)!;
    expect(rows[0].locked).toBe(true);
    expect(joinSparkRows(rows)).toBe(raw);
    expect(rows.map((row) => sparkRowError(row)).filter(Boolean)).toEqual([]);
    expect(sparkRows('--conf "unterminated')).toBeUndefined();
    expect(sparkRows("--conf x=1 -- args")).toBeUndefined();
    expect(sparkRowError({ key: "spark.driver.cores", value: "0" })).toBeTruthy();
    expect(sparkRowError({ key: "spark.driver.memory", value: "1024" })).toBeTruthy();
  });
});
