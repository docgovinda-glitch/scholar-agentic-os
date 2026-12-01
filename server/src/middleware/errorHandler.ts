import type { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { getMaxUploadMb } from "./uploadGuard.ts";
import { SupabaseRestError } from "../supabaseRest.ts";

function isDatabaseError(err: Error): boolean {
  if (err instanceof SupabaseRestError) return true;
  const dbErr = err as {
    severity?: unknown;
    routine?: unknown;
    table?: unknown;
    schema?: unknown;
    constraint?: unknown;
    code?: unknown;
  };
  if (typeof dbErr.severity === "string" || typeof dbErr.routine === "string") return true;
  if (typeof dbErr.table === "string" || typeof dbErr.constraint === "string") return true;
  // PostgreSQL 5-character SQLSTATE codes (e.g., 23505, 42P01, 42703)
  if (typeof dbErr.code === "string" && /^[0-9A-Z]{5}$/.test(dbErr.code)) return true;
  return false;
}

export function errorHandler(err: Error, _req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  console.error("Unhandled Error:", err);

  const isProduction = process.env.NODE_ENV === "production";

  if (err instanceof ZodError) {
    res.status(400).json({
      error: "Validation failed",
      ...(isProduction ? {} : { details: err.issues }),
    });
    return;
  }

  const errCode = (err as { code?: string }).code;
  const errType = (err as { type?: string }).type;
  const rawStatus =
    (err as { status?: number; statusCode?: number }).status ||
    (err as { statusCode?: number }).statusCode;

  if (errCode === "LIMIT_FILE_SIZE" || errType === "entity.too.large" || rawStatus === 413) {
    const maxMb = getMaxUploadMb();
    res.status(413).json({
      error: `File exceeds the ${maxMb} MB upload limit. Please upload a file smaller than ${maxMb} MB.`,
      code: "LIMIT_FILE_SIZE",
      maxUploadMb: maxMb,
    });
    return;
  }

  if (errType === "entity.parse.failed") {
    res.status(400).json({
      error: isProduction ? "Invalid JSON payload" : err.message || "Invalid JSON payload",
    });
    return;
  }

  const dbError = isDatabaseError(err);
  if (dbError && isProduction) {
    res.status(500).json({ error: "Internal Server Error" });
    return;
  }

  const status = typeof rawStatus === "number" && rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
  const expose = !dbError && (err as { expose?: boolean }).expose === true && status >= 400 && status < 500;

  const message = isProduction
    ? expose
      ? err.message || "Request failed"
      : status >= 500
        ? "Internal Server Error"
        : "Request failed"
    : err.message || "Internal Server Error";

  res.status(status).json({ error: message });
}
