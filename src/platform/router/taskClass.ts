/**
 * One mapping from the task names used across the app (app modules, server routes, hand-off payloads) to the
 * router's task classes, so the server and the browser order the same chain for the same work.
 */
import type { TaskClass } from "./types";

const TASK_CLASS: Record<string, TaskClass> = {
  reasoning: "reasoning", drafting: "drafting", "long-context": "long-context", coding: "coding", fast: "fast", vision: "vision",
  refinement: "drafting",
  chat: "fast", simple: "fast", extraction: "fast", classification: "fast", summarisation: "fast", embedding: "fast",
  multimodal: "vision",
};

/** Anything not listed (verification, discovery, planning, ...) is reasoning work. */
export const toTaskClass = (name: string | undefined): TaskClass => TASK_CLASS[name ?? ""] ?? "reasoning";
