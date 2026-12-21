/**
 * The ai_usage ledger: one row per executed or failed model attempt, written
 * from the router's events at the only two model paths (brainRun/routedResult
 * and POST /api/ai/run), so every answer and every fallback is accounted for.
 *
 * Server-owned: the table has RLS on and zero policies, so only the service
 * role (this module) can write or read it; the UI reads through
 * GET /api/ai/usage, which checks the signed-in user itself. No prompt text
 * and no key material ever reach a row: key_alias is "<provider>#<slot>".
 *
 * Writing never fails a request: every sink error is logged and swallowed.
 * The sink is injectable so tests never touch PostgREST.
 */
import { getSupabaseRestConfig, SupabaseTable } from "../supabaseRest.ts";
import type { Candidate, RouterEvent } from "@ai-router/types.ts";

export interface UsageRow {
  user_id: string;
  request_id: string;
  ts?: string;
  provider: string;
  via: string;
  key_alias: string;
  key_slot: number;
  tier?: string;
  model: string;
  task?: string;
  lane: "byok" | "platform" | "local";
  outcome: string;
  http_status?: number;
  input_tokens?: number;
  output_tokens?: number;
  ttft_ms?: number;
  duration_ms?: number;
  fallback_from?: string;
  est_cost_usd?: number | null;
}

export interface UsageBucket {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  estCostUsd: number;
}

export interface UsageConnectionSummary extends UsageBucket {
  keyAlias: string;
  provider: string;
  tier?: string;
  lastUsedAt?: string;
}

export interface UsageRouteLogEntry {
  ts: string;
  provider: string;
  model: string;
  outcome: string;
  fallbackFrom?: string;
  httpStatus?: number;
  durationMs?: number;
  inputTokens?: number;
  outputTokens?: number;
}

export interface UsageSummary {
  today: UsageBucket & { byTier: Record<string, UsageBucket> };
  week: UsageBucket;
  month: UsageBucket;
  connections: UsageConnectionSummary[];
  routeLog: UsageRouteLogEntry[];
}

export interface UsageLedgerSink {
  write(rows: UsageRow[]): Promise<void>;
  summarize(userId: string): Promise<UsageSummary>;
  purge(): Promise<void>;
}

const emptyBucket = (): UsageBucket => ({ requests: 0, inputTokens: 0, outputTokens: 0, estCostUsd: 0 });
const addInto = (b: UsageBucket, r: { input_tokens?: number | null; output_tokens?: number | null; est_cost_usd?: number | null }) => {
  b.requests += 1;
  b.inputTokens += r.input_tokens ?? 0;
  b.outputTokens += r.output_tokens ?? 0;
  b.estCostUsd += Number(r.est_cost_usd ?? 0);
};

