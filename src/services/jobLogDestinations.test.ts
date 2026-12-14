import { describe, expect, it } from "vitest";
import {
  buildJobS3LogPrefix,
  parseS3Uri,
  resolveJobLogDestinations
} from "./jobLogDestinations";
import type { JobLogConfiguration } from "@/types/domain";

describe("jobLogDestinations", () => {
  it("parses s3 uris with and without key prefixes", () => {
    expect(parseS3Uri("s3://logs-bucket/emr/")).toEqual({ bucket: "logs-bucket", prefix: "emr/" });
    expect(parseS3Uri("s3://logs-bucket")).toEqual({ bucket: "logs-bucket", prefix: "" });
  });

  it("builds the EMR on EKS job log prefix under the configured log uri", () => {
    expect(buildJobS3LogPrefix("s3://logs-bucket/emr/", "vc-1", "job-running")).toEqual({
      bucket: "logs-bucket",
      prefix: "emr/vc-1/jobs/job-running/"
    });
  });

  it("resolves cloudwatch and s3 destinations from describe monitoring configuration", () => {
    const configuration = makeConfiguration({
      cloudWatchLogGroupName: "/aws/emr-containers/jobs/custom",
      cloudWatchLogStreamNamePrefix: "custom-prefix",
      s3LogUri: "s3://logs-bucket/emr/"
    });

    expect(resolveJobLogDestinations(configuration, "vc-1", "job-running")).toEqual({
      cloudWatch: {
        logGroupName: "/aws/emr-containers/jobs/custom",
        streamNamePrefix: "custom-prefix/vc-1/jobs/job-running/"
      },
      s3: {
        bucket: "logs-bucket",
        prefix: "emr/vc-1/jobs/job-running/"
      }
    });
  });

  it("returns only the configured destination when monitoring is partial", () => {
    const cloudWatchOnly = makeConfiguration({ cloudWatchLogGroupName: "/aws/emr-containers/jobs/custom" });
    const s3Only = makeConfiguration({ s3LogUri: "s3://logs-bucket" });

    expect(resolveJobLogDestinations(cloudWatchOnly, "vc-1", "job-running")).toEqual({
      cloudWatch: {
        logGroupName: "/aws/emr-containers/jobs/custom",
        streamNamePrefix: "vc-1/jobs/job-running/"
      }
    });
    expect(resolveJobLogDestinations(s3Only, "vc-1", "job-running")).toEqual({
      s3: {
        bucket: "logs-bucket",
        prefix: "vc-1/jobs/job-running/"
      }
    });
  });

  it("returns no destinations when monitoring configuration is absent", () => {
    expect(resolveJobLogDestinations(makeConfiguration({}), "vc-1", "job-running")).toEqual({});
  });
});

function makeConfiguration(overrides: Partial<JobLogConfiguration>): JobLogConfiguration {
  return {
    name: "running-etl",
    cloudWatchLogGroupName: null,
    cloudWatchLogStreamNamePrefix: null,
    s3LogUri: null,
    ...overrides
  };
}
