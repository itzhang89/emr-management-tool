export function sparkSqlParameters(driver: unknown) {
  if (!driver || typeof driver !== "object" || !("sparkSqlJobDriver" in driver)) return;
  const sql = driver.sparkSqlJobDriver;
  if (sql && typeof sql === "object" && "sparkSqlParameters" in sql && typeof sql.sparkSqlParameters === "string") {
    return sql.sparkSqlParameters;
  }
}

export function parseSparkSubmitOptions(parameters = "") {
  // Keep the original shell spelling for display and decode only the values used by the other tabs.
  const tokens = Array.from(parameters.matchAll(/(?:[^\s"'\\]|\\[\s\S]|"(?:[^"\\]|\\[\s\S])*"|'[^']*'|["'\\][\s\S]*)+/g));
  const isOption = (token: string) => /^--?[a-z][\w-]*(?:=|$)/i.test(token);
  const decode = (token: string) => token.replace(/"((?:[^"\\]|\\[\s\S])*)"|'([^']*)'|\\([\s\S])/g,
    (_, double, single, escaped) => double?.replace(/\\(["\\])/g, "$1") ?? single ?? escaped);
  const lines: string[] = [];
  const pyFiles: string[] = [];
  const conf: [string, string][] = [];
  let lineStart = tokens[0]?.index ?? 0;
  let afterOptionTerminator = false;
  for (const [index, token] of tokens.entries()) {
    const raw = token[0];
    if (afterOptionTerminator) continue;
    if (raw === "--" || isOption(raw)) {
      const previous = tokens[index - 1];
      if (previous) lines.push(parameters.slice(lineStart, previous.index + previous[0].length));
      lineStart = token.index;
    }
    if (raw === "--") {
      afterOptionTerminator = true;
      continue;
    }
    const separator = raw.indexOf("=");
    const name = separator < 0 ? raw : raw.slice(0, separator);
    if (name !== "--conf" && name !== "--py-files") continue;
    const next = tokens[index + 1]?.[0];
    const argument = separator >= 0 ? decode(raw.slice(separator + 1)) :
      next && next !== "--" && !isOption(next) ? decode(next) : undefined;
    if (!argument) continue;
    if (name === "--py-files") {
      pyFiles.push(...argument.split(",").map((path) => path.trim()).filter(Boolean));
    } else {
      const equals = argument.indexOf("=");
      if (equals > 0) conf.push([argument.slice(0, equals), argument.slice(equals + 1)]);
    }
  }
  const last = tokens.at(-1);
  if (last) lines.push(parameters.slice(lineStart, last.index + last[0].length));
  return { lines, pyFiles, conf };
}

export function configurationEntries(value: unknown, spark: [string, string][] = []): [string, string][] {
  const entries = [...spark];
  function visit(node: unknown, path: string) {
    if (node == null) return;
    if (Array.isArray(node)) {
      node.forEach((child, index) => visit(child, `${path}[${index}]`));
    } else if (typeof node === "object") {
      Object.entries(node).forEach(([key, child]) => visit(child, path ? `${path}.${key}` : key));
    } else if (path && node !== "") {
      entries.push([path, String(node)]);
    }
  }
  visit(value, "");
  return entries;
}
