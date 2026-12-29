/**
 * Research tools routes — the HTTP surface behind Sources Finder, the
 * Literature & Gap Mapper and Citation Audit & Auto-Cite.
 *
 * - Every scholarly record comes from the one retrieval path
 *   (`retrieveSources`, or the shared provider adapters for author-year
 *   lookups); nothing is invented here.
 * - Every AI step runs through `scholarBrain` with prompt text from
 *   `scholarBrain.researchToolsPrompts`.
 * - Draft structure facts (citation spans, sentences, insertion) come from the
 *   pure `src/domain/research` modules.
 */
import express, { type Request } from "express";
import { z } from "zod";
import { requireAuth } from "../src/middleware/auth.ts";
import { rateLimit } from "../src/middleware/rateLimit.ts";
import { abortOnClose } from "../src/utils/abortOnClose.ts";
import { scholarBrain } from "../src/services/scholarBrain.ts";
import * as prompts from "../src/services/prompts/researchToolsPrompts.ts";
import { retrieveSources } from "../src/retrieval/retrievalService.ts";
import { scoreRelevance, searchCrossref, searchOpenAlex, searchSemanticScholar, type ProviderOptions } from "../../src/shared/retrieval/providers.ts";
import {
  buildAcademicQueryPlan,
  filterVerifiedSources,
  rankVerifiedSources,
  summarizeFromAbstract,
  toVerifiedSource,
  type RecencyFilter,
  type VerifiedSource,
  type VerifiedSourceRecordInput,
} from "../../src/domain/research/verifiedSource.ts";
import {
  auditHealthScore,
  findCitationSpans,
  findSentences,
  type ClaimFinding,
  type CitationFinding,
  type CitationIssueKind,
} from "../../src/domain/research/citationAudit.ts";
import {
  AI_PROVIDER_REQUIRED_MESSAGE,
  LOCAL_MODEL_UNREACHABLE_MESSAGE,
  LocalModelUnreachableError,
  NoClientAiProviderError,
  sendAiFailure,
} from "../src/ai/aiRouteErrors.ts";

const researchLimiter = rateLimit({ prefix: "research-tools", windowMs: 60_000, max: 20, limitBy: "ip+user" });
const auditLimiter = rateLimit({ prefix: "research-tools-audit", windowMs: 60_000, max: 6, limitBy: "ip+user" });
const paraphraseLimiter = rateLimit({ prefix: "research-tools-paraphrase", windowMs: 60_000, max: 12, limitBy: "ip+user" });
const previewLimiter = rateLimit({ prefix: "research-tools-preview", windowMs: 60_000, max: 10, limitBy: "ip" });

const MAX_AUDIT_CHARS = 60_000;
const MAX_AUDIT_CITATIONS = 24;
const PREVIEW_AUDIT_CHARS = 15_000;
const PREVIEW_AUDIT_CITATIONS = 5;
const PREVIEW_SOURCE_LIMIT = 5;
const MAX_CLAIM_SUGGESTIONS = 3;
/** A single provider lookup that hangs must not hold the whole audit until the proxy times out. */
const PROVIDER_LOOKUP_TIMEOUT_MS = 15_000;
/** Lookups for claim suggestions run together; this bounds the whole audit. */
const MAX_AUDIT_CLAIMS = 6;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

const verifiedSourceSchema = z.object({
  id: z.string(),
  title: z.string(),
  authors: z.array(z.string()).default([]),
  year: z.string().optional(),
  venue: z.string().optional(),
  doi: z.string().optional(),
  url: z.string().optional(),
  abstract: z.string().default(""),
  isPeerReviewed: z.boolean().default(false),
  isOpenAccess: z.boolean().default(false),
  isRetracted: z.boolean().default(false),
  isPreprint: z.boolean().default(false),
  citationCount: z.number().default(0),
  providerSource: z.string().default("imported"),
  relevance: z.number().default(0),
  authorityScore: z.number().default(0),
  objectiveTag: z.string().optional(),
});

const findSourcesSchema = z.object({
  title: z.string().trim().min(8, "Enter a research title or topic.").max(300),
  objectives: z.array(z.string().trim().min(4).max(400)).max(8).optional(),
  questions: z.array(z.string().trim().min(4).max(400)).max(8).optional(),
  recency: z.enum(["any", "last-5-years", "last-10-years"]).default("any"),
  limit: z.number().int().min(5).max(60).default(24),
});

const extractSetupSchema = z.object({
  text: z.string().trim().min(50, "The dropped file did not contain readable text.").max(60_000),
});

const titleSchema = z.object({
  title: z.string().trim().min(8, "Enter a research title or topic.").max(300),
});

const generateQuestionsSchema = z.object({
  title: z.string().trim().min(8).max(300),
  objectives: z.array(z.string().trim().min(4).max(400)).max(8).optional(),
});

const corpusSchema = z.object({
  title: z.string().trim().min(8).max(300),
  sources: z.array(verifiedSourceSchema).min(3, "Approve at least 3 sources before synthesizing.").max(60),
});

const literatureReviewSchema = z.object({
  title: z.string().trim().min(4, "Enter a research title or question.").max(300),
  sources: z.array(verifiedSourceSchema).min(3, "Approve at least 3 sources before writing the review.").max(60),
  synthesis: z.record(z.string(), z.unknown()).nullable().optional(),
  gaps: z.array(z.record(z.string(), z.unknown())).max(12).optional(),
});

