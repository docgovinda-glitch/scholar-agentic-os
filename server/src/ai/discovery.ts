/**
 * Background discovery for the person's AI connections.
 *
 * Connections register themselves by being seen in traffic (`liveModelsFor`
 * registers what it lists). The sweeper re-lists each registered connection on
 * a slow, jittered cadence, so the model catalogue, its health and the
 * quarantines stay current between requests instead of only being learned
 * (and waited on) mid-request:
 *
 *   - a cadence of hours, `AI_DISCOVERY_SWEEP_MS` to change it, `0` to disable;
 *   - off entirely in tests and when the server is not started;
 *   - one connection at a time with a small gap — free tiers are never burst-listed;
 *   - `GET /models` only: a model's real answerability is learned from real
 *     attempts (`learnFromFailure`), never from extra paid pings.
 *
 * Pure timing; every listing goes through `liveModelsFor` (cached, TTL'd).
 */
import { liveModelsFor, registeredConnections, clearLiveModelState } from "./liveModels.ts";

const DEFAULT_SWEEP_MS = 6 * 60 * 60_000;
const BETWEEN_CONNECTIONS_MS = 250;

let timer: ReturnType<typeof setInterval> | undefined;
let sweeping = false;

function sweepMsFromEnv(): number {
  const raw = process.env.AI_DISCOVERY_SWEEP_MS;
  if (raw === undefined || raw.trim() === "") return DEFAULT_SWEEP_MS;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_SWEEP_MS;
}

/** Re-lists every registered connection once, one at a time. Returns how many were refreshed. */
export async function sweepOnce(gapMs = BETWEEN_CONNECTIONS_MS): Promise<number> {
  if (sweeping) return 0;
  sweeping = true;
  let refreshed = 0;
  try {
    for (const e of registeredConnections()) {
      try {
        await liveModelsFor(e, true);
        refreshed++;
      } catch {
        // liveModelsFor never throws; this guards the loop itself.
      }
      if (gapMs > 0) await new Promise((r) => setTimeout(r, gapMs));
    }
  } finally {
    sweeping = false;
  }
  return refreshed;
}

/**
 * Starts the background sweeper. Disabled in tests (`NODE_ENV === "test"` or
 * `VITEST`) and when the cadence is `0`; the interval timer never keeps the
 * process alive. Returns the timer (or undefined when disabled).
 */
export function startDiscoverySweeper(intervalMs = sweepMsFromEnv()): ReturnType<typeof setInterval> | undefined {
  if (process.env.NODE_ENV === "test" || process.env.VITEST || process.env.AI_DISCOVERY_SWEEP_MS === "0") return undefined;
  if (intervalMs <= 0) return undefined;
  stopDiscoverySweeper();
  timer = setInterval(() => { void sweepOnce(); }, intervalMs);
  timer.unref?.();
  // A jittered first pass, so several instances never list in the same second.
  const first = setTimeout(() => { void sweepOnce(); }, Math.floor(Math.random() * Math.min(60_000, intervalMs / 10)));
  first.unref?.();
  return timer;
}

export function stopDiscoverySweeper(): void {
  if (timer) { clearInterval(timer); timer = undefined; }
}

/** Test helper: forget every registered connection with the rest of the discovery state. */
export function clearDiscoveryState(): void {
  clearLiveModelState();
}
