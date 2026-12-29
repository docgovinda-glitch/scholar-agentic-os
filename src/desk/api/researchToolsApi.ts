/**
 * Typed client for the research tools routes (`/api/research-tools`): Sources
 * Finder, Literature & Gap Mapper and Citation Audit & Auto-Cite. The browser
 * never searches a scholarly index itself; every record comes from these
 * server responses.
 */
import { authedFetch, authedJsonFetch } from "./client.ts";
import { announceAiUnavailable, type AiUnavailableCode } from "../ai/aiUnavailableNotice.ts";
import type { CitationFinding } from "../../domain/research/citationAudit.ts";
import type { RecencyFilter, VerifiedSource } from "../../domain/research/verifiedSource.ts";
import type {
  CitationIntegrityReport,
  ParaphraserDialect,
  ParaphraserStrength,
  ParaphraserTone,
  ProseDiagnostics,
} from "../../domain/research/paraphraser.ts";

/** The AI failure codes this client routes to the app-wide AI Access recovery panel. */
const AI_UNAVAILABLE_CODES: ReadonlySet<string> = new Set([
  "ai_provider_required",
  "ai_unavailable",
  "ai_local_model_unreachable",
]);

function announceAiFailureBody(body: { error?: string; code?: string }): void {
  if (typeof body.code === "string" && AI_UNAVAILABLE_CODES.has(body.code)) {
    announceAiUnavailable({ code: body.code as AiUnavailableCode, message: body.error ?? "" });
  }
}

