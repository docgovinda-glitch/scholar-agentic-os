import { describe, expect, it } from "vitest";
import { isLowCredibilityDomain } from "../credibility";
import { cleanSearchTopic, extractQueryKeywords, scoreRelevance, stripMarkup } from "../providers";

describe("shared retrieval helpers", () => {
  it("strips question scaffolding so providers search the topic", () => {
    expect(cleanSearchTopic("What is the effect of sleep on memory?")).toBe("the effect of sleep on memory");
    expect(extractQueryKeywords("Explain how sleep affects memory")).toEqual(["sleep", "affects", "memory"]);
  });

  it("scores topical overlap, citations and recency without inventing a minimum", () => {
    const hit = scoreRelevance("sleep and memory consolidation", "Sleep and memory consolidation in adults", "", { citedByCount: 500, year: new Date().getFullYear() });
    const miss = scoreRelevance("sleep and memory consolidation", "Tax policy in small economies", "");
    expect(hit.score).toBeGreaterThan(miss.score);
    expect(miss.titleMatches).toBe(0);
  });

  it("removes markup and entities from provider abstracts", () => {
    expect(stripMarkup("<jats:p>Fish &amp; chips &lt;3</jats:p>")).toBe("Fish & chips <3");
  });

  it("flags low-credibility hosts, including subdomains and any letter case", () => {
    expect(isLowCredibilityDomain("www.Quora.com")).toBe(true);
    expect(isLowCredibilityDomain("foo.blogspot.com")).toBe(true);
    expect(isLowCredibilityDomain("who.int")).toBe(false);
  });
});

import { searchCrossref } from "../providers";
describe("searchCrossref: only citable works", () => {
  it("drops figure/table components and peer-review reports", async () => {
    const items = [
      { type: "journal-article", title: ["Policy rates and lending"], DOI: "10.1/a", author: [{ family: "Lee", given: "K." }] },
      { type: "component", title: ["2.2. Central bank policy interest rate in real terms"], DOI: "10.1787/x" },
      { type: "peer-review", title: ["Review of: Policy rates"], DOI: "10.1/r" },
    ];
    const fetchImpl = (async () => new Response(JSON.stringify({ message: { items } }), { status: 200, headers: { "Content-Type": "application/json" } })) as unknown as typeof fetch;
    const res = await searchCrossref("central bank policy rate", 15, 1, { fetchImpl });
    expect(res.items.map((i) => i.title)).toEqual(["Policy rates and lending"]);
  });
});

import { isPlausibleRecord } from "../providers";
describe("isPlausibleRecord (repository spam)", () => {
  it("drops keyword-stuffed titles and number-only authors", () => {
    expect(isPlausibleRecord({ title: "x ".repeat(200), authors: ["Lee, K."] })).toBe(false);
    expect(isPlausibleRecord({ title: "Stroke rehabilitation", authors: ["33"] })).toBe(false);
    expect(isPlausibleRecord({ title: "Policy rates and lending", authors: ["Lee, K."] })).toBe(true);
    expect(isPlausibleRecord({ title: "A dataset with no listed authors", authors: [] })).toBe(true);
  });
});

describe("titleText", () => {
  it("drops a 'Title:' label a record carries inside its title, and keeps real titles whole", async () => {
    const { titleText } = await import("../providers");
    expect(titleText("Title: Spaced-Repetition Learning as a tool in medical education")).toBe("Spaced-Repetition Learning as a tool in medical education");
    expect(titleText("<i>Title</i>: Echo chambers")).toBe("Echo chambers");
    expect(titleText("Title IX and campus policy")).toBe("Title IX and campus policy");
  });
});

describe("searchArxiv, searchDoaj, and searchCore", () => {
  it("parses Atom XML entries from arXiv into preprint records", async () => {
    const { searchArxiv } = await import("../providers");
    const atom = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
        <entry>
          <id>http://arxiv.org/abs/2501.01234v1</id>
          <published>2025-01-03T12:00:00Z</published>
          <title>Attention Routing in Large Models</title>
          <summary>We evaluate attention routing across benchmarks.</summary>
          <author><name>Ada Lovelace</name></author>
          <arxiv:doi>10.48550/arXiv.2501.01234</arxiv:doi>
        </entry>
      </feed>`;
    const fetchImpl = (async () => new Response(atom, { status: 200 })) as unknown as typeof fetch;
    const res = await searchArxiv("attention routing", 10, { fetchImpl });
    expect(res.error).toBeUndefined();
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({
      title: "Attention Routing in Large Models",
      url: "https://arxiv.org/abs/2501.01234v1",
      openAccessUrl: "https://arxiv.org/pdf/2501.01234v1",
      doi: "10.48550/arXiv.2501.01234",
      year: 2025,
      authors: ["Ada Lovelace"],
      venue: "arXiv",
      sourceType: "preprint",
    });
  });

  it("maps DOAJ article search results", async () => {
    const { searchDoaj } = await import("../providers");
    const payload = {
      results: [
        {
          id: "abc123",
          bibjson: {
            title: "Open Access Pedagogies",
            abstract: "An empirical evaluation of open access.",
            year: "2024",
            author: [{ name: "Grace Hopper" }],
            journal: { title: "Journal of Open Education", publisher: "Open Press" },
            identifier: [{ type: "doi", id: "10.1234/joe.2024.1" }],
            link: [{ type: "fulltext", url: "https://example.org/oa.pdf" }],
          },
        },
      ],
    };
    const fetchImpl = (async () => new Response(JSON.stringify(payload), { status: 200 })) as unknown as typeof fetch;
    const res = await searchDoaj("open access pedagogies", 10, { fetchImpl });
    expect(res.error).toBeUndefined();
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({
      title: "Open Access Pedagogies",
      url: "https://example.org/oa.pdf",
      doi: "10.1234/joe.2024.1",
      authors: ["Grace Hopper"],
      venue: "Journal of Open Education",
      sourceType: "peer-reviewed article",
    });
  });

  it("maps CORE v3 works and surfaces transport failures cleanly", async () => {
    const { searchCore } = await import("../providers");
    const payload = {
      results: [
        {
          id: 99,
          title: "Historiography of Early Computing",
          abstract: "Archival survey.",
          yearPublished: 2023,
          doi: "10.5555/core.99",
          authors: [{ name: "Alan Turing" }],
          journals: [{ title: "History of Computing" }],
          downloadUrl: "https://core.ac.uk/download/pdf/99.pdf",
        },
      ],
    };
    const okFetch = (async () => new Response(JSON.stringify(payload), { status: 200 })) as unknown as typeof fetch;
    const ok = await searchCore("historiography computing", 10, { fetchImpl: okFetch, coreApiKey: "k" });
    expect(ok.error).toBeUndefined();
    expect(ok.items[0]).toMatchObject({
      title: "Historiography of Early Computing",
      url: "https://core.ac.uk/download/pdf/99.pdf",
      doi: "10.5555/core.99",
      year: 2023,
      authors: ["Alan Turing"],
    });

    const failFetch = (async () => new Response("rate limited", { status: 429 })) as unknown as typeof fetch;
    const fail = await searchCore("historiography computing", 10, { fetchImpl: failFetch });
    expect(fail.items).toEqual([]);
    expect(fail.error).toContain("429");
  });
});
