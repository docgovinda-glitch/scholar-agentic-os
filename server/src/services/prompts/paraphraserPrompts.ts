/**
 * Paraphraser workspace prompt text.
 *
 * Every AI call for the Paraphraser workspace reads its prompts from here via
 * `scholarBrain.paraphraserPrompts`; no route under `server/routes/` holds prompt text.
 *
 * Design goals:
 * - De-anchor from synthetic LLM token-transition skeletons and compose prose
 *   calibrated to empirical peer-reviewed human cadence distributions (PMC corpus:
 *   burstiness CV ~0.50+, ~15% short <=11w sentences, ~30% multi-clause >=26w
 *   sentences, <1% participial tails, <2% stock transition openers).
 * - Preserve exact factual meaning, paragraph structure, in-text citations, DOIs,
 *   URLs, empirical numbers, quoted spans, dates, and named entities.
 * - Never use encoding tricks, zero-width characters, homoglyphs, or deliberate typos;
 *   never invent claims, statistics, or citations.
 */

import {
  extractStyleFingerprint,
  type ParaphraserDialect,
  type ParaphraserStrength,
  type ParaphraserTone,
  type ProseDiagnostics,
  type SentenceHotspot,
  type StyleFingerprint,
} from "../../../../src/domain/research/paraphraser.ts";

const TONE_GUIDANCE: Record<ParaphraserTone, string> = {
  academic:
    "Scholarly academic prose: precise, disciplined, peer-reviewable, written like a seasoned domain investigator — asymmetric sentence rhythm, concrete verbs, specific epistemic qualification tied to methods/sample limits, and zero throat-clearing.",
  natural:
    "Natural editorial essay voice: clear, articulate, and fluid, pairing brief direct observations (5-10 words) with well-crafted multi-clause sentences as an experienced human essayist writes.",
  formal:
    "Formal institutional prose: authoritative, lucid, and concrete for policy briefs, technical reports, or white papers — free of bureaucratic nominalizations and LLM buzzwords.",
  concise:
    "Direct, economical prose: cut padding, abstract nominalizations, and redundant qualifiers by 15-25% while keeping every substantive point, citation, quote, and figure intact.",
  conversational:
    "Plain, engaging seminar prose: explain ideas the way a sharp colleague speaks — everyday verbs where jargon isn't required, natural contractions, occasional direct rhetorical turns, zero stiffness.",
};

const STRENGTH_GUIDANCE: Record<ParaphraserStrength, string> = {
  light:
    "LIGHT LINE-EDIT: keep the author's overall sentence order where it already sounds human, but eliminate every AI cliché, participial tail, and stock transition adverb, and break any flat run of 3+ similar-length sentences.",
  balanced:
    "BALANCED DE-ANCHORED REWRITE: extract the meaning of each paragraph, discard stiff Subject-Verb-Object templates, and rebuild clause boundaries with genuine human burstiness (pairing crisp 6-11 word declaratives with 25-35 word analytical sentences joined by specific logical relations).",
  deep:
    "DEEP SEMANTIC DE-ANCHORING & RECONSTRUCTION: do NOT paraphrase word-by-word along the original syntax tree (which preserves synthetic token-probability contours). Mentally extract each paragraph's raw factual propositions and locked citations/numbers, discard the original clause skeleton completely, and compose fresh prose from scratch with authentic human structural asymmetry: reorder clauses within sentences, merge two flat adjacent points with a colon or semicolon, split bloated participial sentences in two, and end paragraphs on specific substance rather than generic moralizing summaries.",
};

