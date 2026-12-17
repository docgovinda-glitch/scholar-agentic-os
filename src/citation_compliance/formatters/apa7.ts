/**
 * APA 7 Citation Formatter
 * 
 * Formats citations and references according to APA 7th edition style.
 */

import { inTextSurnames, pageRange } from "./bibParts";
import type { CitationStyle, InTextOptions } from "../styleTypes";
import { authorDateYear, type CanonicalReference, type ReferenceAuthor } from "../model/reference";

// ============================================================================
// APA 7 Formatter
// ============================================================================

/**
 * APA 7th edition formatter.
 */
const APA_STANDALONE = new Set<CanonicalReference["kind"]>(["Book", "TechnicalReport", "Website", "Dataset", "Software", "Thesis", "Dissertation", "Preprint", "GovernmentPublication", "Standard"]);

export class APA7Formatter implements CitationStyle {
  id = "apa-7";
  name = "APA 7th Edition";
  version = "7";

  formatInText(reference: CanonicalReference, options?: InTextOptions): string {
    const author = inTextSurnames(reference, 2, "&");

    return `(${author}, ${authorDateYear(reference)}${options?.locator ? `, ${options.locator}` : ""})`;
  }

  /**
   * APA 7 reference entry (9.8, 9.43): every author up to 20 ("A, B., & C, D."),
   * 21+ as the first 19, an ellipsis and the last; sentence-ended parts; the
   * periodical and volume in italics, issue in brackets; the DOI as a URL with
   * no full stop after it. Missing fields are left out, never filled in.
   */
  formatBibliography(reference: CanonicalReference): string {
    const authors = this.formatAuthors(reference.authors, false);
    const year = `(${authorDateYear(reference)}).`;
    const endSentence = (t: string) => (/[.?!]$/.test(t) ? t : `${t}.`);
    const parts: string[] = [];
    // APA 7 (6.22): titles of works that stand alone are italic; articles, chapters and papers in a container are not.
    const title = APA_STANDALONE.has(reference.kind)
      ? endSentence(`*${reference.title.replace(/\.$/, "")}*${reference.kind === "Dataset" ? " [Data set]" : ""}`) // APA 7 (10.9)
      : endSentence(reference.title);
    // APA 7 (9.12): with no author, the title moves to the author position.
    if (authors) parts.push(endSentence(authors), year, title);
    else parts.push(title, year);

    if (reference.kind === "Book") {
      const publisher = reference.publisher || reference.source;
      if (publisher) parts.push(endSentence(publisher));
    } else if (reference.kind === "JournalArticle") {
      const journal = reference.journal || reference.source;
      if (journal) {
        let container = `*${journal}*`;
        if (reference.volume) container += `, *${reference.volume}*${reference.issue ? `(${reference.issue})` : ""}`;
        else if (reference.issue) container += `, (${reference.issue})`;
        if (reference.pages) container += `, ${pageRange(reference.pages)}`;
        parts.push(endSentence(container));
      }
    } else if ((reference.kind === "ConferencePaper" || reference.kind === "BookChapter") && reference.source) {
      // APA 7 (10.3, 10.5): "In *Proceedings or book* (pp. 770–778)."
      parts.push(endSentence(`In *${reference.source}*${reference.pages ? ` (pp. ${pageRange(reference.pages)})` : ""}`));
    } else {
      if (reference.source) parts.push(endSentence(reference.source));
    }

    if (reference.doi) {
      parts.push(reference.doi.startsWith("http") ? reference.doi : `https://doi.org/${reference.doi}`);
    } else if (reference.url) {
      parts.push(reference.url);
    }
    return parts.join(" ");
  }

  formatReferenceList(references: CanonicalReference[]): string {
    return references.map((ref) => this.formatBibliography(ref)).join("\n\n");
  }

  // ============================================================================
  // Private Helpers
  // ============================================================================

  /** A surname is never printed with leading/trailing punctuation or hyphens ("–Smith," -> "Smith"). */
  private cleanLastName(lastName: string): string {
    return (lastName || "").replace(/^[\s\p{P}]+|[\s,;:]+$/gu, "").trim();
  }

  /** "Last, F. M." (initials for every given name; none when no given name is known). */
  private formatSingleAuthor(author: ReferenceAuthor): string {
    const initials = (author.firstName || "")
      .split(/[\s.]+/)
      .filter(Boolean)
      .map((n) => n.split("-").map((p) => `${p.charAt(0).toUpperCase()}.`).join("-"))
      .join(" ");
    const lastName = this.cleanLastName(author.lastName);
    return initials ? `${lastName}, ${initials}` : lastName;
  }

  private formatAuthors(authors: ReferenceAuthor[], etAl?: boolean): string {
    if (!authors || authors.length === 0) return "";
    if (etAl && authors.length > 2) return `${this.cleanLastName(authors[0].lastName)}, et al.`;
    const names = authors.map((a) => this.formatSingleAuthor(a));
    if (names.length === 1) return names[0];
    if (names.length > 20) return `${names.slice(0, 19).join(", ")}, . . . ${names[names.length - 1]}`;
    return `${names.slice(0, -1).join(", ")}, & ${names[names.length - 1]}`;
  }


}