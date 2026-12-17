/**
 * Formatting helpers for the research tools workspaces: a VerifiedSource to
 * the shared citation engine's item shape, formatted bibliography entries in
 * any supported style, BibTeX/RIS export through the shared CSL exporters,
 * and the in-text citation the Auto-Cite insert writes.
 */
import {
  citationItemToCSL,
  formatAskScholarBibliography,
  formatCSLInTextSingle,
  type AskCitationStyleId,
  type WebsiteCitationItem,
} from "../scholarCitationEngine.ts";
import { exportCSLToBibTeX, exportCSLToRIS, type CSLItem } from "../../citation_compliance/cslEngine.ts";
import type { VerifiedSource } from "../../domain/research/verifiedSource.ts";

export function verifiedSourceToCitationItem(source: VerifiedSource): WebsiteCitationItem {
  return {
    title: source.title,
    authors: source.authors,
    author: source.authors[0],
    year: source.year,
    venue: source.venue,
    journal: source.venue,
    doi: source.doi,
    url: source.url,
    snippet: source.abstract,
    sourceType: "scholarly",
    credibilityLevel: source.isPreprint ? "preprint - not peer-reviewed" : "high",
    openAccessUrl: source.isOpenAccess ? source.url : undefined,
    isRetracted: source.isRetracted,
  };
}

export function formatSourceCitation(source: VerifiedSource, style: AskCitationStyleId): string {
  const entries = formatAskScholarBibliography([verifiedSourceToCitationItem(source)], style);
  return entries.length > 0 ? entries[0].formattedText : source.title;
}

export function formatSourceList(sources: VerifiedSource[], style: AskCitationStyleId): string[] {
  const entries = formatAskScholarBibliography(sources.map(verifiedSourceToCitationItem), style);
  return entries.map((e) => e.formattedText);
}

export function sourcesToBibtex(sources: VerifiedSource[]): string {
  const items = sources.map(verifiedSourceToCitationItem).map((item) => citationItemToCSL(item)).filter((c): c is CSLItem => c !== null);
  return exportCSLToBibTeX(items);
}

export function sourcesToRis(sources: VerifiedSource[]): string {
  const items = sources.map(verifiedSourceToCitationItem).map((item) => citationItemToCSL(item)).filter((c): c is CSLItem => c !== null);
  return exportCSLToRIS(items);
}

/** The citation styles the research tools accept, as the audit API spells them. */
export type ResearchCitationStyle = "APA" | "MLA" | "Chicago" | "Chicago Notes" | "Harvard" | "IEEE" | "Vancouver";

const STYLE_ID: Record<ResearchCitationStyle, AskCitationStyleId> = {
  APA: "apa",
  MLA: "mla",
  Chicago: "chicago",
  "Chicago Notes": "chicago-notes",
  Harvard: "harvard",
  IEEE: "ieee",
  Vancouver: "vancouver",
};

export function researchStyleId(style: string): AskCitationStyleId {
  return (style in STYLE_ID ? STYLE_ID[style as ResearchCitationStyle] : "apa") as AskCitationStyleId;
}

/** Manual fallback when the CSL item cannot be built: "(Smith and Doe)" (MLA), "(Smith and Doe 2024)" (Chicago). */
function fallbackInText(source: VerifiedSource, style: AskCitationStyleId): string {
  const surname = (a: string) => a.split(/\s+/).at(-1) ?? a;
  const names = source.authors.map(surname);
  const authors =
    names.length === 0 ? "Anonymous" : names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]} et al.`;
  if (style === "mla") return `(${authors})`;
  if (style === "chicago" || style === "chicago-notes") return source.year ? `(${authors} ${source.year})` : `(${authors})`;
  return source.year ? `(${authors}, ${source.year})` : `(${authors})`;
}

/**
 * The in-text citation Auto-Cite inserts, in the project's chosen style: the
 * shared citation engine's own in-text renderer (the one citation engine),
 * with a clean author-date fallback when the CSL item cannot be built.
 */
export function inTextCitation(source: VerifiedSource, style: ResearchCitationStyle): string {
  const styleId = researchStyleId(style);
  const csl = citationItemToCSL(verifiedSourceToCitationItem(source));
  if (csl) {
    const formatted = formatCSLInTextSingle(csl, styleId);
    if (formatted) return formatted;
  }
  return fallbackInText(source, styleId);
}
