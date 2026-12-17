import { authedFetch, authedJsonFetch, json } from "./client";
import { originalFetch } from "../originalFetch";
import {
  isEphemeralProject,
  getEphemeralProject,
  createEphemeralProject,
  updateEphemeralProject,
  deleteEphemeralProject,
  getMigratedDraftRealId,
  recoverDraftProject,
} from "../ephemeralProjectStore";
import {
  deleteCachedProject,
  removePendingMutationsForProject,
} from "../../services/offline/indexedDbStorage";
import type {
  Author,
  CanonicalDocument,
  JournalRequirements,
  OutputTypeSpec,
  OutputTypeSummary,
  ProjectView,
  RubricReport,
  SubmissionRecord,
} from "../types";

export function listOutputTypes(): Promise<{ items: OutputTypeSummary[] }> {
  return originalFetch("/api/atlas/output-types").then((r: Response) => json(r));
}

export function createProject(outputTypeId: string): Promise<ProjectView> {
  if (outputTypeId === "OT-06") {
    return createDatabaseProject(outputTypeId);
  }
  const ephemeral = createEphemeralProject(outputTypeId);
  return Promise.resolve(ephemeral);
}

 function createDatabaseProject(outputTypeId: string): Promise<ProjectView> {
  return authedJsonFetch("/api/projects", "POST", { outputTypeId }).then((r) => json(r));
}

/** The signed-in user's own projects, most recently updated first. */
export function listProjects(): Promise<{ items: ProjectView[] }> {
  return authedFetch("/api/projects")
    .then((r) => json<{ items: ProjectView[] }>(r))
    .then((data) => {
      if (!data?.items || !Array.isArray(data.items)) return { items: [] };
      const seen = new Set<string>();
      const uniqueItems = data.items.filter((p) => {
        if (!p?.projectId || seen.has(p.projectId)) return false;
        seen.add(p.projectId);
        return true;
      });
      return { items: uniqueItems };
    });
}

/**
 * Purge any project keys from browser storage to eliminate zombie cache data.
 */
 function cleanupProjectStorage(projectId: string): void {
  if (typeof window === "undefined") return;
  try {
    const cleanStorage = (storage: Storage) => {
      const keysToRemove: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (
          key &&
          (key.includes(projectId) ||
            key.startsWith(`project_${projectId}`) ||
            key.startsWith(`draft_${projectId}`))
        ) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((k) => storage.removeItem(k));
    };

    if (window.localStorage) cleanStorage(window.localStorage);
    if (window.sessionStorage) cleanStorage(window.sessionStorage);
  } catch (err) {
    console.warn("Non-fatal: failed to clean up project storage", err);
  }
}

export async function deleteProject(projectId: string): Promise<{ success: boolean; id: string }> {
  // A stale draft id deletes the server row it was migrated to.
  const realId = getMigratedDraftRealId(projectId) || projectId;
  const ids = Array.from(new Set([projectId, realId]));

  // A draft that never reached the server only exists locally.
  if (isEphemeralProject(realId)) {
    for (const id of ids) {
      deleteEphemeralProject(id);
      cleanupProjectStorage(id);
    }
    return { success: true, id: projectId };
  }

  // The server deletes the row (owner-checked, service role, and it fails when no row
  // was removed). No browser-side table delete: public.projects has no client SELECT
  // policy, so a direct delete from here always matched 0 rows and reported success.
  const res = await authedFetch(`/api/projects/${encodeURIComponent(realId)}`, { method: "DELETE" });
  // 404 means it is already gone.
  if (!res.ok && res.status !== 404) {
    throw new Error(`Could not delete the project (server answered ${res.status}).`);
  }

  // Only clear local copies once the server row is gone.
  for (const id of ids) {
    deleteEphemeralProject(id);
    cleanupProjectStorage(id);
    try {
      await deleteCachedProject(id);
      await removePendingMutationsForProject(id);
    } catch (err) {
      console.warn("Non-fatal: offline cache cleanup failed for project", id, err);
    }
  }

  return { success: true, id: projectId };
}

