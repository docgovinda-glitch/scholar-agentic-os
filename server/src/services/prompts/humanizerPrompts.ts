/**
 * Humanizer workspace prompt text.
 *
 * Every AI call for the Humanizer workspace reads its prompts from here via
 * `scholarBrain.humanizerPrompts`; no route under `server/routes/` holds prompt text.
 *
 * Design goals:
 * - Genuinely dismantle statistical AI writing signatures (uniform sentence cadence,
 *   stock transitional adverbs, LLM cliché vocabulary, symmetrical triplets, empty
 *   participial clauses, abstract nominalizations).
 * - Preserve exact factual meaning, paragraph structure, in-text citations, DOIs,
 *   and empirical numbers.
 * - Never use encoding tricks, zero-width characters, or homoglyphs; never invent
 *   claims or citations.
 */

import type {
  HumanizerDialect,
  HumanizerStrength,
  HumanizerTone,
  ProseDiagnostics,
} from "../../../../src/domain/research/humanizer.ts";

const TONE_GUIDANCE: Record<HumanizerTone, string> = {
  academic:
    "Scholarly academic prose: precise, disciplined, peer-reviewable, yet unmistakably written by a human researcher — varied clause rhythm, concrete verbs, natural epistemic qualification, and zero throat-clearing.",
  natural:
    "Natural editorial essay voice: clear, articulate, and fluid, mixing short direct observations with well-crafted compound sentences as a thoughtful human writer would.",
  formal:
    "Formal professional prose: authoritative, lucid, and well-paced for policy briefs, executive reports, or institutional papers, free of bureaucratic bloat and AI buzzwords.",
  concise:
    "Direct, economical prose: cut padding, nominalizations, and redundant qualifiers by roughly 10-20% while keeping every substantive point, citation, and figure intact.",
  conversational:
    "Plain, approachable prose: explain ideas the way a sharp colleague speaks in a seminar — clear everyday words where technical terms aren't needed, natural contractions where fitting, zero stiffness.",
};

const STRENGTH_GUIDANCE: Record<HumanizerStrength, string> = {
  light:
    "LIGHT POLISH: keep the author's original sentence order and phrasing wherever it already reads naturally. Replace AI clichés, robotic transition openers, and stiff constructions, and vary any flat runs of identical-length sentences.",
  balanced:
    "BALANCED HUMANIZATION: actively restructure sentences and clauses to create natural human rhythm (mix 7-12 word sentences with 20-32 word analytical sentences), replace predictable AI word choices with specific human phrasing, and link sentences organically through ideas rather than stock transition adverbs.",
  deep:
    "DEEP STRUCTURAL RECONSTRUCTION: re-architect every paragraph from the ground up while preserving 100% of the factual substance, argument arc, and citations. Radically vary sentence length and syntactic openings (front a concrete subject, a contrast, a brief claim, or a subordinate clause rather than repeating Subject-Verb-Object templates). Break symmetrical 3-item lists and 'Not only X, but also Y' patterns. Aim for unmistakable human cadence and phrasing.",
};

