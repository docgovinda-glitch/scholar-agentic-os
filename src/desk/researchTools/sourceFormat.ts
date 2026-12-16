/**
 * Formatting helpers for the research tools workspaces: a VerifiedSource to
 * the shared citation engine's item shape, formatted bibliography entries in
 * any supported style, BibTeX/RIS export through the shared CSL exporters,
 * and the in-text citation the Auto-Cite insert writes.
 */
import {
  citationItemToCSL,
  formatAskScholarBibliography,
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

/** The in-text citation Auto-Cite inserts, in the project's chosen style. */
export function inTextCitation(source: VerifiedSource, style: "APA" | "MLA" | "Chicago"): string {
  const surname = source.authors[0]?.split(/\s+/).at(-1) ?? source.authors[0] ?? "Anonymous";
  const etAl = source.authors.length > 2 ? " et al." : source.authors.length === 2 ? ` & ${source.authors[1]?.split(/\s+/).at(-1)}` : "";
  if (style === "MLA") return `${surname}${etAl}${source.year ? `, ${source.year}` : ""}`;
  return `${surname}${etAl}${source.year ? `, ${source.year}` : ""}`;
}
