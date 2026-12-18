import express from "express";
import { getSupabaseRestConfig } from "../src/supabaseRest.ts";
import { createServiceLayer, type ServiceLayer } from "../src/services/serviceLayer.ts";

/**
 * P1-5: Inspect the effective project persistence backend without exposing
 * credentials. The mode comes from the service layer, which mirrors
 * resolveStore() in src/services/store/projectStore.ts, so the reported mode
 * matches reality.
 *
 * "in-memory-EPHEMERAL" is deliberately loud: any monitoring tool or
 * operator reading the health response should immediately see the risk.
 */

const DEEP_TIMEOUT_MS = 3000;

/**
 * ?deep=1: can the server reach its database through the Supabase Data API?
 * Answers only "ok" / "unreachable" / "not-configured" — never URLs, status
 * bodies or error text.
 */
async function databaseCheck(fetchImpl: typeof fetch = fetch): Promise<"ok" | "unreachable" | "not-configured"> {
  const config = getSupabaseRestConfig();
  if (!config) return "not-configured";
  try {
    const res = await fetchImpl(`${config.supabaseUrl.replace(/\/$/, "")}/rest/v1/presentation_decks?select=id&limit=1`, {
      headers: { apikey: config.serviceRoleKey, Authorization: `Bearer ${config.serviceRoleKey}` },
      signal: AbortSignal.timeout(DEEP_TIMEOUT_MS),
    });
    return res.ok ? "ok" : "unreachable";
  } catch {
    return "unreachable";
  }
}

export function registerHealthRoutes(
  app: express.Express,
  deps: { fetchImpl?: typeof fetch; services?: ServiceLayer } = {}
): void {
  const services = deps.services ?? createServiceLayer();
  // Health Check
  app.get("/api/health", async (req, res) => {
    const { mode, durable } = services.persistence;
    const body: Record<string, unknown> = {
      status: "healthy",
      timestamp: new Date().toISOString(),
      // P1-5: persistence backend visibility — "in-memory-EPHEMERAL" means
      // projects will be lost on restart. Production deployments MUST show
      // "supabase-rest" here; anything else is a misconfiguration alert.
      persistenceMode: mode,
      persistenceDurable: durable,
      commit: services.runningCommit,
    };
    if (req.query.deep === "1") {
      const database = await databaseCheck(deps.fetchImpl);
      body.checks = { database };
      if (database === "unreachable") {
        body.status = "degraded";
        return res.status(503).json(body);
      }
    }
    res.json(body);
  });
}
