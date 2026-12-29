/**
 * Pure Paraphraser domain logic — deterministic stylometric diagnostics,
 * citation/number locking, invisible-character scrubbing, paragraph chunking,
 * and word-level diffing.
 *
 * Pure module: zero React, zero I/O, safe for both Node server and browser.
 * Every metric here is directly measured from the text itself.
 */

export type ParaphraserTone = "academic" | "natural" | "formal" | "concise" | "conversational";
export type ParaphraserStrength = "light" | "balanced" | "deep";
export type ParaphraserDialect = "en-GB" | "en-US";

export interface FlaggedPhraseSpan {
  phrase: string;
  start: number;
  end: number;
  category: "cliche" | "transition" | "filler";
}

export interface ProseDiagnostics {
  wordCount: number;
  sentenceCount: number;
  avgSentenceLength: number;
  sentenceLengthStd: number;
  /** Coefficient of variation (stdDev / mean), clamped to [0, 1]. Higher = more natural sentence-length variety. */
  burstinessScore: number;
  /** Distinct flagged AI clichés, robotic transitions, and filler stems found. */
  flaggedPhrases: FlaggedPhraseSpan[];
  clicheCount: number;
  /** Adjacent sentences that begin with stock transitions or identical two-word stems. */
  repetitiveOpeners: number;
  /** Ratio of passive-voice constructions per sentence (0-1+). */
  passiveRatio: number;
  /** Moving-average / root lexical diversity (0-1). */
  lexicalDiversity: number;
  /** Number of em-dashes ("—") — frequently overused in LLM prose. */
  emDashCount: number;
  /** Invisible / exotic Unicode spacing or control characters detected (and scrubbed on output). */
  invisibleCharCount: number;
  /** Words mixing Latin with Cyrillic/Greek characters (classic homoglyph obfuscation). */
  homoglyphWords?: string[];
  /** Protected citations, DOIs, URLs, and numeric expressions found in the text. */
  citations: string[];
  numbers: string[];
  /** Quoted spans, standalone dates/years, and named entities/acronyms detected for fact auditing. */
  quotes?: string[];
  dates?: string[];
  entities?: string[];
  /** Sliding 3-sentence windows stuck in uniform medium-length cadence (13-26 words, spread <= 5). */
  cadencePlateaus?: number;
  /** Sentences relying on LLM participial tail clauses (", thereby...", ", highlighting..."). */
  participialTailCount?: number;
  /** Share of sentences opening with flat determiners/demonstratives (The/This/These/Such/It/There). */
  determinerOpenerRatio?: number;
  /** Composite 0-100 synthetic writing risk score (lower = closer to empirical human corpus). */
  syntheticRiskScore?: number;
  /** Specific sentences carrying high synthetic structural/lexical signals. */
  hotspotSentences?: SentenceHotspot[];
}

export interface SentenceHotspot {
  sentenceIndex: number;
  text: string;
  wordCount: number;
  riskScore: number;
  reasons: string[];
}

export interface StyleFingerprint {
  source: "user-sample" | "human-corpus-baseline";
  targetMeanWords: number;
  targetBurstinessCv: number;
  shortSentenceRatio: number;
  longSentenceRatio: number;
  usesContractions: boolean;
  usesSemicolonsOrColons: boolean;
  usesParentheticals: boolean;
  usesFirstPerson: boolean;
  usesDirectQuestions: boolean;
  sampleSentenceLengths: number[];
}

export interface CitationIntegrityReport {
  totalCitations: number;
  preservedCitations: number;
  missingCitations: string[];
  /** Citations introduced in the rewrite that did not appear in the original (hallucinated citations). */
  addedCitations?: string[];
  totalNumbers: number;
  preservedNumbers: number;
  missingNumbers: string[];
  /** Quantitative values introduced in the rewrite that did not appear in the original (possible altered/invented stats). */
  addedNumbers?: string[];
  totalQuotes?: number;
  preservedQuotes?: number;
  missingQuotes?: string[];
  totalDates?: number;
  preservedDates?: number;
  missingDates?: string[];
  /** Years/dates introduced in the rewrite that did not appear in the original. */
  addedDates?: string[];
  totalEntities?: number;
  preservedEntities?: number;
  missingEntities?: string[];
}

export interface SentenceSpan {
  index: number;
  text: string;
  start: number;
  end: number;
  wordCount: number;
}

export interface WordDiffSegment {
  kind: "equal" | "removed" | "added";
  text: string;
}

interface PhrasePattern {
  phrase: string;
  regex: RegExp;
  category: "cliche" | "transition" | "filler";
}

