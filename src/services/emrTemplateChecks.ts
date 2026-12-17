import { jsonLanguage } from "@codemirror/lang-json";
import type { Diagnostic } from "@codemirror/lint";
import { t } from "@/i18n/translate";
import type { TemplateVariableDefinition } from "@/types/domain";
import { correctedKey, enclosingField, fieldInfo, fieldInsert, propertyName, type JsonNode } from "./emrFields";
import { scanTemplateVariables } from "./jsonTemplateVariables";
import { parseSparkSubmitOptions } from "./jobDetailDisplay";
import { startJobPayload } from "./startJobPayload";
import { isBuiltinTemplateVariable, jobNameError, TEMPLATE_VARIABLE_PATTERN } from "./templateEngine";

export type TemplateIssue = Pick<Diagnostic, "from" | "to" | "severity" | "message"> & {
  target?: { field: string; key?: string; index?: number };
  fix?: { from: number; to?: number; insert?: string };
};
const pathKey = (path: PropertyKey[]) => JSON.stringify(path);

function removeProperty(prop: JsonNode) {
  if (prop.nextSibling?.name === ",") return { from: prop.from, to: prop.nextSibling.to };
  return { from: prop.prevSibling?.name === "," ? prop.prevSibling.from : prop.from, to: prop.to };
}

