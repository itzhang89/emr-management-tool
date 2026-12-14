export function sparkSqlParameters(driver: unknown) {
  if (!driver || typeof driver !== "object" || !("sparkSqlJobDriver" in driver)) return;
  const sql = driver.sparkSqlJobDriver;
  if (sql && typeof sql === "object" && "sparkSqlParameters" in sql && typeof sql.sparkSqlParameters === "string") {
    return sql.sparkSqlParameters;
  }
}

export function parseSparkSubmitOptions(parameters = "") {
  const words = Array.from(parameters.matchAll(/(?:[^\s"'\\]|\\.|"[^"\\]*(?:\\.[^"\\]*)*"|'[^']*')+/g), ([word]) =>
    word.replace(/"((?:[^"\\]|\\.)*)"|'([^']*)'|\\(.)/g, (_, double, single, escaped) =>
      double?.replace(/\\(["\\])/g, "$1") ?? single ?? escaped));
  const pyFiles: string[] = [];
  const conf: [string, string][] = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]!;
    const separator = word.indexOf("=");
    const name = separator < 0 ? word : word.slice(0, separator);
    if (name !== "--conf" && name !== "--py-files") continue;
    const argument = separator < 0 ? words[i + 1] : word.slice(separator + 1);
    if (!argument || argument.startsWith("--")) continue;
    if (separator < 0) i += 1;
    if (name === "--py-files") {
      pyFiles.push(...argument.split(",").map((path) => path.trim()).filter(Boolean));
    } else {
      const equals = argument.indexOf("=");
      if (equals > 0) conf.push([argument.slice(0, equals), argument.slice(equals + 1)]);
    }
  }
  return { pyFiles, conf };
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
