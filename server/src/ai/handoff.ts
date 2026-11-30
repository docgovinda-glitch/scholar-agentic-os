/**
 * The browser hand-off, in one place. When the next model is one only the user's computer can reach, the server
 * sends the exact prompt with a signed challenge (`handOffPayload`); the browser runs it and sends the answer
 * back, which is accepted only when the challenge matches this user and exactly this prompt.
 *
 * Two readers, on purpose:
 * - `readVerifiedBrowserResult`: a route that makes one model call. An answer that does not verify is refused
 *   (InvalidLlmChallengeError, 403).
 * - `findBrowserAnswer`: a route that makes several calls. An answer for another of its prompts is simply not
 *   this one's, so it is passed over, never used.
 */
import crypto from "node:crypto";
import type express from "express";
import { z } from "zod";
import { InvalidLlmChallengeError, type BrowserAiPayload } from "./aiRouteErrors.ts";

/** What is read from a request: enough for Express requests and the partial ones tests and jobs pass. */
export interface HandOffRequest {
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
  user?: { id?: string };
  originalUrl?: string;
  url?: string;
}

const CHALLENGE_TTL_MS = 15 * 60 * 1000;
const bodyOf = (req: HandOffRequest | express.Request) => ((req as HandOffRequest).body ?? {}) as { llmResult?: unknown; challengeToken?: unknown; browserResults?: unknown };
const userIdOf = (req: HandOffRequest | express.Request): string => {
  const r = req as HandOffRequest;
  return String(r?.user?.id || r?.headers?.["x-user-id"] || "anonymous");
};

const EPHEMERAL_BOOT_CHALLENGE_SECRET = crypto.randomBytes(32).toString("hex");

export function resolveLlmChallengeSecret(): string {
  if (process.env.LLM_CHALLENGE_SECRET && process.env.LLM_CHALLENGE_SECRET.trim().length >= 16) {
    return process.env.LLM_CHALLENGE_SECRET.trim();
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "LLM_CHALLENGE_SECRET must be set (>= 16 chars) in production; refusing to fall back to SUPABASE_SERVICE_ROLE_KEY (F-13)."
    );
  }
  return EPHEMERAL_BOOT_CHALLENGE_SECRET;
}

export interface LlmChallengePayload {
  userId: string;
  routeId: string;
  promptHash: string;
  expiresAt: number;
}

export function computePromptHash(systemPrompt: string = "", userPrompt: string = ""): string {
  return crypto.createHash("sha256").update(`${systemPrompt || ""}:::${userPrompt || ""}`).digest("hex");
}

export function signLlmChallenge(payload: { userId: string; routeId: string; promptHash: string; expiresAt: number }): string {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", resolveLlmChallengeSecret()).update(data).digest("base64url");
  return `${data}.${signature}`;
}

export function verifyLlmChallenge(token: string, expectedUserId: string, promptHash?: string): boolean {
  if (!token || typeof token !== "string") return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [data, signature] = parts;
  const expectedSignature = crypto.createHmac("sha256", resolveLlmChallengeSecret()).update(data).digest("base64url");

  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expectedSignature);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }

  try {
    const payloadStr = Buffer.from(data, "base64url").toString("utf8");
    const payload: LlmChallengePayload = JSON.parse(payloadStr);

    if (!payload.expiresAt || typeof payload.expiresAt !== "number" || payload.expiresAt < Date.now()) {
      return false;
    }

    if (promptHash && payload.promptHash && payload.promptHash !== "*" && payload.promptHash !== promptHash) {
      return false;
    }

    if (expectedUserId && payload.userId && payload.userId !== "*" && payload.userId !== expectedUserId) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

/** A signed, 15-minute challenge binding a browser-run answer to this user, route and prompt. */
export function createChallengeTokenForRequest(req: HandOffRequest | express.Request, systemPrompt: string, userPrompt: string): string {
  const r = req as HandOffRequest;
  return signLlmChallenge({
    userId: userIdOf(req),
    routeId: String(r?.originalUrl || r?.url || "llm-route"),
    promptHash: computePromptHash(systemPrompt, userPrompt),
    expiresAt: Date.now() + CHALLENGE_TTL_MS,
  });
}

/** The one shape of a hand-off: a 426 body, or an event on a stream that is already open. */
export function handOffPayload(req: HandOffRequest | express.Request, call: { systemPrompt: string; userPrompt: string; taskType: string }): BrowserAiPayload & { requireFrontendLLM: true } {
  return {
    requireFrontendLLM: true,
    challengeToken: createChallengeTokenForRequest(req, call.systemPrompt, call.userPrompt),
    systemPrompt: call.systemPrompt,
    userPrompt: call.userPrompt,
    taskType: call.taskType,
  };
}

/** A browser answer arrives as text, `{ text }`, or an object the browser already parsed. */
const asText = (content: unknown): string => {
  const text = (content as { text?: unknown } | null)?.text;
  if (typeof text === "string") return text;
  return typeof content === "string" ? content : JSON.stringify(content);
};

/**
 * The single answer of a one-call route. Null when the request carries none; throws InvalidLlmChallengeError
 * when the challenge does not match this user and exactly this prompt. Never writes to the response.
 */
export function readVerifiedBrowserResult(req: HandOffRequest | express.Request, systemPrompt: string, userPrompt: string): string | null {
  const body = bodyOf(req);
  if (body.llmResult === undefined || body.llmResult === null) return null;
  const token = typeof body.challengeToken === "string" ? body.challengeToken : "";
  if (!token || !verifyLlmChallenge(token, userIdOf(req), computePromptHash(systemPrompt, userPrompt))) throw new InvalidLlmChallengeError();
  return asText(body.llmResult);
}

const browserResults = z.array(z.object({ challengeToken: z.string().max(4_000), llmResult: z.string().max(400_000) })).max(40);

/** The verified answer to this prompt among those the request carries (`browserResults`, or one `llmResult`). */
export function findBrowserAnswer(req: HandOffRequest | express.Request, systemPrompt: string, userPrompt: string): string | undefined {
  const body = bodyOf(req);
  const list = browserResults.safeParse(body.browserResults ?? []);
  const offered: Array<{ token: unknown; text: unknown }> = list.success ? list.data.map((r) => ({ token: r.challengeToken, text: r.llmResult })) : [];
  if (typeof body.llmResult === "string") offered.push({ token: body.challengeToken, text: body.llmResult });
  const userId = userIdOf(req);
  const hash = computePromptHash(systemPrompt, userPrompt);
  for (const o of offered) {
    if (typeof o.token === "string" && typeof o.text === "string" && o.text && verifyLlmChallenge(o.token, userId, hash)) return o.text;
  }
  return undefined;
}
