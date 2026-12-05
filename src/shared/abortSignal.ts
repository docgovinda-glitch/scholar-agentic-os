/**
 * One signal that aborts when the caller's signal does, or after `ms`, whichever
 * comes first.
 *
 * A request that carries its own signal skips the client's response deadline
 * (`fetchWithResponseDeadline`), so a step that passes a Stop signal would
 * otherwise be able to wait forever. This keeps the Stop working and gives the
 * step a bound.
 */
export function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  if (!signal) return timeout;
  return typeof AbortSignal.any === "function" ? AbortSignal.any([signal, timeout]) : timeout;
}
