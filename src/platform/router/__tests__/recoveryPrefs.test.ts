import { describe, expect, it } from "vitest";
import {
  NEVER_SPEND_PREF,
  OFFLINE_SCAFFOLD_HEADER,
  OFFLINE_SCAFFOLD_PREF,
  SPEND_GATE_HEADER,
  SPEND_GATE_NEVER,
  neverSpendWithoutAsking,
  offlineScaffoldEnabled,
  recoveryHeaders,
  scaffoldAllowedFromHeader,
  spendGateFromHeader,
} from "../recoveryPrefs";

describe("recovery preferences", () => {
  it("the offline scaffold is opt-in: only an explicit \"true\" enables it", () => {
    expect(offlineScaffoldEnabled(undefined)).toBe(false);
    expect(offlineScaffoldEnabled({})).toBe(false);
    expect(offlineScaffoldEnabled({ [OFFLINE_SCAFFOLD_PREF]: "false" })).toBe(false);
    expect(offlineScaffoldEnabled({ [OFFLINE_SCAFFOLD_PREF]: "true" })).toBe(true);
  });

  it("never-spend-without-asking defaults to off", () => {
    expect(neverSpendWithoutAsking(undefined)).toBe(false);
    expect(neverSpendWithoutAsking({ [NEVER_SPEND_PREF]: "true" })).toBe(true);
  });

  it("recoveryHeaders carries only what is set", () => {
    expect(recoveryHeaders(undefined)).toEqual({});
    expect(recoveryHeaders({ [OFFLINE_SCAFFOLD_PREF]: "true" })).toEqual({ [OFFLINE_SCAFFOLD_HEADER]: "1" });
    expect(recoveryHeaders({ [NEVER_SPEND_PREF]: "true" })).toEqual({ [SPEND_GATE_HEADER]: SPEND_GATE_NEVER });
    expect(recoveryHeaders({ [OFFLINE_SCAFFOLD_PREF]: "true", [NEVER_SPEND_PREF]: "true" })).toEqual({
      [OFFLINE_SCAFFOLD_HEADER]: "1",
      [SPEND_GATE_HEADER]: SPEND_GATE_NEVER,
    });
  });

  it("server side reads the same headers", () => {
    expect(scaffoldAllowedFromHeader("1")).toBe(true);
    expect(scaffoldAllowedFromHeader(undefined)).toBe(false);
    expect(scaffoldAllowedFromHeader("0")).toBe(false);
    expect(spendGateFromHeader(SPEND_GATE_NEVER)).toBe(SPEND_GATE_NEVER);
    expect(spendGateFromHeader("yes")).toBeUndefined();
    expect(spendGateFromHeader(undefined)).toBeUndefined();
  });
});
