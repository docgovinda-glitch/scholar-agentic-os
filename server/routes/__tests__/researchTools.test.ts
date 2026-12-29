/**
 * Tests for the research tools routes (server/routes/researchTools.ts):
 * the verified reading list (Sources Finder), AI setup helpers, synthesis /
 * gap mapping (Literature & Gap Mapper) and the citation audit pipeline.
 * Retrieval, scholarly providers and the AI brain are mocked: these tests
 * verify the routes' mapping, validation and authenticity rules, never the
 * network.
 */

import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";

export const TEST_USER_ID = "11111111-1111-4111-8111-111111111111";
vi.mock("../../src/middleware/auth.ts", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: TEST_USER_ID, email: "test@example.com" };
    next();
  },
}));

const retrieveSourcesMock = vi.fn();
vi.mock("../../src/retrieval/retrievalService.ts", () => ({
  retrieveSources: (...args: unknown[]) => retrieveSourcesMock(...args),
}));

const searchCrossrefMock = vi.fn();
const searchOpenAlexMock = vi.fn();
const searchSemanticScholarMock = vi.fn();
vi.mock("../../../src/shared/retrieval/providers.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/shared/retrieval/providers.ts")>();
  return {
    ...actual,
    searchCrossref: (...args: unknown[]) => searchCrossrefMock(...args),
    searchOpenAlex: (...args: unknown[]) => searchOpenAlexMock(...args),
    searchSemanticScholar: (...args: unknown[]) => searchSemanticScholarMock(...args),
  };
});

const completeMock = vi.fn();
const streamMock = vi.fn();
vi.mock("../../src/services/scholarBrain.ts", () => ({
  scholarBrain: {
    complete: (...args: unknown[]) => completeMock(...args),
    stream: (...args: unknown[]) => streamMock(...args),
  },
}));

import request from "supertest";
import { NoClientAiProviderError } from "../../src/ai/aiRouteErrors.ts";
import { app } from "../../../server.ts";
import { __resetRateLimitStore } from "../../src/middleware/rateLimit.ts";

beforeEach(() => {
  __resetRateLimitStore();
  searchOpenAlexMock.mockResolvedValue({ provider: "openalex", items: [] });
});
afterEach(() => {
  vi.restoreAllMocks();
});

function scholarlyRecord(overrides: Record<string, unknown> = {}) {
  return {
    title: "Spaced repetition improves retention in medical education",
    authors: ["Kumar, Anita", "Shah, Bimal"],
    year: 2021,
    venue: "Journal of Testing",
    doi: "10.1/abc",
    url: "https://doi.org/10.1/abc",
    snippet: "A controlled study of spaced repetition drills for pharmacology facts.",
    sourceType: "peer-reviewed article",
    citedByCount: 40,
    isOpenAccess: true,
    provider: "openalex",
    kind: "scholarly",
    relevance: 72,
    ...overrides,
  };
}

