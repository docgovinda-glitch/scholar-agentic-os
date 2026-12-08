/**
 * Tests for the Data API store.
 *
 * No live Supabase: a fake fetch captures the URL, method, headers, and body,
 * so these assert the request shape PostgREST actually needs. That shape is
 * the whole risk surface here — the store is thin, but a wrong `Prefer`
 * header silently turns an upsert into a duplicate-key error, and a filter in
 * the wrong place silently returns other users' rows.
 */

import { describe, it, expect } from "vitest";
import { createRestProjectStore, type FetchLike } from "../restProjectStore";
import type { ProjectRecord } from "../types";

const URL_BASE = "https://test.supabase.co";
const KEY = "sb_secret_test";
const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: unknown;
}

function fakeFetch(responder: (call: Call) => { status?: number; body?: unknown }) {
  const calls: Call[] = [];
  const impl: FetchLike = (url, init = {}) => {
    const call: Call = {
      url,
      method: (init.method ?? "GET").toUpperCase(),
      headers: (init.headers ?? {}) as Record<string, string>,
      body: init.body ? JSON.parse(init.body as string) : undefined,
    };
    calls.push(call);
    const { status = 200, body = [] } = responder(call);
    // `text` is what the store actually reads. Modelled faithfully: a
    // return=minimal write answers 201 with an EMPTY body, not "null" — the
    // difference is what made a successful create surface as a 500.
    const text = body === undefined ? "" : JSON.stringify(body);
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
      text: async () => text,
    } as Response);
  };
  return { impl, calls };
}

const row = (over: Partial<Record<string, unknown>> = {}) => ({
  project_id: "proj-abc",
  owner_id: OWNER,
  output_type_id: "OT-07",
  answers: {},
  gates: {},
  document: null,
  rubric_report: null,
  claim_graph: { claims: {}, evidence: {}, bindings: {} },
  waivers: {},
  ...over,
});

function store(responder: (call: Call) => { status?: number; body?: unknown }) {
  const { impl, calls } = fakeFetch(responder);
  return {
    s: createRestProjectStore({ supabaseUrl: URL_BASE, serviceRoleKey: KEY, fetchImpl: impl }),
    calls,
  };
}

describe("restProjectStore: authentication", () => {
  it("sends the service-role key as both apikey and bearer", async () => {
    const { s, calls } = store(() => ({ body: [] }));
    await s.listByOwner(OWNER);

    // PostgREST needs `apikey` to route and `Authorization` to assume the
    // role; with only one, the request runs as `anon` and RLS denies it.
    expect(calls[0].headers.apikey).toBe(KEY);
    expect(calls[0].headers.Authorization).toBe(`Bearer ${KEY}`);
  });
});

describe("restProjectStore: create", () => {
  it("posts a row whose gate state is keyed to the record's own id", async () => {
    const { s, calls } = store(() => ({ status: 201, body: null }));
    const record = await s.create("OT-07", OWNER);

    expect(record.ownerId).toBe(OWNER);
    expect(record.projectId).toMatch(/^proj-/);
    expect(calls[0].method).toBe("POST");

    const body = calls[0].body as Record<string, unknown>;
    expect(body.project_id).toBe(record.projectId);
    expect(body.owner_id).toBe(OWNER);

    // A second generateProjectId() call here would desynchronise the gate
    // state from the row it belongs to, and nothing downstream would notice.
    expect(JSON.stringify(record.gates)).toContain(record.projectId);
  });
});

