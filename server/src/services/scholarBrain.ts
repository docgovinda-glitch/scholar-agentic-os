/**
 * Central scholarBrain Orchestrator
 *
 * Core engine unifying all 5 Scholar OS workspaces:
 * 1. Unified Client-Owned AI Execution: Resolves the request's x-ai-keyring header with zero hardcoded models and zero server keys.
 * 2. Unified Live Scholarly Discovery: Queries OpenAlex, Crossref, EuropePMC/PubMed,
 *    arXiv, and uploaded primary user datasets ([CITE:src_id] / [CITE:user_data_id]).
 * 3. Unified Citation Lock & Chronological Scrubber: Strips hallucinated (Author, Year) strings
 *    and formats verified [CITE:id] tokens in APA 7, IEEE, Harvard, Chicago, MLA 9, or Vancouver.
 * 4. Unified Voice & Style Engine: Enforces British/Oxford orthography (-ise, -our, -re),
 *    preserves NFC Unicode/IAST diacritics (ā, ī, ū, ṛ, ś, ṣ, ṇ), suppresses clichés, and computes burstiness.
 * 5. Deterministic Mark-Weighted Word Allocator: Proportional allocation across assignment questions.
 */

import * as courseworkPrompts from "./prompts/courseworkPrompts.ts";
import * as journalPrompts from "./prompts/journalPrompts.ts";
import * as thesisPrompts from "./prompts/thesisPrompts.ts";
import * as presentationPrompts from "./prompts/presentationPrompts.ts";
import * as researchToolsPrompts from "./prompts/researchToolsPrompts.ts";
import * as paraphraserPrompts from "./prompts/paraphraserPrompts.ts";
import {
  analyzeProseSignals,
  auditPreservedTokens,
  chunkTextByParagraphs,
  scrubResidualAiTells,
  splitSentencesForParaphraser,
  stripParaphraserWrapper,
  stripInvisibleUnicode,
  type CitationIntegrityReport,
  type ParaphraserDialect,
  type ParaphraserStrength,
  type ParaphraserTone,
  type ProseDiagnostics,
} from "../../../src/domain/research/paraphraser.ts";
import { draftSection, priorSectionsContext, researchContextFromAnswers, runSectionDraft } from "./sectionDrafter.ts";
import { openSse } from "../utils/sse.ts";
import { ASK_SEARCH_PLAN_SYSTEM, askSearchPlanPrompt, buildAskGeneralPrompt, buildAskSearchPrompt, parseAskSearchPlan, type AskSearchPlan } from "../../../src/shared/askPrompts.ts";
import type { Request } from "express";
import { answeredByLabel, routedCompletion as rawRoutedCompletion, aiAvailability as rawAiAvailability, toRouterTask, type RoutedCall } from "../ai/routerBridge.ts";
import { browserHandOffSupport } from "../ai/browserHandoff.ts";
import { readVerifiedBrowserResult, type HandOffRequest } from "../ai/handoff.ts";
import type { CompletionTask as TaskClass } from "../../../src/platform/completion.ts";
import { applyScholarGuardrails } from "../../../src/shared/scholarGuardrails.ts";
import { parseAndRepairLLMJson } from "../../../src/shared/llmJsonParser.ts";
import { loadArchetypeModelWeights, type ArchetypeModelWeights } from "../../../src/shared/archetypeModelWeights.ts";
import {
  buildScholarlyVoiceSystemPrompt,
  buildConversationalVoiceSystemPrompt,
  sanitizeScholarlyText,
  normalizeUnicodeNFC,
  evaluateBurstiness,
  type ScholarlyDialect,
} from "../utils/scholarlyVoiceGuard.ts";
import {
  scrubCitations,
  type VerifiedSourceItem,
  type ScrubResult,
} from "../utils/citationLockScrubber.ts";
import { CitationStyleRegistry } from "../../../src/citation_compliance/formattingEngine.ts";
import { APA7Formatter } from "../../../src/citation_compliance/formatters/apa7.ts";
import type { CanonicalReference, ReferenceAuthor } from "../../../src/citation_compliance/model/reference.ts";
import { validateCitationCompleteness } from "../../../src/citation_compliance/validation.ts";
import { discoverScholarlySources } from "../discovery/discovery.ts";
import {
  allocateWordsByMarks,
  countExactWords,
  type BriefQuestionInput,
  type MarkAllocationResult,
} from "../utils/wordBudgetAllocator.ts";

export type CitationStyleKey = "apa7" | "harvard" | "ieee" | "chicago" | "mla9" | "vancouver";

export interface ScholarBrainAiRequestLike extends HandOffRequest {
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
  user?: { id?: string };
  originalUrl?: string;
  url?: string;
}

export interface ScholarBrainCompleteOptions {
  req?: ScholarBrainAiRequestLike;
  systemPrompt?: string;
  userPrompt: string;
  taskClass?: TaskClass;
  dialect?: ScholarlyDialect;
  stripCliches?: boolean;
  lockedTerms?: string[];
  responseFormat?: "text" | "json";
  temperature?: number;
  maxTokens?: number;
  /** "conversational" for answers to a person (Ask Scholar); the scholarly voice is for drafted prose. */
  voice?: "scholarly" | "conversational";
  /** Called with each token as the model writes (raw, before the guardrails run on the whole text). */
  onToken?: (text: string) => void;
  /** Called when the router switched model and the partial answer so far was dropped. */
  onReset?: () => void;
  /**
   * When the user's only AI is a local model (which the server cannot reach),
   * hand the exact prompt to their browser with a signed challenge (426) instead
   * of failing. The route must build the same prompt on the retried request.
   */
  browserFallback?: boolean;
  /** Stops the model when the caller no longer wants the answer (the client closed the request). */
  signal?: AbortSignal;
}

export interface StreamPromptConfig {
  systemPrompt?: string;
  userPrompt: string;
  taskClass?: TaskClass;
  dialect?: ScholarlyDialect;
  temperature?: number;
  maxTokens?: number;
  onChunk?: (chunk: string) => void;
}

