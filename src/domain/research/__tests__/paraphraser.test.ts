import { describe, expect, it } from "vitest";
import {
  analyzeProseSignals,
  auditPreservedTokens,
  chunkTextByParagraphs,
  computeWordDiff,
  extractProtectedTokens,
  splitSentencesForParaphraser,
  stripParaphraserWrapper,
  stripInvisibleUnicode,
} from "../paraphraser";

describe("paraphraser pure domain engine", () => {
  it("strips zero-width characters and normalizes exotic spaces without corrupting diacritics", () => {
    const dirty = "Scholars\u200B study\u00A0Pāṇini\uFEFF and\u2009rig\u00ADour.";
    const clean = stripInvisibleUnicode(dirty);
    expect(clean).toBe("Scholars study Pāṇini and rigour.");
    expect(analyzeProseSignals(dirty).invisibleCharCount).toBe(5);
    expect(analyzeProseSignals(clean).invisibleCharCount).toBe(0);
  });

  it("detects AI clichés, mechanical transitions, and repetitive openers with exact spans", () => {
    const aiText =
      "In today's fast-paced world, this framework plays a crucial role. Furthermore, it delves into a rich tapestry of ideas. Moreover, it is worth noting that this serves as a testament to innovation.";
    const diag = analyzeProseSignals(aiText);

    expect(diag.sentenceCount).toBe(3);
    expect(diag.clicheCount).toBeGreaterThanOrEqual(6);
    expect(diag.repetitiveOpeners).toBeGreaterThanOrEqual(1);
    for (const span of diag.flaggedPhrases) {
      expect(aiText.slice(span.start, span.end)).toBe(span.phrase);
    }
  });

  it("measures higher burstiness CV on varied human cadence than uniform AI sentences", () => {
    const uniform =
      "The researchers collected survey data from eighty undergraduate students during the spring term. " +
      "The participants completed standardized reasoning assessments under supervised classroom testing conditions daily. " +
      "The investigators recorded response latencies across every single experimental trial throughout the study.";
    const varied =
      "The trial failed. Despite six weeks of calibration across three university clinics, patient adherence dropped sharply once weekly reminders stopped (Kumar, 2024). Why? Staff lacked time.";

    const uDiag = analyzeProseSignals(uniform);
    const vDiag = analyzeProseSignals(varied);

    expect(vDiag.burstinessScore).toBeGreaterThan(uDiag.burstinessScore);
    expect(vDiag.burstinessScore).toBeGreaterThan(0.45);
  });

  it("locks and audits citations, DOIs, and empirical statistics verbatim", () => {
    const original =
      "Spaced retrieval raised retention by 14.2% (p < 0.01) across cohorts (Smith & Patel, 2024; Chen et al., 2023) [1]. See https://doi.org/10.1000/xyz123.";
    const tokens = extractProtectedTokens(original);
    expect(tokens.citations).toEqual(
      expect.arrayContaining([
        "(Smith & Patel, 2024; Chen et al., 2023)",
        "[1]",
        "https://doi.org/10.1000/xyz123.",
      ]),
    );
    expect(tokens.numbers).toEqual(expect.arrayContaining(["14.2%", "p < 0.01"]));

    const preserved =
      "Across cohorts, spaced retrieval lifted retention by 14.2% (p < 0.01) (Smith & Patel, 2024; Chen et al., 2023) [1]. Full protocol at https://doi.org/10.1000/xyz123.";
    const intact = auditPreservedTokens(original, preserved);
    expect(intact.missingCitations).toEqual([]);
    expect(intact.missingNumbers).toEqual([]);

    const dropped = "Spaced retrieval lifted retention substantially across student cohorts.";
    const audit = auditPreservedTokens(original, dropped);
    expect(audit.missingCitations.length).toBeGreaterThan(0);
    expect(audit.missingNumbers).toEqual(expect.arrayContaining(["14.2%", "p < 0.01"]));
  });

  it("splits sentences cleanly without breaking on abbreviations or decimal numbers", () => {
    const text = "Dr. Chen et al. found p < 0.05 in Fig. 2. Retention rose 12.5%! Did it last?";
    const spans = splitSentencesForParaphraser(text);
    expect(spans).toHaveLength(3);
    expect(spans[0].text).toBe("Dr. Chen et al. found p < 0.05 in Fig. 2.");
    expect(spans[1].text).toBe("Retention rose 12.5%!");
    expect(spans[2].text).toBe("Did it last?");
  });

  it("chunks long prose along paragraph boundaries", () => {
    const p1 = Array(40).fill("alpha").join(" ");
    const p2 = Array(40).fill("beta").join(" ");
    const p3 = Array(40).fill("gamma").join(" ");
    const chunks = chunkTextByParagraphs(`${p1}\n\n${p2}\n\n${p3}`, 60);
    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toBe(p1);
    expect(chunks[1]).toBe(p2);
    expect(chunks[2]).toBe(p3);
  });

  it("strips chatty LLM wrappers and computes accurate word diffs", () => {
    expect(stripParaphraserWrapper("Here is the paraphrased version:\n\nPlain prose.")).toBe("Plain prose.");
    expect(stripParaphraserWrapper("```text\nClean text.\n```")).toBe("Clean text.");

    const diff = computeWordDiff("AI delves into data.", "Researchers examine data.");
    expect(diff.some((s) => s.kind === "removed" && s.text.includes("delves"))).toBe(true);
    expect(diff.some((s) => s.kind === "added" && s.text.includes("examine"))).toBe(true);
    expect(diff.some((s) => s.kind === "equal" && s.text.includes("data."))).toBe(true);
  });
});