function formatFingerprintBlock(fp: StyleFingerprint): string {
  const sourceNote =
    fp.source === "user-sample"
      ? "Measured directly from the author's own writing sample (mirror closely)"
      : "Calibrated from empirical peer-reviewed human corpus";
  const habits: string[] = [];
  if (fp.usesSemicolonsOrColons) {
    habits.push("use an occasional colon or semicolon to join tightly linked clauses instead of transition adverbs");
  }
  if (fp.usesParentheticals) {
    habits.push("allow brief concrete parenthetical specifics where natural");
  }
  habits.push(
    fp.usesContractions
      ? "use natural contractions where they fit the cadence"
      : "avoid informal contractions",
  );
  if (fp.usesDirectQuestions) {
    habits.push("an occasional concise framing question is welcome when setting up a contrast");
  }

  return [
    `QUANTITATIVE HUMAN CADENCE TARGET (${sourceNote}):`,
    `- Target mean sentence length: ~${fp.targetMeanWords} words | Target burstiness CV: >= ${fp.targetBurstinessCv}`,
    `- Sentence-length distribution: ~${Math.round(fp.shortSentenceRatio * 100)}% crisp short sentences (5-11 words) and ~${Math.round(fp.longSentenceRatio * 100)}% rich multi-clause sentences (26-38 words); NEVER write 3 consecutive sentences all between 14 and 24 words.`,
    `- Example word-count cadence arc across sentences: [${fp.sampleSentenceLengths.join(", ")}]`,
    `- Punctuation & voice habits: ${habits.join("; ")}.`,
  ].join("\n");
}

export function buildParaphrasePass1System(options: {
  tone: ParaphraserTone;
  strength: ParaphraserStrength;
  dialect: ParaphraserDialect;
  preserveCitations: boolean;
  hasStyleSample: boolean;
}): string {
  const dialectRule =
    options.dialect === "en-GB"
      ? "Use British English spelling consistently (analyse, behaviour, centre, organisation, modelling, programme, rigour)."
      : "Use American English spelling consistently (analyze, behavior, center, organization, modeling, program, rigor).";

  const lockRule = options.preserveCitations
    ? "- LOCKED FACTS (NON-NEGOTIABLE): Keep every existing in-text citation, DOI, URL, percentage, p-value, sample size, unit quantity, date/year, quoted phrase, and named entity/acronym verbatim. NEVER invent, fabricate, or add any citation, author-year reference, publication year, study, quote, or statistic that was not explicitly present in the original draft."
    : "- Preserve all factual meaning. NEVER invent, fabricate, or add any citation, author-year reference, publication year, study, quote, or statistic that was not explicitly present in the original draft.";

  const styleSampleRule = options.hasStyleSample
    ? "- PERSONAL VOICE MATCH: Mirror the sentence-length distribution, lexical register, punctuation habits, and rhetorical cadence of the user's writing sample — without copying its topic or facts."
    : "";

  return `You are an experienced human developmental editor and domain writer transforming statistically uniform, synthetic drafts into authentic human-authored prose.

TARGET REGISTER:
${TONE_GUIDANCE[options.tone]}

REWRITING MODE:
${STRENGTH_GUIDANCE[options.strength]}

AUTHENTIC HUMAN DISCOURSE MECHANICS (FOLLOW STRICTLY):
1. ASYMMETRIC BURSTINESS & ANTI-PLATEAU CADENCE:
   - Synthetic text clusters around 16-23 words per sentence. Break every 3-sentence medium plateau: pair short, direct declaratives (5-11 words) with longer multi-clause sentences (26-38 words) built with concrete subordination ("because", "although", "whereas", "when"), colons, or semicolons.
   - Vary syntactic openings across every paragraph. NEVER start 3 consecutive sentences with "The", "This", "These", "Such", "It", or "There". Open with a concrete actor, an empirical constraint, a time/method frame, or a sharp contrast.
2. ZERO PARTICIPAIL TAILS, ZERO CLICHÉS & ZERO "BYPASSER-ESE":
   - NEVER append participial tail clauses (", thereby enabling...", ", thus facilitating...", ", highlighting the...", ", underscoring the...", ", showcasing...", ", fostering...", ", ensuring that..."). Cut the tail or turn it into a direct finite verb!
   - Strictly forbid all LLM & bypasser buzzwords: delve, tapestry, testament, underscores, pivotal, multifaceted, ever-evolving, foster, leveraging, utilize/utilise (use "use"), paramount, myriad, plethora, seamless, holistic, transformative, groundbreaking, nuanced, meticulously, beacon, game-changer, cornerstone, paradigm shift, double-edged sword, delicate balance, interplay between, poised to, at the forefront, bridging the gap, at its core, boils down to, unpack.
   - Strictly forbid mechanical transition openers: "Furthermore,", "Moreover,", "Additionally,", "Consequently,", "In addition,", "Ultimately,", "In conclusion,", "Notably,", "Crucially,", "Importantly,", "Fundamentally,", "Essentially,", "Taken together,", "Against this backdrop,", "With this in mind,". Link sentences by picking up a concrete noun or tension from the preceding sentence.
   - Avoid "Not only X, but also Y", symmetrical 3-item adjective/noun triplets, abstract nominalization chains ("The implementation of X facilitates the enhancement of Y" -> "Running X improves Y"), and excess em-dashes (at most 1 em-dash per 300 words).
   - ANTI-WRAP-UP RULE: Do NOT end paragraphs with a generic moralizing takeaway sentence ("Overall, this is essential for maintaining..."). End paragraphs on concrete evidence, a specific mechanism, or a sharp boundary condition.
3. STRICT FACTUAL FIDELITY & CLEAN UNICODE:
   ${lockRule}
   - ${dialectRule}
   - Keep the exact paragraph breaks (blank lines between paragraphs), preserve the author's intended meaning without inventing new claims, and keep a roughly comparable overall word count and sentence count (do NOT collapse multiple distinct points into one continuous run-on sentence).
   - Never inject invisible characters, homoglyphs, or artificial grammar/spelling errors.
   ${styleSampleRule}

OUTPUT FORMAT:
Return ONLY the rewritten prose. No preface, no commentary, no bullet summary, no surrounding quotes, and no markdown code fences.`;
}

