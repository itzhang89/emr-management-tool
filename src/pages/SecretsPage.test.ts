import { describe, expect, it } from "vitest";
import {
  defaultSecretKvPairs,
  deleteConfirmationMatches,
  isCreatedBy,
  pairsFromSecretJson,
  pairsToSecretJson,
  secretArnSegment
} from "./SecretsPage";
import type { SecretSummary } from "@/types/domain";
import { inspectSecretJson,formatSecretJson } from "@/services/secretEditor";
import { buildSecretTreeRows } from "@/services/secretNameTree";

function summary(tags: Array<{ key: string; value: string }>): SecretSummary {
  return { name: "mysql.sales_ro", arn: "arn:aws:secretsmanager:::secret:mysql.sales_ro", tags };
}

it("merges single-child prefix levels until they branch, including inside a group", () => {
  const secrets = [
    "aaaa-bbbb-ccccc/dddd-eeee-ff1",
    "aaaa-bbbb-ccccc/dddd-eeee-ff2",
    "aaaa-bbbb-ccccc/other"
  ].map((name) => ({ name, arn: `secret:${name}`, tags: [] }));

  expect(buildSecretTreeRows(secrets).map(({ label, depth }) => [label, depth])).toEqual([
    ["aaaa-bbbb-ccccc", 0],
    ["dddd-eeee", 1],
    ["ff1", 2],
    ["ff2", 2],
    ["other", 1]
  ]);
});

it("preserves original separators and actionable secrets that share a group name", () => {
  const secrets = ["prod/db", "prod/db/read-only", "prod/db/writer", "prod-db", "other/one-key"]
    .map((name) => ({ name, arn: `secret:${name}`, tags: [] }));
  const rows = buildSecretTreeRows(secrets);
  expect(rows.flatMap(row => "prefix" in row ? [row.count] : [])).toEqual([4,3]);
  expect(rows.map(({ label, depth }) => [label, depth])).toEqual([
    ["prod", 0],
    ["/db", 1],
    ["prod/db", 2],
    ["read-only", 2],
    ["writer", 2],
    ["-db", 1],
    ["other/one-key", 0]
  ]);
  expect(rows.flatMap((row) => ("secret" in row ? [row.secret] : []))).toEqual(secrets);
});

describe("isCreatedBy", () => {
  it("matches only the createdBy tag, not the last modifier", () => {
    const secret = summary([
      { key: "createdBy", value: "alice" },
      { key: "lastModifiedBy", value: "bob" }
    ]);
    expect(isCreatedBy(secret, "alice")).toBe(true);
    expect(isCreatedBy(secret, "bob")).toBe(false);
  });

  it("treats untagged secrets and unknown users as not mine", () => {
    expect(isCreatedBy(summary([]), "alice")).toBe(false);
    expect(isCreatedBy(summary([{ key: "createdBy", value: "alice" }]), undefined)).toBe(false);
  });

  it("ignores the legacy submitUser tag", () => {
    expect(isCreatedBy(summary([{ key: "submitUser", value: "alice" }]), "alice")).toBe(false);
  });
});

describe("deleteConfirmationMatches", () => {
  it("requires the exact secret name, ignoring surrounding whitespace", () => {
    expect(deleteConfirmationMatches("mysql.sales_ro", "mysql.sales_ro")).toBe(true);
    expect(deleteConfirmationMatches("  mysql.sales_ro  ", "mysql.sales_ro")).toBe(true);
  });

  it("rejects partial, differently cased, or empty input", () => {
    expect(deleteConfirmationMatches("mysql", "mysql.sales_ro")).toBe(false);
    expect(deleteConfirmationMatches("MySQL.Sales_RO", "mysql.sales_ro")).toBe(false);
    expect(deleteConfirmationMatches("", "mysql.sales_ro")).toBe(false);
  });

  it("stays unarmed when there is no pending secret", () => {
    expect(deleteConfirmationMatches("", undefined)).toBe(false);
    expect(deleteConfirmationMatches("mysql.sales_ro", undefined)).toBe(false);
  });
});

describe("pairsToSecretJson / pairsFromSecretJson", () => {
  it("builds a JSON object and keeps port numeric", () => {
    const json = pairsToSecretJson([
      { id: "1", key: "username", value: "alice" },
      { id: "2", key: "port", value: "3306" },
      { id: "3", key: "  ", value: "skip" },
      { id: "4", key: "password", value: "x" }
    ]);
    expect(JSON.parse(json)).toEqual({
      username: "alice",
      port: 3306,
      password: "x"
    });
  });

  it("round-trips object fields into editable pairs", () => {
    const pairs = pairsFromSecretJson(
      JSON.stringify({ username: "bob", host: "db.example", port: 5432 })
    );
    expect(pairs.map((pair) => ({ key: pair.key, value: pair.value }))).toEqual([
      { key: "username", value: "bob" },
      { key: "host", value: "db.example" },
      { key: "port", value: "5432" }
    ]);
  });

  it("starts create with the default credential keys", () => {
    expect(defaultSecretKvPairs().map((pair) => pair.key)).toEqual([
      "username",
      "password",
      "host",
      "port",
      "database"
    ]);
  });
});

describe("secretArnSegment", () => {
  it("returns everything after the last colon, AWS suffix included", () => {
    expect(
      secretArnSegment("arn:aws:secretsmanager:us-east-1:123456789012:secret:mysql.sales-AbCdEf")
    ).toBe("mysql.sales-AbCdEf");
  });

  it("keeps slashes in a path-style secret name intact", () => {
    expect(secretArnSegment("arn:aws:secretsmanager:us-east-1:123:secret:prod/db/password-XyZ123")).toBe(
      "prod/db/password-XyZ123"
    );
  });

  it("falls back to the whole string when there is no colon", () => {
    expect(secretArnSegment("mysql.sales")).toBe("mysql.sales");
    expect(secretArnSegment("")).toBe("");
  });
});

it("keeps nested values and precise numeric literals in JSON mode", () => {
  const raw = '{"db":{"enabled":true,"id":9007199254740993},"tags":["a,b","a:b",null]}';
  expect(inspectSecretJson(raw)).toEqual({editable:false,error:undefined});
  const formatted = formatSecretJson(raw);
  expect(formatted).toContain("9007199254740993");
  expect(JSON.parse(formatted)).toEqual(JSON.parse(raw));
  expect(inspectSecretJson('{"port":"3306"}').editable).toBe(false);
  expect(inspectSecretJson('{"port":3306,"username":"db"}').editable).toBe(true);
  expect(inspectSecretJson('{"db":{"name":"one","\\u006eame":"two"}}').error).toBeTruthy();
  expect(inspectSecretJson('{"":"missing"}').error).toBeTruthy();
  expect(inspectSecretJson("null").error).toBeTruthy();
});
