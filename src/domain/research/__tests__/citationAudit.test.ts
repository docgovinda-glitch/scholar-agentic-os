import { describe, expect, it } from "vitest";
import {
  addReferenceDeduped,
  auditHealthScore,
  findCitationSpans,
  findSentences,
  insertCitationAtSentence,
  sortReferencesAlphabetically,
} from "../citationAudit.ts";
import type { VerifiedSource } from "../verifiedSource.ts";

const source = (id: string, title: string, doi?: string): VerifiedSource => ({
  id,
  title,
  authors: ["Kumar, Anita"],
  year: "2021",
  venue: "Journal of Testing",
  doi,
  url: doi ? `https://doi.org/${doi}` : "https://example.org",
  abstract: "An abstract long enough to matter for the ranking heuristics used in the reading list.",
  isPeerReviewed: true,
  isOpenAccess: false,
  isRetracted: false,
  isPreprint: false,
  citationCount: 5,
  providerSource: "openalex",
  relevance: 60,
  authorityScore: 70,
});

describe("findCitationSpans", () => {
  it("finds parenthetical and narrative author-year citations", () => {
    const text = "Prior work (Kumar, 2021) showed gains. Shah (2019) disagreed; see also (Ali & Nguyen, 2020; Reyes, 2018).";
    const spans = findCitationSpans(text);
    expect(spans.map((s) => s.raw)).toEqual(["(Kumar, 2021)", "Shah (2019)", "(Ali & Nguyen, 2020; Reyes, 2018)"]);
    expect(spans[0].authors[0]).toBe("Kumar");
    expect(spans[0].year).toBe("2021");
  });

  it("does not match a bare year or a bare name", () => {
    expect(findCitationSpans("In 2021 things changed. Kumar wrote a lot.")).toEqual([]);
  });
});

describe("findSentences", () => {
  it("counts the citations each sentence already carries", () => {
    const sentences = findSentences("One claim stands alone. Another claim is cited (Kumar, 2021) properly.");
    expect(sentences).toHaveLength(2);
    expect(sentences[0].citationCount).toBe(0);
    expect(sentences[1].citationCount).toBe(1);
  });
});

describe("insertCitationAtSentence", () => {
  it("inserts before the closing punctuation", () => {
    const text = "First sentence. Retention improves with spaced repetition. Last sentence.";
    const sentences = findSentences(text);
    const updated = insertCitationAtSentence(text, sentences[1], "Kumar, 2021");
    expect(updated).toBe("First sentence. Retention improves with spaced repetition (Kumar, 2021). Last sentence.");
  });

  it("appends into an already-cited sentence instead of duplicating parens", () => {
    const text = "Retention improves (Shah, 2019).";
    const sentences = findSentences(text);
    const updated = insertCitationAtSentence(text, sentences[0], "Kumar, 2021");
    expect(updated).toBe("Retention improves (Shah, 2019) (Kumar, 2021).");
  });
});

describe("reference list bookkeeping", () => {
  it("deduplicates by DOI, URL and title+year, then sorts alphabetically", () => {
    const a = source("a", "Same work", "10.1/aa");
    const aDup = source("b", "Same work published twice", "10.1/AA");
    const c = source("c", "Another work", "10.1/cc");
    let list = addReferenceDeduped([], a);
    list = addReferenceDeduped(list, aDup);
    list = addReferenceDeduped(list, c);
    expect(list).toHaveLength(2);
    const sorted = sortReferencesAlphabetically(list);
    expect(sorted[0].source.title).toBe("Another work");
  });
});

describe("auditHealthScore", () => {
  it("is 100 with no findings and falls with flags", () => {
    expect(auditHealthScore(0, 0, 0)).toBe(100);
    const score = auditHealthScore(10, 2, 3);
    expect(score).toBeLessThan(100);
    expect(score).toBeGreaterThanOrEqual(0);
  });
});
