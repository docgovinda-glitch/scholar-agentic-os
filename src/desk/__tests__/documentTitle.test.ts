import { describe, expect, it } from "vitest";
import { CANONICAL_ORIGIN, canonicalUrlFor, titleFor } from "../documentTitle";

describe("titleFor", () => {
  it("names each page, and shows a project name only on that project's pages", () => {
    expect(titleFor("/projects/p1/sources", "Communist Movement")).toBe("Communist Movement | Ask Scholar");
    expect(titleFor("/projects", "Communist Movement")).toBe("Projects | Ask Scholar");
    expect(titleFor("/sources-finder", "Communist Movement")).toBe("Sources Finder | Ask Scholar");
    expect(titleFor("/paraphraser", "Communist Movement")).toBe("Paraphraser | Ask Scholar");
    expect(titleFor("/ai-access/providers", "x")).toBe("AI Access | Ask Scholar");
    expect(titleFor("/nonexistent", "x")).toBe("Page not found | Ask Scholar");
  });
});

describe("canonicalUrlFor", () => {
  it("anchors canonical SEO URLs onto the primary askscholar.net domain", () => {
    expect(CANONICAL_ORIGIN).toBe("https://askscholar.net");
    expect(canonicalUrlFor("/")).toBe("https://askscholar.net/");
    expect(canonicalUrlFor("/sources-finder/")).toBe("https://askscholar.net/sources-finder");
    expect(canonicalUrlFor("/citation-audit")).toBe("https://askscholar.net/citation-audit");
    expect(canonicalUrlFor("/paraphraser")).toBe("https://askscholar.net/paraphraser");
    expect(canonicalUrlFor("/presentation")).toBe("https://askscholar.net/presentation");
  });
});
