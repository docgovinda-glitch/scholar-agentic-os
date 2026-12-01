import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import { app, buildCspDirectives } from "../../../../server.ts";

const ROOT = path.resolve(__dirname, "../../../..");

function walkTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "__tests__") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTsFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

describe("CSP enforcement across dev & prod + cryptographic ID hardening", () => {
  it("emits Content-Security-Policy header on non-production responses so violations surface in dev", async () => {
    const res = await request(app).get("/api/health");
    const csp = res.headers["content-security-policy"];
    expect(typeof csp).toBe("string");
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain("'unsafe-eval'");
  });

  it("includes Vite React Refresh hash and loopback HMR WS only outside production and excludes them in production", () => {
    const devDirectives = buildCspDirectives("development", "https://example.supabase.co");
    const prodDirectives = buildCspDirectives("production", "https://example.supabase.co");

    const devScriptSrc = Array.from(devDirectives["script-src"] ?? []);
    const prodScriptSrc = Array.from(prodDirectives["script-src"] ?? []);
    const devConnectSrc = Array.from(devDirectives["connect-src"] ?? []);
    const prodConnectSrc = Array.from(prodDirectives["connect-src"] ?? []);

    expect(devScriptSrc).not.toContain("'unsafe-inline'");
    expect(devScriptSrc).not.toContain("'unsafe-eval'");
    expect(prodScriptSrc).not.toContain("'unsafe-inline'");
    expect(prodScriptSrc).not.toContain("'unsafe-eval'");

    expect(devConnectSrc).toContain("ws://localhost:*");
    expect(prodConnectSrc).not.toContain("ws://localhost:*");
    expect(devScriptSrc.length).toBe(prodScriptSrc.length + 1);
  });

  it("never uses deprecated .substr() or Math.random() for ID generation in production source files", () => {
    const files = [...walkTsFiles(path.join(ROOT, "src")), ...walkTsFiles(path.join(ROOT, "server")), path.join(ROOT, "server.ts")];
    const substrViolations: string[] = [];
    const randomIdViolations: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      const rel = path.relative(ROOT, file);
      const lines = content.split("\n");
      lines.forEach((line, idx) => {
        if (/\.substr\(/.test(line)) {
          substrViolations.push(`${rel}:${idx + 1}: ${line.trim()}`);
        }
        if (/Math\.random\(\)\.toString\(36\)/.test(line)) {
          randomIdViolations.push(`${rel}:${idx + 1}: ${line.trim()}`);
        }
      });
    }

    expect(substrViolations).toEqual([]);
    expect(randomIdViolations).toEqual([]);
  });
});
