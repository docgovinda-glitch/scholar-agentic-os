/**
 * Persistence for AskScholar conversation threads.
 *
 * Supabase (`ask_threads`, service role) when configured; otherwise a bounded in-process map so local
 * development still works. Callers pass the authenticated user's id: rows are only ever read or
 * written for that id. Merge rule is last-writer-wins per thread (newest `updatedAtIso`), never a union,
 * so a thread deleted on one device is not resurrected by another.
 */

import { z } from "zod";
import { getSupabaseRestConfig, SupabaseTable } from "../supabaseRest.ts";

export const MAX_THREADS_PER_USER = 30;
const MAX_THREAD_BYTES = 2_500_000;

const attachmentSchema = z.object({
  name: z.string().max(260),
  type: z.string().max(120).default(""),
  text: z.string().max(60_000),
});

export const threadSchema = z.object({
  id: z.string().min(1).max(80),
  title: z.string().max(200).default(""),
  updatedAt: z.string().max(40).default(""),
  updatedAtIso: z.string().max(40).optional(),
  citationStyle: z.string().max(40).optional(),
  messages: z.array(z.record(z.string(), z.unknown())).max(400),
  files: z.array(attachmentSchema).max(8).default([]),
  /** Outgoing-only: true when the messages are present (a full thread), false/absent for a summary. */
  contentComplete: z.boolean().optional(),
  /** Outgoing-only: the summary listing's length of the conversation. */
  messageCount: z.number().int().optional(),
});

export type AskThread = z.infer<typeof threadSchema>;

/**
 * A metadata-only thread for the listing: titles and shape for the sidebar, no
 * message bodies (contentComplete false tells the client to fetch the whole
 * thread when one is actually opened).
 */
export interface AskThreadSummary {
  id: string;
  title: string;
  updatedAt: "";
  updatedAtIso: string;
  citationStyle?: string;
  messages: [];
  files: [];
  contentComplete: false;
  messageCount: number;
}

interface SummaryRow extends Record<string, unknown> {
  id: string;
  title: string;
  citation_style: string | null;
  updated_at: string;
  message_count: number | null;
}

interface ThreadRow extends Record<string, unknown> {
  user_id: string;
  id: string;
  title: string;
  citation_style: string | null;
  messages: unknown[];
  files: unknown[];
  updated_at: string;
  deleted_at: string | null;
}

const memory = new Map<string, Map<string, AskThread>>();
const memoryDeleted = new Map<string, Set<string>>();

function table(): SupabaseTable<ThreadRow> | null {
  const config = getSupabaseRestConfig();
  return config ? new SupabaseTable<ThreadRow>(config, "ask_threads") : null;
}

function rowToThread(row: ThreadRow): AskThread {
  return {
    id: row.id,
    title: row.title,
    updatedAt: "",
    updatedAtIso: row.updated_at,
    citationStyle: row.citation_style ?? undefined,
    messages: Array.isArray(row.messages) ? (row.messages as Array<Record<string, unknown>>) : [],
    files: Array.isArray(row.files) ? (row.files as AskThread["files"]) : [],
  };
}

export function parseThreads(input: unknown): { threads: AskThread[]; rejected: number } {
  const list = Array.isArray(input) ? input : [];
  const threads: AskThread[] = [];
  let rejected = 0;
  for (const raw of list) {
    const parsed = threadSchema.safeParse(raw);
    if (!parsed.success || JSON.stringify(parsed.data).length > MAX_THREAD_BYTES) {
      rejected++;
      continue;
    }
    threads.push(parsed.data);
  }
  return { threads, rejected };
}

/** The listing for the sidebar: metadata only, never the message bodies. */
export async function listThreadSummaries(userId: string): Promise<AskThreadSummary[]> {
  const t = table();
  if (!t) {
    return [...(memory.get(userId)?.values() ?? [])]
      .sort((a, b) => (b.updatedAtIso ?? "").localeCompare(a.updatedAtIso ?? ""))
      .map((thread) => ({
        id: thread.id,
        title: thread.title,
        updatedAt: "",
        updatedAtIso: thread.updatedAtIso ?? "",
        citationStyle: thread.citationStyle,
        messages: [],
        files: [],
        contentComplete: false,
        messageCount: thread.messages.length,
      }));
  }
  // Until migration 20261209000000 is applied, message_count does not exist and
  // PostgREST answers 400 for the select — retry without it (counts read as 0,
  // which the client already treats as "nothing to lazy-load").
  let rows: SummaryRow[];
  try {
    rows = (await t.select(
      `user_id=eq.${encodeURIComponent(userId)}&deleted_at=is.null&select=id,title,citation_style,updated_at,message_count&order=updated_at.desc&limit=${MAX_THREADS_PER_USER}`
    )) as unknown as SummaryRow[];
  } catch {
    rows = (await t.select(
      `user_id=eq.${encodeURIComponent(userId)}&deleted_at=is.null&select=id,title,citation_style,updated_at&order=updated_at.desc&limit=${MAX_THREADS_PER_USER}`
    )) as unknown as SummaryRow[];
  }
  return (rows ?? []).map((row) => ({
    id: row.id,
    title: row.title,
    updatedAt: "",
    updatedAtIso: row.updated_at,
    citationStyle: row.citation_style ?? undefined,
    messages: [],
    files: [],
    contentComplete: false,
    messageCount: row.message_count ?? 0,
  }));
}