describe("restProjectStore: empty response bodies", () => {
  it("treats a 201 with an empty body as success, not a parse error", async () => {
    // PostgREST answers `Prefer: return=minimal` writes with 201 and no body.
    // Calling res.json() on that throws "Unexpected end of JSON input", which
    // reported a create that had genuinely succeeded as a 500.
    const { s } = store(() => ({ status: 201, body: undefined }));
    await expect(s.create("OT-07", OWNER)).resolves.toMatchObject({ ownerId: OWNER });
  });

  it("treats a 204 with an empty body as success", async () => {
    const { s } = store(() => ({ status: 204, body: undefined }));
    await expect(
      s.save({
        projectId: "p",
        ownerId: OWNER,
        outputTypeId: "OT-07",
        answers: {},
        gates: {} as ProjectRecord["gates"],
        claimGraph: {} as ProjectRecord["claimGraph"],
        waivers: {},
        submissions: [],
        evidenceLedger: { sources: [], items: [] },
      })
    ).resolves.toBeDefined();
  });
});

describe("restProjectStore: get", () => {
  it("filters by primary key and maps the row back", async () => {
    const { s, calls } = store(() => ({ body: [row()] }));
    const record = await s.get("proj-abc");

    expect(calls[0].url).toContain("project_id=eq.proj-abc");
    expect(record?.projectId).toBe("proj-abc");
    expect(record?.ownerId).toBe(OWNER);
  });

  it("returns undefined when no row matches", async () => {
    const { s } = store(() => ({ body: [] }));
    expect(await s.get("proj-missing")).toBeUndefined();
  });

  it("maps SQL NULL document/rubric_report to undefined, not null", async () => {
    const { s } = store(() => ({ body: [row({ document: null, rubric_report: null })] }));
    const record = await s.get("proj-abc");

    // ProjectRecord marks these optional; leaking null would make
    // `record.document !== undefined` true and report a document that is not there.
    expect(record?.document).toBeUndefined();
    expect(record?.rubricReport).toBeUndefined();
  });

  it("defaults submissions to an empty list for a row that predates the column", async () => {
    const { s } = store(() => ({ body: [row()] }));
    const record = await s.get("proj-abc");
    expect(record?.submissions).toEqual([]);
  });

  it("maps SQL NULL journal_requirements to undefined, and a present one through as-is", async () => {
    const { s: withoutReqs } = store(() => ({ body: [row({ journal_requirements: null })] }));
    expect((await withoutReqs.get("proj-abc"))?.journalRequirements).toBeUndefined();

    const journalRequirements = {
      journalName: "Water Research",
      source: "manual" as const,
      citationStyle: "vancouver",
      requiredDeclarations: ["funding"],
      capturedAt: "2026-01-01T00:00:00.000Z",
      capturedBy: OWNER,
    };
    const { s: withReqs } = store(() => ({ body: [row({ journal_requirements: journalRequirements })] }));
    expect((await withReqs.get("proj-abc"))?.journalRequirements).toEqual(journalRequirements);
  });

  it("url-encodes the id rather than interpolating it raw", async () => {
    const { s, calls } = store(() => ({ body: [] }));
    await s.get("proj-a b&c");
    expect(calls[0].url).not.toContain("proj-a b&c");
    expect(calls[0].url).toContain(encodeURIComponent("proj-a b&c"));
  });
});