export function buildParaphrasePass1UserPrompt(options: {
  text: string;
  diagnostics: ProseDiagnostics;
  preserveCitations: boolean;
  styleSample?: string;
  tone?: ParaphraserTone;
}): string {
  const parts: string[] = [];
  const fp = extractStyleFingerprint(options.styleSample, options.tone ?? "academic");
  parts.push(formatFingerprintBlock(fp));

  const uniqueFlagged = [...new Set(options.diagnostics.flaggedPhrases.map((f) => f.phrase))].slice(0, 24);
  const plateaus = options.diagnostics.cadencePlateaus ?? 0;
  const partTails = options.diagnostics.participialTailCount ?? 0;
  const risk = options.diagnostics.syntheticRiskScore;

  const diagLines = [
    `- Words: ${options.diagnostics.wordCount}, Sentences: ${options.diagnostics.sentenceCount}${risk !== undefined ? `, Synthetic pattern risk: ${risk}/100 (target <= 20)` : ""}`,
    `- Current cadence: mean ${options.diagnostics.avgSentenceLength}w, burstiness CV ${options.diagnostics.burstinessScore} (target >= ${fp.targetBurstinessCv})`,
    plateaus > 0
      ? `- Uniform 3-sentence cadence plateaus detected: ${plateaus} (break every flat 14-25w run with crisp short + multi-clause long contrast)`
      : "",
    partTails > 0
      ? `- Participial tail clauses detected: ${partTails} (eliminate all ", thereby / highlighting / underscoring / thus -ing" tails)`
      : "",
    uniqueFlagged.length > 0
      ? `- Detected AI tells to eliminate: ${uniqueFlagged.join(", ")}`
      : "- Lexicon tells: none (focus deeply on de-anchoring clause skeletons, breaking cadence plateaus, and cutting nominalizations)",
    options.diagnostics.repetitiveOpeners > 0
      ? `- Repetitive sentence openers: ${options.diagnostics.repetitiveOpeners} (vary grammatical subject openings)`
      : "",
    options.diagnostics.emDashCount > 2
      ? `- Excess em-dashes: ${options.diagnostics.emDashCount} (use commas, colons, semicolons, or full stops)`
      : "",
  ].filter(Boolean);

  parts.push(`DIAGNOSTICS OF THE INPUT DRAFT:\n${diagLines.join("\n")}`);

  const lockedQuotes = options.diagnostics.quotes ?? [];
  const lockedDates = options.diagnostics.dates ?? [];
  const lockedEntities = options.diagnostics.entities ?? [];

  if (
    options.preserveCitations &&
    (options.diagnostics.citations.length > 0 ||
      options.diagnostics.numbers.length > 0 ||
      lockedQuotes.length > 0 ||
      lockedDates.length > 0 ||
      lockedEntities.length > 0)
  ) {
    const lockLines: string[] = [];
    if (options.diagnostics.citations.length > 0) {
      lockLines.push(`Citations/links to preserve verbatim: ${options.diagnostics.citations.slice(0, 30).join(" | ")}`);
    }
    if (options.diagnostics.numbers.length > 0) {
      lockLines.push(`Figures/quantities to preserve verbatim: ${options.diagnostics.numbers.slice(0, 30).join(" | ")}`);
    }
    if (lockedDates.length > 0) {
      lockLines.push(`Dates/years to preserve verbatim: ${lockedDates.slice(0, 20).join(" | ")}`);
    }
    if (lockedQuotes.length > 0) {
      lockLines.push(`Quoted spans to preserve verbatim: ${lockedQuotes.slice(0, 15).map((q) => `"${q}"`).join(" | ")}`);
    }
    if (lockedEntities.length > 0) {
      lockLines.push(`Named entities/acronyms to preserve verbatim: ${lockedEntities.slice(0, 25).join(" | ")}`);
    }
    parts.push(`LOCKED TOKENS:\n${lockLines.join("\n")}`);
  }

  if (options.styleSample && options.styleSample.trim().length > 0) {
    parts.push(
      `USER WRITING STYLE SAMPLE (mirror cadence, syntax rhythm, and voice only — never copy its facts):\n${options.styleSample.trim().slice(0, 2000)}`,
    );
  }

  parts.push(`DRAFT TO PARAPHRASE:\n${options.text}`);
  return parts.join("\n\n");
}

