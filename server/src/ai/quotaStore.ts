/**
 * The one server-side quota estimator, keyed per model (`<connection>|<model>`),
 * fed from router events so Auto-Mode can rank a connection's pool by remaining
 * quota. Lives next to the breaker (`breaker.ts`): same lifecycle, memory-only,
 * learned from real traffic — never from probes.
 */
import { QuotaEstimator } from "../../../src/platform/router/quotaEstimator.ts";
import type { Candidate, RouterEvent } from "../../../src/platform/router/types.ts";

export const quotaEstimator = new QuotaEstimator();

/** The quota key of a candidate: connection + model (a per-model limit is not the account's). */
export const quotaKey = (c: Pick<Candidate, "group" | "provider" | "model">): string => `${c.group ?? c.provider}|${c.model}`;

/** Learns quota from one router event: retries carry the provider's own hint; done carries usage. */
export function observeQuotaEvent(c: Candidate | undefined, ev: RouterEvent): void {
  if (!c) return;
  const key = quotaKey(c);
  if (ev.type === "retry" && ev.reason === "rate_limit") {
    quotaEstimator.observeRateLimit(key, (ev as { waitMs?: number }).waitMs, false);
  }
  if (ev.type === "done") {
    quotaEstimator.observeUsage(key, ev.usage.inputTokens + ev.usage.outputTokens);
  }
}

/** Called from the router's failure hook: a 429/quota refusal with its hint. */
export function observeQuotaFailure(c: Pick<Candidate, "group" | "provider" | "model">, f: { kind?: string; retryAfterMs?: number; daily?: boolean }): void {
  if (f.kind === "rate_limit" || f.kind === "quota") {
    quotaEstimator.observeRateLimit(quotaKey(c), f.retryAfterMs, Boolean(f.daily) || f.kind === "quota");
  }
}
