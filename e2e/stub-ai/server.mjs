#!/usr/bin/env node
/**
 * Stand-in AI service for E2E tests (CI only).
 *
 * Speaks the OpenAI-compatible chat API that local runners such as LM Studio
 * expose, on LM Studio's default address (http://localhost:1234/v1), so the
 * app's real server-side AI path runs end to end without a paid provider.
 * Answers are fixed and contain no sources, figures or findings.
 *
 *   node e2e/stub-ai/server.mjs            # listens on :1234
 *   GET  /v1/models                        # one model: e2e-stub
 *   POST /v1/chat/completions              # fixed answer (JSON when asked); streams
 *                                          # OpenAI-style SSE when "stream": true
 *   GET  /__calls                          # how many completions were served
 */
import http from "node:http";

export const STUB_MARKER = "E2E-STUB-DRAFT";
const PORT = Number(process.env.STUB_AI_PORT || 1234);
const PROSE = `${STUB_MARKER} This paragraph was written by the test stand-in AI service. It contains no sources, figures or findings.`;

let calls = 0;

// Fixed answers for the research tools' JSON steps (Sources Finder, Gap Mapper,
// Citation Audit). They describe only the test's own corpus indexes — no
// invented authors, titles, DOIs or findings.
function researchToolsAnswer(systemPrompt) {
  if (systemPrompt.includes("objectives writer")) {
    return { objectives: ["E2E stub objective one", "E2E stub objective two", "E2E stub objective three"] };
  }
  if (systemPrompt.includes("research-questions writer")) {
    return { questions: ["E2E stub question one?", "E2E stub question two?", "E2E stub question three?"] };
  }
  if (systemPrompt.includes("research setup extractor")) {
    return { title: "E2E stub research setup", objectives: ["E2E stub objective one"], questions: ["E2E stub question one?"] };
  }
  if (systemPrompt.includes("literature synthesist")) {
    return {
      themes: [
        { name: "E2E stub theme", synthesis: "The corpus is described by the test stand-in AI; nothing was found in the real literature (Kumar, 2021).", sourceIndexes: [1, 2] },
      ],
      methodsMatrix: [{ approach: "E2E stub approach", dataTypes: "E2E stub data", settings: "E2E stub setting", sourceIndexes: [1] }],
      findings: [{ kind: "consensus", statement: "E2E stub consensus statement.", sourceIndexes: [2] }],
    };
  }
  if (systemPrompt.includes("research-gap mapper")) {
    return {
      gaps: [
        { category: "methodological", statement: "E2E stub gap: the corpus shows no study of this kind.", evidenceIndexes: [1, 2], suggestedQuestion: "E2E stub suggested research question?" },
      ],
    };
  }
  if (systemPrompt.includes("claim detector")) {
    return { claims: [] };
  }
  if (systemPrompt.includes("citation matcher")) {
    return { matchIndex: -1, issue: "not found in scholarly indexes", claimSupported: false };
  }
  return null;
}

function answerFor(body) {
  // Research tools prompts first, so the workspaces' JSON steps get valid shapes.
  const systemPrompt = String(body?.messages?.find((m) => m.role === "system")?.content ?? "");
  const research = researchToolsAnswer(systemPrompt);
  if (research) return JSON.stringify(research);
  // Manuscript sections (the one section drafter) are plain prose, like every other draft.
  if (body?.response_format?.type === "json_object") return JSON.stringify({ text: PROSE });
  return PROSE;
}

/** OpenAI-compatible streaming: content deltas, a usage chunk when asked, then [DONE]. */
function streamAnswer(res, body, text) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  const id = `stub-${calls}`;
  const model = body.model || "e2e-stub";
  const chunk = (payload) => res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model, ...payload })}\n\n`);
  const size = Math.ceil(text.length / 3);
  for (let i = 0; i < text.length; i += size) {
    chunk({ choices: [{ index: 0, delta: { content: text.slice(i, i + size) }, finish_reason: null }] });
  }
  chunk({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
  if (body.stream_options?.include_usage) {
    chunk({ choices: [], usage: { prompt_tokens: 0, completion_tokens: Math.ceil(text.length / 4), total_tokens: Math.ceil(text.length / 4) } });
  }
  res.end("data: [DONE]\n\n");
}

const server = http.createServer((req, res) => {
  const send = (status, payload) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(payload));
  };
  if (req.method === "GET" && req.url === "/v1/models") return send(200, { object: "list", data: [{ id: "e2e-stub", object: "model" }] });
  if (req.method === "GET" && req.url === "/__calls") return send(200, { calls });
  if (req.method === "POST" && req.url === "/v1/chat/completions") {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      let body;
      try { body = JSON.parse(raw); } catch { return send(400, { error: { message: "invalid JSON" } }); }
      calls += 1;
      if (body.stream) return streamAnswer(res, body, answerFor(body));
      send(200, {
        id: `stub-${calls}`,
        object: "chat.completion",
        model: body.model || "e2e-stub",
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: answerFor(body) } }],
      });
    });
    return;
  }
  send(404, { error: { message: "not found" } });
});

// No host: listen on both IPv4 and IPv6, since "localhost" may resolve to either.
server.listen(PORT, () => console.log(`stub AI listening on http://localhost:${PORT}/v1`));
