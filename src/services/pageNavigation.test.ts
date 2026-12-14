import { describe, expect, it } from "vitest";
import { getAdjacentPageId, getNavigationIndex, getPageIdByNavigationIndex } from "./pageNavigation";

describe("pageNavigation", () => {
  it("maps sidebar order to page ids", () => {
    expect(getPageIdByNavigationIndex(1)).toBe("history");
    expect(getPageIdByNavigationIndex(2)).toBe("submit");
    expect(getPageIdByNavigationIndex(3)).toBe("dashboard");
    expect(getPageIdByNavigationIndex(4)).toBe("templates");
    expect(getPageIdByNavigationIndex(5)).toBe("s3");
    expect(getPageIdByNavigationIndex(6)).toBe("glue");
    expect(getPageIdByNavigationIndex(7)).toBe("clusters");
    expect(getPageIdByNavigationIndex(8)).toBe("secrets");
    expect(getPageIdByNavigationIndex(9)).toBe("ai");
    // Settings is last even though the sidebar pins it below the nav list: the
    // number shortcuts follow the source order, top to bottom.
    expect(getPageIdByNavigationIndex(10)).toBe("settings");
    expect(getPageIdByNavigationIndex(11)).toBeUndefined();
  });

  it("maps page ids back to sidebar indexes", () => {
    expect(getNavigationIndex("history")).toBe(1);
    expect(getNavigationIndex("submit")).toBe(2);
    expect(getNavigationIndex("glue")).toBe(6);
    expect(getNavigationIndex("ai")).toBe(9);
    expect(getNavigationIndex("settings")).toBe(10);
  });

  it("cycles pages in sidebar order", () => {
    expect(getAdjacentPageId("history", -1)).toBe("settings");
    expect(getAdjacentPageId("settings", 1)).toBe("history");
    expect(getAdjacentPageId("history", 1)).toBe("submit");
    expect(getAdjacentPageId("s3", -1)).toBe("templates");
  });
});
