import { jsonLanguage } from "@codemirror/lang-json";
import { t } from "@/i18n/translate";
import { propertyName, type JsonNode } from "./emrFields";
import { parseSparkSubmitOptions } from "./jobDetailDisplay";
import { applyResourceOverride } from "./resourceOverride";
import type { ResolvedJobPayload, SparkResourceConfig } from "@/types/domain";

// Only edit the driver string and spark-defaults properties. Keep the original
// ordering, escaping and whitespace everywhere else, including template tokens.
// A null patch removes a property. Omitted keys (including other groups) stay untouched.
export type SparkDefaultsPatch = Record<string, string | null>;

export function sparkEdits(text: string, change: string | SparkResourceConfig, defaults: SparkDefaultsPatch = {}) {
  const payload: ResolvedJobPayload = JSON.parse(text);
  const next = typeof change === "string" ? structuredClone(payload) : applyResourceOverride(payload, change);
  if (typeof change === "string") next.jobDriver.sparkSubmitJobDriver.sparkSubmitParameters = change;
  const root = jsonLanguage.parser.parse(text).topNode.firstChild!;
  const edits: { from: number; to: number; insert: string }[] = [];
  const child = (node: JsonNode, key: string) =>
    node.getChildren("Property").find((prop) => propertyName(prop, text) === key)?.lastChild;
  function patch(node: JsonNode, values: Record<string, unknown>) {
    const indent = text.slice(text.lastIndexOf("\n", node.from) + 1, node.from).match(/^\s*/)?.[0] ?? "";
    const multiline = text.slice(node.from, node.to).includes("\n");
    const encode = (value: unknown) =>
      multiline ? JSON.stringify(value, null, 2).replaceAll("\n", "\n" + indent + "  ") : JSON.stringify(value);
    const missing: string[] = [];
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) continue;
      const existing = child(node, key);
      if (!existing) missing.push(JSON.stringify(key) + ": " + encode(value));
      else if (JSON.parse(text.slice(existing.from, existing.to)) !== value) {
        edits.push({ from: existing.from, to: existing.to, insert: encode(value) });
      }
    }
    if (!missing.length) return;
    const last = node.getChildren("Property").at(-1);
    const from = last?.to ?? node.from + 1;
    const space = multiline ? "\n" + indent + "  " : " ";
    edits.push({ from, to: from, insert: (last ? "," : "") + space + missing.join("," + space) });
  }
  const driver = child(child(root, "jobDriver")!, "sparkSubmitJobDriver")!;
  if (change !== "" || payload.jobDriver.sparkSubmitJobDriver.sparkSubmitParameters !== undefined) {
    patch(driver, { sparkSubmitParameters: next.jobDriver.sparkSubmitJobDriver.sparkSubmitParameters });
  }
  const overrides = child(root, "configurationOverrides");
  const array = overrides && child(overrides, "applicationConfiguration");
  const groups = array?.getChildren("Object");
  if (typeof change === "string") {
    if (!Object.keys(defaults).length) return edits;
    const additions = Object.entries(defaults).filter(([, value]) => value !== null);
    const group = { classification: "spark-defaults", properties: Object.fromEntries(additions) };
    if (!additions.length && !groups?.length) return edits;
    if (!overrides) patch(root, { configurationOverrides: { applicationConfiguration: [group] } });
    else if (!array) patch(overrides, { applicationConfiguration: [group] });
    else {
      const configs = payload.configurationOverrides?.applicationConfiguration ?? [];
      const matches = groups?.filter((_, index) => isDefaults(configs[index])) ?? [];
      if (!matches.length) {
        if (!additions.length) return edits;
        const last = groups?.at(-1);
        const from = last?.to ?? array.from + 1;
        const indent = text.slice(text.lastIndexOf("\n", array.from) + 1, array.from).match(/^\s*/)?.[0] ?? "";
        const block = JSON.stringify(group, null, 2).replaceAll("\n", "\n" + indent + "  ");
        edits.push({
          from,
          to: from,
          insert: (last ? "," : "") + "\n" + indent + "  " + block + (last ? "" : "\n" + indent)
        });
      } else {
        // Add missing keys once. Update existing occurrences in their own group.
        const properties = matches.map((node) => child(node, "properties"));
        properties.forEach((node, index) => {
          const values = Object.fromEntries(
            additions.filter(
              ([key]) =>
                (node && child(node, key)) || (index === 0 && !properties.some((other) => other && child(other, key)))
            )
          );
          const removed = Object.keys(defaults).filter((key) => defaults[key] === null && node && child(node, key));
          if (removed.length && node) {
            const retained = JSON.parse(text.slice(node.from, node.to));
            for (const key of removed) delete retained[key];
            patch(matches[index], { properties: { ...retained, ...values } });
          } else if (Object.keys(values).length) {
            if (node?.name === "Object") patch(node, values);
            else patch(matches[index], { properties: values });
          }
        });
      }
    }
    return edits.sort((a, b) => a.from - b.from);
  }
  groups?.forEach((group, i) => {
    const config = next.configurationOverrides?.applicationConfiguration?.[i] as {
      classification: string;
      properties?: Record<string, string>;
    };
    if (config.classification === "spark-defaults" && config.properties)
      patch(child(group, "properties")!, config.properties);
  });
  return edits.sort((a, b) => a.from - b.from);
}

