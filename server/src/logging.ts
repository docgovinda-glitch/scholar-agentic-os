import pino from "pino";
import type { Request, Response, NextFunction } from "express";
import { randomUUID } from "node:crypto";

/**
 * Structured logging (pino). One JSON line per event: level, time, msg, plus
 * context fields. Credential-shaped keys are redacted by pino's `redact`
 * option so a stray log call can never write an API key to stdout.
 *
 * Usage: import { log } from "./logging.ts" (server/src) or "../src/logging.ts"
 * (server/routes). `req.log` is the per-request child logger with requestId.
 */

export const log = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "production" ? "info" : "debug"),
  redact: {
    paths: [
      "apiKey", "api_key", "*.apiKey", "*.api_key",
      "authorization", "x-ai-api-key", "x-api-key", "x-ai-keyring",
      "serviceRoleKey", "masterKey", "encryptionKey",
      "password", "token", "refresh_token", "access_token",
    ],
    censor: "[REDACTED]",
  },
  formatters: {
    level: (label) => ({ level: label }),
  },
});

declare module "express-serve-static-core" {
  interface Request {
    log: pino.Logger;
    requestId: string;
  }
}

/** Attaches req.requestId and req.log; response finish logs method/path/status/duration. */
export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const requestId = (req.headers["x-request-id"] as string) || randomUUID();
  req.requestId = requestId;
  req.log = log.child({ requestId });
  const start = performance.now();
  res.on("finish", () => {
    req.log.info(
      { method: req.method, path: req.path, status: res.statusCode, durationMs: Math.round(performance.now() - start) },
      "request"
    );
  });
  next();
}