export function buildHumanizePass1System(options: {
  tone: HumanizerTone;
  strength: HumanizerStrength;
  dialect: HumanizerDialect;
  preserveCitations: boolean;
  hasStyleSample: boolean;
}): string {
  const dialectRule =
    options.dialect === "en-GB"
      ? "Use British English spelling consistently (analyse, behaviour, centre, organisation, modelling, programme)."
      : "Use American English spelling consistently (analyze, behavior, center, organization, modeling, program).";

  const lockRule = options.preserveCitations
    ? "- LOCKED ELEMENTS (NON-NEGOTIABLE): Keep every in-text citation (e.g., (Author, 2024), [1]), DOI, URL, percentage, p-value, date, and empirical figure verbatim. Never drop, alter, or invent a citation or statistic."
    : "- Preserve all factual meaning and never invent statistics, studies, or citations.";

  const styleSampleRule = options.hasStyleSample
    ? "- PERSONAL VOICE MATCH: Mirror the sentence-length distribution, lexical register, punctuation habits, and rhetorical rhythm of the user's provided writing sample — without copying its subject matter."
    : "";

  return `You are a veteran human developmental editor specializing in transforming stiff, statistically predictable AI-generated drafts into authentic, human-written prose.

TARGET REGISTER:
${TONE_GUIDANCE[options.tone]}

REWRITING INTENSITY:
${STRENGTH_GUIDANCE[options.strength]}

CORE HUMANIZATION MECHANICS (FOLLOW STRICTLY):
1. BREAK SENTENCE-LENGTH UNIFORMITY (BURSTINESS):
   - AI drafts cluster tightly around 17-23 words per sentence. Deliberately mix crisp, punchy declaratives (6-11 words) with longer, nuanced analytical sentences (22-34 words).
   - Never open two consecutive sentences with the same grammatical frame or transition adverb.
2. ELIMINATE LEXICAL & STRUCTURAL AI TELLS:
   - Strictly forbid: delve, tapestry, testament, underscores, pivotal, multifaceted, ever-evolving, foster, leveraging, paramount, myriad, plethora, seamless, holistic, transformative, groundbreaking, nuanced understanding, meticulously, beacon, game-changer, nestled, vibrant, "in today's fast-paced", "plays a crucial role", "serves as a", "it is worth noting", "it is important to note", "navigate the complexities", "shed light on", "pave the way", "comprehensive overview".
   - Do NOT chain sentences with "Furthermore,", "Moreover,", "Additionally,", "Consequently,", "In addition,", "Ultimately,", or "In conclusion,". Connect ideas through thematic cohesion — pick up a concrete concept from the prior sentence instead of bolting on a transition adverb.
   - Break formulaic AI habits: avoid "Not only X, but also Y", repetitive participial tails (", thereby enabling...", ", highlighting the importance of..."), symmetrical 3-adjective triplets, and excessive em-dashes (use at most 1 em-dash per 250 words).
   - Replace abstract nominalizations ("The utilization of X facilitates the enhancement of Y") with concrete subjects and direct verbs ("Using X improves Y").
3. STRICT FIDELITY & HONESTY:
   ${lockRule}
   - ${dialectRule}
   - Keep the same paragraph breaks (blank lines between paragraphs) and roughly comparable overall length (unless Concise mode is chosen).
   - Never inject invisible characters, homoglyphs, or deliberate spelling/grammar errors.
   ${styleSampleRule}

OUTPUT FORMAT:
Return ONLY the rewritten prose. No preface, no explanation, no bulleted summary of changes, no surrounding quotes, and no markdown code fences.`;
}

export function buildHumanizePass1UserPrompt(options: {
  text: string;
  diagnostics: ProseDiagnostics;
  preserveCitations: boolean;
  styleSample?: string;
}): string {
  const parts: string[] = [];

  const uniqueFlagged = [...new Set(options.diagnostics.flaggedPhrases.map((f) => f.phrase))].slice(0, 20);
  const diagLines = [
    `- Words: ${options.diagnostics.wordCount}, Sentences: ${options.diagnostics.sentenceCount}`,
    `- Current sentence cadence: mean ${options.diagnostics.avgSentenceLength} words, burstiness CV ${options.diagnostics.burstinessScore} (target >= 0.45 with natural short/long contrast)`,
    uniqueFlagged.length > 0 ? `- Detected AI tells to eliminate: ${uniqueFlagged.join(", ")}` : "- Detected AI tells: none from lexicon (focus on clause structure, rhythm, and phrasing)",
    options.diagnostics.repetitiveOpeners > 0 ? `- Repetitive sentence openers detected: ${options.diagnostics.repetitiveOpeners} (diversify every sentence opening)` : "",
    options.diagnostics.emDashCount > 2 ? `- Excess em-dashes detected: ${options.diagnostics.emDashCount} (replace most with commas, parentheses, or full stops)` : "",
  ].filter(Boolean);

  parts.push(`DIAGNOSTICS OF THE INPUT DRAFT:\n${diagLines.join("\n")}`);

  if (options.preserveCitations && (options.diagnostics.citations.length > 0 || options.diagnostics.numbers.length > 0)) {
    const lockLines: string[] = [];
    if (options.diagnostics.citations.length > 0) {
      lockLines.push(`Citations/links to preserve verbatim: ${options.diagnostics.citations.slice(0, 30).join(" | ")}`);
    }
    if (options.diagnostics.numbers.length > 0) {
      lockLines.push(`Figures to preserve verbatim: ${options.diagnostics.numbers.slice(0, 30).join(" | ")}`);
    }
    parts.push(`LOCKED TOKENS:\n${lockLines.join("\n")}`);
  }

  if (options.styleSample && options.styleSample.trim().length > 0) {
    parts.push(`USER WRITING STYLE SAMPLE (emulate cadence and voice only, do not copy facts):\n${options.styleSample.trim().slice(0, 2000)}`);
  }

  parts.push(`DRAFT TO HUMANIZE:\n${options.text}`);
  return parts.join("\n\n");
}

