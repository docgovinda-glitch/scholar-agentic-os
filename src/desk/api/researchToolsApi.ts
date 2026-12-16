/**
 * Typed client for the research tools routes (`/api/research-tools`): Sources
 * Finder, Literature & Gap Mapper and Citation Audit & Auto-Cite. The browser
 * never searches a scholarly index itself; every record comes from these
 * server responses.
 */
import { authedJsonFetch } from "./client.ts";
import type { CitationFinding } from "../../domain/research/citationAudit.ts";
import type { RecencyFilter, VerifiedSource } from "../../domain/research/verifiedSource.ts";

async function postJson<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  // authedJsonFetch also speaks the 426 browser hand-off, so a user whose only
  // AI is a local model still gets these AI steps answered in their browser.
  const res = await authedJsonFetch(`/api/research-tools${path}`, "POST", body, { signal });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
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
  message?: string;
}

export function findSources(req: FindSourcesRequest, signal?: AbortSignal): Promise<FindSourcesResponse> {
  return postJson<FindSourcesResponse>("/find-sources", req, signal);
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

export interface AuditCitationsResponse {
  citations: CitationFinding[];
  claims: Array<{ sentence: string; start: number; end: number; reason: string; suggestions: VerifiedSource[] }>;
  healthScore: number;
  auditedCitations: number;
}

export function auditCitations(
  req: { text: string; citationStyle?: "APA" | "MLA" | "Chicago"; verifyCitations?: boolean; detectClaims?: boolean },
  signal?: AbortSignal,
): Promise<AuditCitationsResponse> {
  return postJson<AuditCitationsResponse>("/audit-citations", req, signal);
}
