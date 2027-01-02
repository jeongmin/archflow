import { describe, expect, it } from "vitest";
import { bodyPath, cylinderCapRadius, cylinderOutlinePath, cylinderPath, diamondPath, outlinePath } from "./shape.js";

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

describe("diamondPath", () => {
  const box = { x: 0, y: 0, w: 196, h: 112 };
  /** The middle of each rounded corner: a quadratic curve passes halfway between its point and its ends. */
  const corners = (d: string): [number, number][] =>
    [...d.matchAll(/([-\d.]+) ([-\d.]+)Q([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)/g)].map((m) => {
      const [x0, y0, x1, y1, x2, y2] = m.slice(1).map(Number) as [number, number, number, number, number, number];
      return [(x0 + 2 * x1 + x2) / 4, (y0 + 2 * y1 + y2) / 4];
    });
  const near = (got: [number, number][], want: [number, number][]): void => {
    expect(got).toHaveLength(4);
    got.forEach((p, i) => p.forEach((v, k) => expect(Math.abs(v - want[i]![k]!)).toBeLessThan(0.02)));
  };

  it("touches the middle of each side of the box, where arrowheads end", () => {
    near(corners(diamondPath(box)), [[98, 0], [196, 56], [98, 112], [0, 56]]);
    near(corners(diamondPath({ x: 10, y: 20, w: 60, h: 60 })), [[40, 20], [70, 50], [40, 80], [10, 50]]);
  });

  it("`outset` moves the sides out evenly", () => {
    /** Distance of the upper right side from the center. */
    const side = (d: string): number => {
      const [, x1, y1, x2, y2] = /Q\S+ \S+ (\S+) ([^L]+)L(\S+) ([^Q]+)Q/.exec(d)!.map(Number) as number[];
      return Math.abs((x2! - x1!) * (y1! - 56) - (x1! - 98) * (y2! - y1!)) / Math.hypot(x2! - x1!, y2! - y1!);
    };
    const at = side(diamondPath(box));
    expect(side(diamondPath(box, 3))).toBeCloseTo(at + 3, 1);
    expect(side(diamondPath(box, -2))).toBeCloseTo(at - 2, 1);
  });

  it("is the body and the outline of the shape, and a rectangle has neither", () => {
    expect(bodyPath("diamond", box)).toBe(diamondPath(box));
    expect(outlinePath("diamond", box, 3)).toBe(diamondPath(box, 3));
    expect(bodyPath("rect", box)).toBeNull();
    expect(bodyPath("cylinder", box)).toBe(cylinderPath(box));
    expect(outlinePath("cylinder", box)).toBe(cylinderOutlinePath(box));
  });
});
