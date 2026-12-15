import { jsonLanguage } from "@codemirror/lang-json";
import { firstLevelSecretFields } from "./secretJson";

export type SecretKvPair = { id: string; key: string; value: string };

function newPairId(): string {
  return crypto.randomUUID();
}

/** Default DB credential fields for a new secret. */
export function defaultSecretKvPairs(): SecretKvPair[] {
  return [
    { id: newPairId(), key: "username", value: "" },
    { id: newPairId(), key: "password", value: "" },
    { id: newPairId(), key: "host", value: "" },
    { id: newPairId(), key: "port", value: "3306" },
    { id: newPairId(), key: "database", value: "" }
  ];
}

/**
 * The resource segment of a Secrets Manager ARN: everything after the last
 * colon, e.g. `arn:…:secret:mysql.sales-AbCdEf` → `mysql.sales-AbCdEf`.
 * AWS appends a 6-character suffix to that segment, so it is not always the
 * plain secret name — but it is what the API accepts as a SecretId.
 */
export function secretArnSegment(arn: string): string {
  return arn.slice(arn.lastIndexOf(":") + 1);
}

/** Aggregate first-level key/value rows into a JSON object string for the API. */
export function pairsToSecretJson(pairs: SecretKvPair[]): string {
  const object: Record<string, unknown> = Object.create(null);
  for (const pair of pairs) {
    const key = pair.key.trim();
    if (!key) continue;
    const trimmed = pair.value.trim();
    if (key === "port" && /^-?\d+$/.test(trimmed)) {
      object[key] = Number(trimmed);
    } else {
      object[key] = pair.value;
    }
  }
  return JSON.stringify(object);
}

/** Load first-level fields from a SecretString into editable pairs. */
export function pairsFromSecretJson(raw: string): SecretKvPair[] {
  const parsed = firstLevelSecretFields(raw);
  if (parsed.kind === "object") {
    if (parsed.fields.length === 0) return defaultSecretKvPairs();
    return parsed.fields.map((field) => ({
      id: newPairId(),
      key: field.key,
      value: field.value
    }));
  }
  return [{ id: newPairId(), key: "value", value: parsed.value }];
}

// Restrict the string-only form to objects it can write back without coercion.
export function inspectSecretJson(raw: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: "Secret value must be valid JSON." };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { error: "Expected a JSON object." };
  }
  const keys: Set<string>[] = [];
  let error: string | undefined;
  jsonLanguage.parser.parse(raw).iterate({
    enter(node) {
      if (node.name === "Object") keys.push(new Set());
      if (node.name === "PropertyName") {
        const key: string = JSON.parse(raw.slice(node.from, node.to));
        const current = keys[keys.length - 1];
        if (!key.trim()) error = "Key is required.";
        if (current.has(key)) error = "Duplicate JSON key.";
        current.add(key);
      }
    },
    leave(node) {
      if (node.name === "Object") keys.pop();
    }
  });
  const entries = Object.entries(parsed);
  const editable =
    entries.length > 0 &&
    entries.every(([key, value]) => {
      if (key.trim() !== key || /[\r\n]/.test(key)) return false;
      if (key === "port") return Number.isSafeInteger(value);
      return typeof value === "string" && !/[\r\n]/.test(value);
    });
  return { error, editable };
}

// Change whitespace alone so large numeric literals and escaped strings survive formatting.
export function formatSecretJson(raw: string) {
  const tokens = raw.match(/"(?:[^"\\]|\\.)*"|[^\s"{}\[\],:]+|[{}\[\],:]/g) ?? [];
  let depth = 0;
  const newline = () => "\n" + "  ".repeat(depth);
  return tokens
    .map((token, index) => {
      if (token === "{" || token === "[") {
        depth++;
        return token + (["}", "]"].includes(tokens[index + 1]) ? "" : newline());
      }
      if (token === "}" || token === "]") {
        depth--;
        return (["{", "["].includes(tokens[index - 1]) ? "" : newline()) + token;
      }
      if (token === ",") return "," + newline();
      if (token === ":") return ": ";
      return token;
    })
    .join("");
}
