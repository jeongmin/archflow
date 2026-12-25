/**
 * The three camera commands (§9.1 · #79).
 *
 * This file locks down two things:
 * 1. **Keyboard layout independence**: `Shift+1` arrives as `!` on US and is mapped back via `code`.
 *    This repo got burned four times here, in `Mod+\`, `E`, `H` and `Alt+A`, so the precedent is
 *    pinned as a test.
 * 2. **Selection bbox**: the rectangle enclosing a mix of nodes and edges. Two outline spots used to
 *    compute it separately and were merged, so we check the merged one does both old behaviors.
 */
import { describe, expect, it } from "vitest";
import type { Scene } from "@archflow/core";
import { cameraForShortcut, nodeRect, selectionBounds } from "./camera.js";

describe("cameraForShortcut: decides by physical key", () => {
  it("recognizes the real event shape of the US layout (`!`/`@`/`)` + Digit code)", () => {
    expect(cameraForShortcut("!", true, "Digit1")).toBe("fit");
    expect(cameraForShortcut("@", true, "Digit2")).toBe("zoomSelection");
    expect(cameraForShortcut(")", true, "Digit0")).toBe("reset");
  });

  it("also accepts synthetic events without a code (automation, old browsers)", () => {
    expect(cameraForShortcut("1", true)).toBe("fit");
    expect(cameraForShortcut("2", true)).toBe("zoomSelection");
    expect(cameraForShortcut("0", true)).toBe("reset");
  });

  it("lets code win when the layout gives an odd key, such as `&` on AZERTY", () => {
    expect(cameraForShortcut("&", true, "Digit1")).toBe("fit");
  });

  it("**does nothing without Shift**: typing digits is not swallowed", () => {
    expect(cameraForShortcut("1", false, "Digit1")).toBeNull();
    expect(cameraForShortcut("2", false, "Digit2")).toBeNull();
    expect(cameraForShortcut("0", false, "Digit0")).toBeNull();
  });

  it("returns null for unbound digits: 3~9 are reserved for §5.3 hop", () => {
    for (const d of ["3", "4", "5", "6", "7", "8", "9"]) {
      expect(cameraForShortcut(d, true, `Digit${d}`), d).toBeNull();
    }
  });

  it("ignores the numpad: `Numpad1` is not in the code branch", () => {
    expect(cameraForShortcut("1", true, "Numpad1")).toBe("fit"); // key is already a digit, so it passes
    expect(cameraForShortcut("End", true, "Numpad1")).toBeNull(); // NumLock off = arrow keys, not the camera
  });

  it("does not mistake inherited members for values", () => {
    expect(cameraForShortcut("constructor", false)).toBeNull();
    expect(cameraForShortcut("toString", true)).toBeNull();
  });

  it("does not intercept letter shortcuts: `E` and `H` stay as they are", () => {
    expect(cameraForShortcut("e", false, "KeyE")).toBeNull();
    expect(cameraForShortcut("h", true, "KeyH")).toBeNull();
  });
});

const scene = (): Scene =>
  ({
    nodes: [
      { id: "a", rect: { x: 0, y: 0, w: 100, h: 50 } },
      { id: "b", rect: { x: 200, y: 300, w: 60, h: 40 } },
    ],
    edges: [
      { id: "a->b~0", points: [{ x: 100, y: 25 }, { x: 150, y: 25 }, { x: 150, y: 320 }, { x: 200, y: 320 }] },
      { id: "empty~0", points: [] },
    ],
  }) as unknown as Scene;

describe("selectionBounds: encloses nodes and edges together", () => {
  it("returns the rectangle itself for a single node", () => {
    expect(selectionBounds(scene(), [{ kind: "node", id: "a" }])).toEqual({ x: 0, y: 0, w: 100, h: 50 });
  });

  it("returns the union for two nodes", () => {
    expect(
      selectionBounds(scene(), [
        { kind: "node", id: "a" },
        { kind: "node", id: "b" },
      ]),
    ).toEqual({ x: 0, y: 0, w: 260, h: 340 });
  });

  it("uses the bbox of the points for an edge, same as the outline edge list computed", () => {
    expect(selectionBounds(scene(), [{ kind: "edge", id: "a->b~0" }])).toEqual({ x: 100, y: 25, w: 100, h: 295 });
  });

  it("wraps a **mixed selection** into one, which is why the two computations were merged", () => {
    expect(
      selectionBounds(scene(), [
        { kind: "node", id: "a" },
        { kind: "edge", id: "a->b~0" },
      ]),
    ).toEqual({ x: 0, y: 0, w: 200, h: 320 });
  });

  it("silently skips ids missing from the scene, and returns null if there are only those", () => {
    expect(selectionBounds(scene(), [{ kind: "node", id: "ghost" }])).toBeNull();
    expect(selectionBounds(scene(), [{ kind: "edge", id: "ghost~0" }])).toBeNull();
    // If live ones are mixed in, count only those.
    expect(
      selectionBounds(scene(), [
        { kind: "node", id: "ghost" },
        { kind: "node", id: "b" },
      ]),
    ).toEqual({ x: 200, y: 300, w: 60, h: 40 });
  });

  it("ignores an edge with no points and creates no zero-size rectangle", () => {
    expect(selectionBounds(scene(), [{ kind: "edge", id: "empty~0" }])).toBeNull();
  });

  /**
   * **This is the case the empty point array guard protects.** Alone, the `minX === Infinity` check
   * happens to catch it, but mixed with a live item `Math.max(...[])` is `-Infinity`, so `maxX` becomes
   * **NaN** and goes straight into `fitBounds` (breaking the viewport). A mutant sweep exposed this
   * hole: with only the "lone empty edge" test, nothing complained when the guard was deleted.
   */
  it("leaks no NaN when an empty edge is mixed with a live node", () => {
    const r = selectionBounds(scene(), [
      { kind: "node", id: "a" },
      { kind: "edge", id: "empty~0" },
    ]);
    expect(r).toEqual({ x: 0, y: 0, w: 100, h: 50 });
    expect(Number.isFinite(r!.w) && Number.isFinite(r!.h)).toBe(true);
  });

  it("returns null for an empty selection or no scene, the signal for the caller to fall back to fit", () => {
    expect(selectionBounds(scene(), [])).toBeNull();
    expect(selectionBounds(null, [{ kind: "node", id: "a" }])).toBeNull();
  });
});

describe("nodeRect", () => {
  it("returns the rectangle when found, otherwise null", () => {
    expect(nodeRect(scene(), "b")).toEqual({ x: 200, y: 300, w: 60, h: 40 });
    expect(nodeRect(scene(), "ghost")).toBeNull();
    expect(nodeRect(null, "a")).toBeNull();
  });
});
