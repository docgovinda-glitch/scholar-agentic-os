import express from "express";
import helmet from "helmet";
import path from "path";
import fs from "fs";
import dotenv from "dotenv";

import "express-async-errors";
import { rateLimit } from "./server/src/middleware/rateLimit.ts";
import { errorHandler } from "./server/src/middleware/errorHandler.ts";
import { getMaxUploadMb } from "./server/src/middleware/uploadGuard.ts";
import { registerDefaultParsers } from "./src/document_intelligence/index.ts";
import { registerBuiltinAgents } from "./src/app/mesh/agents/index.ts";
import { CitationStyleRegistry } from "./src/citation_compliance/formattingEngine.ts";
import { APA7Formatter } from "./src/citation_compliance/formatters/apa7.ts";
import { IEEEFormatter } from "./src/citation_compliance/formatters/ieee.ts";
import { MLA9Formatter } from "./src/citation_compliance/formatters/mla9.ts";
import { ChicagoFormatter } from "./src/citation_compliance/formatters/chicago.ts";
import { ChicagoNotesFormatter } from "./src/citation_compliance/formatters/chicagoNotes.ts";
import { HarvardFormatter } from "./src/citation_compliance/formatters/harvard.ts";
import { VancouverFormatter } from "./src/citation_compliance/formatters/vancouver.ts";
import {
  DIRECT_BROWSER_CALL_ORIGINS,
} from "./src/config/providerCatalog.ts";
import http from "node:http";
import { log, requestLogger } from "./server/src/logging.ts";
import { LOCAL_RUNNERS } from "./src/config/localRunnerCatalog.ts";
import { registerAiRunRoutes } from "./server/routes/aiRun.ts";
import { startDiscoverySweeper } from "./server/src/ai/discovery.ts";
import { startUsagePurgeTimer } from "./server/src/ai/usageLedger.ts";
import { startThreadTombstonePurgeTimer } from "./server/src/askThreads/threadStore.ts";
import { aiRouteDecorator } from "./server/src/ai/routerBridge.ts";
import { legacyAgentPath } from "./server/src/middleware/legacyAgentPath.ts";
import { onProjectSaved } from "./src/services/store/projectStore.ts";
import { mirrorAssignmentProject } from "./server/src/assignmentRelational.ts";
import { registerHealthRoutes, registerAdminRoutes, registerAuthRoutes, registerAIRoutes, registerStudioRoutes, registerProjectRoutes, registerAiAccessRoutes, registerSearchRoutes, registerParseRoutes, registerResearchToolsRoutes, registerPresentationRoutes, registerAnalyticsRoutes, registerSupabaseProxy, registerSupabaseWsProxy } from "./server/routes/index.ts";
import { registerProcessLifecycleGuards } from "./server/src/lifecycle.ts";
import { PUBLIC_ROUTE_META, SEO_LANDING_BY_PATH } from "./src/shared/seoRoutes.ts";

if (!process.env.VITEST && process.env.NODE_ENV !== "test") {
  dotenv.config();
}

// Bind to environment $PORT if provided (e.g. Render), defaulting to 3000.
const PORT = Number(process.env.PORT) || 3000;

// Resolve server directory across both dev ESM (`tsx server.ts`) and production CJS (`dist/server.cjs`).

const app = express();
app.set("trust proxy", 1);

// Force HTTPS in production (respecting reverse-proxy x-forwarded-proto, skipping loopback & health checks)
if (process.env.NODE_ENV === "production") {
  app.use((req, res, next) => {
    const proto = req.get("x-forwarded-proto");
    const host = req.get("host");
    if (
      proto &&
      proto !== "https" &&
      host &&
      !host.startsWith("localhost") &&
      !host.startsWith("127.0.0.1") &&
      req.path !== "/api/health"
    ) {
      return res.redirect(301, `https://${host}${req.originalUrl}`);
    }
    next();
  });
}

app.use(requestLogger);

// Security headers: CSP is enforced in BOTH development and production so CSP
// violations (unlisted origins, inline scripts, unsafe-eval, frame-src) are
// caught during local development instead of only surfacing in production.
// The policy explicitly permits Supabase endpoints, BYOK providers, scholarly
// discovery APIs, and local AI loopback runners.
const localRunnerSources = Array.from(
  new Set(
    LOCAL_RUNNERS.flatMap((runner) => {
      const port = new URL(runner.defaultEndpoint).port;
      return port ? [`http://localhost:${port}`, `http://127.0.0.1:${port}`] : [];
    })
  )
);

