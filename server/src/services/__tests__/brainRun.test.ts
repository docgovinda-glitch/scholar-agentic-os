/**
 * brainRun passes the model's tokens to the caller as they arrive, tells it when the router dropped a partial
 * answer to switch model, forwards the abort signal, and takes a browser answer only when it verifies.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const routedCompletion = vi.fn();
vi.mock("../../ai/routerBridge.ts", async (orig) => ({
  ...(await orig<typeof import("../../ai/routerBridge.ts")>()),
  routedCompletion: (...a: unknown[]) => routedCompletion(...a),
}));

import { brainRun } from "../scholarBrain";
import { createChallengeTokenForRequest } from "../../ai/handoff";
import { InvalidLlmChallengeError } from "../../ai/aiRouteErrors";

const req = (body: object = {}) => ({ headers: {}, user: { id: "u1" }, body }) as never;
const call = { task: "drafting" as const, systemPrompt: "sys", userPrompt: "user" };

beforeEach(() => { routedCompletion.mockReset(); });

describe("brainRun", () => {
  it("relays tokens and partial-output resets, and passes the signal", async () => {
    const ctl = new AbortController();
    routedCompletion.mockImplementation(async (_req: unknown, c: { onEvent?: (e: unknown) => void; signal?: AbortSignal }) => {
      c.onEvent?.({ type: "token", text: "Half " });
      c.onEvent?.({ type: "fallback", partialOutputDiscarded: true });
      c.onEvent?.({ type: "fallback", partialOutputDiscarded: false });
      c.onEvent?.({ type: "token", text: "Whole answer." });
      expect(c.signal).toBe(ctl.signal);
      return "Whole answer.";
    });
    const tokens: string[] = [];
    let resets = 0;
    expect(await brainRun(req(), { ...call, signal: ctl.signal, onToken: (t) => tokens.push(t), onReset: () => (resets += 1) })).toBe("Whole answer.");
    expect(tokens).toEqual(["Half ", "Whole answer."]);
    expect(resets).toBe(1);
  });

  it("a one-call route uses a verified browser answer without calling a model, and refuses any other", async () => {
    const challengeToken = createChallengeTokenForRequest(req(), "sys", "user");
    const tokens: string[] = [];
    expect(await brainRun(req({ llmResult: "from my machine", challengeToken }), { ...call, oneCall: true, onToken: (t) => tokens.push(t) })).toBe("from my machine");
    expect(tokens).toEqual(["from my machine"]);
    await expect(brainRun(req({ llmResult: "forged", challengeToken: "x.y" }), { ...call, oneCall: true })).rejects.toBeInstanceOf(InvalidLlmChallengeError);
    expect(routedCompletion).not.toHaveBeenCalled();
  });
});
