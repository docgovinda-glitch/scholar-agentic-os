import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseBriefQuestions } from "../briefQuestions";

const csr = fs.readFileSync(path.join(__dirname, "fixtures/csrNepalTelecomBrief.txt"), "utf8");

describe("numbered section headings above numbered questions", () => {
  it("returns all 14 questions with real text, never a heading", () => {
    const rows = parseBriefQuestions(csr);
    expect(rows.map((r) => r.label)).toEqual(Array.from({ length: 14 }, (_, i) => `Q${i + 1}`));
    expect(rows[0].text).toMatch(/majority government-owned/);
    expect(rows.some((r) => /^CSR Strategy/.test(r.text))).toBe(false);
    expect(rows[3].text).toMatch(/free 50 Mbps/);
    expect(rows[0].part).toBe("CSR Strategy, Governance & Public Accountability");
  });

  it("gives the same 14 when extraction flattened the lines", () => {
    const flat = csr.replace(/\r?\n/g, " ");
    const rows = parseBriefQuestions(flat);
    expect(rows).toHaveLength(14);
    expect(rows[0].text).toMatch(/majority government-owned/);
    expect(rows[3].text).toMatch(/free 50 Mbps/);
  });

  it("does not treat a plain numbered task list as headings", () => {
    const rows = parseBriefQuestions("Answer the following:\n1. Market analysis of the sector\n2. Pricing strategy for new entrants\n3. Risks and mitigation plan");
    expect(rows).toHaveLength(3);
  });
});