const AI_PHRASE_PATTERNS: readonly PhrasePattern[] = [
  // Overused LLM clichés
  { phrase: "delve into", regex: /\bdelv(?:e|es|ed|ing)\s+into\b/gi, category: "cliche" },
  { phrase: "delve", regex: /\bdelv(?:e|es|ed|ing)\b/gi, category: "cliche" },
  { phrase: "tapestry", regex: /\b(?:rich|intricate|complex|multifaceted|vibrant\s+)?tapestry\b/gi, category: "cliche" },
  { phrase: "testament to", regex: /\b(?:a\s+)?testament\s+to\b/gi, category: "cliche" },
  { phrase: "underscores", regex: /\bunderscor(?:e|es|ed|ing)\b/gi, category: "cliche" },
  { phrase: "pivotal", regex: /\bpivotal\b/gi, category: "cliche" },
  { phrase: "beacon of", regex: /\bbeacon\s+of\b/gi, category: "cliche" },
  { phrase: "game-changer", regex: /\bgame[- ]changer\b/gi, category: "cliche" },
  { phrase: "multifaceted", regex: /\bmultifaceted\b/gi, category: "cliche" },
  { phrase: "ever-evolving", regex: /\bever[- ]evolving\b/gi, category: "cliche" },
  { phrase: "fast-paced world", regex: /\bin\s+today'?s\s+fast[- ]paced(?:\s+\w+)?\b/gi, category: "cliche" },
  { phrase: "plays a crucial role", regex: /\bplays?\s+a\s+(?:crucial|vital|pivotal|key|central)\s+role\b/gi, category: "cliche" },
  { phrase: "navigate the complexities", regex: /\bnavigat(?:e|es|ing)\s+the\s+complexit(?:y|ies)\b/gi, category: "cliche" },
  { phrase: "shed light on", regex: /\bshed(?:s|ding)?\s+light\s+on\b/gi, category: "cliche" },
  { phrase: "pave the way", regex: /\bpav(?:e|es|ed|ing)\s+the\s+way\b/gi, category: "cliche" },
  { phrase: "comprehensive overview", regex: /\bcomprehensive\s+overview\b/gi, category: "cliche" },
  { phrase: "realm of", regex: /\b(?:in|within)\s+the\s+realm\s+of\b/gi, category: "cliche" },
  { phrase: "landscape of", regex: /\b(?:changing|evolving|modern|dynamic)?\s*landscape\s+of\b/gi, category: "cliche" },
  { phrase: "foster", regex: /\bfoster(?:s|ed|ing)?\b/gi, category: "cliche" },
  { phrase: "leveraging", regex: /\bleverag(?:e|es|ed|ing)\b/gi, category: "cliche" },
  { phrase: "paramount", regex: /\bparamount\b/gi, category: "cliche" },
  { phrase: "myriad of", regex: /\bmyriad\s+of\b/gi, category: "cliche" },
  { phrase: "plethora of", regex: /\bplethora\s+of\b/gi, category: "cliche" },
  { phrase: "seamless", regex: /\bseamless(?:ly)?\b/gi, category: "cliche" },
  { phrase: "holistic approach", regex: /\bholistic\s+approach\b/gi, category: "cliche" },
  { phrase: "transformative", regex: /\btransformative\b/gi, category: "cliche" },
  { phrase: "groundbreaking", regex: /\bgroundbreaking\b/gi, category: "cliche" },
  { phrase: "nuanced understanding", regex: /\bnuanced\s+understanding\b/gi, category: "cliche" },
  { phrase: "meticulously", regex: /\bmeticulous(?:ly)?\b/gi, category: "cliche" },
  { phrase: "nestled", regex: /\bnestled\b/gi, category: "cliche" },
  { phrase: "vibrant", regex: /\bvibrant\b/gi, category: "cliche" },
  { phrase: "cornerstone of", regex: /\bcornerstone\s+of\b/gi, category: "cliche" },
  { phrase: "paradigm shift", regex: /\bparadigm\s+shift\b/gi, category: "cliche" },
  { phrase: "double-edged sword", regex: /\bdouble[- ]edged\s+sword\b/gi, category: "cliche" },
  { phrase: "delicate balance", regex: /\bdelicate\s+balance\b/gi, category: "cliche" },
  { phrase: "interplay between", regex: /\b(?:complex|intricate|dynamic)\s+interplay\s+between\b/gi, category: "cliche" },
  { phrase: "at the forefront of", regex: /\bat\s+the\s+forefront\s+of\b/gi, category: "cliche" },
  { phrase: "poised to", regex: /\bpoised\s+to\b/gi, category: "cliche" },
  { phrase: "bridging the gap", regex: /\bbridg(?:e|es|ing)\s+the\s+gap\b/gi, category: "cliche" },
  { phrase: "at its core", regex: /\bat\s+its\s+core\b/gi, category: "cliche" },
  { phrase: "boils down to", regex: /\bboils?\s+down\s+to\b/gi, category: "cliche" },

  // Mechanical LLM & "bypasser-ese" transitions
  { phrase: "Furthermore,", regex: /\bFurthermore,/g, category: "transition" },
  { phrase: "Moreover,", regex: /\bMoreover,/g, category: "transition" },
  { phrase: "Additionally,", regex: /\bAdditionally,/g, category: "transition" },
  { phrase: "Consequently,", regex: /\bConsequently,/g, category: "transition" },
  { phrase: "In addition,", regex: /\bIn\s+addition,/gi, category: "transition" },
  { phrase: "In conclusion,", regex: /\bIn\s+conclusion,/gi, category: "transition" },
  { phrase: "Ultimately,", regex: /\bUltimately,/g, category: "transition" },
  { phrase: "Notably,", regex: /\bNotably,/g, category: "transition" },
  { phrase: "Crucially,", regex: /\bCrucially,/g, category: "transition" },
  { phrase: "Importantly,", regex: /\bImportantly,/g, category: "transition" },
  { phrase: "Fundamentally,", regex: /\bFundamentally,/g, category: "transition" },
  { phrase: "Essentially,", regex: /\bEssentially,/g, category: "transition" },
  { phrase: "Taken together,", regex: /\bTaken\s+together,/gi, category: "transition" },
  { phrase: "Against this backdrop,", regex: /\bAgainst\s+this\s+backdrop,/gi, category: "transition" },
  { phrase: "With this in mind,", regex: /\bWith\s+this\s+in\s+mind,/gi, category: "transition" },

  // Stock filler, hedging stems & participial tail clichés
  { phrase: "it is worth noting", regex: /\bit(?:'s|\s+is)\s+worth\s+noting(?:\s+that)?\b/gi, category: "filler" },
  { phrase: "it is important to note", regex: /\bit\s+is\s+important\s+to\s+note(?:\s+that)?\b/gi, category: "filler" },
  { phrase: "needless to say", regex: /\bneedless\s+to\s+say\b/gi, category: "filler" },
  { phrase: "serves as a", regex: /\bserves?\s+as\s+a\b/gi, category: "filler" },
  { phrase: "not only ... but also", regex: /\bnot\s+only\b[^.?!]{2,80}\bbut\s+also\b/gi, category: "filler" },
  { phrase: "in summary, it is clear", regex: /\bin\s+(?:conclusion|summary),\s+it\s+is\s+clear\b/gi, category: "filler" },
  { phrase: ", thereby ...", regex: /,\s+thereby\s+[a-z]+ing\b/gi, category: "filler" },
  { phrase: ", thus -ing", regex: /,\s+thus\s+(?:enabling|facilitating|ensuring|highlighting|fostering|demonstrating|allowing)\b/gi, category: "filler" },
  { phrase: ", highlighting ...", regex: /,\s+(?:highlighting|underscoring|showcasing)\s+(?:the|how|that|its)\b/gi, category: "filler" },
  { phrase: "this underscores/highlights", regex: /\bthis\s+(?:underscores|highlights)\s+(?:the|how|that)\b/gi, category: "filler" },
];

// Covers zero-width, soft hyphen, bidi controls/isolates, Hangul/Mongolian/invisible math operators, and exotic spaces.
const INVISIBLE_CONTROL_RE =
  /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u3164\uFEFF\uFFA0]/g;
const EXOTIC_SPACE_RE = /[\u00A0\u2002-\u200A\u202F]/g;
const INVISIBLE_OR_EXOTIC_SPACE_RE =
  /[\u00A0\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u2002-\u200F\u202A-\u202F\u2060-\u2064\u2066-\u2069\u3164\uFEFF\uFFA0]/g;

/**
 * Strips zero-width, soft-hyphen, bidi-control, and invisible filler characters,
 * and normalizes exotic spaces to plain ASCII spaces while preserving NFC Unicode diacritics.
 */
export function stripInvisibleUnicode(text: string): string {
  if (!text) return "";
  return text
    .replace(INVISIBLE_CONTROL_RE, "")
    .replace(EXOTIC_SPACE_RE, " ")
    .normalize("NFC");
}

const LATIN_LETTER_RE = /\p{Script=Latin}/u;
const CYRILLIC_OR_GREEK_RE = /[\p{Script=Cyrillic}\p{Script=Greek}]/u;

/**
 * Detects words that mix Latin letters with Cyrillic or Greek characters inside
 * the same token (a common homoglyph obfuscation trick). Legitimate standalone
 * Cyrillic/Greek words and accented Latin words are never flagged.
 */
export function detectMixedScriptHomoglyphs(text: string): string[] {
  if (!text) return [];
  const suspicious = new Set<string>();
  const tokens = text.match(/[\p{L}\p{M}]+/gu) ?? [];
  for (const token of tokens) {
    if (LATIN_LETTER_RE.test(token) && CYRILLIC_OR_GREEK_RE.test(token)) {
      suspicious.add(token);
    }
  }
  return [...suspicious];
}

/**
 * Counts words in prose cleanly without inflating counts on punctuation.
 */
export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

/**
 * Splits prose into sentences with exact character offsets so the UI can
 * highlight or re-humanize individual sentences safely.
 */
export function splitSentencesForParaphraser(text: string): SentenceSpan[] {
  if (!text || !text.trim()) return [];
  const spans: SentenceSpan[] = [];
  // Match sentence-like runs ending at ., ?, ! followed by whitespace/EOF, or paragraph breaks.
  // Protect common academic abbreviations (et al., e.g., i.e., Dr., Fig., vs., p., pp., Prof., etc.).
  const abbrevRe = /\b(?:et\s+al|e\.g|i\.e|vs|Dr|Prof|Fig|Eq|No|Vol|Ch|Sec|p|pp|Mr|Mrs|Ms|St|Jr|Sr|Inc|Ltd|etc)\.$/i;

  let start = 0;
  let i = 0;
  const n = text.length;

  const pushSpan = (from: number, to: number) => {
    const raw = text.slice(from, to);
    const leadingWs = raw.match(/^\s*/)?.[0].length ?? 0;
    const trailingWs = raw.match(/\s*$/)?.[0].length ?? 0;
    const s = from + leadingWs;
    const e = to - trailingWs;
    if (e <= s) return;
    const slice = text.slice(s, e);
    spans.push({
      index: spans.length,
      text: slice,
      start: s,
      end: e,
      wordCount: countWords(slice),
    });
  };

  while (i < n) {
    const ch = text[i];
    // Paragraph break forces a sentence boundary
    if (ch === "\n" && text[i + 1] === "\n") {
      pushSpan(start, i);
      while (i < n && text[i] === "\n") i++;
      start = i;
      continue;
    }
    if (ch === "." || ch === "?" || ch === "!") {
      // Advance past closing quotes/parens right after punctuation
      let end = i + 1;
      while (end < n && /["')\]”’]/.test(text[end])) end++;
      const nextIsBoundary = end >= n || /\s/.test(text[end]);
      const candidate = text.slice(start, i + 1);
      if (nextIsBoundary && !(ch === "." && abbrevRe.test(candidate))) {
        // Avoid splitting inside decimal numbers like "3.14" or "p < 0.05"
        const prevIsDigit = i > 0 && /\d/.test(text[i - 1]);
        const nextIsDigit = i + 1 < n && /\d/.test(text[i + 1]);
        if (!(prevIsDigit && nextIsDigit)) {
          pushSpan(start, end);
          start = end;
          i = end;
          continue;
        }
      }
    }
    i++;
  }
  if (start < n) pushSpan(start, n);
  return spans;
}

const ACRONYM_STOPWORDS = new Set([
  "IN", "ON", "AT", "OF", "TO", "BY", "OR", "AS", "IS", "IT", "BE", "NO", "SO", "IF", "AN", "WE", "HE", "MY", "UP", "DO", "GO", "VS", "ET", "AL",
]);
const SENTENCE_LEAD_STOPWORDS = new Set([
  "The", "This", "That", "These", "Those", "In", "On", "At", "For", "With", "From", "By", "As",
  "However", "Moreover", "Furthermore", "Additionally", "Consequently", "Therefore", "Notably",
  "Ultimately", "Overall", "While", "Although", "Since", "When", "Where", "After", "Before",
  "During", "Between", "Despite", "Under", "Over", "Across", "Both", "Each", "Many", "Some",
]);
const QUANT_TOKEN_RE =
  /(?:\bp\s*[<>=≤≥]\s*0?\.\d+|\b[nN]\s*=\s*\d{1,3}(?:,\d{3})*|\b\d+(?:\.\d+)?%|\$\d+(?:,\d{3})*(?:\.\d+)?[BMK]?|\b\d+(?:\.\d+)?\s*(?:participants|patients|students|respondents|subjects|trials|studies|weeks|months|years|days|hours|minutes|kg|mg|ml|cm|mm|km)\b|\b\d+\.\d+\b|\b\d{1,3}(?:,\d{3})+\b)/gi;

function normalizeFactKey(value: string): string {
  return value
    .replace(/[“”]/g, "\"")
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function normalizeNumericKey(value: string): string {
  return value
    .replace(/\s*=\s*/g, "=")
    .replace(/\s*([<>≤≥])\s*/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function trimUrlTrailingPunctuation(raw: string): string {
  let cleaned = raw.replace(/[.,;:!?]+$/, "");
  while (cleaned.endsWith(")")) {
    const opens = (cleaned.match(/\(/g) ?? []).length;
    const closes = (cleaned.match(/\)/g) ?? []).length;
    if (closes > opens) cleaned = cleaned.slice(0, -1).replace(/[.,;:!?]+$/, "");
    else break;
  }
  return cleaned;
}

/**
 * Extracts inline citations, DOIs, URLs, quantitative values, quoted spans,
 * standalone dates/years, and named entities/acronyms to lock and audit.
 */
export function extractProtectedTokens(text: string): {
  citations: string[];
  numbers: string[];
  quotes: string[];
  dates: string[];
  entities: string[];
} {
  const citations = new Set<string>();
  const numbers = new Set<string>();
  const quotes = new Set<string>();
  const dates = new Set<string>();
  const entities = new Set<string>();

  // Parenthetical author-year citations: (Smith, 2020), (Smith & Jones, 2021, p. 4), (Lee et al., 2019; Wu, 2022)
  const parenCiteRe = /\((?:[A-Z][A-Za-zÀ-ÿ'-]+(?:\s+(?:&|and)\s+[A-Z][A-Za-zÀ-ÿ'-]+|\s+et\s+al\.?)?(?:,\s*|\s+)(?:19|20)\d{2}[a-z]?(?:,\s*pp?\.\s*\d+(?:[-–]\d+)?)?(?:;\s*)?)+\)/g;
  for (const m of text.matchAll(parenCiteRe)) {
    citations.add(m[0]);
  }

  // Narrative citations: Smith (2020), Smith et al. (2021)
  const narrCiteRe = /\b[A-Z][A-Za-zÀ-ÿ'-]+(?:\s+(?:&|and)\s+[A-Z][A-Za-zÀ-ÿ'-]+|\s+et\s+al\.?)?\s*\((?:19|20)\d{2}[a-z]?\)/g;
  for (const m of text.matchAll(narrCiteRe)) {
    citations.add(m[0]);
  }

  // Numeric bracket citations: [1], [2, 5], [1-4]
  const numCiteRe = /\[\d+(?:\s*[-–,]\s*\d+)*\]/g;
  for (const m of text.matchAll(numCiteRe)) {
    citations.add(m[0]);
  }

  // DOIs and URLs (trimming trailing sentence punctuation so mid-sentence moves stay intact)
  const doiUrlRe = /(?:https?:\/\/[^\s)]+|10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)/g;
  for (const m of text.matchAll(doiUrlRe)) {
    const trimmed = trimUrlTrailingPunctuation(m[0]);
    if (trimmed) citations.add(trimmed);
  }

  // Remove citations before extracting standalone numbers/dates/entities
  const textWithoutCitations = [...citations].reduce((acc, c) => acc.split(c).join(" "), text);

  // Meaningful quantitative values (p-values, n=..., percentages, currency, unit quantities, decimals, 4+ digit comma counts)
  QUANT_TOKEN_RE.lastIndex = 0;
  for (const m of textWithoutCitations.matchAll(QUANT_TOKEN_RE)) {
    numbers.add(m[0].trim());
  }

  // Full calendar dates & standalone years (outside citations)
  const monthNames = "(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan\\.?|Feb\\.?|Mar\\.?|Apr\\.?|Jun\\.?|Jul\\.?|Aug\\.?|Sep\\.?|Sept\\.?|Oct\\.?|Nov\\.?|Dec\\.?)";
  const fullDateRe = new RegExp(`\\b(?:${monthNames}\\s+\\d{1,2}(?:,\\s*(?:19|20)\\d{2})?|\\d{1,2}\\s+${monthNames}(?:\\s+(?:19|20)\\d{2})?)\\b`, "g");
  let dateStripped = textWithoutCitations;
  for (const m of textWithoutCitations.matchAll(fullDateRe)) {
    dates.add(m[0].replace(/\s+/g, " ").trim());
    dateStripped = dateStripped.split(m[0]).join(" ");
  }
  const yearRe = /\b(?:19|20)\d{2}\b/g;
  for (const m of dateStripped.matchAll(yearRe)) {
    dates.add(m[0]);
  }

  // Quoted spans (straight or curly double quotes, 3-120 chars, containing at least one letter or digit)
  const quoteRe = /"([^"\n]{3,120})"|“([^”\n]{3,120})”/g;
  for (const m of text.matchAll(quoteRe)) {
    const inner = (m[1] ?? m[2] ?? "").trim();
    if (inner && /[A-Za-z0-9]/.test(inner)) {
      quotes.add(inner);
    }
  }

  // Acronyms (2-8 uppercase letters, excluding trivial stopwords)
  const acronymRe = /\b[A-Z]{2,8}\b/g;
  for (const m of textWithoutCitations.matchAll(acronymRe)) {
    const tok = m[0];
    if (!ACRONYM_STOPWORDS.has(tok)) entities.add(tok);
  }

  // Multi-word capitalized named entities (stripping leading sentence-opener stopwords)
  const multiCapRe = /\b[A-Z][a-z]+(?:\s+(?:of|the|and|for|in)?\s*[A-Z][a-z]+)+\b/g;
  for (const m of textWithoutCitations.matchAll(multiCapRe)) {
    const parts = m[0].replace(/\s+/g, " ").trim().split(" ");
    while (parts.length > 0 && SENTENCE_LEAD_STOPWORDS.has(parts[0])) {
      parts.shift();
    }
    if (parts.length >= 2) {
      entities.add(parts.join(" "));
    }
  }

  return {
    citations: [...citations],
    numbers: [...numbers],
    quotes: [...quotes],
    dates: [...dates],
    entities: [...entities],
  };
}

/**
 * Verifies how many locked citations, numeric values (plus newly introduced
 * numbers), quotes, dates, and named entities survived rewriting.
 */
export function auditPreservedTokens(original: string, rewritten: string): CitationIntegrityReport {
  const orig = extractProtectedTokens(original);
  const rewr = extractProtectedTokens(rewritten);
  const normRewritten = rewritten.replace(/\s+/g, " ");
  const normRewrittenNumeric = normalizeNumericKey(rewritten);
  const normRewrittenFact = normalizeFactKey(rewritten);

  const missingCitations = orig.citations.filter((c) => {
    const normC = c.replace(/\s+/g, " ");
    return !normRewritten.includes(normC);
  });

  const missingNumbers = orig.numbers.filter((num) => {
    return !normRewrittenNumeric.includes(normalizeNumericKey(num));
  });

  const origCitKeys = new Set(orig.citations.map((c) => c.replace(/\s+/g, " ").toLowerCase()));
  const addedCitations = rewr.citations.filter((c) => !origCitKeys.has(c.replace(/\s+/g, " ").toLowerCase()));

  const origNumKeys = new Set(orig.numbers.map(normalizeNumericKey));
  const addedNumbers = rewr.numbers.filter((num) => !origNumKeys.has(normalizeNumericKey(num)));

  const missingQuotes = orig.quotes.filter((q) => !normRewrittenFact.includes(normalizeFactKey(q)));
  const missingDates = orig.dates.filter((d) => !normRewrittenFact.includes(normalizeFactKey(d)));
  const origDateKeys = new Set(orig.dates.map(normalizeFactKey));
  const addedDates = rewr.dates.filter((d) => !origDateKeys.has(normalizeFactKey(d)));
  const missingEntities = orig.entities.filter((e) => !normRewrittenFact.includes(normalizeFactKey(e)));

  return {
    totalCitations: orig.citations.length,
    preservedCitations: orig.citations.length - missingCitations.length,
    missingCitations,
    addedCitations,
    totalNumbers: orig.numbers.length,
    preservedNumbers: orig.numbers.length - missingNumbers.length,
    missingNumbers,
    addedNumbers,
    totalQuotes: orig.quotes.length,
    preservedQuotes: orig.quotes.length - missingQuotes.length,
    missingQuotes,
    totalDates: orig.dates.length,
    preservedDates: orig.dates.length - missingDates.length,
    missingDates,
    addedDates,
    totalEntities: orig.entities.length,
    preservedEntities: orig.entities.length - missingEntities.length,
    missingEntities,
  };
}

/**
 * Scans text for measurable stylometric signals associated with uniform LLM prose.
 * Every field is computed directly from the input string.
 */
export function analyzeProseSignals(text: string): ProseDiagnostics {
  const clean = text ?? "";
  const invisibleMatches = clean.match(INVISIBLE_OR_EXOTIC_SPACE_RE);
  const invisibleCharCount = invisibleMatches ? invisibleMatches.length : 0;

  const emDashCount = (clean.match(/—/g) ?? []).length;
  const words = clean
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 0);
  const wordCount = countWords(clean);

  const sentences = splitSentencesForParaphraser(clean);
  const sentenceCount = sentences.length;

  let avgSentenceLength = 0;
  let sentenceLengthStd = 0;
  let burstinessScore = 0;

  if (sentenceCount > 0) {
    const lengths = sentences.map((s) => s.wordCount);
    avgSentenceLength = lengths.reduce((a, b) => a + b, 0) / lengths.length;
    if (sentenceCount >= 2) {
      const variance = lengths.reduce((acc, l) => acc + Math.pow(l - avgSentenceLength, 2), 0) / lengths.length;
      sentenceLengthStd = Math.sqrt(variance);
      burstinessScore = avgSentenceLength > 0 ? Math.min(1, Math.max(0, sentenceLengthStd / avgSentenceLength)) : 0;
    } else {
      burstinessScore = 0.5;
    }
  }

  // Flagged clichés / transitions with non-overlapping spans
  const rawSpans: FlaggedPhraseSpan[] = [];
  for (const pat of AI_PHRASE_PATTERNS) {
    pat.regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pat.regex.exec(clean)) !== null) {
      rawSpans.push({
        phrase: m[0],
        start: m.index,
        end: m.index + m[0].length,
        category: pat.category,
      });
    }
  }
  rawSpans.sort((a, b) => a.start - b.start || b.end - a.end);
  const flaggedPhrases: FlaggedPhraseSpan[] = [];
  let lastEnd = -1;
  for (const span of rawSpans) {
    if (span.start >= lastEnd) {
      flaggedPhrases.push(span);
      lastEnd = span.end;
    }
  }

  // Repetitive openers (consecutive identical 2-word stems or repeated stock transition starters)
  const stockStarterRe =
    /^(?:furthermore|moreover|additionally|consequently|therefore|however|notably|ultimately|overall|crucially|importantly|fundamentally|essentially|taken\s+together|in\s+addition|in\s+conclusion|as\s+a\s+result)\b/i;
  const determinerOpenerRe = /^(?:the|this|these|such|it|there)\b/i;
  const participialTailRe =
    /,\s+(?:thereby|thus\s+[a-z]+ing|highlighting|underscoring|showcasing|fostering|ensuring\s+that|demonstrating\s+that|illustrating\s+(?:how|that|the)|reinforcing\s+the)\b/i;
  const bloatedNominalRe =
    /\b[a-z]{4,}(?:tion|ment|ity|ness|ance|ence)\b/gi;
  const wrapUpClosingRe =
    /^(?:overall|in\s+summary|in\s+conclusion|ultimately|taken\s+together|all\s+in\s+all)\b/i;

  let repetitiveOpeners = 0;
  let determinerOpeners = 0;
  let participialTailCount = 0;
  let prevStem = "";
  let prevWasStock = false;
  const openerStems: string[] = [];
  const isDetOpener: boolean[] = [];
  const isStockOpener: boolean[] = [];
  const commaCounts: number[] = [];

  for (const s of sentences) {
    const trimmedSent = s.text.trim().replace(/^["'(\[\s]+/, "");
    const openerWords = trimmedSent
      .toLowerCase()
      .split(/\s+/)
      .slice(0, 2)
      .join(" ");
    const isStock = stockStarterRe.test(trimmedSent);
    const isDet = determinerOpenerRe.test(trimmedSent);
    if (isDet) determinerOpeners++;
    if (participialTailRe.test(s.text)) participialTailCount++;
    if ((openerWords && openerWords === prevStem) || (isStock && prevWasStock)) {
      repetitiveOpeners++;
    }
    openerStems.push(openerWords);
    isDetOpener.push(isDet);
    isStockOpener.push(isStock);
    commaCounts.push((s.text.match(/,/g) ?? []).length);
    prevStem = openerWords;
    prevWasStock = isStock;
  }

  const determinerOpenerRatio =
    sentenceCount > 0 ? Math.round((determinerOpeners / sentenceCount) * 100) / 100 : 0;

  // Local 3-sentence cadence plateaus (all 3 in 13-26w medium band with max-min <= 5)
  const plateauMember = new Set<number>();
  let cadencePlateaus = 0;
  for (let idx = 0; idx + 2 < sentences.length; idx++) {
    const w0 = sentences[idx].wordCount;
    const w1 = sentences[idx + 1].wordCount;
    const w2 = sentences[idx + 2].wordCount;
    const inMediumBand =
      w0 >= 13 && w0 <= 26 && w1 >= 13 && w1 <= 26 && w2 >= 13 && w2 <= 26;
    const spread = Math.max(w0, w1, w2) - Math.min(w0, w1, w2);
    if (inMediumBand && spread <= 5) {
      cadencePlateaus++;
      plateauMember.add(idx);
      plateauMember.add(idx + 1);
      plateauMember.add(idx + 2);
    }
  }

  // Per-sentence synthetic pattern hotspots
  const hotspotSentences: SentenceHotspot[] = [];
  for (let idx = 0; idx < sentences.length; idx++) {
    const s = sentences[idx];
    let risk = 0;
    const reasons: string[] = [];

    const sFlags = flaggedPhrases.filter((f) => f.start < s.end && f.end > s.start);
    if (sFlags.length > 0) {
      risk += 28 + Math.min(30, (sFlags.length - 1) * 15);
      reasons.push(`AI tell (${sFlags.map((f) => `"${f.phrase}"`).slice(0, 2).join(", ")})`);
    }

    if (participialTailRe.test(s.text)) {
      risk += sFlags.length > 0 ? 12 : 24;
      reasons.push("participial tail clause");
    }

    if (plateauMember.has(idx)) {
      risk += 22;
      reasons.push(`uniform cadence plateau (${s.wordCount}w)`);
    }

    if (idx > 0 && openerStems[idx] && openerStems[idx] === openerStems[idx - 1]) {
      risk += 18;
      reasons.push(`repeated "${openerStems[idx]}" opener`);
    } else if (idx > 0 && isStockOpener[idx] && isStockOpener[idx - 1]) {
      risk += 18;
      reasons.push("chained transition opener");
    } else if (idx >= 2 && isDetOpener[idx] && isDetOpener[idx - 1] && isDetOpener[idx - 2]) {
      risk += 16;
      reasons.push("3x flat The/This/It opener run");
    }

    if (
      idx >= 2 &&
      commaCounts[idx] >= 1 &&
      commaCounts[idx] <= 2 &&
      commaCounts[idx] === commaCounts[idx - 1] &&
      commaCounts[idx] === commaCounts[idx - 2] &&
      s.wordCount >= 14 &&
      s.wordCount <= 26
    ) {
      risk += 12;
      reasons.push("identical clause/comma skeleton");
    }

    const nomCount = s.text.match(bloatedNominalRe)?.length ?? 0;
    if (s.wordCount >= 12 && s.wordCount <= 28 && nomCount >= 5) {
      risk += 16;
      reasons.push("heavy abstract nominalization");
    }

    const nextChar = clean.slice(s.end, s.end + 4);
    const isParaEnd = idx === sentences.length - 1 || /\n\s*\n/.test(nextChar);
    if (isParaEnd && sentences.length >= 3 && wrapUpClosingRe.test(s.text.trim())) {
      risk += 18;
      reasons.push("formulaic wrap-up summary ending");
    }

    const clamped = Math.min(100, risk);
    if (clamped >= 30 && reasons.length > 0) {
      hotspotSentences.push({
        sentenceIndex: s.index,
        text: s.text,
        wordCount: s.wordCount,
        riskScore: clamped,
        reasons,
      });
    }
  }

  // Passive voice estimate: auxiliary "be" + past participle
  const passiveRe = /\b(?:is|are|was|were|be|been|being)\s+(?:[a-z]+ly\s+)?(?:[a-z]{3,}ed|shown|found|seen|given|taken|made|built|known|done|held|kept|led|set|written|driven|drawn|chosen|broken|spoken)\b/gi;
  const passiveMatches = clean.match(passiveRe)?.length ?? 0;
  const passiveRatio = sentenceCount > 0 ? Math.round((passiveMatches / sentenceCount) * 100) / 100 : 0;

  // Moving-average lexical diversity (window 50 words) so long & short texts compare fairly
  let lexicalDiversity = 0;
  if (words.length > 0) {
    const windowSize = Math.min(50, words.length);
    if (words.length <= windowSize) {
      lexicalDiversity = new Set(words).size / words.length;
    } else {
      let sum = 0;
      const steps = words.length - windowSize + 1;
      for (let idx = 0; idx < steps; idx++) {
        sum += new Set(words.slice(idx, idx + windowSize)).size / windowSize;
      }
      lexicalDiversity = sum / steps;
    }
  }

  const protectedTokens = extractProtectedTokens(clean);
  const homoglyphWords = detectMixedScriptHomoglyphs(clean);

  // Composite 0-100 synthetic risk score calibrated against the 110-paper PMC human corpus
  // (human corpus median: CV ~0.50, short <=12w ~14%, long >=28w ~32%, participial tails <1%).
  let syntheticRiskScore = 0;
  if (wordCount > 0) {
    const clichePer100 = (flaggedPhrases.length / Math.max(0.4, wordCount / 100)) * 8.5;
    const burstDeficit =
      sentenceCount >= 3 ? Math.max(0, 0.48 - burstinessScore) * 55 : 0;
    const hasShort = sentences.some((s) => s.wordCount <= 12);
    const hasLong = sentences.some((s) => s.wordCount >= 26);
    const extremesPenalty =
      sentenceCount >= 5 ? (hasShort ? 0 : 8) + (!hasLong && avgSentenceLength >= 14 ? 6 : 0) : 0;
    const plateauPenalty =
      sentenceCount >= 3
        ? Math.min(18, (cadencePlateaus / Math.max(1, sentenceCount - 2)) * 26)
        : 0;
    const openerPenalty =
      sentenceCount >= 2
        ? Math.min(14, (repetitiveOpeners / Math.max(1, sentenceCount - 1)) * 26) +
          (sentenceCount >= 4 && determinerOpenerRatio > 0.65 ? 8 : 0)
        : 0;
    const tailAndDashPenalty = Math.min(
      14,
      participialTailCount * 5 +
        Math.max(0, emDashCount - Math.max(1, Math.ceil(wordCount / 220))) * 3,
    );

    syntheticRiskScore = Math.round(
      Math.min(
        100,
        Math.max(
          0,
          Math.min(36, clichePer100) +
            burstDeficit +
            extremesPenalty +
            plateauPenalty +
            openerPenalty +
            tailAndDashPenalty,
        ),
      ),
    );
  }

  return {
    wordCount,
    sentenceCount,
    avgSentenceLength: Math.round(avgSentenceLength * 10) / 10,
    sentenceLengthStd: Math.round(sentenceLengthStd * 10) / 10,
    burstinessScore: Math.round(burstinessScore * 100) / 100,
    flaggedPhrases,
    clicheCount: flaggedPhrases.length,
    repetitiveOpeners,
    passiveRatio,
    lexicalDiversity: Math.round(lexicalDiversity * 100) / 100,
    emDashCount,
    invisibleCharCount,
    homoglyphWords,
    citations: protectedTokens.citations,
    numbers: protectedTokens.numbers,
    quotes: protectedTokens.quotes,
    dates: protectedTokens.dates,
    entities: protectedTokens.entities,
    cadencePlateaus,
    participialTailCount,
    determinerOpenerRatio,
    syntheticRiskScore,
    hotspotSentences,
  };
}

const EMPIRICAL_HUMAN_BASELINES: Record<ParaphraserTone, Omit<StyleFingerprint, "source">> = {
  academic: {
    targetMeanWords: 22,
    targetBurstinessCv: 0.52,
    shortSentenceRatio: 0.16,
    longSentenceRatio: 0.30,
    usesContractions: false,
    usesSemicolonsOrColons: true,
    usesParentheticals: true,
    usesFirstPerson: false,
    usesDirectQuestions: false,
    sampleSentenceLengths: [9, 29, 16, 34, 8, 23, 19, 31],
  },
  natural: {
    targetMeanWords: 18,
    targetBurstinessCv: 0.55,
    shortSentenceRatio: 0.24,
    longSentenceRatio: 0.22,
    usesContractions: true,
    usesSemicolonsOrColons: true,
    usesParentheticals: true,
    usesFirstPerson: false,
    usesDirectQuestions: true,
    sampleSentenceLengths: [7, 24, 13, 31, 6, 19, 14, 27],
  },
  formal: {
    targetMeanWords: 21,
    targetBurstinessCv: 0.49,
    shortSentenceRatio: 0.18,
    longSentenceRatio: 0.26,
    usesContractions: false,
    usesSemicolonsOrColons: true,
    usesParentheticals: true,
    usesFirstPerson: false,
    usesDirectQuestions: false,
    sampleSentenceLengths: [10, 27, 15, 32, 8, 21, 17, 29],
  },
  concise: {
    targetMeanWords: 15,
    targetBurstinessCv: 0.50,
    shortSentenceRatio: 0.32,
    longSentenceRatio: 0.14,
    usesContractions: false,
    usesSemicolonsOrColons: true,
    usesParentheticals: false,
    usesFirstPerson: false,
    usesDirectQuestions: false,
    sampleSentenceLengths: [6, 19, 11, 25, 7, 16, 9, 22],
  },
  conversational: {
    targetMeanWords: 16,
    targetBurstinessCv: 0.56,
    shortSentenceRatio: 0.28,
    longSentenceRatio: 0.18,
    usesContractions: true,
    usesSemicolonsOrColons: false,
    usesParentheticals: true,
    usesFirstPerson: true,
    usesDirectQuestions: true,
    sampleSentenceLengths: [5, 22, 11, 28, 7, 16, 9, 24],
  },
};

/**
 * Extracts quantitative cadence and punctuation habits from a user's own writing
 * sample, or falls back to empirical peer-reviewed human baselines for the tone.
 */
export function extractStyleFingerprint(
  styleSample: string | undefined,
  tone: ParaphraserTone = "academic",
): StyleFingerprint {
  const baseline = EMPIRICAL_HUMAN_BASELINES[tone];
  const sample = stripInvisibleUnicode((styleSample ?? "").trim());
  const sents = splitSentencesForParaphraser(sample);
  const words = countWords(sample);

  if (words < 25 || sents.length < 2) {
    return { source: "human-corpus-baseline", ...baseline };
  }

  const lengths = sents.map((s) => s.wordCount);
  const mean = lengths.reduce((a, b) => a + b, 0) / lengths.length;
  const variance = lengths.reduce((acc, l) => acc + Math.pow(l - mean, 2), 0) / lengths.length;
  const cv = mean > 0 ? Math.sqrt(variance) / mean : baseline.targetBurstinessCv;
  const shortRatio = lengths.filter((l) => l <= 11).length / lengths.length;
  const longRatio = lengths.filter((l) => l >= 26).length / lengths.length;

  return {
    source: "user-sample",
    targetMeanWords: Math.round(mean),
    targetBurstinessCv: Math.round(Math.max(0.46, Math.min(0.85, cv)) * 100) / 100,
    shortSentenceRatio: Math.round(Math.max(0.12, shortRatio) * 100) / 100,
    longSentenceRatio: Math.round(Math.max(0.15, longRatio) * 100) / 100,
    usesContractions: /\b(?:don't|doesn't|isn't|aren't|can't|won't|it's|that's|we're|they're|didn't|wasn't)\b/i.test(sample),
    usesSemicolonsOrColons: /[;:]/.test(sample),
    usesParentheticals: /\([^)\d]{4,}\)/.test(sample),
    usesFirstPerson: /\b(?:I|we|our|my)\b/.test(sample),
    usesDirectQuestions: sents.some((s) => s.text.trim().endsWith("?")),
    sampleSentenceLengths: lengths.slice(0, 10),
  };
}

