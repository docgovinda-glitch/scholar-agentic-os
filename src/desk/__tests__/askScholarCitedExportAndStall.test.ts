import { describe, expect, it, vi } from "vitest";
import { restrictToCitedSources, type WebsiteCitationItem } from "../scholarCitationEngine";
import { buildFormattedResponseWithReferences, getCitedCSLItemsFromMessage } from "../services/askScholarExportService";
import { scoreRelevance } from "../../shared/retrieval/providers";
import { SECTION_STALL_MS, streamSectionGeneration } from "../assignment/services/invisibleChunkerService";

const eightFoundSources: WebsiteCitationItem[] = [
  { id: "s1", title: "Digital Payment Adoption and Its Economic Impact on Local Businesses: A Case Study of Lalbandi Municipality, Nepal", authors: ["D. Adhikari"], year: 2026, journal: "Janajyoti Journal", doi: "10.3126/jj.v4i1.98923" },
  { id: "s2", title: "An Empirical Study of Employment Arbitration: Case Outcomes and Processes", authors: ["A. J. S. Colvin"], year: 2011, journal: "Journal of Empirical Legal Studies", doi: "10.1111/j.1740-1461.2010.01200.x" },
  { id: "s3", title: "Attitude formation towards digital payment system: A case study of eSewa mobile application", authors: ["A. Gautam", "A. Karki"], year: 2023, journal: "Pravaha", doi: "10.3126/pravaha.v29i1.71414" },
  { id: "s4", title: "EMPIRICAL CASE STUDY The Town of Accumoli", authors: ["R. C. Iori"], year: 2026, publisher: "Elsevier BV", doi: "10.2139/ssrn.7561022" },
  { id: "s5", title: "Exploring Factors Affecting Consumers' Behavioral Intention to Adopt Mobile Payment Services: A Case Study in the Kathmandu Valley, Nepal", authors: ["S. Manandhar", "P. Kohsuwan"], year: 2022, journal: "Human Behavior, Development and Society", url: "https://so01.tci-thaijo.org/index.php/hbds/article/download/261180/172024" },
  { id: "s6", title: "Factors influencing affinity of eSewa-Mobile Wallet: A case study in Kathmandu Valley", authors: ["S. Nepal"], year: 2024, journal: "Nepalese Journal of Management", doi: "10.3126/njm.v11i2.68859" },
  { id: "s7", title: "Exploring the Impact of Online Payment on Consumer Behaviour: A Case Study of Nepal", authors: ["D. Rijal", "D. Thapa"], year: 2024, journal: "International Journal of Scientific Research in Engineering and Management", doi: "10.55041/ijsrem36846" },
  { id: "s8", title: "Intermediation and Competition in Search Markets: An Empirical Case Study", authors: ["T. Salz"], year: 2020, publisher: "National Bureau of Economic Research", doi: "10.3386/w27700" },
];

describe("Ask Scholar cited-only export & relevance filtering", () => {
  it("exports only the 5 cited sources when prose uses (Author, Year) citations", () => {
    const prose = [
      "Local businesses in Nepal increasingly rely on digital wallets (Adhikari, 2026).",
      "In the Kathmandu Valley, perceived usefulness drives adoption (Manandhar and Kohsuwan, 2022; Nepal, 2024).",
      "Broader consumer behaviour shifts have been documented (Rijal and Thapa, 2024), though some factors have not consistently shown significant effects on attitude formation towards eSewa (Gautam and Karki, 2023).",
    ].join(" ");

    const restricted = restrictToCitedSources(prose, eightFoundSources);
    expect(restricted.citations).toHaveLength(5);
    expect(restricted.citations.map((c) => c.id)).toEqual(["s1", "s3", "s5", "s6", "s7"]);

    const msg = { id: "m1", sender: "assistant" as const, text: prose, timestamp: "09:00", citations: eightFoundSources };
    const csl = getCitedCSLItemsFromMessage(msg, "harvard");
    expect(csl).toHaveLength(5);

    const formatted = buildFormattedResponseWithReferences(msg, "harvard");
    expect(formatted.plainText).toContain("Gautam");
    expect(formatted.plainText).not.toContain("Colvin");
    expect(formatted.plainText).not.toContain("Accumoli");
    expect(formatted.plainText).not.toContain("Salz");
  });

  it("rejects generic 'empirical case study' titles that lack topical overlap with eSewa / Nepal digital payment", () => {
    const q = "Empirical case study of eSewa digital payment adoption in Nepal";
    expect(scoreRelevance(q, eightFoundSources[1].title!, "").titleMatches).toBe(0);
    expect(scoreRelevance(q, eightFoundSources[3].title!, "").titleMatches).toBe(0);
    expect(scoreRelevance(q, eightFoundSources[7].title!, "").titleMatches).toBe(0);
    expect(scoreRelevance(q, eightFoundSources[2].title!, "").titleMatches).toBeGreaterThanOrEqual(2);
    expect(scoreRelevance(q, eightFoundSources[5].title!, "").titleMatches).toBeGreaterThanOrEqual(1);
  });
});

vi.mock("../api/client", () => ({
  authedJsonFetch: vi.fn((_url: string, _method: string, _body: unknown, opts?: { signal?: AbortSignal }) => {
    const stream = new ReadableStream<Uint8Array>({
      start(ctl) {
        opts?.signal?.addEventListener("abort", () => {
          try {
            ctl.error(new DOMException("Aborted", "AbortError"));
          } catch {
            /* stream already closed */
          }
        });
      },
    });
    return Promise.resolve(new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } }));
  }),
}));

describe("streamSectionGeneration stall timeout", () => {
  it("aborts a hung section stream after SECTION_STALL_MS instead of spinning indefinitely", async () => {
    vi.useFakeTimers();
    try {
      const promise = streamSectionGeneration({
        projectId: "proj-stall",
        section: {
          id: "sub-2-1",
          headingId: "h-2",
          numberStr: "2.1",
          title: "Literature and Context",
          targetWordCount: 400,
          currentWordCount: 0,
          notes: "",
          guidance: "Write section 2",
          keyPoints: [],
          researchStatus: "not_researched",
          sourcesCount: 0,
          boundSourceIds: [],
          draftContent: "",
          draftStatus: "not_started",
          sectionType: "body",
          academicFunction: "Literature and Context",
        },
        assignmentTopic: "CSR in Nepal Telecom",
        onChunk: vi.fn(),
        onComplete: vi.fn(),
      });
      const assertion = expect(promise).rejects.toThrow(/took too long without responding/i);
      await vi.advanceTimersByTimeAsync(SECTION_STALL_MS + 500);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});
