import { describe, it, expect } from "vitest";
import { toTaskClass } from "../taskClass";

describe("task names", () => {
  it("router classes pass through unchanged, so a hand-off keeps the server's task", () => {
    for (const t of ["reasoning", "drafting", "long-context", "coding", "fast", "vision"]) expect(toTaskClass(t)).toBe(t);
  });

  it("app and legacy names map to one class each; unknown names are reasoning work", () => {
    expect(["refinement", "chat", "summarisation", "simple"].map(toTaskClass)).toEqual(["drafting", "fast", "fast", "fast"]);
    expect(["verification", "planning", undefined].map(toTaskClass)).toEqual(["reasoning", "reasoning", "reasoning"]);
  });
});
