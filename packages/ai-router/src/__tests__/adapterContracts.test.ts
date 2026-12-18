/**
 * Contract tests: pin the EXACT wire format each adapter family sends and the
 * EXACT chunk sequence it parses from a representative recorded response, so
 * any drift in our request shape or a provider's response shape fails loudly
 * here instead of in production. Existing adapters.test.ts asserts behaviour;
 * this file asserts the contract (full request bodies, full headers, full
 * parsed output).
 */
import { describe, it, expect, vi } from "vitest";
import { anthropicAdapter, geminiAdapter, ollamaAdapter, openAiCompatibleAdapter } from "../adapters";
import type { AdapterChunk, Candidate, RouteRequest } from "../types";

const cand = (provider: Candidate["provider"], extra: Partial<Candidate> = {}): Candidate => ({
  id: `${provider}:m`, lane: "byok", provider, model: "test-model", label: "M",
  contextWindow: 100_000, maxOutputTokens: 4096, runsIn: "server",
  credential: { apiKey: "sk-test" }, ...extra,
});

const req: RouteRequest = {
  requestId: "req-1", task: "drafting",
  messages: [{ role: "system", content: "be brief" }, { role: "user", content: "hi" }],
  desiredOutputTokens: 100, minOutputTokens: 10, temperature: 0.2,
  tools: [{ name: "find", description: "search", parameters: { type: "object", properties: { q: { type: "string" } } } }],
};

function streamBody(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({ start(ctl) { for (const c of chunks) ctl.enqueue(enc.encode(c)); ctl.close(); } });
}
const ok = (chunks: string[]) => vi.fn(async () => new Response(streamBody(chunks), { status: 200 }));
async function collect(it: AsyncIterable<AdapterChunk>) { const out: AdapterChunk[] = []; for await (const c of it) out.push(c); return out; }
const signal = new AbortController().signal;

describe("adapter wire contracts", () => {
  it("OpenAI-compatible: exact URL, auth header, full request body, full parsed output", async () => {
    const fetchImpl = ok([
      'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":7,"completion_tokens":2}}\n\n',
      'data: [DONE]\n\n',
    ]);
    const out = await collect(openAiCompatibleAdapter(fetchImpl as unknown as typeof fetch).stream(cand("groq"), req, 100, signal));

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe("Bearer sk-test");
    expect(JSON.parse(String(init.body))).toEqual({
      model: "test-model",
      messages: [{ role: "system", content: "be brief" }, { role: "user", content: "hi" }],
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: 100,
      temperature: 0.2,
      tools: [{ type: "function", function: { name: "find", description: "search", parameters: { type: "object", properties: { q: { type: "string" } } } } }],
    });
    expect(out).toEqual([
      { type: "text", text: "Hello" },
      { type: "usage", inputTokens: 7, outputTokens: 2 },
      { type: "finish", reason: "stop" },
    ]);
  });

  it("OpenAI (first-party): uses max_completion_tokens, not max_tokens", async () => {
    const fetchImpl = ok(['data: {"choices":[{"delta":{"content":"x"}}],"finish_reason":"stop"}\n\ndata: [DONE]\n\n']);
    await collect(openAiCompatibleAdapter(fetchImpl as unknown as typeof fetch).stream(cand("openai"), req, 100, signal));
    const body = JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body).toHaveProperty("max_completion_tokens", 100);
    expect(body).not.toHaveProperty("max_tokens");
    expect((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[0]).toBe("https://api.openai.com/v1/chat/completions");
  });

  it("Anthropic: exact URL, headers, full body, full parsed output incl. tool_use", async () => {
    const fetchImpl = ok([
      'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":12}}}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_1","name":"find"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"q\\":\\"x\\"}"}}\n\n',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":5}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ]);
    const out = await collect(anthropicAdapter(fetchImpl as unknown as typeof fetch).stream(cand("anthropic"), req, 100, signal));

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("sk-test");
    expect((init.headers as Record<string, string>)["anthropic-version"]).toBe("2023-06-01");
    expect(JSON.parse(String(init.body))).toEqual({
      model: "test-model",
      max_tokens: 100,
      stream: true,
      messages: [{ role: "user", content: "hi" }],
      system: "be brief",
      temperature: 0.2,
      tools: [{ name: "find", description: "search", input_schema: { type: "object", properties: { q: { type: "string" } } } }],
    });
    expect(out).toEqual([
      { type: "tool_call", id: "toolu_1", name: "find", argumentsJson: '{"q":"x"}' },
      { type: "finish", reason: "tool_calls" },
      { type: "usage", inputTokens: 12, outputTokens: 5 },
    ]);
  });

  it("Gemini: exact URL with alt=sse, x-goog-api-key header, full body, thought parts filtered", async () => {
    const fetchImpl = ok([
      'data: {"candidates":[{"content":{"parts":[{"text":"thinking...","thought":true}]}}]}\n\n',
      'data: {"candidates":[{"content":{"parts":[{"text":"Answer"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":9,"candidatesTokenCount":4}}\n\n',
    ]);
    const out = await collect(geminiAdapter(fetchImpl as unknown as typeof fetch).stream(cand("google"), req, 100, signal));

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/test-model:streamGenerateContent?alt=sse");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("sk-test");
    expect(JSON.parse(String(init.body))).toEqual({
      contents: [{ role: "user", parts: [{ text: "hi" }] }],
      systemInstruction: { parts: [{ text: "be brief" }] },
      generationConfig: { maxOutputTokens: 100, temperature: 0.2 },
      tools: [{ functionDeclarations: [{ name: "find", description: "search", parameters: { type: "object", properties: { q: { type: "string" } } } }] }],
    });
    expect(out).toEqual([
      { type: "text", text: "Answer" },
      { type: "finish", reason: "stop" },
      { type: "usage", inputTokens: 9, outputTokens: 4 },
    ]);
  });

  it("Ollama: exact URL, no auth header, NDJSON body, full parsed output", async () => {
    const fetchImpl = ok([
      '{"message":{"role":"assistant","content":"Hel"},"done":false}\n',
      '{"message":{"role":"assistant","content":"lo"},"done":true,"done_reason":"stop","prompt_eval_count":11,"eval_count":2}\n',
    ]);
    const out = await collect(ollamaAdapter(fetchImpl as unknown as typeof fetch).stream(cand("ollama"), req, 100, signal));

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://localhost:11434/api/chat");
    expect((init.headers as Record<string, string>)["Authorization"]).toBeUndefined();
    expect(JSON.parse(String(init.body))).toEqual({
      model: "test-model",
      stream: true,
      messages: [{ role: "system", content: "be brief" }, { role: "user", content: "hi" }],
      options: { num_predict: 100, temperature: 0.2 },
    });
    expect(out).toEqual([
      { type: "text", text: "Hel" },
      { type: "text", text: "lo" },
      { type: "usage", inputTokens: 11, outputTokens: 2 },
      { type: "finish", reason: "stop" },
    ]);
  });
});
