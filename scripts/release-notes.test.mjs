import { describe, expect, it } from "vitest";
import { isPlaceholder, previousTag } from "./release-notes.mjs";

describe("release notes", () => {
  const tags = ["v0.3.0", "v0.2.10-beta10", "v0.2.10-beta9", "v0.2.9", "v0.2.9-beta2"];

  it("includes all beta changes and ignores higher versions on stable reruns", () => {
    expect(previousTag("v0.2.10", tags)).toBe("v0.2.9");
    expect(previousTag("v0.2.9", tags)).toBeNull();
  });

  it("compares beta numbers numerically within the same version", () => {
    expect(previousTag("v0.2.10-beta10", tags)).toBe("v0.2.10-beta9");
    expect(previousTag("v0.2.10-beta1", tags)).toBe("v0.2.9");
  });

  it("uses a stable baseline for manual packages", () => {
    expect(previousTag("stable-build-42", tags)).toBe("v0.3.0");
  });

  it("preserves custom notes even when they start with the placeholder", () => {
    expect(isPlaceholder("v1.0.0", "Stable release v1.0.0")).toBe(true);
    expect(isPlaceholder("v1.0.0", "Stable release v1.0.0\n更新说明")).toBe(false);
  });
});
