import { openSse, type SseStream } from "../src/utils/sse.ts";
import express, { Request, Response } from "express";
import { requireAuth } from "../src/middleware/auth.ts";
import { brainRun } from "../src/services/scholarBrain.ts";
import { requestKeyring } from "../src/ai/routerBridge.ts";
import { BrowserAiRequiredError, InvalidLlmChallengeError, LocalModelUnreachableError, NoClientAiProviderError, UnusableAiResponseError, sendAiFailure } from "../src/ai/aiRouteErrors.ts";
import { handOffPayload, readVerifiedBrowserResult } from "../src/ai/handoff.ts";
import { aiAvailability, answeredByLabel } from "../src/ai/routerBridge.ts";
import type { ResearchLlm } from "../src/research/deepResearchEngine.ts";
import { executeWebSearch, formatSearchResultsForPrompt, type SearchResultItem } from "../src/research/webSearchEngine.ts";
import { executeDeepResearch, formulateResearchPlan, researchPlanPrompts, DeepResearchBrowserHandOffError } from "../src/research/deepResearchEngine.ts";
import { safeFetchHtml } from "../utils/ssrfGuard.ts";
import { validateAndRefineCitations } from "../src/research/citationValidator.ts";
import type { CitationStyleRegistry } from "../../src/citation_compliance/formattingEngine.ts";
import type { CanonicalReference } from "../../src/citation_compliance/model/reference.ts";
import {
  detectDeliverableIntent,
  isSubstantiveAcademicQuery,
  buildGroundedAskScholarSystemPrompt,
  type GroundedScholarSource,
} from "../src/research/scholarlyRetrievalPipeline.ts";
import {
  scholarBrain,
  type UnifiedEvidenceItem,
  type CitationStyleKey,
} from "../src/services/scholarBrain.ts";
import type { VerifiedSourceItem } from "../src/utils/citationLockScrubber.ts";
import { countExactWords } from "../src/utils/wordBudgetAllocator.ts";
import { evaluateBurstiness } from "../src/utils/scholarlyVoiceGuard.ts";
import { chunkAndRerankEvidence } from "../src/services/semanticRagEngine.ts";
import { z } from "zod";
import { askNeedsSearchPlan, decideAskMode, isGreeting } from "../../src/shared/askRouting.ts";
import { buildConversationContext, normalizeAskHistory } from "../../src/shared/askConversation.ts";
import { applyScholarGuardrails } from "../../src/shared/scholarGuardrails.ts";
import { ASK_BASE_IDENTITY, askStyleDescription, platformFactsFor } from "../../src/shared/askPrompts.ts";
import { ASK_QUICK_MAX_SOURCES, budgetSourcesForPrompt } from "../../src/shared/askBudget.ts";
import type { ScholarFilters } from "../../src/domain/ask/scholarFilters.ts";
import { deleteThread, listDeletedThreadIds, listThreads, parseThreads, saveThreads } from "../src/askThreads/threadStore.ts";

/** Deep research runs each of its AI steps through the request's router chain. */
const researchLlm = (req: Request, signal?: AbortSignal): ResearchLlm => (systemPrompt, userPrompt, _format, images, live, opts) =>
  brainRun(req, {
    task: opts?.task ?? "reasoning",
    systemPrompt,
    userPrompt,
    maxOutputTokens: opts?.maxOutputTokens,
    signal: opts?.signal ?? signal,
    images: images?.filter((i) => i.data).map((i) => ({ mediaType: i.mimeType ?? "image/jpeg", data: i.data as string })),
    ...(live
      ? {
          onEvent: (ev: { type: string; text?: string }) => {
            if (ev.type === "token" && typeof ev.text === "string") live.onToken?.(ev.text);
            else if (ev.type === "fallback") live.onReset?.();
          },
        }
      : {}),
  });

/**
 * Ask Scholar's live web search, cached per query for 20 minutes so a request
 * retried after the browser-AI hand-off (426) rebuilds the identical prompt and
 * its challenge matches. A failed search is not cached.
 */
const ASK_SEARCH_TTL_MS = 20 * 60 * 1000;
const askSearchCache = new Map<string, { at: number; value: Promise<Awaited<ReturnType<typeof executeWebSearch>>> }>();
function cachedAskScholarWebSearch(query: string, maxResults?: number): Promise<Awaited<ReturnType<typeof executeWebSearch>>> {
  const key = `${query.trim().toLowerCase()}::${maxResults ?? "adaptive"}`;
  const hit = askSearchCache.get(key);
  if (hit && Date.now() - hit.at < ASK_SEARCH_TTL_MS) return hit.value;
  const value = executeWebSearch(query, { maxResults, fetchFullContent: true });
  value.catch(() => askSearchCache.delete(key));
  askSearchCache.set(key, { at: Date.now(), value });
  if (askSearchCache.size > 200) {
    const oldest = askSearchCache.keys().next().value;
    if (oldest !== undefined) askSearchCache.delete(oldest);
  }
  return value;
}

const fullTextPassageCache = new Map<string, { at: number; snippet: string }>();
const MAX_FULLTEXT_CACHE_ENTRIES = 500;

function getFullTextPassage(cacheKey: string): string | undefined {
  const cached = fullTextPassageCache.get(cacheKey);
  if (!cached) return undefined;
  if (Date.now() - cached.at >= ASK_SEARCH_TTL_MS) {
    fullTextPassageCache.delete(cacheKey);
    return undefined;
  }
  // Refresh insertion order so the eviction policy is least-recently-used.
  fullTextPassageCache.delete(cacheKey);
  fullTextPassageCache.set(cacheKey, cached);
  return cached.snippet;
}

function setFullTextPassage(cacheKey: string, snippet: string): void {
  const now = Date.now();
  for (const [key, value] of fullTextPassageCache) {
    if (now - value.at >= ASK_SEARCH_TTL_MS) fullTextPassageCache.delete(key);
  }
  fullTextPassageCache.delete(cacheKey);
  while (fullTextPassageCache.size >= MAX_FULLTEXT_CACHE_ENTRIES) {
    const oldest = fullTextPassageCache.keys().next().value;
    if (oldest === undefined) break;
    fullTextPassageCache.delete(oldest);
  }
  fullTextPassageCache.set(cacheKey, { at: now, snippet });
}

