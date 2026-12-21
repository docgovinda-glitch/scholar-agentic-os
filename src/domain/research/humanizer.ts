/**
 * Pure Humanizer domain logic — deterministic stylometric diagnostics,
 * citation/number locking, invisible-character scrubbing, paragraph chunking,
 * and word-level diffing.
 *
 * Pure module: zero React, zero I/O, safe for both Node server and browser.
 * Never fabricates AI-detector pass scores — every metric here is directly
 * measured from the text itself.
 */

export type HumanizerTone = "academic" | "natural" | "formal" | "concise" | "conversational";
export type HumanizerStrength = "light" | "balanced" | "deep";
export type HumanizerDialect = "en-GB" | "en-US";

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
  /** Invisible / exotic Unicode spacing characters detected (and scrubbed on output). */
  invisibleCharCount: number;
  /** Protected citations, DOIs, URLs, and numeric expressions found in the text. */
  citations: string[];
  numbers: string[];
}

export interface CitationIntegrityReport {
  totalCitations: number;
  preservedCitations: number;
  missingCitations: string[];
  totalNumbers: number;
  preservedNumbers: number;
  missingNumbers: string[];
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

  // Mechanical LLM transitions
  { phrase: "Furthermore,", regex: /\bFurthermore,/g, category: "transition" },
  { phrase: "Moreover,", regex: /\bMoreover,/g, category: "transition" },
  { phrase: "Additionally,", regex: /\bAdditionally,/g, category: "transition" },
  { phrase: "Consequently,", regex: /\bConsequently,/g, category: "transition" },
  { phrase: "In addition,", regex: /\bIn\s+addition,/gi, category: "transition" },
  { phrase: "In conclusion,", regex: /\bIn\s+conclusion,/gi, category: "transition" },
  { phrase: "Ultimately,", regex: /\bUltimately,/g, category: "transition" },
  { phrase: "Notably,", regex: /\bNotably,/g, category: "transition" },

  // Stock filler / hedging stems
  { phrase: "it is worth noting", regex: /\bit(?:'s|\s+is)\s+worth\s+noting(?:\s+that)?\b/gi, category: "filler" },
  { phrase: "it is important to note", regex: /\bit\s+is\s+important\s+to\s+note(?:\s+that)?\b/gi, category: "filler" },
  { phrase: "serves as a", regex: /\bserves?\s+as\s+a\b/gi, category: "filler" },
  { phrase: "not only ... but also", regex: /\bnot\s+only\b[^.?!]{2,80}\bbut\s+also\b/gi, category: "filler" },
  { phrase: "in summary, it is clear", regex: /\bin\s+(?:conclusion|summary),\s+it\s+is\s+clear\b/gi, category: "filler" },
];

const INVISIBLE_OR_EXOTIC_SPACE_RE = /[\u00A0\u00AD\u2002-\u200D\u202F\u2060\uFEFF]/g;
const ZERO_WIDTH_RE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g;
const EXOTIC_SPACE_RE = /[\u00A0\u2002-\u200A\u202F]/g;

/**
 * Strips zero-width / soft-hyphen characters and normalizes exotic spaces to
 * plain ASCII spaces while preserving NFC Unicode diacritics.
 */
export function stripInvisibleUnicode(text: string): string {
  if (!text) return "";
  return text
    .replace(ZERO_WIDTH_RE, "")
    .replace(EXOTIC_SPACE_RE, " ")
    .normalize("NFC");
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
export function splitSentencesForHumanizer(text: string): SentenceSpan[] {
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

/**
 * Extracts inline citations, DOIs, URLs, and key numerical statistics to lock
 * during rewriting and audit afterward.
 */
export function extractProtectedTokens(text: string): { citations: string[]; numbers: string[] } {
  const citations = new Set<string>();
  const numbers = new Set<string>();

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

  // DOIs and URLs
  const doiUrlRe = /(?:https?:\/\/[^\s)]+|10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)/g;
  for (const m of text.matchAll(doiUrlRe)) {
    citations.add(m[0]);
  }

  // Meaningful quantitative values (percentages, decimals, p-values, currency, 4+ digit counts excluding years inside citations)
  const textWithoutCitations = [...citations].reduce((acc, c) => acc.split(c).join(" "), text);
  const quantRe = /(?:\bp\s*[<>=≤≥]\s*0?\.\d+|\b\d+(?:\.\d+)?%|\$\d+(?:,\d{3})*(?:\.\d+)?[BMK]?|\b\d+\.\d+\b|\b\d{1,3}(?:,\d{3})+\b)/gi;
  for (const m of textWithoutCitations.matchAll(quantRe)) {
    numbers.add(m[0].trim());
  }

  return {
    citations: [...citations],
    numbers: [...numbers],
  };
}

/**
 * Verifies how many locked citations and numeric values survived rewriting.
 */
export function auditPreservedTokens(original: string, rewritten: string): CitationIntegrityReport {
  const orig = extractProtectedTokens(original);
  const normRewritten = rewritten.replace(/\s+/g, " ");

  const missingCitations = orig.citations.filter((c) => {
    const normC = c.replace(/\s+/g, " ");
    return !normRewritten.includes(normC);
  });

  const missingNumbers = orig.numbers.filter((num) => {
    const normNum = num.replace(/\s+/g, " ").toLowerCase();
    return !normRewritten.toLowerCase().includes(normNum);
  });

  return {
    totalCitations: orig.citations.length,
    preservedCitations: orig.citations.length - missingCitations.length,
    missingCitations,
    totalNumbers: orig.numbers.length,
    preservedNumbers: orig.numbers.length - missingNumbers.length,
    missingNumbers,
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

  const sentences = splitSentencesForHumanizer(clean);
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
  const stockStarterRe = /^(?:furthermore|moreover|additionally|consequently|therefore|however|notably|ultimately|overall|in\s+addition|in\s+conclusion|as\s+a\s+result)\b/i;
  let repetitiveOpeners = 0;
  let prevStem = "";
  let prevWasStock = false;
  for (const s of sentences) {
    const openerWords = s.text
      .toLowerCase()
      .replace(/^["'(\[\s]+/, "")
      .split(/\s+/)
      .slice(0, 2)
      .join(" ");
    const isStock = stockStarterRe.test(s.text.trim());
    if ((openerWords && openerWords === prevStem) || (isStock && prevWasStock)) {
      repetitiveOpeners++;
    }
    prevStem = openerWords;
    prevWasStock = isStock;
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
    citations: protectedTokens.citations,
    numbers: protectedTokens.numbers,
  };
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
export function stripHumanizerWrapper(raw: string): string {
  let out = raw.trim();
  // Remove leading markdown code fences if the model wrapped prose in them
  if (/^```(?:markdown|text|txt)?\s*\n/i.test(out) && /\n```$/.test(out)) {
    out = out.replace(/^```(?:markdown|text|txt)?\s*\n/i, "").replace(/\n```$/, "").trim();
  }
  // Remove common chatty lead-in lines
  const preambleRe = /^(?:here(?:'s| is)\s+(?:the\s+|your\s+)?(?:humanized|rewritten|revised|polished|updated|refined)(?:\s+(?:version|text|draft|passage|paragraph))?[^:\n]*:\s*\n+)/i;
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
