/**
 * ProjectStore over Supabase's Data API (PostgREST), reached by HTTPS.
 *
 * An alternative backend to pgProjectStore.ts, not a replacement — both
 * implement the same ProjectStore contract and projectStore.ts picks one at
 * startup. This exists because the direct-Postgres path accumulated four
 * independent failure modes, each of which cost a production outage:
 *
 *   1. `db.<ref>.supabase.co` publishes no A record — it is IPv6-only, and
 *      Render's outbound network is IPv4-only, so the documented connection
 *      string cannot resolve there at all.
 *   2. The IPv4 pooler works around (1) but needs the right region, port, and
 *      the `postgres.<ref>` tenant-qualified username.
 *   3. Supabase's certificate chains to its own root, so TLS verification
 *      fails without pinning that CA (SELF_SIGNED_CERT_IN_CHAIN).
 *   4. It needs the database password — a credential distinct from every
 *      other Supabase key, easy to reset without the change taking effect.
 *
 * This path has none of those. It is HTTPS to the same hostname the app
 * already uses, authenticated with the service-role key already required for
 * verifying tokens. One credential, one protocol, one hostname.
 *
 * SECURITY. The service-role key bypasses Row Level Security, so this module
 * must only ever run server-side — it is imported by server/routes/project.ts,
 * never by anything under src/desk or src/components. The table's own RLS
 * (supabase/schema_store.sql) denies `anon` and `authenticated` outright, so
 * the browser cannot reach these rows even though PostgREST publishes the
 * endpoint. Ownership is still enforced in the route layer, which is the only
 * place that can tell "not yours" from "not found".
 *
 * TRADE-OFF. PostgREST is less expressive than SQL and has no multi-statement
 * transactions. That is acceptable here and nowhere near a general rule: this
 * store's whole surface is single-row reads, single-row upserts, and one
 * owner-scoped list. A store that needed to write two tables atomically would
 * have to stay on the direct connection.
 */

import { initialProjectGateState } from "../../domain/project/gates";
import { normalizeOutputTypeId } from "../../app/atlas/legacyIds.ts";
import { emptyGraph } from "../../domain/claim/graph";
import { emptyLedger } from "../../domain/evidence/types";
import { emptyPeerReviewHistory } from "../../domain/review/types";
import { generateProjectId } from "../../app/conductor/projectStore";
import { applyAnswersPatch, type AnswersPatch, type ProjectColumnPatch, type ProjectRecord, type ProjectStore } from "./types";

/** The subset of `fetch` this store uses, so tests can supply their own. */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const TABLE = "projects";
const REQUEST_TIMEOUT_MS = 10_000;

/** Column names, kept beside the row mapper so the two cannot drift apart. */
interface ProjectRow {
  project_id: string;
  version?: number;
  owner_id: string;
  output_type_id: string;
  answers: ProjectRecord["answers"];
  authors: ProjectRecord["authors"];
  gates: ProjectRecord["gates"];
  document: ProjectRecord["document"] | null;
  rubric_report: ProjectRecord["rubricReport"] | null;
  claim_graph: ProjectRecord["claimGraph"];
  waivers: ProjectRecord["waivers"];
  submissions: ProjectRecord["submissions"];
  journal_requirements: ProjectRecord["journalRequirements"] | null;
  evidence_ledger: ProjectRecord["evidenceLedger"] | null;
  generation_job: ProjectRecord["generationJob"] | null;
  peer_review_history: ProjectRecord["peerReviewHistory"] | null;
  cover_letter: ProjectRecord["coverLetter"] | null;
  source_count_override: ProjectRecord["sourceCountOverride"] | null;
}

function rowToRecord(row: ProjectRow): ProjectRecord {
  return {
    projectId: row.project_id,
    version: row.version ?? 1,
    ownerId: row.owner_id,
    outputTypeId: normalizeOutputTypeId(row.output_type_id) as string,
    answers: row.answers as ProjectRecord["answers"],
    authors: (row.authors as ProjectRecord["authors"] | null) ?? [],
    gates: row.gates as ProjectRecord["gates"],
    // PostgREST returns SQL NULL as JSON null; ProjectRecord uses undefined.
    document: row.document ?? undefined,
    rubricReport: row.rubric_report ?? undefined,
    claimGraph: row.claim_graph,
    waivers: row.waivers,
    // Rows written before this column existed have it as SQL NULL.
    submissions: row.submissions ?? [],
    journalRequirements: row.journal_requirements ?? undefined,
    // Rows written before this column existed have it as SQL NULL.
    evidenceLedger: row.evidence_ledger ?? emptyLedger(),
    generationJob: row.generation_job ?? undefined,
    peerReviewHistory: row.peer_review_history ?? emptyPeerReviewHistory(),
    coverLetter: row.cover_letter ?? undefined,
    sourceCountOverride: row.source_count_override ?? undefined,
  };
}

