import express from "express";
import { z } from "zod";
import { rateLimit } from "../src/middleware/rateLimit.ts";

const eventBody = z.object({
  name: z.string().min(1).max(64).regex(/^[a-z0-9_.-]+$/i),
  path: z.string().min(1).max(200),
  referrer: z.string().max(200).optional(),
});

interface AnalyticsState {
  startedAt: string;
  totalPageViews: number;
  totalEvents: number;
  byPath: Map<string, number>;
  byEvent: Map<string, number>;
}

const MAX_TRACKED_PATHS = 200;

const state: AnalyticsState = {
  startedAt: new Date().toISOString(),
  totalPageViews: 0,
  totalEvents: 0,
  byPath: new Map(),
  byEvent: new Map(),
};

function normalizePath(raw: string): string {
  const clean = raw.split("?")[0].split("#")[0].replace(/\/+$/, "") || "/";
  // Collapse dynamic UUID/project segments so analytics stays anonymous and bounded
  return clean
    .replace(/\/projects\/[^/]+/g, "/projects/:id")
    .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "/:uuid");
}

export function getAnalyticsSnapshot() {
  const topPaths = [...state.byPath.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([path, views]) => ({ path, views }));
  const events = Object.fromEntries(state.byEvent.entries());
  return {
    startedAt: state.startedAt,
    totalPageViews: state.totalPageViews,
    totalEvents: state.totalEvents,
    topPaths,
    events,
  };
}

const analyticsLimiter = rateLimit({
  prefix: "analytics-event",
  windowMs: 60 * 1000,
  max: 60,
  limitBy: "ip",
});

/**
 * Privacy-first, cookieless analytics ingestion.
 * Respects DNT on the client, stores zero PII/IPs, and keeps bounded counters in memory.
 */
export function registerAnalyticsRoutes(app: express.Express): void {
  app.post("/api/analytics/event", analyticsLimiter, express.json({ limit: "2kb" }), (req, res) => {
    const parsed = eventBody.safeParse(req.body);
    if (!parsed.success) {
      return res.status(204).end();
    }
    const { name, path } = parsed.data;
    const normPath = normalizePath(path);
    if (name === "page_view") {
      state.totalPageViews += 1;
      if (state.byPath.has(normPath) || state.byPath.size < MAX_TRACKED_PATHS) {
        state.byPath.set(normPath, (state.byPath.get(normPath) ?? 0) + 1);
      }
    } else {
      state.totalEvents += 1;
      state.byEvent.set(name, (state.byEvent.get(name) ?? 0) + 1);
    }
    res.status(204).end();
  });
}