export interface ScholarBrainBurstinessMetrics {
  averageLength: number;
  variance: number;
  burstinessScore: number;
  isSufficientlyBurst: boolean;
}

export interface ScholarBrainCompleteResult {
  text: string;
  rawResponse?: string;
  parsedJson?: unknown;
  provider: string;
  model: string;
  wordCount: number;
  burstinessMetrics: ScholarBrainBurstinessMetrics;
}

export interface PrimaryUserDataset {
  id: string;
  name: string;
  description?: string;
  summary?: string;
  rowCount?: number;
  variables?: string[];
}

export interface EvidenceDiscoveryOptions {
  query: string;
  maxResults?: number;
  projectId?: string;
  userDatasets?: PrimaryUserDataset[];
  /** Pre-verified sources from the project's own evidence ledger, seeded into the citation ledger first. */
  projectSources?: Array<{ id?: string; title: string; authors?: string[]; year?: number | string; doi?: string; url?: string; journal?: string; keyFindings?: string; summary?: string; venue?: string }>;
}

export interface UnifiedEvidenceItem {
  id: string;
  citationToken: string; // e.g. "[CITE:src_1]" or "[CITE:user_data_1]"
  title: string;
  authors: string[];
  year?: number | string;
  doi?: string;
  url?: string;
  venue?: string;
  sourceType: "scholarly" | "primary_data";
  authorityTier: "A" | "B" | "C";
  provenance: string;
  summary?: string;
}

export interface UnifiedCitationScrubResult extends ScrubResult {
  style: CitationStyleKey;
  bibliographyMarkdown: string;
  formattedText: string;
  referencesLedger: string;
  hallucinatedCitationsStripped: string[];
}

/**
 * Maps raw author strings to ReferenceAuthor array.
 */
function parseAuthorsForCitation(authors: string[] | string): ReferenceAuthor[] {
  const authorList: string[] = Array.isArray(authors)
    ? authors
    : authors.split(/\s*(?:and|&|;)\s*/);

  return authorList
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name, idx) => {
      const clean = name.replace(/\bet\sal\.?/gi, "").trim();
      if (clean.includes(",")) {
        const [last, first] = clean.split(",");
        return {
          lastName: last.trim(),
          firstName: first ? first.trim() : "",
          order: idx + 1,
        };
      }
      const parts = clean.split(/\s+/).filter(Boolean);
      return {
        lastName: parts[parts.length - 1] || clean,
        firstName: parts.slice(0, -1).join(" "),
        order: idx + 1,
      };
    });
}

/**
 * Live discovery results, cached per query for 20 minutes. Besides saving
 * network calls, this keeps a route's prompt identical when the browser-local
 * AI hand-off (426) retries the same request, so its signed prompt hash matches.
 */
const LIVE_DISCOVERY_TTL_MS = 20 * 60 * 1000;
const LIVE_DISCOVERY_MAX_ENTRIES = 200;
type LiveDraft = Awaited<ReturnType<typeof discoverScholarlySources>>[number];
const liveDiscoveryCache = new Map<string, { at: number; results: Promise<LiveDraft[]> }>();

function cachedLiveDiscovery(query: string, maxResults: number): Promise<LiveDraft[]> {
  const key = `${maxResults}|${query.trim().toLowerCase()}`;
  const now = Date.now();
  const hit = liveDiscoveryCache.get(key);
  if (hit && now - hit.at < LIVE_DISCOVERY_TTL_MS) return hit.results;

  // The shared pipeline (Europe PMC included for health, STEM and general questions).
  const results = discoverScholarlySources(query, maxResults);
  // A failed lookup is not cached, so the next request retries it.
  results.catch(() => liveDiscoveryCache.delete(key));

  liveDiscoveryCache.set(key, { at: now, results });
  if (liveDiscoveryCache.size > LIVE_DISCOVERY_MAX_ENTRIES) {
    const oldest = liveDiscoveryCache.keys().next().value;
    if (oldest !== undefined) liveDiscoveryCache.delete(oldest);
  }
  return results;
}

/**
 * SINGLE LLM GATEWAY. `brainRun` is the one way a route or server module runs a model: the request's chain,
 * its fallbacks, the browser hand-off and the `aiRouteErrors` classes. Every call is timed and logged (task and
 * outcome only, never prompt text or credentials) and its text NFC-normalised. `scholarBrain.complete()` and
 * `.stream()` add the scholarly voice on top of it; orthography and cliché rewriting happen only there, because
 * plain calls (JSON, code, citations) must not be rewritten.
 */
async function runGatewayCall<T>(taskType: string, fn: () => Promise<T>): Promise<T> {
  const started = Date.now();
  try {
    const result = await fn();
    console.info(`[scholarBrain] ok task=${taskType} ms=${Date.now() - started}`);
    return result;
  } catch (err) {
    const name = err instanceof Error ? err.constructor.name : typeof err;
    console.warn(`[scholarBrain] failed task=${taskType} ms=${Date.now() - started} error=${name}`);
    throw err;
  }
}

/** Where this request's AI would run ("server", "browser" or "none"), without calling it: lets a route say so before it starts long work. */
export function aiAvailability(...args: Parameters<typeof rawAiAvailability>): ReturnType<typeof rawAiAvailability> {
  return rawAiAvailability(...args);
}

export { cloudFailureReason, handOffBeforeStream, routerEventLog, serverCannotUseLocal } from "../ai/routerBridge.ts";

export interface BrainCall extends RoutedCall {
  /** This route makes one AI call: a browser answer that does not verify is refused (403), not passed over. */
  oneCall?: boolean;
  /** The answer as it arrives. */
  onToken?: (text: string) => void;
  /** The router dropped a partial answer to switch model: discard what `onToken` sent. */
  onReset?: () => void;
}

