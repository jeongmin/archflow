import { describe, expect, it } from "vitest";
import { MARKER_SHAPES, markerInset, trimEdgePath } from "./marker.js";
import type { ArrowMarker } from "./types.js";

const KINDS = ["arrow", "triangle", "diamond", "circle"] as const;
const end = (arrowEnd: ArrowMarker) => ({ arrowStart: "none" as const, arrowEnd });

describe("markerInset", () => {
  it.each(KINDS)("keeps the round cap inside the %s head up to width 7.5", (kind) => {
    const { widest, halfWidth, outline } = MARKER_SHAPES[kind];
    for (let width = 1; width <= 7.5; width += 0.25) {
      const inset = markerInset(kind, width);
      const cap = width / 2;
      // Distance from the cap's center to the outline of the head
      const room =
        kind === "circle"
          ? halfWidth - Math.abs(inset - halfWidth)
          : (inset * halfWidth) / Math.hypot(halfWidth, widest) + outline / 2;
      expect(room).toBeGreaterThanOrEqual(cap - 1e-9);
      expect(inset).toBeLessThanOrEqual(widest);
      // The cap does not reach past the tip (outline included).
      expect(cap - inset).toBeLessThanOrEqual(outline / 2 + 1e-9);
    }
  });

  it("is zero without a marker", () => {
    expect(markerInset("none", 6)).toBe(0);
  });
});

describe("trimEdgePath", () => {
  const inset = markerInset("arrow", 6);

  it("shortens the marked end only", () => {
    expect(trimEdgePath("M0 0L100 0", end("arrow"), 6).d).toBe(`M0 0L${Math.round((100 - inset) * 1000) / 1000} 0`);
    expect(trimEdgePath("M 0,0L 100,0", end("none"), 6)).toEqual({ d: "M 0,0L 100,0", dashOffset: 0 });
  });

  it("reports the length removed at the start, so dashes stay put", () => {
    const out = trimEdgePath("M0 0L100 0", { arrowStart: "arrow", arrowEnd: "none" }, 6);
    expect(out.d).toBe(`M${Math.round(inset * 1000) / 1000} 0L100 0`);
    expect(out.dashOffset).toBeCloseTo(inset, 2);
  });

  it("cuts inside a corner curve when the inset ends there", () => {
    // Straight tail of 4 after a corner of radius 14
    const { d } = trimEdgePath("M0 0L82 0Q96 0 96 14L96 18", end("arrow"), 6);
    const [x, y] = d.split(/[A-Z ]/).filter(Boolean).slice(-2).map(Number);
    expect(18 - y!).toBeCloseTo(inset, 2);
    expect(x!).toBeGreaterThan(90);
  });

  it("stops where the path turns away from the head, instead of walking on along the corner", () => {
    // The last segment is 3 long, shorter than the inset.
    const { d } = trimEdgePath("M0 0L100 0L100 3", end("arrow"), 6);
    expect(d).toBe("M0 0L100 0");
  });

  it("follows a straight diagonal and a Bézier", () => {
    const { d } = trimEdgePath("M0 0L30 40", end("triangle"), 3);
    const [, x, y] = /L(\S+) (\S+)$/.exec(d)!;
    expect(Math.hypot(30 - Number(x), 40 - Number(y))).toBeCloseTo(markerInset("triangle", 3), 2);
    expect(trimEdgePath("M0 0C50 0 50 100 100 100", end("arrow"), 6).d).toMatch(/^M0 0C/);
  });

  it("leaves a moveto when the heads cover the whole line, and passes unknown commands through", () => {
    expect(trimEdgePath("M0 0L2 0", { arrowStart: "arrow", arrowEnd: "arrow" }, 6).d).toBe("M0 0");
    expect(trimEdgePath("M0 0H100", end("arrow"), 6).d).toBe("M0 0H100");
  });
});
