// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("../../api/authHeaders", () => ({ authHeaders: async () => ({ Authorization: "Bearer t" }) }));
vi.mock("../keyring", () => ({ aiRequestParts: async () => ({ ring: [], headers: {} }) }));

import RecoveryPanel from "../RecoveryPanel";
import { getRecoveryResume, registerRecoveryResume, resetRecoveryResume, runRecoveryResume } from "../recoveryResume";

beforeEach(() => {
  resetRecoveryResume();
  vi.restoreAllMocks();
});
afterEach(() => cleanup());

describe("recovery resume registry", () => {
  it("registers, runs and reports the latest failed step", async () => {
    expect(getRecoveryResume()).toBeNull();
    expect(await runRecoveryResume()).toBe(false);
    const first = vi.fn();
    const second = vi.fn();
    registerRecoveryResume({ label: "/api/ai/run", run: first });
    registerRecoveryResume({ label: "/api/projects/p1/assignment/build", run: second });
    expect(getRecoveryResume()?.label).toBe("/api/projects/p1/assignment/build");
    expect(await runRecoveryResume()).toBe(true);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe("RecoveryPanel", () => {
  const statusBody = {
    ok: true,
    connections: [
      { id: "groq", label: "auto · Groq key", tier: "free", state: "open", retryInMs: 12 * 60_000, reason: "rate_limit" },
      { id: "ollama", label: "llama on your device", tier: "local", state: "closed", retryInMs: 0 },
    ],
  };

  it("shows the exact failure point and each connection's pause with a countdown", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/ai/connections") return new Response(JSON.stringify(statusBody), { status: 200, headers: { "content-type": "application/json" } });
      return new Response("{}", { status: 200 });
    }));
    render(
      <RecoveryPanel
        notice={{ code: "ai_unavailable", message: "All connected AI models failed. Last error: quota exceeded" }}
        title="No AI could answer this request"
        explanation="Every AI connection was tried and none answered."
        onClose={() => undefined}
        onOpenAiAccess={() => undefined}
      />
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByTestId("ai-recovery-failure-point")).toHaveTextContent(/usage limit/i);
    const list = await screen.findByTestId("ai-recovery-connections");
    expect(list).toHaveTextContent("auto · Groq key");
    expect(list).toHaveTextContent(/rate limited · 12m \d+s left/);
    expect(list).toHaveTextContent("ready");
  });

  it("Retry now resets the circuits and re-dispatches the registered failed step", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url === "/api/ai/connections") return new Response(JSON.stringify(statusBody), { status: 200, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ ok: true, reset: 2 }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    const resume = vi.fn();
    registerRecoveryResume({ label: "/api/projects/p1/assignment/build", run: resume });
    const onClose = vi.fn();
    render(
      <RecoveryPanel
        notice={{ code: "ai_unavailable", message: "out of credit" }}
        title="No AI could answer this request"
        explanation="Every AI connection was tried and none answered."
        onClose={onClose}
        onOpenAiAccess={() => undefined}
      />
    );
    fireEvent.click(await screen.findByRole("button", { name: /Retry now/i }));
    await waitFor(() => expect(resume).toHaveBeenCalledTimes(1));
    expect(calls).toContain("POST /api/ai/retry");
    expect(onClose).toHaveBeenCalled();
  });

  it("hides Retry now when no failed step is registered, and keeps Open AI Access as the way out", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      url === "/api/ai/connections"
        ? new Response(JSON.stringify({ ok: true, connections: [] }), { status: 200, headers: { "content-type": "application/json" } })
        : new Response("{}", { status: 200 })
    ));
    const onOpenAiAccess = vi.fn();
    const onClose = vi.fn();
    render(
      <RecoveryPanel
        notice={{ code: "ai_provider_required", message: "Connect an AI provider" }}
        title="Connect an AI to continue"
        explanation="This step needs an AI."
        onClose={onClose}
        onOpenAiAccess={onOpenAiAccess}
      />
    );
    expect(screen.queryByRole("button", { name: /Retry now/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Open AI Access/i }));
    expect(onOpenAiAccess).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });
});
