/**
 * Authentication middleware — verifies a Supabase access token and attaches
 * the user to the request.
 *
 * Used by server/routes/pocket.ts, server/routes/project.ts, and
 * server/routes/studio.ts.
 *
 * This deliberately does NOT use `@supabase/supabase-js`. The previous
 * implementation called `createClient()` inside the handler, which broke
 * production outright and was wasteful even when it worked:
 *
 *   1. `createClient()` constructs a `RealtimeClient`, which demands a native
 *      `WebSocket`. The runtime image was `node:20-alpine`, and Node 20 has no
 *      global WebSocket — so the constructor threw before any token was ever
 *      examined, and every authenticated request answered
 *      500 "Authentication failed". Observed in production:
 *
 *        Error: Node.js detected but native WebSocket not found.
 *          at WebSocketFactory.getWebSocketConstructor
 *          at new RealtimeClient
 *          at createClient
 *          at requireAuth
 *
 *      The Dockerfile is on Node 22 now, which fixes that specific crash — but
 *      pinning authentication to a Node version over a realtime feature it
 *      never uses is a coupling worth deleting, not merely satisfying.
 *
 *   2. It constructed an entire client — auth, postgrest, storage, realtime —
 *      on every request, in order to make one HTTP call.
 *
 * Verifying a token is a single GET against GoTrue, which is what supabase-js
 * does underneath. Doing it directly is smaller, has no WebSocket dependency,
 * and allocates nothing per request.
 */

import type { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import { getSupabaseRestConfig, SupabaseTable } from "../supabaseRest";
import {
  recordAccountStatusLookupFailure,
  recordAccountStatusLookupSuccess,
} from "../monitoring/securityAlerts";
import {
  clearAllAuthCaches,
  deleteCachedToken,
  getCachedAccountStatus,
  getCachedTokenUser,
  invalidateUserAuthCache,
  isTokenRevoked,
  revokeAccessToken,
  setCachedAccountStatus,
  setCachedTokenUser,
} from "./tokenCacheStore";

export { revokeAccessToken, invalidateUserAuthCache };

const getSupabaseUrl = () => process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const getSupabaseServiceRole = () => process.env.SUPABASE_SERVICE_ROLE_KEY;

/** Abandon a hung identity-provider call rather than holding the request open. */
const VERIFY_TIMEOUT_MS = 8000;

export interface AuthenticatedUser {
  id: string;
  email: string | null;
}

export interface VerifyResult {
  ok: boolean;
  user?: AuthenticatedUser;
  /** Distinguishes "the token is bad" (401) from "we could not check" (503). */
  reason?: "unconfigured" | "invalid" | "unavailable";
}

export function __clearTokenCacheForTests(): void {
  clearAllAuthCaches();
}

function verifyLocalJwt(token: string, secret: string): VerifyResult | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;

  try {
    const headerStr = Buffer.from(headerB64, "base64url").toString("utf8");
    const header = JSON.parse(headerStr);
    if (header.alg !== "HS256") return null;

    const dataToSign = `${headerB64}.${payloadB64}`;
    const expectedSig = crypto.createHmac("sha256", secret).update(dataToSign).digest("base64url");

    const sigBuf = Buffer.from(sigB64);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return { ok: false, reason: "invalid" };
    }

    const payloadStr = Buffer.from(payloadB64, "base64url").toString("utf8");
    const payload = JSON.parse(payloadStr);

    if (payload.exp && typeof payload.exp === "number" && payload.exp * 1000 <= Date.now()) {
      return { ok: false, reason: "invalid" };
    }

    if (!payload.sub || typeof payload.sub !== "string") {
      return { ok: false, reason: "invalid" };
    }

    // Reject anon or service_role tokens if presented as user access tokens
    if (payload.role && payload.role !== "authenticated") {
      return { ok: false, reason: "invalid" };
    }
    if (payload.aud && payload.aud !== "authenticated") {
      return { ok: false, reason: "invalid" };
    }

    const user: AuthenticatedUser = {
      id: payload.sub,
      email: typeof payload.email === "string" ? payload.email : null,
    };

    setCachedTokenUser(token, user, payload.exp);
    return { ok: true, user };
  } catch {
    return null;
  }
}

/**
 * Exchange an access token for its user via GoTrue or local JWT verification.
 *
 * Exported for testing: it carries the whole security decision, and that
 * should be assertable without standing up Express.
 */
