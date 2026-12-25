/**
 * Keyboard nudge: 03-ux §4.4.
 *
 * The spec sentence contains the draft correcting itself: *"arrow = 1px, Shift+arrow = snap spacing
 * (default 8px)×2 = 16px move... **no, simplify: arrow 1px / Shift+arrow 10px**. For row/column
 * children, arrow = move earlier or later in order."* The latter is the final reading.
 *
 * A table lookup like [[align]] and [[camera]]: written as branches, the Shift combinations get hidden
 * by ordering, and that trap has already materialized in this repo.
 */
import { normalizeKey } from "./keys.js";

export type NudgeDir = "left" | "right" | "up" | "down";

/** §4.4: arrow 1px, Shift 10px. */
export const NUDGE_STEP = 1;
export const NUDGE_STEP_SHIFT = 10;

const DIRS: Record<string, NudgeDir> = {
  arrowleft: "left",
  arrowright: "right",
  arrowup: "up",
  arrowdown: "down",
};

/**
 * Is this key a nudge? Checking that no modifier (Mod, Alt) is held is the caller's job, the same
 * contract as [[align]].
 *
 * Arrows are neither letter nor digit and do not depend on layout or input source, but passing them
 * through `normalizeKey` means **all** shortcut detection in this repo goes through one function (case
 * handling is done there once too).
 */
export function nudgeForShortcut(key: string, shift: boolean, code = ""): { dir: NudgeDir; step: number } | null {
  const k = normalizeKey(key, code);
  if (!Object.hasOwn(DIRS, k)) return null;
  return { dir: DIRS[k]!, step: shift ? NUDGE_STEP_SHIFT : NUDGE_STEP };
}

/** Direction → position delta (sign). y is + downward on screen. */
export function deltaOf(dir: NudgeDir, step: number): { dx: number; dy: number } {
  switch (dir) {
    case "left":
      return { dx: -step, dy: 0 };
    case "right":
      return { dx: step, dy: 0 };
    case "up":
      return { dx: 0, dy: -step };
    case "down":
      return { dx: 0, dy: step };
  }
}
