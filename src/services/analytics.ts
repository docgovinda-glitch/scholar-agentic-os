/**
 * Privacy-first analytics + optional Google Analytics 4 (GA4) loader.
 *
 * - Always logs anonymized, cookieless page views to `/api/analytics/event`
 *   (surfaced in the Admin Dashboard).
 * - Automatically initializes Google Analytics 4 (`gtag.js`) when
 *   `VITE_GA_MEASUREMENT_ID` (e.g. `G-XXXXXXXXXX`) is set in env.
 * - Respects browser Do Not Track (`navigator.doNotTrack === "1"`).
 */

let lastTrackedPath = "";
let gaInitialized = false;

function dntEnabled(): boolean {
  if (typeof navigator === "undefined") return true;
  return navigator.doNotTrack === "1" || (window as unknown as { doNotTrack?: string }).doNotTrack === "1";
}

const DEFAULT_GA_MEASUREMENT_ID = "G-T2K4R9PWNL";

/** Loads Google Analytics 4 (gtag.js) once (defaults to AskScholar GA4 stream in production, overridable via VITE_GA_MEASUREMENT_ID). */
export function initGoogleAnalytics(): void {
  if (gaInitialized || typeof window === "undefined" || typeof document === "undefined" || dntEnabled()) return;
  const isLocal = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
  const envId = (import.meta.env?.VITE_GA_MEASUREMENT_ID as string | undefined)?.trim();
  const measurementId = envId || (isLocal ? "" : DEFAULT_GA_MEASUREMENT_ID);
  if (!measurementId || !/^G-[A-Z0-9]+$/i.test(measurementId)) return;

  gaInitialized = true;
  const w = window as unknown as { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void };
  w.dataLayer = w.dataLayer || [];
  w.gtag = function gtag(...args: unknown[]) {
    w.dataLayer!.push(args);
  };
  w.gtag("js", new Date());
  w.gtag("config", measurementId, { send_page_view: false, anonymize_ip: true });

  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
  document.head.appendChild(script);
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
  const w = window as unknown as { gtag?: (...args: unknown[]) => void };
  if (typeof w.gtag === "function") {
    w.gtag("event", name, { page_path: currentPath });
  }
}
