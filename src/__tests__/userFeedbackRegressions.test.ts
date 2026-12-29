import { describe, expect, it } from "vitest";
import { jsonIn } from "../domain/assignment/assignmentAgent";
import { structureFromAi } from "../domain/assignment/aiAssignmentOutline";
import { allocateCleanWords } from "../domain/assignment/outlineBudget";
import { scoreRelevance } from "../shared/retrieval/providers";
import { authorityScore, buildAcademicQueryPlan } from "../domain/research/verifiedSource";
import { findCitationSpans } from "../domain/research/citationAudit";
import { auditPreservedTokens } from "../domain/research/paraphraser";
import { repairHyphenatedAndSoftLineBreaks } from "../features/understand/services/briefSanitizer";
import { classifyResearchPrompt } from "../config/askScholarConfig";

describe("User feedback regressions — Coursework & Research Tools", () => {
  it("parses LLM JSON wrapped in <think> blocks with trailing commas", () => {
    const raw = `<think>Let's analyze {braces} inside thinking.</think>\n\`\`\`json\n{"task": "Analyze Schein's model", "questions": [],}\n\`\`\``;
    const parsed = jsonIn(raw) as { task?: string };
    expect(parsed?.task).toBe("Analyze Schein's model");
    expect(jsonIn("Sorry, I cannot help.")).toBeUndefined();
  });

  it("strips Reference List sections from AI outlines and enforces >=50w floor when budget permits", () => {
    const aiJson = JSON.stringify({
      thesisOptions: [{ statement: "Deep change requires shifting underlying assumptions.", angle: "Assumptions first" }],
      sections: [
        { title: "1.0 Introduction", words: 20, purpose: "Frame Schein's model", subsections: [] },
        { title: "2.0 Artifacts Alone (Q1)", words: 105, purpose: "Answer Q1", subsections: [] },
        { title: "3.0 Leadership Entry Point (Q2)", words: 105, purpose: "Answer Q2", subsections: [] },
        { title: "4.0 Interview Assessment (Q3)", words: 105, purpose: "Answer Q3", subsections: [] },
        { title: "5.0 Reference List", words: 15, purpose: "List references", subsections: [] },
      ],
    });
    const outline = structureFromAi(aiJson, 350);
    expect(outline).toBeDefined();
    expect(outline!.headings.some((h) => /reference\s+list/i.test(h.title))).toBe(false);
    expect(outline!.headings.length).toBe(4);
    expect(outline!.headings[0].targetWordCount).toBeGreaterThanOrEqual(50);
    expect(outline!.headings.reduce((s, h) => s + h.targetWordCount, 0)).toBe(350);
  });

  it("allocates at least 50 words per section on a 350-word 4-section essay", () => {
    const alloc = allocateCleanWords([20, 110, 110, 110], 350);
    expect(alloc.reduce((a, b) => a + b, 0)).toBe(350);
    expect(alloc[0]).toBeGreaterThanOrEqual(50);
  });

  it("routes UK 'Organisational culture transformation' to management_business and matches US 'organizational'", () => {
    const classified = classifyResearchPrompt("Organisational culture transformation");
    expect(classified.discipline).toBe("management_business");

    const exact = scoreRelevance(
      "Organisational culture transformation",
      "Organizational Culture and Leadership Transformation",
      "Edgar Schein's model of organizational culture transformation.",
      { citedByCount: 100, year: 2010 },
    );
    const offTopic = scoreRelevance(
      "Organisational culture transformation",
      "Cultural Change Shapes the Sustainable Development of Religious Ecotourism Villages in Bali",
      "Ecotourism development in Bali villages.",
      { citedByCount: 150, year: 2023 },
    );
    expect(exact.score).toBeLessThanOrEqual(100);
    expect(exact.score).toBeGreaterThan(offTopic.score);

    const exactAuth = authorityScore({
      id: "1",
      title: "Organizational Culture and Leadership",
      authors: ["Schein, E."],
      year: "2010",
      abstract: "A".repeat(120),
      isPeerReviewed: true,
      isOpenAccess: false,
      isRetracted: false,
      isPreprint: false,
      citationCount: 100,
      providerSource: "openalex",
      relevance: exact.score,
    });
    const offTopicAuth = authorityScore({
      id: "2",
      title: "Religious Ecotourism Villages in Bali",
      authors: ["Someone"],
      year: "2023",
      abstract: "A".repeat(120),
      isPeerReviewed: true,
      isOpenAccess: true,
      isRetracted: false,
      isPreprint: false,
      citationCount: 150,
      providerSource: "doaj",
      relevance: offTopic.score,
    });
    expect(exactAuth).toBeGreaterThan(offTopicAuth);
  });

  it("anchors Source Finder objective sub-queries with the title's domain terms", () => {
    const plan = buildAcademicQueryPlan(
      "Organisational culture transformation",
      ["Evaluate how leaders align espoused values with daily operations"],
      [],
      4,
    );
    expect(plan.length).toBeGreaterThanOrEqual(2);
    expect(plan[1].query.toLowerCase()).toContain("organisational");
    expect(plan[1].query.toLowerCase()).toContain("culture");
  });

  it("strips possessive 's from narrative citations like Taylor's (1911)", () => {
    const spans = findCitationSpans("We maintained a steady pace like Taylor's (1911) standardisation.");
    expect(spans).toHaveLength(1);
    expect(spans[0].authors).toEqual(["Taylor"]);
    expect(spans[0].year).toBe("1911");
  });

  it("flags newly hallucinated citations and dates in Paraphraser token audit", () => {
    const orig = "The citation one Taylor's is actually right, but it is comparing with a fuel cell review.";
    const rewritten = "Taylor (2024) notes a misalignment in leadership research.";
    const audit = auditPreservedTokens(orig, rewritten);
    expect(audit.addedCitations).toContain("Taylor (2024)");
  });

  it("does not duplicate repeated consecutive slide titles in briefSanitizer", () => {
    const cleaned = repairHyphenatedAndSoftLineBreaks(
      "Schein's Organizational Culture Model\nSchein's Organizational Culture Model\nQuestion 1: Can culture be changed?",
    );
    expect(cleaned).not.toContain("Schein's Organizational Culture Model Schein's Organizational Culture Model");
    expect(cleaned).toContain("Schein's Organizational Culture Model");
  });
});