const auditSchema = z
  .object({
    text: z.string().trim().min(200, "Paste or drop a draft of at least a few paragraphs.").max(MAX_AUDIT_CHARS),
    citationStyle: z.enum(["APA", "MLA", "Chicago", "Chicago Notes", "Harvard", "IEEE", "Vancouver"]).default("APA"),
    verifyCitations: z.boolean().default(true),
    detectClaims: z.boolean().default(true),
  })
  .refine((d) => d.verifyCitations || d.detectClaims, {
    message: "Select at least one check (verify citations or detect unsupported claims).",
  });

const paraphraseSchema = z.object({
  text: z
    .string()
    .trim()
    .min(30, "Paste at least a sentence or two (30+ characters) to paraphrase.")
    .max(40_000, "Text is over the 40,000-character limit. Split it into smaller sections."),
  tone: z.enum(["academic", "natural", "formal", "concise", "conversational"]).default("academic"),
  strength: z.enum(["light", "balanced", "deep"]).default("balanced"),
  dialect: z.enum(["en-GB", "en-US"]).default("en-GB"),
  preserveCitations: z.boolean().default(true),
  styleSample: z.string().trim().max(3000).optional(),
});

const paraphraseAlternativesSchema = z.object({
  sentence: z.string().trim().min(10, "Select a full sentence to rewrite.").max(1500),
  surroundingContext: z.string().trim().max(2500).default(""),
  tone: z.enum(["academic", "natural", "formal", "concise", "conversational"]).default("academic"),
  dialect: z.enum(["en-GB", "en-US"]).default("en-GB"),
  preserveCitations: z.boolean().default(true),
});

function providerOptions(): ProviderOptions {
  return {
    mailto: process.env.OPENALEX_MAILTO,
    openAlexApiKey: process.env.OPENALEX_API_KEY,
    coreApiKey: process.env.CORE_API_KEY,
  };
}

async function brainJson(
  req: Request,
  taskClass: "summarisation" | "verification" | "classification" | "rule_extraction",
  systemPrompt: string,
  userPrompt: string,
): Promise<Record<string, unknown> | null> {
  // The audit's matcher and claim detector degrade to "no match" / "no claims"
  // when the account has no reachable AI (an answer from a local model comes
  // back through the same call after the browser hand-off); the structural
  // verification against the scholarly indexes still runs and is reported.
  // A structural AI failure (nothing connected, the local model is
  // unreachable, every provider failed) is not degradable: it propagates so
  // the route answers with the app-wide `ai_provider_required` /
  // `ai_unavailable` payload and the client can offer AI Access.
  try {
    return await brainJsonStrict(req, taskClass, systemPrompt, userPrompt);
  } catch (err) {
    if (isStructuredAiFailure(err)) throw err;
    return null;
  }
}

function isStructuredAiFailure(err: unknown): boolean {
  return (
    err instanceof NoClientAiProviderError ||
    err instanceof LocalModelUnreachableError ||
    (err instanceof Error && err.name === "RouterExhaustedError")
  );
}

/** The audit keeps its structural results when no AI can answer (documented behavior), but reports why. */
interface AuditAiNotice {
  code?: "ai_provider_required" | "ai_unavailable" | "ai_local_model_unreachable";
  message?: string;
}

async function brainJsonWithNotice(
  req: Request,
  taskClass: "summarisation" | "verification" | "classification" | "rule_extraction",
  systemPrompt: string,
  userPrompt: string,
  notice: AuditAiNotice,
): Promise<Record<string, unknown> | null> {
  try {
    return await brainJsonStrict(req, taskClass, systemPrompt, userPrompt);
  } catch (err) {
    if (isStructuredAiFailure(err) && !notice.code) {
      notice.code =
        err instanceof NoClientAiProviderError
          ? "ai_provider_required"
          : err instanceof LocalModelUnreachableError
            ? "ai_local_model_unreachable"
            : "ai_unavailable";
      notice.message =
        err instanceof NoClientAiProviderError
          ? AI_PROVIDER_REQUIRED_MESSAGE
          : err instanceof LocalModelUnreachableError
            ? LOCAL_MODEL_UNREACHABLE_MESSAGE
            : (err instanceof Error ? err.message : undefined);
    }
    return null;
  }
}

