import { describe, it, expect, vi } from "vitest";
import {
  buildApprovedResearchPlan,
  DEEP_REPORT_MAX_SOURCES,
  executeDeepResearch,
  selectReportSources,
  type ResearchStageTelemetry,
} from "../deepResearchEngine";
import type { SearchResultItem } from "../webSearchEngine";

const make = (i: number, over: Partial<SearchResultItem> = {}): SearchResultItem =>
  ({
    title: `Source ${i}`,
    url: `https://example.org/${i}`,
    snippet: "Evidence sentence. ".repeat(80),
    domain: "example.org",
    sourceType: "web",
    isPrimary: false,
    ...over,
  }) as SearchResultItem;

describe("Deep Research report budget", () => {
  it("sends at most DEEP_REPORT_MAX_SOURCES sources, Vault and scholarly first, with short excerpts", () => {
    const all = [
      ...Array.from({ length: 60 }, (_, i) => make(i)),
      make(100, { sourceType: "scholarly" }),
      make(101, { sourceType: "vault" }),
    ];
    const picked = selectReportSources(all);
    expect(picked).toHaveLength(DEEP_REPORT_MAX_SOURCES);
    expect(picked[0].title).toBe("Source 101");
    expect(picked[1].title).toBe("Source 100");
    expect(picked.every((s) => (s.snippet || "").length <= 600)).toBe(true);
  });

  it("keeps the original order among equally ranked sources and never adds any", () => {
    const picked = selectReportSources([make(1), make(2), make(3)]);
    expect(picked.map((s) => s.title)).toEqual(["Source 1", "Source 2", "Source 3"]);
  });

  it("prioritizes user-pinned sources inside the 22-source report budget even ahead of scholarly items", () => {
    const all = [
      ...Array.from({ length: 30 }, (_, i) => make(i, { sourceType: "scholarly", isPrimary: true })),
      make(999, { sourceType: "web", snippet: "Short pinned note", isPinned: true }),
    ];
    const picked = selectReportSources(all);
    expect(picked).toHaveLength(DEEP_REPORT_MAX_SOURCES);
    expect(picked[0].title).toBe("Source 999");
  });
});

describe("a report refused by a per-minute cap", () => {
  it("waits the stated time when it is within a minute, and not for a daily cap or a long wait", async () => {
    const { reportRateLimitWaitMs } = await import("../deepResearchEngine.ts");
    const itpm = "All connected AI models failed. Last error: Rate limit reached for model `m` on input tokens per minute (ITPM): Limit 7000, Used 6139, Requested 5224. Please try again in 37.397142857s.";
    expect(reportRateLimitWaitMs(new Error(itpm))).toBe(37397);
    expect(reportRateLimitWaitMs(new Error("Rate limit reached on tokens per day (TPD). Please try again in 20s."))).toBeUndefined();
    expect(reportRateLimitWaitMs(new Error("Rate limit reached on tokens per minute. Please try again in 2m10s."))).toBeUndefined();
    expect(reportRateLimitWaitMs(new Error("provider 500"))).toBeUndefined();
  });
});

describe("extractStudyMetadataTag", () => {
  it("extracts study design, sample size, and preprint status without calling an LLM", async () => {
    const { extractStudyMetadataTag } = await import("../studyFacts.ts");
    expect(
      extractStudyMetadataTag({
        title: "Clinical benefit in solid tumors: A meta-analysis",
        snippet: "Overall, 984 patients across 32 trials were enrolled.",
      })
    ).toBe("Meta-analysis | N=984");
    expect(
      extractStudyMetadataTag({
        title: "Combination therapy",
        url: "https://doi.org/10.58445/rars.403",
        snippet: "Preprint / Version 1 Cohort of 120 patients.",
      })
    ).toBe("Preprint (not peer-reviewed) | Cohort | N=120");
  });
});

