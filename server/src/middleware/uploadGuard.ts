import type { Request, Response, NextFunction, RequestHandler } from "express";
import multer from "multer";

export const DEFAULT_MAX_UPLOAD_MB = 10;
export const HARD_MAX_UPLOAD_MB_CEILING = 10;
export const HEAVY_PARSE_RETRY_AFTER_SECONDS = 5;

const HEAVY_EXTENSIONS = new Set([
  "pdf",
  "xlsx",
  "xls",
  "docx",
  "doc",
  "pptx",
  "ppt",
]);

const HEAVY_MIME_PATTERNS = [
  /^application\/pdf$/i,
  /^application\/msword$/i,
  /^application\/vnd\.ms-excel$/i,
  /^application\/vnd\.ms-powerpoint$/i,
  /^application\/vnd\.openxmlformats-officedocument\./i,
];

/**
 * Returns the configured maximum upload size in megabytes (defaults to 10 MB,
 * hard-clamped to [1, HARD_MAX_UPLOAD_MB_CEILING] in code so a misconfigured
 * environment variable cannot reopen the 512 MB OOM vector).
 */
export function getMaxUploadMb(): number {
  const raw = Number(process.env.MAX_UPLOAD_MB);
  if (Number.isFinite(raw) && raw > 0) {
    return Math.min(raw, HARD_MAX_UPLOAD_MB_CEILING);
  }
  return DEFAULT_MAX_UPLOAD_MB;
}

/**
 * Returns the configured maximum upload size in bytes.
 */
export function getMaxUploadBytes(): number {
  return Math.floor(getMaxUploadMb() * 1024 * 1024);
}

/**
 * Determines whether an uploaded file triggers a memory-intensive parser
 * (PDF, XLSX/XLS, DOCX/DOC, PPTX/PPT).
 */
export function isHeavyParseFile(file?: Express.Multer.File): boolean {
  if (!file) return false;
  const filename = (file.originalname || "").toLowerCase();
  const ext = filename.includes(".") ? filename.split(".").pop() || "" : "";
  if (HEAVY_EXTENSIONS.has(ext)) {
    return true;
  }
  const mime = (file.mimetype || "").toLowerCase();
  return HEAVY_MIME_PATTERNS.some((re) => re.test(mime));
}

let activeHeavyParses = 0;
const MAX_CONCURRENT_HEAVY_PARSES = 1;
let activeUploadBuffers = 0;
const MAX_CONCURRENT_UPLOAD_BUFFERS = 4;

interface UploadGuardState {
  release?: () => void;
}

type GuardedRequest = Request & { uploadGuardState?: UploadGuardState };

class HeavyParseBusyError extends Error {
  code = "HEAVY_PARSE_BUSY";
  constructor() {
    super("A document is already being processed.");
    this.name = "HeavyParseBusyError";
  }
}

class UploadBufferBusyError extends Error {
  code = "UPLOAD_BUFFER_BUSY";
  constructor() {
    super("The server is currently handling other uploads.");
    this.name = "UploadBufferBusyError";
  }
}

function tryAcquireUploadBufferSlot(): (() => void) | null {
  if (activeUploadBuffers >= MAX_CONCURRENT_UPLOAD_BUFFERS) return null;
  activeUploadBuffers += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeUploadBuffers = Math.max(0, activeUploadBuffers - 1);
  };
}

export function tryAcquireHeavyParseSlot(): (() => void) | null {
  if (activeHeavyParses >= MAX_CONCURRENT_HEAVY_PARSES) {
    return null;
  }
  activeHeavyParses += 1;
  let released = false;
  return () => {
    if (!released) {
      released = true;
      activeHeavyParses = Math.max(0, activeHeavyParses - 1);
    }
  };
}

export function __resetHeavyParseGuardForTests(): void {
  activeHeavyParses = 0;
  activeUploadBuffers = 0;
}

/**
 * Creates a single-file Multer memoryStorage middleware that reads MAX_UPLOAD_MB (default 10 MB)
 * and limits multipart fields. When `enforceHeavyParseLimit` is true, the parse
 * slot is reserved in Multer's file filter, before memoryStorage buffers bytes.
 */
