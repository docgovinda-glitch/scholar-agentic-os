import { describe, expect, it } from "vitest";
import { citationChipSurname, studioEvidence } from "../studioEvidence";

describe("citationChipSurname", () => {
  it("takes the last token of a 'First Last' name", () => {
    expect(citationChipSurname("Govinda Shah")).toBe("Shah");
  });

  it("takes the part before the comma of a 'Last, First' name", () => {
    expect(citationChipSurname("Shah, Govinda")).toBe("Shah");
  });

  it("keeps the 'et al.' suffix off the given name", () => {
    expect(citationChipSurname("D. Siri et al.")).toBe("Siri et al.");
  });

  it("keeps both surnames of an ampersand pair", () => {
    expect(citationChipSurname("Smith & Lee")).toBe("Smith & Lee");
  });

  it("returns a single surname unchanged", () => {
    expect(citationChipSurname("Smith")).toBe("Smith");
  });

  it("returns an empty author unchanged", () => {
    expect(citationChipSurname("  ")).toBe("");
  });
});

describe("studioEvidence findings", () => {
  it("reads a scholarly source's extractedFindings before keyFindings and abstract", () => {
    const evidence = studioEvidence({
      approved_vault_sources: JSON.stringify([
        {
          id: "src_1",
          title: "A scholarly paper",
          authors: ["D. Siri", "A. Other"],
          year: 2025,
          extractedFindings: "Extracted findings text",
          keyFindings: "Key findings text",
          abstract: "Abstract text",
        },
      ]),
    });
    expect(evidence[0].findings).toBe("Extracted findings text");
  });

  it("falls back to keyFindings then abstract", () => {
    const evidence = studioEvidence({
      approved_vault_sources: JSON.stringify([
        { id: "src_1", title: "A scholarly paper", authors: ["D. Siri"], year: 2025, abstract: "Abstract text" },
      ]),
    });
    expect(evidence[0].findings).toBe("Abstract text");
  });
});