/** PostgREST-backed sink: the only one used in production. Absent config (local dev without Supabase) = no-op. */
const postgrestSink = (): UsageLedgerSink | null => {
  const config = getSupabaseRestConfig();
  if (!config) return null;
  const table = new SupabaseTable<Record<string, unknown>>(config, "ai_usage");
  return {
    async write(rows) {
      // Batched, minimal response; a failed ledger write must never fail the AI call.
      await table.request("", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(rows) });
    },
    async summarize(userId) {
      const now = new Date();
      const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const weekStart = new Date(dayStart.getTime() - 6 * 86_400_000);
      const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      const enc = encodeURIComponent;
      const cols = "ts,tier,lane,key_alias,provider,outcome,fallback_from,http_status,duration_ms,input_tokens,output_tokens,est_cost_usd,model";
      const [todayRows, weekRows, monthRows, logRows] = await Promise.all([
        table.select(`user_id=eq.${enc(userId)}&ts=gte.${dayStart.toISOString()}&select=${cols}&order=ts.desc&limit=2000`),
        table.select(`user_id=eq.${enc(userId)}&ts=gte.${weekStart.toISOString()}&select=input_tokens,output_tokens,est_cost_usd&limit=5000`),
        table.select(`user_id=eq.${enc(userId)}&ts=gte.${monthStart.toISOString()}&select=input_tokens,output_tokens,est_cost_usd&limit=20000`),
        table.select(`user_id=eq.${enc(userId)}&select=${cols}&order=ts.desc&limit=50`),
      ]);
      const today = emptyBucket();
      const byTier: Record<string, UsageBucket> = {};
      for (const r of todayRows) {
        addInto(today, r);
        const tier = r.lane === "platform" ? "scholar_ai" : typeof r.tier === "string" ? r.tier : "unknown";
        byTier[tier] ??= emptyBucket();
        addInto(byTier[tier], r);
      }
      const week = emptyBucket();
      for (const r of weekRows) addInto(week, r);
      const month = emptyBucket();
      for (const r of monthRows) addInto(month, r);
      const perConn = new Map<string, UsageConnectionSummary>();
      for (const r of todayRows) {
        const isPlatform = r.lane === "platform";
        const alias = isPlatform ? "Scholar AI" : typeof r.key_alias === "string" ? r.key_alias : "unknown";
        const provider = isPlatform ? "Scholar AI" : String(r.provider ?? "");
        const tier = isPlatform ? "scholar_ai" : typeof r.tier === "string" ? r.tier : undefined;
        const c = perConn.get(alias) ?? { keyAlias: alias, provider, tier, ...emptyBucket(), lastUsedAt: undefined };
        addInto(c, r);
        if (typeof r.ts === "string" && (!c.lastUsedAt || r.ts > c.lastUsedAt)) c.lastUsedAt = r.ts;
        perConn.set(alias, c);
      }
      return {
        today: { ...today, byTier },
        week,
        month,
        connections: [...perConn.values()].sort((a, b) => b.requests - a.requests),
        routeLog: logRows.map((r) => {
          const isPlatform = r.lane === "platform";
          return {
            ts: String(r.ts ?? ""),
            provider: isPlatform ? "Scholar AI" : String(r.provider ?? ""),
            model: isPlatform ? "Scholar AI" : String(r.model ?? ""),
            outcome: String(r.outcome ?? ""),
            fallbackFrom: isPlatform ? undefined : typeof r.fallback_from === "string" ? r.fallback_from : undefined,
            httpStatus: typeof r.http_status === "number" ? r.http_status : undefined,
            durationMs: typeof r.duration_ms === "number" ? r.duration_ms : undefined,
            inputTokens: typeof r.input_tokens === "number" ? r.input_tokens : undefined,
            outputTokens: typeof r.output_tokens === "number" ? r.output_tokens : undefined,
          };
        }),
      };
    },
    async purge() {
      const res = await (config.fetchImpl ?? fetch)(`${config.supabaseUrl.replace(/\/+$/, "")}/rest/v1/rpc/rollup_old_ai_usage`, {
        method: "POST",
        headers: { apikey: config.serviceRoleKey, Authorization: `Bearer ${config.serviceRoleKey}`, "Content-Type": "application/json" },
        body: "{}",
      });
      if (!res.ok) throw new Error(`rollup_old_ai_usage ${res.status}`);
    },
  };
};

let sink: UsageLedgerSink | null | undefined; // undefined = not yet resolved
export function setUsageLedgerSink(next?: UsageLedgerSink | null): void {
  sink = next;
}
// Off by default under test (like the discovery sweeper) so mocked fetches never see ledger
// writes; tests inject a fake with setUsageLedgerSink.
const theSink = (): UsageLedgerSink | null => {
  if (sink === undefined) sink = process.env.NODE_ENV === "test" || process.env.VITEST ? null : postgrestSink();
  return sink;
};

/** Writes ledger rows; never throws. No-op without a sink or a signed-in user. */
export async function recordUsage(rows: UsageRow[]): Promise<void> {
  if (!rows.length) return;
  const s = theSink();
  if (!s) return;
  try {
    await s.write(rows);
  } catch (err) {
    console.warn("[ai_usage] ledger write failed:", err instanceof Error ? err.message : err);
  }
}

export async function usageSummary(userId: string): Promise<UsageSummary | null> {
  const s = theSink();
  if (!s) return null;
  return s.summarize(userId);
}

/** Daily retention rollup (90-day raw window → monthly aggregates). */
export async function purgeOldUsage(): Promise<void> {
  const s = theSink();
  if (!s) return;
  try {
    await s.purge();
  } catch (err) {
    console.warn("[ai_usage] purge failed:", err instanceof Error ? err.message : err);
  }
}