// upgrade-insecure-requests is explicitly set to null so local runners (Ollama, LM Studio) on plain HTTP loopback can connect.
// INLINE_THEME_SCRIPT_CSP_HASH matches index.html's inline theme-flash-prevention <script>;
// VITE_REACT_REFRESH_CSP_HASH matches @vitejs/plugin-react's dev HMR preamble script (allowed ONLY outside production).
// Both hashes are verified by scripts/verify-csp-hash.mjs on every `npm run lint`.
const INLINE_THEME_SCRIPT_CSP_HASH = "'sha256-2cbDWWj8VdkmPxU7zcMwu+BT/Fc1QAJFambUGGJ38xU='";
const VITE_REACT_REFRESH_CSP_HASH = "'sha256-Z2/iFzh9VMlVkEOar1f/oSHWwQk3ve1qk/C2WdsC4Xk='";

export function buildCspDirectives(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  rawSupabaseUrl: string | undefined = process.env.VITE_SUPABASE_URL
): Record<string, Iterable<string> | null> {
  const isProduction = nodeEnv === "production";
  const supabaseOrigin =
    rawSupabaseUrl && rawSupabaseUrl.startsWith("http")
      ? new URL(rawSupabaseUrl).origin
      : undefined;

  return {
    ...helmet.contentSecurityPolicy.getDefaultDirectives(),
    "upgrade-insecure-requests": null,
    "connect-src": [
      "'self'",
      ...(supabaseOrigin ? [supabaseOrigin, supabaseOrigin.replace("https://", "wss://")] : []),
      ...DIRECT_BROWSER_CALL_ORIGINS,
      "http://localhost:*",
      "http://127.0.0.1:*",
      ...(isProduction ? [] : ["ws://localhost:*", "ws://127.0.0.1:*"]),
      ...localRunnerSources,
      "https://api.openalex.org",
      "https://api.crossref.org",
      "https://api.datacite.org",
      "https://europepmc.org",
      "https://doaj.org",
      "https://api.semanticscholar.org",
      "https://export.arxiv.org",
      "https://api.worldbank.org",
      "https://sdmx.oecd.org",
      "https://challenges.cloudflare.com",
      "https://fonts.googleapis.com",
      "https://fonts.gstatic.com",
      "https://accounts.google.com",
      "https://www.googletagmanager.com",
      "https://www.google-analytics.com",
      "https://region1.google-analytics.com",
    ],
    // CaptchaWidget (src/desk/auth/CaptchaWidget.tsx) injects Cloudflare
    // Turnstile's script tag at runtime and Turnstile renders its
    // challenge in an iframe — both are blocked by helmet's default
    // `'self'`-only script-src/frame-src without these two additions.
    // Google Identity Services (GIS) requires https://accounts.google.com for script and iframe.
    // Google Analytics 4 (gtag.js) uses https://www.googletagmanager.com when VITE_GA_MEASUREMENT_ID is set.
    // Hash sources allow index.html's theme script (and Vite's React Fast Refresh preamble in dev only)
    // without opening 'unsafe-inline' or 'unsafe-eval'.
    "script-src": [
      "'self'",
      "https://challenges.cloudflare.com",
      "https://accounts.google.com",
      "https://www.googletagmanager.com",
      INLINE_THEME_SCRIPT_CSP_HASH,
      ...(isProduction ? [] : [VITE_REACT_REFRESH_CSP_HASH]),
    ],
    "img-src": ["'self'", "data:", "https://www.google-analytics.com", "https://www.googletagmanager.com", "https://www.google.com"],
    "frame-src": ["'self'", "https://challenges.cloudflare.com", "https://accounts.google.com"],
    "form-action": ["'self'", ...(supabaseOrigin ? [supabaseOrigin] : [])],
  };
}

// crossOriginOpenerPolicy:
// Helmet defaults to `Cross-Origin-Opener-Policy: same-origin`, which severs `window.opener`
// and blocks cross-origin postMessage communication when Google Identity Services (GIS)
// communicates via postMessage. Disabling COOP leaves browser default 'unsafe-none'.
app.use(
  helmet({
    crossOriginOpenerPolicy: false,
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: {
      directives: buildCspDirectives(),
    },
  })
);