function extractPlainTextFromHtml(html: string, maxLength = 7500): string {
  if (!html) return "";
  const cleaned = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, " ")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, " ")
    .replace(/<nav\b[^<]*(?:(?!<\/nav>)<[^<]*)*<\/nav>/gi, " ")
    .replace(/<footer\b[^<]*(?:(?!<\/footer>)<[^<]*)*<\/footer>/gi, " ")
    .replace(/<header\b[^<]*(?:(?!<\/header>)<[^<]*)*<\/header>/gi, " ")
    .replace(/<svg\b[^<]*(?:(?!<\/svg>)<[^<]*)*<\/svg>/gi, " ")
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function normalizePreRetrievedSources(raw: unknown): SearchResultItem[] {
  if (!Array.isArray(raw)) return [];
  const items: SearchResultItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, any>;
    const title = String(rec.title || "").trim();
    if (!title || title.length < 4) continue;
    const rawAuthors = Array.isArray(rec.authors)
      ? rec.authors.map((a: unknown) => String(a || "").trim()).filter(Boolean)
      : typeof rec.author === "string" && rec.author.trim()
      ? [rec.author.trim()]
      : [];
    const filteredAuthors = rawAuthors.filter((a: string) => !/^unknown(\s+author)?$/i.test(a));
    const isPinned = rec.isPinned === true || rec.choice === "pinned";
    const venue = String(rec.venue || rec.journal || rec.publisher || "").trim();
    const rawYear = rec.year !== undefined && rec.year !== null ? String(rec.year).trim() : "";
    const validYear = /^(18|19|20)\d{2}$/.test(rawYear) ? rawYear : "";
    if (!isPinned && filteredAuthors.length === 0 && !venue) continue;
    if (!isPinned && !validYear) continue;
    const doi = typeof rec.doi === "string" && rec.doi.trim() ? rec.doi.trim() : undefined;
    const url =
      (typeof rec.openAccessUrl === "string" && rec.openAccessUrl.trim()) ||
      (typeof rec.url === "string" && rec.url.trim()) ||
      (doi ? (doi.startsWith("http") ? doi : `https://doi.org/${doi}`) : "");
    if (!url) continue;
    // URLs are used as cache keys and fetched server-side; reject pathological
    // values before they are retained or sent through URL parsing.
    if (url.length > 2048) continue;
    let domain = "scholarly.source";
    try {
      domain = new URL(url).hostname.replace(/^www\./, "");
    } catch {}
    const snippet = String(rec.snippet || rec.abstract || "").trim() || `${title} (${venue || domain}${validYear ? `, ${validYear}` : ""}).`;
    items.push({
      title,
      url,
      snippet,
      domain,
      publisher: venue || domain,
      venue: venue || domain,
      sourceType: (rec.sourceType as any) || "scholarly",
      authorityTier: "A",
      authorityBadge: String(rec.authorityBadge || rec.provider || "Peer-Reviewed Literature"),
      score: Number(rec.authorityScore || rec.score || 92),
      publishedDate: validYear || undefined,
      year: validYear ? Number(validYear) : undefined,
      author: filteredAuthors[0] || venue || domain,
      authors: filteredAuthors.length > 0 ? filteredAuthors : [venue || domain],
      doi,
      isPrimary: true,
      ...(isPinned ? { isPinned: true } : {}),
    });
  }
  return items;
}

async function enrichTopSourcesWithFullText(
  sources: SearchResultItem[],
  query: string
): Promise<SearchResultItem[]> {
  if (!Array.isArray(sources) || sources.length === 0) return sources;
  const enriched = [...sources];
  const candidateIndices: number[] = [];
  for (let i = 0; i < Math.min(enriched.length, 6); i++) {
    const s = enriched[i];
    // Fetch the page only for a source with no usable abstract: each fetched passage adds ~450 tokens.
    if (s && s.url && /^https?:\/\//i.test(s.url) && (!s.snippet || s.snippet.length < 120)) {
      candidateIndices.push(i);
      if (candidateIndices.length >= 3) break;
    }
  }
  if (candidateIndices.length === 0) return enriched;

  await Promise.all(
    candidateIndices.map(async (idx) => {
      const src = enriched[idx];
      const cacheKey = `${src.url}::${query.trim().toLowerCase().slice(0, 80)}`;
      const cachedSnippet = getFullTextPassage(cacheKey);
      if (cachedSnippet) {
        enriched[idx] = { ...src, snippet: cachedSnippet };
        return;
      }
      try {
        const fetched = await safeFetchHtml(src.url, { timeoutMs: 3200 });
        if (!fetched?.body) return;
        const plain = extractPlainTextFromHtml(fetched.body, 7500);
        if (!plain || plain.length < 240) return;
        const rag = chunkAndRerankEvidence(query, [{ name: src.title, text: plain }], 1800);
        const bestPassage =
          rag.chunks.length > 0
            ? rag.chunks.map((c) => c.text).join(" … ").slice(0, 1800)
            : plain.slice(0, 1800);
        if (bestPassage.length > (src.snippet || "").length) {
          setFullTextPassage(cacheKey, bestPassage);
          enriched[idx] = { ...src, snippet: bestPassage };
        }
      } catch {
        // Keep existing abstract/snippet if server full-text fetch times out or is blocked
      }
    })
  );
  return enriched;
}

/**
 * Intelligent Capability Determination:
 * Analyzes prompt content, attachments, and explicit mode to choose the optimal workflow.
 */
interface AttachedImage {
  name: string;
  mimeType: string;
  data: string;
  dataUrl: string;
}

/** Images arrive as a data URL or bare base64; return both forms with a known MIME type. */
function normalizeAttachedImages(images: unknown): AttachedImage[] {
  if (!Array.isArray(images)) return [];
  return images.map((img: { dataUrl?: unknown; data?: unknown; mimeType?: unknown; name?: unknown }) => {
    const raw = typeof img?.dataUrl === "string" ? img.dataUrl : typeof img?.data === "string" ? img.data : "";
    const mimeType =
      typeof img?.mimeType === "string" && img.mimeType
        ? img.mimeType
        : raw.startsWith("data:")
          ? raw.split(";")[0].replace("data:", "")
          : "image/jpeg";
    const base64 = raw.includes(";base64,") ? raw.split(";base64,")[1] : raw;
    return {
      name: typeof img?.name === "string" && img.name ? img.name : "image",
      mimeType,
      data: base64,
      dataUrl: raw.startsWith("data:") ? raw : `data:${mimeType};base64,${base64}`,
    };
  });
}