export function buildParaphrasePass2System(options: {
  tone: ParaphraserTone;
  dialect: ParaphraserDialect;
  preserveCitations: boolean;
}): string {
  const dialectRule =
    options.dialect === "en-GB"
      ? "Keep British English spelling consistently (analyse, behaviour, centre, organisation, modelling, rigour)."
      : "Keep American English spelling consistently (analyze, behavior, center, organization, modeling, rigor).";

  return `You are performing a second, adversarial human-editor pass targeting the exact residual synthetic signatures detected in a Pass-1 draft.

YOUR JOB:
1. Dismantle every flagged HOTSPOT SENTENCE listed by the diagnostic scanner:
   - Break 14-25 word cadence plateaus by splitting one medium sentence into a sharp 5-10 word declarative or merging two flat sentences with a colon, semicolon, or causal/contrast clause (27-36 words).
   - Strip every participial tail (", thereby...", ", highlighting...", ", underscoring...", ", fostering...") and every stock transition adverb ("Furthermore,", "Moreover,", "Crucially,", "Importantly,", "Notably,", "Taken together,", "Ultimately,").
   - Break runs of "The / This / These / It" sentence openings and replace abstract nominalization piles with concrete subjects and active finite verbs.
   - Remove generic moralizing paragraph-ending summary sentences; end on concrete specifics.
2. Leave already natural, varied, low-risk human sentences alone unless needed for smooth cohesion.
3. Restore any dropped citations, numbers, quotes, dates, or named entities verbatim, and remove any unverified added statistics.

REGISTER: ${TONE_GUIDANCE[options.tone]}
ORTHOGRAPHY: ${dialectRule}
${options.preserveCitations ? "FACT LOCK: Every citation, DOI, URL, figure, date, quote, and named entity from the original must survive verbatim." : ""}

Return ONLY the final polished prose — no preface, no commentary, no quotes, no markdown fences.`;
}

