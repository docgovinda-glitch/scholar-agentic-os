/**
 * Citation audit — pure text processing for the Citation Audit & Auto-Cite
 * workspace. Detection of the in-text citations a draft already carries, the
 * sentences a draft makes claims in, and the clean insertion of a new in-text
 * citation with a deduplicated reference list. No I/O, no AI: the model only
 * classifies; every structural fact about the draft comes from here.
 */

import type { VerifiedSource } from "./verifiedSource.ts";

export interface CitationSpan {
  /** Character range in the audited text. */
  start: number;
  end: number;
  /** The citation as written in the draft, e.g. "(Kumar, 2021)". */
  raw: string;
  /** Author surname(s) as written, e.g. "Kumar" or "Kumar & Shah". */
  authors: string[];
  /** Year as written, when present. */
  year?: string;
  /** IEEE/Vancouver numeric citations, e.g. [1, 2] → [1, 2]; ranges expanded. */
  numbers?: number[];
}

export interface ClaimSentence {
  index: number;
  start: number;
  end: number;
  text: string;
  /** Citations whose spans fall inside this sentence. */
  citationCount: number;
}

const YEAR = String.raw`\d{4}`;
/** Surname particles (van der Berg, von Neumann, de la Cruz…) and Unicode Latin surnames. */
const PARTICLES = String.raw`(?:(?:van|von|de|del|der|den|la|di|da|dos)\s+){0,3}`;
const NAME = `${PARTICLES}[\\p{Lu}][\\p{L}'’\\-]*`;
/** A chain of names joined by "&"/"and", optionally ending in "et al." — "Vaswani et al.", "Ali & Nguyen", "van der Berg and Li". */
const NAME_CHAIN = `${NAME}(?:\\s+(?:&|and)\\s+${NAME})*(?:\\s+et\\s+al\\.?)?`;
const SEGMENT = `${NAME_CHAIN}(?:\\s*,\\s*${NAME_CHAIN})*\\s*,?\\s*${YEAR}`;
const PAREN_GROUP = /\(([^()]*\b\d{4}\b[^()]*)\)/gu;
const NARRATIVE = new RegExp(`${NAME_CHAIN}\\s*\\(${YEAR}\\)`, "gu");
/** IEEE/Vancouver numeric in-text citations: [1], [1, 2], [1-3], [1–3]. */
const NUMERIC_BRACKET = /\[(\d+(?:\s*[,–-]\s*\d+)*)\]/gu;

function isAuthorYearSegment(segment: string): boolean {
  return new RegExp(`^${SEGMENT}$`, "u").test(segment.trim());
}

function stripPossessive(name: string): string {
  return name.replace(/['’]s$/i, "").replace(/s['’]$/i, "s").trim();
}

function surnameFromSegment(segment: string): string[] {
  const authorPart = segment.replace(new RegExp(String.raw`,?\s*${YEAR}$`), "");
  return authorPart
    .split(/,|&|;| and /)
    .map((a) => stripPossessive(a.replace(/\bet\s+al\.?/i, "").trim()))
    .filter((a) => /^[^\s]/.test(a) && /[\p{Lu}]/u.test(a));
}

function parseNumericGroup(raw: string): number[] {
  const numbers: number[] = [];
  for (const part of raw.split(/[,–-]/)) {
    const n = Number.parseInt(part.trim(), 10);
    if (Number.isInteger(n)) numbers.push(n);
  }
  if (raw.includes("-") || raw.includes("–")) {
    const [first, ...rest] = numbers;
    const last = rest[rest.length - 1] ?? first;
    return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);
  }
  return numbers;
}

/**
 * Finds in-text citations. Author–year styles by default: "(Kumar, 2021)",
 * "Kumar (2021)", "(Vaswani et al., 2017; Smith & Doe, 2024)" — a
 * semicolon-separated group yields one span per individual citation, with
 * offsets inside the group. With an IEEE/Vancouver `citationStyle`, numeric
 * citations ("[1]", "[1, 2]", "[1-3]") are found as well.
 */
