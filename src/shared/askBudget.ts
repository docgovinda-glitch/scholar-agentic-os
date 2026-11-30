/**
 * Token budget for Quick Scholar answers. The sources sent to the model are the largest part of an
 * Ask prompt, so Quick mode sends at most ASK_QUICK_MAX_SOURCES, ranked as retrieved, with finding-focused
 * excerpts bounded by ASK_EXCERPT_CHARS. Deep Research has its own budget.
 */

export const ASK_QUICK_MAX_SOURCES = 8;
export const ASK_EXCERPT_CHARS = 600;

const EVIDENCE_STOP_WORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "are", "was", "were",
  "what", "does", "how", "why", "which", "about", "into", "their", "they",
  "them", "than", "have", "has", "had", "been", "between", "among", "cite",
  "peer", "reviewed", "sources", "study", "studies", "research", "evidence",
]);

const FINDING_CUES = /\b(found|showed|demonstrated|reported|reduced|increased|improved|associated with|significantly|effective|efficacy|safety|conclusion|results?|risk|rate|survival|mortality)\b/i;
const QUANT_CUES = /(\b\d+(?:\.\d+)?%|\bn\s*=\s*\d+|\bp\s*[<≤=]\s*0\.\d+|\b(?:HR|OR|RR|CI|DCR|ORR|PFS|OS)\b|\bphase\s+(?:I{1,3}|[1-3])\b|\b\d{1,3}(?:,\d{3})+\s+(?:patients|adults|participants|subjects)\b)/i;
const BOILERPLATE_PREFIX = /^(?:background|introduction|purpose|aims?|objective|methods?)\s*:/i;

function queryTerms(query: string): Set<string> {
  const raw = (query.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}-]{2,}/gu) || []).filter(
    (w) => !EVIDENCE_STOP_WORDS.has(w)
  );
  return new Set(raw);
}

/**
 * Selects the highest-signal finding and quantitative sentences from `text` relative to `query`
 * up to `max` characters, preserving their original reading order so key results aren't lost
 * behind abstract background boilerplate.
 */
export function extractKeyEvidenceSentences(
  text: string | undefined,
  query: string,
  max = ASK_EXCERPT_CHARS
): string {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  if (clean.length <= max) return clean;

  const sentences = clean.split(/(?<=[.!?])\s+/).filter((s) => s.length >= 20);
  if (sentences.length <= 1) return excerpt(clean, max);

  const wanted = queryTerms(query);
  const scored = sentences.map((sentence, idx) => {
    let score = 0;
    if (wanted.size > 0) {
      const seen = new Set(queryTerms(sentence));
      for (const t of wanted) {
        if (seen.has(t)) score += 2;
      }
    }
    if (QUANT_CUES.test(sentence)) score += 3;
    if (FINDING_CUES.test(sentence)) score += 2;
    if (BOILERPLATE_PREFIX.test(sentence)) score -= 2;
    return { sentence, idx, score };
  });

  // If no sentence beat the baseline, fall back cleanly to prefix truncation.
  if (scored.every((s) => s.score <= 0)) return excerpt(clean, max);

  const chosen: typeof scored = [];
  let used = 0;
  for (const item of [...scored].sort((a, b) => b.score - a.score || a.idx - b.idx)) {
    const needed = item.sentence.length + (chosen.length > 0 ? 1 : 0);
    if (used + needed <= max) {
      chosen.push(item);
      used += needed;
    } else if (chosen.length === 0) {
      return excerpt(item.sentence, max);
    }
  }

  if (chosen.length === 0) return excerpt(clean, max);
  return chosen
    .sort((a, b) => a.idx - b.idx)
    .map((c) => c.sentence)
    .join(" ");
}

/** A passage cut to `max` characters at the last full sentence (or word) before it. */
export function excerpt(text: string | undefined, max = ASK_EXCERPT_CHARS): string {
  const t = (text || "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const stop = cut.lastIndexOf(". ");
  if (stop > max * 0.5) return cut.slice(0, stop + 1);
  const space = cut.lastIndexOf(" ");
  return `${cut.slice(0, space > 0 ? space : max)} …`;
}

/**
 * The first `max` sources, each with its snippet cut to an excerpt (or finding-focused
 * sentences when `query` is provided). Order is kept (best first).
 */
export function budgetSourcesForPrompt<T extends { snippet?: string }>(
  sources: T[],
  max = ASK_QUICK_MAX_SOURCES,
  chars = ASK_EXCERPT_CHARS,
  query?: string
): T[] {
  return sources.slice(0, max).map((s) => ({
    ...s,
    snippet: query ? extractKeyEvidenceSentences(s.snippet, query, chars) : excerpt(s.snippet, chars),
  }));
}
