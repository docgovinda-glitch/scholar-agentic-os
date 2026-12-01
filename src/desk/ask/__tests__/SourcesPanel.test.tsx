// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { sourcesSummary } from "../SourcesPanel";

describe("sourcesSummary", () => {
  it("distinguishes cited references from additional screened sources", () => {
    expect(sourcesSummary(5, 8)).toBe("5 cited · 3 other screened");
    expect(sourcesSummary(4, 4)).toBe("4 cited");
    expect(sourcesSummary(0, 3)).toBe("3 screened, none cited");
    expect(sourcesSummary(0, 0)).toBe("No sources");
  });
});