export async function verifyAccessToken(token: string): Promise<VerifyResult> {
  if (await isTokenRevoked(token)) {
    deleteCachedToken(token);
    return { ok: false, reason: "invalid" };
  }

  const cached = getCachedTokenUser(token);
  if (cached) {
    return { ok: true, user: cached };
  }

  const jwtSecret = process.env.SUPABASE_JWT_SECRET;
  if (jwtSecret) {
    const localResult = verifyLocalJwt(token, jwtSecret);
    if (localResult) {
      return localResult;
    }
  }

  const supabaseUrl = getSupabaseUrl();
  const supabaseServiceRole = getSupabaseServiceRole();

  if (!supabaseUrl || !supabaseServiceRole) {
    return { ok: false, reason: "unconfigured" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VERIFY_TIMEOUT_MS);

  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: {
        // `apikey` authenticates this service to GoTrue; the bearer token is
        // the end user's. Both are required — the endpoint rejects either alone.
        apikey: supabaseServiceRole,
        Authorization: `Bearer ${token}`,
      },
      signal: controller.signal,
    });

    if (res.status === 401 || res.status === 403) return { ok: false, reason: "invalid" };

    // Anything else non-2xx is Supabase failing, not the user's token being
    // wrong. Reporting that as 401 would tell a signed-in user to sign in
    // again during an outage they cannot do anything about.
    if (!res.ok) return { ok: false, reason: "unavailable" };

    const body = (await res.json()) as { id?: string; email?: string | null };
    if (!body?.id) return { ok: false, reason: "invalid" };

    const user = { id: body.id, email: body.email ?? null };
    setCachedTokenUser(token, user);
    return { ok: true, user };
  } catch {
    // Network failure, DNS failure, or the abort above.
    return { ok: false, reason: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

interface ProfileStatusRow extends Record<string, unknown> {
  account_status: string;
}

/**
 * Enforces `profiles.account_status` ('active' | 'restricted' | 'suspended' | 'deleted')
 * on every authenticated request.
 *
 * Fails open for unknown/previously-active accounts on transient `profiles`
 * lookup errors so a database blip does not lock out all signed-in users, while:
 *  1) preserving any stale `blocked: true` cache entry so a known-suspended user
 *     cannot regain access during a lookup failure, and
 *  2) tracking repeated failures and emitting high-severity security alerts
 *     (structured `[SECURITY_ALERT]` logs + optional HTTPS webhook) when
 *     consecutive/windowed errors cross `ACCOUNT_STATUS_ALERT_THRESHOLD`.
 */
async function isAccountBlocked(userId: string): Promise<boolean> {
  const cached = getCachedAccountStatus(userId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.blocked;
  }

  const config = getSupabaseRestConfig();
  if (!config) return cached?.blocked ?? false;
  try {
    const table = new SupabaseTable<ProfileStatusRow>(config, "profiles");
    const row = await table.selectOne(`id=eq.${encodeURIComponent(userId)}&select=account_status`);
    // Only an actual, present, non-'active' string blocks — an
    // unexpectedly-shaped or missing field fails open rather than locking
    // everyone out over a malformed response.
    const blocked = typeof row?.account_status === "string" && row.account_status !== "active";
    setCachedAccountStatus(userId, blocked);
    recordAccountStatusLookupSuccess();
    return blocked;
  } catch (err) {
    recordAccountStatusLookupFailure(userId, err);
    // Preserve known-suspended state across stale TTL if lookup fails; fail open only for non-blocked users.
    return cached?.blocked === true;
  }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (process.env.NODE_ENV !== "production" && process.env.LOCAL_DEV_AUTH_BYPASS === "1") {
    (req as Request & { user?: AuthenticatedUser }).user = {
      id: "00000000-0000-0000-0000-000000000000",
      email: "localhost@scholar.ink",
    };
    next();
    return;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({ error: "Missing or invalid authorization header" });
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: "Missing or invalid authorization header" });
    return;
  }

  const result = await verifyAccessToken(token);

  if (result.ok && result.user) {
    if (await isAccountBlocked(result.user.id)) {
      res.status(403).json({ error: "This account is suspended." });
      return;
    }
    (req as Request & { user?: AuthenticatedUser }).user = result.user;
    next();
    return;
  }

  switch (result.reason) {
    case "unconfigured":
      // Fail closed, and say so precisely — this is an operator error, and
      // "invalid token" would send them hunting in entirely the wrong place.
      console.error(
        "auth: VITE_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set; refusing all authenticated requests"
      );
      res.status(500).json({ error: "Auth service not configured" });
      return;
    case "unavailable":
      // 503, not 401: the token may well be valid.
      res.status(503).json({ error: "Could not verify your session right now. Please retry." });
      return;
    default:
      res.status(401).json({ error: "Invalid or expired token" });
  }
}