describe("restProjectStore: save", () => {
  it("upserts rather than inserting", async () => {
    const { s, calls } = store(() => ({ status: 204, body: null }));
    const record: ProjectRecord = {
      projectId: "proj-xyz",
      ownerId: OWNER,
      outputTypeId: "OT-07",
      answers: {},
      gates: {} as ProjectRecord["gates"],
      claimGraph: { claims: {}, evidence: {}, bindings: {} } as ProjectRecord["claimGraph"],
      waivers: {},
      submissions: [],
      evidenceLedger: { sources: [], items: [] },
    };

    await s.save(record);

    // save() is called for existing rows as well as new ones. Without
    // merge-duplicates this is a plain INSERT and every update fails on the
    // primary key.
    expect(calls[0].headers.Prefer).toContain("resolution=merge-duplicates");
  });

  it("serialises an absent document as null", async () => {
    const { s, calls } = store(() => ({ status: 204, body: null }));
    await s.save({
      projectId: "p",
      ownerId: OWNER,
      outputTypeId: "OT-07",
      answers: {},
      gates: {} as ProjectRecord["gates"],
      claimGraph: {} as ProjectRecord["claimGraph"],
      waivers: {},
      submissions: [],
      evidenceLedger: { sources: [], items: [] },
    });

    const body = calls[0].body as Record<string, unknown>;
    expect(body.document).toBeNull();
    expect(body.rubric_report).toBeNull();
    expect(body.journal_requirements).toBeNull();
  });

  it("serialises a present journal_requirements through as-is", async () => {
    const { s, calls } = store(() => ({ status: 204, body: null }));
    const journalRequirements = {
      journalName: "Water Research",
      source: "manual" as const,
      citationStyle: "vancouver",
      requiredDeclarations: ["funding"],
      capturedAt: "2026-01-01T00:00:00.000Z",
      capturedBy: OWNER,
    };
    await s.save({
      projectId: "p",
      ownerId: OWNER,
      outputTypeId: "OT-10",
      answers: {},
      gates: {} as ProjectRecord["gates"],
      claimGraph: {} as ProjectRecord["claimGraph"],
      waivers: {},
      submissions: [],
      evidenceLedger: { sources: [], items: [] },
      journalRequirements,
    });

    const body = calls[0].body as Record<string, unknown>;
    expect(body.journal_requirements).toEqual(journalRequirements);
  });

  it("serialises the evidence ledger through as-is, and defaults a row missing the column to an empty ledger on get()", async () => {
    const { s, calls } = store(() => ({ status: 204, body: null }));
    const evidenceLedger = {
      sources: [{ id: "src-1", title: "A Paper", authors: ["A"], sourceType: "scholarly" as const, authorityTier: "B" as const, discoveredVia: "arxiv" as const, discoveredAt: "2026-01-01T00:00:00.000Z" }],
      items: [],
    };
    await s.save({
      projectId: "p",
      ownerId: OWNER,
      outputTypeId: "OT-10",
      answers: {},
      gates: {} as ProjectRecord["gates"],
      claimGraph: {} as ProjectRecord["claimGraph"],
      waivers: {},
      submissions: [],
      evidenceLedger,
    });
    const body = calls[0].body as Record<string, unknown>;
    expect(body.evidence_ledger).toEqual(evidenceLedger);

    const { s: getStore } = store(() => ({ body: [row()] }));
    expect((await getStore.get("proj-abc"))?.evidenceLedger).toEqual({ sources: [], items: [] });
  });

  it("serialises the generation job as null when absent, and through as-is when present", async () => {
    const { s, calls } = store(() => ({ status: 204, body: null }));
    await s.save({
      projectId: "p",
      ownerId: OWNER,
      outputTypeId: "OT-10",
      answers: {},
      gates: {} as ProjectRecord["gates"],
      claimGraph: {} as ProjectRecord["claimGraph"],
      waivers: {},
      submissions: [],
      evidenceLedger: { sources: [], items: [] },
    });
    expect((calls[0].body as Record<string, unknown>).generation_job).toBeNull();

    const generationJob: ProjectRecord["generationJob"] = {
      state: "running",
      plan: [{ key: "introduction", title: "Introduction", guidance: "g", targetWords: 500 }],
      sections: [],
      totalWordTarget: 6000,
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const { s: s2, calls: calls2 } = store(() => ({ status: 204, body: null }));
    await s2.save({
      projectId: "p",
      ownerId: OWNER,
      outputTypeId: "OT-10",
      answers: {},
      gates: {} as ProjectRecord["gates"],
      claimGraph: {} as ProjectRecord["claimGraph"],
      waivers: {},
      submissions: [],
      evidenceLedger: { sources: [], items: [] },
      generationJob,
    });
    expect((calls2[0].body as Record<string, unknown>).generation_job).toEqual(generationJob);

    const { s: getStore } = store(() => ({ body: [row({ generation_job: generationJob })] }));
    expect((await getStore.get("proj-abc"))?.generationJob).toEqual(generationJob);
  });

  it("serialises the peer review history through as-is, and defaults a row missing the column to an empty history on get()", async () => {
    const { s, calls } = store(() => ({ status: 204, body: null }));
    const peerReviewHistory = { rounds: [{ roundNumber: 1, lensReviews: [], lensesRun: [], lensErrors: {}, createdAt: "2026-01-01T00:00:00.000Z" }] };
    await s.save({
      projectId: "p",
      ownerId: OWNER,
      outputTypeId: "OT-10",
      answers: {},
      gates: {} as ProjectRecord["gates"],
      claimGraph: {} as ProjectRecord["claimGraph"],
      waivers: {},
      submissions: [],
      evidenceLedger: { sources: [], items: [] },
      peerReviewHistory,
    });
    const body = calls[0].body as Record<string, unknown>;
    expect(body.peer_review_history).toEqual(peerReviewHistory);

    const { s: getStore } = store(() => ({ body: [row()] }));
    expect((await getStore.get("proj-abc"))?.peerReviewHistory).toEqual({ rounds: [] });
  });

  it("serialises cover_letter through as-is, and defaults a row missing the columns to undefined on get()", async () => {
    const { s, calls } = store(() => ({ status: 204, body: null }));
    const coverLetter = { text: "Dear Editor,\n\n...", journalName: "Water Research", generatedAt: "2026-01-01T00:00:00.000Z" };
    await s.save({
      projectId: "p",
      ownerId: OWNER,
      outputTypeId: "OT-10",
      answers: {},
      gates: {} as ProjectRecord["gates"],
      claimGraph: {} as ProjectRecord["claimGraph"],
      waivers: {},
      submissions: [],
      evidenceLedger: { sources: [], items: [] },
      peerReviewHistory: { rounds: [] },
      coverLetter,
    });
    const body = calls[0].body as Record<string, unknown>;
    expect(body.cover_letter).toEqual(coverLetter);

    const { s: getStore } = store(() => ({ body: [row()] }));
    const fetched = await getStore.get("proj-abc");
    expect(fetched?.coverLetter).toBeUndefined();

    const { s: getStore2 } = store(() => ({ body: [row({ cover_letter: coverLetter })] }));
    const fetched2 = await getStore2.get("proj-abc");
    expect(fetched2?.coverLetter).toEqual(coverLetter);
  });

  it("serialises source_count_override through as-is, and defaults a row missing the column to undefined on get()", async () => {
    const { s, calls } = store(() => ({ status: 204, body: null }));
    const sourceCountOverride = { reason: "Scoping review only.", acceptedBy: "u1", at: "2026-01-01T00:00:00.000Z" };
    await s.save({
      projectId: "p",
      ownerId: OWNER,
      outputTypeId: "OT-10",
      answers: {},
      gates: {} as ProjectRecord["gates"],
      claimGraph: {} as ProjectRecord["claimGraph"],
      waivers: {},
      submissions: [],
      evidenceLedger: { sources: [], items: [] },
      peerReviewHistory: { rounds: [] },
      sourceCountOverride,
    });
    const body = calls[0].body as Record<string, unknown>;
    expect(body.source_count_override).toEqual(sourceCountOverride);

    const { s: getStore } = store(() => ({ body: [row()] }));
    expect((await getStore.get("proj-abc"))?.sourceCountOverride).toBeUndefined();

    const { s: getStore2 } = store(() => ({ body: [row({ source_count_override: sourceCountOverride })] }));
    expect((await getStore2.get("proj-abc"))?.sourceCountOverride).toEqual(sourceCountOverride);
  });
});

describe("restProjectStore: listByOwner", () => {
  it("scopes by owner in the query, not after fetching", async () => {
    const { s, calls } = store(() => ({ body: [row()] }));
    await s.listByOwner(OWNER);

    // Filtering client-side would put one bug between a user and everyone
    // else's projects.
    expect(calls[0].url).toContain(`owner_id=eq.${OWNER}`);
    expect(calls[0].url).toContain("order=updated_at.desc");
  });

  it("returns only what the API returned for that owner", async () => {
    const { s } = store((c) => ({ body: c.url.includes(OTHER) ? [] : [row()] }));

    expect(await s.listByOwner(OTHER)).toEqual([]);
    expect((await s.listByOwner(OWNER)).map((r) => r.projectId)).toEqual(["proj-abc"]);
  });

  it("treats a null body as an empty list rather than throwing", async () => {
    const { s } = store(() => ({ body: null }));
    await expect(s.listByOwner(OWNER)).resolves.toEqual([]);
  });
});

describe("restProjectStore: listSummariesByOwner", () => {
  const summaryRow = (over: Partial<Record<string, unknown>> = {}) => ({
    project_id: "proj-abc",
    output_type_id: "OT-07",
    answers: { title: "T" },
    authors: [],
    gates: {},
    has_document: true,
    has_journal_requirements: false,
    updated_at: "2026-12-08T00:00:00Z",
    created_at: "2026-12-08T00:00:00Z",
    ...over,
  });

  it("reads the light columns through the list_project_summaries function", async () => {
    const { s, calls } = store(() => ({ body: [summaryRow()] }));
    const out = await s.listSummariesByOwner!(OWNER);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${URL_BASE}/rest/v1/rpc/list_project_summaries`);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toEqual({ p_owner_id: OWNER });
    // The heavy bodies stay absent; existence travels on the flags.
    expect(out[0].document).toBeUndefined();
    expect(out[0].hasDocument).toBe(true);
    expect(out[0].hasJournalRequirements).toBe(false);
    expect(out[0].answers).toEqual({ title: "T" });
  });

  it("falls back to the full list while the function is not deployed, and asks only once", async () => {
    const { s, calls } = store((c) => {
      if (c.url.includes("/rpc/list_project_summaries")) return { status: 404, body: { code: "PGRST202", message: "Could not find the function" } };
      return { body: [row()] };
    });
    const out = await s.listSummariesByOwner!(OWNER);
    expect(out[0].projectId).toBe("proj-abc");
    const list = calls.find((c) => c.method === "GET" && c.url.includes("owner_id=eq."));
    expect(list?.url).toContain("order=updated_at.desc");
    // The missing function is not asked for again.
    await s.listSummariesByOwner!(OWNER);
    expect(calls.filter((c) => c.url.includes("/rpc/list_project_summaries"))).toHaveLength(1);
  });

  it("does not hide other failures", async () => {
    const { s } = store(() => ({ status: 500, body: { message: "boom" } }));
    await expect(s.listSummariesByOwner!(OWNER)).rejects.toThrow(/500/);
  });
});

describe("restProjectStore: failures", () => {
  it("surfaces the API's own message rather than a bare status", async () => {
    const { s } = store(() => ({
      status: 401,
      body: { message: 'new row violates row-level security policy for table "projects"' },
    }));

    // An RLS denial and a schema mismatch both arrive as non-2xx; the message
    // is the only thing that tells them apart.
    await expect(s.create("OT-07", OWNER)).rejects.toThrow(/row-level security/);
  });

  it("includes the status code in the error", async () => {
    const { s } = store(() => ({ status: 500, body: { message: "boom" } }));
    await expect(s.get("proj-abc")).rejects.toThrow(/500/);
  });
});

describe("restProjectStore: patchAnswers", () => {
  it("merges through the patch_project_answers function and returns the stored row", async () => {
    const { s, calls } = store(() => ({ body: [row({ answers: { keep: "me", title: "T" } })] }));
    const out = await s.patchAnswers!("proj-abc", { title: "T", gone: null });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${URL_BASE}/rest/v1/rpc/patch_project_answers`);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toEqual({ p_project_id: "proj-abc", p_patch: { title: "T", gone: null } });
    expect(out?.answers).toEqual({ keep: "me", title: "T" });
  });

  it("falls back to read-merge-write while the function is not deployed", async () => {
    const { s, calls } = store((c) => {
      if (c.url.includes("/rpc/")) return { status: 404, body: { code: "PGRST202", message: "Could not find the function" } };
      if (c.method === "GET") return { body: [row({ answers: { keep: "me", gone: "x" } })] };
      return { status: 201, body: undefined };
    });
    const out = await s.patchAnswers!("proj-abc", { title: "T", gone: null });
    expect(out?.answers).toEqual({ keep: "me", title: "T" });
    const write = calls.find((c) => c.method === "POST" && !c.url.includes("/rpc/"));
    expect((write?.body as { answers: unknown }).answers).toEqual({ keep: "me", title: "T" });
    // The missing function is not asked for again.
    await s.patchAnswers!("proj-abc", { title: "U" });
    expect(calls.filter((c) => c.url.includes("/rpc/"))).toHaveLength(1);
  });

  it("does not hide other failures", async () => {
    const { s } = store(() => ({ status: 500, body: { message: "boom" } }));
    await expect(s.patchAnswers!("proj-abc", { a: 1 })).rejects.toThrow(/500/);
  });
});

