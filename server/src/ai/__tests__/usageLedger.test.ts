import { describe, it, expect, beforeEach, vi } from "vitest";
import { RouteLedger, recordUsage, setUsageLedgerSink, startUsagePurgeTimer, usageSummary, type UsageLedgerSink, type UsageRow } from "../usageLedger";
import type { Candidate, RouterEvent } from "../../../../src/platform/router/types";

const cand = (over: Partial<Candidate>): Candidate => ({
  id: "byok:groq:auto",
  group: "groq",
  lane: "byok",
  provider: "groq",
  model: "auto",
  label: "auto · Groq key",
  contextWindow: 128_000,
  maxOutputTokens: 8_192,
  runsIn: "server",
  tier: "free",
  ...over,
});

const byId = new Map<string, Candidate>([
  ["byok:groq:auto", cand({})],
  ["byok:openai:gpt#2", cand({ id: "byok:openai:gpt#2", group: "openai#2", provider: "openai", model: "gpt", tier: "paid" })],
]);

const fakeSink = () => {
  const written: UsageRow[][] = [];
  const sink: UsageLedgerSink = {
    write: async (rows) => { written.push(rows); },
    summarize: async () => ({ today: { requests: 1, inputTokens: 10, outputTokens: 5, estCostUsd: 0, byTier: {} }, week: { requests: 1, inputTokens: 10, outputTokens: 5, estCostUsd: 0 }, month: { requests: 1, inputTokens: 10, outputTokens: 5, estCostUsd: 0 }, connections: [], routeLog: [] }),
    purge: async () => {},
  };
  return { sink, written };
};

beforeEach(() => setUsageLedgerSink(undefined));

describe("RouteLedger", () => {
  it("records a success row with usage on done, and audit rows for fallback/error/skipped", async () => {
    const { sink, written } = fakeSink();
    setUsageLedgerSink(sink);
    const ledger = new RouteLedger("u1", "req-1", "drafting", byId);
    const events: RouterEvent[] = [
      { type: "fallback", from: "byok:groq:auto", fromLabel: "auto · Groq key", to: "byok:openai:gpt#2", toLabel: "gpt · OpenAI key", reason: "quota", httpStatus: 402, message: "no credit", partialOutputDiscarded: false },
      { type: "done", candidateId: "byok:openai:gpt#2", label: "gpt · OpenAI key", lane: "byok", finishReason: "stop", usage: { inputTokens: 120, outputTokens: 80, source: "provider" }, trace: [{ candidateId: "byok:openai:gpt#2", attempt: 1, startedAt: 0, durationMs: 900, outcome: "success" }] },
    ];
    for (const ev of events) ledger.event(ev);
    await ledger.flush();
    expect(written).toHaveLength(1);
    const rows = written[0];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ user_id: "u1", request_id: "req-1", provider: "groq", key_alias: "groq", key_slot: 1, tier: "free", outcome: "quota", http_status: 402, lane: "byok", task: "drafting" });
    expect(rows[1]).toMatchObject({ provider: "openai", key_alias: "openai#2", key_slot: 2, tier: "paid", model: "gpt", outcome: "success", input_tokens: 120, output_tokens: 80, duration_ms: 900, fallback_from: "byok:groq:auto" });
    // No prompt text or key material is ever a column.
    expect(JSON.stringify(rows)).not.toMatch(/apiKey|messages|prompt/i);
  });

  it("records an exhausted error with the last attempt's status", async () => {
    const { sink, written } = fakeSink();
    setUsageLedgerSink(sink);
    const ledger = new RouteLedger("u1", "req-2", "fast", byId);
    ledger.event({ type: "error", code: "exhausted", message: "No model answered.", trace: [{ candidateId: "byok:groq:auto", attempt: 1, startedAt: 0, durationMs: 300, outcome: "quota", httpStatus: 429 }] });
    await ledger.flush();
    expect(written[0][0]).toMatchObject({ outcome: "exhausted", http_status: 429, duration_ms: 300, model: "auto" });
  });

  it("writes nothing without a signed-in user, and flush on no events writes nothing", async () => {
    const { sink, written } = fakeSink();
    setUsageLedgerSink(sink);
    const anon = new RouteLedger(undefined, "req-3", "fast", byId);
    anon.event({ type: "done", candidateId: "byok:groq:auto", label: "l", lane: "byok", finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1, source: "provider" }, trace: [] });
    await anon.flush();
    const empty = new RouteLedger("u1", "req-4", "fast", byId);
    await empty.flush();
    expect(written).toHaveLength(0);
  });

  it("caps the rows per request", async () => {
    const { sink, written } = fakeSink();
    setUsageLedgerSink(sink);
    const ledger = new RouteLedger("u1", "req-5", "fast", byId);
    for (let i = 0; i < 120; i++) ledger.event({ type: "candidate_skipped", candidateId: "byok:groq:auto", label: "l", reason: "circuit_open", detail: "paused" });
    await ledger.flush();
    expect(written[0].length).toBeLessThanOrEqual(50);
  });
});

describe("ledger sink plumbing", () => {
  it("recordUsage swallows sink errors and is a no-op without a sink", async () => {
    setUsageLedgerSink(null);
    await recordUsage([{ user_id: "u", request_id: "r", provider: "p", via: "p", key_alias: "p", key_slot: 1, model: "m", lane: "byok", outcome: "success" }]);
    setUsageLedgerSink({ write: async () => { throw new Error("db down"); }, summarize: async () => { throw new Error("no"); }, purge: async () => {} });
    await expect(recordUsage([{ user_id: "u", request_id: "r", provider: "p", via: "p", key_alias: "p", key_slot: 1, model: "m", lane: "byok", outcome: "success" }])).resolves.toBeUndefined();
    await expect(usageSummary("u")).rejects.toThrow("no");
  });

  it("the purge timer is disabled under test", () => {
    expect(startUsagePurgeTimer()).toBeUndefined();
  });
});
