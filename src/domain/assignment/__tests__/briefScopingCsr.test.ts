import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { scopeBrief } from "../briefScoping";

const csr = fs.readFileSync(path.join(__dirname, "../../../utils/__tests__/fixtures/csrNepalTelecomBrief.txt"), "utf8");

describe("scopeBrief on a CSR interview brief", () => {
  it("is not classed as health or an essay", () => {
    const s = scopeBrief(csr);
    expect(s.discipline).toBe("business");
    expect(s.assignmentType).not.toBe("essay");
    expect(s.wordCount).toBeUndefined();
  });
  it("still recognises a nursing brief", () => {
    const s = scopeBrief("Discuss the nursing care plan for a patient with diabetes in a clinical setting. Evaluate the evidence for patient outcomes.");
    expect(s.discipline).toBe("health");
  });
});