export function getOutputTypeSpec(outputTypeId: string): Promise<OutputTypeSpec> {
  return authedFetch(`/api/atlas/output-types/${encodeURIComponent(outputTypeId)}`).then((r) => json(r));
}

export function saveIntakeAnswers(
  projectId: string,
  answers: Record<string, unknown>
): Promise<ProjectView> {
  const effectiveId = getMigratedDraftRealId(projectId) || projectId;
  invalidateProjectCache(projectId);
  if (isEphemeralProject(effectiveId)) {
    const updated = updateEphemeralProject(effectiveId, answers);
    if (updated) return Promise.resolve(updated);
  }
  return authedJsonFetch(`/api/projects/${encodeURIComponent(effectiveId)}/intake`, "PATCH", { answers }).then((r) =>
    json<ProjectView>(r)
  ).then((proj) => {
    recentProjects.set(effectiveId, { value: proj, expiresAt: Date.now() + PROJECT_CACHE_TTL_MS });
    return proj;
  });
}

export function saveAuthors(projectId: string, authors: Author[]): Promise<ProjectView> {
  invalidateProjectCache(projectId);
  return authedJsonFetch(`/api/projects/${encodeURIComponent(projectId)}/authors`, "PUT", { authors }).then((r) => json(r));
}

export function signOffGate(projectId: string, gate: string, actor: string): Promise<ProjectView> {
  invalidateProjectCache(projectId);
  return authedJsonFetch(
    `/api/projects/${encodeURIComponent(projectId)}/gates/${encodeURIComponent(gate)}/signoff`,
    "POST",
    { actor }
  ).then((r) => json(r));
}

export function invalidateGate(projectId: string, gate: string, reason: string): Promise<ProjectView> {
  invalidateProjectCache(projectId);
  return authedJsonFetch(
    `/api/projects/${encodeURIComponent(projectId)}/gates/${encodeURIComponent(gate)}/invalidate`,
    "POST",
    { reason }
  ).then((r) => json(r));
}

const projectReads = new Map<string, Promise<ProjectView>>();
const recentProjects = new Map<string, { value: ProjectView; expiresAt: number }>();
const PROJECT_CACHE_TTL_MS = import.meta.env?.MODE === "test" ? 0 : 2000;

 function invalidateProjectCache(projectId?: string): void {
  if (!projectId) {
    recentProjects.clear();
    return;
  }
  recentProjects.delete(projectId);
  const realId = getMigratedDraftRealId(projectId);
  if (realId) recentProjects.delete(realId);
}

export function getProject(projectId: string): Promise<ProjectView> {
  const migratedId = getMigratedDraftRealId(projectId);
  if (migratedId && migratedId !== projectId) {
    return getProject(migratedId);
  }

  if (isEphemeralProject(projectId)) {
    const draft = getEphemeralProject(projectId);
    if (draft) return Promise.resolve(draft);

    const recovered = recoverDraftProject(projectId);
    if (recovered) return Promise.resolve(recovered);

    return authedFetch(`/api/projects/${encodeURIComponent(projectId)}`)
      .then((r) => json<ProjectView>(r))
      .catch(() => Promise.reject(new Error(`Draft project ${projectId} not found in ephemeral memory`)));
  }

  const cached = recentProjects.get(projectId);
  if (cached && cached.expiresAt > Date.now()) {
    return Promise.resolve(cached.value);
  }

  // Concurrent readers (route and workspace mounting together) share one request.
  const pending = projectReads.get(projectId);
  if (pending) return pending;
  const read = authedFetch(`/api/projects/${encodeURIComponent(projectId)}`)
    .then((r) => json<ProjectView>(r))
    .then((proj) => {
      recentProjects.set(projectId, { value: proj, expiresAt: Date.now() + PROJECT_CACHE_TTL_MS });
      return proj;
    })
    .finally(() => projectReads.delete(projectId));
  projectReads.set(projectId, read);
  return read;
}