describe("restProjectStore.updateColumns", () => {
  it("PATCHes only the named columns plus updated_at", async () => {
    const { s, calls } = store(() => ({ body: [row({ title: "kept" })] }));
    const out = await s.updateColumns!("proj-abc", { gates: { G0: { status: "in_progress" } as any }, document: undefined });

    const call = calls[0];
    expect(call.method).toBe("PATCH");
    expect(call.url).toBe(`${URL_BASE}/rest/v1/projects?project_id=eq.proj-abc`);
    expect(call.headers.Prefer).toBe("return=representation");
    // The document (undefined in the patch) and the heavy columns the caller
    // never named (evidence_ledger, peer_review_history, ...) are absent, so
    // Postgres keeps the stored values.
    const body = call.body as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["gates", "updated_at"].sort());
    expect(out?.projectId).toBe("proj-abc");
  });

  it("never writes identity columns", async () => {
    const { s, calls } = store(() => ({ body: [row()] }));
    await s.updateColumns!("proj-abc", { answers: { title: "T" } } as never);
    const body = calls[0].body as Record<string, unknown>;
    expect(body).not.toHaveProperty("project_id");
    expect(body).not.toHaveProperty("owner_id");
    expect(body).not.toHaveProperty("output_type_id");
  });

  it("returns undefined when no row matched", async () => {
    const { s } = store(() => ({ body: [] }));
    await expect(s.updateColumns!("proj-missing", { gates: {} as any })).resolves.toBeUndefined();
  });
});