function determineExecutionMode(
  prompt: string,
  explicitMode?: string,
  hasFiles?: boolean,
  hasImages?: boolean,
  hasVaultSources?: boolean
): "chat" | "search" | "deep-research" {
  return decideAskMode({ query: prompt, requestedMode: explicitMode, hasFiles, hasImages, hasVaultSources });
}

export function registerAIRoutes(
  app: express.Express,
  aiAbuseLimit?: express.RequestHandler,
  _citationStyleRegistry?: CitationStyleRegistry
): void {
  const router = express.Router();

  /**
   * GET /api/ai/status
   * Unified, single source of truth for AI operational status.
   */
  router.get("/status", async (req: Request, res: Response) => {
    try {
      const ring = await requestKeyring(req as never);
      const operational = ring.length > 0;
      const isLocal = (provider: string) => provider === "ollama" || provider === "lmstudio";

      const providers = ring.map((e) => ({
        id: e.provider,
        name: e.label ?? e.provider,
        model: e.model,
        tier: isLocal(e.provider) ? "local" : "byok",
        capabilities: e.provider === "google" ? ["text", "vision", "reasoning", "multimodal"] : ["text", "reasoning"],
        status: "active",
      }));

      res.json({
        ok: true,
        connected: operational,
        operational,
        serverAvailable: operational,
        tier: "byok",
        configured: operational,
        serverSponsoredAi: false,
        providers,
        activeRoute: ring[0]?.provider || null,
        activeModel: ring[0]?.model || null,
        capabilities: {
          text: operational,
          vision: operational && ring.some((e) => e.provider === "google" || e.provider === "openai" || e.provider === "anthropic"),
          document: true,
          webSearch: true,
          deepResearch: operational,
        },
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        connected: false,
        operational: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  if (aiAbuseLimit) {
    // The generation limit covers model calls only. Thread storage (list / save /
    // delete saved conversations, signed-in users only) is ordinary data access:
    // counting it here let routine page loads use up the AI budget and 429 real
    // generation requests.
    const limit = aiAbuseLimit;
    router.use((req, res, next) => (/^\/threads(\/|$)/.test(req.path) ? next() : limit(req, res, next)));
  }

  /**
   * POST /api/ai/deep-research/plan  { question }
   * The model's own research plan, shown for the student to edit and approve before a Deep Research
   * run. `fromModel: false` means no model could write it (the browser then keeps its starter plan,
   * labelled as not written by AI); nothing is presented as AI-written unless it was.
   */
  const planBody = z.object({
    question: z.string().trim().min(3).max(2000),
    discipline: z.string().max(40).optional(),
  });
  router.post("/deep-research/plan", requireAuth, async (req: Request, res: Response) => {
    const parsed = planBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "A question of 3 to 2,000 characters is required." });
    // A replay that already carries the browser's answer must not be handed off again.
    const body = (req.body || {}) as { llmResult?: unknown; browserResults?: unknown };
    const carriesBrowserAnswer = body.llmResult !== undefined || Array.isArray(body.browserResults);
    const where = carriesBrowserAnswer ? "server" as const : await aiAvailability(req, "fast").catch(() => "server" as const);
    if (where === "none") return sendAiFailure(res, new NoClientAiProviderError(), "Deep research plan");
    if (where === "browser") {
      // The plan is written by the researcher's own model in their browser: the same
      // prompt comes back signed, and the replay below answers from it.
      const { systemPrompt, userPrompt } = researchPlanPrompts(parsed.data.question, { discipline: parsed.data.discipline });
      return void res.status(426).json(handOffPayload(req, { systemPrompt, userPrompt, taskType: "fast" }));
    }
    try {
      const plan = await formulateResearchPlan(
        parsed.data.question,
        researchLlm(req),
        undefined,
        undefined,
        undefined,
        { discipline: parsed.data.discipline }
      );
      if (!plan.fromModel || plan.subQuestions.length === 0) {
        // No model wrote a plan. Said as a failure (with its reason), never as an empty success.
        return sendAiFailure(res, new UnusableAiResponseError("research plan"), "Deep research plan");
      }
      return res.json({
        fromModel: true,
        subQuestions: plan.subQuestions.map((q) => q.question),
      });
    } catch (err) {
      return sendAiFailure(res, err, "Deep research plan");
    }
  });

  /**
   * POST /api/ai/ask/plan
   * The model decides whether an unclear question needs a live search and writes a standalone query.
   * `plan: null` means it could not (no AI, hand-off, bad reply): the browser uses the routing rules.
   */
  router.post("/ask/plan", requireAuth, async (req: Request, res: Response) => {
    const parsed = z
      .object({ question: z.string().trim().min(1).max(4000), previousQuestions: z.array(z.string().max(1000)).max(6).optional() })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "A question is required." });
    const { question, previousQuestions } = parsed.data;
    if (!askNeedsSearchPlan({ query: question })) return res.json({ plan: null });
    if ((await aiAvailability(req, "drafting").catch(() => "none" as const)) !== "server") return res.json({ plan: null });
    const plan = await scholarBrain.askSearchPlan({ req, question, previousQuestions });
    return res.json({ plan });
  });

  /**
   * POST /api/ai/agent
   * Primary unified research agent endpoint:
   * Handles text, files, images, web search, deep research, conversation context, and failover.
   */
  router.post("/agent", requireAuth, async (req: Request, res: Response) => {
    let activeAnswerStream: SseStream | null = null;
    try {
      const {
        prompt,
        systemPrompt = ASK_BASE_IDENTITY,
        history = [],
        files = [],
        images = [],
        mode: requestedMode,
        citationStyle = "apa",
      } = req.body || {};

      if (!prompt && (!files || files.length === 0) && (!images || images.length === 0)) {
        return res.status(400).json({ error: "Empty prompt or query supplied." });
      }


      // A browser-run answer (after a 426 hand-off) is verified only once this
      // request's prompt is rebuilt, so the challenge is checked against it.
      const hasBrowserResult = req.body?.llmResult !== undefined && req.body?.llmResult !== null;
      let incomingLlmResult: string | null = null;
      // Normalize images so dataUrl and base64 data are reliably present
      const normalizedImages = normalizeAttachedImages(images);

      const effectivePrompt = (
        prompt ||
        (normalizedImages.length > 0 && files.length > 0
          ? "Analyze the attached image and document."
          : normalizedImages.length > 0
          ? "Analyze and explain the attached image."
          : "Analyze and summarize the attached document.")
      ).trim();

      const deliverableIntent = detectDeliverableIntent(effectivePrompt);
      const isSubstantive = isSubstantiveAcademicQuery(effectivePrompt) || deliverableIntent !== null;
      const mode = determineExecutionMode(
        effectivePrompt,
        requestedMode,
        files.length > 0,
        normalizedImages.length > 0,
        Array.isArray(req.body?.vaultSources) && req.body.vaultSources.length > 0
      );
      const cleanStyle = (citationStyle || "apa").toLowerCase();

      const vaultSources = Array.isArray(req.body?.vaultSources) ? req.body.vaultSources : [];
      const hasExplicitCanonical = Array.isArray(req.body?.canonicalSources) && req.body.canonicalSources.length > 0;
      const isExplicitNormalChat =
        requestedMode === "normal" ||
        (requestedMode === "chat" && vaultSources.length === 0 && !hasExplicitCanonical);
      const useStrictVaultLedger =
        !isExplicitNormalChat &&
        mode !== "search" &&
        mode !== "deep-research" &&
        (vaultSources.length > 0 || hasExplicitCanonical);

      // ── Canonical Scholarly Ingestion (OpenAlex, Crossref, Vault) via scholarBrain ──
      let canonicalSources: GroundedScholarSource[] = [];
      let unifiedEvidence: UnifiedEvidenceItem[] = [];
      if (hasExplicitCanonical) {
        canonicalSources = req.body.canonicalSources;
      } else if (useStrictVaultLedger || (mode === "search" && vaultSources.length > 0)) {
        try {
          unifiedEvidence = await scholarBrain.retrieveEvidence({
            query: effectivePrompt,
            maxResults: 8,
            vaultSources,
          });

          canonicalSources = unifiedEvidence.map((e) => {
            const authorKeys = e.authors
              .map((a) => {
                const parts = a.trim().split(" ");
                return (parts[parts.length - 1] || a).toLowerCase().replace(/[^a-z]/g, "");
              })
              .filter(Boolean);

            const canonicalRef: CanonicalReference = {
              kind: "JournalArticle",
              title: e.title,
              source: e.venue || "",
              authors: e.authors.map((a, i) => {
                const parts = a.trim().split(" ");
                return {
                  firstName: parts.slice(0, -1).join(" "),
                  lastName: parts[parts.length - 1] || a,
                  order: i + 1,
                };
              }),
              publicationDate: e.year ? String(e.year) : undefined,
              doi: e.doi,
              url: e.url,
            };

            return {
              id: e.id,
              title: e.title,
              authors: e.authors,
              year: e.year,
              doi: e.doi,
              url: e.url,
              venue: e.venue,
              sourceType: e.sourceType === "vault" ? ("vault" as const) : ("scholarly" as const),
              canonicalReference: canonicalRef,
              inTextCitation: e.citationToken,
              authorKeys,
            };
          });
        } catch (err) {
          console.warn("Scholarly canonical retrieval warning:", err);
          canonicalSources = [];
        }
      }

      // ── Workflow: Deep Research Mode ──
      const normalizeExcludedSources = (raw: unknown): Array<{ title?: string; doi?: string; url?: string }> =>
        Array.isArray(raw)
          ? raw.slice(0, 100).flatMap((e) => {
              if (!e || typeof e !== "object") return [];
              const r = e as Record<string, unknown>;
              const pick = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 500) : undefined);
              const out = { title: pick(r.title), doi: pick(r.doi), url: pick(r.url) };
              return out.title || out.doi || out.url ? [out] : [];
            })
          : [];
      const approvedSubQuestions = Array.isArray(req.body?.approvedSubQuestions)
        ? req.body.approvedSubQuestions
        : undefined;
      const normalizedPreRetrieved = await enrichTopSourcesWithFullText(
        // A greeting is answered without sources, even if an older client searched for it.
        isGreeting(String(req.body?.prompt || "")) ? [] : normalizePreRetrievedSources(req.body?.preRetrievedSources),
        effectivePrompt
      );
      const requestDiscipline =
        typeof req.body?.discipline === "string" && req.body.discipline.trim()
          ? req.body.discipline.trim()
          : undefined;
      const rawFilters = req.body?.filters;
      const requestFilters: ScholarFilters | undefined =
        rawFilters && typeof rawFilters === "object"
          ? {
              yearPreset:
                rawFilters.yearPreset === "2020-2026" || rawFilters.yearPreset === "custom"
                  ? rawFilters.yearPreset
                  : "any",
              yearFrom: typeof rawFilters.yearFrom === "number" ? rawFilters.yearFrom : undefined,
              yearTo: typeof rawFilters.yearTo === "number" ? rawFilters.yearTo : undefined,
              scopes: Array.isArray(rawFilters.scopes)
                ? rawFilters.scopes.filter(
                    (s: unknown): s is ScholarFilters["scopes"][number] =>
                      s === "peer_reviewed" || s === "full_text_oa" || s === "vault_only"
                  )
                : [],
            }
          : undefined;

      if (mode === "deep-research") {
        const where = await aiAvailability(req, "reasoning").catch(() => "server" as const);
        // The browser hand-off carries text only: a model there would be asked about images it never saw.
        if (where !== "server" && !hasBrowserResult && normalizedImages.length > 0) {
          return sendAiFailure(res, where === "none" ? new NoClientAiProviderError() : new LocalModelUnreachableError(), "Deep research");
        }
        const wantsSse =
          where === "server" &&
          !hasBrowserResult &&
          typeof req.headers.accept === "string" &&
          req.headers.accept.includes("text/event-stream");

        // Stage updates stream as events (shared plumbing: headers flushed,
        // heartbeat during long stages, abort when the client goes away). Once
        // the stream is open, a failure is an `{ type: "error" }` event.
        const sse = wantsSse ? openSse(res) : undefined;
        const deepAbort = new AbortController();
        const abortDeep = () => {
          if (!deepAbort.signal.aborted) deepAbort.abort();
        };
        if (sse) {
          if (sse.signal.aborted) abortDeep();
          else sse.signal.addEventListener("abort", abortDeep, { once: true });
        } else {
          res.on("close", () => {
            if (!res.writableEnded) abortDeep();
          });
        }

        try {
          const research = await executeDeepResearch(
            effectivePrompt,
            researchLlm(req, deepAbort.signal),
            sse ? (status, stage) => sse.send({ type: "stage", status, stage }) : undefined,
            files,
            normalizedImages,
            vaultSources,
            cleanStyle,
            {
              approvedSubQuestions,
              excludedSources: normalizeExcludedSources(req.body?.excludedSources),
              preRetrievedSources: normalizedPreRetrieved,
              discipline: requestDiscipline,
              filters: requestFilters,
              signal: deepAbort.signal,
              onSourcesRetrieved: sse ? (citations, stages) => sse.send({ type: "sources", citations, stages }) : undefined,
              // The live feed (each search, source read and check) and the report's words as they are written.
              onActivity: sse ? (a) => sse.send({ type: "activity", kind: a.kind, text: a.text }) : undefined,
              onReportToken: sse ? (text) => sse.send({ type: "token", text }) : undefined,
              onReportReset: sse ? () => sse.send({ type: "reset" }) : undefined,
              forceBrowserHandOff: !hasBrowserResult && where !== "server",
              verifyAndReadBrowserResult: hasBrowserResult
                ? (sys, usr) => readVerifiedBrowserResult(req, sys, usr)
                : undefined,
            }
          );
          const cleanReport = research.synthesizedReport.replace(/\s*\[CITE:[^\]]+\]/gi, "");
          const exactWordCount = countExactWords(cleanReport);
          const burstiness = evaluateBurstiness(cleanReport);
          const finalPayload = {
            ok: true,
            mode: "deep-research",
            text: cleanReport,
            plan: research.plan,
            researchPlan: research.researchPlan,
            stages: research.stages,
            evidence: research.evidence,
            citations: research.allCitations,
            followUps: research.followUps,
            provider: hasBrowserResult ? "byok" : answeredByLabel(req),
            model: hasBrowserResult ? "client-router" : answeredByLabel(req),
            citationStyle: cleanStyle,
            wordCount: exactWordCount,
            verifiedSourcesCount: (research.allCitations || []).length,
            burstinessMetrics: burstiness,
            recommendedWorkspaceHandoff: deliverableIntent,
          };
          if (sse) {
            sse.send({ type: "complete", payload: finalPayload });
            return sse.close();
          }
          return res.json(finalPayload);
        } catch (deepErr: unknown) {
          if (sse) {
            if (sse.signal.aborted) return sse.close();
            const message =
              deepErr instanceof DeepResearchBrowserHandOffError
                ? "The next model in your AI chain runs on your device, which this server cannot reach. Choose a cloud model in AI Access, or open the app where your local model runs."
                : `Deep research stopped: ${deepErr instanceof Error && deepErr.message ? deepErr.message : "the AI provider failed"}. Nothing was produced. Try again.`;
            console.warn("[deep-research] stream failed:", deepErr instanceof Error ? deepErr.message : deepErr);
            sse.send({ type: "error", message });
            return sse.close();
          }
          if (deepErr instanceof DeepResearchBrowserHandOffError) {
            return res.status(426).json({
              ...handOffPayload(req, { systemPrompt: deepErr.systemPrompt, userPrompt: deepErr.userPrompt, taskType: "reasoning" }),
              mode: "deep-research",
              citations: deepErr.allCitations,
              plan: deepErr.plan,
              researchPlan: deepErr.researchPlan,
              stages: deepErr.stages,
              evidence: deepErr.evidence,
              canonicalSources,
              deliverableIntent,
              citationStyle: cleanStyle,
            });
          }
          if (deepErr instanceof InvalidLlmChallengeError) {
            throw deepErr;
          }
          if (deepAbort.signal.aborted) {
            if (!res.writableEnded) res.end();
            return;
          }
          return sendAiFailure(res, deepErr, "Deep research");
        }
      }

      // ── Context Assembly: Files, Images, Canonical Ledger & Web Search ──
      let contextBlocks: string[] = [];

      // 1. Process Uploaded Documents with Semantic RAG Paragraph Chunking & BM25 Reranking
      if (files && files.length > 0) {
        const ragResult = chunkAndRerankEvidence(effectivePrompt, files, 4000);
        if (ragResult.chunks.length > 0) {
          contextBlocks.push(ragResult.formattedContext);
        }
      }

      // 1.5 Process Uploaded Images Metadata
      if (normalizedImages && normalizedImages.length > 0) {
        const imgDetails = normalizedImages.map((img, i) => `Attachment ${i + 1}: "${img.name}" (${img.mimeType})`).join(", ");
        contextBlocks.push(`=== VISUAL MEDIA ATTACHMENTS ===\nThe user has attached ${normalizedImages.length} image(s): ${imgDetails}.\nThe image payload is delivered directly to your vision pipeline for detailed visual inspection.\n=== END OF VISUAL MEDIA ATTACHMENTS ===`);
      }

      // Platform facts only for questions about Scholar Core (keeps the system prompt stable and cacheable).
      const platformFacts = platformFactsFor(effectivePrompt);
      if (platformFacts) contextBlocks.push(platformFacts);

      // 2. Canonical Citation Ledger Context Block (when operating in strict Vault/Canonical ledger mode)
      if (useStrictVaultLedger && canonicalSources.length > 0) {
        const verifiedCanonical = canonicalSources.filter((s) => s.authors && s.authors.length > 0 && s.year);
        if (verifiedCanonical.length > 0) {
          contextBlocks.push(
            `=== RETRIEVED CANONICAL SCHOLARLY SOURCES (EXCLUSIVE CITATION LEDGER) ===\n` +
            verifiedCanonical
              .map(
                (s, idx) =>
                  `[Source ${idx + 1}] (${s.id}) In-Text Citation: ${s.inTextCitation}\nTitle: "${s.title}"\nAuthors: ${s.authors.join(", ")}\nYear: ${s.year}\nDOI: ${s.doi || "None"}\nVenue/Publisher: ${s.venue || "not recorded"}\nURL: ${s.url || "N/A"}`
              )
              .join("\n\n") +
            `\n=== END OF EXCLUSIVE CITATION LEDGER ===`
          );
        }
      }

      let citations: any[] = [];

      // 3. Process Web & Scholarly Search (Reusing preRetrievedSources from client when present to eliminate duplicate retrieval)
      if (mode === "search") {
        const vaultMapped = canonicalSources
          .filter((s) => s.sourceType === "vault" && s.authors && s.authors.length > 0 && s.year)
          .map((s) => ({
            title: s.title,
            url: s.url || (s.doi ? `https://doi.org/${s.doi}` : `#vault-${s.id}`),
            doi: s.doi,
            snippet: "",
            venue: s.venue || "Knowledge Vault",
            year: String(s.year),
            authors: s.authors,
            authorityBadge: "Knowledge Vault",
            isPrimary: true,
            sourceType: "vault" as const,
            authorityScore: 98,
          }));
        if (normalizedPreRetrieved.length > 0) {
          citations = [...vaultMapped, ...normalizedPreRetrieved];
        } else {
          const searchResponse = await cachedAskScholarWebSearch(effectivePrompt, ASK_QUICK_MAX_SOURCES);
          const enrichedWeb = await enrichTopSourcesWithFullText(searchResponse.results || [], effectivePrompt);
          citations = [...vaultMapped, ...enrichedWeb];
        }
        citations = budgetSourcesForPrompt(citations, undefined, undefined, effectivePrompt);
        contextBlocks.push(`=== LIVE VERIFIED WEB, INSTITUTIONAL & SCHOLARLY SEARCH RESULTS ===\n${formatSearchResultsForPrompt(citations)}\n=== END OF SEARCH RESULTS ===`);
      } else if (isExplicitNormalChat && vaultSources.length > 0) {
        citations = vaultSources
          .filter((v: any) => v && v.title && (Array.isArray(v.authors) ? v.authors.length > 0 : Boolean(v.author)) && v.year)
          .map((v: any, idx: number) => ({
            title: v.title || `Vault Source ${idx + 1}`,
            url: v.url || (v.doi ? `https://doi.org/${v.doi}` : `#vault-${idx + 1}`),
            doi: v.doi,
            snippet: v.snippet || v.notes || v.abstract || "",
            venue: v.venue || v.journal || "Knowledge Vault",
            year: String(v.year),
            authors: Array.isArray(v.authors) ? v.authors : [String(v.author)],
            authorityBadge: "Knowledge Vault",
            isPrimary: true,
            sourceType: "vault" as const,
          }));
        if (citations.length > 0) {
          contextBlocks.push(`=== INTERNAL KNOWLEDGE VAULT CONTEXT ===\n${formatSearchResultsForPrompt(citations)}\n=== END OF KNOWLEDGE VAULT CONTEXT ===`);
        }
      }
      if (citations.length === 0 && normalizedPreRetrieved.length > 0) {
        citations = budgetSourcesForPrompt(normalizedPreRetrieved, undefined, undefined, effectivePrompt);
        contextBlocks.push(`=== VERIFIED SCHOLARLY & WEB EVIDENCE ===\n${formatSearchResultsForPrompt(citations)}\n=== END OF VERIFIED EVIDENCE ===`);
      }

      // 4. Assemble Conversation History
      // Last turns nearly in full, older ones shortened, earlier reference lists left out (askConversation.ts).
      const conversationHistoryText = buildConversationContext(normalizeAskHistory(history));

      const styleDescription = askStyleDescription(cleanStyle);

      // 5. Build Mode-Specific System Prompt (prompt text lives in scholarBrain)
      let effectiveSystemPrompt = systemPrompt;
      if (useStrictVaultLedger && (isSubstantive || canonicalSources.length > 0)) {
        effectiveSystemPrompt = buildGroundedAskScholarSystemPrompt(canonicalSources, deliverableIntent, cleanStyle);
      } else if (mode === "search") {
        effectiveSystemPrompt = scholarBrain.askSystemPrompt({ kind: "search", style: cleanStyle });
      } else {
        effectiveSystemPrompt = scholarBrain.askSystemPrompt({ kind: "general", base: systemPrompt, style: cleanStyle });
      }

      let assembledUserPrompt = "";
      if (conversationHistoryText) {
        assembledUserPrompt += conversationHistoryText + "\n";
      }
      if (contextBlocks.length > 0) {
        assembledUserPrompt += contextBlocks.join("\n\n") + "\n\n";
      }

      if (files.length > 0 && normalizedImages.length > 0) {
        assembledUserPrompt += `User Inquiry: ${effectivePrompt}\n\nCarefully inspect both the attached visual image(s) and uploaded document(s) above. Directly answer the user's inquiry integrating insights from both the visual evidence and textual content.`;
      } else if (normalizedImages.length > 0) {
        assembledUserPrompt += `User Inquiry: ${effectivePrompt}\n\nCarefully examine the attached image(s) above. Directly describe, analyze, and answer the user's inquiry based on the visual contents, details, structures, and any text visible within the image(s).`;
      } else if (files.length > 0 && mode === "search") {
        assembledUserPrompt += `User Inquiry: ${effectivePrompt}\n\nNote: You have access to both the user's uploaded document(s) and live verified search findings. Clearly distinguish facts derived from the uploaded file from facts obtained via external sources. Ground external facts in the retrieved sources using ${styleDescription}.`;
      } else if (files.length > 0) {
        assembledUserPrompt += `User Inquiry: ${effectivePrompt}\n\nAnalyze the uploaded document above and directly answer the user's inquiry based on the document text.`;
      } else if (useStrictVaultLedger && (isSubstantive || canonicalSources.length > 0)) {
        assembledUserPrompt += `User Inquiry: ${effectivePrompt}\n\nDeliver an authoritative, research-grounded synthesis. Strict requirements:\n1. Only cite sources from the Exclusive Citation Ledger above using verified [CITE:id] tokens.\n2. Do NOT fabricate authors, years, or citations not in the ledger.\n3. State plainly when a statistic has no verified source in the ledger instead of citing it. Never write a tag such as [Unverified Claim] into the prose.\n4. Do NOT output fake word count declarations.`;
      } else if (mode === "search") {
        // The answer and citation rules are in the search system prompt; they are not repeated here.
        assembledUserPrompt += `User Inquiry: ${effectivePrompt}\n\nAnswer from the retrieved sources above.`;
      } else {
        assembledUserPrompt += effectivePrompt;
      }

      if (hasBrowserResult && incomingLlmResult === null) {
        incomingLlmResult = readVerifiedBrowserResult(req, effectiveSystemPrompt, assembledUserPrompt);
      }

      // Prompt size per Ask call (about 4 characters a token), so token savings can be measured.
      console.info(
        `[ask] mode=${mode} sources=${citations.length} history=${conversationHistoryText.length}ch system=${effectiveSystemPrompt.length}ch user=${assembledUserPrompt.length}ch ~${Math.round((effectiveSystemPrompt.length + assembledUserPrompt.length) / 4)}tok`
      );

      // 6. Execute Agent with Multimodal & Model Failover Support
      const availability = incomingLlmResult ? "server" : await aiAvailability(req, normalizedImages.length > 0 ? "vision" : "drafting").catch(() => "server" as const);
      // The browser hand-off carries text only: a model there would be asked about images it never saw.
      if (availability !== "server" && normalizedImages.length > 0) {
        return sendAiFailure(res, availability === "none" ? new NoClientAiProviderError() : new LocalModelUnreachableError(), "The answer");
      }
      const chatHandOff = () => res.status(426).json({
        ...handOffPayload(req, { systemPrompt: effectiveSystemPrompt, userPrompt: assembledUserPrompt, taskType: normalizedImages.length > 0 ? "chat" : "reasoning" }),
        mode,
        canonicalSources,
        deliverableIntent,
        citationStyle: cleanStyle,
      });
      if (availability !== "server") return chatHandOff();

      const wantsStream = req.headers.accept?.includes("text/event-stream") || req.query.stream === "true";
      if (wantsStream && (!normalizedImages || normalizedImages.length === 0)) {
        await scholarBrain.stream(
          req,
          {
            systemPrompt: effectiveSystemPrompt,
            userPrompt: assembledUserPrompt,
            taskClass: "drafting",
          },
          res
        );
        return;
      }

      // `streamTokens: true`: the answer's words go to the browser as the model writes them (SSE
      // `token` events, `reset` when the router switched model). The stream opens on the first
      // token, so a hand-off is still a plain 426; once open, the finished answer (citations
      // checked, references built) is its last event, `complete`, in place of the JSON body.
      const wantsTokens = req.body?.streamTokens === true;
      const answerAbort = new AbortController();
      res.on("close", () => {
        if (!res.writableEnded) answerAbort.abort();
      });
      const answerStream: { sse: SseStream | null } = { sse: null };
      const openAnswerStream = (): SseStream => {
        if (answerStream.sse) return answerStream.sse;
        const sse = openSse(res);
        answerStream.sse = sse;
        activeAnswerStream = sse;
        res.json = ((body: unknown) => {
          const b = body as { ok?: boolean; error?: unknown } | null;
          if (b && b.ok) sse.send({ type: "complete", payload: b });
          else sse.send({ type: "error", message: typeof b?.error === "string" && b.error ? b.error : "The answer could not be finished." });
          sse.close();
          return res;
        }) as typeof res.json;
        return sse;
      };

      let result: { text: string; provider: string; model: string };
      if (incomingLlmResult) {
        result = {
          text: applyScholarGuardrails(incomingLlmResult).text,
          provider: "byok",
          model: "client-router",
        };
      } else {
        try {
          if (normalizedImages.length === 0) {
            const brainRes = await scholarBrain.complete({
              req,
              systemPrompt: effectiveSystemPrompt,
              userPrompt: assembledUserPrompt,
              taskClass: "drafting",
              responseFormat: "text",
              // The browser may be able to run its local model when no cloud connection answers.
              browserFallback: true,
              voice: "conversational",
              signal: answerAbort.signal,
              ...(wantsTokens
                ? {
                    onToken: (text: string) => openAnswerStream().send({ type: "token", text }),
                    onReset: () => answerStream.sse?.send({ type: "reset" }),
                  }
                : {}),
            });
            result = { text: brainRes.text, provider: brainRes.provider, model: brainRes.model };
          } else {
            const text = await brainRun(req, {
              task: "vision",
              systemPrompt: effectiveSystemPrompt,
              userPrompt: assembledUserPrompt,
              images: normalizedImages.map((img: { mimeType: string; data: string }) => ({ mediaType: img.mimeType, data: img.data })),
            });
            result = { text, provider: answeredByLabel(req), model: answeredByLabel(req) };
          }
        } catch (execErr: unknown) {
          // No AI, or the user's local model: the browser runs the prompt (426).
          // A provider failure is reported (502), never silently handed off.
          if (answerStream.sse) {
            // Words were already streamed: the failure is the stream's last event.
            answerStream.sse.send({ type: "error", message: execErr instanceof Error ? execErr.message : "The answer could not be finished." });
            answerStream.sse.close();
            return;
          }
          if (!normalizedImages.length && (execErr instanceof NoClientAiProviderError || execErr instanceof LocalModelUnreachableError || execErr instanceof BrowserAiRequiredError)) return chatHandOff();
          return sendAiFailure(res, execErr, "The answer");
        }
      }

      if (!result.text || !result.text.trim()) {
        if (answerStream.sse) {
          answerStream.sse.send({ type: "error", message: "The AI returned an empty answer." });
          answerStream.sse.close();
          return;
        }
        return sendAiFailure(res, new Error("The AI returned an empty answer."), "The answer");
      }

      // 7. Post-Generation Anti-Hallucination Lock & Quality-Control via scholarBrain (only for strict Vault/Canonical ledger mode)
      if (useStrictVaultLedger && (isSubstantive || canonicalSources.length > 0 || unifiedEvidence.length > 0)) {
        const verifiedItems: VerifiedSourceItem[] = [
          ...unifiedEvidence
            .filter((e) => e.authors && e.authors.length > 0 && e.year)
            .map((e) => ({
              id: e.id,
              authors: e.authors,
              year: String(e.year),
              title: e.title,
              doi: e.doi,
              url: e.url,
              journal: e.venue,
            })),
          ...canonicalSources
            .filter((s) => s.authors && s.authors.length > 0 && s.year)
            .map((s) => ({
              id: s.id,
              authors: s.authors,
              year: String(s.year),
              title: s.title,
              doi: s.doi,
              url: s.url,
              journal: s.venue,
            })),
        ];

        const uniqueVerified = Array.from(new Map(verifiedItems.map((item) => [item.id, item])).values());

        const normalizedStyleKey: CitationStyleKey =
          cleanStyle === "apa" || cleanStyle === "apa7" ? "apa7" :
          cleanStyle === "ieee" ? "ieee" :
          cleanStyle === "harvard" ? "harvard" :
          cleanStyle === "chicago" ? "chicago" :
          cleanStyle === "mla" || cleanStyle === "mla9" ? "mla9" :
          cleanStyle === "vancouver" ? "vancouver" : "apa7";

        const scrubbed = scholarBrain.scrubAndFormatCitations(
          result.text,
          uniqueVerified,
          normalizedStyleKey,
          "en-GB"
        );

        let finalText = scrubbed.formattedText;
        if (
          scrubbed.citedSources.length > 0 &&
          scrubbed.bibliographyMarkdown &&
          !finalText.toLowerCase().includes("## references") &&
          !finalText.toLowerCase().includes("## bibliography")
        ) {
          finalText += `\n\n## References\n\n${scrubbed.bibliographyMarkdown}`;
        }

        const exactWords = countExactWords(finalText);
        const burstiness = evaluateBurstiness(finalText);

        if (deliverableIntent && scrubbed.citedSources.length > 0) {
          deliverableIntent.retrievedSources = scrubbed.citedSources.map((s) => ({
            title: s.title,
            authors: Array.isArray(s.authors) ? s.authors : [s.authors],
            year: s.year,
            doi: s.doi,
            url: s.url,
            venue: s.journal,
          }));
        }

        return res.json({
          ok: true,
          text: finalText,
          provider: result.provider,
          model: result.model,
          mode: deliverableIntent ? "deliverable" : mode,
          citations: scrubbed.citedSources.map((s) => ({
            title: s.title,
            url: s.url,
            doi: s.doi,
            snippet: s.title,
            venue: s.journal,
            year: s.year,
            authors: Array.isArray(s.authors) ? s.authors : [s.authors],
            authorityBadge: "Verified Source",
            isPrimary: true,
            sourceType: "scholarly",
          })),
          citationStyle: cleanStyle,
          wordCount: exactWords,
          verifiedSourcesCount: scrubbed.citedSources.length,
          burstinessMetrics: burstiness,
          recommendedWorkspaceHandoff: deliverableIntent,
        });
      }

      const validated = validateAndRefineCitations(result.text, citations, {
        files,
        images: normalizedImages,
        requireSourcesSection: mode === "search",
        citationStyle: cleanStyle,
      });

      const fallbackWordCount = validated.text.trim().split(/\s+/).filter(Boolean).length;

      res.json({
        ok: true,
        text: validated.text,
        provider: result.provider,
        model: result.model,
        mode,
        citations: validated.citations,
        citationStyle: cleanStyle,
        wordCount: fallbackWordCount,
        verifiedSourcesCount: (validated.citations || []).length,
        peerReviewAudit: validated.peerReviewAudit,
        recommendedWorkspaceHandoff: deliverableIntent,
      });
    } catch (err) {
      if (err instanceof InvalidLlmChallengeError) {
        return res.status(403).json({ ok: false, error: err.message, code: "ai_challenge_invalid" });
      }
      console.error("Agent execution error:", err);
      const message = err instanceof Error ? err.message : String(err);
      const stream = activeAnswerStream as SseStream | null;
      if (stream) {
        stream.send({ type: "error", message: message || "Failed to generate AI response." });
        stream.close();
        return;
      }
      if (res.headersSent) {
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify({ type: "error", message: message || "Failed to generate AI response." })}\n\n`);
          res.end();
        }
        return;
      }
      res.status(500).json({
        ok: false,
        error: message || "Failed to generate AI response.",
        code: "GENERATION_FAILED",
      });
    }
  });


  // Cross-session AskScholar threads (Supabase `ask_threads`; see server/src/askThreads/threadStore.ts)
  const threadUser = (req: Request, res: Response): string | null => {
    const id = (req as Request & { user?: { id?: string } }).user?.id;
    if (!id) {
      res.status(401).json({ ok: false, error: "Sign in to sync conversations." });
      return null;
    }
    return String(id);
  };

  router.get("/threads", requireAuth, async (req: Request, res: Response) => {
    const userId = threadUser(req, res);
    if (!userId) return;
    try {
      const [threads, deletedThreadIds] = await Promise.all([listThreads(userId), listDeletedThreadIds(userId)]);
      res.json({ ok: true, threads, deletedThreadIds });
    } catch (err) {
      console.error("Thread list failed:", err);
      res.status(502).json({ ok: false, error: "Could not load conversations." });
    }
  });

  router.post("/threads", requireAuth, async (req: Request, res: Response) => {
    const userId = threadUser(req, res);
    if (!userId) return;
    const { threads, rejected } = parseThreads(req.body?.threads);
    if (threads.length === 0 && rejected > 0) {
      return res.status(400).json({ ok: false, error: "No valid conversation in the request." });
    }
    try {
      res.json({ ok: true, rejected, threads: await saveThreads(userId, threads) });
    } catch (err) {
      console.error("Thread save failed:", err);
      res.status(502).json({ ok: false, error: "Could not save conversations." });
    }
  });

  router.delete("/threads/:threadId", requireAuth, async (req: Request, res: Response) => {
    const userId = threadUser(req, res);
    if (!userId) return;
    try {
      await deleteThread(userId, String(req.params.threadId).slice(0, 80));
      res.json({ ok: true });
    } catch (err) {
      console.error("Thread delete failed:", err);
      res.status(502).json({ ok: false, error: "Could not delete the conversation." });
    }
  });

  app.use("/api/ai", router);
}
