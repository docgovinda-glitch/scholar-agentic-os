import type http from "node:http";
import { log } from "./logging.ts";
import { closeRedisClient } from "./redisClient.ts";

export interface LifecycleServer {
  close(cb?: (err?: Error) => void): unknown;
  closeIdleConnections?: () => void;
  closeAllConnections?: () => void;
}

export interface DrainAndExitOptions {
  drainTimeoutMs?: number;
  exit?: (code: number) => void;
  closeExternalResources?: () => Promise<void>;
}

/**
 * Creates an idempotent graceful drain-and-exit coordinator for both planned
 * termination signals (`SIGTERM` / `SIGINT` -> exit 0) and fatal
 * `uncaughtException` events (-> exit 1 after draining in-flight HTTP work so
 * the process never continues running with potentially corrupted state).
 */
export function createGracefulDrainHandler(
  server: LifecycleServer,
  options: DrainAndExitOptions = {}
): (reason: string, exitCode: number, fatalError?: unknown) => void {
  const drainTimeoutMs = options.drainTimeoutMs ?? 10_000;
  const exitFn = options.exit ?? ((code: number) => process.exit(code));
  const closeResources = options.closeExternalResources ?? closeRedisClient;

  let shuttingDown = false;

  return (reason: string, exitCode: number, fatalError?: unknown) => {
    if (fatalError !== undefined) {
      log.error({ err: fatalError, reason }, "fatal — draining in-flight connections and exiting");
    } else {
      log.info({ reason }, "shutting down HTTP server gracefully");
    }

    if (shuttingDown) {
      return;
    }
    shuttingDown = true;

    const forceTimer = setTimeout(() => {
      log.error({ reason, drainTimeoutMs }, "graceful drain timed out; forcing exit");
      try {
        server.closeAllConnections?.();
      } catch {
        // Ignore
      }
      exitFn(1);
    }, drainTimeoutMs);
    forceTimer.unref?.();

    try {
      // Immediately drop idle keep-alive sockets so server.close() waits only on active requests.
      server.closeIdleConnections?.();
    } catch {
      // Ignore
    }

    server.close(() => {
      Promise.resolve()
        .then(() => closeResources())
        .catch(() => {})
        .finally(() => {
          clearTimeout(forceTimer);
          exitFn(exitCode);
        });
    });
  };
}

export function registerProcessLifecycleGuards(
  server: http.Server,
  options: DrainAndExitOptions = {}
): { dispose: () => void } {
  const drainAndExit = createGracefulDrainHandler(server, options);

  const onUnhandledRejection = (reason: unknown) => {
    log.error({ err: reason }, "unhandledRejection");
  };
  const onUncaughtException = (err: Error) => {
    drainAndExit("uncaughtException", 1, err);
  };
  const onSigTerm = () => {
    drainAndExit("SIGTERM", 0);
  };
  const onSigInt = () => {
    drainAndExit("SIGINT", 0);
  };

  process.on("unhandledRejection", onUnhandledRejection);
  process.on("uncaughtException", onUncaughtException);
  process.on("SIGTERM", onSigTerm);
  process.on("SIGINT", onSigInt);

  return {
    dispose: () => {
      process.off("unhandledRejection", onUnhandledRejection);
      process.off("uncaughtException", onUncaughtException);
      process.off("SIGTERM", onSigTerm);
      process.off("SIGINT", onSigInt);
    },
  };
}
