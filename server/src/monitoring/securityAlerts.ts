/**
 * Security operational alerting for fail-open paths (such as repeated
 * `profiles.account_status` lookup failures in `requireAuth`).
 *
 * Emits structured `[SECURITY_ALERT]` logs for log-based monitors and
 * optionally dispatches HTTPS webhook alerts (with sliding-window threshold
 * and cooldown to prevent alert storms during upstream blips).
 */

export interface SecurityAlertEvent {
  event: "account_status_lookup_repeated_failure";
  severity: "high";
  consecutiveFailures: number;
  windowFailures: number;
  userId: string;
  errorMessage: string;
  timestamp: string;
}

export type SecurityAlertListener = (alert: SecurityAlertEvent) => void | Promise<void>;

export const ACCOUNT_STATUS_ALERT_THRESHOLD = 3;
export const ACCOUNT_STATUS_ALERT_WINDOW_MS = 60_000;
export const ACCOUNT_STATUS_ALERT_COOLDOWN_MS = 300_000;

let consecutiveFailures = 0;
let failureTimestamps: number[] = [];
let lastAlertAt = 0;
let totalAlertsEmitted = 0;
const listeners = new Set<SecurityAlertListener>();

export function onSecurityAlert(listener: SecurityAlertListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function recordAccountStatusLookupSuccess(): void {
  consecutiveFailures = 0;
}

async function sendWebhookAlert(payload: SecurityAlertEvent): Promise<void> {
  const rawWebhook = process.env.SECURITY_ALERT_WEBHOOK_URL?.trim();
  if (!rawWebhook) return;
  let parsed: URL;
  try {
    parsed = new URL(rawWebhook);
  } catch {
    return;
  }
  // Enforce HTTPS for outbound alert webhooks to protect operational metadata.
  if (parsed.protocol !== "https:") return;

  try {
    await fetch(parsed.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });
  } catch (err) {
    console.error("[securityAlerts] Failed to deliver webhook alert:", (err as Error).message);
  }
}

export function recordAccountStatusLookupFailure(userId: string, err: unknown): void {
  const now = Date.now();
  const errorMessage = err instanceof Error ? err.message : String(err);

  consecutiveFailures += 1;
  failureTimestamps = failureTimestamps.filter((ts) => now - ts <= ACCOUNT_STATUS_ALERT_WINDOW_MS);
  failureTimestamps.push(now);

  console.warn(
    `[auth] account_status lookup failed (consecutive=${consecutiveFailures}, window=${failureTimestamps.length}): ${errorMessage}`
  );

  const thresholdReached =
    consecutiveFailures >= ACCOUNT_STATUS_ALERT_THRESHOLD ||
    failureTimestamps.length >= ACCOUNT_STATUS_ALERT_THRESHOLD;

  if (thresholdReached && (lastAlertAt === 0 || now - lastAlertAt >= ACCOUNT_STATUS_ALERT_COOLDOWN_MS)) {
    lastAlertAt = now;
    totalAlertsEmitted += 1;

    const alert: SecurityAlertEvent = {
      event: "account_status_lookup_repeated_failure",
      severity: "high",
      consecutiveFailures,
      windowFailures: failureTimestamps.length,
      userId,
      errorMessage,
      timestamp: new Date(now).toISOString(),
    };

    console.error("[SECURITY_ALERT] Repeated account_status lookup failures while failing open:", JSON.stringify(alert));

    for (const listener of listeners) {
      Promise.resolve()
        .then(() => listener(alert))
        .catch(() => {});
    }

    void sendWebhookAlert(alert);
  }
}

export function getAccountStatusAlertStats(): {
  consecutiveFailures: number;
  windowFailures: number;
  totalAlertsEmitted: number;
} {
  const now = Date.now();
  failureTimestamps = failureTimestamps.filter((ts) => now - ts <= ACCOUNT_STATUS_ALERT_WINDOW_MS);
  return {
    consecutiveFailures,
    windowFailures: failureTimestamps.length,
    totalAlertsEmitted,
  };
}

export function __resetSecurityAlertsForTests(): void {
  consecutiveFailures = 0;
  failureTimestamps = [];
  lastAlertAt = 0;
  totalAlertsEmitted = 0;
  listeners.clear();
}
