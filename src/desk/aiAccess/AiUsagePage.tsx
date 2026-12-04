import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Coins, Hash, RefreshCw, Route as RouteIcon } from "lucide-react";
import { authedFetch, json } from "../api/client";

/**
 * /ai-usage — "how much do I have left, free and paid": today's token totals
 * split by tier, requests today, estimated spend this month, per-connection
 * cards (usage today + any pause with a live countdown) and the failover
 * audit trail (the last 50 route transitions), all read from the server-owned
 * ai_usage ledger through GET /api/ai/usage.
 */

interface Bucket {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  estCostUsd: number;
}

interface UsageResponse {
  ok: boolean;
  today: Bucket & { byTier: Record<string, Bucket> };
  week: Bucket;
  month: Bucket;
  connections: Array<Bucket & { keyAlias: string; provider: string; tier?: string; lastUsedAt?: string }>;
  routeLog: Array<{
    ts: string;
    provider: string;
    model: string;
    outcome: string;
    fallbackFrom?: string;
    httpStatus?: number;
    durationMs?: number;
    inputTokens?: number;
    outputTokens?: number;
  }>;
}

interface ConnectionStatus {
  id: string;
  label: string;
  tier?: string;
  state: "closed" | "open" | "half_open";
  retryInMs: number;
  reason?: string;
}

const fmtNum = (n: number) => n.toLocaleString("en-US");
const fmtCost = (n: number) => (n > 0 ? `$${n < 0.01 ? n.toFixed(4) : n.toFixed(2)}` : "$0.00");
const fmtTime = (ts: string) => {
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? ts : d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
};

function Tile({ icon: Icon, label, value, sub }: { icon: typeof Hash; label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-4">
      <div className="flex items-center gap-1.5 text-xs text-[color:var(--text-muted)]">
        <Icon className="w-3.5 h-3.5" aria-hidden="true" />
        {label}
      </div>
      <div className="mt-1 text-lg font-bold text-[color:var(--text-primary)] tabular-nums">{value}</div>
      {sub && <div className="text-[11px] text-[color:var(--text-muted)]">{sub}</div>}
    </div>
  );
}

export function AiUsagePage() {
  const navigate = useNavigate();
  const [usage, setUsage] = useState<UsageResponse | null>(null);
  const [connections, setConnections] = useState<ConnectionStatus[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [u, c] = await Promise.all([
          authedFetch("/api/ai/usage").then((r) => json<UsageResponse>(r)),
          authedFetch("/api/ai/connections").then((r) => json<{ connections?: ConnectionStatus[] }>(r)).catch(() => ({ connections: [] as ConnectionStatus[] })),
        ]);
        if (!alive) return;
        setUsage(u);
        setConnections(c.connections ?? []);
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : "Could not load AI usage.");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const pauseByKey = new Map((connections ?? []).map((c) => [c.id, c]));

  return (
    <div className="min-h-screen w-full bg-[color:var(--surface-canvas)] text-[color:var(--text-primary)]">
      <div className="mx-auto max-w-3xl px-4 py-6 space-y-5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate("/ai-access")}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] px-3 py-2 text-xs font-semibold text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> AI Access
          </button>
          <h1 className="text-base font-bold">AI Usage</h1>
        </div>

        {loading && <p className="text-xs text-[color:var(--text-muted)]">Loading usage…</p>}
        {error && <p role="alert" className="text-xs text-[color:var(--state-warning)]">{error}</p>}

        {usage && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3" data-testid="ai-usage-tiles">
              <Tile icon={Hash} label="Tokens today" value={fmtNum(usage.today.inputTokens + usage.today.outputTokens)} sub={`${fmtNum(usage.today.inputTokens)} in · ${fmtNum(usage.today.outputTokens)} out`} />
              <Tile icon={RefreshCw} label="Requests today" value={fmtNum(usage.today.requests)} sub={`${fmtNum(usage.week.requests)} this week`} />
              <Tile icon={Coins} label="Est. spend this month" value={fmtCost(usage.month.estCostUsd)} sub="estimate where the provider publishes prices" />
              <Tile icon={RouteIcon} label="Free / paid today" value={`${fmtNum(usage.today.byTier.free?.outputTokens ?? 0)} / ${fmtNum(usage.today.byTier.paid?.outputTokens ?? 0)}`} sub="output tokens, free tier / paid tier" />
            </div>

            <section className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-5 space-y-3">
              <h2 className="text-sm font-semibold">Connections today</h2>
              {usage.connections.length === 0 && <p className="text-xs text-[color:var(--text-muted)]">No AI calls recorded today.</p>}
              <ul className="space-y-2">
                {usage.connections.map((c) => {
                  const pause = pauseByKey.get(c.keyAlias);
                  return (
                    <li key={c.keyAlias} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] px-3 py-2 text-xs">
                      <span className="font-medium">
                        {c.keyAlias}
                        {c.tier && <span className="ml-2 text-[11px] font-normal text-[color:var(--text-muted)]">{c.tier}</span>}
                      </span>
                      <span className="text-[color:var(--text-secondary)] tabular-nums">
                        {fmtNum(c.requests)} req · {fmtNum(c.inputTokens + c.outputTokens)} tok
                        {c.estCostUsd > 0 && ` · ${fmtCost(c.estCostUsd)}`}
                        {pause && pause.state !== "closed" && <span className="ml-2 text-[color:var(--state-warning)]">paused ({pause.reason ?? "limited"})</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-5 space-y-3">
              <h2 className="text-sm font-semibold">Route log — last 50 transitions</h2>
              {usage.routeLog.length === 0 && <p className="text-xs text-[color:var(--text-muted)]">No routes recorded yet.</p>}
              <ul className="space-y-1 text-xs" data-testid="ai-usage-route-log">
                {usage.routeLog.map((r, i) => (
                  <li key={i} className="flex flex-wrap gap-x-2 rounded border-b border-[color:var(--border-subtle)] pb-1 text-[color:var(--text-secondary)]">
                    <span className="tabular-nums text-[color:var(--text-muted)]">{fmtTime(r.ts)}</span>
                    <span className="font-medium text-[color:var(--text-primary)]">{r.provider}/{r.model}</span>
                    {r.fallbackFrom && <span>from {r.fallbackFrom}</span>}
                    <span className={r.outcome === "success" ? "text-[color:var(--text-muted)]" : "text-[color:var(--state-warning)]"}>
                      {r.outcome}{r.httpStatus ? ` (HTTP ${r.httpStatus})` : ""}
                    </span>
                    {r.outcome === "success" && <span className="tabular-nums">· {fmtNum((r.inputTokens ?? 0) + (r.outputTokens ?? 0))} tok</span>}
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