export function findCitationSpans(text: string, citationStyle?: string): CitationSpan[] {
  const spans: CitationSpan[] = [];
  const numeric = citationStyle === "IEEE" || citationStyle === "Vancouver";
  if (numeric) {
    for (const match of text.matchAll(NUMERIC_BRACKET)) {
      spans.push({
        start: match.index,
        end: match.index + match[0].length,
        raw: match[0],
        authors: [],
        numbers: parseNumericGroup(match[1]),
      });
    }
  }
  for (const match of text.matchAll(PAREN_GROUP)) {
    const inner = match[1];
    const trimmedPieces = inner.split(";").map((p) => p.trim()).filter(Boolean);
    if (trimmedPieces.length === 0 || !trimmedPieces.every(isAuthorYearSegment)) continue;
    // One span per individual citation in a "(A, 2020; B et al., 2021)" group,
    // each with exact character offsets inside the group. A single-citation
    // group keeps its parentheses in `raw`; a piece of a multi-citation group
    // does not, so replacing it keeps the surrounding "(…; …)" intact.
    const single = trimmedPieces.length === 1;
    const groupStart = match.index + 1;
    let cursor = 0;
    for (const piece of inner.split(";")) {
      const pieceStart = cursor + piece.search(/\S/);
      const pieceEnd = cursor + piece.trimEnd().length;
      cursor += piece.length + 1;
      const segment = piece.trim();
      if (!segment || !isAuthorYearSegment(segment)) continue;
      const yearMatch = new RegExp(YEAR).exec(segment);
      spans.push({
        start: single ? match.index : groupStart + pieceStart,
        end: single ? match.index + match[0].length : groupStart + pieceEnd,
        raw: single ? match[0] : segment,
        authors: surnameFromSegment(segment),
        year: yearMatch ? yearMatch[0] : undefined,
      });
    }
  }
  for (const match of text.matchAll(NARRATIVE)) {
    const raw = match[0];
    const authors = [stripPossessive(raw.replace(new RegExp(String.raw`\s*\(${YEAR}\)$`, "u"), "").replace(/\bet\s+al\.?/i, "").trim())].filter((a) => /[\p{Lu}]/u.test(a));
    const yearMatch = new RegExp(YEAR).exec(raw);
    spans.push({ start: match.index, end: match.index + raw.length, raw, authors, year: yearMatch ? yearMatch[0] : undefined });
  }
  return spans.sort((a, b) => a.start - b.start);
}

/** Splits the draft into sentences with their character ranges, and notes which already carry a citation. */
export function findSentences(text: string): ClaimSentence[] {
  const spans = findCitationSpans(text);
  const sentences: ClaimSentence[] = [];
  const re = /[^.!?\n]+[.!?]*/gu;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = re.exec(text)) !== null) {
    const raw = match[0];
    if (!raw.trim()) continue;
    const start = match.index;
    const end = start + raw.length;
    const citationCount = spans.filter((s) => s.start >= start && s.end <= end).length;
    sentences.push({ index: index++, start, end, text: raw.trim(), citationCount });
  }
  return sentences;
}

/**
 * Inserts an in-text citation at the end of a sentence (inside its closing
 * punctuation, per author–date styles) and returns the new full text.
 */
export function insertCitationAtSentence(text: string, sentence: ClaimSentence, inTextCitation: string): string {
  const before = text.slice(0, sentence.end);
  const after = text.slice(sentence.end);
  const trailing = /[.!?]+$/u.exec(before);
  const punct = trailing ? trailing[0] : "";
  const body = punct ? before.slice(0, before.length - punct.length) : before;
  const inner = inTextCitation.replace(/^\(|\)$/g, "");
  const joined = sentence.citationCount > 0 ? `${body} (${inner})` : body.endsWith(" ") ? `${body}(${inner})` : `${body} (${inner})`;
  const inserted = joined + punct;
  return inserted + after;
}

export type CitationIssueKind =
  | "not_found"
  | "author_year_mismatch"
  | "retracted"
  | "claim_not_supported"
  | "metadata_incomplete";

export interface CitationFinding {
  span: CitationSpan;
  status: "verified" | "flagged";
  issue?: CitationIssueKind;
  note?: string;
  /** The closest authentic verified paper for a flagged citation, when one was found. */
  replacement?: VerifiedSource;
}

export interface ClaimFinding {
  sentence: ClaimSentence;
  reason: string;
  /** 2-3 authentic verified sources that support the claim. */
  suggestions: VerifiedSource[];
}

export function auditHealthScore(total: number, flagged: number, unsupported: number): number {
  // No citations at all but unsupported claims found: the claims carry the penalty.
  if (total === 0) return unsupported === 0 ? 100 : Math.max(0, 100 - unsupported * 10);
  const penalty = ((flagged + unsupported) / Math.max(1, total + unsupported)) * 100;
  return Math.max(0, Math.round(100 - penalty));
}

export interface ReferenceDraft {
  id: string;
  source: VerifiedSource;
}

/** Adds a source to the reference list only when its DOI/URL/title identity is not already present. */
export function addReferenceDeduped(list: ReferenceDraft[], source: VerifiedSource): ReferenceDraft[] {
  const exists = list.some(
    (r) =>
      (r.source.doi && source.doi && r.source.doi.toLowerCase() === source.doi.toLowerCase()) ||
      (r.source.url && source.url && r.source.url.replace(/\/+$/, "") === source.url.replace(/\/+$/, "")) ||
      (r.source.title.toLowerCase() === source.title.toLowerCase() && r.source.year === source.year),
  );
  if (exists) return list;
  return [...list, { id: `${source.id}-${list.length}`, source }];
}

export function sortReferencesAlphabetically(list: ReferenceDraft[]): ReferenceDraft[] {
  return [...list].sort((a, b) => {
    const aKey = (a.source.authors[0] ?? a.source.title).toLowerCase();
    const bKey = (b.source.authors[0] ?? b.source.title).toLowerCase();
    return aKey.localeCompare(bKey) || (a.source.year ?? "").localeCompare(b.source.year ?? "") || a.source.title.localeCompare(b.source.title);
  });
}
