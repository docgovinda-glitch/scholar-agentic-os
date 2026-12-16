import { describe, expect, it } from "vitest";
import { titleFor } from "../documentTitle";

describe("titleFor", () => {
  it("names each page, and shows a project name only on that project's pages", () => {
    expect(titleFor("/projects/p1/sources", "Communist Movement")).toBe("Communist Movement | Ask Scholar");
    expect(titleFor("/projects", "Communist Movement")).toBe("Projects | Ask Scholar");
    expect(titleFor("/sources-finder", "Communist Movement")).toBe("Sources Finder | Ask Scholar");
    expect(titleFor("/ai-access/providers", "x")).toBe("AI Access | Ask Scholar");
    expect(titleFor("/nonexistent", "x")).toBe("Page not found | Ask Scholar");
  });
});
