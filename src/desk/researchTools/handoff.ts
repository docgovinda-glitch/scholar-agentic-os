/**
 * Typed cross-workspace handoff for the research tools (Sources Finder,
 * Literature & Gap Mapper, Citation Audit & Auto-Cite). One payload shape,
 * persisted in sessionStorage for the navigation hop, consumed exactly once by
 * the receiving workspace so a handoff never replays on a later visit.
 *
 * Handing off to the existing writing workspaces reuses the platform's
 * `buildWorkspaceHandoff` intake (ProjectListScreen), so nothing here
 * duplicates that path: `useInDraft` only carries the selected sources.
 */

import type { VerifiedSource } from "../../domain/research/verifiedSource.ts";

export type ResearchHandoffKind =
  | "sources-to-gap-mapper"
  | "sources-to-draft"
  | "gap-to-draft"
  | "draft-to-audit"
  | "audited-draft-sync-back"
  | "corpus-to-sources-finder";

export interface ResearchHandoff {
  kind: ResearchHandoffKind;
  /** Research title / topic the sources were found for. */
  title?: string;
  objectives?: string[];
  questions?: string[];
  sources: VerifiedSource[];
  /** For gap-to-draft: the gap statement and its evidence basis. */
  gap?: { statement: string; category?: string; suggestedQuestion?: string };
  /** For draft-to-audit / sync-back: where the text came from / goes back to. */
  draft?: {
    text: string;
    citationStyle?: string;
    originWorkspace?: string;
    originProjectId?: string;
  };
  /**
   * Smart stage landing (#6a): the step the receiving workspace opens at
   * because the sending one already completed the earlier steps. Without it
   * the receiver starts at its own first step.
   */
  targetStage?: number;
  /** The research-tool project the payload belongs to, when one exists. */
  sourceProjectId?: string;
  createdAt: string;
}

const STORAGE_KEY = "research-tools-handoff";

export function saveResearchHandoff(handoff: Omit<ResearchHandoff, "createdAt">): void {
  try {
    const payload: ResearchHandoff = { ...handoff, createdAt: new Date().toISOString() };
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // sessionStorage can be unavailable (private mode); the handoff is best-effort.
  }
}

/** Reads and clears the pending handoff; returns null when none is waiting. */
export function takeResearchHandoff(): ResearchHandoff | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(STORAGE_KEY);
    const parsed = JSON.parse(raw) as ResearchHandoff;
    if (!parsed || typeof parsed.kind !== "string" || !Array.isArray(parsed.sources)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Reads the pending handoff without consuming it (for showing a hint). */
export function peekResearchHandoff(): ResearchHandoff | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ResearchHandoff;
    return parsed && typeof parsed.kind === "string" ? parsed : null;
  } catch {
    return null;
  }
}
