import { describe, expect, it } from "vitest";
import {
  analyzeProseSignals,
  auditPreservedTokens,
  chunkTextByParagraphs,
  computeWordDiff,
  detectMixedScriptHomoglyphs,
  extractProtectedTokens,
  extractStyleFingerprint,
  scrubResidualAiTells,
  splitSentencesForParaphraser,
  stripParaphraserWrapper,
  stripInvisibleUnicode,
} from "../paraphraser";

describe("paraphraser pure domain engine", () => {
  it("strips zero-width, bidi control, and filler characters without corrupting diacritics", () => {
    const dirty = "Scholars\u200B study\u00A0Pāṇini\uFEFF\u202E and\u2009rig\u00ADour\u2066.";
    const clean = stripInvisibleUnicode(dirty);
    expect(clean).toBe("Scholars study Pāṇini and rigour.");
    expect(analyzeProseSignals(dirty).invisibleCharCount).toBe(7);
    expect(analyzeProseSignals(clean).invisibleCharCount).toBe(0);
  });

  it("detects mixed-script Cyrillic/Greek homoglyphs without flagging pure non-Latin words", () => {
    // Cyrillic 'о' (U+043E) in "tutors" and Cyrillic 'е' (U+0435) in "retention"
    const spoofed = "Adaptive tut\u043Ers boosted r\u0435tention. Легитимное слово stays clean.";
    const diag = analyzeProseSignals(spoofed);
    expect(detectMixedScriptHomoglyphs(spoofed)).toEqual(["tut\u043Ers", "r\u0435tention"]);
    expect(diag.homoglyphWords).toEqual(["tut\u043Ers", "r\u0435tention"]);
    expect(detectMixedScriptHomoglyphs("Pāṇini studied Sanskrit.")).toEqual([]);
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

  it("locks and audits citations, trimmed DOIs/URLs, statistics, added numbers, quotes, dates, and entities", () => {
    const original =
      "On March 14, 2024, the World Health Organization warned that \"cognitive offloading\" hurts retention across n = 240 students over 12 weeks (14.2%, p < 0.01) (Smith & Patel, 2024; Chen et al., 2023) [1]. See WHO notes at https://doi.org/10.1000/xyz123.";
    const tokens = extractProtectedTokens(original);
    expect(tokens.citations).toEqual(
      expect.arrayContaining([
        "(Smith & Patel, 2024; Chen et al., 2023)",
        "[1]",
        "https://doi.org/10.1000/xyz123",
      ]),
    );
    expect(tokens.numbers).toEqual(expect.arrayContaining(["14.2%", "p < 0.01", "n = 240", "12 weeks"]));
    expect(tokens.quotes).toEqual(["cognitive offloading"]);
    expect(tokens.dates).toEqual(["March 14, 2024"]);
    expect(tokens.entities).toEqual(expect.arrayContaining(["WHO", "World Health Organization"]));

    // Moving the URL mid-sentence (no trailing period) must still pass audit
    const preserved =
      "Across n=240 students tracked for 12 weeks, 14.2% (p<0.01) retention shifts prompted the World Health Organization on March 14, 2024 to flag \"cognitive offloading\" in WHO guidance at https://doi.org/10.1000/xyz123 for review (Smith & Patel, 2024; Chen et al., 2023) [1].";
    const intact = auditPreservedTokens(original, preserved);
    expect(intact.missingCitations).toEqual([]);
    expect(intact.missingNumbers).toEqual([]);
    expect(intact.addedNumbers).toEqual([]);
    expect(intact.missingQuotes).toEqual([]);
    expect(intact.missingDates).toEqual([]);
    expect(intact.missingEntities).toEqual([]);

    const drifted =
      "Global health officials in 2025 warned that relying on software raised retention by 19.5% across large student cohorts.";
    const audit = auditPreservedTokens(original, drifted);
    expect(audit.missingCitations.length).toBeGreaterThan(0);
    expect(audit.missingNumbers).toEqual(expect.arrayContaining(["14.2%", "p < 0.01", "n = 240", "12 weeks"]));
    expect(audit.addedNumbers).toEqual(["19.5%"]);
    expect(audit.missingQuotes).toEqual(["cognitive offloading"]);
    expect(audit.missingDates).toEqual(["March 14, 2024"]);
    expect(audit.missingEntities).toEqual(expect.arrayContaining(["WHO", "World Health Organization"]));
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

  it("scores synthetic pattern risk, 3-sentence cadence plateaus, participial tails, and sentence hotspots", () => {
    const syntheticDraft =
      "Furthermore, artificial intelligence plays a crucial role in modern classrooms today, thereby enabling scalable personalized feedback. " +
      "Moreover, automated grading platforms delve into student learning trajectories daily, highlighting the power of data analytics. " +
      "Additionally, institutional leaders must navigate the complexities of digital governance carefully, underscoring the need for oversight. " +
      "Ultimately, it is worth noting that a holistic approach fosters transformative outcomes across universities.";
    const humanDraft =
      "The pilot failed. Across four regional teaching hospitals (n = 312), automated triage alerts slowed resident handoffs by 11.4% (p < 0.01) whenever night-shift admission volume exceeded forty patients per ward (Patel & Gomez, 2024): nurses simply muted the dashboard. Why? Alerts fired on noisy vitals.";

    const sDiag = analyzeProseSignals(syntheticDraft);
    const hDiag = analyzeProseSignals(humanDraft);

    expect(sDiag.syntheticRiskScore).toBeGreaterThan(60);
    expect(hDiag.syntheticRiskScore).toBeLessThan(24);
    expect(sDiag.cadencePlateaus).toBeGreaterThanOrEqual(1);
    expect(sDiag.participialTailCount).toBeGreaterThanOrEqual(2);
    expect((sDiag.hotspotSentences ?? []).length).toBeGreaterThanOrEqual(3);
  });

  it("extracts quantitative style fingerprints from user samples and scrubs residual tells dialect-safely", () => {
    const sample =
      "Short point. When researchers tested three independent clinical cohorts using blind raters; inter-rater agreement held above 0.84 across every hospital site without exception. Did the effect persist? We didn't see decay.";
    const fp = extractStyleFingerprint(sample, "academic");
    expect(fp.source).toBe("user-sample");
    expect(fp.usesContractions).toBe(true);
    expect(fp.usesSemicolonsOrColons).toBe(true);
    expect(fp.usesDirectQuestions).toBe(true);
    expect(fp.targetBurstinessCv).toBeGreaterThanOrEqual(0.46);

    const baseline = extractStyleFingerprint("", "academic");
    expect(baseline.source).toBe("human-corpus-baseline");

    // Must remove "It is worth noting that" cleanly (capitalizing subject, never injecting "notably,")
    // while keeping direct quotes and respecting US vs UK dialect
    const rawUs =
      "It is worth noting that organizations utilize these models to delve into behavior. The author wrote \"It is worth noting that delve stays verbatim in quotes.\"";
    const cleanedUs = scrubResidualAiTells(rawUs, "en-US");
    expect(cleanedUs).toContain("Organizations use these models to examine behavior.");
    expect(cleanedUs).not.toMatch(/notably,/i);
    expect(cleanedUs).toContain("\"It is worth noting that delve stays verbatim in quotes.\"");

    const cleanedGb = scrubResidualAiTells(rawUs, "en-GB");
    expect(cleanedGb).toContain("Organisations use these models to examine behaviour.");
  });
});
