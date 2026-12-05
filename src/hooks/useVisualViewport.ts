/**
 * Tracks the *visual* viewport, which is what the user actually sees.
 *
 * On iOS Safari the on-screen keyboard shrinks the visual viewport but not the
 * layout viewport (`100dvh` stays the same), so a composer pinned to the bottom
 * of a `100dvh` container ends up hidden behind the keyboard. Reading
 * `window.visualViewport` lets the caller size the container to what is visible
 * and hide chrome (e.g. the bottom nav) while the keyboard is open.
 *
 * The page also cannot scroll (the app shell is `overflow-hidden`, so nothing
 * extends the document), which means the phone reveals a focused field by
 * *panning* the visual viewport instead: `offsetTop` becomes non-zero while
 * `height` shrinks. A container that is only resized is therefore drawn
 * `offsetTop` pixels above what the person can actually see, leaving an empty
 * strip under the composer. `offsetTop` is reported so the caller can move the
 * container down onto the visible area, not just shorten it.
 *
 * Only active when `enabled`; otherwise returns `{ height: null, offsetTop: 0, keyboardOpen: false }`
 * and attaches no listeners.
 */

import { useEffect, useState } from "react";

/** Height lost to browser chrome/rounding below this is not a keyboard. */
export const KEYBOARD_MIN_DELTA_PX = 120;

export interface VisualViewportState {
  height: number | null;
  /** How far the visible area has been panned up from the top of the layout viewport. */
  offsetTop: number;
  keyboardOpen: boolean;
}

export function isKeyboardOpen(layoutHeight: number, visualHeight: number): boolean {
  return layoutHeight - visualHeight > KEYBOARD_MIN_DELTA_PX;
}

/**
 * The inline style that puts the app shell exactly on the visible area: its
 * height, and the pan the phone applied to reveal the composer. `undefined`
 * while no keyboard is up, so the normal `100dvh` layout is untouched.
 */
export function visualViewportShellStyle(
  state: VisualViewportState
): { height: number; transform?: string } | undefined {
  if (!state.height) return undefined;
  return { height: state.height, ...(state.offsetTop ? { transform: `translateY(${state.offsetTop}px)` } : {}) };
}

export function useVisualViewport(enabled: boolean): VisualViewportState {
  const [state, setState] = useState<VisualViewportState>({ height: null, offsetTop: 0, keyboardOpen: false });

  useEffect(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (!enabled || !vv) {
      setState({ height: null, offsetTop: 0, keyboardOpen: false });
      return;
    }
    const update = () => {
      const keyboardOpen = isKeyboardOpen(window.innerHeight, vv.height);
      // Only override the container height while the keyboard is up. The pan is
      // read at the same moment: resizing without it leaves the gap behind.
      setState({
        height: keyboardOpen ? Math.round(vv.height) : null,
        offsetTop: keyboardOpen ? Math.round(vv.offsetTop || 0) : 0,
        keyboardOpen,
      });
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, [enabled]);

  return state;
}
