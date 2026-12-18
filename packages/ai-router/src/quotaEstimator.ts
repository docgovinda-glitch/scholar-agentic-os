/**
 * Rolling per-model quota estimates, learned only from what providers actually
 * report (rate-limit headers / 429 retry-after hints and observed usage) — never
 * invented. Auto-Mode ranks its pool by remaining-quota headroom so a model that
 * is nearly exhausted does not lead the chain while another still has room.
 *
 * Conservative by design:
 *   - an unknown window never blocks a candidate and never outranks a measured one;
 *   - when nothing is known about a connection, callers fall back to the existing
 *     ordering (no data, no reordering);
 *   - a known-exhausted window demotes the model to the back of its tier, it does
 *     not remove it (the router still has alternates if everything is low).
 *
 * Pure: shared by the server (fed from router events) and the tests.
 */

export interface QuotaWindow {
  /** Remaining units (requests or tokens) in this window; 0 when exhausted. */
  remaining: number;
  /** Unix ms when the window resets. */
  resetAt: number;
}

export interface QuotaState {
  /** Requests per minute. */
  rpm?: QuotaWindow;
  /** Tokens per minute. */
  tpm?: QuotaWindow;
  /** Tokens per day (a daily limit does not clear in a minute). */
  tpd?: QuotaWindow;
  updatedAt: number;
}

export interface QuotaHeadroom {
  /** False when nothing was ever observed for this key: callers must not reorder on it. */
  known: boolean;
  /** False when a known window is exhausted or below `needTokens`. */
  ok: boolean;
  /** Best estimate of remaining tokens in the tightest known window, when known. */
  remaining?: number;
  /** Ms until the soonest known window resets (0 when none pending). */
  resetInMs?: number;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export class QuotaEstimator {
  private state = new Map<string, QuotaState>();

  constructor(private now: () => number = Date.now) {}

  /** A successful call consumed tokens: shave them off any known minute/day windows. */
  observeUsage(key: string, tokens: number): void {
    if (!key || tokens <= 0) return;
    const t = this.now();
    const s = this.state.get(key) ?? { updatedAt: t };
    if (s.tpm && t < s.tpm.resetAt) s.tpm = { remaining: Math.max(0, s.tpm.remaining - tokens), resetAt: s.tpm.resetAt };
    if (s.tpd && t < s.tpd.resetAt) s.tpd = { remaining: Math.max(0, s.tpd.remaining - tokens), resetAt: s.tpd.resetAt };
    s.updatedAt = t;
    this.state.set(key, s);
  }

  /**
   * A rate limit was hit. `retryAfterMs` is the provider's own hint; without one
   * a per-minute window is assumed to reset in a minute, a daily one after a day
   * (never sooner than an hour, so a guess never looks "ready now").
   * `remainingTokens` is the provider-reported allowance still left in the window
   * (e.g. a `x-ratelimit-remaining` header); 0 when the limit is fully consumed.
   */
  observeRateLimit(key: string, retryAfterMs?: number, daily?: boolean, remainingTokens = 0): void {
    if (!key) return;
    const t = this.now();
    const s = this.state.get(key) ?? { updatedAt: t };
    const remaining = Math.max(0, remainingTokens);
    if (daily) {
      const hint = retryAfterMs && retryAfterMs > 0 ? retryAfterMs : DAY;
      const resetAt = Math.max(t + Math.max(hint, 60 * MINUTE), nextUtcMidnight(t));
      s.tpd = { remaining, resetAt };
      s.updatedAt = t;
    } else {
      const resetAt = t + (retryAfterMs && retryAfterMs > 0 ? Math.min(retryAfterMs, 2 * MINUTE) : MINUTE);
      s.rpm = { remaining, resetAt };
      s.tpm = { ...(s.tpm ?? { remaining, resetAt }), remaining, resetAt };
      s.updatedAt = t;
    }
    this.state.set(key, s);
  }

  /** A window that has reset frees its allowance again (amount unknown → treat as unknown). */
  private live(s: QuotaState | undefined): QuotaState | undefined {
    if (!s) return undefined;
    const t = this.now();
    const out: QuotaState = { updatedAt: s.updatedAt };
    if (s.rpm && t < s.rpm.resetAt) out.rpm = s.rpm;
    if (s.tpm && t < s.tpm.resetAt) out.tpm = s.tpm;
    if (s.tpd && t < s.tpd.resetAt) out.tpd = s.tpd;
    return out.updatedAt !== 0 && (out.rpm || out.tpm || out.tpd) ? out : undefined;
  }

  /** Conservative headroom for a preflight `needTokens`: the tightest known window decides. */
  headroom(key: string, needTokens = 0): QuotaHeadroom {
    const s = this.live(this.state.get(key));
    if (!s) return { known: false, ok: true };
    const windows = [s.tpm, s.tpd, s.rpm].filter((w): w is QuotaWindow => Boolean(w));
    if (!windows.length) return { known: false, ok: true };
    // rpm counts requests, not tokens: it can only make the answer "not ok", never inflate tokens.
    const tokenWindows = [s.tpm, s.tpd].filter((w): w is QuotaWindow => Boolean(w));
    const remaining = tokenWindows.length ? Math.min(...tokenWindows.map((w) => w.remaining)) : undefined;
    const resetInMs = Math.max(0, Math.min(...windows.map((w) => w.resetAt)) - this.now());
    const exhausted = windows.some((w) => w.remaining <= 0);
    const ok = !exhausted && (remaining === undefined || remaining >= needTokens);
    return { known: true, ok, remaining, resetInMs };
  }

  /** Test/debug. */
  snapshot(key: string): QuotaState | undefined {
    return this.state.get(key);
  }

  clear(): void {
    this.state.clear();
  }
}

const nextUtcMidnight = (t: number): number => {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
};

/**
 * Stable quota-aware ranking for an auto pool: models with known headroom lead
 * (most remaining first), unknown models keep their incoming order in the middle,
 * known-exhausted/insufficient models go last. Nothing is ever dropped here.
 */
export function rankByQuota<T>(items: T[], keyOf: (item: T) => string, needTokens: number, est: QuotaEstimator): T[] {
  const scored = items.map((item, i) => ({ item, i, h: est.headroom(keyOf(item), needTokens) }));
  const knownOk = scored.filter((s) => s.h.known && s.h.ok).sort((a, b) => (b.h.remaining ?? Infinity) - (a.h.remaining ?? Infinity) || a.i - b.i);
  const unknown = scored.filter((s) => !s.h.known);
  const knownLow = scored.filter((s) => s.h.known && !s.h.ok);
  return [...knownOk, ...unknown, ...knownLow].map((s) => s.item);
}