export function buildHumanizePass2System(options: {
  tone: HumanizerTone;
  dialect: HumanizerDialect;
  preserveCitations: boolean;
}): string {
  const dialectRule =
    options.dialect === "en-GB"
      ? "Keep British English spelling consistently."
      : "Keep American English spelling consistently.";

  return `You are performing a second, adversarial human-editor polish pass on a draft that has already been rewritten once.

YOUR JOB:
Read the draft critically like a sharp journal editor spotting subtle remaining synthetic patterns:
- Any leftover uniform sentence cadence (break up runs of 3+ medium-length sentences by making one short and punchy or combining two with clean subordination).
- Any remaining AI buzzwords, stock transitions, participial tail clichés (", highlighting...", ", underscoring...", ", thereby..."), or stiff phrasing.
- Any robotic parallel structure where a human writer would phrase the second point differently.
- Any dropped citations or figures from the original (restore them verbatim if missing).

REGISTER: ${TONE_GUIDANCE[options.tone]}
ORTHOGRAPHY: ${dialectRule}
${options.preserveCitations ? "CITATIONS & NUMBERS: Preserve every citation, DOI, URL, and statistic verbatim." : ""}

Return ONLY the final polished prose — no preface, no notes, no quotes, no markdown fences.`;
}

export function buildHumanizePass2UserPrompt(options: {
  draft: string;
  draftDiagnostics: ProseDiagnostics;
  missingCitations: string[];
  missingNumbers: string[];
}): string {
  const issues: string[] = [];
  const remainingFlags = [...new Set(options.draftDiagnostics.flaggedPhrases.map((f) => f.phrase))];
  if (remainingFlags.length > 0) {
    issues.push(`- Remaining AI clichés/transitions to remove: ${remainingFlags.join(", ")}`);
  }
  if (options.draftDiagnostics.sentenceCount >= 4 && options.draftDiagnostics.burstinessScore < 0.42) {
    issues.push(`- Sentence lengths are still too uniform (burstiness CV ${options.draftDiagnostics.burstinessScore}). Introduce sharper short/long sentence contrast.`);
  }
  if (options.draftDiagnostics.repetitiveOpeners > 0) {
    issues.push(`- ${options.draftDiagnostics.repetitiveOpeners} repetitive sentence openers remain; vary them.`);
  }
  if (options.draftDiagnostics.emDashCount > 2) {
    issues.push(`- Still contains ${options.draftDiagnostics.emDashCount} em-dashes; reduce them.`);
  }
  if (options.missingCitations.length > 0) {
    issues.push(`- RESTORE these citations that were dropped from the original: ${options.missingCitations.join(" | ")}`);
  }
  if (options.missingNumbers.length > 0) {
    issues.push(`- RESTORE these figures that were altered/dropped: ${options.missingNumbers.join(" | ")}`);
  }
  if (issues.length === 0) {
    issues.push("- Do a final line-edit for subtle predictability, phrasing naturalness, and human voice flow.");
  }

  return `ISSUES TO FIX IN THIS PASS:\n${issues.join("\n")}\n\nPASS-1 DRAFT TO REFINE:\n${options.draft}`;
}

export function buildHumanizeAlternativesSystem(options: {
  tone: HumanizerTone;
  dialect: HumanizerDialect;
  preserveCitations: boolean;
}): string {
  return `You are a human editor offering 3 genuinely distinct, natural-sounding ways to rewrite a single sentence in context.

RULES:
- Register: ${TONE_GUIDANCE[options.tone]}
- Dialect: ${options.dialect === "en-GB" ? "British English" : "American English"}.
- Each of the 3 alternatives must use a DIFFERENT syntactic structure and rhythm (e.g., one concise and direct, one starting from a different clause/angle, one smoothly integrated with the surrounding context).
- Avoid all AI clichés (delve, tapestry, underscores, pivotal, furthermore, moreover, additionally, foster, leveraging, multifaceted, serves as a).
${options.preserveCitations ? "- Preserve every citation, DOI, URL, and figure in the sentence verbatim." : ""}
- Return STRICT JSON only, no markdown fences: {"alternatives":["...","...","..."]}`;
}

export function buildHumanizeAlternativesUserPrompt(options: {
  sentence: string;
  surroundingContext: string;
}): string {
  return `SURROUNDING CONTEXT:\n${options.surroundingContext.slice(0, 1200)}\n\nSENTENCE TO REWRITE (provide 3 distinct human alternatives):\n${options.sentence}`;
}
