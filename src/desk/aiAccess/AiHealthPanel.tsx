import { useCallback, useState } from "react";
import { AlertTriangle, ChevronDown, RefreshCw } from "lucide-react";
import { authedFetch, json } from "../api/client";

/**
 * "Why isn't my AI working?" — the states that make a *configured* connection not
 * answer, said in one place instead of leaving the person to guess.
 *
 * Everything shown here already exists server-side: the breaker's pause per
 * connection (`GET /api/ai/connections`), each provider's model-list health and
 * the models that are paused or retired (`GET /api/ai/providers`). Nothing probes
 * a provider until the panel is opened.
 */

interface ConnectionStatus {
  id: string;
  label: string;
  tier?: string;
  state: "closed" | "open" | "half_open";
  retryInMs: number;
  reason?: string;
}

interface ProviderHealth {
  listed: boolean;
  totalListed: number;
  limited: Array<{ model: string; retryInMs: number }>;
  retired: Array<{ model: string; retryInMs: number }>;
  lastOkAt?: number;
  staleAt?: number;
}

interface ProviderEntry {
  provider: string;
  models?: unknown[];
  error?: string;
  unsupported?: boolean;
  staleAt?: number;
  health?: ProviderHealth;
}

interface ProvidersResponse {
  providers?: ProviderEntry[];
  entries?: Array<{ provider: string; via?: string; model?: string; tier?: string }>;
}

const REASON_TEXT: Record<string, string> = {
  quota: "out of credit",
  auth: "key rejected",
  rate_limit: "rate limited",
  timeout_first_token: "timed out",
  timeout_idle: "timed out",
  server: "provider error",
  overloaded: "provider busy",
  network: "unreachable",
  model_unavailable: "model unavailable",
};

const fmtWait = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
};

const groupOf = (e: { via?: string; provider: string }) => e.via ?? e.provider;

/** The most AI connections one request can carry (the server's limit). */
const MAX_CONNECTIONS = 24;

export function AiHealthPanel() {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connections, setConnections] = useState<ConnectionStatus[] | null>(null);
  const [providers, setProviders] = useState<ProvidersResponse | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [connRes, provRes] = await Promise.all([
        authedFetch("/api/ai/connections"),
        authedFetch("/api/ai/providers"),
      ]);
      if (connRes.ok) setConnections(((await json(connRes)) as { connections?: ConnectionStatus[] }).connections ?? []);
      if (provRes.ok) setProviders((await json(provRes)) as ProvidersResponse);
      if (!connRes.ok && !provRes.ok) setError("The connection status could not be read. Try again.");
    } catch {
      setError("The connection status could not be read. Try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  const healthByGroup = new Map<string, ProviderHealth | undefined>();
  for (const p of providers?.providers ?? []) healthByGroup.set(p.provider, p.health);
  const listProblemByGroup = new Map<string, ProviderEntry>();
  for (const p of providers?.providers ?? []) if (p.error || p.unsupported || p.staleAt) listProblemByGroup.set(p.provider, p);

  const rows = connections ?? [];
  const paused = rows.filter((r) => r.state !== "closed");
  const notListed = [...listProblemByGroup.keys()];
  const groups = new Set((providers?.entries ?? []).map(groupOf));
  const overLimit = (providers?.entries?.length ?? 0) > MAX_CONNECTIONS;

  const summary = rows.length === 0 && !providers
    ? "Check what each connection is doing"
    : [
      `${groups.size || rows.length} connection${(groups.size || rows.length) === 1 ? "" : "s"}`,
      paused.length ? `${paused.length} paused` : null,
      notListed.length ? `${notListed.length} with an unreadable model list` : null,
    ].filter(Boolean).join(" · ");

  return (
    <details
      data-testid="ai-health-panel"
      open={open}
      onToggle={(e) => {
        const isOpen = (e.currentTarget as HTMLDetailsElement).open;
        setOpen(isOpen);
        if (isOpen && !connections && !providers) void load();
      }}
      className="mb-5 rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)]"
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-left [&::-webkit-details-marker]:hidden">
        <AlertTriangle className="h-4 w-4 shrink-0 text-[color:var(--text-muted)]" aria-hidden="true" />
        <span className="min-w-0 flex-1 text-sm font-medium text-[color:var(--text-primary)]">
          Why isn't my AI working?
        </span>
        <span className="hidden shrink-0 text-xs text-[color:var(--text-muted)] sm:inline">{summary}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-[color:var(--text-muted)] transition-transform [[open]_&]:rotate-180" aria-hidden="true" />
      </summary>

      <div className="border-t border-[color:var(--border-subtle)] px-4 py-3 text-left">
        <p className="text-xs leading-relaxed text-[color:var(--text-secondary)]">
          A connection can be configured and still not answer. This lists what the app knows right now
          {connections ? " — nothing here is a guess about your key." : "."}
        </p>

        {loading && (
          <p role="status" className="mt-3 flex items-center gap-2 text-xs text-[color:var(--text-muted)]">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            Reading your connections…
          </p>
        )}

        {error && (
          <p role="status" className="mt-3 text-xs text-[color:var(--state-danger)]">{error}</p>
        )}

        {!loading && rows.length === 0 && !error && connections && (
          <p className="mt-3 text-xs text-[color:var(--text-secondary)]">
            No AI connection reached the server with this request. Add a key or connect a local model above.
          </p>
        )}

        {rows.length > 0 && (
          <ul data-testid="ai-health-connections" className="mt-3 divide-y divide-[color:var(--border-subtle)]">
            {rows.map((c) => {
              const health = healthByGroup.get(c.id);
              const listProblem = listProblemByGroup.get(c.id);
              const pausedNow = c.state !== "closed";
              return (
                <li key={c.id} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                  <span className="min-w-0 text-[13px] font-medium text-[color:var(--text-primary)]">{c.label}</span>
                  <span className="min-w-0 text-xs text-[color:var(--text-secondary)]">
                    {pausedNow
                      ? `Paused (${REASON_TEXT[c.reason ?? ""] ?? c.reason ?? "not answering"}); tried again in ${fmtWait(c.retryInMs)}`
                      : health?.retired.length
                        ? `Ready; ${health.retired.length} model${health.retired.length === 1 ? "" : "s"} retired by the provider`
                        : health?.limited.length
                          ? `Ready; ${health.limited.length} model${health.limited.length === 1 ? "" : "s"} at a rate limit`
                          : listProblem
                            ? `Model list unreadable${listProblem.staleAt ? " (using the last good one)" : ""}${listProblem.error ? `: ${listProblem.error}` : ""}`
                            : "Ready"}
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        {notListed.length > 0 && (
          <p className="mt-3 text-xs leading-relaxed text-[color:var(--text-secondary)]">
            A model list that cannot be read means the provider's model endpoint did not answer — your key is not
            necessarily at fault. A model you chose yourself is still tried.
          </p>
        )}

        {overLimit && (
          <p className="mt-3 text-xs leading-relaxed text-[color:var(--text-secondary)]">
            Only the first {MAX_CONNECTIONS} connections travel with a request, so the ones after that are never
            tried. Remove a few, or keep the ones you want first.
          </p>
        )}

        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="mt-3 inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-[color:var(--border-subtle)] px-3 text-xs font-medium text-[color:var(--text-primary)] transition-colors hover:bg-[color:var(--surface-hover)] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          Check again
        </button>
      </div>
    </details>
  );
}