/** Runs one prompt over the request's AI connections and returns the text. */
export function brainRun(req: Request, call: BrainCall): Promise<string> {
  return runGatewayCall(call.task, async () => {
    const { oneCall, onToken, onReset, ...routed } = call;
    if (oneCall) {
      const answer = readVerifiedBrowserResult(req, call.systemPrompt ?? "", call.userPrompt);
      if (answer !== null) {
        onToken?.(answer); // the browser already ran the model: its whole answer is the only "token"
        return normalizeUnicodeNFC(answer);
      }
    }
    if (onToken || onReset) {
      routed.onEvent = (ev) => {
        call.onEvent?.(ev);
        if (ev.type === "token") onToken?.(ev.text);
        else if ((ev.type === "fallback" || ev.type === "handoff") && ev.partialOutputDiscarded) onReset?.();
      };
    }
    // A prompt for the user's local model goes to their browser (426) and the answer comes back with the replayed request.
    const text = await rawRoutedCompletion(req, routed, browserHandOffSupport);
    return typeof text === "string" ? normalizeUnicodeNFC(text) : text;
  });
}

/** Centrally managed quantitative style weights (trained archetype model). */
export function getArchetypeModelWeights(): ArchetypeModelWeights {
  return loadArchetypeModelWeights();
}

/**
 * Canonical scholarBrain Orchestrator Object
 */