export function createSingleFileUploadMiddleware(
  fieldName = "file",
  options: { enforceHeavyParseLimit?: boolean } = {}
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const maxMb = getMaxUploadMb();
    const maxBytes = getMaxUploadBytes();
    const guardedReq = req as GuardedRequest;
    const state: UploadGuardState = {};
    guardedReq.uploadGuardState = state;
    const release = () => {
      state.release?.();
      state.release = undefined;
    };

    const uploader = multer({
      storage: multer.memoryStorage(),
      limits: {
        fileSize: maxBytes,
        fieldSize: 64 * 1024,
        fields: 8,
        files: 1,
        parts: 9,
      },
      fileFilter: (_req, file, callback) => {
        const bufferSlot = tryAcquireUploadBufferSlot();
        if (!bufferSlot) {
          callback(new UploadBufferBusyError());
          return;
        }
        state.release = bufferSlot;

        if (options.enforceHeavyParseLimit && isHeavyParseFile(file)) {
          const slot = tryAcquireHeavyParseSlot();
          if (!slot) {
            callback(new HeavyParseBusyError());
            return;
          }
          const releaseBuffer = state.release;
          state.release = () => {
            slot();
            releaseBuffer?.();
          };
        }
        callback(null, true);
      },
    }).single(fieldName);

    uploader(req, res, (err: unknown) => {
      if (err) {
        if ((err as { code?: string })?.code === "HEAVY_PARSE_BUSY") {
          release();
          res.setHeader("Retry-After", String(HEAVY_PARSE_RETRY_AFTER_SECONDS));
          res.status(503).json({
            error: "Server is currently processing another document. Please retry in a few seconds.",
            retryAfterSeconds: HEAVY_PARSE_RETRY_AFTER_SECONDS,
          });
          return;
        }
        if ((err as { code?: string })?.code === "UPLOAD_BUFFER_BUSY") {
          release();
          res.setHeader("Retry-After", String(HEAVY_PARSE_RETRY_AFTER_SECONDS));
          res.status(503).json({
            error: "Server is currently handling other uploads. Please retry in a few seconds.",
            retryAfterSeconds: HEAVY_PARSE_RETRY_AFTER_SECONDS,
          });
          return;
        }
        if (
          err instanceof multer.MulterError &&
          ["LIMIT_FILE_SIZE", "LIMIT_FIELD_VALUE", "LIMIT_FIELD_COUNT", "LIMIT_PART_COUNT", "LIMIT_FILE_COUNT"].includes(err.code)
        ) {
          release();
          res.status(413).json({
            error: err.code === "LIMIT_FILE_SIZE"
              ? `File exceeds the ${maxMb} MB upload limit. Please upload a file smaller than ${maxMb} MB.`
              : "The upload form exceeds its size or part limits.",
            code: err.code,
            maxUploadMb: maxMb,
          });
          return;
        }
        if (
          typeof err === "object" &&
          err !== null &&
          (err as { code?: string }).code === "LIMIT_FILE_SIZE"
        ) {
          release();
          res.status(413).json({
            error: `File exceeds the ${maxMb} MB upload limit. Please upload a file smaller than ${maxMb} MB.`,
            code: "LIMIT_FILE_SIZE",
            maxUploadMb: maxMb,
          });
          return;
        }
        release();
        next(err);
        return;
      }
      next();
    });
  };
}

/**
 * Keeps upload buffer and heavy-parse slots until the route's processing settles.
 * A client disconnect must not release them while a parser or storage operation
 * is still consuming memory or CPU.
 */
export function withUploadProcessing(
  handler: (req: Request<any>, res: Response<any>, next: NextFunction) => unknown
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const state = (req as GuardedRequest).uploadGuardState;
    if (!state?.release) {
      void Promise.resolve().then(() => handler(req, res, next)).catch(next);
      return;
    }
    void Promise.resolve()
      .then(() => handler(req, res, next))
      .catch(next)
      .finally(() => {
        state.release?.();
        state.release = undefined;
      });
  };
}

/**
 * Drop-in replacement for `multer({ storage: multer.memoryStorage(), limits: ... })`
 * that honors MAX_UPLOAD_MB (10 MB default), returns 413 on oversize uploads,
 * and optionally enforces the server-wide heavy-parse concurrency guard.
 */
export function createUploadInstance(options: { enforceHeavyParseLimit?: boolean } = {}): {
  single: (fieldName?: string) => RequestHandler;
} {
  return {
    single: (fieldName = "file") => createSingleFileUploadMiddleware(fieldName, options),
  };
}

