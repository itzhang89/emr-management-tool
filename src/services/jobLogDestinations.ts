import type { JobLogConfiguration } from "@/types/domain";

export interface CloudWatchLogDestination {
  logGroupName: string;
  streamNamePrefix?: string;
}

export interface S3LogDestination {
  bucket: string;
  prefix: string;
}

export interface JobLogDestinations {
  cloudWatch?: CloudWatchLogDestination;
  s3?: S3LogDestination;
}

export function buildJobCloudWatchStreamPrefix(
  logStreamNamePrefix: string | undefined,
  virtualClusterId: string,
  jobId: string
) {
  const basePrefix = logStreamNamePrefix?.trim() ?? "";
  const normalizedBasePrefix = basePrefix && !basePrefix.endsWith("/") ? `${basePrefix}/` : basePrefix;
  return `${normalizedBasePrefix}${virtualClusterId}/jobs/${jobId}/`;
}

export function parseS3Uri(uri: string): { bucket: string; prefix: string } | undefined {
  const trimmed = uri.trim();
  const match = /^s3:\/\/([^/]+)\/?(.*)$/.exec(trimmed);
  if (!match) return undefined;

  const prefix = match[2] ?? "";
  return {
    bucket: match[1],
    prefix: prefix && !prefix.endsWith("/") ? `${prefix}/` : prefix
  };
}

export function buildJobS3LogPrefix(logUri: string, virtualClusterId: string, jobId: string): S3LogDestination | undefined {
  const parsed = parseS3Uri(logUri);
  if (!parsed) return undefined;

  const jobPrefix = `${virtualClusterId}/jobs/${jobId}/`;
  return {
    bucket: parsed.bucket,
    prefix: `${parsed.prefix}${jobPrefix}`
  };
}

export function resolveJobLogDestinations(
  configuration: JobLogConfiguration,
  virtualClusterId: string,
  jobId: string
): JobLogDestinations {
  const destinations: JobLogDestinations = {};

  if (configuration.cloudWatchLogGroupName?.trim()) {
    destinations.cloudWatch = {
      logGroupName: configuration.cloudWatchLogGroupName.trim(),
      streamNamePrefix: buildJobCloudWatchStreamPrefix(
        configuration.cloudWatchLogStreamNamePrefix ?? undefined,
        virtualClusterId,
        jobId
      )
    };
  }

  if (configuration.s3LogUri?.trim()) {
    destinations.s3 = buildJobS3LogPrefix(configuration.s3LogUri, virtualClusterId, jobId);
  }

  return destinations;
}
