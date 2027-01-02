import { describe, expect, it } from "vitest";
import type { Rect } from "@archflow/core";
import { distanceTo, enters, readsAsForeign, sayTheSame, touches, type Segment } from "./ownership.js";

const r: Rect = { x: 0, y: 0, w: 100, h: 20 };
const across = (y: number): Segment[] => [[{ x: -50, y }, { x: 150, y }]];

describe("whose label it is", () => {
  it("a line touches a label if no background shows between the two", () => {
    expect(touches(across(21), r, 2)).toBe(true);
    expect(touches(across(22), r, 2)).toBe(false);
    // The wider the stroke, the farther out it has to be.
    expect(touches(across(22), r, 4)).toBe(true);
  });

  it("off its line a label belongs to the nearest one, and to none of two that are equally near", () => {
    expect(readsAsForeign(6, 7)).toBe(false);
    expect(readsAsForeign(6, 6)).toBe(true);
    expect(readsAsForeign(6, 2)).toBe(true);
    // On its own line it stays the label of that line, however near another one is.
    expect(readsAsForeign(0, 0)).toBe(false);
  });

  it("only equal texts say the same, no text says nothing", () => {
    expect(sayTheSame("yes", "yes")).toBe(true);
    expect(sayTheSame("yes", "no")).toBe(false);
    expect(sayTheSame(null, null)).toBe(false);
    expect(sayTheSame("", "")).toBe(false);
  });

  it("measures the distance to upright and slanted lines, up to a limit", () => {
    expect(distanceTo(across(50), r)).toBe(30);
    expect(distanceTo(across(50), r, 10)).toBe(10);
    expect(distanceTo([], r)).toBe(Infinity);
    expect(distanceTo([[{ x: 110, y: 20 }, { x: 120, y: 10 }]], r)).toBe(10);
    expect(enters([[{ x: -10, y: -10 }, { x: 50, y: 30 }]], r)).toBe(true);
  });
});
