// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { rememberedStep, rememberStep } from "../PresentationWorkspace";

/**
 * The deck and its active slide are saved on the server, but the step is not part of
 * the deck: without this, the trip to AI Access (the only place a model is chosen)
 * would drop a person back on step 01.
 */
describe("the step a deck was last being edited on", () => {
  beforeEach(() => sessionStorage.clear());

  it("comes back per deck, so two open decks do not overwrite each other", () => {
    rememberStep("p1", "studio");
    rememberStep("p2", "design");
    expect(rememberedStep("p1")).toBe("studio");
    expect(rememberedStep("p2")).toBe("design");
  });

  it("forgets a deck nobody has opened", () => {
    expect(rememberedStep("p3")).toBeUndefined();
  });

  it("ignores a stored value that is not a step", () => {
    sessionStorage.setItem("scholar.presentationStep.p1", "somewhere-else");
    expect(rememberedStep("p1")).toBeUndefined();
  });
});