describe("restProjectStore.delete", () => {
  it("asks PostgREST for the deleted rows and succeeds when one was removed", async () => {
    const { impl, calls } = fakeFetch(() => ({ body: [{ project_id: "proj-1" }] }));
    const store = createRestProjectStore({ supabaseUrl: URL_BASE, serviceRoleKey: KEY, fetchImpl: impl });
    await store.delete("proj-1");
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("DELETE");
    expect(calls[0].headers.Prefer).toBe("return=representation");
  });

  it("throws when no row was removed but the project is still there (never a silent 0-row delete)", async () => {
    const row = { project_id: "proj-1", owner_id: OWNER, output_type_id: "OT-01", answers: {} };
    const { impl } = fakeFetch((c) => (c.method === "DELETE" ? { body: [] } : { body: [row] }));
    const store = createRestProjectStore({ supabaseUrl: URL_BASE, serviceRoleKey: KEY, fetchImpl: impl });
    await expect(store.delete("proj-1")).rejects.toThrow(/not deleted/);
  });

  it("treats an already-missing row as deleted", async () => {
    const { impl } = fakeFetch(() => ({ body: [] }));
    const store = createRestProjectStore({ supabaseUrl: URL_BASE, serviceRoleKey: KEY, fetchImpl: impl });
    await expect(store.delete("proj-gone")).resolves.toBeUndefined();
  });
});
