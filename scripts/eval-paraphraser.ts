#!/usr/bin/env tsx
/**
 * Detector-ready evaluation harness for `/paraphraser` and third-party humanizer outputs.
 *
 * Audits every candidate rewrite against its original source across:
 *   1. Unicode hygiene (hidden/bidi control characters & mixed-script homoglyphs)
 *   2. Fact & entity integrity (citations, URLs/DOIs, numbers, added/invented numbers,
 *      quoted spans, dates/years, acronyms & multi-word named entities)
 *   3. Multi-signal stylometric & synthetic risk shifts (0-100 synthetic risk calibrated
 *      on the 110-paper PMC human corpus, sentence hotspots, cadence plateaus, burstiness CV,
 *      AI clichés, participial tails, repetitive openers)
 *   4. Optional live detector scoring (GPTZero / Sapling) ONLY when API keys are supplied.
 *
 * Usage:
 *   npx tsx scripts/eval-paraphraser.ts
 *   npx tsx scripts/eval-paraphraser.ts --corpus-check
 *   npx tsx scripts/eval-paraphraser.ts --input ./samples.json --out ./report.json
 *   GPTZERO_API_KEY=... SAPLING_API_KEY=... npx tsx scripts/eval-paraphraser.ts --input ./samples.json --detectors
 */

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  analyzeProseSignals,
  auditPreservedTokens,
  detectMixedScriptHomoglyphs,
  stripInvisibleUnicode,
} from "../src/domain/research/paraphraser.ts";

export interface EvalSample {
  id: string;
  domain?: string;
  original: string;
  candidates: Record<string, string>;
}

interface DetectorScores {
  gptzeroAiProb?: number | null;
  saplingAiScore?: number | null;
}

interface CandidateAuditResult {
  sampleId: string;
  domain: string;
  candidate: string;
  syntheticRiskBefore: number;
  syntheticRiskAfter: number;
  hotspotsAfter: number;
  plateausAfter: number;
  burstinessBefore: number;
  burstinessAfter: number;
  clichesBefore: number;
  clichesAfter: number;
  repetitiveOpenersAfter: number;
  invisibleCharsRaw: number;
  homoglyphWords: string[];
  missingCitations: string[];
  missingNumbers: string[];
  addedNumbers: string[];
  missingQuotes: string[];
  missingDates: string[];
  missingEntities: string[];
  factIntact: boolean;
  detectors?: DetectorScores;
}

const DEFAULT_SAMPLES: EvalSample[] = [
  {
    id: "empirical-education",
    domain: "academic-empirical",
    original:
      "Furthermore, adaptive tutoring plays a crucial role in higher education, thereby enabling personalized interventions. Across n = 240 students over 12 weeks, spaced retrieval raised retention by 14.2% (p < 0.01) (Smith & Patel, 2024; Chen et al., 2023). Moreover, full protocol details remain accessible at https://doi.org/10.1000/xyz123.",
    candidates: {
      "clean-faithful":
        "Adaptive tutors let universities respond before struggling cohorts fall behind. Across n = 240 students tracked over 12 weeks, spaced retrieval lifted exam retention by 14.2% (p < 0.01) while cutting instructor grading lag across introductory modules (Smith & Patel, 2024; Chen et al., 2023); replication teams can pull the full protocol at https://doi.org/10.1000/xyz123.",
      "drift-and-hallucination":
        "Smart learning apps changed classrooms everywhere. Retention jumped roughly 18% across large student groups in recent trials, though protocols are online.",
      "obfuscated-bad-api":
        "Adaptive tutоrs\u200B raised rеtention by 14.2% (p < 0.01) across n = 240 students over 12 weeks (Smith & Patel, 2024; Chen et al., 2023). Protocol at https://doi.org/10.1000/xyz123.",
    },
  },
  {
    id: "policy-who-quotes",
    domain: "policy-report",
    original:
      "On March 14, 2024, the World Health Organization warned that \"cognitive offloading\" may slow diagnostic training among residents in WHO member clinics (WHO, 2024). Additionally, 38% of surveyed hospitals lacked formal audit guidelines, highlighting the urgent need for oversight.",
    candidates: {
      "clean-faithful":
        "Residents lose clinical sharpness when software replaces active recall. On March 14, 2024, the World Health Organization warned that \"cognitive offloading\" can erode bedside diagnostic habits across WHO member clinics, especially during unsupervised night shifts where 38% of surveyed hospitals still lacked formal audit guidelines (WHO, 2024).",
      "quote-and-entity-dropped":
        "In 2024, global health officials warned that leaning too heavily on software could hurt training across clinics, where roughly a third lacked review rules.",
    },
  },
];

function parseArgs(argv: string[]) {
  let inputPath: string | null = null;
  let outPath: string | null = null;
  let useDetectors = false;
  let asJson = false;
  let corpusCheck = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--input" && argv[i + 1]) {
      inputPath = argv[++i];
    } else if (arg === "--out" && argv[i + 1]) {
      outPath = argv[++i];
    } else if (arg === "--detectors") {
      useDetectors = true;
    } else if (arg === "--json") {
      asJson = true;
    } else if (arg === "--corpus-check") {
      corpusCheck = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: npx tsx scripts/eval-paraphraser.ts [--input samples.json] [--out report.json] [--detectors] [--corpus-check] [--json]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }
  return { inputPath, outPath, useDetectors, asJson, corpusCheck };
}

function walkJsonFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkJsonFiles(full));
    else if (entry.name.endsWith(".json")) out.push(full);
  }
  return out;
}

function runHumanCorpusCalibrationCheck() {
  const corpusRoot = resolve("ml-style-engine/corpus");
  const files = walkJsonFiles(corpusRoot);
  const humanRisks: number[] = [];
  const humanCvs: number[] = [];

  for (const f of files) {
    const doc = JSON.parse(readFileSync(f, "utf8")) as { paragraphs?: string[] };
    const text = (doc.paragraphs ?? []).slice(0, 4).join("\n\n");
    const diag = analyzeProseSignals(text);
    if (diag.wordCount >= 80) {
      humanRisks.push(diag.syntheticRiskScore ?? 0);
      humanCvs.push(diag.burstinessScore);
    }
  }
  humanRisks.sort((a, b) => a - b);
  humanCvs.sort((a, b) => a - b);
  const pct = (arr: number[], q: number) => arr[Math.min(arr.length - 1, Math.floor(arr.length * q))] ?? 0;

  return {
    humanPapersEvaluated: humanRisks.length,
    humanRiskP25: pct(humanRisks, 0.25),
    humanRiskMedian: pct(humanRisks, 0.5),
    humanRiskP75: pct(humanRisks, 0.75),
    humanBurstinessMedian: pct(humanCvs, 0.5),
  };
}

async function scoreGptZero(text: string, apiKey: string): Promise<number | null> {
  const res = await fetch("https://api.gptzero.me/v2/predict/text", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
    },
    body: JSON.stringify({ document: text }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    documents?: Array<{ completely_generated_prob?: number }>;
  };
  const prob = data.documents?.[0]?.completely_generated_prob;
  return typeof prob === "number" ? Math.round(prob * 1000) / 1000 : null;
}

async function scoreSapling(text: string, apiKey: string): Promise<number | null> {
  const res = await fetch("https://api.sapling.ai/api/v1/aidetect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key: apiKey, text }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { score?: number };
  return typeof data.score === "number" ? Math.round(data.score * 1000) / 1000 : null;
}

async function scoreDetectors(text: string): Promise<DetectorScores> {
  const scores: DetectorScores = {};
  const gptzeroKey = process.env.GPTZERO_API_KEY?.trim();
  const saplingKey = process.env.SAPLING_API_KEY?.trim();
  if (gptzeroKey) {
    scores.gptzeroAiProb = await scoreGptZero(text, gptzeroKey);
  }
  if (saplingKey) {
    scores.saplingAiScore = await scoreSapling(text, saplingKey);
  }
  return scores;
}

function loadSamples(inputPath: string | null): EvalSample[] {
  if (!inputPath) return DEFAULT_SAMPLES;
  const raw = readFileSync(resolve(inputPath), "utf8");
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error("--input JSON must be an array of { id, original, candidates } objects.");
  }
  return parsed as EvalSample[];
}

