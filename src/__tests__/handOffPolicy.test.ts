import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * The browser hand-off is the one way a step runs on a model only the person's own
 * device can reach. A feature that opts out (`skipLlmFallback`) must fail with
 * "open this step from the workspace screen" even when they are on that screen, so
 * opting out is allowed only where it is impossible to do better, and each reason is
 * written here. This keeps "the same user, a different answer per screen" from
 * coming back.
 */
const ROOT = path.resolve(__dirname, "../..");

const ALLOWED_OPT_OUTS: Array<{ file: string; why: string }> = [
  { file: "src/desk/api/browserHandOff.ts", why: "the helper does its own 426 rounds; it must not let authedJsonFetch start a second one" },
  { file: "src/desk/api/client.ts", why: "defines the option" },
  { file: "src/desk/assignment/context/useBriefBuild.ts", why: "the build streams its progress; a 426 cannot be replayed once the stream is open, so the route names the reason instead" },
  { file: "src/desk/journal/blueprintApi.ts", why: "steps whose prompt depends on a live registry search would replay a different prompt than the one signed" },
];

function walk(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe("browser hand-off policy", () => {
  it("only the documented exceptions opt out of running the prompt in the browser", () => {
    const allowed = new Set(ALLOWED_OPT_OUTS.map((e) => e.file));
    const offenders = walk(path.join(ROOT, "src"))
      .map((full) => path.relative(ROOT, full))
      .filter((rel) => !/(^|[\\/])__tests__[\\/]/.test(rel) && !/\.(test|spec)\.tsx?$/.test(rel))
      .filter((rel) => !allowed.has(rel))
      .filter((rel) => /skipLlmFallback\s*:\s*true/.test(fs.readFileSync(path.join(ROOT, rel), "utf8")));
    expect(offenders).toEqual([]);
  });

  it("every listed exception still exists (a stale entry would hide a new opt-out)", () => {
    for (const entry of ALLOWED_OPT_OUTS) {
      expect(fs.existsSync(path.join(ROOT, entry.file)), entry.file).toBe(true);
    }
  });
});
