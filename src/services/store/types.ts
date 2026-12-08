/**
 * Public contract for project persistence.
 *
 * Provides asynchronous create, get, and save operations agnostic of underlying storage engine.
 */

import type { ProjectRecord } from "../../app/conductor/projectStore";

export type { ProjectRecord };

/** Answer keys to set; null removes the key, undefined is ignored. */
export type AnswersPatch = Record<string, unknown>;

/** The answers after `patch` is applied: null removes a key, anything else replaces it. */
export function applyAnswersPatch(answers: ProjectRecord["answers"] | undefined, patch: AnswersPatch): ProjectRecord["answers"] {
  const next: Record<string, unknown> = { ...(answers ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue; // not sent over JSON either
    if (v === null) delete next[k];
    else next[k] = v;
  }
  return next as ProjectRecord["answers"];
}

/**
 * The data columns `updateColumns` may write. Identity (projectId, ownerId,
 * outputTypeId) never changes after creation and is deliberately absent: a
 * targeted update can move a project's work forward, never re-assign it.
 */
export type ProjectColumnPatch = Partial<
  Pick<
    ProjectRecord,
    | "answers"
    | "authors"
    | "gates"
    | "document"
    | "rubricReport"
    | "claimGraph"
    | "waivers"
    | "submissions"
    | "journalRequirements"
    | "evidenceLedger"
    | "generationJob"
    | "peerReviewHistory"
    | "coverLetter"
    | "sourceCountOverride"
  >
>;

export interface ProjectStore {
  /** `ownerId` is required — see ProjectRecord.ownerId for why it is not optional. */
  create(outputTypeId: string, ownerId: string): Promise<ProjectRecord>;
  /**
   * Returns the record regardless of owner. Authorisation is the caller's
   * job (server/routes/project.ts's loadOwnedProject), deliberately: the
   * store's contract is persistence, and a store that silently filtered by
   * owner could not tell "does not exist" apart from "not yours" — a
   * distinction the route layer needs in order to respond consistently.
   */
  get(projectId: string): Promise<ProjectRecord | undefined>;
  save(record: ProjectRecord): Promise<ProjectRecord>;
  /**
   * Merges answer keys into the stored record in one step, so a write that
   * lands meanwhile on other keys is kept. A key set to null is removed.
   * Returns the updated record, or undefined when the project does not exist.
   * Backends without an atomic merge leave this out; `getProjectStore()`
   * then supplies a read-merge-write (safe in a single-process store).
   */
  patchAnswers?(projectId: string, patch: AnswersPatch): Promise<ProjectRecord | undefined>;
  /** Owner-scoped listing — the only way to enumerate projects. */
  listByOwner(ownerId: string): Promise<ProjectRecord[]>;
  /**
   * Owner-scoped listing that fetches only the light columns (id, type,
   * answers, authors, gates, existence flags). For routes that render lists,
   * so a Projects page load does not transfer every project's document,
   * evidence ledger and peer-review history. Records carry `hasDocument` /
   * `hasJournalRequirements` instead of the heavy columns; backends without a
   * slim path leave this out and callers fall back to `listByOwner`.
   */
  listSummariesByOwner?(ownerId: string): Promise<ProjectRecord[]>;
  /**
   * Writes only the given columns, keeping every other column of the stored row
   * exactly as it is. For the hot paths that change one or two fields (a
   * document resubmission, a claim-graph edit) so the untouched heavy columns —
   * the document body, the evidence ledger, the peer-review history — are not
   * rewritten on every save. Returns the updated record, or undefined when the
   * project does not exist. Backends without a targeted path leave this out;
   * `getProjectStore()` then supplies a read-merge-write fallback.
   */
  updateColumns?(projectId: string, columns: ProjectColumnPatch): Promise<ProjectRecord | undefined>;
  delete(projectId: string): Promise<void>;
}

export class OptimisticLockError extends Error {
  constructor(projectId: string) {
    super(`OptimisticLockError: Project ${projectId} has been modified by another request.`);
    this.name = "OptimisticLockError";
  }
}