const DIALECT_PAIRS_US_TO_GB: ReadonlyArray<[string, string]> = [
  ["analyze", "analyse"],
  ["analyzed", "analysed"],
  ["analyzing", "analysing"],
  ["synthesize", "synthesise"],
  ["synthesized", "synthesised"],
  ["synthesizing", "synthesising"],
  ["generalize", "generalise"],
  ["generalized", "generalised"],
  ["generalizing", "generalising"],
  ["organize", "organise"],
  ["organized", "organised"],
  ["organizing", "organising"],
  ["organization", "organisation"],
  ["organizations", "organisations"],
  ["prioritize", "prioritise"],
  ["prioritized", "prioritised"],
  ["prioritizing", "prioritising"],
  ["recognize", "recognise"],
  ["recognized", "recognised"],
  ["recognizing", "recognising"],
  ["behavior", "behaviour"],
  ["behaviors", "behaviours"],
  ["color", "colour"],
  ["colors", "colours"],
  ["center", "centre"],
  ["centers", "centres"],
  ["modeling", "modelling"],
  ["modeled", "modelled"],
  ["rigor", "rigour"],
  ["program", "programme"],
];

function preserveMatchCase(source: string, target: string): string {
  if (!source || !target) return target;
  if (source === source.toUpperCase() && source.length > 1) return target.toUpperCase();
  if (source[0] === source[0].toUpperCase()) return target[0].toUpperCase() + target.slice(1);
  return target;
}

