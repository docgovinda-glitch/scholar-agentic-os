import { describe, it, expect } from "vitest";
import { findBrowserAnswer, handOffPayload, readVerifiedBrowserResult } from "../handoff";
import { InvalidLlmChallengeError } from "../aiRouteErrors";

const asker = { user: { id: "u1" }, originalUrl: "/api/x" };
const call = { systemPrompt: "sys", userPrompt: "prompt", taskType: "drafting" };
const sent = handOffPayload(asker, call);
const reply = (extra: object, user = "u1") => ({ user: { id: user }, body: extra });
const good = { llmResult: "answer", challengeToken: sent.challengeToken };

describe("browser hand-off", () => {
  it("sends the exact prompt with a signed challenge", () => {
    expect(sent).toMatchObject({ requireFrontendLLM: true, ...call });
    expect(sent.challengeToken).toContain(".");
  });

  it("both readers accept the answer to this prompt from this user", () => {
    expect(readVerifiedBrowserResult(reply(good), "sys", "prompt")).toBe("answer");
    expect(findBrowserAnswer(reply(good), "sys", "prompt")).toBe("answer");
    expect(findBrowserAnswer(reply({ browserResults: [good] }), "sys", "prompt")).toBe("answer");
  });

  it("neither reader accepts another user, another prompt, a tampered or a missing challenge", () => {
    const bad: Array<[ReturnType<typeof reply>, string]> = [
      [reply(good, "mallory"), "prompt"],
      [reply(good), "a different prompt"],
      [reply({ llmResult: "answer", challengeToken: `${sent.challengeToken}x` }), "prompt"],
      [reply({ llmResult: "answer" }), "prompt"],
    ];
    for (const [req, prompt] of bad) {
      expect(() => readVerifiedBrowserResult(req, "sys", prompt)).toThrow(InvalidLlmChallengeError);
      expect(findBrowserAnswer(req, "sys", prompt)).toBeUndefined();
    }
  });

  it("a request with no answer is neither accepted nor refused", () => {
    expect(readVerifiedBrowserResult(reply({}), "sys", "prompt")).toBeNull();
    expect(findBrowserAnswer(reply({}), "sys", "prompt")).toBeUndefined();
  });
});
