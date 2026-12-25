/**
 * Nudge key detection (§4.4). A table lookup like [[align]] and [[camera]].
 */
import { describe, expect, it } from "vitest";
import { deltaOf, NUDGE_STEP, NUDGE_STEP_SHIFT, nudgeForShortcut } from "./nudge.js";

describe("nudgeForShortcut", () => {
  it("recognizes all four directions: a bare arrow is 1px", () => {
    for (const [key, dir] of [["ArrowLeft", "left"], ["ArrowRight", "right"], ["ArrowUp", "up"], ["ArrowDown", "down"]] as const) {
      expect(nudgeForShortcut(key, false), key).toEqual({ dir, step: NUDGE_STEP });
    }
  });

  it("Shift is 10px: the value the spec settled on after correcting its own draft", () => {
    expect(nudgeForShortcut("ArrowLeft", true)).toEqual({ dir: "left", step: NUDGE_STEP_SHIFT });
    expect(NUDGE_STEP_SHIFT).toBe(10);
  });

  it("null if not an arrow: does not intercept other bare-key shortcuts", () => {
    for (const k of ["e", "h", "Enter", "Tab", "Delete", "F2", "1", "Escape"]) {
      expect(nudgeForShortcut(k, false), k).toBeNull();
      expect(nudgeForShortcut(k, true), k).toBeNull();
    }
  });

  it("does not mistake inherited members for values", () => {
    expect(nudgeForShortcut("constructor", false)).toBeNull();
    expect(nudgeForShortcut("toString", true)).toBeNull();
  });

  it("is case insensitive, since it goes through normalizeKey", () => {
    expect(nudgeForShortcut("arrowleft", false)).toEqual({ dir: "left", step: NUDGE_STEP });
  });
});

describe("deltaOf: y is + downward on screen", () => {
  it("four directions", () => {
    expect(deltaOf("left", 3)).toEqual({ dx: -3, dy: 0 });
    expect(deltaOf("right", 3)).toEqual({ dx: 3, dy: 0 });
    expect(deltaOf("up", 3)).toEqual({ dx: 0, dy: -3 });
    expect(deltaOf("down", 3)).toEqual({ dx: 0, dy: 3 });
  });

  it("a round trip returns to the start: the signs pair up", () => {
    for (const [a, b] of [["left", "right"], ["up", "down"]] as const) {
      const p = deltaOf(a, 7);
      const q = deltaOf(b, 7);
      expect({ dx: p.dx + q.dx, dy: p.dy + q.dy }).toEqual({ dx: 0, dy: 0 });
    }
  });
});