export async function getRubric(projectId: string): Promise<RubricReport | null> {
  if (isEphemeralProject(projectId)) return null;
  const res = await authedFetch(`/api/projects/${encodeURIComponent(projectId)}/rubric`);
  if (res.status === 404 || res.status === 204) return null;
  return json<RubricReport>(res);
}

export async function getDocument(projectId: string): Promise<CanonicalDocument | null> {
  if (isEphemeralProject(projectId)) return null;
  const res = await authedFetch(`/api/projects/${encodeURIComponent(projectId)}/document`);
  if (res.status === 404 || res.status === 204) return null;
  return json<CanonicalDocument>(res);
}

export function submitDocument(projectId: string, document: CanonicalDocument): Promise<ProjectView & { rubric: RubricReport }> {
  return authedJsonFetch(`/api/projects/${encodeURIComponent(projectId)}/document`, "PUT", { document }).then((r) => json(r));
}

export function resolveCitations(
  projectId: string,
  style?: string
): Promise<ProjectView & { rubric: RubricReport; citedSourceIds: string[]; unresolvedIds: string[] }> {
  return authedJsonFetch(`/api/projects/${encodeURIComponent(projectId)}/manuscript/resolve-citations`, "POST", { style }).then((r) => json(r));
}

export async function getJournalRequirements(projectId: string): Promise<JournalRequirements | null> {
  const res = await authedFetch(`/api/projects/${encodeURIComponent(projectId)}/journal-requirements`);
  if (res.status === 404 || res.status === 204) return null;
  if (res.ok) {
    const body = (await res.json().catch(() => null)) as JournalRequirements | { requirements: null } | null;
    // No profile yet answers 200 with `{ requirements: null }` (never a 404).
    if (body && (body as { requirements?: unknown }).requirements === null && !("journalName" in body)) return null;
    return (body as JournalRequirements) ?? null;
  }
  return json<JournalRequirements>(res);
}

export function saveJournalRequirements(
  projectId: string,
  payload: Omit<JournalRequirements, "source" | "capturedAt" | "capturedBy"> & { source?: JournalRequirements["source"] }
): Promise<{ journalRequirements: JournalRequirements; gates: ProjectView["gates"] }> {
  return authedJsonFetch(`/api/projects/${encodeURIComponent(projectId)}/journal-requirements`, "PUT", payload).then((r) => json(r));
}

export function listSubmissions(projectId: string): Promise<{ submissions: SubmissionRecord[] }> {
  return authedFetch(`/api/projects/${encodeURIComponent(projectId)}/submissions`).then((r) => json(r));
}

export function addSubmission(
  projectId: string,
  submission: Omit<SubmissionRecord, "id" | "statusUpdatedAt">
): Promise<{ submissions: SubmissionRecord[] }> {
  return authedJsonFetch(`/api/projects/${encodeURIComponent(projectId)}/submissions`, "POST", submission).then((r) => json(r));
}

export function updateSubmission(
  projectId: string,
  submissionId: string,
  patch: Partial<Omit<SubmissionRecord, "id" | "statusUpdatedAt">>
): Promise<{ submissions: SubmissionRecord[] }> {
  return authedJsonFetch(
    `/api/projects/${encodeURIComponent(projectId)}/submissions/${encodeURIComponent(submissionId)}`,
    "PATCH",
    patch
  ).then((r) => json(r));
}

export function deleteSubmission(projectId: string, submissionId: string): Promise<{ submissions: SubmissionRecord[] }> {
  return authedFetch(`/api/projects/${encodeURIComponent(projectId)}/submissions/${encodeURIComponent(submissionId)}`, {
    method: "DELETE",
  }).then((r) => json(r));
}
