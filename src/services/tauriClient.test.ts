import { describe, expect, it, vi } from "vitest";
import { Channel, type InvokeArgs } from "@tauri-apps/api/core";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { createTauriClient } from "./tauriClient";

describe("createTauriClient", () => {
  it("passes command names and payloads through a single invoke boundary", async () => {
    const invoke = vi.fn().mockResolvedValue({ clusters: [{ id: "vc-1", name: "prod" }] });
    const client = createTauriClient(invoke);

    const result = await client.listVirtualClusters({ accountId: "acct-prod" });

    expect(result).toEqual({ clusters: [{ id: "vc-1", name: "prod" }] });
    expect(invoke).toHaveBeenCalledWith("list_virtual_clusters", { request: { accountId: "acct-prod" } });
  });

  it("separates account and template context from the AWS payload on legacy reruns", async () => {
    const invoke = vi.fn().mockResolvedValue({});
    const client = createTauriClient(invoke);
    const payload = {
      name: "network-test", virtualClusterId: "vc-1", executionRoleArn: "role", releaseLabel: "emr-7.2.0-latest",
      jobDriver: { sparkSubmitJobDriver: { entryPoint: "s3://example/network_test.py" } }
    };
    const context = { accountId: "acct-test", templateName: "network-test" };
    const stored = JSON.parse(JSON.stringify({
      ...payload, ...context, application: { type: "jar" }, resources: {},
      configurationOverrides: { monitoringConfiguration: { persistentAppUi: "Enabled", s3MonitoringConfiguration: null } }
    }));
    await client.startJobRun(stored);
    expect(invoke).toHaveBeenCalledWith("start_job_run", { request: {
      ...context, payload: { ...payload, configurationOverrides: { monitoringConfiguration: { persistentAppUI: "ENABLED" } } }
    } });
  });

  it("sends the update channel nested under request", async () => {
    const invoke = vi.fn().mockResolvedValue(null);
    const client = createTauriClient(invoke);

    await client.checkAppUpdate("beta");
    expect(invoke).toHaveBeenCalledWith("check_app_update", { request: { channel: "beta" } });

    await client.checkPortableUpdate("beta");
    expect(invoke).toHaveBeenCalledWith("check_portable_update", { request: { channel: "beta" } });
  });

  it("forwards install progress from the Tauri channel while the command runs", async () => {
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    const onProgress = vi.fn();
    const invoke = vi.fn((_command: string, args?: InvokeArgs) => {
      const { onProgress: progress } = args as { onProgress: Channel<number> };
      progress.onmessage(35);
      progress.onmessage(100);
    });
    mockIPC(invoke);
    const client = createTauriClient();

    try {
      await client.installAppUpdate("stable", onProgress);
      expect(invoke).toHaveBeenCalledWith("install_app_update", {
        request: { channel: "stable" },
        onProgress: expect.any(Channel)
      });
      expect(onProgress.mock.calls).toEqual([[35], [100]]);
      const { onProgress: progress } = invoke.mock.calls[0][1] as { onProgress: Channel<number> };
      progress.onmessage(100);
      expect(onProgress).toHaveBeenCalledTimes(2);
    } finally {
      clearMocks();
      vi.unstubAllGlobals();
    }
  });

  it("lists importable AWS CLI profiles without exposing secrets", async () => {
    const profiles = [{ profileName: "dev", region: "us-east-1", accessKeyIdMasked: "AKIA****1234", canImport: true }];
    const invoke = vi.fn().mockResolvedValue(profiles);
    const client = createTauriClient(invoke);

    const result = await client.listAwsCliProfiles();

    expect(result).toEqual(profiles);
    expect(result[0]).not.toHaveProperty("secretAccessKey");
    expect(invoke).toHaveBeenCalledWith("list_aws_cli_profiles", undefined);
  });

  it("imports an AWS CLI profile by name without returning secrets to the frontend", async () => {
    const account = {
      id: "aws-profile-dev",
      name: "dev",
      region: "us-east-1",
      accessKeyIdMasked: "AKIA****1234",
      isActive: true
    };
    const invoke = vi.fn().mockResolvedValue(account);
    const client = createTauriClient(invoke);

    const result = await client.importAwsCliProfile({
      profileName: "dev",
      region: "us-east-1",
      makeActive: true
    });

    expect(result).toEqual(account);
    expect(result).not.toHaveProperty("secretAccessKey");
    expect(invoke).toHaveBeenCalledWith("import_aws_cli_profile", {
      request: { profileName: "dev", region: "us-east-1", makeActive: true }
    });
  });

  it("loads AWS CLI profile credentials for the import form", async () => {
    const credentials = {
      profileName: "dev",
      accessKeyId: "AKIATEST",
      secretAccessKey: "secret",
      region: "eu-west-1"
    };
    const invoke = vi.fn().mockResolvedValue(credentials);
    const client = createTauriClient(invoke);

    const result = await client.loadAwsCliProfile({ profileName: "dev" });

    expect(result).toEqual(credentials);
    expect(invoke).toHaveBeenCalledWith("load_aws_cli_profile", { request: { profileName: "dev" } });
  });

  it("exposes job log discovery commands through the invoke boundary", async () => {
    const invoke = vi.fn().mockResolvedValue([]);
    const client = createTauriClient(invoke);

    await client.listJobLogStreams({
      jobId: "job-1",
      logGroupName: "/emr-containers/jobs",
      streamNamePrefix: "prefix/vc-1/jobs/job-1/"
    });
    await client.listS3JobLogObjects({
      bucket: "logs-bucket",
      prefix: "logs/vc-1/jobs/job-1/"
    });

    expect(invoke).toHaveBeenCalledWith("list_job_log_streams", {
      request: {
        jobId: "job-1",
        logGroupName: "/emr-containers/jobs",
        streamNamePrefix: "prefix/vc-1/jobs/job-1/"
      }
    });
    expect(invoke).toHaveBeenCalledWith("list_s3_job_log_objects", {
      request: {
        bucket: "logs-bucket",
        prefix: "logs/vc-1/jobs/job-1/"
      }
    });
  });

  it("passes createdAfterDays through the invoke boundary", async () => {
    const invoke = vi.fn().mockResolvedValue([]);
    const client = createTauriClient(invoke);

    await client.listJobRuns({
      accountId: "acct-test",
      virtualClusterId: "vc-1",
      createdAfterDays: 30
    });

    expect(invoke).toHaveBeenCalledWith("list_job_runs", {
      request: { accountId: "acct-test", virtualClusterId: "vc-1", createdAfterDays: 30 }
    });
  });

  it("invokes sync_job_runs for background AWS sync", async () => {
    const invoke = vi.fn().mockResolvedValue(12);
    const client = createTauriClient(invoke);

    const synced = await client.syncJobRuns({
      accountId: "acct-test",
      virtualClusterId: "vc-1",
      createdAfterDays: 15
    });

    expect(synced).toBe(12);
    expect(invoke).toHaveBeenCalledWith("sync_job_runs", {
      request: { accountId: "acct-test", virtualClusterId: "vc-1", createdAfterDays: 15 }
    });
  });

  it("loads a read-only S3 job log object without using the editable text object command", async () => {
    const invoke = vi.fn().mockResolvedValue({ bucket: "logs-bucket", key: "stderr.gz", content: "hello log\n" });
    const client = createTauriClient(invoke);

    const result = await client.getS3JobLogObject({ bucket: "logs-bucket", key: "stderr.gz" });

    expect(result.content).toBe("hello log\n");
    expect(invoke).toHaveBeenCalledWith("get_s3_job_log_object", {
      request: { bucket: "logs-bucket", key: "stderr.gz" }
    });
  });

  it("does not silently return production mock data outside Tauri", async () => {
    const client = createTauriClient();

    await expect(client.listVirtualClusters({ accountId: "acct-prod" })).rejects.toMatchObject({
      code: "DemoModeUnavailable"
    });
  });
});