/** The light columns `list_project_summaries` returns — no heavy bodies, only existence flags. */
interface SummaryRow {
  project_id: string;
  output_type_id: string;
  answers: ProjectRecord["answers"];
  authors: ProjectRecord["authors"] | null;
  gates: ProjectRecord["gates"];
  has_document: boolean;
  has_journal_requirements: boolean;
  updated_at?: string;
  created_at?: string;
}

/** recordToRow's column names, keyed by the ProjectRecord field that maps to them. */
const COLUMN_OF: Partial<Record<keyof ProjectRecord, string>> = {
  answers: "answers",
  authors: "authors",
  gates: "gates",
  document: "document",
  rubricReport: "rubric_report",
  claimGraph: "claim_graph",
  waivers: "waivers",
  submissions: "submissions",
  journalRequirements: "journal_requirements",
  evidenceLedger: "evidence_ledger",
  generationJob: "generation_job",
  peerReviewHistory: "peer_review_history",
  coverLetter: "cover_letter",
  sourceCountOverride: "source_count_override",
};

/** A summary record: heavy columns absent, existence carried by the `has*` flags (see ProjectRecord). */
function summaryToRecord(row: SummaryRow, ownerId?: string): ProjectRecord {
  return {
    projectId: row.project_id,
    version: 1,
    ownerId: ownerId ?? "",
    outputTypeId: normalizeOutputTypeId(row.output_type_id) as string,
    answers: (row.answers ?? {}) as ProjectRecord["answers"],
    authors: (row.authors as ProjectRecord["authors"] | null) ?? [],
    gates: row.gates as ProjectRecord["gates"],
    claimGraph: emptyGraph(),
    waivers: {},
    submissions: [],
    evidenceLedger: emptyLedger(),
    peerReviewHistory: emptyPeerReviewHistory(),
    hasDocument: Boolean(row.has_document),
    hasJournalRequirements: Boolean(row.has_journal_requirements),
  };
}

function recordToRow(record: ProjectRecord): ProjectRow {
  return {
    project_id: record.projectId,
    version: record.version ?? 1,
    owner_id: record.ownerId,
    output_type_id: record.outputTypeId,
    answers: record.answers,
    authors: record.authors || [],
    gates: record.gates,
    document: record.document ?? null,
    rubric_report: record.rubricReport ?? null,
    claim_graph: record.claimGraph,
    waivers: record.waivers,
    submissions: record.submissions,
    journal_requirements: record.journalRequirements ?? null,
    evidence_ledger: record.evidenceLedger,
    generation_job: record.generationJob ?? null,
    peer_review_history: record.peerReviewHistory,
    cover_letter: record.coverLetter ?? null,
    source_count_override: record.sourceCountOverride ?? null,
  };
}

export interface RestStoreConfig {
  supabaseUrl: string;
  serviceRoleKey: string;
  /** Injectable for tests; defaults to global fetch. */
  fetchImpl?: FetchLike;
}