export function checkTemplate(text: string, variables: TemplateVariableDefinition[], accounts: string[]) {
  const issues: TemplateIssue[] = [];
  const tree = jsonLanguage.parser.parse(text);
  const root = tree.topNode.firstChild ?? tree.topNode;
  const report = (
    node: Pick<JsonNode, "from" | "to">,
    message: string,
    severity: Diagnostic["severity"] = "error",
    fix?: TemplateIssue["fix"],
    target?: TemplateIssue["target"]
  ) => {
    if (!target && node.to > node.from) {
      const current = tree.resolveInner(node.from, 1);
      const field = enclosingField(current, text);
      if (field === "entryPointArguments" && current.parent?.name === "Array") {
        const index = current.parent.getChildren("String").findIndex((item) => item.from === current.from);
        if (index >= 0) target = { field, index };
      } else if (field !== "StartJobRun" && current.name !== "PropertyName") {
        target = { field };
      }
    }
    issues.push({ from: node.from, to: node.to, severity, message, fix, target });
  };
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    tree.iterate({
      enter(node) {
        if (node.type.isError && !issues.length) report(node, t("Invalid JSON."));
      }
    });
    if (!issues.length) report(root, t("Invalid JSON."));
    return { issues, format: false };
  }
  const nodes = new Map<string, JsonNode>();
  let duplicate = false;
  function walk(node: JsonNode, path: PropertyKey[]) {
    nodes.set(pathKey(path), node);
    if (node.name === "Object") {
      const keys = new Set<string>();
      for (const prop of node.getChildren("Property")) {
        const key = propertyName(prop, text);
        if (keys.has(key)) {
          duplicate = true;
          report(prop.firstChild!, t("Duplicate key · {key}", { key }), "error", removeProperty(prop));
        }
        keys.add(key);
        walk(prop.lastChild!, [...path, key]);
      }
    } else if (node.name === "Array") {
      let i = 0;
      for (let n = node.firstChild; n; n = n.nextSibling) {
        if (!["[", "]", ","].includes(n.name)) walk(n, [...path, i++]);
      }
    }
  }
  walk(root, []);
  const at = (...path: PropertyKey[]) => nodes.get(pathKey(path));
  const monitorPath = ["configurationOverrides", "monitoringConfiguration"];
  const monitor = value?.configurationOverrides?.monitoringConfiguration;
  for (const key of ["persistentAppUi", "persistentAppUI"]) {
    const node = at(...monitorPath, key);
    if (!node || typeof monitor[key] !== "string") continue;
    const raw = monitor[key];
    const legacy = key === "persistentAppUi";
    const variable = scanTemplateVariables(raw).length > 0;
    const normalized = variable ? raw : raw.toUpperCase();
    if (!variable && !["ENABLED", "DISABLED"].includes(normalized)) continue;
    if (legacy || raw !== normalized) {
      const prop = node.parent!;
      const both = legacy && Object.hasOwn(monitor, "persistentAppUI");
      report(
        prop,
        t("Use persistentAppUI with ENABLED or DISABLED."),
        "warning",
        both
          ? removeProperty(prop)
          : { from: prop.from, to: prop.to, insert: '"persistentAppUI": ' + JSON.stringify(normalized) },
        { field: "persistentAppUI" }
      );
    }
    // Validate the placeholder's type now and its enum value after rendering.
    if (variable) monitor[key] = "ENABLED";
  }

  const result = startJobPayload.safeParse(value);
  for (const issue of result.error?.issues ?? []) {
    const path = issue.path;
    const node = at(...path);
    if (issue.code === "unrecognized_keys") {
      for (const key of issue.keys) {
        const prop = at(...path, key)?.parent;
        if (!prop) continue;
        const spelling = path.at(-1) ?? "StartJobRun";
        const replacement = correctedKey(String(spelling), key);
        const rename = replacement && !at(...path, replacement);
        report(
          prop.firstChild!,
          t("Unsupported field · {key}", { key }),
          "error",
          rename
            ? { from: prop.firstChild!.from, to: prop.firstChild!.to, insert: JSON.stringify(replacement) }
            : removeProperty(prop)
        );
      }
      continue;
    }
    const key = String(path.at(-1));
    if (!node) {
      const parent = at(...path.slice(0, -1)) ?? root;
      // A misspelled required key already has a rename action. Do not insert a second value.
      if (parent.getChildren("Property").some((prop) => propertyName(prop, text).toLowerCase() === key.toLowerCase()))
        continue;
      const indent = text.slice(text.lastIndexOf("\n", parent.from) + 1, parent.from).match(/^\s*/)?.[0] ?? "";
      const properties = parent.getChildren("Property");
      const last = properties.at(-1);
      const insert =
        (last ? "," : "") + "\n" + indent + "  " + fieldInsert(key, indent + "  ") + (last ? "" : "\n" + indent);
      report(
        { from: parent.from, to: parent.from + 1 },
        t("Missing field · {key}", { key }),
        "error",
        fieldInfo(key) ? { from: last?.to ?? parent.from + 1, insert } : undefined,
        { field: key }
      );
    } else {
      const reason =
        issue.code === "invalid_type"
          ? t("Expected {type}", { type: issue.expected })
          : issue.code === "invalid_value"
            ? t("Use persistentAppUI with ENABLED or DISABLED.")
            : issue.code === "too_small"
              ? t("Cannot be empty")
              : issue.message;
      report(node, (path.join(".") || "StartJobRun") + " · " + reason);
    }
  }

  const refs = scanTemplateVariables(text);
  const starts = new Set(refs.map((ref) => ref.from));
  for (const token of text.matchAll(/\$\{/g)) {
    if (!starts.has(token.index))
      report({ from: token.index, to: token.index + 2 }, t("Invalid variable placeholder."));
  }
  const seen = new Set<string>();
  for (const [index, variable] of variables.entries()) {
    const definition = { field: "variable", index };
    const key = variable.name;
    const target = refs.find((ref) => ref.name === key) ?? { from: 0, to: 0 };
    if (!/^\w+$/.test(key) || seen.has(key) || isBuiltinTemplateVariable(key)) {
      report(target, t("Invalid, duplicate or reserved variable · {key}", { key }), "error", undefined, definition);
    } else if (accounts.includes(key)) {
      report(target, t("Account value takes precedence · {key}", { key }), "warning", undefined, definition);
    } else if (!refs.some((ref) => ref.name === key)) {
      report(target, t("Unused variable · {key}", { key }), "warning", undefined, definition);
    } else if (
      variable.required &&
      (variable.defaultValue == null ||
        variable.defaultValue === "" ||
        (Array.isArray(variable.defaultValue) && !variable.defaultValue.length)) &&
      !["number", "boolean"].includes(variable.type)
    ) {
      report(target, t("Provide a test value · {key}", { key }), "info", undefined, definition);
    }
    seen.add(key);
  }
  for (const ref of refs) {
    if (!seen.has(ref.name) && !accounts.includes(ref.name) && !isBuiltinTemplateVariable(ref.name)) {
      report(ref, t("Missing variable · {key}", { key: ref.name }), "info");
    }
  }

  const sparkPath = ["jobDriver", "sparkSubmitJobDriver"];
  const driver = value?.jobDriver?.sparkSubmitJobDriver;
  for (const key of ["name", "virtualClusterId", "executionRoleArn", "releaseLabel"]) {
    if (typeof value?.[key] === "string" && !value[key].trim()) report(at(key)!, key + " · " + t("Cannot be empty"));
  }
  if (typeof value?.name === "string" && value.name.trim()) {
    const fixedPart = value.name.replace(TEMPLATE_VARIABLE_PATTERN, "");
    const problem = fixedPart ? jobNameError(fixedPart) : undefined;
    if (problem) report(at("name")!, t(problem));
  }
  if (typeof value?.virtualClusterId === "string" && value.virtualClusterId && !value.virtualClusterId.includes("${")) {
    report(at("virtualClusterId")!, t("Fixed cluster ID. Consider using the cluster variable."), "warning");
  }
  if (typeof value?.executionRoleArn === "string" && /::\d{12}:/.test(value.executionRoleArn)) {
    report(at("executionRoleArn")!, t("Fixed account ID. Consider using AWS_ACCOUNT_ID."), "warning");
  }
  if (!monitor?.cloudWatchMonitoringConfiguration && !monitor?.s3MonitoringConfiguration) {
    report(
      at("configurationOverrides")?.firstChild ?? root.firstChild ?? root,
      t("No S3 or CloudWatch log destination."),
      "warning",
      undefined,
      { field: "monitoringConfiguration" }
    );
  }
  const params = typeof driver?.sparkSubmitParameters === "string" ? driver.sparkSubmitParameters : "";
  if (typeof driver?.entryPoint === "string") {
    const entry = driver.entryPoint.trim();
    const dynamicPath = entry.startsWith("${") || (entry.startsWith("s3://") && entry.includes("${"));
    if (!dynamicPath && !/^s3:\/\/[^/]+\/.+/.test(entry)) {
      report(at(...sparkPath, "entryPoint")!, t("Spark entry point must be an S3 URI."));
    }
    if (/\.jar$/i.test(entry) && !/--class[=\s]/.test(params))
      report(at(...sparkPath, "entryPoint")!, t("Check the JAR main class."), "warning", undefined, {
        field: "mainClass"
      });
  }
  const defaults = new Map<string, string>();
  const configs = value?.configurationOverrides?.applicationConfiguration;
  if (Array.isArray(configs)) {
    for (const [index, item] of configs.entries()) {
      if (item?.classification !== "spark-defaults") continue;
      if (!item.properties || typeof item.properties !== "object") continue;
      for (const [key, val] of Object.entries(item.properties)) {
        if (typeof val !== "string") continue;
        if (defaults.has(key)) {
          const target = at("configurationOverrides", "applicationConfiguration", index, "properties", key);
          if (target)
            report(target, t("Duplicate or conflicting Spark setting · {key}", { key }), "warning", undefined, {
              field: "spark-defaults",
              key
            });
        }
        defaults.set(key, val);
      }
    }
  }
  const flags = new Set<string>();
  for (const [key, val] of parseSparkSubmitOptions(params).conf) {
    if (flags.has(key) || (defaults.has(key) && defaults.get(key) !== val)) {
      report(
        at(...sparkPath, "sparkSubmitParameters")!,
        t("Duplicate or conflicting Spark setting · {key}", { key }),
        "warning",
        undefined,
        { field: "sparkSubmitParameters", key }
      );
    }
    flags.add(key);
  }
  return { issues, format: !duplicate };
}
