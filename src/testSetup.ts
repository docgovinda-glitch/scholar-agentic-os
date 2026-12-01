import { afterEach } from "vitest";

// Without this, @testing-library/react's own automatic cleanup never fires:
// it registers via the global `afterEach`, which only exists on `globalThis`
// when vitest's `test.globals` is enabled — this project intentionally keeps
// that off and imports test globals explicitly per file instead.
// Only load @testing-library/react in DOM environments (jsdom) so the ~350
// Node-only suites never pay the cost of parsing React + ReactDOM + Testing Library.
if (typeof window !== "undefined" && typeof document !== "undefined") {
  const { cleanup, configure } = await import("@testing-library/react");
  // Raise findBy* / waitFor default timeout from 1000ms to 5000ms so heavy
  // React/TipTap workspace mounts do not flake under 2-vCPU CI contention.
  configure({ asyncUtilTimeout: 5000 });
  afterEach(() => {
    cleanup();
    try {
      globalThis.localStorage?.clear?.();
      globalThis.sessionStorage?.clear?.();
    } catch {
      // Ignore opaque-origin storage errors in custom test environments.
    }
  });
}

// Polyfill localStorage for jsdom environments where it is missing
if (typeof globalThis !== "undefined" && !globalThis.localStorage) {
  let storage: Record<string, string> = {};
  (globalThis as any).localStorage = {
    getItem: (key: string) => storage[key] ?? null,
    setItem: (key: string, value: string) => { storage[key] = value; },
    removeItem: (key: string) => { delete storage[key]; },
    clear: () => { storage = {}; },
    get length() { return Object.keys(storage).length; },
    key: (index: number) => Object.keys(storage)[index] ?? null
  };
}
