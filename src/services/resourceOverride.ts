import type { ResolvedJobPayload, SparkResourceConfig } from "@/types/domain";

const RESOURCE_KEYS = [
  "spark.driver.cores",
  "spark.driver.memory",
  "spark.executor.cores",
  "spark.executor.memory",
  "spark.executor.instances"
] as const;

export function applyResourceOverride(
  payload: ResolvedJobPayload,
  resources: SparkResourceConfig
): ResolvedJobPayload {
  const next = structuredClone(payload);
  const driver = next.jobDriver.sparkSubmitJobDriver;
  const values = resourcePropertyMap(resources);
  const defaults = (next.configurationOverrides?.applicationConfiguration ?? []).filter(
    (item): item is { properties: Record<string, string> } =>
      !!item && typeof item === "object" && "classification" in item && item.classification === "spark-defaults" &&
      "properties" in item && !!item.properties && typeof item.properties === "object"
  );
  const configured = new Set<string>();
  for (const { properties } of defaults) {
    for (const key of RESOURCE_KEYS) {
      if (!Object.hasOwn(properties, key)) continue;
      properties[key] = values[key];
      configured.add(key);
    }
  }

  // Replace only whole --conf arguments, preserving quoted values and unrelated whitespace.
  const flags = new Set<string>();
  const parameters = (driver.sparkSubmitParameters ?? "").replace(
    /(?:^|\s)--conf(?:\s+|=)(["']?)([\w.-]+)=([^\s"']+)\1(?=\s|$)|"(?:\\.|[^"\\])*"|'[^']*'/g,
    (match, quote, key, previous) => {
      if (!Object.hasOwn(values, key)) return match;
      flags.add(key);
      return match.slice(0, -previous.length - quote.length) + values[key as keyof typeof values] + quote;
    }
  );
  const missing = RESOURCE_KEYS.filter((key) => !configured.has(key) && !flags.has(key));
  if (configured.size && !flags.size) {
    for (const key of missing) defaults[0].properties[key] = values[key];
  } else {
    const additions = missing.map((key) => `--conf ${key}=${values[key]}`);
    driver.sparkSubmitParameters = [parameters, ...additions].filter(Boolean).join(" ");
  }
  return next;
}

function resourcePropertyMap(resources: SparkResourceConfig) {
  return {
    "spark.driver.cores": String(resources.driverCores),
    "spark.driver.memory": resources.driverMemory,
    "spark.executor.cores": String(resources.executorCores),
    "spark.executor.memory": resources.executorMemory,
    "spark.executor.instances": String(resources.executorInstances)
  };
}