// Zero-Retention Privacy Guard: Client-held BYOK keys in transient headers
// are never logged, persisted, or leaked to console or disk.
app.use((req, _res, next) => {
  if (req.headers["x-ai-api-key"] || req.headers["x-api-key"]) {
    // Redact from standard console logging if request headers are inspected
    const key = (req.headers["x-ai-api-key"] || req.headers["x-api-key"]) as string;
    if (key) {
      Object.defineProperty(req.headers, "x-ai-api-key-safe", {
        value: `***${key.slice(-4)}`,
        enumerable: false,
        configurable: true,
      });
    }
  }
  next();
});


// Old browser tabs still call /api/projects/:id/agent/...; serve them from /agentic.
app.use(legacyAgentPath);

// Body parser middleware.
//
// The limit was a hardcoded "50mb", which sits badly on the free plan's
// 512 MB of RAM (render.yaml): express buffers the raw body, then the decoded
// string, and /api/parse-file additionally base64-decodes it into a Buffer —
// so one 50 MB upload transiently costs a multiple of that, and two
// concurrent ones can push the instance into an OOM kill. On Render an OOM
// kill restarts the container, which means the next visitor pays a fresh
// cold start; the memory ceiling and the cold-start budget are the same
// problem viewed from two sides.
//
// Made configurable rather than merely smaller, so that moving to a
// larger plan is an env-var change and not a code change. At 25 MB of JSON
// the real ceiling is roughly an 18 MB file once base64's ~33% expansion is
// accounted for, which covers ordinary article and thesis PDFs.
// Register Supabase streaming reverse proxy BEFORE body parsers to ensure
// raw, unbuffered streaming for database, auth, and storage endpoints.
registerSupabaseProxy(app);

const MAX_UPLOAD_MB = getMaxUploadMb();
const BODY_LIMIT = `${MAX_UPLOAD_MB}mb`;
app.use(express.json({ limit: BODY_LIMIT }));
app.use(express.urlencoded({ limit: BODY_LIMIT, extended: true }));

// ==========================================
// T006 — Rate limiting & brute-force protection
// ==========================================

// AI abuse protection: bound generation & streaming by IP
const aiAbuseLimit = rateLimit({
  prefix: "ai-abuse",
  windowMs: 60 * 1000,
  max: 20,
  limitBy: "ip",
});

const studioLimit = rateLimit({
  prefix: "studio",
  windowMs: 60 * 1000,
  max: 200,
  limitBy: "ip",
});

const projectLimit = rateLimit({
  prefix: "project",
  windowMs: 60 * 1000,
  max: 600,
  limitBy: "ip",
});

// ==========================================
// ROUTE REGISTRATION
// ==========================================

// Initialize Document Intelligence Engine & Multi-Agent Mesh
registerDefaultParsers();
registerBuiltinAgents();

// Citation Style Registry (Ask Scholar OS) - registered once at startup
const citationStyleRegistry = CitationStyleRegistry.getInstance();
citationStyleRegistry.register(new APA7Formatter());
citationStyleRegistry.register(new IEEEFormatter());
citationStyleRegistry.register(new MLA9Formatter());
citationStyleRegistry.register(new ChicagoFormatter());
citationStyleRegistry.register(new ChicagoNotesFormatter());
citationStyleRegistry.register(new HarvardFormatter());
citationStyleRegistry.register(new VancouverFormatter());

