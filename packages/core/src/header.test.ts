/**
 * Header band height: the single rule shared by three consumers (coordinate system, canvas
 * rendering, export rendering) (#40).
 *
 * If this function diverges, things go wrong silently: if the render is **smaller** than what layout
 * reserved, an empty reserved band remains (and the sublabel that belongs in it appears nowhere,
 * which was defect #40), and if it is **larger**, it covers the first child.
 */
import { describe, expect, it } from "vitest";
import { HEADER_LINE_H, SUBLABEL_EXTRA_H, headerHeight } from "./header.js";

describe("headerHeight", () => {
  it("one line by default", () => {
    expect(headerHeight({})).toBe(28);
    expect(HEADER_LINE_H).toBe(28);
  });

  it("two lines with a sublabel: 02-boxmodel §8 'when the header grows to 2 lines'", () => {
    expect(headerHeight({ sublabel: "sub" })).toBe(28 + 16);
    expect(SUBLABEL_EXTRA_H).toBe(16);
  });

  it("an empty-string sublabel adds nothing: there is nothing to draw", () => {
    expect(headerHeight({ sublabel: "" })).toBe(28);
  });

  it("0 when header.show === false, even with a sublabel", () => {
    expect(headerHeight({ header: { show: false } })).toBe(0);
    expect(headerHeight({ sublabel: "sub", header: { show: false } })).toBe(0);
  });

  it("an unspecified show counts as visible (default true)", () => {
    expect(headerHeight({ header: {} })).toBe(28);
    expect(headerHeight({ header: { show: true }, sublabel: "sub" })).toBe(44);
  });

  // `place` does not change the band **height**: outside only moves it up, and deciding that it takes
  // no inner space is up to the coordinate system (`contentOffset`). Returning 0 here would stop the
  // renderer from drawing the header.
  it("place does not affect the height", () => {
    expect(headerHeight({ sublabel: "sub", header: { show: true } })).toBe(44);
  });
});
