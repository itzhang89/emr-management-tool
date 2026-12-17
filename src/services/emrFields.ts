import { jsonLanguage } from "@codemirror/lang-json";
import { syntaxTree } from "@codemirror/language";
import type { CompletionSource } from "@codemirror/autocomplete";
import { t } from "@/i18n/translate";
import { defaultExamplePayload } from "./jobConfigExamples";

export type JsonNode = ReturnType<typeof jsonLanguage.parser.parse>["topNode"];
const sample = JSON.parse(defaultExamplePayload());
const monitoring = sample.configurationOverrides.monitoringConfiguration;
const config = { classification: "spark-defaults", properties: {} };
const groups: Record<string, Record<string, unknown>> = {
  StartJobRun: { ...sample, tags: {} },
  jobDriver: sample.jobDriver,
  sparkSubmitJobDriver: sample.jobDriver.sparkSubmitJobDriver,
  configurationOverrides: { applicationConfiguration: [config], monitoringConfiguration: monitoring },
  monitoringConfiguration: monitoring,
  cloudWatchMonitoringConfiguration: monitoring.cloudWatchMonitoringConfiguration,
  s3MonitoringConfiguration: monitoring.s3MonitoringConfiguration,
  applicationConfiguration: { ...config, configurations: [config] },
  configurations: { ...config, configurations: [config] }
};

const descriptions: Record<string, string> = {
  name: "Job name after rendering, up to 64 characters.",
  virtualClusterId: "ID of the target running virtual cluster.",
  executionRoleArn: "IAM role ARN used by the job.",
  releaseLabel: "EMR release used to run Spark.",
  jobDriver: "Job driver. This tool supports Spark submit.",
  sparkSubmitJobDriver: "Spark entry point, arguments and submission flags.",
  entryPoint: "S3 URI of a Python script or JAR.",
  entryPointArguments: "Ordered strings passed to the application.",
  sparkSubmitParameters: "Spark options such as --class, --conf and --py-files.",
  configurationOverrides: "Optional application and monitoring settings.",
  applicationConfiguration: "Configuration groups such as spark-defaults.",
  classification: "Name of the configuration group.",
  configurations: "Nested configuration groups.",
  properties: "Configuration keys and string values.",
  monitoringConfiguration: "Log destinations and persistent application UI.",
  persistentAppUI: "Persistent application UI. Use ENABLED or DISABLED.",
  cloudWatchMonitoringConfiguration: "CloudWatch log group and stream options.",
  logGroupName: "CloudWatch log group name.",
  logStreamNamePrefix: "Prefix for CloudWatch log streams.",
  s3MonitoringConfiguration: "S3 log destination.",
  logUri: "S3 URI prefix for logs.",
  tags: "Job tags with string values."
};
const required = new Set([
  "name",
  "virtualClusterId",
  "executionRoleArn",
  "releaseLabel",
  "jobDriver",
  "sparkSubmitJobDriver",
  "entryPoint",
  "classification",
  "logGroupName",
  "logUri"
]);

export function correctedKey(group: string, key: string) {
  if (!Object.hasOwn(groups, group)) return;
  return Object.keys(groups[group]).find((name) => name.toLowerCase() === key.toLowerCase());
}

export function fieldInfo(name: string) {
  if (!Object.hasOwn(descriptions, name)) return;
  const value = Object.values(groups).find((group) => Object.hasOwn(group, name))?.[name];
  return {
    description: t(descriptions[name]),
    required: required.has(name),
    type: Array.isArray(value) ? "Array" : typeof value === "string" ? "String" : "Object",
    example: JSON.stringify(value, null, 2)
  };
}

export function propertyName(node: JsonNode, text: string): string {
  const key = node.getChild("PropertyName");
  if (!key) return "";
  try {
    return JSON.parse(text.slice(key.from, key.to));
  } catch {
    return "";
  }
}

export function enclosingField(node: JsonNode | null, text: string): string {
  for (let n = node; n; n = n.parent) {
    if (n.name === "Property") return propertyName(n, text);
  }
  return "StartJobRun";
}

export function fieldInsert(name: string, indent: string) {
  const info = fieldInfo(name);
  return JSON.stringify(name) + ": " + (info?.example ?? '""').replaceAll("\n", "\n" + indent);
}

export const emrCompletions: CompletionSource = (context) => {
  const { state, pos } = context;
  const text = state.doc.toString();
  const prefix = context.matchBefore(/"?[\w]*$/);
  if (!prefix || (!context.explicit && !prefix.text) || context.matchBefore(/\$\{\w*$/)) return null;
  const quoted = prefix.text.startsWith('"');
  const from = prefix.from + Number(quoted);
  const before = text.slice(0, prefix.from).trimEnd();
  let node: JsonNode | null = syntaxTree(state).resolveInner(prefix.from, -1);
  if (before.endsWith(":")) {
    if (enclosingField(node, text) !== "persistentAppUI") return null;
    return {
      from,
      options: ["ENABLED", "DISABLED"].map((label) => ({
        label,
        type: "enum",
        apply(view, _, start, end) {
          const suffix = /^\w*"?/.exec(view.state.sliceDoc(end))?.[0] ?? "";
          const from = start - Number(quoted);
          const insert = JSON.stringify(label);
          view.dispatch({ changes: { from, to: end + suffix.length, insert }, selection: { anchor: from + insert.length } });
        }
      }))
    };
  }
  if (!/[{,]$/.test(before)) return null;
  while (node && node.name !== "Object" && node.name !== "Array") node = node.parent;
  if (node?.name !== "Object") return null;
  const group = enclosingField(node.parent, text);
  if (!Object.hasOwn(groups, group)) return null;
  const taken = new Set(node.getChildren("Property").map((n) => propertyName(n, text)));
  if (taken.has("persistentAppUi")) taken.add("persistentAppUI");
  const indent = state.doc.lineAt(pos).text.match(/^\s*/)?.[0] ?? "";
  return {
    from,
    options: Object.keys(groups[group])
      .filter((key) => !taken.has(key))
      .map((label) => {
        const info = fieldInfo(label)!;
        return {
          label,
          type: "property",
          detail: info.type + (info.required ? " · " + t("Required") : ""),
          info: info.description,
          boost: info.required ? 10 : 0,
          apply(view, _, start, end) {
            const tail = view.state.sliceDoc(end);
            const suffix = /^\w*"?/.exec(tail)?.[0] ?? "";
            const keyOnly = /^\s*:/.test(tail.slice(suffix.length));
            const insert = keyOnly ? JSON.stringify(label) : fieldInsert(label, indent);
            view.dispatch({
              changes: { from: start - Number(quoted), to: end + suffix.length, insert },
              selection: { anchor: start - Number(quoted) + insert.length }
            });
          }
        };
      })
  };
};