// Register all route handlers
registerHealthRoutes(app);
registerAdminRoutes(app);
registerAuthRoutes(app);
// Unified AI router: one streaming endpoint for every feature (src/platform/router).
app.use(["/api/ai/run", "/api/ai/models", "/api/ai/retry", "/api/ai/usage"], aiAbuseLimit);
registerAiRunRoutes(app);
// Background discovery: re-lists the connections seen in traffic on a slow,
// jittered cadence so the model catalogue and its health stay current between
// requests (off in tests; AI_DISCOVERY_SWEEP_MS=0 disables).
startDiscoverySweeper();
// Nightly ai_usage retention rollup (90-day raw window → monthly aggregates; off in tests,
// AI_USAGE_PURGE_MS=0 disables).
startUsagePurgeTimer();
// Nightly ask_threads tombstone purge (deleted-thread markers older than 90 days; off in tests,
// ASK_TOMBSTONE_PURGE_MS=0 disables).
startThreadTombstonePurgeTimer();
// Every other AI call site runs through the same router (server/src/ai/routerBridge.ts);
// their JSON responses carry an `aiRoute` summary of which model answered and why.
app.use(["/api/ai", "/api/projects/:id/agentic", "/api/projects/:id/assignment", "/api/projects/:id/thesis", "/api/projects/:id/presentation", "/api/projects/:id/manuscript", "/api/projects/:id/journal-requirements", "/api/projects/:id/cover-letter", "/api/studio/refine", "/api/presentations"], aiRouteDecorator);
registerAIRoutes(app, aiAbuseLimit, citationStyleRegistry);
registerStudioRoutes(app, studioLimit);
// Coursework (OT-01) saves are mirrored into normalized per-stage tables.
onProjectSaved(mirrorAssignmentProject);
registerProjectRoutes(app, projectLimit);
registerAiAccessRoutes(app);
registerSearchRoutes(app);
registerParseRoutes(app);
registerResearchToolsRoutes(app);
registerPresentationRoutes(app);
registerAnalyticsRoutes(app);

// Unmatched /api/* paths must answer as the API (JSON 404), never fall through
// to the SPA catch-all below, which would mask the miss behind a 200 HTML shell.
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Not found", code: "API_ROUTE_NOT_FOUND" });
});

// Global Error Handler (must be registered after all routes)
app.use(errorHandler);