describe("Deep Research topic anchoring, stage-start telemetry, filters, and abort", () => {
  it("anchors approved sub-questions that omit the topic so search queries never drift off-topic", () => {
    const plan = buildApprovedResearchPlan("Gagan Kumar Thapa", [
      "Political career and ministerial tenure",
      "Methodological limits and open gaps",
    ]);
    expect(plan.subQuestions[0].searchQuery).toContain("Gagan Kumar Thapa");
    expect(plan.subQuestions[1].searchQuery).toContain("Gagan Kumar Thapa");
  });

  it("emits running stage telemetry at Stage 3 (Read) and Stage 6 (Write) start, respects vault_only, and aborts when signal is aborted", async () => {
    const events: ResearchStageTelemetry[] = [];
    const llm = vi.fn(async () => "Report text [1].");
    const result = await executeDeepResearch(
      "Test topic",
      llm,
      (_status, stage) => {
        if (stage) events.push(stage);
      },
      undefined,
      undefined,
      [{ id: "v1", title: "Test topic internal brief", authors: ["Doe, J."], year: 2025, summary: "Vault evidence for Test topic." }],
      "apa",
      {
        approvedSubQuestions: ["Test topic overview"],
        filters: { yearPreset: "any", scopes: ["vault_only"] },
      }
    );
    expect(result.synthesizedReport).toContain("Report text");
    expect(events.some((e) => e.stageNumber === 3 && e.status === "running")).toBe(true);
    expect(events.some((e) => e.stageNumber === 6 && e.status === "running")).toBe(true);

    const aborted = new AbortController();
    aborted.abort();
    await expect(
      executeDeepResearch("Test topic", llm, undefined, undefined, undefined, undefined, "apa", { signal: aborted.signal })
    ).rejects.toThrow(/stopped/i);
  });

  it("filters off-topic scholarly results during Stage 2 discovery", async () => {
    const retrieval = await import("../../retrieval/retrievalService.ts");
    const spy = vi.spyOn(retrieval, "retrieveSources").mockResolvedValue({
      results: [
        {
          title: "Premenstrual Exacerbations of Mood Disorders",
          url: "https://example.org/off-topic",
          snippet: "Randomized clinical trial of mood disorders.",
          authors: ["Smith, A."],
          year: 2024,
          provider: "openalex",
          kind: "scholarly",
          relevance: 0.9,
        },
        {
          title: "Gagan Kumar Thapa and Health Governance Reforms in Nepal",
          url: "https://example.org/on-topic",
          snippet: "Analysis of health policy reforms led by Gagan Kumar Thapa.",
          authors: ["Adhikari, R."],
          year: 2023,
          provider: "openalex",
          kind: "scholarly",
          relevance: 0.95,
        },
      ],
      searchedCount: 2,
      queriesExecuted: ["Gagan Kumar Thapa"],
      providers: [],
      complexity: "deep_research",
      discipline: "social_sciences",
      retrievedAt: new Date().toISOString(),
    });
    const llm = vi.fn(async () => "Synthesis [1].");
    const result = await executeDeepResearch("Gagan Kumar Thapa", llm, undefined, undefined, undefined, undefined, "apa", {
      approvedSubQuestions: ["Gagan Kumar Thapa policy contributions"],
    });
    spy.mockRestore();
    expect(result.allCitations.some((c) => c.title.includes("Gagan Kumar Thapa"))).toBe(true);
    expect(result.allCitations.some((c) => c.title.includes("Premenstrual"))).toBe(false);
  });

  it("enriches Wikipedia results via MediaWiki extracts API instead of scraping Wikipedia HTML", async () => {
    const ssrf = await import("../../../utils/ssrfGuard.ts");
    const ssrfSpy = vi.spyOn(ssrf, "safeFetchHtml").mockResolvedValue(null);
    const seenUrls: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.includes("en.wikipedia.org/w/api.php") && url.includes("list=search")) {
        return new Response(
          JSON.stringify({ query: { search: [{ title: "Gagan Thapa", snippet: "Nepalese politician." }] } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("en.wikipedia.org/w/api.php") && url.includes("prop=extracts")) {
        return new Response(
          JSON.stringify({
            query: {
              pages: {
                "123": {
                  extract:
                    "Gagan Kumar Thapa is a Nepalese politician and former Minister of Health and Population of Nepal.",
                },
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("", { status: 404 });
    }) as typeof fetch;
    try {
      const { executeWebSearch } = await import("../webSearchEngine.ts");
      const out = await executeWebSearch("Gagan Thapa", { maxResults: 4, fetchFullContent: true, includeScholarly: false });
      const wiki = out.results.find((r) => r.url.includes("wikipedia.org"));
      expect(wiki?.snippet).toContain("Minister of Health and Population");
      expect(seenUrls.some((u) => u.includes("prop=extracts"))).toBe(true);
      expect(ssrfSpy).not.toHaveBeenCalledWith(expect.stringContaining("wikipedia.org"), expect.anything());
    } finally {
      globalThis.fetch = origFetch;
      ssrfSpy.mockRestore();
    }
  });
});