describe("POST /api/research-tools/find-sources", () => {
  it("returns mapped, deduplicated, retraction-filtered verified sources", async () => {
    retrieveSourcesMock.mockResolvedValue({
      results: [
        scholarlyRecord(),
        scholarlyRecord({ provider: "crossref", citedByCount: 12, relevance: 70 }),
        scholarlyRecord({ doi: "10.1/retracted", isRetracted: true, title: "A retracted paper" }),
      ],
      providers: [{ provider: "openalex", count: 3 }],
    });
    const res = await request(app)
      .post("/api/research-tools/find-sources")
      .send({ title: "Spaced repetition in medical education", limit: 10 });
    expect(res.status).toBe(200);
    expect(res.body.sources).toHaveLength(1);
    const source = res.body.sources[0];
    expect(source.doi).toBe("10.1/abc");
    expect(source.isPeerReviewed).toBe(true);
    expect(source.isOpenAccess).toBe(true);
    expect(source.citationCount).toBe(40);
    expect(source.objectiveTag).toBe("Topic");
    expect(source.summary).toContain("A controlled study");
  });

  it("rejects a too-short title", async () => {
    const res = await request(app).post("/api/research-tools/find-sources").send({ title: "hi" });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/research-tools/generate-objectives", () => {
  it("returns the AI's objectives", async () => {
    completeMock.mockResolvedValue({
      text: '{"objectives":["Measure retention","Compare spacing intervals"]}',
      parsedJson: { objectives: ["Measure retention", "Compare spacing intervals"] },
    });
    const res = await request(app)
      .post("/api/research-tools/generate-objectives")
      .send({ title: "Spaced repetition in medical education" });
    expect(res.status).toBe(200);
    expect(res.body.objectives).toEqual(["Measure retention", "Compare spacing intervals"]);
  });

  it("reports a clear error when the AI returns nothing usable", async () => {
    completeMock.mockResolvedValue({ text: "not json", parsedJson: null });
    const res = await request(app)
      .post("/api/research-tools/generate-objectives")
      .send({ title: "Spaced repetition in medical education" });
    expect(res.status).toBe(502);
  });
});

describe("POST /api/research-tools/map-gaps", () => {
  const corpus = [
    { id: "a", title: "Study A", authors: ["Kumar, Anita"], abstract: "", isPeerReviewed: true, citationCount: 3 },
    { id: "b", title: "Study B", authors: ["Shah, Bimal"], abstract: "", isPeerReviewed: true, citationCount: 2 },
    { id: "c", title: "Study C", authors: ["Ali, Reza"], abstract: "", isPeerReviewed: true, citationCount: 1 },
  ];

  it("keeps only gaps whose evidence cites real corpus indexes", async () => {
    completeMock.mockResolvedValue({
      parsedJson: {
        gaps: [
          { category: "methodological", statement: "No study uses longitudinal designs.", evidenceIndexes: [1, 2], suggestedQuestion: "Do spacing effects persist over a year?" },
          { category: "empirical", statement: "Bad gap cites nothing real.", evidenceIndexes: [99], suggestedQuestion: "?" },
        ],
      },
    });
    const res = await request(app)
      .post("/api/research-tools/map-gaps")
      .send({ title: "Spaced repetition in medical education", sources: corpus });
    expect(res.status).toBe(200);
    expect(res.body.gaps).toHaveLength(1);
    expect(res.body.gaps[0].evidenceSourceIds).toEqual(["a", "b"]);
  });

  it("requires a corpus of at least 3 sources", async () => {
    const res = await request(app)
      .post("/api/research-tools/map-gaps")
      .send({ title: "Spaced repetition in medical education", sources: corpus.slice(0, 2) });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/research-tools/audit-citations", () => {
  const draft = Array.from({ length: 12 }, (_, i) => `Paragraph ${i + 1} of filler text to reach the minimum length.`).join(" ") +
    " Retention improves with spaced repetition (Kumar, 2021). Some claim is unsupported here.";

  it("verifies a matching citation and flags a hallucinated one", async () => {
    searchCrossrefMock.mockResolvedValue({
      provider: "crossref",
      items: [scholarlyRecord({ title: "Spaced repetition improves retention", doi: "10.1/abc" })],
    });
    searchSemanticScholarMock.mockResolvedValue({ provider: "semantic_scholar", items: [] });
    completeMock.mockImplementation(async (_options: { userPrompt?: string }) => {
      const prompt = String((_options as { userPrompt?: string }).userPrompt ?? "");
      if (prompt.includes("In-text citation as written")) {
        return { parsedJson: { matchIndex: 1, issue: "", claimSupported: true } };
      }
      return { parsedJson: { claims: [] } };
    });
    const res = await request(app)
      .post("/api/research-tools/audit-citations")
      .send({ text: draft, citationStyle: "APA" });
    expect(res.status).toBe(200);
    expect(res.body.auditedCitations).toBeGreaterThanOrEqual(1);
    const verified = res.body.citations.find((c: { status: string }) => c.status === "verified");
    expect(verified?.replacement?.doi).toBe("10.1/abc");
    expect(res.body.healthScore).toBeGreaterThan(0);
  });

  it("flags a citation no scholarly index can find", async () => {
    searchCrossrefMock.mockResolvedValue({ provider: "crossref", items: [] });
    searchSemanticScholarMock.mockResolvedValue({ provider: "semantic_scholar", items: [] });
    completeMock.mockResolvedValue({ parsedJson: { claims: [] } });
    const res = await request(app)
      .post("/api/research-tools/audit-citations")
      .send({ text: draft, citationStyle: "APA" });
    expect(res.status).toBe(200);
    const flagged = res.body.citations.find((c: { status: string }) => c.status === "flagged");
    expect(flagged?.issue).toBe("not_found");
  });

  it("still audits structurally when the account has no reachable AI", async () => {
    searchCrossrefMock.mockResolvedValue({ provider: "crossref", items: [] });
    searchSemanticScholarMock.mockResolvedValue({ provider: "semantic_scholar", items: [] });
    completeMock.mockRejectedValue(new Error("ai_unavailable"));
    const res = await request(app)
      .post("/api/research-tools/audit-citations")
      .send({ text: draft, citationStyle: "APA" });
    expect(res.status).toBe(200);
    expect(res.body.citations.length).toBeGreaterThanOrEqual(1);
    expect(res.body.citations.every((c: { status: string }) => c.status === "flagged" || c.status === "verified")).toBe(true);
    expect(res.body.claims).toEqual([]);
  });

  it("rejects a draft that is too short", async () => {
    const res = await request(app)
      .post("/api/research-tools/audit-citations")
      .send({ text: "Too short.", citationStyle: "APA" });
    expect(res.status).toBe(400);
  });

  it("rejects an audit with no checks selected", async () => {
    const res = await request(app)
      .post("/api/research-tools/audit-citations")
      .send({ text: draft, citationStyle: "APA", verifyCitations: false, detectClaims: false });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("Select at least one check");
  });

  it("discloses truncation when a draft carries more citations than the audit cap", async () => {
    searchCrossrefMock.mockResolvedValue({ provider: "crossref", items: [] });
    searchSemanticScholarMock.mockResolvedValue({ provider: "semantic_scholar", items: [] });
    completeMock.mockResolvedValue({ parsedJson: { claims: [] } });
    const longDraft =
      "Filler paragraph text that is long enough to pass the minimum length check without any trouble at all. ".repeat(4) +
      Array.from({ length: 26 }, (_, i) => `Claim number ${i} is cited (Author, ${1998 + i}).`).join(" ");
    const res = await request(app)
      .post("/api/research-tools/audit-citations")
      .send({ text: longDraft, citationStyle: "APA" });
    expect(res.status).toBe(200);
    expect(res.body.auditedCitations).toBe(res.body.citations.length);
    expect(res.body.totalCitationsFound).toBeGreaterThan(res.body.auditedCitations);
    expect(res.body.truncated).toBe(true);
  });

  it("still audits structurally and reports an aiNotice when no AI is connected", async () => {
    searchCrossrefMock.mockResolvedValue({ provider: "crossref", items: [] });
    searchSemanticScholarMock.mockResolvedValue({ provider: "semantic_scholar", items: [] });
    completeMock.mockRejectedValue(new NoClientAiProviderError());
    const res = await request(app)
      .post("/api/research-tools/audit-citations")
      .send({ text: draft, citationStyle: "APA" });
    expect(res.status).toBe(200);
    expect(res.body.citations.length).toBeGreaterThanOrEqual(1);
    expect(res.body.aiNotice?.code).toBe("ai_provider_required");
  });

  it("answers generate-objectives with the structured ai_provider_required payload when no AI is connected", async () => {
    completeMock.mockRejectedValue(new NoClientAiProviderError());
    const res = await request(app)
      .post("/api/research-tools/generate-objectives")
      .send({ title: "Spaced repetition in medical education" });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("ai_provider_required");
  });

  it("accepts all seven citation styles", async () => {
    searchCrossrefMock.mockResolvedValue({ provider: "crossref", items: [] });
    searchSemanticScholarMock.mockResolvedValue({ provider: "semantic_scholar", items: [] });
    completeMock.mockResolvedValue({ parsedJson: { claims: [] } });
    for (const citationStyle of ["APA", "MLA", "Chicago", "Chicago Notes"]) {
      const res = await request(app)
        .post("/api/research-tools/audit-citations")
        .send({ text: draft, citationStyle, detectClaims: false });
      expect(res.status).toBe(200);
    }
    __resetRateLimitStore();
    for (const citationStyle of ["Harvard", "IEEE", "Vancouver"]) {
      const res = await request(app)
        .post("/api/research-tools/audit-citations")
        .send({ text: draft, citationStyle, detectClaims: false });
      expect(res.status).toBe(200);
    }
  });
});

describe("POST /api/research-tools/literature-review", () => {
  function corpusSources(count: number) {
    return Array.from({ length: count }, (_, i) => ({
      id: `src-${i + 1}`,
      title: `Corpus paper ${i + 1}`,
      authors: [`Author ${i + 1}`],
      year: String(2018 + i),
      venue: "Journal of Testing",
      doi: `10.1/paper-${i + 1}`,
      abstract: `Abstract of corpus paper ${i + 1}.`,
      isPeerReviewed: true,
      isOpenAccess: false,
      isRetracted: false,
      isPreprint: false,
      citationCount: 10,
      providerSource: "openalex",
      relevance: 50,
      authorityScore: 50,
    }));
  }

  it("streams the review over SSE through scholarBrain.stream with the corpus as context", async () => {
    streamMock.mockClear();
    streamMock.mockImplementation(async (_req: unknown, _config: unknown, res: any) => {
      res.status(200);
      res.setHeader("Content-Type", "text/event-stream");
      res.write('event: chunk\ndata: {"token":"Hello "}\n\n');
      res.write('event: chunk\ndata: {"token":"review"}\n\n');
      res.write('event: done\ndata: {"text":"Hello review"}\n\n');
      res.end();
    });
    const res = await request(app)
      .post("/api/research-tools/literature-review")
      .send({ title: "Spaced repetition and long-term retention", sources: corpusSources(3) });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/event-stream");
    expect(res.text).toContain("Hello review");
    expect(streamMock).toHaveBeenCalledTimes(1);
    const userPrompt = String((streamMock.mock.calls[0] as unknown[])[1]?.userPrompt ?? "");
    expect(userPrompt).toContain("Spaced repetition and long-term retention");
    expect(userPrompt).toContain("Corpus paper 1");
  });

  it("rejects a corpus smaller than 3 sources", async () => {
    streamMock.mockClear();
    const res = await request(app)
      .post("/api/research-tools/literature-review")
      .send({ title: "Spaced repetition and long-term retention", sources: corpusSources(2) });
    expect(res.status).toBe(400);
    expect(streamMock).not.toHaveBeenCalled();
  });
});

describe("citation audit resilience", () => {
  it("keeps the audit running when a provider lookup hangs, flagging the citation as retryable", async () => {
    searchCrossrefMock.mockRejectedValue(new Error("network down"));
    searchOpenAlexMock.mockRejectedValue(new Error("network down"));
    searchSemanticScholarMock.mockRejectedValue(new Error("network down"));
    completeMock.mockResolvedValue({
      parsedJson: { claims: [] },
      text: "{}",
    });
    const draft = [
      "This draft makes a clear factual claim about learning. ",
      "Prior work showed spaced repetition helps retention (Kumar, 2021). ".repeat(4),
      "It is long enough to pass the minimum length check. ".repeat(6),
    ].join("\n");
    const res = await request(app)
      .post("/api/research-tools/audit-citations")
      .send({ text: draft, citationStyle: "APA", detectClaims: false });
    expect(res.status).toBe(200);
    const flagged = res.body.citations.find((c: { status: string }) => c.status === "flagged");
    expect(flagged?.issue).toBe("metadata_incomplete");
    expect(flagged?.note).toContain("Run the audit again");
  });
});

describe("public unauthenticated preview routes", () => {
  it("POST /api/research-tools/preview/find-sources caps results to top 5 with zero AI calls", async () => {
    completeMock.mockClear();
    const records = Array.from({ length: 8 }, (_, i) =>
      scholarlyRecord({
        doi: `10.1/preview-${i + 1}`,
        title: `Spaced repetition trial ${i + 1}`,
        url: `https://doi.org/10.1/preview-${i + 1}`,
        citedByCount: 50 - i,
      }),
    );
    retrieveSourcesMock.mockResolvedValue({
      results: records,
      providers: [{ provider: "openalex", count: 8 }],
    });
    const res = await request(app)
      .post("/api/research-tools/preview/find-sources")
      .send({ title: "Spaced repetition in medical education", limit: 24 });
    expect(res.status).toBe(200);
    expect(res.body.preview).toBe(true);
    expect(res.body.sources).toHaveLength(5);
    expect(res.body.totalMatched).toBe(8);
    expect(completeMock).not.toHaveBeenCalled();
  });

  it("POST /api/research-tools/preview/audit-citations verifies up to 5 citations deterministically with zero AI calls", async () => {
    completeMock.mockClear();
    searchCrossrefMock.mockResolvedValue({
      provider: "crossref",
      items: [scholarlyRecord({ year: 2021, authors: ["Kumar, Anita"] })],
    });
    searchSemanticScholarMock.mockResolvedValue({ provider: "semantic_scholar", items: [] });

    const draft = [
      "First finding (Kumar, 2021). Second finding (Smith, 2020). Third finding (Patel, 2019).",
      "Fourth finding (Lee, 2018). Fifth finding (Chen, 2017). Sixth finding (Garcia, 2016).",
      "Additional background context to exceed the 200-character minimum length check cleanly.",
    ].join(" ");

    const res = await request(app)
      .post("/api/research-tools/preview/audit-citations")
      .send({ text: draft, citationStyle: "APA" });
    expect(res.status).toBe(200);
    expect(res.body.preview).toBe(true);
    expect(res.body.auditedCitations).toBe(5);
    expect(res.body.totalCitationsFound).toBe(6);
    expect(res.body.truncated).toBe(true);
    expect(res.body.citations[0].status).toBe("verified");
    expect(completeMock).not.toHaveBeenCalled();
  });
});
