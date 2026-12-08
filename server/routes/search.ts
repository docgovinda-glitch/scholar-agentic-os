import express, { type Request, type Response } from "express";
import { z } from "zod";
import { getProjectStore } from "../../src/services/store/projectStore.ts";
import { currentUserId, asyncRoute, listOwnedProjectSummaries } from "./project/core/projectHelpers.ts";
import { requireAuth } from "../src/middleware/auth.ts";
import { getSupabaseRestConfig, SupabaseTable } from "../src/supabaseRest.ts";
import { rateLimit } from "../src/middleware/rateLimit.ts";

const liveSearchLimiter = rateLimit({ prefix: "live-search", windowMs: 60_000, max: 12, limitBy: "ip" });
const MAX_CONCURRENT_LIVE_SEARCHES = 4;
let activeLiveSearches = 0;

interface ClaimRow {
  claim_id: string;
  project_id: string;
  text: string;
}

export function registerSearchRoutes(app: express.Application) {
  const router = express.Router();
  router.use(requireAuth);

  router.get("/", asyncRoute(async (req, res) => {
    const query = (req.query.q as string || "").toLowerCase();
    
    // Search projects. Only titles and answers are read here; the slim path
    // keeps the full documents out of the transfer.
    const store = getProjectStore();
    const projects = await listOwnedProjectSummaries(store, currentUserId(req));
    
    const matchingProjects = projects.filter(p => {
      const title = p.answers["working_title"] || p.answers["title"] || "";
      const area = p.answers["research_area"] || "";
      return title.toLowerCase().includes(query) || area.toLowerCase().includes(query);
    });

    let matchingClaims: Array<{ id: string; projectId: string; title: string; type: string }> = [];
    if (query.trim().length > 0 && projects.length > 0) {
      const config = getSupabaseRestConfig();
      if (config) {
        const claimsTable = new SupabaseTable(config, "project_claims");
        const encodedQuery = encodeURIComponent(query.trim());
        const userProjectIds = projects.map(p => p.projectId);
        const inList = userProjectIds.map(id => encodeURIComponent(id)).join(",");
        const claimsRows = (await claimsTable.select(
          `project_id=in.(${inList})&text=ilike.*${encodedQuery}*&limit=50`
        )) as unknown as ClaimRow[];
        
        const userProjectIdSet = new Set(userProjectIds);
        matchingClaims = claimsRows
          .filter(r => userProjectIdSet.has(r.project_id))
          .map(r => ({
            id: r.claim_id,
            projectId: r.project_id,
            title: r.text.length > 80 ? r.text.substring(0, 80) + "..." : r.text,
            type: "claim"
          }));
      }
    }

    res.json({
      projects: matchingProjects.map(p => ({
        id: p.projectId,
        title: p.answers["working_title"] || p.answers["title"] || "Untitled",
        type: "project"
      })),
      vaultSources: [],
      claims: matchingClaims
    });
  }));

  // Live web + scholarly retrieval: the one RetrievalService used by AskScholar and every workspace.
  const liveSearchBody = z.object({
    query: z.string().trim().min(1).max(2000),
    limit: z.coerce.number().int().min(1).max(120).optional(),
    candidateBudget: z.coerce.number().int().min(1).max(600).optional(),
    discipline: z.string().max(40).optional(),
    mode: z.enum(["all", "scholarly", "web", "deep_research"]).optional(),
  });

  const runLiveSearch = async (input: unknown, req: Request, res: Response) => {
    const parsed = liveSearchBody.safeParse(input);
    if (!parsed.success) {
      return res.status(400).json({ error: "A non-empty query is required." });
    }
    if (activeLiveSearches >= MAX_CONCURRENT_LIVE_SEARCHES) {
      res.setHeader("Retry-After", "5");
      return res.status(503).json({ error: "Live search is busy. Retry in a few seconds." });
    }

    activeLiveSearches++;
    const controller = new AbortController();
    const abortIfDisconnected = () => {
      if (!res.writableEnded) controller.abort();
    };
    req.once("aborted", abortIfDisconnected);
    res.once("close", abortIfDisconnected);

    try {
      const { retrieveSources } = await import("../src/retrieval/retrievalService.ts");
      const out = await retrieveSources({ ...parsed.data, signal: controller.signal });
      res.json({
        success: true,
        count: out.results.length,
        searchedCount: out.searchedCount,
        results: out.results,
        queriesExecuted: out.queriesExecuted,
        providers: out.providers,
        complexity: out.complexity,
        discipline: out.discipline,
        retrievedAt: out.retrievedAt,
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      res.status(502).json({ error: `Live search failed: ${err instanceof Error ? err.message : String(err)}` });
    } finally {
      req.off("aborted", abortIfDisconnected);
      res.off("close", abortIfDisconnected);
      activeLiveSearches = Math.max(0, activeLiveSearches - 1);
    }
  };

  router.post("/live", liveSearchLimiter, asyncRoute(async (req, res) => runLiveSearch(req.body, req, res)));
  router.get("/live", liveSearchLimiter, asyncRoute(async (req, res) =>
    runLiveSearch({ query: req.query.q, limit: req.query.limit, mode: req.query.mode, discipline: req.query.discipline }, req, res)
  ));

  app.use("/api/search", router);
}