const DEFAULT_PURGE_MS = 24 * 60 * 60_000;

/** Starts the nightly purge timer. Disabled in tests and when AI_USAGE_PURGE_MS=0; never keeps the process alive. */
export function startUsagePurgeTimer(intervalMs?: number): ReturnType<typeof setInterval> | undefined {
  if (process.env.NODE_ENV === "test" || process.env.VITEST) return undefined;
  const raw = process.env.AI_USAGE_PURGE_MS;
  const ms = intervalMs ?? (raw === undefined || raw.trim() === "" ? DEFAULT_PURGE_MS : Number(raw));
  if (!Number.isFinite(ms) || ms <= 0) return undefined;
  const t = setInterval(() => void purgeOldUsage(), ms);
  t.unref?.();
  void purgeOldUsage();
  return t;
}

/** Per-request cap: a route that fails over wildly still writes a bounded number of rows. */
const MAX_ROWS_PER_REQUEST = 50;

const keySlotOf = (group?: string): number => {
  const m = /#(\d+)$/.exec(group ?? "");
  return m ? Number(m[1]) : 1;
};

/**
 * Collects one request's router events into ledger rows and flushes them once.
 * `done` is the success row (with usage); `fallback`/`error`/`candidate_skipped`
 * are the audit trail (outcome = failure kind or skip reason). Flush also emits
 * the structured `route={...}` log line — task and outcome only, never prompt
 * text or credentials.
 */
export class RouteLedger {
  private rows: UsageRow[] = [];
  private lastFailedId?: string;

  constructor(
    private userId: string | undefined,
    private requestId: string,
    private task: string,
    private byId: Map<string, Candidate>,
  ) {}

  event(ev: RouterEvent): void {
    if (!this.userId || this.rows.length >= MAX_ROWS_PER_REQUEST) return;
    const cand = (id?: string) => (id ? this.byId.get(id) : undefined);
    const base = (c: Candidate | undefined, outcome: string) => {
      const group = c?.group ?? c?.provider ?? "unknown";
      return {
        user_id: this.userId!,
        request_id: this.requestId,
        provider: c?.provider ?? "unknown",
        via: group,
        key_alias: group,
        key_slot: keySlotOf(group),
        tier: c?.tier,
        model: c?.model ?? "unknown",
        task: this.task,
        lane: (c?.lane ?? "byok") as "byok" | "platform" | "local",
        outcome,
      };
    };
    if (ev.type === "done") {
      const c = cand(ev.candidateId);
      const attempt = ev.trace.at(-1);
      this.rows.push({
        ...base(c, "success"),
        http_status: 200,
        input_tokens: ev.usage.inputTokens,
        output_tokens: ev.usage.outputTokens,
        duration_ms: attempt?.durationMs,
        fallback_from: this.lastFailedId,
        est_cost_usd: null,
      });
    } else if (ev.type === "fallback") {
      this.rows.push({ ...base(cand(ev.from), ev.reason), http_status: ev.httpStatus, fallback_from: ev.fromLabel });
      this.lastFailedId = ev.from;
    } else if (ev.type === "error") {
      const attempt = ev.trace.at(-1);
      this.rows.push({ ...base(cand(attempt?.candidateId), ev.code), http_status: attempt?.httpStatus, duration_ms: attempt?.durationMs });
    } else if (ev.type === "candidate_skipped") {
      this.rows.push({ ...base(cand(ev.candidateId), `skipped:${ev.reason}`) });
    }
  }

  async flush(): Promise<void> {
    if (!this.rows.length) return;
    const rows = this.rows;
    this.rows = [];
    const done = rows.find((r) => r.outcome === "success");
    console.info(JSON.stringify({
      route: {
        requestId: this.requestId,
        task: this.task,
        answeredBy: done ? `${done.provider}/${done.model}` : undefined,
        outcome: done ? "success" : rows.at(-1)?.outcome ?? "exhausted",
        rows: rows.length,
        inputTokens: done?.input_tokens ?? 0,
        outputTokens: done?.output_tokens ?? 0,
      },
    }));
    await recordUsage(rows);
  }
}
