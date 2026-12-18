#!/usr/bin/env node
// Design-token guard: app chrome must use CSS colour tokens (var(--color-*) /
// Tailwind theme colours from src/index.css), not raw hex literals in JSX
// colour props or inline style objects. Deck themes (src/features/slides) and
// ml-style-engine carry colours as data and are not scanned.
//
// A line may opt out with a trailing `design-token-exempt: <reason>` comment
// (e.g. brand logos whose exact hex is mandated by the brand guidelines).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const SCAN = ["src/desk", "src/components", "src/admin", "src/features/coursework", "src/features/understand"];
const EXEMPT = /design-token-exempt:/;
const HEX = /#[0-9a-fA-F]{3,8}\b/;
// Colour-carrying JSX props and style keys — the places a raw literal is a smell.
const PROP = /(?:fill|stroke|color|backgroundColor|background|borderColor|outlineColor|stopColor|caretColor)\s*[=:]\s*["'`][^"'`]*#[0-9a-fA-F]{3,8}\b/;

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
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (EXEMPT.test(line)) return;
        if (PROP.test(line)) hits.push(`${relative(ROOT, file)}:${i + 1}: ${line.trim().slice(0, 140)}`);
      });
  }
}

if (hits.length) {
  console.error(
    `Raw hex colour in a colour prop; use a token from src/index.css (or add a \`design-token-exempt: <reason>\` comment for brand-mandated colours):\n${hits.join("\n")}`
  );
  process.exit(1);
}
console.log(`  ✓ no raw hex colour props outside design tokens in ${SCAN.join(", ")}`);
