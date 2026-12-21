import { useEffect, useState } from "react";
import { Coins, Hash, Info, RefreshCw, Route as RouteIcon } from "lucide-react";
import { authedFetch, json } from "../api/client";

/**
 * The "Usage" section of AI Access — "how much do I have left, free and paid":
 * today's token totals split by tier, requests today, estimated spend this
 * month, per-connection cards (usage today + any pause with a live countdown)
 * and the failover audit trail (the last 50 route transitions), read from the
 * server-owned ai_usage ledger through GET /api/ai/usage.
 *
 * When the server has no ledger yet (the ai_usage migration is not applied),
 * the section says so plainly and still shows each connection's live pause
 * state from GET /api/ai/connections.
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

export function UsageSection() {
  const [usage, setUsage] = useState<UsageResponse | null>(null);
  const [ledgerAvailable, setLedgerAvailable] = useState(true);
  const [connections, setConnections] = useState<ConnectionStatus[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const [uRes, c] = await Promise.all([
        authedFetch("/api/ai/usage").catch(() => null),
        authedFetch("/api/ai/connections").then((r) => json<{ connections?: ConnectionStatus[] }>(r)).catch(() => ({ connections: [] as ConnectionStatus[] })),
      ]);
      if (!alive) return;
      setConnections(c.connections ?? []);
      if (uRes && uRes.status === 503) {
        setLedgerAvailable(false);
      } else if (uRes && uRes.ok) {
        setUsage(await uRes.json());
      } else {
        setError(uRes ? `Could not load AI usage (HTTP ${uRes.status}).` : "Could not load AI usage.");
      }
      setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const pauseByKey = new Map((connections ?? []).map((c) => [c.id, c]));

  return (
    <div className="space-y-6 text-left">
      <div className="mb-5 text-left">
        <h2 className="text-xl font-semibold tracking-tight text-[color:var(--text-primary)]">Usage</h2>
        <p className="mt-1 text-xs text-[color:var(--text-secondary)] max-w-2xl leading-relaxed">
          What your AI connections spent today and this month, and every model switch along the way.
        </p>
      </div>

      {loading && <p className="text-xs text-[color:var(--text-muted)]">Loading usage…</p>}

      {!loading && !ledgerAvailable && (
        <div className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] px-3 py-2.5 text-xs text-[color:var(--text-secondary)]" data-testid="ai-usage-unavailable">
          <Info className="w-4 h-4 mt-0.5 shrink-0 text-[color:var(--text-muted)]" aria-hidden="true" />
          <span>
            The usage ledger is not available on this server yet — it appears once the <code>ai_usage</code> database migration is applied.
            Connection status below is live either way.
          </span>
        </div>
      )}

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
            <h3 className="text-sm font-semibold">Connections today</h3>
            {usage.connections.length === 0 && <p className="text-xs text-[color:var(--text-muted)]">No AI calls recorded today.</p>}
            <ul className="space-y-2">
              {usage.connections.map((c) => {
                const pause = pauseByKey.get(c.keyAlias);
                const isScholarAi = c.tier === "scholar_ai" || c.keyAlias === "Scholar AI";
                return (
                  <li key={c.keyAlias} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] px-3 py-2 text-xs">
                    <span className="font-medium">
                      {c.keyAlias}
                      {c.tier && (
                        <span className="ml-2 text-[11px] font-normal text-[color:var(--text-muted)]">
                          {isScholarAi ? "Scholar Credits" : c.tier}
                        </span>
                      )}
                    </span>
                    <span className="text-[color:var(--text-secondary)] tabular-nums">
                      {fmtNum(c.requests)} req ·{" "}
                      {isScholarAi
                        ? `${fmtNum((c.inputTokens + c.outputTokens) * 2)} credits`
                        : `${fmtNum(c.inputTokens + c.outputTokens)} tok`}
                      {!isScholarAi && c.estCostUsd > 0 && ` · ${fmtCost(c.estCostUsd)}`}
                      {pause && pause.state !== "closed" && <span className="ml-2 text-[color:var(--state-warning)]">paused ({pause.reason ?? "limited"})</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-5 space-y-3">
            <h3 className="text-sm font-semibold">Route log — last 50 transitions</h3>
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

      {!loading && (ledgerAvailable || connections !== null) && (
        <section className="rounded-[var(--radius-md)] border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] p-5 space-y-3">
          <h3 className="text-sm font-semibold">Connection status</h3>
          {(connections ?? []).length === 0 && <p className="text-xs text-[color:var(--text-muted)]">No AI connection is currently configured.</p>}
          <ul className="space-y-2" data-testid="ai-usage-connections">
            {(connections ?? []).map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)] px-3 py-2 text-xs">
                <span className="font-medium">
                  {c.label}
                  {c.tier && <span className="ml-2 text-[11px] font-normal text-[color:var(--text-muted)]">{c.tier}</span>}
                </span>
                <span className={c.state === "closed" ? "text-[color:var(--text-muted)]" : "text-[color:var(--state-warning)]"}>
                  {c.state === "closed" ? "ready" : `paused (${c.reason ?? "limited"})`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