const bool = ["true", "false"];
export const sparkOptions: Record<string, { value: string; choices?: string[]; placeholder?: string }> = {
  "--deploy-mode": { value: "cluster", choices: ["cluster", "client"] },
  "--class": { value: "com.etl.spark.ExecuteJobMain" },
  "spark.driver.userClassPathFirst": { value: "true", choices: bool },
  "spark.executor.userClassPathFirst": { value: "true", choices: bool },
  "spark.log.level": { value: "WARN", choices: ["ALL", "TRACE", "DEBUG", "INFO", "WARN", "ERROR", "FATAL", "OFF"] },
  "spark.driver.cores": { value: "1" },
  "spark.driver.memory": { value: "1g" },
  "spark.executor.cores": { value: "1" },
  "spark.executor.memory": { value: "1g" },
  "spark.executor.instances": { value: "1" },
  "spark.executor.memoryOverhead": { value: "384m" },
  "spark.driver.memoryOverhead": { value: "384m" },
  "spark.sql.shuffle.partitions": { value: "200" },
  "spark.sql.adaptive.enabled": { value: "true", choices: bool },
  "spark.dynamicAllocation.enabled": { value: "false", choices: bool },
  "spark.dynamicAllocation.minExecutors": { value: "0" },
  "spark.dynamicAllocation.maxExecutors": { value: "10" },
  "spark.default.parallelism": { value: "2" },
  "--py-files": { value: "", placeholder: "s3://bucket/lib.zip,s3://bucket/utils.py" },
  "--files": { value: "", placeholder: "s3://bucket/config.json" },
  "--jars": { value: "", placeholder: "s3://bucket/dependency.jar" },
  "--packages": { value: "", placeholder: "groupId:artifactId:version" },
  "spark.kubernetes.container.image": { value: "${container}", placeholder: "registry/repository:tag" },
  "spark.hadoop.hive.metastore.client.factory.class": {
    value: "com.amazonaws.glue.catalog.metastore.AWSGlueDataCatalogHiveClientFactory"
  },
  "spark.sql.catalogImplementation": { value: "hive", choices: ["hive", "in-memory"] },
  "spark.sql.session.timeZone": { value: "Asia/Shanghai", placeholder: "Asia/Shanghai, UTC" },
  "spark.driver.extraJavaOptions": { value: "-Duser.timezone=Asia/Shanghai" },
  "spark.executor.extraJavaOptions": { value: "-Duser.timezone=Asia/Shanghai" }
};

function isDefaults(item: unknown): item is { classification: string; properties?: Record<string, string> } {
  return !!item && typeof item === "object" && "classification" in item && item.classification === "spark-defaults";
}

export function existingSparkDefaults(text: string) {
  const payload: ResolvedJobPayload = JSON.parse(text);
  const groups = payload.configurationOverrides?.applicationConfiguration ?? [];
  return Object.fromEntries(groups.filter(isDefaults).flatMap((group) => Object.entries(group.properties ?? {})));
}

export const sparkKeys = Object.keys(sparkOptions);

export type SparkRow = { key: string; value: string; raw?: string; locked?: boolean };

export function sparkRows(text: string): SparkRow[] | undefined {
  // Leave unmatched quotes, shell escapes and positional arguments to the JSON editor.
  if (!/^(?:[^"'\\]|"(?:[^"\\]|\\.)*"|'[^']*')*$/.test(text)) return;
  const { lines } = parseSparkSubmitOptions(text);
  if (lines.some((line) => !/^--?[a-z]/i.test(line)) || /(?:^|\s)--(?:\s|$)/.test(text)) return;
  return lines.map((raw) => {
    const conf = /^--conf(?:\s+|=)(["']?)([\w.-]+)=([^\s'"]+)\1$/.exec(raw);
    if (conf) return { key: conf[2], value: conf[3], raw };
    const flag =
      /^(--(?:deploy-mode|class|py-files|files|jars|packages|executor-memory|driver-memory|executor-cores|driver-cores|num-executors))(?:\s+|=)([^\s"']+)$/.exec(
        raw
      );
    if (flag) return { key: flag[1], value: flag[2], raw };
    return { key: "", value: "", raw, locked: true };
  });
}

export function sparkRowError({ key, value, locked }: SparkRow, defaults = false) {
  if (locked) return;
  if (!/^(?:[\w.][\w.-]*|--[a-z][\w-]*)$/.test(key) || key === "--conf" || (defaults && key.startsWith("--")))
    return t("Enter a Spark key or flag.");
  if (defaults && !value.trim()) return t("Cannot be empty");
  if (!defaults && (!value || /[\s"'\\]/.test(value) || value.startsWith("--")))
    return t("Use JSON for quoted or complex values.");
  if (/^\$\{\w+\}[kmgt]?$/i.test(value)) return;
  if (
    /^(?:spark\.(?:driver|executor)\.cores|spark\.executor\.instances|--(?:driver-cores|executor-cores|num-executors))$/.test(
      key
    ) &&
    !/^[1-9]\d*$/.test(value)
  )
    return t("Enter a positive integer.");
  if (
    /^(?:spark\.(?:driver|executor)\.memory|--(?:driver|executor)-memory)$/.test(key) &&
    !/^[1-9]\d*[kmgt]b?$/i.test(value)
  )
    return t("Use a memory unit, e.g. 512m or 2g.");
}

export function joinSparkRows(rows: SparkRow[]) {
  return rows
    .map(({ key, value, raw }) => raw ?? (key.startsWith("--") ? key + " " + value : "--conf " + key + "=" + value))
    .join(" ");
}
