/**
 * The two recovery preferences of the AI-access revamp, and the request headers
 * that carry them to the server (same pattern as the tier order: the person's
 * synced preferences are read on the device, sent per AI request, never stored
 * server-side).
 *
 *   offlineScaffold          Opt-in to the labelled offline section scaffold when
 *                            every AI fails on a first draft. Default OFF: a scaffold
 *                            is never a surprise "mock" answer.
 *   neverSpendWithoutAsking  Hard stop at the paid tier instead of automatic
 *                            paid failover. Default OFF.
 *
 * Pure: shared by the browser, the server and the tests.
 */

export const OFFLINE_SCAFFOLD_PREF = "offlineScaffold";
export const OFFLINE_SCAFFOLD_HEADER = "x-ai-offline-scaffold";

export const NEVER_SPEND_PREF = "neverSpendWithoutAsking";
export const SPEND_GATE_HEADER = "x-ai-spend-gate";
export const SPEND_GATE_NEVER = "never";

/** The offline scaffold is opt-in: only an explicit "true" enables it. */
export function offlineScaffoldEnabled(prefs: Record<string, string | undefined> | undefined): boolean {
  return prefs?.[OFFLINE_SCAFFOLD_PREF] === "true";
}

export function neverSpendWithoutAsking(prefs: Record<string, string | undefined> | undefined): boolean {
  return prefs?.[NEVER_SPEND_PREF] === "true";
}

/** The headers carrying the two preferences with an AI request. */
export function recoveryHeaders(prefs: Record<string, string | undefined> | undefined): Record<string, string> {
  return {
    ...(offlineScaffoldEnabled(prefs) ? { [OFFLINE_SCAFFOLD_HEADER]: "1" } : {}),
    ...(neverSpendWithoutAsking(prefs) ? { [SPEND_GATE_HEADER]: SPEND_GATE_NEVER } : {}),
  };
}

/** Server side: is the offline scaffold allowed for this request? */
export function scaffoldAllowedFromHeader(header: unknown): boolean {
  return header === "1";
}

/** Server side: the spend gate this request carries ("never" pauses the paid tier). */
export function spendGateFromHeader(header: unknown): string | undefined {
  return header === SPEND_GATE_NEVER ? SPEND_GATE_NEVER : undefined;
}