function summarizeByCandidate(results: CandidateAuditResult[]) {
  const groups = new Map<string, CandidateAuditResult[]>();
  for (const r of results) {
    const list = groups.get(r.candidate) ?? [];
    list.push(r);
    groups.set(r.candidate, list);
  }
  return [...groups.entries()].map(([candidate, rows]) => ({
    candidate,
    samples: rows.length,
    factIntactCount: rows.filter((r) => r.factIntact).length,
    unicodeFlaggedCount: rows.filter(
      (r) => r.invisibleCharsRaw > 0 || r.homoglyphWords.length > 0,
    ).length,
    avgSyntheticRiskAfter:
      Math.round((rows.reduce((acc, r) => acc + r.syntheticRiskAfter, 0) / rows.length) * 10) / 10,
    avgBurstinessDelta:
      Math.round(
        (rows.reduce((acc, r) => acc + (r.burstinessAfter - r.burstinessBefore), 0) / rows.length) *
          100,
      ) / 100,
    totalClichesRemoved: rows.reduce((acc, r) => acc + (r.clichesBefore - r.clichesAfter), 0),
  }));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const samples = loadSamples(args.inputPath);
  const gptzeroEnabled = args.useDetectors && Boolean(process.env.GPTZERO_API_KEY?.trim());
  const saplingEnabled = args.useDetectors && Boolean(process.env.SAPLING_API_KEY?.trim());
  const corpusCalibration = args.corpusCheck ? runHumanCorpusCalibrationCheck() : undefined;

  const results: CandidateAuditResult[] = [];
  for (const sample of samples) {
    const before = analyzeProseSignals(stripInvisibleUnicode(sample.original));
    for (const [candidate, rawText] of Object.entries(sample.candidates)) {
      const rawDiag = analyzeProseSignals(rawText);
      const cleanedText = stripInvisibleUnicode(rawText);
      const after = analyzeProseSignals(cleanedText);
      const homoglyphWords = detectMixedScriptHomoglyphs(rawText);
      const audit = auditPreservedTokens(sample.original, cleanedText);
      const missingQuotes = audit.missingQuotes ?? [];
      const missingDates = audit.missingDates ?? [];
      const missingEntities = audit.missingEntities ?? [];
      const addedNumbers = audit.addedNumbers ?? [];

      const factIntact =
        audit.missingCitations.length === 0 &&
        audit.missingNumbers.length === 0 &&
        addedNumbers.length === 0 &&
        missingQuotes.length === 0 &&
        missingDates.length === 0 &&
        missingEntities.length === 0;

      const row: CandidateAuditResult = {
        sampleId: sample.id,
        domain: sample.domain ?? "general",
        candidate,
        syntheticRiskBefore: before.syntheticRiskScore ?? 0,
        syntheticRiskAfter: after.syntheticRiskScore ?? 0,
        hotspotsAfter: after.hotspotSentences?.length ?? 0,
        plateausAfter: after.cadencePlateaus ?? 0,
        burstinessBefore: before.burstinessScore,
        burstinessAfter: after.burstinessScore,
        clichesBefore: before.clicheCount,
        clichesAfter: after.clicheCount,
        repetitiveOpenersAfter: after.repetitiveOpeners,
        invisibleCharsRaw: rawDiag.invisibleCharCount,
        homoglyphWords,
        missingCitations: audit.missingCitations,
        missingNumbers: audit.missingNumbers,
        addedNumbers,
        missingQuotes,
        missingDates,
        missingEntities,
        factIntact,
      };

      if (gptzeroEnabled || saplingEnabled) {
        row.detectors = await scoreDetectors(rawText);
      }
      results.push(row);
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    source: args.inputPath ?? "built-in-demo-samples",
    ...(corpusCalibration ? { corpusCalibration } : {}),
    detectorsQueried: {
      gptzero: gptzeroEnabled,
      sapling: saplingEnabled,
    },
    summary: summarizeByCandidate(results),
    results,
  };

  if (args.outPath) {
    writeFileSync(resolve(args.outPath), JSON.stringify(report, null, 2), "utf8");
  }

  if (args.asJson) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`\nParaphraser Evaluation Report (${report.source})`);
  if (corpusCalibration) {
    console.log(
      `Human PMC Corpus Baseline (${corpusCalibration.humanPapersEvaluated} papers): Risk P25=${corpusCalibration.humanRiskP25}, Median=${corpusCalibration.humanRiskMedian}, P75=${corpusCalibration.humanRiskP75}/100 | Median Burstiness CV=${corpusCalibration.humanBurstinessMedian}`,
    );
  }
  if (args.useDetectors && !gptzeroEnabled && !saplingEnabled) {
    console.log(
      "Note: --detectors set, but GPTZERO_API_KEY / SAPLING_API_KEY are absent — ran offline audit only.",
    );
  }
  console.log("");
  console.log(
    "| Sample | Candidate | AI Risk | Burstiness | Clichés | Unicode | Facts Intact | Issues |",
  );
  console.log("| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |");
  for (const r of results) {
    const unicodeStatus =
      r.invisibleCharsRaw === 0 && r.homoglyphWords.length === 0
        ? "clean"
        : `FLAG (${r.invisibleCharsRaw} invis, ${r.homoglyphWords.length} homoglyph)`;
    const issues: string[] = [];
    if (r.hotspotsAfter > 0) issues.push(`hotspots:${r.hotspotsAfter}`);
    if (r.missingCitations.length) issues.push(`cite:${r.missingCitations.join(";")}`);
    if (r.missingNumbers.length) issues.push(`num:${r.missingNumbers.join(";")}`);
    if (r.addedNumbers.length) issues.push(`+num:${r.addedNumbers.join(";")}`);
    if (r.missingQuotes.length) issues.push(`quote:${r.missingQuotes.join(";")}`);
    if (r.missingDates.length) issues.push(`date:${r.missingDates.join(";")}`);
    if (r.missingEntities.length) issues.push(`entity:${r.missingEntities.join(";")}`);
    if (r.homoglyphWords.length) issues.push(`script:${r.homoglyphWords.join(";")}`);
    if (r.detectors?.gptzeroAiProb !== undefined && r.detectors.gptzeroAiProb !== null) {
      issues.push(`GPTZero:${r.detectors.gptzeroAiProb}`);
    }
    if (r.detectors?.saplingAiScore !== undefined && r.detectors.saplingAiScore !== null) {
      issues.push(`Sapling:${r.detectors.saplingAiScore}`);
    }
    console.log(
      `| ${r.sampleId} | ${r.candidate} | ${r.syntheticRiskBefore}→${r.syntheticRiskAfter} | ${r.burstinessBefore.toFixed(2)}→${r.burstinessAfter.toFixed(2)} | ${r.clichesBefore}→${r.clichesAfter} | ${unicodeStatus} | ${r.factIntact ? "YES" : "NO"} | ${issues.join(", ") || "—"} |`,
    );
  }
  console.log("");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
