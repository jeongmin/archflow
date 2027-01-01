import { describe, expect, it } from "vitest";
import { cylinderCapRadius, cylinderOutlinePath, cylinderPath } from "./shape.js";

describe("cylinderCapRadius", () => {
  it("is shallow at the default size and keeps its proportions when the box grows", () => {
    expect(cylinderCapRadius(160, 84)).toBeCloseTo(9.24);
    expect(cylinderCapRadius(300, 220)).toBeCloseTo(18);
  });
  it("leaves room for the label in a low box and does not go flat in a narrow one", () => {
    expect(cylinderCapRadius(240, 60)).toBeCloseTo(6.6);
    expect(cylinderCapRadius(60, 170)).toBe(6);
    // Cap and bottom curve together never take more than a third of the height.
    for (const h of [1, 20, 60, 400]) expect(cylinderCapRadius(1000, h) * 3).toBeLessThanOrEqual(h / 3);
  });
});

describe("cylinder paths", () => {
  const box = { x: 10, y: 20, w: 200, h: 100 }; // cap radius 11

  it("sides run on the rect edges, and the curves start one cap radius inside top and bottom", () => {
    expect(cylinderOutlinePath(box)).toBe("M10 31A100 11 0 0 1 210 31V109A100 11 0 0 1 10 109Z");
  });
  it("the body adds the front rim of the cap to the same silhouette", () => {
    expect(cylinderPath(box)).toBe(`${cylinderOutlinePath(box)}M210 31A100 11 0 0 1 10 31`);
  });
  it("outset moves every side by the same distance", () => {
    // Top apex = 31 - 14 = 17, three above the rect.
    expect(cylinderOutlinePath(box, 3)).toBe("M7 31A103 14 0 0 1 213 31V109A103 14 0 0 1 7 109Z");
  });
});
