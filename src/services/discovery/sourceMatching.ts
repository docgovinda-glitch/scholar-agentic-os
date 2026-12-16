/**
 * Text-normalization helpers for matching source metadata (DOIs, titles)
 * across providers and deduplication passes. Pure string work, no storage.
 */

export function normalizeDoi(doi?: string): string | null {
  if (!doi) return null;
  const cleaned = doi
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(?:(?:dx|www)\.)?doi\.org\//i, "")
    .replace(/^(?:(?:dx|www)\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .replace(/[\.,;:/\s]+$/, "")
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

export function normalizeTitle(title?: string): string {
  if (!title) return "";
  return title
    .toLowerCase()
    .replace(/[\W_]+/g, " ")
    .trim();
}

/**
 * Calculates token-level Jaccard similarity between two strings.
 */
export function calculateTokenSimilarity(s1: string, s2: string): number {
  const tokens1 = new Set(normalizeTitle(s1).split(/\s+/).filter(Boolean));
  const tokens2 = new Set(normalizeTitle(s2).split(/\s+/).filter(Boolean));

  if (tokens1.size === 0 || tokens2.size === 0) return 0;

  const intersection = new Set([...tokens1].filter((t) => tokens2.has(t)));
  const union = new Set([...tokens1, ...tokens2]);

  return intersection.size / union.size;
}
