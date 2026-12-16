import { describe, expect, it } from "vitest";
import {
  authorityScore,
  buildAcademicQueryPlan,
  filterVerifiedSources,
  isPeerReviewedSourceType,
  passesRecencyFilter,
  rankVerifiedSources,
  summarizeFromAbstract,
  toVerifiedSource,
} from "../verifiedSource.ts";

const record = {
  title: "Attention is all you need",
  authors: ["Vaswani, Ashish", "Shazeer, Noam"],
  year: 2017,
  venue: "NeurIPS",
  doi: "10.5555/3295222",
  abstract: "The dominant sequence transduction models are based on recurrent neural networks. We propose the Transformer, relying entirely on attention. Extensive experiments show quality improvements and parallelization gains.",
  sourceType: "peer-reviewed article",
  citedByCount: 100_000,
  isOpenAccess: true,
};

describe("toVerifiedSource", () => {
  it("maps a scholarly record with trust signals", () => {
    const source = toVerifiedSource(record, "openalex", 80, "Objective 1");
    expect(source).not.toBeNull();
    expect(source?.doi).toBe("10.5555/3295222");
    expect(source?.isPeerReviewed).toBe(true);
    expect(source?.isOpenAccess).toBe(true);
    expect(source?.isRetracted).toBe(false);
    expect(source?.citationCount).toBe(100_000);
    expect(source?.objectiveTag).toBe("Objective 1");
    expect(source?.url).toBe("https://doi.org/10.5555/3295222");
  });

  it("never fills a field the provider did not return", () => {
    const source = toVerifiedSource({ title: "Bare title" }, "crossref", 10);
    expect(source?.year).toBeUndefined();
    expect(source?.doi).toBeUndefined();
    expect(source?.abstract).toBe("");
    expect(source?.authors).toEqual([]);
  });

  it("labels preprints as not peer-reviewed", () => {
    const source = toVerifiedSource({ ...record, credibilityLevel: "preprint - not peer-reviewed" }, "arxiv", 50);
    expect(source?.isPreprint).toBe(true);
    expect(source?.isPeerReviewed).toBe(false);
  });

  it("drops records without a title", () => {
    expect(toVerifiedSource({ abstract: "no title" }, "openalex", 50)).toBeNull();
  });
});

describe("isPeerReviewedSourceType", () => {
  it("recognizes peer-reviewed and conference types", () => {
    expect(isPeerReviewedSourceType("peer-reviewed article", undefined)).toBe(true);
    expect(isPeerReviewedSourceType("conference paper", undefined)).toBe(true);
    expect(isPeerReviewedSourceType("preprint", undefined)).toBe(false);
    expect(isPeerReviewedSourceType(undefined, "preprint - not peer-reviewed")).toBe(false);
  });
});

describe("authorityScore / ranking", () => {
  it("ranks a peer-reviewed, highly cited, recent paper above a sparse one", () => {
    const strong = toVerifiedSource({ ...record, year: new Date().getFullYear() }, "openalex", 90)!;
    const weak = toVerifiedSource({ title: "Thin record", authors: ["A. Nother"] }, "core", 90)!;
    expect(strong.authorityScore).toBeGreaterThan(weak.authorityScore);
    expect(authorityScore({ ...weak, authorityScore: 0 })).toBeLessThan(authorityScore({ ...strong, authorityScore: 0 }));
    const ranked = rankVerifiedSources([weak, strong]);
    expect(ranked[0].id).toBe(strong.id);
  });
});

describe("recency filtering", () => {
  it("filters by publication window and drops retracted works", () => {
    const old = toVerifiedSource({ ...record, year: 2001 }, "openalex", 50)!;
    const retracted = toVerifiedSource({ ...record, isRetracted: true }, "openalex", 50)!;
    expect(passesRecencyFilter(old.year, "any")).toBe(true);
    expect(passesRecencyFilter(old.year, "last-5-years")).toBe(false);
    const filtered = filterVerifiedSources([old, retracted], { recency: "any" });
    expect(filtered.map((f) => f.isRetracted)).toEqual([false]);
  });
});

describe("buildAcademicQueryPlan", () => {
  it("expands the title and each objective/RQ into targeted queries with origin tags", () => {
    const plan = buildAcademicQueryPlan(
      "Spaced repetition in medical education",
      ["Measure retention of pharmacology facts using spaced repetition drills"],
      ["How does spacing interval affect long-term retention?"],
    );
    expect(plan[0]).toMatchObject({ query: "Spaced repetition in medical education", origin: { kind: "topic" } });
    expect(plan.some((p) => p.origin.kind === "objective" && p.origin.label === "Objective 1")).toBe(true);
    expect(plan.some((p) => p.origin.kind === "question" && p.origin.label === "RQ 1")).toBe(true);
    expect(plan.length).toBeLessThanOrEqual(4);
  });

  it("never produces empty or tiny queries", () => {
    const plan = buildAcademicQueryPlan("Deep learning for climate");
    expect(plan.every((p) => p.query.length >= 8)).toBe(true);
  });
});

describe("summarizeFromAbstract", () => {
  it("stays strictly inside the abstract", () => {
    const source = toVerifiedSource(record, "openalex", 50)!;
    const summary = summarizeFromAbstract(source, "transformer architectures");
    expect(summary).toContain("The dominant sequence transduction models");
    expect(summary).toContain("We propose the Transformer");
    expect(summary).not.toContain("Extensive experiments");
  });

  it("is honest when no abstract exists", () => {
    const summary = summarizeFromAbstract({ abstract: "", title: "Bare title study", venue: "Some Journal", year: "2020" }, "topic");
    expect(summary).toContain("No abstract is available");
    expect(summary).toContain("Some Journal");
  });
});