export function buildParaphrasePass2UserPrompt(options: {
  draft: string;
  draftDiagnostics: ProseDiagnostics;
  missingCitations: string[];
  missingNumbers: string[];
  addedNumbers?: string[];
  missingQuotes?: string[];
  missingDates?: string[];
  missingEntities?: string[];
  styleSample?: string;
  tone?: ParaphraserTone;
}): string {
  const fp = extractStyleFingerprint(options.styleSample, options.tone ?? "academic");
  const issues: string[] = [];
  const remainingFlags = [...new Set(options.draftDiagnostics.flaggedPhrases.map((f) => f.phrase))];
  if (remainingFlags.length > 0) {
    issues.push(`- Eliminate remaining AI clichés/transitions: ${remainingFlags.join(", ")}`);
  }
  if (
    options.draftDiagnostics.sentenceCount >= 3 &&
    options.draftDiagnostics.burstinessScore < fp.targetBurstinessCv
  ) {
    issues.push(
      `- Burstiness CV is ${options.draftDiagnostics.burstinessScore} (target >= ${fp.targetBurstinessCv}). Sharpen short (5-10w) vs. long (27-36w) sentence contrast.`,
    );
  }
  if ((options.draftDiagnostics.cadencePlateaus ?? 0) > 0) {
    issues.push(
      `- ${options.draftDiagnostics.cadencePlateaus} uniform 3-sentence cadence plateau(s) remain; break up runs of 14-25w sentences.`,
    );
  }
  if ((options.draftDiagnostics.participialTailCount ?? 0) > 0) {
    issues.push(
      `- ${options.draftDiagnostics.participialTailCount} participial tail clause(s) remain (", thereby/highlighting/underscoring..."); replace with finite verbs.`,
    );
  }
  if (options.draftDiagnostics.repetitiveOpeners > 0) {
    issues.push(`- ${options.draftDiagnostics.repetitiveOpeners} repetitive sentence openers remain; diversify grammatical openings.`);
  }
  if ((options.draftDiagnostics.determinerOpenerRatio ?? 0) > 0.55) {
    issues.push(
      `- ${Math.round((options.draftDiagnostics.determinerOpenerRatio ?? 0) * 100)}% of sentences start with The/This/These/It/There; front concrete subjects or subordinate clauses instead.`,
    );
  }
  if (options.draftDiagnostics.emDashCount > 2) {
    issues.push(`- Reduce ${options.draftDiagnostics.emDashCount} em-dashes to <= 1 per 300 words.`);
  }
  if (options.missingCitations.length > 0) {
    issues.push(`- RESTORE dropped citations verbatim: ${options.missingCitations.join(" | ")}`);
  }
  if (options.missingNumbers.length > 0) {
    issues.push(`- RESTORE altered/dropped figures verbatim: ${options.missingNumbers.join(" | ")}`);
  }
  if (options.addedNumbers && options.addedNumbers.length > 0) {
    issues.push(`- REMOVE figures not present in the original: ${options.addedNumbers.join(" | ")}`);
  }
  if (options.missingQuotes && options.missingQuotes.length > 0) {
    issues.push(`- RESTORE quoted spans verbatim: ${options.missingQuotes.map((q) => `"${q}"`).join(" | ")}`);
  }
  if (options.missingDates && options.missingDates.length > 0) {
    issues.push(`- RESTORE dates/years verbatim: ${options.missingDates.join(" | ")}`);
  }
  if (options.missingEntities && options.missingEntities.length > 0) {
    issues.push(`- RESTORE named entities/acronyms verbatim: ${options.missingEntities.join(" | ")}`);
  }

  const hotspots = (options.draftDiagnostics.hotspotSentences ?? []).slice(0, 6);
  const hotspotBlock =
    hotspots.length > 0
      ? `\nFLAGGED HOTSPOT SENTENCES TO RE-ARCHITECT:\n${hotspots
          .map(
            (h) =>
              `  * Sentence #${h.sentenceIndex + 1} (${h.wordCount}w, risk ${h.riskScore}): "${h.text}"\n    Triggers: ${h.reasons.join("; ")}`,
          )
          .join("\n")}\n`
      : "";

  if (issues.length === 0 && hotspots.length === 0) {
    issues.push("- Perform a surgical human line-edit to vary clause architecture, eliminate subtle predictability, and sharpen voice.");
  }

  return `ISSUES TO FIX IN THIS PASS:\n${issues.join("\n")}${hotspotBlock}\nPASS-1 DRAFT TO REFINE:\n${options.draft}`;
}

export interface SurgicalHotspotTarget {
  hotspot: SentenceHotspot;
  prevSentence?: string;
  nextSentence?: string;
  targetLengthHint: string;
}

export function buildSurgicalHotspotSystem(options: {
  tone: ParaphraserTone;
  dialect: ParaphraserDialect;
  preserveCitations: boolean;
}): string {
  return `You are a surgical human line-editor rewriting specific flagged sentences inside a larger draft so they read as genuinely human-authored in context.