async function brainJsonStrict(
  req: Request,
  taskClass: "summarisation" | "verification" | "classification" | "rule_extraction",
  systemPrompt: string,
  userPrompt: string,
): Promise<Record<string, unknown> | null> {
  const brainRes = await scholarBrain.complete({
    req,
    browserFallback: true,
    taskClass,
    systemPrompt,
    userPrompt,
    responseFormat: "json",
    voice: "conversational",
  });
  if (brainRes.parsedJson && typeof brainRes.parsedJson === "object") {
    return brainRes.parsedJson as Record<string, unknown>;
  }
  try {
    const parsed = JSON.parse((brainRes.text ?? "").replace(/```(?:json)?/g, "").trim());
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function stringList(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => v.trim())
    .slice(0, max);
}

/** One record per work: normalized DOI, then url, then title+year. */
function dedupeVerified(sources: VerifiedSource[]): VerifiedSource[] {
  const byId = new Map<string, VerifiedSource>();
  const titleYear = new Map<string, VerifiedSource>();
  for (const s of sources) {
    if (s.doi) {
      const key = `doi:${s.doi.toLowerCase()}`;
      const existing = byId.get(key);
      byId.set(key, existing ? mergeVerified(existing, s) : s);
      continue;
    }
    if (s.url) {
      const key = `url:${s.url.replace(/\/+$/, "").toLowerCase()}`;
      if (!byId.has(key)) byId.set(key, s);
      continue;
    }
    const key = `t:${s.title.toLowerCase()}|${s.year ?? ""}`;
    const existing = titleYear.get(key);
    if (!existing) {
      titleYear.set(key, s);
      byId.set(`t:${key}`, s);
    }
  }
  return [...byId.values()];
}

/** Keeps the richest metadata of two records of the same work (merged provider provenance). */
function mergeVerified(a: VerifiedSource, b: VerifiedSource): VerifiedSource {
  return {
    ...a,
    authors: a.authors.length >= b.authors.length ? a.authors : b.authors,
    year: a.year ?? b.year,
    venue: a.venue ?? b.venue,
    doi: a.doi ?? b.doi,
    url: a.url ?? b.url,
    abstract: a.abstract.length >= b.abstract.length ? a.abstract : b.abstract,
    isPeerReviewed: a.isPeerReviewed || b.isPeerReviewed,
    isOpenAccess: a.isOpenAccess || b.isOpenAccess,
    isRetracted: a.isRetracted || b.isRetracted,
    isPreprint: a.isPreprint || b.isPreprint,
    citationCount: Math.max(a.citationCount, b.citationCount),
    providerSource: a.providerSource === b.providerSource ? a.providerSource : `${a.providerSource}+${b.providerSource}`,
    relevance: Math.max(a.relevance, b.relevance),
    objectiveTag: a.objectiveTag ?? b.objectiveTag,
  };
}

async function executeFindSources(params: {
  title: string;
  objectives: string[];
  questions: string[];
  recency: RecencyFilter;
  limit: number;
}) {
  const { title, objectives, questions, recency, limit } = params;
  const plan = buildAcademicQueryPlan(title, objectives, questions, 4);
  const settled = await Promise.allSettled(
    plan.map((p) =>
      retrieveSources({ query: p.query, mode: "scholarly", limit: Math.max(12, Math.ceil(limit / 2)), candidateBudget: 40 })
        .then((r) => ({ plan: p, response: r })),
    ),
  );
  const collected: VerifiedSource[] = [];
  const providers: Array<{ provider: string; count: number; error?: string }> = [];
  for (const item of settled) {
    if (item.status !== "fulfilled") continue;
    for (const report of item.value.response.providers) {
      const existing = providers.find((p) => p.provider === report.provider);
      if (existing) existing.count += report.count;
      else providers.push({ provider: String(report.provider), count: report.count, error: report.error });
    }
    for (const record of item.value.response.results) {
      // Re-score every candidate against the overall research title so unanchored or tangential hits cannot outrank core literature.
      const titleRel = scoreRelevance(title, record.title || "", record.snippet || "", {
        citedByCount: record.citedByCount,
        year: typeof record.year === "number" ? record.year : Number(record.year) || undefined,
      });
      if (titleRel.keywordCount >= 2 && titleRel.ratio < 0.34) continue;
      const combinedRelevance = Math.round(titleRel.score * 0.75 + Math.min(100, record.relevance) * 0.25);
      const verified = toVerifiedSource(
        record as VerifiedSourceRecordInput,
        String(record.provider),
        combinedRelevance,
        item.value.plan.origin.label,
      );
      if (verified) collected.push(verified);
    }
  }
  const filtered = filterVerifiedSources(dedupeVerified(collected), { recency });
  const ranked = rankVerifiedSources(filtered).slice(0, limit);
  const sources = ranked.map((s) => ({ ...s, summary: summarizeFromAbstract(s, title) }));
  return {
    sources,
    totalMatched: filtered.length,
    queries: plan.map((p) => ({ query: p.query, origin: p.origin })),
    providers,
  };
}

async function lookupCandidatesForSpan(
  span: ReturnType<typeof findCitationSpans>[number],
  sentenceContext = "",
): Promise<{ candidates?: VerifiedSource[]; earlyFinding?: CitationFinding }> {
  const surname = span.authors[0] ?? "";
  if (!surname) {
    if (span.numbers) {
      return {
        earlyFinding: {
          span,
          status: "flagged",
          issue: "metadata_incomplete",
          note: `A numeric in-text citation (${span.raw}) — check it points at the right entry in your numbered reference list; the scholarly indexes cannot verify it by number alone.`,
        },
      };
    }
    return { earlyFinding: { span, status: "flagged", issue: "not_found", note: "The citation's author could not be read." } };
  }
  const contextKeywords = sentenceContext
    .replace(span.raw, " ")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 4 && !/^(?:these|those|their|there|which|where|about|after|before|between|through|during|because|however|could|would|should|being|other|first|second|third|using|based|study|paper|notes|argues|found|shows|states|points|according)$/.test(w))
    .slice(0, 3)
    .join(" ");
  const lookup = `${surname} ${span.year ?? ""} ${contextKeywords}`.trim();
  const shortLookup = `${surname} ${span.year ?? ""}`.trim();
  const [crossref, openalex, semantic] = await Promise.allSettled([
    withTimeout(
      searchCrossref(lookup, 10, 1, { ...providerOptions(), extraParams: { "query.author": surname } }),
      PROVIDER_LOOKUP_TIMEOUT_MS,
      "Crossref lookup",
    ),
    withTimeout(searchOpenAlex(shortLookup, 10, 1, providerOptions()), PROVIDER_LOOKUP_TIMEOUT_MS, "OpenAlex lookup"),
    withTimeout(searchSemanticScholar(shortLookup, 10, providerOptions()), PROVIDER_LOOKUP_TIMEOUT_MS, "Semantic Scholar lookup"),
  ]);
  if (crossref.status === "rejected" && openalex.status === "rejected" && semantic.status === "rejected") {
    return {
      earlyFinding: {
        span,
        status: "flagged",
        issue: "metadata_incomplete",
        note: "The scholarly indexes could not be reached for this citation just now. Run the audit again to verify it.",
      },
    };
  }
  const records: Array<{ record: VerifiedSourceRecordInput; provider: string }> = [];
  for (const settled of [crossref, openalex, semantic]) {
    if (settled.status === "fulfilled") {
      for (const item of settled.value.items) records.push({ record: item, provider: settled.value.provider });
    }
  }
  const candidates = dedupeVerified(
    records
      .map((r) => toVerifiedSource(r.record, r.provider, 50))
      .filter((v): v is VerifiedSource => v !== null),
  )
    .sort((a, b) => {
      const sDiff = surnameSimilarity(a, surname) - surnameSimilarity(b, surname);
      if (sDiff !== 0) return sDiff;
      const yA = span.year && a.year === span.year ? 0 : 1;
      const yB = span.year && b.year === span.year ? 0 : 1;
      if (yA !== yB) return yA - yB;
      return b.citationCount - a.citationCount;
    })
    .slice(0, 6);

  if (candidates.length === 0) {
    return {
      earlyFinding: {
        span,
        status: "flagged",
        issue: "not_found",
        note: "No record in the scholarly indexes matches this author and year; it may be hallucinated or mistyped.",
      },
    };
  }
  return { candidates };
}

function verifySpanDeterministic(
  span: ReturnType<typeof findCitationSpans>[number],
  candidates: VerifiedSource[],
): CitationFinding {
  const surname = span.authors[0] ?? "";
  const exactMatches = candidates.filter(
    (c) => surnameSimilarity(c, surname) === 0 && (!span.year || c.year === span.year),
  );
  const retracted = exactMatches.find((c) => c.isRetracted);
  if (retracted && !exactMatches.some((c) => !c.isRetracted)) {
    return {
      span,
      status: "flagged",
      issue: "retracted",
      note: "This paper has been retracted; do not cite it.",
      replacement: candidates.find((c) => !c.isRetracted),
    };
  }
  const matched = exactMatches.find((c) => !c.isRetracted);
  if (matched) {
    return { span, status: "verified", replacement: matched };
  }
  const plausibleReplacement = candidates.find(
    (c) => !c.isRetracted && isPlausibleReplacement(c, surname, span.year, ""),
  );
  return {
    span,
    status: "flagged",
    issue: "not_found",
    note: "No exact author/year match found in Crossref, OpenAlex, or Semantic Scholar.",
    ...(plausibleReplacement ? { replacement: plausibleReplacement } : {}),
  };
}

export function registerResearchToolsRoutes(app: express.Application) {
  const previewRouter = express.Router();
  previewRouter.use(previewLimiter);

  /** Signed-out preview: returns top 5 verified sources with zero LLM calls. */
  previewRouter.post("/find-sources", async (req, res) => {
    const parsed = findSourcesSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid request." });
    }
    const { title, objectives = [], questions = [], recency } = parsed.data;
    const result = await executeFindSources({
      title,
      objectives,
      questions,
      recency: recency as RecencyFilter,
      limit: PREVIEW_SOURCE_LIMIT,
    });
    if (result.sources.length === 0) {
      return res.json({
        sources: [],
        queries: result.queries,
        providers: result.providers,
        totalMatched: 0,
        preview: true,
        message: "No verified scholarly sources matched. Try a narrower title or add objectives.",
      });
    }
    return res.json({ ...result, preview: true });
  });

  /** Signed-out preview: verifies up to 5 citations against Crossref/Semantic Scholar with zero LLM calls. */
  previewRouter.post("/audit-citations", async (req, res) => {
    const parsed = auditSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid request." });
    }
    const text = parsed.data.text.slice(0, PREVIEW_AUDIT_CHARS);
    const { citationStyle } = parsed.data;
    const allCitations = findCitationSpans(text, citationStyle);
    const citations = allCitations.slice(0, PREVIEW_AUDIT_CITATIONS);

    const citationFindings: CitationFinding[] = new Array(citations.length);
    let nextIndex = 0;
    const workers = Array.from({ length: Math.min(4, citations.length) }, async () => {
      for (;;) {
        const i = nextIndex++;
        if (i >= citations.length) break;
        const span = citations[i];
        try {
          const { candidates, earlyFinding } = await lookupCandidatesForSpan(span);
          citationFindings[i] = earlyFinding ?? verifySpanDeterministic(span, candidates ?? []);
        } catch {
          citationFindings[i] = {
            span,
            status: "flagged",
            issue: "metadata_incomplete",
            note: "The scholarly indexes could not be reached for this citation just now. Run the audit again to verify it.",
          };
        }
      }
    });
    await Promise.all(workers);

    const verified = citationFindings.filter((f) => f.status === "verified").length;
    return res.json({
      citations: citationFindings.map((f) => ({
        ...f,
        span: { start: f.span.start, end: f.span.end, raw: f.span.raw, authors: f.span.authors, year: f.span.year, numbers: f.span.numbers },
      })),
      claims: [],
      healthScore: auditHealthScore(citationFindings.length, citationFindings.length - verified, 0),
      auditedCitations: citationFindings.length,
      totalCitationsFound: allCitations.length,
      truncated: allCitations.length > citationFindings.length,
      preview: true,
      aiNotice: {
        code: "ai_provider_required",
        message: "Free preview verifies up to 5 citations against Crossref & Semantic Scholar. Sign in free to audit full drafts, detect unsupported claims with AI, and auto-insert citations.",
      },
    });
  });

  app.use("/api/research-tools/preview", previewRouter);

  const router = express.Router();
  router.use(requireAuth, researchLimiter);

  /**
   * Sources Finder step 2: verified reading list. Queries are expanded from
   * the title and each objective/RQ (deterministic), every query runs through
   * the one retrieval path, records are deduped across providers, retracted
   * works are dropped and the balanced authority ranking orders the list.
   */
  router.post("/find-sources", async (req, res) => {
    const parsed = findSourcesSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid request." });
    }
    const { title, objectives = [], questions = [], recency, limit } = parsed.data;
    const result = await executeFindSources({
      title,
      objectives,
      questions,
      recency: recency as RecencyFilter,
      limit,
    });
    if (result.sources.length === 0) {
      return res.json({
        sources: [],
        queries: result.queries,
        providers: result.providers,
        message: "No verified scholarly sources matched. Try a narrower title or add objectives.",
      });
    }
    return res.json({ sources: result.sources, queries: result.queries, providers: result.providers });
  });

  /** Sources Finder quick-fill: extract title/objectives/questions from a dropped file's text. */
  router.post("/extract-setup", async (req, res) => {
    const parsed = extractSetupSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid request." });
    }
    let result: Record<string, unknown> | null;
    try {
      result = await brainJson(req, "rule_extraction", prompts.EXTRACT_SETUP_SYSTEM, prompts.extractSetupPrompt(parsed.data.text));
    } catch (err) {
      sendAiFailure(res, err, "The setup could not be read");
      return;
    }
    const extracted = (result ?? {}) as { title?: unknown; objectives?: unknown; questions?: unknown };
    const title = typeof extracted.title === "string" && extracted.title.trim() ? extracted.title.trim().slice(0, 300) : "";
    const objectives = stringList(extracted.objectives, 4);
    const questions = stringList(extracted.questions, 4);
    if (!title && objectives.length === 0 && questions.length === 0) {
      return res.status(502).json({ error: "The AI could not read a research setup from this file. Fill the fields yourself and continue." });
    }
    return res.json({ title, objectives, questions });
  });

  router.post("/generate-objectives", async (req, res) => {
    const parsed = titleSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid request." });
    }
    let result: Record<string, unknown> | null;
    try {
      result = await brainJson(req, "verification", prompts.GENERATE_OBJECTIVES_SYSTEM, prompts.generateObjectivesPrompt(parsed.data.title));
    } catch (err) {
      sendAiFailure(res, err, "Objectives could not be drafted");
      return;
    }
    const objectives = stringList((result ?? {}).objectives, 4);
    if (objectives.length === 0) {
      return res.status(502).json({ error: "The AI could not draft objectives just now. Write your own, or try again." });
    }
    return res.json({ objectives });
  });

  router.post("/generate-questions", async (req, res) => {
    const parsed = generateQuestionsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid request." });
    }
    let result: Record<string, unknown> | null;
    try {
      result = await brainJson(
        req,
        "verification",
        prompts.GENERATE_QUESTIONS_SYSTEM,
        prompts.generateQuestionsPrompt(parsed.data.title, parsed.data.objectives ?? []),
      );
    } catch (err) {
      sendAiFailure(res, err, "Research questions could not be drafted");
      return;
    }
    const questions = stringList((result ?? {}).questions, 4);
    if (questions.length === 0) {
      return res.status(502).json({ error: "The AI could not draft research questions just now. Write your own, or try again." });
    }
    return res.json({ questions });
  });

  const corpusJson = (sources: VerifiedSource[]) =>
    JSON.stringify(
      sources.map((s, i) => ({
        index: i + 1,
        id: s.id,
        title: s.title,
        authors: s.authors,
        year: s.year,
        venue: s.venue,
        doi: s.doi,
        isRetracted: s.isRetracted,
        abstract: s.abstract.slice(0, 900),
      })),
    );

  const indexToId = (sources: VerifiedSource[], index: unknown): string | null =>
    typeof index === "number" && Number.isInteger(index) && index >= 1 && index <= sources.length
      ? sources[index - 1].id
      : null;

  const indexesToIds = (sources: VerifiedSource[], value: unknown): string[] => {
    if (!Array.isArray(value)) return [];
    const ids: string[] = [];
    for (const index of value) {
      const id = indexToId(sources, index);
      if (id) ids.push(id);
    }
    return [...new Set(ids)];
  };

  /** Literature & Gap Mapper step 3: thematic synthesis locked to the approved corpus. */
  router.post("/synthesize", async (req, res) => {
    const parsed = corpusSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid request." });
    }
    const sources = parsed.data.sources;
    let result: Record<string, unknown> | null;
    try {
      result = await brainJson(req, "summarisation", prompts.SYNTHESIZE_SYSTEM, prompts.synthesizePrompt(parsed.data.title, corpusJson(sources)));
    } catch (err) {
      sendAiFailure(res, err, "The synthesis could not be written");
      return;
    }
    const raw = (result ?? {}) as {
      themes?: unknown;
      methodsMatrix?: unknown;
      findings?: unknown;
    };
    const themes = (Array.isArray(raw.themes) ? raw.themes : []).map((t) => t as Record<string, unknown>)
      .filter((t) => typeof t.name === "string" && typeof t.synthesis === "string")
      .map((t) => ({
        name: String(t.name),
        synthesis: String(t.synthesis),
        sourceIds: indexesToIds(sources, t.sourceIndexes),
      }))
      .filter((t) => t.sourceIds.length > 0);
    const methodsMatrix = (Array.isArray(raw.methodsMatrix) ? raw.methodsMatrix : []).map((m) => m as Record<string, unknown>)
      .filter((m) => typeof m.approach === "string")
      .map((m) => ({
        approach: String(m.approach),
        dataTypes: typeof m.dataTypes === "string" ? m.dataTypes : "",
        settings: typeof m.settings === "string" ? m.settings : "",
        sourceIds: indexesToIds(sources, m.sourceIndexes),
      }));
    const findings = (Array.isArray(raw.findings) ? raw.findings : []).map((f) => f as Record<string, unknown>)
      .filter((f) => typeof f.statement === "string" && (f.kind === "consensus" || f.kind === "contradiction"))
      .map((f) => ({
        kind: f.kind as "consensus" | "contradiction",
        statement: String(f.statement),
        sourceIds: indexesToIds(sources, f.sourceIndexes),
      }))
      .filter((f) => f.sourceIds.length > 0);
    if (themes.length === 0) {
      return res.status(502).json({ error: "The AI could not synthesize this corpus just now. Try again in a moment." });
    }
    return res.json({ themes, methodsMatrix, findings });
  });

  /** Literature & Gap Mapper step 3: categorized, evidence-locked research gaps. */
  router.post("/map-gaps", async (req, res) => {
    const parsed = corpusSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid request." });
    }
    const sources = parsed.data.sources;
    let result: Record<string, unknown> | null;
    try {
      result = await brainJson(req, "classification", prompts.MAP_GAPS_SYSTEM, prompts.mapGapsPrompt(parsed.data.title, corpusJson(sources)));
    } catch (err) {
      sendAiFailure(res, err, "The gap map could not be written");
      return;
    }
    const rawGaps: unknown[] = Array.isArray((result ?? {}).gaps) ? ((result ?? {}).gaps as unknown[]) : [];
    const gaps = rawGaps
      .map((g) => g as Record<string, unknown>)
      .filter((g) => typeof g.statement === "string" && typeof g.suggestedQuestion === "string")
      .map((g) => {
        const category =
          g.category === "methodological" || g.category === "empirical" || g.category === "theoretical" || g.category === "population" || g.category === "temporal"
            ? (g.category as "methodological" | "empirical" | "theoretical" | "population" | "temporal")
            : "empirical";
        return {
          category,
          statement: String(g.statement),
          evidenceSourceIds: indexesToIds(sources, g.evidenceIndexes),
          suggestedQuestion: String(g.suggestedQuestion),
        };
      })
      .filter((g) => g.evidenceSourceIds.length > 0);
    if (gaps.length === 0) {
      return res.status(502).json({ error: "The AI could not map gaps from this corpus just now. Try again in a moment." });
    }
    return res.json({ gaps });
  });

  /**
   * Literature & Gap Mapper step 4: the long-form, submission-ready
   * literature review, streamed token by token over SSE (scholarBrain.stream
   * flushes the headers and heartbeats itself, and aborts the model when the
   * client goes away). Grounded in the same screened corpus as the synthesis
   * and gaps; the synthesis/gap JSON is passed as context, never invented.
   */
  router.post("/literature-review", async (req, res) => {
    const parsed = literatureReviewSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid request." });
    }
    const { title, sources, synthesis, gaps } = parsed.data;
    const synthesisText =
      synthesis && Object.keys(synthesis).length > 0
        ? JSON.stringify(synthesis)
        : "None yet — derive the major themes yourself from the corpus.";
    const gapsText =
      Array.isArray(gaps) && gaps.length > 0
        ? JSON.stringify(gaps)
        : "None yet — state only the gaps the corpus records themselves expose.";
    try {
      await scholarBrain.stream(
        req,
        {
          systemPrompt: prompts.LITERATURE_REVIEW_SYSTEM,
          userPrompt: prompts.literatureReviewPrompt(title, corpusJson(sources), synthesisText, gapsText),
          taskClass: "drafting",
          maxTokens: 8000,
        },
        res,
      );
    } catch {
      // scholarBrain.stream already sent an error event and closed the stream.
    }
  });

  /**
   * Citation Audit step 2: verify every citation in the draft (author–year
   * or IEEE/Vancouver numeric) against real scholarly records and flag
   * unsupported claims. The structure (spans, sentences) is computed here; the
   * model only matches and classifies. Lookups run with bounded concurrency so
   * a draft with many citations does not stretch into a proxy timeout.
   */
  router.post("/audit-citations", auditLimiter, async (req, res) => {
    const parsed = auditSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid request." });
    }
    const { text, citationStyle, verifyCitations, detectClaims } = parsed.data;
    const sentences = findSentences(text);
    const allCitations = verifyCitations ? findCitationSpans(text, citationStyle) : [];
    const citations = allCitations.slice(0, MAX_AUDIT_CITATIONS);
    const aiNotice: AuditAiNotice = {};

    const verifyOne = async (span: (typeof allCitations)[number]): Promise<CitationFinding> => {
      try {
        const sentence = sentences.find((s) => span.start >= s.start && span.end <= s.end)?.text ?? "";
        const { candidates, earlyFinding } = await lookupCandidatesForSpan(span, sentence);
        if (earlyFinding || !candidates) return earlyFinding!;
        const match = await brainJsonWithNotice(
          req,
          "classification",
          prompts.MATCH_CITATION_SYSTEM,
          prompts.matchCitationPrompt(
            span.raw,
            sentence,
            JSON.stringify(candidates.map((c, i) => ({ index: i + 1, title: c.title, authors: c.authors, year: c.year, venue: c.venue, doi: c.doi, isRetracted: c.isRetracted, abstract: c.abstract.slice(0, 600) }))),
          ),
          aiNotice,
        );
        const matchIndex = typeof (match ?? {}).matchIndex === "number" ? (match as { matchIndex: number }).matchIndex : -1;
        const matched = matchIndex >= 1 && matchIndex <= candidates.length ? candidates[matchIndex - 1] : null;
        if (matched && !matched.isRetracted && (match as { claimSupported?: boolean } | null)?.claimSupported !== false) {
          return { span, status: "verified", replacement: matched };
        }
        const issue: CitationIssueKind = matched?.isRetracted
          ? "retracted"
          : matched
            ? "claim_not_supported"
            : "not_found";
        const surname = span.authors[0] ?? "";
        const plausibleReplacement = candidates.find(
          (c) =>
            c.id !== matched?.id &&
            !c.isRetracted &&
            isPlausibleReplacement(c, surname, span.year, sentence),
        );
        return {
          span,
          status: "flagged",
          issue,
          note:
            issue === "retracted"
              ? "This paper has been retracted; do not cite it."
              : issue === "claim_not_supported"
                ? "The work exists, but its abstract does not support the sentence it is attached to."
                : (typeof (match ?? {}).issue === "string" ? String((match as { issue?: unknown }).issue) : "No scholarly record matches this citation."),
          ...(plausibleReplacement ? { replacement: plausibleReplacement } : {}),
        };
      } catch {
        // A failed lookup for one citation must not fail the whole audit:
        // the finding stays actionable and a retry can verify it.
        return {
          span,
          status: "flagged",
          issue: "metadata_incomplete",
          note: "The scholarly indexes could not be reached for this citation just now. Run the audit again to verify it.",
        };
      }
    };

    // Bounded concurrency: 4 lookups at a time, findings keep the draft's order.
    const citationFindings: CitationFinding[] = new Array(citations.length);
    let nextIndex = 0;
    const workers = Array.from({ length: Math.min(4, citations.length) }, async () => {
      for (;;) {
        const i = nextIndex++;
        if (i >= citations.length) break;
        citationFindings[i] = await verifyOne(citations[i]);
      }
    });
    await Promise.all(workers);

    const claimFindings: ClaimFinding[] = [];
    if (detectClaims) {
      const claimsResult = await brainJsonWithNotice(req, "classification", prompts.DETECT_CLAIMS_SYSTEM, prompts.detectClaimsPrompt(text), aiNotice);
      const rawClaims = (claimsResult ?? {}).claims;
      const claimSentences = Array.isArray(rawClaims)
        ? (rawClaims as unknown[]).map((c) => (typeof c === "string" ? c : (c as { sentence?: unknown })?.sentence))
        : [];
      const claims = stringList(claimSentences, MAX_AUDIT_CLAIMS);
      // Suggestion lookups run together (each bounded by a timeout) so a slow
      // provider cannot stretch the audit into a proxy timeout.
      const claimResults = await Promise.all(
        claims.map(async (claim) => {
          const sentence = sentences.find((s) => s.text === claim.trim()) ?? sentences.find((s) => s.text.includes(claim.trim()));
          if (!sentence || sentence.citationCount > 0) return null;
          const suggestionQuery = claim.replace(/\s+/g, " ").slice(0, 160);
          try {
            const retrieval = await withTimeout(
              retrieveSources({ query: suggestionQuery, mode: "scholarly", limit: 9, candidateBudget: 24 }),
              PROVIDER_LOOKUP_TIMEOUT_MS,
              "Claim suggestion lookup",
            );
            const suggestions = rankVerifiedSources(
              dedupeVerified(
                retrieval.results
                  .map((r) => toVerifiedSource(r as VerifiedSourceRecordInput, String(r.provider), r.relevance))
                  .filter((v): v is VerifiedSource => v !== null),
              ).filter((s) => !s.isRetracted),
            ).slice(0, MAX_CLAIM_SUGGESTIONS);
            if (suggestions.length > 0) {
              return {
                sentence,
                reason: "A factual assertion a reader would expect a scholarly source for.",
                suggestions,
              } satisfies ClaimFinding;
            }
          } catch {
            // One unreachable provider must not fail the audit; the claim is simply not suggested for.
          }
          return null;
        }),
      );
      for (const finding of claimResults) {
        if (finding) claimFindings.push(finding);
      }
    }

    const verified = citationFindings.filter((f) => f.status === "verified").length;
    return res.json({
      citations: citationFindings.map((f) => ({ ...f, span: { start: f.span.start, end: f.span.end, raw: f.span.raw, authors: f.span.authors, year: f.span.year, numbers: f.span.numbers } })),
      claims: claimFindings.map((c) => ({ sentence: c.sentence.text, start: c.sentence.start, end: c.sentence.end, reason: c.reason, suggestions: c.suggestions })),
      healthScore: auditHealthScore(citationFindings.length, citationFindings.length - verified, claimFindings.length),
      auditedCitations: citationFindings.length,
      totalCitationsFound: allCitations.length,
      truncated: allCitations.length > citationFindings.length,
      ...(aiNotice.code ? { aiNotice: { code: aiNotice.code, message: aiNotice.message ?? "" } } : {}),
    });

  });

  /**
   * Paraphraser workspace: multi-pass diagnostic-guided paraphrasing via scholarBrain.
   * Preserves citations/figures, strips invisible Unicode chars, and returns measured
   * before/after stylometric diagnostics (burstiness, clichés, openers, lexical diversity).
   */
  router.post("/paraphrase", paraphraseLimiter, async (req, res) => {
    const parsed = paraphraseSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid paraphrase request." });
    }
    const signal = abortOnClose(req);
    try {
      const output = await scholarBrain.paraphraseText({
        req,
        text: parsed.data.text,
        tone: parsed.data.tone,
        strength: parsed.data.strength,
        dialect: parsed.data.dialect,
        preserveCitations: parsed.data.preserveCitations,
        styleSample: parsed.data.styleSample,
        signal,
      });
      if (!output.result.trim()) {
        return res.status(502).json({ error: "The AI returned empty text. Try again in a moment." });
      }
      return res.json(output);
    } catch (err) {
      if (signal.aborted || res.writableEnded) return;
      sendAiFailure(res, err, "The text could not be paraphrased");
      return;
    }
  });

  /**
   * Paraphraser workspace: generate 3 distinct rewrites for a single clicked sentence.
   */
  router.post("/paraphrase-alternatives", paraphraseLimiter, async (req, res) => {
    const parsed = paraphraseAlternativesSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid sentence rewrite request." });
    }
    const signal = abortOnClose(req);
    try {
      const output = await scholarBrain.paraphraseSentenceAlternatives({
        req,
        sentence: parsed.data.sentence,
        surroundingContext: parsed.data.surroundingContext,
        tone: parsed.data.tone,
        dialect: parsed.data.dialect,
        preserveCitations: parsed.data.preserveCitations,
        signal,
      });
      if (output.alternatives.length === 0) {
        return res.status(502).json({ error: "Could not generate sentence alternatives just now. Try again." });
      }
      return res.json(output);
    } catch (err) {
      if (signal.aborted || res.writableEnded) return;
      sendAiFailure(res, err, "Sentence alternatives could not be generated");
      return;
    }
  });

  app.use("/api/research-tools", router);
}

/** Rank helper: how well a candidate's authors contain the cited surname as a real author name (not an affiliation). */
function surnameSimilarity(source: VerifiedSource, surname: string): number {
  const clean = surname.replace(/['’]s$/i, "").trim().toLowerCase();
  if (!clean) return 1;
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const wordRe = new RegExp(`(?:^|[^a-z])${escaped}(?:$|[^a-z])`, "i");
  const hit = source.authors.some((a) => {
    if (/\b(?:university|school of|department of|faculty of|institute of|college of)\b/i.test(a)) return false;
    return wordRe.test(a);
  });
  return hit ? 0 : 1;
}

/** Only suggest a replacement when the candidate actually matches the cited surname AND either the year (±2) or sentence topic. */
function isPlausibleReplacement(
  candidate: VerifiedSource,
  surname: string,
  year: string | undefined,
  sentence: string,
): boolean {
  if (surnameSimilarity(candidate, surname) !== 0) return false;
  if (year && candidate.year) {
    const diff = Math.abs(Number(year) - Number(candidate.year));
    if (Number.isFinite(diff) && diff <= 2) return true;
  }
  if (!sentence.trim()) return false;
  const rel = scoreRelevance(sentence, candidate.title, candidate.abstract);
  return rel.titleMatches >= 1 || rel.ratio >= 0.3;
}
