/**
 * The one way the browser asks a model for text: a prompt over the user's AI Access connections through
 * /api/ai/run, with the same key rotation, fallback and local-model hand-off as every other AI call. It is the
 * browser's `Completer` (src/platform/completion.ts), and also takes the task name a server hand-off carries.
 * The text is returned as the model wrote it; nothing here rewrites it.
 */
import type { CompletionCall, CompletionOutcome, CompletionTask } from "../../platform/completion";
import { toTaskClass } from "../../platform/router/taskClass";
import type { RouterEvent } from "../../platform/router/types";
import { AiRunError, runAi, type RunDeps } from "./aiRun";
import { liveAiStatus } from "./liveAiStatus";

export type BrowserCall = Omit<CompletionCall, "taskClass"> & { taskClass: CompletionTask | (string & {}) };

/** `byok:openai:gpt-x` → provider "openai", model "gpt-x". */
function splitCandidateId(id: string): { provider: string; model: string } {
  const [, provider = "", ...rest] = id.split(":");
  return { provider, model: rest.join(":").replace(/#\d+$/, "") };
}

export async function browserCompleter(call: BrowserCall, deps?: RunDeps): Promise<CompletionOutcome> {
  const run = liveAiStatus.begin();
  const signal = call.signal ?? run.signal;
  const messages = [
    ...(call.systemPrompt ? [{ role: "system" as const, content: call.systemPrompt }] : []),
    { role: "user" as const, content: call.userPrompt },
  ];
  let text = "";
  let done: Extract<RouterEvent, { type: "done" }> | undefined;
  try {
    for await (const ev of runAi({ task: toTaskClass(call.taskClass), messages, temperature: call.temperature }, signal, deps)) {
      run.publish(ev);
      if (ev.type === "token") { text += ev.text; call.onToken?.(ev.text); }
      // A model that failed mid-answer (or a hand-off to the local model) starts over: drop what streamed, tell the caller.
      if ((ev.type === "fallback" || ev.type === "handoff") && ev.partialOutputDiscarded) { text = ""; call.onReset?.(); }
      if (ev.type === "done") done = ev;
      if (ev.type === "error") throw new AiRunError(502, ev.code, ev.message);
      if (ev.type === "cancelled") throw new AiRunError(499, "cancelled", "Cancelled");
    }
    if (!done) throw new AiRunError(502, "exhausted", "The AI stream ended without an answer.");
  } catch (err) {
    run.end(err);
    throw err;
  }
  run.end();
  const { provider, model } = splitCandidateId(done.candidateId);
  return { text, provider, model, inputTokensEstimate: done.usage.inputTokens, outputTokensEstimate: done.usage.outputTokens };
}
