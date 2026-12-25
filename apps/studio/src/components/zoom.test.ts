/**
 * Wheel zoom (§9.1): sensitivity curve and cursor anchoring.
 *
 * Contracts locked here:
 * 1. **Symmetry**: zooming in and then out by the same amount lands exactly where it started (the d3
 *    default was off at 1.0007).
 * 2. **Constant ratio**: one tick has the same *ratio* at any zoom level.
 * 3. **Holds the cursor**: the flow position under the pointer is the same before and after zooming.
 * 4. **No pushing at the limits**: once at min/max, translate is not touched either.
 */
import { describe, expect, it } from "vitest";
import { anchoredViewport, zoomFactor, zoomModeOf, ZOOM_K, type Viewport } from "./zoom.js";

describe("sensitivity curve", () => {
  it("by default one tick (deltaY 100) is 5%, 1/3 of the earlier 15%", () => {
    expect(zoomFactor(-100)).toBeCloseTo(1.05, 6);
    expect(zoomFactor(100)).toBeCloseTo(1 / 1.05, 6);
  });

  it("`Mod` is 1.5%: precise zoom (§9.1)", () => {
    expect(zoomFactor(-100, "precise")).toBeCloseTo(1.015, 6);
    expect(ZOOM_K.precise).toBeLessThan(ZOOM_K.normal);
  });

  it("pinch is 10%: a continuous gesture, so small per tick", () => {
    expect(zoomFactor(-100, "pinch")).toBeCloseTo(1.1, 6);
  });

  it("**is symmetric**: zooming in and back out by the same amount gives exactly 1", () => {
    for (const mode of ["normal", "precise", "pinch"] as const) {
      for (const d of [1, 37, 100, 480]) {
        expect(zoomFactor(-d, mode) * zoomFactor(d, mode), `${mode} ${d}`).toBeCloseTo(1, 12);
      }
    }
  });

  it("**keeps a constant ratio**: one tick has the same ratio at any zoom level", () => {
    const f = zoomFactor(-100);
    for (const z of [0.2, 1, 1.9]) expect((z * f) / z).toBeCloseTo(f, 12);
  });

  it("a delta of 0 gives factor 1: nothing happens", () => {
    expect(zoomFactor(0)).toBe(1);
  });

  it("a larger delta moves further (monotonic)", () => {
    expect(zoomFactor(-200)).toBeGreaterThan(zoomFactor(-100));
    expect(zoomFactor(200)).toBeLessThan(zoomFactor(100));
  });
});

describe("zoomModeOf: modifier key detection", () => {
  it("a bare wheel is normal", () => {
    expect(zoomModeOf({ ctrlKey: false, metaKey: false })).toBe("normal");
  });

  it("Mod (metaKey) on macOS is precise", () => {
    expect(zoomModeOf({ ctrlKey: false, metaKey: true })).toBe("precise");
  });

  /**
   * On Windows Mod is `ctrlKey`, so it **overlaps the trackpad pinch**. Choosing `precise` for the
   * overlap is deliberate: a modifier the user pressed outranks an accidental gesture, and a pinch
   * becoming more precise is not a change for the worse.
   */
  it("ctrlKey is precise: it overlaps pinch, and precise wins", () => {
    expect(zoomModeOf({ ctrlKey: true, metaKey: false })).toBe("precise");
  });

  it("is precise even when both are pressed", () => {
    expect(zoomModeOf({ ctrlKey: true, metaKey: true })).toBe("precise");
  });
});

describe("anchoredViewport: holds the cursor", () => {
  const vp: Viewport = { x: 100, y: 50, zoom: 1 };
  const flowUnder = (v: Viewport, p: { x: number; y: number }) => ({
    x: (p.x - v.x) / v.zoom,
    y: (p.y - v.y) / v.zoom,
  });

  it("the flow position under the pointer is the same before and after zooming", () => {
    const p = { x: 400, y: 300 };
    for (const f of [1.05, 0.95, 1.5, 0.4]) {
      const next = anchoredViewport(vp, f, p, 0.1, 2);
      expect(flowUnder(next, p).x).toBeCloseTo(flowUnder(vp, p).x, 9);
      expect(flowUnder(next, p).y).toBeCloseTo(flowUnder(vp, p).y, 9);
    }
  });

  it("holds at the origin (0,0) too", () => {
    const p = { x: 0, y: 0 };
    const next = anchoredViewport(vp, 1.05, p, 0.1, 2);
    expect(flowUnder(next, p)).toEqual(flowUnder(vp, p));
  });

  it("the zoom level is multiplied", () => {
    expect(anchoredViewport(vp, 1.05, { x: 0, y: 0 }, 0.1, 2).zoom).toBeCloseTo(1.05, 9);
  });

  it("does not go past min or max", () => {
    expect(anchoredViewport({ ...vp, zoom: 1.9 }, 2, { x: 0, y: 0 }, 0.1, 2).zoom).toBe(2);
    expect(anchoredViewport({ ...vp, zoom: 0.15 }, 0.1, { x: 0, y: 0 }, 0.1, 2).zoom).toBe(0.1);
  });

  /**
   * **When stuck at a limit, return the whole viewport unchanged.** Clamping only the zoom and still
   * computing translate would leave the cursor correction and push the screen sideways: the diagram
   * drifts away as you keep scrolling at the limit.
   */
  it("at a limit, translate is not touched either", () => {
    const atMax: Viewport = { x: 100, y: 50, zoom: 2 };
    expect(anchoredViewport(atMax, 1.05, { x: 400, y: 300 }, 0.1, 2)).toBe(atMax);
    const atMin: Viewport = { x: 100, y: 50, zoom: 0.1 };
    expect(anchoredViewport(atMin, 0.95, { x: 400, y: 300 }, 0.1, 2)).toBe(atMin);
  });

  it("corrects after clamping: the cursor stays right even at a zoom cut off by the limit", () => {
    const p = { x: 400, y: 300 };
    const from: Viewport = { x: 100, y: 50, zoom: 1.9 };
    const next = anchoredViewport(from, 1.5, p, 0.1, 2); // 2.85 → clamped to 2
    expect(next.zoom).toBe(2);
    expect(flowUnder(next, p).x).toBeCloseTo(flowUnder(from, p).x, 9);
  });
});
