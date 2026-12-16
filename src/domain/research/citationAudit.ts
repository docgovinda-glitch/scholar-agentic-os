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
const NAME = String.raw`[A-Z][A-Za-z'’\-]+`;const NAME_CHAIN = `${NAME}(?:\\s+(?:et\\s+al\\.?|&|and)\\s+${NAME})*`;
const SEGMENT = `${NAME_CHAIN}(?:\\s*,\\s*${NAME_CHAIN})*\\s*,?\\s*${YEAR}`;
const PAREN_GROUP = /\(([^()]*\b\d{4}\b[^()]*)\)/gu;
const NARRATIVE = new RegExp(`${NAME_CHAIN}\\s*\\(${YEAR}\\)`, "gu");

function isAuthorYearSegment(segment: string): boolean {
  return new RegExp(`^${SEGMENT}$`).test(segment.trim());
}

/** Finds author–year in-text citations: "(Kumar, 2021)", "Kumar (2021)", "(Ali & Nguyen, 2020; Reyes, 2018)". */
export function findCitationSpans(text: string): CitationSpan[] {
  const spans: CitationSpan[] = [];
  for (const match of text.matchAll(PAREN_GROUP)) {
    const inner = match[1];
    const segments = inner.split(";").map((s) => s.trim());
    if (segments.length === 0 || !segments.every(isAuthorYearSegment)) continue;
    const raw = match[0];
    const authorPart = inner.replace(new RegExp(String.raw`,?\s*${YEAR}$`), "");
    const authors = authorPart
      .split(/,|&|;| and /)
      .map((a) => a.replace(/\bet\s+al\.?\b/i, "").trim())
      .filter((a) => /^[A-Z]/.test(a));
    const yearMatch = new RegExp(YEAR).exec(inner);
    spans.push({ start: match.index, end: match.index + raw.length, raw, authors, year: yearMatch ? yearMatch[0] : undefined });
  }
  for (const match of text.matchAll(NARRATIVE)) {
    const raw = match[0];
    const authors = [raw.replace(new RegExp(String.raw`\s*\(${YEAR}\)$`), "").trim()].filter((a) => /^[A-Z]/.test(a));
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
  if (total === 0) return 100;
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
