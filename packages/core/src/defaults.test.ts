/**
 * Pins the layout defaults.
 *
 * ## Why this test is separate
 *
 * When `padding` was raised from 16 → 24 on 2026-09-17, **31 tests failed at once.** All of them had
 * hardcoded coordinates on top of the defaults, and none of the policies they were meant to verify
 * was broken. Two things were done then:
 *
 * 1. Those tests were changed to use **explicit values** instead of the defaults
 *    (`layout(model, { padding: 16 })`).
 * 2. The defaults themselves are pinned **in this one place**.
 *
 * So the next time someone touches a default, only this file fails. 31 failures and 1 failure are
 * signals of different quality: the former makes you ask "what broke?", the latter "was this change
 * intended?".
 *
 * ## Rationale for the values
 *
 * User report: *"the components are too close together and the rendered result feels unbalanced and
 * cramped overall"*. Measurement pinpointed the source: cards were 160×84 while the padding inside
 * containers was 16. The detailed rationale is in the table at [[constants]] `DEFAULTS.layout`.
 */
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "./constants.js";

describe("DEFAULTS.layout: layout defaults", () => {
  it("the four values are as intended", () => {
    expect(DEFAULTS.layout).toEqual({
      direction: "RIGHT",
      nodeSpacing: 64,
      layerSpacing: 104,
      gap: 32,
      padding: 24,
    });
  });

  /**
   * The ratios create the hierarchy. Raising only one makes groups look scattered. Raise only
   * `padding`, for example, and containers get looser than the space between children, which blurs
   * "what belongs together".
   */
  it("the hierarchy holds: layer > node > child gap > padding", () => {
    // Every field of `LayoutDef` is optional, and `padding` also accepts an object form. The test above
    // already pins the shape of the values, so just check once that they are numbers and compare sizes.
    const num = (v: unknown, key: string): number => {
      expect(typeof v, key).toBe("number");
      return v as number;
    };
    const { layerSpacing, nodeSpacing, gap, padding } = DEFAULTS.layout;
    expect(num(layerSpacing, "layerSpacing")).toBeGreaterThan(num(nodeSpacing, "nodeSpacing"));
    expect(num(nodeSpacing, "nodeSpacing")).toBeGreaterThan(num(gap, "gap"));
    expect(num(gap, "gap")).toBeGreaterThan(num(padding, "padding"));
  });

  it("all are multiples of 8: they fit the grid and produce no half pixels", () => {
    for (const [k, v] of Object.entries(DEFAULTS.layout)) {
      if (typeof v === "number") expect(v % 8, k).toBe(0);
    }
  });
});
