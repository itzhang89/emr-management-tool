import { jsonLanguage } from "@codemirror/lang-json";
import { propertyName } from "./emrFields";
import { parseSparkSubmitOptions } from "./jobDetailDisplay";
import { joinSparkRows, sparkRows } from "./templateSpark";

export const templateNameToken = "${template_name}";
export const submitUserSuffix = "-${submitUser}";
export const dateSuffix = "-${date:YYYYMMDD_HHmmss}";
export const previewClusterToken = "${virtualClusterId}";
export const sparkDriverPath = ["jobDriver", "sparkSubmitJobDriver"] as const;

export function isTemplateObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Replace just the selected value or insert its missing object path. */
export function setTemplateField(text: string, path: readonly string[], value: unknown) {
  let node = jsonLanguage.parser.parse(text).topNode.firstChild;
  for (const [index, key] of path.entries()) {
    if (node?.name !== "Object") return text;
    const properties = node.getChildren("Property");
    const property = properties
      .slice()
      .reverse()
      .find((item) => propertyName(item, text) === key);
    const child = property?.lastChild;
    if (child && index < path.length - 1) {
      node = child;
      continue;
    }
    if (child && JSON.stringify(JSON.parse(text.slice(child.from, child.to))) === JSON.stringify(value)) return text;
    const nested = path.slice(index + 1).reduceRight<unknown>((entry, segment) => ({ [segment]: entry }), value);
    const line = text.slice(text.lastIndexOf("\n", node.from - 1) + 1, node.from);
    const indent = line.match(/^\s*/)?.[0] ?? "";
    const encoded = JSON.stringify(nested, null, 2).replaceAll("\n", "\n" + indent + "  ");
    if (child) return text.slice(0, child.from) + encoded + text.slice(child.to);
    const last = properties.at(-1);
    const at = last?.to ?? node.from + 1;
    const insert =
      (last ? "," : "") +
      "\n" +
      indent +
      "  " +
      JSON.stringify(key) +
      ": " +
      encoded +
      (last || text.slice(at, node.to).includes("\n") ? "" : "\n" + indent);
    return text.slice(0, at) + insert + text.slice(at);
  }
  return text;
}

export function sparkFormFlag(parameters: string, flag: string) {
  const rows = sparkRows(parameters);
  const matches = rows?.filter((row) => row.key === flag);
  const { lines } = parseSparkSubmitOptions(parameters);
  const complex = lines.some((line) => line.split(/[\s=]/, 1)[0] === flag && !matches?.some((row) => row.raw === line));
  if (!rows || complex || !matches || matches.length > 1) return;
  return {
    value: matches[0]?.value ?? "",
    replace: (value: string) => {
      if (matches[0]?.value === value || (!matches.length && !value)) return parameters;
      const match = matches[0];
      const next = value ? joinSparkRows([{ key: flag, value }]) : "";
      if (!match?.raw) return parameters + (parameters && !/\s$/.test(parameters) ? " " : "") + next;
      let offset = 0;
      for (const line of lines) {
        const at = parameters.indexOf(line, offset);
        if (line === match.raw) return parameters.slice(0, at) + next + parameters.slice(at + line.length);
        offset = at + line.length;
      }
      return parameters;
    }
  };
}

export function updateOverrides(text: string, overrides: Record<string, unknown>) {
  const next = Object.fromEntries(Object.entries(overrides).filter(([, v]) => v !== undefined));
  const groups = next.applicationConfiguration;
  if (Array.isArray(groups) && !groups.length) delete next.applicationConfiguration;
  if (Object.keys(next).length) return setTemplateField(text, ["configurationOverrides"], next);
  const root = jsonLanguage.parser.parse(text).topNode.firstChild;
  const prop = root?.getChildren("Property").find((node) => propertyName(node, text) === "configurationOverrides");
  if (!prop) return text;
  const start = prop.prevSibling?.name === "," ? prop.prevSibling.from : prop.from;
  const end = start === prop.from && prop.nextSibling?.name === "," ? prop.nextSibling.to : prop.to;
  return text.slice(0, start) + text.slice(end);
}