export function createRestProjectStore(config: RestStoreConfig): ProjectStore {
  const root = `${config.supabaseUrl.replace(/\/+$/, "")}/rest/v1`;
  const base = `${root}/${TABLE}`;
  // Until the patch_project_answers migration is applied, patches fall back to
  // read-merge-write (narrower than a whole-record save, but not atomic).
  let patchRpcMissing = false;
  // Same arrangement for the listing RPC: until list_project_summaries is
  // deployed, list requests fall back to the full-column list.
  let summariesRpcMissing = false;
  const doFetch = config.fetchImpl ?? ((url, init) => fetch(url, init));

  async function request(url: string, init: RequestInit = {}): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await doFetch(url, {
        ...init,
        signal: controller.signal,
        headers: {
          apikey: config.serviceRoleKey,
          Authorization: `Bearer ${config.serviceRoleKey}`,
          "Content-Type": "application/json",
          ...(init.headers as Record<string, string> | undefined),
        },
      });

      if (!res.ok) {
        // PostgREST reports failures as JSON with a `message`; surface it
        // rather than a bare status, so a schema mismatch or an RLS denial
        // says which it was.
        const detail = await res.text().catch(() => "");
        throw new Error(`Supabase Data API ${res.status}: ${detail.slice(0, 300)}`);
      }

      // Writes sent with `Prefer: return=minimal` come back with an empty
      // body — and PostgREST answers 201, not only 204, so keying off the
      // status alone is not enough: `res.json()` on an empty body throws
      // "Unexpected end of JSON input", which surfaced as a 500 on a request
      // that had in fact succeeded. Decide on the body itself.
      const text = await res.text();
      if (text.length === 0) return null;
      return JSON.parse(text);
    } finally {
      clearTimeout(timer);
    }
  }

  const store: ProjectStore = {
    async create(outputTypeId: string, ownerId: string): Promise<ProjectRecord> {
      // Bound once: initialProjectGateState keys off the project's own id, so
      // calling generateProjectId() inline in both places would silently give
      // the gate state a different id than the record it belongs to.
      const projectId = generateProjectId();
      const record: ProjectRecord = {
        projectId,
        version: 1,
        ownerId,
        outputTypeId: normalizeOutputTypeId(outputTypeId) as string,
        answers: {},
        authors: [],
        gates: initialProjectGateState(projectId),
        claimGraph: emptyGraph(),
        waivers: {},
        submissions: [],
        evidenceLedger: emptyLedger(),
        peerReviewHistory: emptyPeerReviewHistory(),
      };

      await request(base, {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify(recordToRow(record)),
      });
      return record;
    },

    async get(projectId: string): Promise<ProjectRecord | undefined> {
      const rows = (await request(
        `${base}?project_id=eq.${encodeURIComponent(projectId)}&limit=1`
      )) as ProjectRow[];
      return rows?.[0] ? rowToRecord(rows[0]) : undefined;
    },

    async save(record: ProjectRecord): Promise<ProjectRecord> {
      // Upsert. `resolution=merge-duplicates` makes POST behave as
      // ON CONFLICT DO UPDATE against the primary key, matching the direct-SQL
      // store's semantics — save() is called both for new and existing rows.
      await request(base, {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ ...recordToRow(record), updated_at: new Date().toISOString() }),
      });
      return record;
    },

    async patchAnswers(projectId: string, patch: AnswersPatch): Promise<ProjectRecord | undefined> {
      if (!patchRpcMissing) {
        try {
          const rows = (await request(`${root}/rpc/patch_project_answers`, {
            method: "POST",
            body: JSON.stringify({ p_project_id: projectId, p_patch: patch }),
          })) as ProjectRow[] | null;
          return rows?.[0] ? rowToRecord(rows[0]) : undefined;
        } catch (err) {
          // PostgREST answers 404 / PGRST202 for a function it does not know.
          if (!/Data API 404|PGRST202/.test(err instanceof Error ? err.message : String(err))) throw err;
          patchRpcMissing = true;
          console.warn("services/store: patch_project_answers is not deployed; using read-merge-write. Apply migration 20261118100000.");
        }
      }
      const current = await store.get(projectId);
      if (!current) return undefined;
      const next = { ...current, answers: applyAnswersPatch(current.answers, patch) };
      await store.save(next);
      return next;
    },

    async listByOwner(ownerId: string): Promise<ProjectRecord[]> {
      // Owner scoping is in the query, not applied after fetching — there is
      // no request here that can return another user's rows.
      const rows = (await request(
        `${base}?owner_id=eq.${encodeURIComponent(ownerId)}&order=updated_at.desc`
      )) as ProjectRow[];
      return (rows ?? []).map(rowToRecord);
    },

    async listSummariesByOwner(ownerId: string): Promise<ProjectRecord[]> {
      // The listing routes need only the light columns; the RPC answers exactly
      // those, so a Projects page load does not transfer every project's
      // document / evidence ledger / peer-review history. Until the migration
      // is applied this falls back to the full list, so deploying in either
      // order is safe.
      if (!summariesRpcMissing) {
        try {
          const rows = (await request(`${root}/rpc/list_project_summaries`, {
            method: "POST",
            body: JSON.stringify({ p_owner_id: ownerId }),
          })) as Array<SummaryRow> | null;
          return (rows ?? []).map((row) => summaryToRecord(row, ownerId));
        } catch (err) {
          // PostgREST answers 404 / PGRST202 for a function it does not know.
          if (!/Data API 404|PGRST202/.test(err instanceof Error ? err.message : String(err))) throw err;
          summariesRpcMissing = true;
          console.warn("services/store: list_project_summaries is not deployed; using the full list. Apply migration 20261208100000.");
        }
      }
      return store.listByOwner(ownerId);
    },

    async updateColumns(projectId: string, columns: ProjectColumnPatch): Promise<ProjectRecord | undefined> {
      // A PATCH carries only the columns this call names (plus updated_at), so
      // the untouched heavy columns — the document body, the evidence ledger, the
      // peer-review history — are not rewritten on every save.
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      for (const [field, value] of Object.entries(columns)) {
        if (value === undefined) continue;
        const column = COLUMN_OF[field as keyof ProjectRecord];
        if (column) patch[column] = value;
      }
      const rows = (await request(`${base}?project_id=eq.${encodeURIComponent(projectId)}`, {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(patch),
      })) as ProjectRow[] | null;
      return rows?.[0] ? rowToRecord(rows[0]) : undefined;
    },

    async delete(projectId: string): Promise<void> {
      const deleted = await request(`${base}?project_id=eq.${encodeURIComponent(projectId)}&select=project_id`, {
        method: "DELETE",
        headers: { Prefer: "return=representation" },
      });
      // A delete that matched no row while the row is still there (a key without
      // the service role, an RLS policy) must fail, not report success and let the
      // project come back on the next list.
      if (Array.isArray(deleted) && deleted.length === 0 && (await store.get(projectId))) {
        throw new Error(`Project ${projectId} was not deleted: the database removed no row.`);
      }
    },
  };
  return store;
}
