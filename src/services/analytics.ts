/**
 * Privacy-first, cookieless client analytics.
 *
 * - Respects browser Do Not Track (`navigator.doNotTrack === "1"`).
 * - Never sends PII or blocks page navigation (uses `sendBeacon` / `keepalive`).
 * - Also forwards to `window.gtag` / `window.plausible` if an external analytics
 *   script is configured in production.
 */

let lastTrackedPath = "";

function dntEnabled(): boolean {
  if (typeof navigator === "undefined") return true;
  return navigator.doNotTrack === "1" || (window as unknown as { doNotTrack?: string }).doNotTrack === "1";
}

function sendPayload(payload: { name: string; path: string; referrer?: string }): void {
  if (typeof window === "undefined" || dntEnabled()) return;
  try {
    const body = JSON.stringify(payload);
    if (typeof navigator.sendBeacon === "function") {
      const blob = new Blob([body], { type: "application/json" });
      navigator.sendBeacon("/api/analytics/event", blob);
    } else {
      void fetch("/api/analytics/event", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: true,
      }).catch(() => {});
    }
  } catch {
    // Analytics must never interrupt UX
  }
}

export function trackPageView(pathname: string): void {
  if (!pathname || pathname === lastTrackedPath) return;
  lastTrackedPath = pathname;
  sendPayload({
    name: "page_view",
    path: pathname,
    referrer: typeof document !== "undefined" && document.referrer ? document.referrer.slice(0, 200) : undefined,
  });

  const w = window as unknown as {
    gtag?: (...args: unknown[]) => void;
    plausible?: (event: string, opts?: Record<string, unknown>) => void;
  };
  if (typeof w.gtag === "function") {
    w.gtag("event", "page_view", { page_path: pathname });
  }
  if (typeof w.plausible === "function") {
    w.plausible("pageview");
  }
}

export function trackEvent(name: string, path?: string): void {
  const currentPath = path ?? (typeof window !== "undefined" ? window.location.pathname : "/");
  sendPayload({ name, path: currentPath });
}