export const scholarBrain = {
  /** The one model call (see `brainRun`). */
  run: brainRun,
  /** Coursework (OT-01) prompt text: routes read prompts from here, never write their own. */
  courseworkPrompts,

  /** Journal (OT-10) prompt text: section drafting, polishing, peer review, rebuttal, copilot. */
  journalPrompts,

  /** Thesis (OT-07) and Presentation Studio (OT-22) prompt text. */
  thesisPrompts,
  presentationPrompts,

  /** Research tools (Sources Finder, Literature & Gap Mapper, Citation Audit) prompt text. */
  researchToolsPrompts,

  /** Paraphraser workspace prompt text. */
  paraphraserPrompts,

  /**
   * The one section drafter: every manuscript section the AI writes (the
   * Journal Writing Studio and the desk's generation job) goes through it.
   * See sectionDrafter.ts.
   */
  draftSection,
  /** The drafting loop every workspace shares (draft, lengthen, stream, resume); see sectionDrafter.ts. */
  runSectionDraft,
  /** The research context a section draft is given, from a project's answers. */
  researchContextFromAnswers,
  /** Excerpts of sections already written, for drafting the next one. */
  priorSectionsContext,

  /** System prompt for AskScholar answers (search-grounded or general). One owner for the text, every surface shares it. */
  askSystemPrompt(opts: { kind: "search"; style: string } | { kind: "general"; base: string; style: string }): string {
    return opts.kind === "search"
      ? buildAskSearchPrompt({ style: opts.style })
      : buildAskGeneralPrompt({ base: opts.base, style: opts.style });
  },

  /**
   * Ask: does this question need a live search, and with what query? One short model call; null when the
   * model cannot answer (no AI, hand-off, bad reply), so the caller falls back to the routing rules.
   */
  async askSearchPlan(options: { req: ScholarBrainAiRequestLike; question: string; previousQuestions?: string[] }): Promise<AskSearchPlan | null> {
    try {
      const res = await scholarBrain.complete({
        req: options.req as never,
        taskClass: "verification",
        systemPrompt: ASK_SEARCH_PLAN_SYSTEM,
        userPrompt: askSearchPlanPrompt(options.question, options.previousQuestions),
        responseFormat: "json",
        temperature: 0,
        maxTokens: 120,
      });
      return parseAskSearchPlan(res.parsedJson ?? res.text);
    } catch {
      return null;
    }
  },

  getArchetypeModelWeights,
  /**
   * 1. Unified Client-Owned AI Execution
   * Strictly enforces client-owned BYOK/Local routing, zero hardcoded models,
   * zero server keys, British/Oxford orthography, and NFC Unicode preservation.
   */
  async complete(options: ScholarBrainCompleteOptions): Promise<ScholarBrainCompleteResult> {
    const dialect = options.dialect ?? "en-GB";
    const voicePrompt =
      options.voice === "conversational"
        ? buildConversationalVoiceSystemPrompt({ dialect })
        : buildScholarlyVoiceSystemPrompt({
            dialect,
            lockedTerms: options.lockedTerms,
          });

    const fullSystemPrompt = options.systemPrompt
      ? `${voicePrompt}\n\n[TASK DIRECTIVES]\n${options.systemPrompt}`
      : voicePrompt;

    const req = (options.req ?? { headers: {} }) as unknown as Request;
    const fromBrowser = (req.body as { llmResult?: unknown } | undefined)?.llmResult !== undefined && (req.body as { llmResult?: unknown }).llmResult !== null;
    const rawText = await brainRun(req, {
      task: toRouterTask(options.taskClass ?? "drafting"),
      systemPrompt: fullSystemPrompt,
      userPrompt: options.userPrompt,
      temperature: options.temperature,
      maxOutputTokens: options.maxTokens,
      oneCall: true,
      handOff: options.browserFallback ? "always" : false,
    });
    const answeredBy = fromBrowser ? "browser-local" : answeredByLabel(req);
    const guarded = applyScholarGuardrails(rawText, {
      orthography: dialect === "en-US" ? "us" : "british",
      stripCliches: options.stripCliches ?? true,
    });
    const normalizedText = guarded.text;

    let parsedJson: unknown = undefined;
    if (options.responseFormat === "json") {
      parsedJson = parseAndRepairLLMJson(normalizedText, undefined);
    }

    return {
      text: normalizedText,
      rawResponse: rawText,
      parsedJson,
      provider: answeredBy,
      model: answeredBy,
      wordCount: guarded.wordCount,
      burstinessMetrics: {
        averageLength: guarded.averageSentenceLength,
        variance: guarded.variance,
        burstinessScore: guarded.burstinessScore,
        isSufficientlyBurst: guarded.isSufficientlyBurst,
      },
    };
  },

  /**
   * 1b. SSE Streaming AI Execution
   * Direct SSE endpoint wrapping streamWithFailover with real-time token emission and guardrails.
   */
  async stream(
    req: any,
    promptConfig: StreamPromptConfig,
    res: any
  ): Promise<{ text: string; fullText: string }> {
    const {
      systemPrompt = "You are an elite academic peer reviewer and scholarly researcher.",
      userPrompt,
      taskClass = "drafting",
      dialect = "en-GB",
      temperature = 0.5,
      maxTokens = 4096,
      onChunk,
    } = promptConfig;

    const effectiveUserPrompt = userPrompt;
    const effectiveSystemPrompt = systemPrompt;

    // Shared plumbing: headers flushed, heartbeat, abort when the client goes away.
    const sse = openSse(res);
    const sendSSE = (event: string, data: unknown) => sse.send(data, event);

    const fullSystemPrompt = buildScholarlyVoiceSystemPrompt({ dialect }) + "\n\n" + effectiveSystemPrompt;
    let fullText = "";

    const streamAbort = { signal: sse.signal };

    try {
      sendSSE("status", { message: "Generating scholarly draft via streaming..." });

      // No AI connected is an error the user can act on, never a simulated draft.
      fullText = await brainRun((req ?? { headers: {} }) as Request, {
        handOff: false, // the stream is open: a local-only model is an error the user can act on
        task: toRouterTask(taskClass),
        systemPrompt: fullSystemPrompt,
        userPrompt: effectiveUserPrompt,
        temperature,
        maxOutputTokens: maxTokens,
        signal: streamAbort.signal,
        onEvent: (ev) => {
          if (ev.type === "token") {
            if (streamAbort.signal.aborted) return;
            sendSSE("chunk", { token: ev.text });
            if (onChunk) onChunk(ev.text);
            return;
          }
          if (ev.type === "fallback") sendSSE("status", { message: `Switched from ${ev.fromLabel} to ${ev.toLabel}: ${ev.message}` });
          if (ev.type === "retry") sendSSE("status", { message: `${ev.message}. Retrying in ${Math.ceil(ev.waitMs / 1000)}s` });
          sendSSE("route", ev);
        },
      });

      const guardrails = applyScholarGuardrails(fullText, {
        orthography: dialect === "en-US" ? "us" : "british",
        stripCliches: true,
      });

      sendSSE("done", {
        text: guardrails.text,
        wordCount: guardrails.wordCount,
        burstinessMetrics: {
          averageLength: guardrails.averageSentenceLength,
          variance: guardrails.variance,
          burstinessScore: guardrails.burstinessScore,
          isSufficientlyBurst: guardrails.isSufficientlyBurst,
        },
      });

      sse.close();
      return { text: guardrails.text, fullText };
    } catch (err: unknown) {
      if (!streamAbort.signal.aborted) {
        const errMsg = (err as Error)?.message || "Streaming failed";
        sendSSE("error", { message: errMsg });
        sse.close();
      }
      throw err;
    } finally {
      sse.close();
    }
  },

  /**
   * 2. Unified Live Scholarly Discovery
   * Queries OpenAlex, Crossref, EuropePMC/PubMed, arXiv,
   * + uploaded primary user datasets. Produces registered tokens [CITE:src_id] / [CITE:user_data_id].
   */
  async retrieveEvidence(options: EvidenceDiscoveryOptions): Promise<UnifiedEvidenceItem[]> {
    const { query, maxResults = 25, userDatasets = [], projectSources = [] } = options;

    const evidencePool: UnifiedEvidenceItem[] = [];
    const seenKeys = new Set<string>();

    // 1. Ingest the project's own pre-verified sources first (highest authority)
    projectSources.forEach((vSrc, idx) => {
      const srcId = vSrc.id || `src_project_${idx + 1}`;
      const token = `[CITE:${srcId}]`;
      const authors = Array.isArray(vSrc.authors)
        ? vSrc.authors
        : typeof vSrc.authors === "string"
        ? [vSrc.authors]
        : [];

      evidencePool.push({
        id: srcId,
        citationToken: token,
        title: vSrc.title,
        authors,
        year: vSrc.year,
        doi: vSrc.doi,
        url: vSrc.url,
        venue: vSrc.journal || vSrc.venue,
        sourceType: "scholarly",
        authorityTier: "A",
        provenance: "Project Evidence Ledger",
        summary: vSrc.keyFindings || vSrc.summary,
      });

      if (vSrc.doi) seenKeys.add(vSrc.doi.toLowerCase());
      seenKeys.add(vSrc.title.toLowerCase().replace(/[\W_]+/g, " ").trim());
    });

    // 2. Ingest Primary User Datasets
    userDatasets.forEach((dataset, idx) => {
      const dataId = dataset.id || `user_data_${idx + 1}`;
      const token = `[CITE:${dataId}]`;

      evidencePool.push({
        id: dataId,
        citationToken: token,
        title: dataset.name,
        authors: ["Primary Empirical Dataset"],
        year: new Date().getFullYear(),
        sourceType: "primary_data",
        authorityTier: "A",
        provenance: `User Uploaded Dataset (${dataset.rowCount ? `${dataset.rowCount} records` : "Empirical Data"})`,
        summary: dataset.description || dataset.summary,
      });
    });

    // 3. Live Scholarly Retrieval across OpenAlex, Crossref, arXiv, EuropePMC
    const isTest = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
    if (!isTest) {
      try {
      const combinedLive = await cachedLiveDiscovery(query, maxResults);

      let externalCounter = 1;
      for (const draft of combinedLive) {
        if (!draft.title) continue; // a record with no title cannot be cited
        const cleanDoi = draft.doi ? draft.doi.toLowerCase().trim() : undefined;
        const normTitle = (draft.title || "").toLowerCase().replace(/[\W_]+/g, " ").trim();

        if (cleanDoi && seenKeys.has(cleanDoi)) continue;
        if (normTitle && seenKeys.has(normTitle)) continue;

        if (cleanDoi) seenKeys.add(cleanDoi);
        if (normTitle) seenKeys.add(normTitle);

        const srcId = `src_ext_${externalCounter++}`;
        const token = `[CITE:${srcId}]`;

        evidencePool.push({
          id: srcId,
          citationToken: token,
          title: draft.title || "",
          authors: draft.authors && draft.authors.length > 0 ? draft.authors : [],
          year: draft.year,
          doi: draft.doi,
          url: draft.url,
          venue: draft.venue,
          sourceType: "scholarly",
          authorityTier: draft.authorityTier === "A" ? "A" : draft.authorityTier === "B" ? "B" : "C",
          provenance: draft.discoveredVia ? `Live ${draft.discoveredVia}` : "Scholarly Discovery",
        });

        if (evidencePool.length >= maxResults + projectSources.length + userDatasets.length) {
          break;
        }
      }
      } catch {
        // Return user data sources if external portal query encounters network failure
      }
    }

    return evidencePool;
  },

  /**
   * 3. Unified Citation Lock & Chronological Scrubber
   * Replaces hallucinated parentheticals with unverified markers and formats verified [CITE:id]
   * into canonical citation styles (APA 7, IEEE, Harvard, Chicago, MLA 9, Vancouver).
   */
  scrubAndFormatCitations(
    text: string,
    sources: VerifiedSourceItem[],
    style: CitationStyleKey = "apa7",
    dialect: ScholarlyDialect = "en-GB"
  ): UnifiedCitationScrubResult {
    const scrubbed = scrubCitations(text, sources, { dialect, style: "apa-7" });
    const registry = CitationStyleRegistry.getInstance();
    const styleIdNormalized =
      style === "apa7" ? "apa-7" :
      style === "mla9" ? "mla-9" :
      style === "chicago" ? "chicago-author-date" :
      style;
    const formatter = registry.get(styleIdNormalized) || registry.get("apa-7")!;
    const canonicalRefs: CanonicalReference[] = [];
    const canonicalRefById = new Map<string, CanonicalReference>();
    for (const s of scrubbed.citedSources) {
      const kind = s.journal ? "JournalArticle" : s.url ? "Website" : "JournalArticle";
      const ref: CanonicalReference = {
        kind,
        title: s.title,
        source: s.journal || s.title,
        authors: parseAuthorsForCitation(s.authors),
        ...(s.year ? { publicationDate: String(s.year) } : {}),
        doi: s.doi,
        url: s.url,
      };
      if (!validateCitationCompleteness(ref).isValid) continue;
      canonicalRefs.push(ref);
      canonicalRefById.set(s.id, ref);
    }
    let bibliographyMarkdown = "";
    if (canonicalRefs.length > 0) {
      bibliographyMarkdown = formatter.formatReferenceList(canonicalRefs);
    }
    let formattedText = scrubbed.scrubbedText;
    if ((style === "ieee" || style === "vancouver") && canonicalRefs.length > 0) {
      // Convert the scrubber's APA 7 "(Author, Year)" citations into IEEE/Vancouver
      // "[1]", "[2]" numeric markers, cited in order of first appearance. Match the exact
      // APA 7 string the scrubber produced as a literal string (no regex), so author names
      // containing "&" or "," are handled safely with no backslash-escape pitfalls.
      const apaFormatter = new APA7Formatter();
      scrubbed.citedSources.forEach((s, idx) => {
        const num = idx + 1;
        const canonicalRef = canonicalRefById.get(s.id);
        if (!canonicalRef) return;
        const apaCitation = apaFormatter.formatInText(canonicalRef);
        if (apaCitation && formattedText.includes(apaCitation)) {
          formattedText = formattedText.replaceAll(apaCitation, `[${num}]`);
        }
      });
      formattedText = formattedText.replace(/\[CITE:([^\]]+)\]/gi, (_m, rawId) => {
        const id = rawId.trim();
        const foundIdx = scrubbed.citedSources.findIndex(
          (src) => src.id === id || src.id.toLowerCase() === id.toLowerCase()
        );
        return `[${foundIdx !== -1 ? foundIdx + 1 : 1}]`;
      });
    }
    return {
      ...scrubbed,
      scrubbedText: formattedText,
      formattedText,
      style,
      bibliographyMarkdown,
      referencesLedger: bibliographyMarkdown,
      hallucinatedCitationsStripped: scrubbed.strippedCitations,
    };
  },

  /**
   * 4. Unified Voice & Style Engine
   * Normalizes Unicode to NFC, converts American to British English, suppresses clichés,
   * preserves IAST diacritics, and calculates burstiness telemetry.
   */
  enforceScholarlyVoice(
    text: string,
    options: { dialect?: ScholarlyDialect; stripCliches?: boolean; lockedTerms?: string[] } = {}
  ): {
    text: string;
    wordCount: number;
    burstinessMetrics: ScholarBrainBurstinessMetrics;
  } {
    const dialect = options.dialect ?? "en-GB";
    const sanitized = sanitizeScholarlyText(text, {
      dialect,
      stripCliches: options.stripCliches ?? true,
    });
    const normalized = normalizeUnicodeNFC(sanitized);
    const wordCount = countExactWords(normalized);
    const burstinessMetrics = evaluateBurstiness(normalized);

    return {
      text: normalized,
      wordCount,
      burstinessMetrics,
    };
  },

  /**
   * 5. Deterministic Mark-Weighted Word Allocator
   * Partitions total word count across questions based on marks, percentages, or subpart complexity.
   */
  /**
   * Presentation Studio (OT-22): the card-by-card outline for an uploaded
   * brief or a topic. Returns the model's JSON (validated by the route).
   */
  async presentationOutline(options: {
    req: ScholarBrainAiRequestLike;
    material: string;
    topic?: string;
    slideCount: number;
    visualTypes: readonly string[];
    instruction?: string;
    current?: Array<{ title: string; bullets: string[] }>;
    signal?: AbortSignal;
  }): Promise<unknown> {
    const systemPrompt = `You plan presentation outlines in the style of Gamma: one idea per card, each card a visual.
Write EXACTLY ${options.slideCount} cards for the material, in presentation order: a title card first, a key-takeaways card last.

Rules:
- "title" of the deck: the real topic of the material (for example "Branches of Quantum Computing: Assessment & Architectural Framework"). Never an institution banner such as "DEPARTMENT OF ...", never a module or course code, never "-4020"-style numbers.
- Every card: a short assertion or topic title (max 10 words), a "visualType" from this list: ${options.visualTypes.map((v) => `"${v}"`).join(", ")}, and 3-4 "bullets" (max 14 words each) that say what the card covers.
- Cover every question or section in the material; never drop one. Use only content that is in the material; never invent figures, quotations or citations.
- Vary visualType across the deck; use "2-Column Comparison" for comparisons and "Process / Timeline" for sequences.
Output strict JSON only: {"title":"...","slides":[{"title":"...","visualType":"...","bullets":["..."]}]}`;
    const userPrompt = [
      options.topic ? `Topic: ${options.topic}` : "",
      options.instruction ? `Change requested by the presenter: ${options.instruction}` : "",
      options.current?.length ? `Current outline:\n${options.current.map((c, i) => `${i + 1}. ${c.title}: ${c.bullets.join("; ")}`).join("\n")}` : "",
      options.material ? `Material:\n${options.material.slice(0, 20000)}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    const res = await scholarBrain.complete({ req: options.req, browserFallback: true, taskClass: "verification", systemPrompt, userPrompt, responseFormat: "json", signal: options.signal });
    return res.parsedJson ?? (res.text ? parseAndRepairLLMJson(res.text) : null);
  },

  /** Write one block of a slide (Presentation Studio "Write with AI"). */
  async writeSlideBlock(options: {
    req: ScholarBrainAiRequestLike;
    kind: string;
    slideTitle: string;
    context: string;
    existing?: string;
    signal?: AbortSignal;
  }): Promise<unknown> {
    const systemPrompt = `You write one block of a presentation slide using assertion-evidence design.
Block kind: ${options.kind}. Write a "title" (max 8 words, an assertion not a topic) and a "body" (15-30 words, concrete, scannable, no filler or clichés).
Use only what the slide context supports; never invent figures, quotations or citations. If the context has no figure, do not write one.
Output strict JSON only: {"title":"...","body":"..."}`;
    const userPrompt = `Slide: ${options.slideTitle}\nContext:\n${options.context.slice(0, 4000)}${options.existing ? `\nCurrent text: ${options.existing}` : ""}`;
    const res = await scholarBrain.complete({ req: options.req, browserFallback: true, taskClass: "verification", systemPrompt, userPrompt, responseFormat: "json", signal: options.signal });
    return res.parsedJson ?? (res.text ? parseAndRepairLLMJson(res.text) : null);
  },

  /**
   * Paraphraser workspace: multi-pass, diagnostic-guided prose paraphrasing.
   *
   * Pass 1 restructures uniform syntax using measured stylometric diagnostics
   * (burstiness, clichés, repetitive openers, locked citations/figures).
   * Pass 2 runs automatically on server-routed calls when `strength === "deep"`
   * or when Pass 1 still has remaining clichés, flat sentence cadence, or
   * dropped citations. Always strips invisible Unicode characters.
   */
  async paraphraseText(options: {
    req: ScholarBrainAiRequestLike;
    text: string;
    tone: ParaphraserTone;
    strength: ParaphraserStrength;
    dialect: ParaphraserDialect;
    preserveCitations: boolean;
    styleSample?: string;
    signal?: AbortSignal;
  }): Promise<{
    result: string;
    passesUsed: 1 | 2 | 3;
    before: ProseDiagnostics;
    after: ProseDiagnostics;
    citationIntegrity: CitationIntegrityReport;
    model: string;
  }> {
    const cleanInput = stripInvisibleUnicode(options.text.trim());
    const before = analyzeProseSignals(cleanInput);
    const chunks = chunkTextByParagraphs(cleanInput, 850);
    const req = (options.req ?? { headers: {} }) as unknown as Request;
    const fromBrowser =
      (req.body as { llmResult?: unknown } | undefined)?.llmResult !== undefined &&
      (req.body as { llmResult?: unknown }).llmResult !== null;

    const tempByStrength: Record<ParaphraserStrength, number> = {
      light: 0.4,
      balanced: 0.55,
      deep: 0.72,
    };

    const countFactViolations = (audit: CitationIntegrityReport): number => {
      // Never allow fabricated citations or dates even when preserveCitations is unchecked.
      const hallucinationPenalty =
        (audit.addedCitations?.length ?? 0) * 5 + (audit.addedDates?.length ?? 0) * 2;
      if (!options.preserveCitations) return hallucinationPenalty;
      return (
        hallucinationPenalty +
        audit.missingCitations.length * 3 +
        audit.missingNumbers.length * 2 +
        (audit.addedNumbers?.length ?? 0) * 2 +
        (audit.missingQuotes?.length ?? 0) * 2 +
        (audit.missingDates?.length ?? 0) +
        (audit.missingEntities?.length ?? 0)
      );
    };

    const isBetterRewrite = (candText: string, baseText: string): boolean => {
      if (candText.length < cleanInput.length * 0.55) return false;
      const baseClean = scrubResidualAiTells(baseText, options.dialect);
      const candClean = scrubResidualAiTells(candText, options.dialect);
      const baseAudit = auditPreservedTokens(cleanInput, baseClean);
      const candAudit = auditPreservedTokens(cleanInput, candClean);
      const baseViolations = countFactViolations(baseAudit);
      const candViolations = countFactViolations(candAudit);
      if (candViolations !== baseViolations) {
        return candViolations < baseViolations;
      }
      const baseDiag = analyzeProseSignals(baseClean);
      const candDiag = analyzeProseSignals(candClean);
      const baseScore =
        (baseDiag.syntheticRiskScore ?? 50) +
        baseDiag.clicheCount * 6 +
        (baseDiag.hotspotSentences?.length ?? 0) * 3;
      const candScore =
        (candDiag.syntheticRiskScore ?? 50) +
        candDiag.clicheCount * 6 +
        (candDiag.hotspotSentences?.length ?? 0) * 3;
      if (candScore !== baseScore) return candScore < baseScore;
      return candDiag.burstinessScore >= baseDiag.burstinessScore;
    };

    const systemPass1 = paraphraserPrompts.buildParaphrasePass1System({
      tone: options.tone,
      strength: options.strength,
      dialect: options.dialect,
      preserveCitations: options.preserveCitations,
      hasStyleSample: Boolean(options.styleSample?.trim()),
    });

    const paraphraseStartedAt = Date.now();
    // Stay well under Cloudflare/load-balancer ~100s synchronous HTTP read timeouts across all passes.
    const PARAPHRASE_TOTAL_BUDGET_MS = 70_000;
    const remainingBudgetMs = () =>
      Math.max(0, PARAPHRASE_TOTAL_BUDGET_MS - (Date.now() - paraphraseStartedAt));

    const isSingleChunk = chunks.length === 1;
    const rewrittenChunks: string[] = [];

    for (const chunk of chunks) {
      const chunkDiag = isSingleChunk ? before : analyzeProseSignals(chunk);
      const userPass1 = paraphraserPrompts.buildParaphrasePass1UserPrompt({
        text: chunk,
        diagnostics: chunkDiag,
        preserveCitations: options.preserveCitations,
        styleSample: options.styleSample,
        tone: options.tone,
      });

      const rawPass1 = await brainRun(req, {
        task: toRouterTask("drafting"),
        systemPrompt: systemPass1,
        userPrompt: userPass1,
        temperature: tempByStrength[options.strength],
        maxOutputTokens: Math.min(8192, Math.max(1200, Math.ceil(chunkDiag.wordCount * 2.5))),
        maxTotalMs: Math.min(45_000, Math.max(15_000, remainingBudgetMs())),
        oneCall: isSingleChunk,
        handOff: isSingleChunk ? "always" : false,
        signal: options.signal,
      });

      rewrittenChunks.push(
        scrubResidualAiTells(stripParaphraserWrapper(rawPass1), options.dialect),
      );
    }

    let currentText = rewrittenChunks.join("\n\n").trim();
    let passesUsed: 1 | 2 | 3 = 1;

    // Pass 2 hotspot-guided adversarial refinement (server-side AI only so 426 browser hand-off stays single-call)
    const canRunMultiPass = !fromBrowser && !options.signal?.aborted && chunks.length <= 4;
    if (canRunMultiPass && currentText.length > 0) {
      const pass1Diag = analyzeProseSignals(currentText);
      const pass1Citations = options.preserveCitations
        ? auditPreservedTokens(cleanInput, currentText)
        : {
            totalCitations: 0,
            preservedCitations: 0,
            missingCitations: [],
            totalNumbers: 0,
            preservedNumbers: 0,
            missingNumbers: [],
            addedNumbers: [],
            missingQuotes: [],
            missingDates: [],
            missingEntities: [],
          };

      const needsRefinement =
        options.strength === "deep" ||
        (pass1Diag.syntheticRiskScore ?? 0) > 22 ||
        pass1Diag.clicheCount > 0 ||
        (pass1Diag.hotspotSentences?.length ?? 0) > 0 ||
        (pass1Diag.sentenceCount >= 4 && pass1Diag.burstinessScore < 0.46) ||
        pass1Diag.repetitiveOpeners > 0 ||
        (pass1Diag.homoglyphWords?.length ?? 0) > 0 ||
        countFactViolations(pass1Citations) > 0;

      if (needsRefinement && remainingBudgetMs() >= 18_000) {
        const systemPass2 = paraphraserPrompts.buildParaphrasePass2System({
          tone: options.tone,
          dialect: options.dialect,
          preserveCitations: options.preserveCitations,
        });
        const userPass2 = paraphraserPrompts.buildParaphrasePass2UserPrompt({
          draft: currentText,
          draftDiagnostics: pass1Diag,
          missingCitations: pass1Citations.missingCitations,
          missingNumbers: pass1Citations.missingNumbers,
          addedNumbers: pass1Citations.addedNumbers,
          missingQuotes: pass1Citations.missingQuotes,
          missingDates: pass1Citations.missingDates,
          missingEntities: pass1Citations.missingEntities,
          styleSample: options.styleSample,
          tone: options.tone,
        });

        try {
          const rawPass2 = await brainRun(req, {
            task: toRouterTask("drafting"),
            systemPrompt: systemPass2,
            userPrompt: userPass2,
            temperature: Math.min(0.75, tempByStrength[options.strength] + 0.03),
            maxOutputTokens: Math.min(8192, Math.max(1200, Math.ceil(before.wordCount * 2.5))),
            maxTotalMs: Math.min(30_000, remainingBudgetMs()),
            handOff: false,
            signal: options.signal,
          });
          const candidate = scrubResidualAiTells(
            stripParaphraserWrapper(rawPass2),
            options.dialect,
          );
          if (
            candidate.length >= currentText.length * 0.6 &&
            (options.strength === "deep"
              ? countFactViolations(auditPreservedTokens(cleanInput, candidate)) <=
                  countFactViolations(pass1Citations) &&
                (isBetterRewrite(candidate, currentText) ||
                  (analyzeProseSignals(candidate).syntheticRiskScore ?? 0) <= 24)
              : isBetterRewrite(candidate, currentText))
          ) {
            currentText = candidate;
            passesUsed = 2;
          }
        } catch {
          // If Pass 2 fails (e.g. rate limit), keep the already-valid Pass 1 output.
        }
      }

      // Pass 3: Surgical hotspot sentence splicer (deep mode or stubborn high-risk hotspots)
      if (!options.signal?.aborted && options.strength === "deep" && remainingBudgetMs() >= 15_000) {
        const midDiag = analyzeProseSignals(currentText);
        const stubbornHotspots = (midDiag.hotspotSentences ?? [])
          .slice()
          .sort((a, b) => b.riskScore - a.riskScore)
          .slice(0, 4);

        if (stubbornHotspots.length > 0 && (midDiag.syntheticRiskScore ?? 0) > 18) {
          const sents = splitSentencesForParaphraser(currentText);
          const targets: paraphraserPrompts.SurgicalHotspotTarget[] = stubbornHotspots
            .map((h) => {
              const prev = sents[h.sentenceIndex - 1];
              const next = sents[h.sentenceIndex + 1];
              const neighborAvg =
                prev && next
                  ? (prev.wordCount + next.wordCount) / 2
                  : prev?.wordCount ?? next?.wordCount ?? 20;
              const targetLengthHint =
                neighborAvg >= 18
                  ? "Neighbors are medium/long — make this crisp and direct (6-11 words), OR split into one 6-9w punchy sentence plus one specific follow-up."
                  : "Neighbors are short — expand into a rich 26-34 word multi-clause analytical sentence using a colon, semicolon, or subordinate contrast.";
              return {
                hotspot: h,
                prevSentence: prev?.text,
                nextSentence: next?.text,
                targetLengthHint,
              };
            });

          try {
            const rawSurgical = await brainRun(req, {
              task: toRouterTask("refinement"),
              systemPrompt: paraphraserPrompts.buildSurgicalHotspotSystem({
                tone: options.tone,
                dialect: options.dialect,
                preserveCitations: options.preserveCitations,
              }),
              userPrompt: paraphraserPrompts.buildSurgicalHotspotUserPrompt(targets),
              temperature: 0.72,
              maxOutputTokens: 1500,
              maxTotalMs: Math.min(20_000, remainingBudgetMs()),
              handOff: false,
              signal: options.signal,
            });
            const parsed = parseAndRepairLLMJson<{
              replacements?: Array<{ index?: unknown; rewrite?: unknown }>;
            } | null>(rawSurgical, null);
            const list = Array.isArray(parsed?.replacements) ? parsed.replacements : [];

            if (list.length > 0) {
              // Apply valid per-sentence splices in reverse offset order, keeping only Pareto-improving swaps
              const ordered = list
                .filter(
                  (r): r is { index: number; rewrite: string } =>
                    typeof r?.index === "number" &&
                    Number.isInteger(r.index) &&
                    r.index >= 0 &&
                    r.index < sents.length &&
                    typeof r?.rewrite === "string" &&
                    r.rewrite.trim().length >= 8,
                )
                .sort((a, b) => b.index - a.index);

              let working = currentText;
              let anySpliced = false;
              for (const item of ordered) {
                const span = sents[item.index];
                if (!span || working.slice(span.start, span.end) !== span.text) continue;
                const cleanPiece = scrubResidualAiTells(
                  stripParaphraserWrapper(item.rewrite),
                  options.dialect,
                );
                if (!cleanPiece) continue;
                const spliced = working.slice(0, span.start) + cleanPiece + working.slice(span.end);
                if (isBetterRewrite(spliced, working)) {
                  working = spliced;
                  anySpliced = true;
                }
              }
              if (anySpliced) {
                currentText = working;
                passesUsed = 3;
              }
            }
          } catch {
            // Surgical pass is strictly best-effort enhancement; keep validated draft on error.
          }
        }
      }
    }

    // Final deterministic dialect-safe tell scrubber & clean NFC Unicode pass
    const sanitized = scrubResidualAiTells(currentText, options.dialect);

    const after = analyzeProseSignals(sanitized);
    const citationIntegrity = auditPreservedTokens(cleanInput, sanitized);
    const model = fromBrowser ? "browser-local" : answeredByLabel(req);

    return {
      result: sanitized,
      passesUsed,
      before,
      after,
      citationIntegrity,
      model,
    };
  },

  /**
   * Paraphraser workspace: generate 3 distinct rewrites for a single sentence in context.
   */
  async paraphraseSentenceAlternatives(options: {
    req: ScholarBrainAiRequestLike;
    sentence: string;
    surroundingContext: string;
    tone: ParaphraserTone;
    dialect: ParaphraserDialect;
    preserveCitations: boolean;
    signal?: AbortSignal;
  }): Promise<{ alternatives: string[]; model: string }> {
    const req = (options.req ?? { headers: {} }) as unknown as Request;
    const fromBrowser =
      (req.body as { llmResult?: unknown } | undefined)?.llmResult !== undefined &&
      (req.body as { llmResult?: unknown }).llmResult !== null;

    const systemPrompt = paraphraserPrompts.buildParaphraseAlternativesSystem({
      tone: options.tone,
      dialect: options.dialect,
      preserveCitations: options.preserveCitations,
    });
    const userPrompt = paraphraserPrompts.buildParaphraseAlternativesUserPrompt({
      sentence: stripInvisibleUnicode(options.sentence.trim()),
      surroundingContext: stripInvisibleUnicode(options.surroundingContext.trim()),
    });

    const raw = await brainRun(req, {
      task: toRouterTask("verification"),
      systemPrompt,
      userPrompt,
      temperature: 0.9,
      maxOutputTokens: 1024,
      oneCall: true,
      handOff: "always",
      signal: options.signal,
    });

    const parsed = parseAndRepairLLMJson<{ alternatives?: unknown } | null>(raw, null);
    const rawList = Array.isArray(parsed?.alternatives) ? parsed.alternatives : [];
    const origTrimmed = options.sentence.trim();
    const alternatives = rawList
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .map((item) =>
        scrubResidualAiTells(stripParaphraserWrapper(item), options.dialect),
      )
      .filter((item, idx, arr) => item.length > 0 && item !== origTrimmed && arr.indexOf(item) === idx)
      .sort((a, b) => {
        const da = analyzeProseSignals(a);
        const db = analyzeProseSignals(b);
        return (
          da.clicheCount - db.clicheCount ||
          (da.participialTailCount ?? 0) - (db.participialTailCount ?? 0) ||
          (da.syntheticRiskScore ?? 0) - (db.syntheticRiskScore ?? 0)
        );
      })
      .slice(0, 3);

    return {
      alternatives,
      model: fromBrowser ? "browser-local" : answeredByLabel(req),
    };
  },

  allocateWordsByMarks(
    questions: Array<BriefQuestionInput | string>,
    totalWordBudget: number
  ): MarkAllocationResult {
    return allocateWordsByMarks(questions, totalWordBudget);
  },
};

export default scholarBrain;
