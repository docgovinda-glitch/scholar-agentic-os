import { describe, expect, it } from "vitest";
import { inTextCitation, researchStyleId } from "../sourceFormat.ts";
import type { VerifiedSource } from "../../../../domain/research/verifiedSource.ts";

const source: VerifiedSource = {
  id: "a",
  title: "Spaced repetition improves retention",
  authors: ["Kumar, Anita", "Shah, Bimal"],
  year: "2021",
  venue: "Journal of Testing",
  doi: "10.1/abc",
  url: "https://doi.org/10.1/abc",
  abstract: "A controlled study of spaced repetition drills.",
  isPeerReviewed: true,
  isOpenAccess: false,
  isRetracted: false,
  isPreprint: false,
  citationCount: 5,
  providerSource: "openalex",
  relevance: 60,
  authorityScore: 70,
};

describe("inTextCitation", () => {
  it("renders the shared engine's in-text form for author-date styles", () => {
    expect(inTextCitation(source, "APA")).toMatch(/^\(\s*Kumar.*2021\s*\)$/u);
  });

  it("renders MLA without a year and Chicago without a comma", () => {
    const mla = inTextCitation(source, "MLA");
    expect(mla).toMatch(/^\(/u);
    expect(mla).not.toContain("2021");
    const chicago = inTextCitation(source, "Chicago");
    expect(chicago).toMatch(/^\(Kumar\b[^()]*2021\)$/u);
    expect(chicago).not.toContain(", 2021");
  });

  it("renders bracketed numeric citations for IEEE and Vancouver", () => {
    expect(inTextCitation(source, "IEEE")).toMatch(/^\[\d+\]$/u);
    expect(inTextCitation(source, "Vancouver")).toMatch(/^\[\d+\]$/u);
  });
});

describe("researchStyleId", () => {
  it("maps every accepted style label onto the engine's style id", () => {
    expect(researchStyleId("Chicago Notes")).toBe("chicago-notes");
    expect(researchStyleId("Harvard")).toBe("harvard");
    expect(researchStyleId("Unknown")).toBe("apa");
  });
});
