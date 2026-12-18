#!/usr/bin/env node
// Domain purity guard: src/domain/ holds pure models and zod schemas only —
// no React, no browser globals, no I/O (fetch), no Node built-ins. The server
// imports from src/domain, so a browser global here would break the server
// bundle, and a Node built-in would break the client bundle. Scans every
// non-test .ts file under src/domain/ and fails on violations.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const SCAN = ["src/domain"];

// Specific member accesses that only make sense on the real globals — avoids
// false positives from local variables named `window` or `document` (both are
// used as ordinary parameter/local names inside src/domain).
const RULES = [
  { name: "react import", re: /^\s*import\s.*from\s+["']react["']/m },
  { name: "react-dom import", re: /^\s*import\s.*from\s+["']react-dom["']/m },
  { name: "browser window global", re: /[^a-zA-Z0-9_$]window\.(localStorage|sessionStorage|document|location|navigator|fetch|alert|open|close|addEventListener|removeEventListener|setTimeout|setInterval|history|screen|innerWidth|innerHeight|matchMedia)\b/ },
  { name: "browser document global", re: /[^a-zA-Z0-9_$]document\.(createElement|getElementById|getElementsByClassName|querySelector|querySelectorAll|body|head|addEventListener|removeEventListener|documentElement|cookie|title|forms|images)\b/ },
  { name: "localStorage", re: /[^a-zA-Z0-9_$]localStorage\./ },
  { name: "sessionStorage", re: /[^a-zA-Z0-9_$]sessionStorage\./ },
  { name: "navigator global", re: /[^a-zA-Z0-9_$]navigator\.(userAgent|language|clipboard|sendBeacon|onLine|platform|mediaDevices)\b/ },
  { name: "fetch call", re: /[^a-zA-Z0-9_$]fetch\s*\(/ },
  { name: "XMLHttpRequest", re: /[^a-zA-Z0-9_$]XMLHttpRequest\b/ },
  { name: "WebSocket", re: /[^a-zA-Z0-9_$]WebSocket\b/ },
  { name: "node built-in import", re: /^\s*import\s.*from\s+["'](node:)?(fs|path|os|http|https|crypto|stream|util|events|child_process|worker_threads|net|tls|url|querystring|zlib|buffer|process)\/?["']/m },
  { name: "require()", re: /[^a-zA-Z0-9_$]require\s*\(/ },
];

function* walk(p) {
  const st = statSync(p);
  if (st.isDirectory()) {
    for (const e of readdirSync(p)) {
      if (e === "node_modules" || e === "__tests__") continue;
      yield* walk(join(p, e));
    }
  } else if (/\.tsx?$/.test(p)) yield p;
}

const hits = [];
for (const base of SCAN) {
  for (const file of walk(join(ROOT, base))) {
    const src = readFileSync(file, "utf8");
    for (const rule of RULES) {
      if (rule.re.test(src)) {
        const line = src.slice(0, src.search(rule.re)).split("\n").length;
        hits.push(`${relative(ROOT, file)}:${line}: ${rule.name}`);
      }
    }
  }
}

if (hits.length) {
  console.error(`Domain purity violations in ${SCAN.join(", ")} (src/domain must stay pure — no React, browser globals, fetch, or Node built-ins):\n${hits.join("\n")}`);
  process.exit(1);
}
console.log(`  ✓ src/domain is pure (no React, browser globals, fetch, or Node built-ins)`);
