import { describe, it, expect } from "vitest";
import { isKeyboardOpen, KEYBOARD_MIN_DELTA_PX, visualViewportShellStyle } from "../useVisualViewport";

describe("isKeyboardOpen", () => {
  it("ignores small differences caused by browser chrome", () => {
    expect(isKeyboardOpen(844, 844)).toBe(false);
    expect(isKeyboardOpen(844, 844 - KEYBOARD_MIN_DELTA_PX)).toBe(false);
  });
  it("detects a keyboard-sized loss of height", () => {
    expect(isKeyboardOpen(844, 844 - KEYBOARD_MIN_DELTA_PX - 1)).toBe(true);
    expect(isKeyboardOpen(844, 500)).toBe(true);
  });
});

describe("visualViewportShellStyle", () => {
  it("leaves the normal 100dvh layout alone while the keyboard is closed", () => {
    expect(visualViewportShellStyle({ height: null, offsetTop: 0, keyboardOpen: false })).toBeUndefined();
  });

  it("sizes the shell to the visible area when the keyboard opens", () => {
    expect(visualViewportShellStyle({ height: 508, offsetTop: 0, keyboardOpen: true })).toEqual({ height: 508 });
  });

  it("moves the shell down by the pan the phone applied, so the composer sits on the keyboard", () => {
    expect(visualViewportShellStyle({ height: 508, offsetTop: 336, keyboardOpen: true })).toEqual({
      height: 508,
      transform: "translateY(336px)",
    });
  });
});
