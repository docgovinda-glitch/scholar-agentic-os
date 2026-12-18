/**
 * Service-layer container.
 *
 * Route modules should depend on this interface, not on individual service
 * modules, so the wiring lives in exactly one place and the process can be
 * split into separate services later without touching route code. Today
 * every member is backed by the in-process implementation; the interface is
 * the seam, not a second implementation.
 */

import {
  getProjectStore,
  describePersistence,
  type PatchableProjectStore,
} from "../../../src/services/store/projectStore.ts";

export interface PersistenceInfo {
  mode: string;
  durable: boolean;
}

export interface ServiceLayer {
  /** Project persistence (Supabase Data API, Postgres, disk, or in-memory). */
  projects: PatchableProjectStore;
  /** Which persistence backend is active and whether it survives a restart. */
  persistence: PersistenceInfo;
  /** Short commit of the running build, or null when unknown. Not secret. */
  runningCommit: string | null;
}

function detectRunningCommit(): string | null {
  const sha = process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || "";
  return /^[0-9a-f]{7,40}$/i.test(sha) ? sha.slice(0, 7) : null;
}

export function createServiceLayer(): ServiceLayer {
  return {
    projects: getProjectStore(),
    // Getters: evaluated per read, not once at creation, so environment changes
    // (tests flipping env vars, or a deploy-time var) are reflected on the
    // next request exactly as the previous per-request computation did.
    get persistence(): PersistenceInfo {
      return describePersistence();
    },
    get runningCommit(): string | null {
      return detectRunningCommit();
    },
  };
}
