/**
 * Projects for the research tools (Sources Finder, Literature & Gap Mapper):
 * browser-draft projects (the ephemeral store) whose `answers` carry the whole
 * workspace state, so a search or a synthesis is never lost when the person
 * navigates away. Each draft carries the workspace's own outputTypeId
 * (`SOURCES-FINDER` / `LITERATURE-GAP-MAPPER`), which is also how the project
 * list knows to reopen the right workspace instead of a writing project.
 */
import {
  createEphemeralProject,
  getEphemeralProject,
  updateEphemeralProject,
} from "../ephemeralProjectStore.ts";
import type { RecencyFilter, VerifiedSource } from "../../domain/research/verifiedSource.ts";
import type { ResearchGap, SynthesisResponse } from "../api/researchToolsApi.ts";
import type { AskCitationStyleId } from "../scholarCitationEngine.ts";

export type ResearchWorkspaceKind = "sources-finder" | "literature-gap-mapper";

export const SOURCES_FINDER_OUTPUT_TYPE = "SOURCES-FINDER";
export const LITERATURE_GAP_MAPPER_OUTPUT_TYPE = "LITERATURE-GAP-MAPPER";

const RESEARCH_WORKSPACE_ROUTES: Record<string, string> = {
  [SOURCES_FINDER_OUTPUT_TYPE]: "/sources-finder",
  [LITERATURE_GAP_MAPPER_OUTPUT_TYPE]: "/literature-gap-mapper",
};

/** The workspace route a research-tool project reopens, or null for any other project. */
export function researchWorkspaceRoute(outputTypeId: string | undefined): string | null {
  if (!outputTypeId) return null;
  return RESEARCH_WORKSPACE_ROUTES[outputTypeId] ?? null;
}

export function isResearchToolsProject(outputTypeId: string | undefined): boolean {
  return researchWorkspaceRoute(outputTypeId) !== null;
}

export interface SourcesFinderProjectState {
  title: string;
  objectives: string[];
  questions: string[];
  recency: RecencyFilter;
  citationStyle: AskCitationStyleId;
  sources: Array<VerifiedSource & { summary?: string }>;
  selectedIds: string[];
  filterTag: string;
  peerReviewedOnly: boolean;
  openAccessOnly: boolean;
}

export interface LiteratureGapProjectState {
  title: string;
  questions: string[];
  recency: RecencyFilter;
  citationStyle: AskCitationStyleId;
  corpus: Array<VerifiedSource & { summary?: string; pinned?: boolean; imported?: boolean }>;
  synthesis: SynthesisResponse | null;
  gaps: ResearchGap[];
  literatureReview: string;
  /** The furthest step the person reached, so reopening lands where they left. */
  stage: 1 | 2 | 3 | 4;
}

const STATE_KEY = "researchToolsState";

export function createResearchProject(kind: ResearchWorkspaceKind, title: string): string {
  const outputTypeId = kind === "sources-finder" ? SOURCES_FINDER_OUTPUT_TYPE : LITERATURE_GAP_MAPPER_OUTPUT_TYPE;
  const project = createEphemeralProject(outputTypeId, title || "Untitled research");
  return project.projectId;
}

/** Persists the workspace state (and the sidebar title) on the draft project. */
export function saveResearchProjectState(
  projectId: string,
  title: string,
  state: Partial<SourcesFinderProjectState> | Partial<LiteratureGapProjectState>,
): void {
  updateEphemeralProject(projectId, {
    title: title || "Untitled research",
    working_title: title || "Untitled research",
    [STATE_KEY]: state,
  } as never);
}

export function loadResearchProjectState(projectId: string): {
  title: string;
  state: Record<string, unknown> | null;
} | null {
  const project = getEphemeralProject(projectId);
  if (!project) return null;
  const answers = (project.answers ?? {}) as Record<string, unknown>;
  const state = answers[STATE_KEY];
  return {
    title: typeof answers.title === "string" ? answers.title : "",
    state: state && typeof state === "object" ? (state as Record<string, unknown>) : null,
  };
}

/** The URL a research-tool project reopens at, carrying the project id. */
export function researchProjectUrl(outputTypeId: string, projectId: string): string | null {
  const route = researchWorkspaceRoute(outputTypeId);
  return route ? `${route}?project=${encodeURIComponent(projectId)}` : null;
}
