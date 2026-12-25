/**
 * The one set of ways an open overlay closes: outside click and `Esc` chain registration (#77).
 *
 * `LayoutModeMenu` (#63) and `SpacingMenu` (#62) were **duplicating the same 24 lines**. With two
 * copies only one gets fixed, and that is what happened: both added a `keydown` on `window` and
 * neither stopped the event, so one `Esc` consumed the menu and the connect tool **together** (the
 * bug in #77).
 *
 * So this hook does **not handle `Esc` itself**: it only reports "opened" with `pushOverlay`, and the
 * actual consumption is done once by `App`'s capture-phase listener according to `escapeStep`.
 * Outside clicks cannot collide (a pointer hits only one place), so they stay here.
 *
 * `pointerdown` is received in the **capture phase** as the two menus originally did: if the canvas
 * swallows pointerdown first, the menu does not close (measured, see the comment there).
 */
import { useEffect, type RefObject } from "react";
import { pushOverlay } from "../escape.js";

export function useDismissable(open: boolean, ref: RefObject<HTMLElement | null>, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent): void => {
      if (ref.current !== null && !ref.current.contains(e.target as Node)) close();
    };
    window.addEventListener("pointerdown", onDown, true);
    const unregister = pushOverlay(close);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      unregister();
    };
    // `close` is left out of deps: callers often pass an inline arrow, which would re-register on every
    // render (and the stack order would shuffle as registration bounces). The latest function is not
    // needed: `close` is always the same `setOpen(false)`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ref]);
}
