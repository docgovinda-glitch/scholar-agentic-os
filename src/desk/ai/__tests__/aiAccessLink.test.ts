import { describe, expect, it } from "vitest";
import { AI_ACCESS_PATH, aiAccessLink, parseProviderId, parseReturnPath, parseWorkspaceId } from "../aiAccessLink";

describe("aiAccessLink", () => {
  it("carries the connection, the workspace and the way back", () => {
    const href = aiAccessLink({ provider: "groq", workspace: "journal", from: "/projects/p1/draft" });
    expect(href).toBe(`${AI_ACCESS_PATH}?provider=groq&workspace=journal&from=%2Fprojects%2Fp1%2Fdraft`);
  });

  it("is plain AI Access when no workspace sent anyone there", () => {
    expect(aiAccessLink()).toBe(AI_ACCESS_PATH);
  });

  it("keeps a query string on the page it came from, which is how a phone keeps its Ask tab", () => {
    const href = aiAccessLink({ from: "/projects?tab=ask" });
    expect(href).toBe(`${AI_ACCESS_PATH}?from=%2Fprojects%3Ftab%3Dask`);
  });

  it("refuses a return path that is another site, AI Access itself, or carries control characters", () => {
    // A link the app builds can only ever point at the app; a hand-edited one must not.
    expect(aiAccessLink({ from: "https://elsewhere.example/x" })).toBe(AI_ACCESS_PATH);
    expect(aiAccessLink({ from: "//elsewhere.example/x" })).toBe(AI_ACCESS_PATH);
    expect(aiAccessLink({ from: "/ai-access?from=/projects" })).toBe(AI_ACCESS_PATH);
    expect(aiAccessLink({ from: "/projects\\..\\x" })).toBe(AI_ACCESS_PATH);
  });
});

describe("parsing what a link was opened with", () => {
  it("accepts one of our own paths, with its query, and rejects anything else", () => {
    expect(parseReturnPath("/projects/p1/draft")).toBe("/projects/p1/draft");
    expect(parseReturnPath("/projects?tab=ask")).toBe("/projects?tab=ask");
    expect(parseReturnPath("https://elsewhere.example")).toBeUndefined();
    expect(parseReturnPath("//elsewhere.example")).toBeUndefined();
    expect(parseReturnPath("/ai-access")).toBeUndefined();
    expect(parseReturnPath(null)).toBeUndefined();
  });

  it("knows the four workspaces and nothing invented", () => {
    expect(parseWorkspaceId("journal")).toBe("journal");
    expect(parseWorkspaceId("ask-scholar")).toBe("ask-scholar");
    expect(parseWorkspaceId("settings")).toBeUndefined();
    expect(parseWorkspaceId(null)).toBeUndefined();
  });

  it("accepts a catalog connection id, including a backup key's slot", () => {
    expect(parseProviderId("groq")).toBe("groq");
    expect(parseProviderId("openrouter#2")).toBe("openrouter#2");
    expect(parseProviderId("../etc/passwd")).toBeUndefined();
    expect(parseProviderId("groq models")).toBeUndefined();
  });
});