// ==========================================
// VITE MIDDLEWARE SETUP
// ==========================================
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    // Imported lazily, not at module top level. Vite is a dev-only concern —
    // this branch is the only thing that touches it — but a top-level import
    // becomes an unconditional require() in the esbuild CJS bundle, which
    // dragged Vite and its dependency tree into the production image and made
    // it load on every cold start. Inside the branch, production never
    // resolves the module at all.
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    // Serve production build files
    const distPath = path.join(process.cwd(), "dist");

    // Force-unregister any lingering Service Workers and prevent client asset freezing
    app.get(["/sw.js", "/registerSW.js"], (req, res) => {
      res.setHeader("Content-Type", "application/javascript");
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");
      res.send(`
        self.addEventListener('install', () => { self.skipWaiting(); });
        self.addEventListener('activate', (e) => {
          e.waitUntil(
            Promise.all([
              self.registration.unregister(),
              caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))),
              self.clients.claim()
            ]).then(() => {
              return self.clients.matchAll({ type: 'window' });
            }).then((clients) => {
              clients.forEach((c) => { if ('navigate' in c) c.navigate(c.url); });
            })
          );
        });
      `);
    });

    app.use(express.static(distPath, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith(".html") || filePath.endsWith("sw.js") || filePath.endsWith("registerSW.js")) {
          res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
          res.setHeader("Pragma", "no-cache");
          res.setHeader("Expires", "0");
        } else if (filePath.includes("/assets/")) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        } else if (/\.(ico|svg|png|webp|json)$/i.test(filePath)) {
          res.setHeader("Cache-Control", "public, max-age=86400");
        } else if (/\.(xml|txt)$/i.test(filePath)) {
          res.setHeader("Cache-Control", "public, max-age=3600");
        }
      }
    }));

    // Static Route Guard (B5): Prevent missing assets and crawler files from falling through to index.html
    const staticExtensionRegex = /\.(js|css|json|map|png|jpg|jpeg|gif|svg|ico|woff2?|ttf|eot|webp|txt|xml)$/i;
    const knownRootFiles = new Set(["/robots.txt", "/sitemap.xml", "/llms.txt", "/ai-catalog.json", "/favicon.ico", "/favicon.svg"]);

    app.get("*", (req, res, next) => {
      const cleanPath = req.path;
      if (knownRootFiles.has(cleanPath)) {
        const filePath = path.join(distPath, cleanPath);
        if (!fs.existsSync(filePath)) {
          return res.status(404).type("text/plain").send("Not Found");
        }
      }
      if (staticExtensionRegex.test(cleanPath)) {
        return res.status(404).type("text/plain").send("Not Found");
      }
      next();
    });

    const escapeHtmlAttr = (s: string) =>
      s
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    const escapeHtmlText = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const rawIndexHtml = fs.existsSync(path.join(distPath, "index.html"))
      ? fs.readFileSync(path.join(distPath, "index.html"), "utf8")
      : null;
    const verificationTags = [
      process.env.GOOGLE_SITE_VERIFICATION
        ? `<meta name="google-site-verification" content="${escapeHtmlAttr(process.env.GOOGLE_SITE_VERIFICATION.trim())}" />`
        : "",
      process.env.BING_SITE_VERIFICATION
        ? `<meta name="msvalidate.01" content="${escapeHtmlAttr(process.env.BING_SITE_VERIFICATION.trim())}" />`
        : "",
    ]
      .filter(Boolean)
      .join("\n    ");
    const baseIndexHtml =
      rawIndexHtml && verificationTags
        ? rawIndexHtml.replace("</head>", `    ${verificationTags}\n  </head>`)
        : rawIndexHtml;

    const renderRouteHtml = (reqPath: string): string | null => {
      if (!baseIndexHtml) return null;
      const cleanPath = reqPath === "/" ? "/" : reqPath.replace(/\/+$/, "") || "/";
      const meta = PUBLIC_ROUTE_META[cleanPath];
      if (!meta) return baseIndexHtml;

      const canonical = `https://askscholar.net${cleanPath}`;
      const safeTitle = escapeHtmlText(meta.title);
      const safeTitleAttr = escapeHtmlAttr(meta.title);
      const safeDescAttr = escapeHtmlAttr(meta.description);

      let html = baseIndexHtml
        .replace(/<title>[\s\S]*?<\/title>/, `<title>${safeTitle}</title>`)
        .replace(/<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${safeDescAttr}" />`)
        .replace(/<meta property="og:title" content="[^"]*"\s*\/?>/, `<meta property="og:title" content="${safeTitleAttr}" />`)
        .replace(/<meta property="og:description" content="[^"]*"\s*\/?>/, `<meta property="og:description" content="${safeDescAttr}" />`)
        .replace(/<meta property="og:url" content="[^"]*"\s*\/?>/, `<meta property="og:url" content="${canonical}" />`)
        .replace(/<meta name="twitter:title" content="[^"]*"\s*\/?>/, `<meta name="twitter:title" content="${safeTitleAttr}" />`)
        .replace(/<meta name="twitter:description" content="[^"]*"\s*\/?>/, `<meta name="twitter:description" content="${safeDescAttr}" />`)
        .replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, `<link rel="canonical" href="${canonical}" />`);

      const landing = SEO_LANDING_BY_PATH.get(cleanPath);
      if (landing) {
        const faqSchema = {
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: landing.faqs.map((f) => ({
            "@type": "Question",
            name: f.q,
            acceptedAnswer: { "@type": "Answer", text: f.a },
          })),
        };
        const faqScript = `<script type="application/ld+json">${JSON.stringify(faqSchema).replace(/</g, "\\u003c")}</script>`;
        const noscriptSummary = `<noscript><main><h1>${escapeHtmlText(landing.h1)}</h1><p>${escapeHtmlText(landing.subtitle)}</p></main></noscript>`;
        html = html.replace("</head>", `    ${faqScript}\n  </head>`).replace('<div id="root"></div>', `<div id="root"></div>\n    ${noscriptSummary}`);
      }
      return html;
    };

    // Single page application support with strict no-cache to guarantee fresh deployments
    app.get("*", (req, res) => {
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");
      const html = renderRouteHtml(req.path);
      if (html) {
        return res.type("html").send(html);
      }
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  // Start Server
  // 32 KB header limit (Node's default is 16 KB): the x-ai-keyring header carries up to 24 connections with their keys.
  const server = http.createServer({ maxHeaderSize: 32 * 1024 }, app);
  registerSupabaseWsProxy(server);

  // Process lifecycle guards: graceful drain-and-exit on SIGTERM/SIGINT (exit 0)
  // AND on uncaughtException (exit 1 after draining in-flight HTTP work so the
  // process never stays alive with potentially corrupted state).
  registerProcessLifecycleGuards(server);

  server.listen(PORT, "0.0.0.0", () => {
    log.info({ port: PORT }, "server listening");
  });
}

export { app };

if (process.env.NODE_ENV !== "test") {
  startServer();
}
