import { z } from "zod";
import type { AwsDescribedJobRun, JobRunSummary, ResolvedJobPayload } from "@/types/domain";

export type StartJobPayloadJson = ResolvedJobPayload;

type ApplicationConfiguration = {
  classification: string;
  properties?: Record<string, string>;
  configurations?: ApplicationConfiguration[];
};

// Older DescribeJobRun snapshots serialized absent optional fields as null.
function optionalField<T extends z.ZodType>(schema: T) {
  return schema.nullish().transform((value) => value ?? undefined);
}

const configuration: z.ZodType<ApplicationConfiguration> = z.lazy(() =>
  z.strictObject({
    classification: z.string().min(1),
    properties: optionalField(z.record(z.string(), z.string())),
    configurations: z.array(configuration).optional()
  })
);

const persistentAppUI = z.string().toUpperCase().pipe(z.enum(["ENABLED", "DISABLED"]));
const monitoring = z.strictObject({
  persistentAppUI: optionalField(persistentAppUI),
  persistentAppUi: optionalField(persistentAppUI),
  cloudWatchMonitoringConfiguration: optionalField(z.strictObject({
    logGroupName: z.string().min(1),
    logStreamNamePrefix: optionalField(z.string())
  })),
  s3MonitoringConfiguration: optionalField(z.strictObject({ logUri: z.string().min(1) }))
}).transform(({ persistentAppUi, ...rest }, ctx) => {
  if (persistentAppUi && rest.persistentAppUI && persistentAppUi !== rest.persistentAppUI) {
    ctx.addIssue({ code: "custom", message: "Conflicting persistentAppUI and persistentAppUi values" });
  }
  if (persistentAppUi) rest.persistentAppUI = persistentAppUi;
  return rest;
});

// Only expose fields that the Rust StartJobRun builder actually forwards.
export const startJobPayload = z.strictObject({
  name: z.string(),
  virtualClusterId: z.string(),
  executionRoleArn: z.string(),
  releaseLabel: z.string(),
  jobDriver: z.strictObject({
    sparkSubmitJobDriver: z.strictObject({
      entryPoint: z.string(),
      entryPointArguments: z.array(z.string()).optional(),
      sparkSubmitParameters: z.string().optional()
    })
  }),
  configurationOverrides: z.strictObject({
    applicationConfiguration: z.array(configuration).optional(),
    monitoringConfiguration: optionalField(monitoring)
  }).optional(),
  tags: z.record(z.string(), z.string()).optional()
});

export function normalizeStartJobPayload(payload: ResolvedJobPayload): ResolvedJobPayload {
  // Older previews and saved requests included UI metadata. Never trust it as account context.
  const input: Record<string, unknown> = { ...payload };
  for (const key of ["application", "arguments", "resources", "sparkConfig", "templateName", "accountId"]) {
    delete input[key];
  }
  if (input.configurationOverrides == null) delete input.configurationOverrides;
  const result = startJobPayload.safeParse(input);
  if (!result.success) {
    throw new Error(result.error.issues.map(({ path, message }) => `${path.join(".") || "StartJobRun"}: ${message}`).join("\n"));
  }
  return result.data;
}

export function isSparkSubmitDescribe(job: JobRunSummary): boolean {
  return job.describeDetails?.jobDriver?.type === "sparkSubmit";
}

export function describeJobToStartJobPayload(job: JobRunSummary): StartJobPayloadJson {
  const details = job.describeDetails;
  if (!details) {
    throw new Error("Job describe details are required.");
  }
  const driver = details.jobDriver;
  if (!driver || driver.type !== "sparkSubmit") {
    throw new Error("Only sparkSubmit jobs can be converted to a StartJobRun payload.");
  }

  const payload: StartJobPayloadJson = {
    name: job.name,
    virtualClusterId: job.virtualClusterId,
    executionRoleArn: details.executionRoleArn ?? "",
    releaseLabel: details.releaseLabel ?? "",
    jobDriver: {
      sparkSubmitJobDriver: {
        entryPoint: driver.entryPoint ?? "",
        entryPointArguments: driver.entryPointArguments ?? [],
        sparkSubmitParameters: driver.sparkSubmitParameters
      }
    }
  };

  if (details.configurationOverrides) {
    payload.configurationOverrides = details.configurationOverrides;
  }

  return payload;
}

export function liveSparkSubmitDriver(job?: AwsDescribedJobRun | null) {
  const driver = job?.jobDriver;
  if (!driver || typeof driver !== "object" || !("sparkSubmitJobDriver" in driver)) return;
  const spark = driver.sparkSubmitJobDriver;
  if (!spark || typeof spark !== "object" || !("entryPoint" in spark) ||
      typeof spark.entryPoint !== "string" || !spark.entryPoint.trim()) return;
  const args = "entryPointArguments" in spark ? spark.entryPointArguments : undefined;
  const options = "sparkSubmitParameters" in spark ? spark.sparkSubmitParameters : undefined;
  return {
    entryPoint: spark.entryPoint,
    entryPointArguments: Array.isArray(args) ? args.filter((arg): arg is string => typeof arg === "string") : undefined,
    sparkSubmitParameters: typeof options === "string" ? options : undefined
  };
}

export function liveDescribeToStartJobPayload(job: JobRunSummary, detail: AwsDescribedJobRun): StartJobPayloadJson {
  const spark = liveSparkSubmitDriver(detail);
  if (!spark) throw new Error("Source Rerun currently supports sparkSubmit jobs only.");
  return describeJobToStartJobPayload({
    ...job,
    name: detail.name ?? job.name,
    describeDetails: {
      executionRoleArn: detail.executionRoleArn,
      releaseLabel: detail.releaseLabel,
      jobDriver: { type: "sparkSubmit", ...spark },
      configurationOverrides: detail.configurationOverrides && typeof detail.configurationOverrides === "object"
        ? detail.configurationOverrides
        : undefined
    }
  });
}

export function parseSourceJobPayload(
  text: string
): { ok: true; payload: StartJobPayloadJson } | { ok: false; error: string } {
  try {
    const value = JSON.parse(text) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return { ok: false, error: "Source payload must be a JSON object." };
    }
    return { ok: true, payload: value as StartJobPayloadJson };
  } catch {
    return { ok: false, error: "Invalid JSON." };
  }
}

export function formatSourceJobPayload(payload: StartJobPayloadJson): string {
  return JSON.stringify(payload, null, 2);
}
