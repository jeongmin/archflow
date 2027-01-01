import { describe, expect, it } from "vitest";
import { borderWidth, boxShadow, dropShadow, ringColor } from "./nodeLook.js";
import { makeNode, makeStyle } from "./testFixtures.js";

const box = (style: Parameters<typeof makeStyle>[0], over: { highlighted?: boolean; isContainer?: boolean } = {}) =>
  makeNode({ id: "n", style: makeStyle(style), ...over });

describe("node look", () => {
  it("shadow: resting by default, raised on `true`, none on `false`", () => {
    expect(boxShadow(box({ shadow: "resting" }))).toBe("0 1px 3px rgba(15,23,42,0.1)");
    expect(boxShadow(box({ shadow: true }))).toBe("0 2px 6px rgba(15,23,42,0.2)");
    expect(boxShadow(box({ shadow: false }))).toBeUndefined();
  });

  it("drop-shadow takes the deviation, which is half the blur radius of box-shadow", () => {
    expect(dropShadow(box({ shadow: "resting" }))).toBe("drop-shadow(0 1px 1.5px rgba(15,23,42,0.1))");
    expect(dropShadow(box({ shadow: false }))).toBeUndefined();
  });

  it("a container casts no shadow, whatever its style says", () => {
    expect(boxShadow(box({ shadow: true }, { isContainer: true }))).toBeUndefined();
  });

  it("highlight: a thicker border and a ring that keeps the shadow", () => {
    const n = box({ shadow: "resting", stroke: "orange", strokeWidth: 1.25 }, { highlighted: true });
    expect(borderWidth(n)).toBe(2.75);
    expect(boxShadow(n)).toBe(
      "0 0 0 3px color-mix(in srgb, orange 33%, transparent), 0 1px 3px rgba(15,23,42,0.1)",
    );
  });

  it("the ring of a box without an outline (a band) is still visible", () => {
    const band = { stroke: "transparent", textColor: "#55617a", shadow: false } as const;
    expect(ringColor(box(band))).toBe("#55617a");
    expect(boxShadow(box(band, { highlighted: true, isContainer: true }))).toContain("#55617a");
  });
});