/** One full thread, messages included — fetched when a conversation is opened. */
export async function getThread(userId: string, threadId: string): Promise<AskThread | undefined> {
  const t = table();
  if (!t) return memory.get(userId)?.get(threadId);
  const rows = (await t.select(
    `user_id=eq.${encodeURIComponent(userId)}&id=eq.${encodeURIComponent(threadId)}&deleted_at=is.null&limit=1`
  )) as ThreadRow[];
  return rows?.[0] ? { ...rowToThread(rows[0]), contentComplete: true } : undefined;
}

const DEFAULT_TOMBSTONE_PURGE_MS = 24 * 60 * 60_000;

/** Nightly tombstone sweep timer, the same arrangement as the ai_usage purge: off in tests, ASK_TOMBSTONE_PURGE_MS=0 disables. */
export function startThreadTombstonePurgeTimer(intervalMs?: number): ReturnType<typeof setInterval> | undefined {
  if (process.env.NODE_ENV === "test" || process.env.VITEST) return undefined;
  const raw = process.env.ASK_TOMBSTONE_PURGE_MS;
  const ms = intervalMs ?? (raw === undefined || raw.trim() === "" ? DEFAULT_TOMBSTONE_PURGE_MS : Number(raw));
  if (!Number.isFinite(ms) || ms <= 0) return undefined;
  const t = setInterval(() => {
    purgeOldThreadTombstones().catch((err) => {
      console.warn("[ask_threads] tombstone purge failed:", err instanceof Error ? err.message : err);
    });
  }, ms);
  t.unref?.();
  return t;
}

/** Nightly retention sweep of delete tombstones older than the window (see migration 20261209000000). */
export async function purgeOldThreadTombstones(): Promise<void> {
  const config = getSupabaseRestConfig();
  if (!config) return;
  const res = await fetch(`${config.supabaseUrl.replace(/\/+$/, "")}/rest/v1/rpc/purge_old_ask_thread_tombstones`, {
    method: "POST",
    headers: {
      apikey: config.serviceRoleKey,
      Authorization: `Bearer ${config.serviceRoleKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({}),
  });
  if (!res.ok) throw new Error(`purge_old_ask_thread_tombstones ${res.status}`);
}

export async function listThreads(userId: string): Promise<AskThread[]> {
  const t = table();
  if (!t) {
    return [...(memory.get(userId)?.values() ?? [])].sort((a, b) => (b.updatedAtIso ?? "").localeCompare(a.updatedAtIso ?? ""));
  }
  const rows = await t.select(`user_id=eq.${encodeURIComponent(userId)}&deleted_at=is.null&order=updated_at.desc&limit=${MAX_THREADS_PER_USER}`);
  return rows.map(rowToThread);
}

export async function listDeletedThreadIds(userId: string): Promise<string[]> {
  const t = table();
  if (!t) return [...(memoryDeleted.get(userId) ?? [])];
  const rows = await t.select(`user_id=eq.${encodeURIComponent(userId)}&deleted_at=not.is.null&select=id`);
  return rows.map((row) => row.id);
}

/** Saves threads, keeping the stored copy when it is newer than the incoming one. */
export async function saveThreads(userId: string, incoming: AskThread[]): Promise<AskThreadSummary[]> {
  const existing = await listThreads(userId);
  const stored = new Map(existing.map((t) => [t.id, t]));
  const deleted = new Set(await listDeletedThreadIds(userId));
  const toWrite: AskThread[] = [];
  for (const thread of incoming) {
    if (deleted.has(thread.id)) continue;
    const prior = stored.get(thread.id);
    const when = thread.updatedAtIso ?? new Date().toISOString();
    if (prior && (prior.updatedAtIso ?? "") > when) continue;
    const next = { ...thread, updatedAtIso: when };
    toWrite.push(next);
    stored.set(thread.id, next);
  }

  const t = table();
  if (!t) {
    const bucket = memory.get(userId) ?? new Map<string, AskThread>();
    for (const thread of toWrite) bucket.set(thread.id, thread);
    const newest = [...bucket.values()].sort((a, b) => (b.updatedAtIso ?? "").localeCompare(a.updatedAtIso ?? "")).slice(0, MAX_THREADS_PER_USER);
    memory.set(userId, new Map(newest.map((x) => [x.id, x])));
  } else if (toWrite.length > 0) {
    await t.upsert(
      toWrite.map((th) => ({
        user_id: userId,
        id: th.id,
        title: th.title,
        citation_style: th.citationStyle ?? null,
        messages: th.messages,
        files: th.files,
        updated_at: th.updatedAtIso,
        deleted_at: null,
      })),
      "user_id,id"
    );
    // Keep only the newest MAX_THREADS_PER_USER active threads: never count or delete tombstoned rows.
    const all = await t.select(`user_id=eq.${encodeURIComponent(userId)}&deleted_at=is.null&select=id,updated_at&order=updated_at.desc`);
    for (const stale of all.slice(MAX_THREADS_PER_USER)) {
      await t.delete(`user_id=eq.${encodeURIComponent(userId)}&id=eq.${encodeURIComponent(stale.id)}`);
    }
  }
  // The save response only feeds listings (the client reads ok/rejected), so it
  // answers with summaries — the full conversations are not shipped back either.
  return listThreadSummaries(userId);
}

export async function deleteThread(userId: string, threadId: string): Promise<void> {
  const t = table();
  if (!t) {
    memory.get(userId)?.delete(threadId);
    const deleted = memoryDeleted.get(userId) ?? new Set<string>();
    deleted.add(threadId);
    memoryDeleted.set(userId, deleted);
    return;
  }
  const now = new Date().toISOString();
  await t.upsert({
    user_id: userId,
    id: threadId,
    title: "",
    citation_style: null,
    messages: [],
    files: [],
    updated_at: now,
    deleted_at: now,
  }, "user_id,id");
}