/**
 * Dialect-safe, quote-preserving deterministic scrubber for residual AI tells.
 * Unlike generic cliché replacers, this never injects new AI transitions
 * (such as "notably," or "ultimately,") and preserves capitalization & quotes.
 */
export function scrubResidualAiTells(
  text: string,
  dialect: ParaphraserDialect = "en-GB",
): string {
  if (!text) return "";
  let clean = stripInvisibleUnicode(text);

  // Mask direct quotes, URLs, DOIs, and parenthetical citations so they stay 100% verbatim
  const masks: string[] = [];
  const maskToken = (m: string) => {
    masks.push(m);
    return `__PARA_LOCK_${masks.length - 1}__`;
  };
  clean = clean
    .replace(/"[^"\n]{2,200}"|“[^”\n]{2,200}”/g, maskToken)
    .replace(/https?:\/\/[^\s)]+|10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+/g, maskToken);

  // Strip empty sentence-initial throat-clearing and capitalize the real subject
  const emptyLeadRe =
    /(^|(?<=[.?!]\s+|\n\s*))(?:It(?:'s|\s+is)\s+(?:worth\s+noting|important\s+to\s+note|crucial\s+to\s+note|essential\s+to\s+recognize|essential\s+to\s+recognise)\s+that\s+|Needless\s+to\s+say,\s+|In\s+(?:conclusion|summary),\s+it\s+is\s+clear\s+that\s+)([a-z])/gi;
  clean = clean.replace(emptyLeadRe, (_, prefix: string, firstChar: string) => `${prefix}${firstChar.toUpperCase()}`);

  // Strip mid-sentence "it is worth noting that " without injecting "notably,"
  clean = clean.replace(/\b(?:and\s+|while\s+)?it(?:'s|\s+is)\s+(?:worth\s+noting|important\s+to\s+note)\s+that\s+/gi, "");

  // Replace leftover lexical AI tells with natural, low-perplexity-cliché verbs/nouns
  const lexicalFixes: Array<[RegExp, (m: string, ...g: string[]) => string]> = [
    [/\b(delv)(e|es|ed|ing)\s+into\b/gi, (m, _stem, suf) => {
      const map: Record<string, string> = { e: "examine", es: "examines", ed: "examined", ing: "examining" };
      return preserveMatchCase(m, map[suf.toLowerCase()] ?? "examine");
    }],
    [/\b(delv)(e|es|ed|ing)\b/gi, (m, _stem, suf) => {
      const map: Record<string, string> = { e: "dig", es: "digs", ed: "dug", ing: "digging" };
      return preserveMatchCase(m, map[suf.toLowerCase()] ?? "examine");
    }],
    [/\b(?:rich|intricate|complex|multifaceted|vibrant)\s+tapestry\s+of\b/gi, (m) => preserveMatchCase(m, "mix of")],
    [/\btapestry\s+of\b/gi, (m) => preserveMatchCase(m, "range of")],
    [/\bserves?\s+as\s+a\s+testament\s+to\b/gi, (m) =>
      preserveMatchCase(m, /serves/i.test(m) ? "shows" : "show")],
    [/\ba\s+testament\s+to\b/gi, (m) => preserveMatchCase(m, "proof of")],
    [/\b(underscor)(e|es|ed|ing)\b/gi, (m, _stem, suf) => {
      const map: Record<string, string> = { e: "show", es: "shows", ed: "showed", ing: "showing" };
      return preserveMatchCase(m, map[suf.toLowerCase()] ?? "show");
    }],
    [/\b(utiliz|utilis)(e|es|ed|ing)\b/gi, (m, _stem, suf) => {
      const map: Record<string, string> = { e: "use", es: "uses", ed: "used", ing: "using" };
      return preserveMatchCase(m, map[suf.toLowerCase()] ?? "use");
    }],
    [/\bpivotal\b/gi, (m) => preserveMatchCase(m, "decisive")],
    [/\bparamount\b/gi, (m) => preserveMatchCase(m, "essential")],
    [/\bmyriad\s+of\b/gi, (m) => preserveMatchCase(m, "many")],
    [/\bplethora\s+of\b/gi, (m) => preserveMatchCase(m, "many")],
    [/\bin\s+order\s+to\b/gi, (m) => preserveMatchCase(m, "to")],
  ];

  for (const [re, replacer] of lexicalFixes) {
    clean = clean.replace(re, replacer);
  }

  // Enforce requested English dialect consistently in both directions
  for (const [us, gb] of DIALECT_PAIRS_US_TO_GB) {
    const [from, to] = dialect === "en-GB" ? [us, gb] : [gb, us];
    clean = clean.replace(new RegExp(`\\b${from}\\b`, "gi"), (m) => preserveMatchCase(m, to));
  }

  // Restore masked quotes, URLs, and DOIs verbatim
  clean = clean.replace(/__PARA_LOCK_(\d+)__/g, (_, idxStr: string) => masks[Number(idxStr)] ?? "");
  return stripInvisibleUnicode(clean).replace(/ {2,}/g, " ").trim();
}

/**
 * Splits long prose into paragraph-preserving chunks so long essays/papers can
 * be humanized without exceeding model context or losing paragraph fidelity.
 */
export function chunkTextByParagraphs(text: string, maxWordsPerChunk = 850): string[] {
  const paragraphs = text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (paragraphs.length === 0) return [];

  const chunks: string[] = [];
  let current: string[] = [];
  let currentWords = 0;

  for (const para of paragraphs) {
    const pWords = countWords(para);
    if (current.length > 0 && currentWords + pWords > maxWordsPerChunk) {
      chunks.push(current.join("\n\n"));
      current = [para];
      currentWords = pWords;
    } else {
      current.push(para);
      currentWords += pWords;
    }
  }
  if (current.length > 0) {
    chunks.push(current.join("\n\n"));
  }
  return chunks;
}

/**
 * Strips accidental LLM preamble/postamble wrappers if a model replies with
 * "Here is the rewritten text:\n\n..." despite prompt instructions.
 */
export function stripParaphraserWrapper(raw: string): string {
  let out = raw.trim();
  // Remove leading markdown code fences if the model wrapped prose in them
  if (/^```(?:markdown|text|txt)?\s*\n/i.test(out) && /\n```$/.test(out)) {
    out = out.replace(/^```(?:markdown|text|txt)?\s*\n/i, "").replace(/\n```$/, "").trim();
  }
  // Remove common chatty lead-in lines
  const preambleRe = /^(?:here(?:'s| is)\s+(?:the\s+|your\s+)?(?:paraphrased|humanized|rewritten|revised|polished|updated|refined)(?:\s+(?:version|text|draft|passage|paragraph))?[^:\n]*:\s*\n+)/i;
  out = out.replace(preambleRe, "").trim();
  // Remove surrounding quotes if the entire passage was wrapped in double quotes
  if (out.startsWith("\"") && out.endsWith("\"") && out.indexOf("\"", 1) === out.length - 1) {
    out = out.slice(1, -1).trim();
  }
  return out;
}

/**
 * Computes a clean word-level diff between original and humanized prose using
 * LCS over word tokens (bounded for very long texts to stay instant in UI).
 */
export function computeWordDiff(original: string, rewritten: string): WordDiffSegment[] {
  const tokenize = (s: string) => s.match(/\S+|\s+/g) ?? [];
  const a = tokenize(original);
  const b = tokenize(rewritten);

  if (a.length === 0 && b.length === 0) return [];
  if (a.length === 0) return [{ kind: "added", text: rewritten }];
  if (b.length === 0) return [{ kind: "removed", text: original }];

  // Guard against quadratic blow-up on huge drafts: diff paragraph-by-paragraph
  if (a.length * b.length > 350_000) {
    const origParas = original.split(/(\n{2,})/);
    const newParas = rewritten.split(/(\n{2,})/);
    const maxLen = Math.max(origParas.length, newParas.length);
    const merged: WordDiffSegment[] = [];
    for (let i = 0; i < maxLen; i++) {
      const op = origParas[i] ?? "";
      const np = newParas[i] ?? "";
      if (op === np) {
        if (op) merged.push({ kind: "equal", text: op });
      } else if (op.length * np.length <= 200_000) {
        merged.push(...computeWordDiff(op, np));
      } else {
        if (op) merged.push({ kind: "removed", text: op });
        if (np) merged.push({ kind: "added", text: np });
      }
    }
    return coalesceDiff(merged);
  }

  const m = a.length;
  const n = b.length;
  const dp = new Uint32Array((m + 1) * (n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i * (n + 1) + j] = dp[(i + 1) * (n + 1) + (j + 1)] + 1;
      } else {
        const down = dp[(i + 1) * (n + 1) + j];
        const right = dp[i * (n + 1) + (j + 1)];
        dp[i * (n + 1) + j] = down >= right ? down : right;
      }
    }
  }

  const raw: WordDiffSegment[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      raw.push({ kind: "equal", text: a[i] });
      i++;
      j++;
    } else if (dp[(i + 1) * (n + 1) + j] >= dp[i * (n + 1) + (j + 1)]) {
      raw.push({ kind: "removed", text: a[i] });
      i++;
    } else {
      raw.push({ kind: "added", text: b[j] });
      j++;
    }
  }
  while (i < m) raw.push({ kind: "removed", text: a[i++] });
  while (j < n) raw.push({ kind: "added", text: b[j++] });

  return coalesceDiff(raw);
}

function coalesceDiff(segments: WordDiffSegment[]): WordDiffSegment[] {
  const out: WordDiffSegment[] = [];
  for (const seg of segments) {
    if (!seg.text) continue;
    const prev = out[out.length - 1];
    if (prev && prev.kind === seg.kind) {
      prev.text += seg.text;
    } else {
      out.push({ ...seg });
    }
  }
  return out;
}