async function postPublicJson<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/research-tools/preview${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new Error("Could not reach the server. Check your connection, then try again.");
  }
  if (!res.ok) {
    if (res.status === 429) {
      throw new Error("Too many preview requests — wait about a minute or sign in free for higher limits.");
    }
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

async function postJson<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    // authedJsonFetch also speaks the 426 browser hand-off, so a user whose only
    // AI is a local model still gets these AI steps answered in their browser.
    res = await authedJsonFetch(`/api/research-tools${path}`, "POST", body, { signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    if (err instanceof Error && !(err instanceof TypeError) && err.message.trim()) {
      throw err;
    }
    throw new Error(
      "Could not reach the server. Check your connection (and that you are still signed in), then try again.",
    );
  }
  if (!res.ok) {
    if (res.status === 429) {
      throw new Error("Too many requests — this action is rate-limited. Wait about a minute and try again.");
    }
    const errBody = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    // A missing/unreachable AI opens the app-wide recovery panel (AI Access),
    // never a raw developer error string.
    announceAiFailureBody(errBody);
    throw new Error(errBody.error || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export interface FindSourcesRequest {
  title: string;
  objectives?: string[];
  questions?: string[];
  recency?: RecencyFilter;
  limit?: number;
}

export interface FindSourcesResponse {
  sources: Array<VerifiedSource & { summary: string }>;
  queries: Array<{ query: string; origin: { kind: string; index: number; label: string } }>;
  providers?: Array<{ provider: string; count: number; error?: string }>;
  totalMatched?: number;
  preview?: boolean;
  message?: string;
}

export function findSources(req: FindSourcesRequest, signal?: AbortSignal): Promise<FindSourcesResponse> {
  return postJson<FindSourcesResponse>("/find-sources", req, signal);
}

export function findSourcesPreview(req: FindSourcesRequest, signal?: AbortSignal): Promise<FindSourcesResponse> {
  return postPublicJson<FindSourcesResponse>("/find-sources", { ...req, limit: 5 }, signal);
}

export function extractSetup(text: string, signal?: AbortSignal): Promise<{ title: string; objectives: string[]; questions: string[] }> {
  return postJson("/extract-setup", { text }, signal);
}

export function generateObjectives(title: string, signal?: AbortSignal): Promise<{ objectives: string[] }> {
  return postJson("/generate-objectives", { title }, signal);
}

export function generateQuestions(title: string, objectives: string[], signal?: AbortSignal): Promise<{ questions: string[] }> {
  return postJson("/generate-questions", { title, objectives }, signal);
}

export interface SynthesisResponse {
  themes: Array<{ name: string; synthesis: string; sourceIds: string[] }>;
  methodsMatrix: Array<{ approach: string; dataTypes: string; settings: string; sourceIds: string[] }>;
  findings: Array<{ kind: "consensus" | "contradiction"; statement: string; sourceIds: string[] }>;
}

export function synthesizeLiterature(title: string, sources: VerifiedSource[], signal?: AbortSignal): Promise<SynthesisResponse> {
  return postJson("/synthesize", { title, sources }, signal);
}

export interface ResearchGap {
  category: "methodological" | "empirical" | "theoretical" | "population" | "temporal";
  statement: string;
  evidenceSourceIds: string[];
  suggestedQuestion: string;
}

export function mapGaps(title: string, sources: VerifiedSource[], signal?: AbortSignal): Promise<{ gaps: ResearchGap[] }> {
  return postJson("/map-gaps", { title, sources }, signal);
}

export type AuditCitationStyle = "APA" | "MLA" | "Chicago" | "Chicago Notes" | "Harvard" | "IEEE" | "Vancouver";

export interface AuditCitationsResponse {
  citations: CitationFinding[];
  claims: Array<{ sentence: string; start: number; end: number; reason: string; suggestions: VerifiedSource[] }>;
  healthScore: number;
  auditedCitations: number;
  /** Every citation found in the draft, including those past the audit cap. */
  totalCitationsFound?: number;
  /** True when only the first `auditedCitations` of `totalCitationsFound` were audited. */
  truncated?: boolean;
  /** True when run on the signed-out preview route. */
  preview?: boolean;
  /**
   * The audit still runs structurally without an AI, but reports why the
   * matcher/classifier could not run, so the client can offer AI Access.
   */
  aiNotice?: { code: AiUnavailableCode; message: string };
}

export function auditCitations(
  req: { text: string; citationStyle?: AuditCitationStyle; verifyCitations?: boolean; detectClaims?: boolean },
  signal?: AbortSignal,
): Promise<AuditCitationsResponse> {
  return postJson<AuditCitationsResponse>("/audit-citations", req, signal);
}

export function auditCitationsPreview(
  req: { text: string; citationStyle?: AuditCitationStyle },
  signal?: AbortSignal,
): Promise<AuditCitationsResponse> {
  return postPublicJson<AuditCitationsResponse>(
    "/audit-citations",
    { text: req.text, citationStyle: req.citationStyle, verifyCitations: true, detectClaims: false },
    signal,
  );
}

export interface LiteratureReviewRequest {
  title: string;
  sources: VerifiedSource[];
  synthesis?: SynthesisResponse | null;
  gaps?: ResearchGap[];
}

export interface LiteratureReviewStreamHandlers {
  /** One streamed token of the review, as it arrives. */
  onToken?: (token: string) => void;
  /** A status line from the server (model switch, retry). */
  onStatus?: (message: string) => void;
  /** The finished, guardrail-checked text (replaces the streamed draft). */
  onDone?: (text: string) => void;
}

/**
 * Streams the long-form literature review over SSE: tokens arrive as they are
 * generated, the finished (guardrail-checked) text resolves from the promise.
 * `signal` aborts the request and stops the model on the server.
 */
export async function streamLiteratureReview(
  req: LiteratureReviewRequest,
  handlers: LiteratureReviewStreamHandlers = {},
  signal?: AbortSignal,
): Promise<string> {
  let res: Response;
  try {
    res = await authedFetch("/api/research-tools/literature-review", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify(req),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new Error("Could not reach the server. Check your connection, then try again.");
  }
  if (!res.ok) {
    if (res.status === 429) {
      throw new Error("Too many requests — the review is rate-limited. Wait about a minute and try again.");
    }
    const errBody = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    announceAiFailureBody(errBody);
    throw new Error(errBody.error || `Request failed (${res.status})`);
  }
  if (!res.body) throw new Error("The server did not open a review stream. Try again.");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";

  const handleEvent = (eventLine: string, dataLines: string[]): void => {
    const data = dataLines.join("\n");
    if (!data || data === "[DONE]") return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(data) as Record<string, unknown>;
    } catch {
      return;
    }
    if (eventLine === "chunk" || eventLine === "token") {
      const token = typeof parsed.token === "string" ? parsed.token : typeof parsed.text === "string" ? parsed.text : "";
      if (token) {
        fullText += token;
        handlers.onToken?.(token);
      }
      return;
    }
    if (eventLine === "status" || eventLine === "route") {
      const message = typeof parsed.message === "string" ? parsed.message : "";
      if (message) handlers.onStatus?.(message);
      return;
    }
    if (eventLine === "done") {
      const text = typeof parsed.text === "string" ? parsed.text : "";
      if (text) {
        fullText = text;
        handlers.onDone?.(text);
      }
      return;
    }
    if (eventLine === "error") {
      const message =
        typeof parsed.error === "string"
          ? parsed.error
          : typeof parsed.message === "string"
            ? parsed.message
            : "The review stream failed. Try again.";
      throw new Error(message);
    }
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep: number;
    while ((sep = buffer.indexOf("\n\n")) >= 0) {
      const rawEvent = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      let eventLine = "";
      const dataLines: string[] = [];
      for (const line of rawEvent.split("\n")) {
        if (line.startsWith("event:")) eventLine = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
      }
      handleEvent(eventLine, dataLines);
    }
  }
  return fullText;
}

export interface ParaphraseTextRequest {
  text: string;
  tone: ParaphraserTone;
  strength: ParaphraserStrength;
  dialect: ParaphraserDialect;
  preserveCitations: boolean;
  styleSample?: string;
}

export interface ParaphraseTextResponse {
  result: string;
  passesUsed: 1 | 2 | 3;
  before: ProseDiagnostics;
  after: ProseDiagnostics;
  citationIntegrity: CitationIntegrityReport;
  model: string;
}

export function paraphraseText(req: ParaphraseTextRequest, signal?: AbortSignal): Promise<ParaphraseTextResponse> {
  return postJson<ParaphraseTextResponse>("/paraphrase", req, signal);
}

export interface ParaphraseSentenceAlternativesRequest {
  sentence: string;
  surroundingContext: string;
  tone: ParaphraserTone;
  dialect: ParaphraserDialect;
  preserveCitations: boolean;
}

export interface ParaphraseSentenceAlternativesResponse {
  alternatives: string[];
  model: string;
}

export function paraphraseSentenceAlternatives(
  req: ParaphraseSentenceAlternativesRequest,
  signal?: AbortSignal,
): Promise<ParaphraseSentenceAlternativesResponse> {
  return postJson<ParaphraseSentenceAlternativesResponse>("/paraphrase-alternatives", req, signal);
}