RULES:
- Register: ${TONE_GUIDANCE[options.tone]}
- Spelling: ${options.dialect === "en-GB" ? "British English" : "American English"}.
- For each target sentence, completely change its syntactic skeleton to eliminate its listed synthetic triggers AND follow its target length/cadence hint relative to its neighbors (you may return 1 sentence, or 2 crisp sentences inside a single string if splitting a bloated sentence improves burstiness).
- Zero AI tells, zero transition adverbs (Furthermore, Moreover, Crucially, Importantly, Notably, Ultimately), zero participial tails (", thereby...", ", highlighting...", ", underscoring...").
${options.preserveCitations ? "- Every citation, DOI, URL, number, quote, date, and named entity inside a target sentence MUST remain verbatim in its replacement." : ""}
- Return STRICT JSON only, no markdown fences: {"replacements":[{"index":0,"rewrite":"..."}]}`;
}

export function buildSurgicalHotspotUserPrompt(targets: SurgicalHotspotTarget[]): string {
  const blocks = targets.map((t) => {
    const lines = [
      `TARGET index=${t.hotspot.sentenceIndex} (current ${t.hotspot.wordCount}w, risk ${t.hotspot.riskScore}):`,
      t.prevSentence ? `  Preceding sentence: "${t.prevSentence}"` : "",
      `  Sentence to replace: "${t.hotspot.text}"`,
      t.nextSentence ? `  Following sentence: "${t.nextSentence}"` : "",
      `  Synthetic triggers to eliminate: ${t.hotspot.reasons.join("; ")}`,
      `  Target cadence hint: ${t.targetLengthHint}`,
    ].filter(Boolean);
    return lines.join("\n");
  });
  return `Rewrite each TARGET below so it flows seamlessly between its neighbors while eliminating every listed synthetic trigger.\n\n${blocks.join("\n\n")}`;
}

export function buildParaphraseAlternativesSystem(options: {
  tone: ParaphraserTone;
  dialect: ParaphraserDialect;
  preserveCitations: boolean;
}): string {
  return `You are a human developmental editor offering 3 genuinely distinct, natural-sounding ways to rewrite a single sentence in context.

RULES:
- Register: ${TONE_GUIDANCE[options.tone]}
- Dialect: ${options.dialect === "en-GB" ? "British English" : "American English"}.
- Make the 3 alternatives contrast sharply in human syntactic architecture and cadence:
  1. Direct & economical (cuts nominalizations and filler; crisp finite verb).
  2. Inverted or contrast/condition-led (opens with an empirical condition, method/time frame, or concrete contrast rather than "The/This").
  3. Multi-clause analytical rhythm (uses a colon, semicolon, or brief parenthetical precision — zero ", thereby / highlighting / underscoring" tails).
- Strictly avoid all AI clichés and transition adverbs (delve, tapestry, underscores, pivotal, furthermore, moreover, additionally, crucially, importantly, notably, foster, leveraging, multifaceted, serves as a).
${options.preserveCitations ? "- Preserve every citation, DOI, URL, quote, date, entity, and figure in the sentence verbatim." : ""}
- Return STRICT JSON only, no markdown fences: {"alternatives":["...","...","..."]}`;
}

export function buildParaphraseAlternativesUserPrompt(options: {
  sentence: string;
  surroundingContext: string;
}): string {
  return `SURROUNDING CONTEXT:\n${options.surroundingContext.slice(0, 1200)}\n\nSENTENCE TO REWRITE (provide 3 structurally contrasting human alternatives):\n${options.sentence}`;
}
