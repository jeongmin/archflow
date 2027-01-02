import { describe, it, expect } from "vitest";
import type { Rect, Side, Vec2 } from "@archflow/core";
import { countCrossings, pathsOverlap, segmentEntersRect, segments } from "./geometry.js";
import { LANE_GAP, carryPoint, separateLines, type Line, type LineContext } from "./separate.js";

const R = (x: number, y: number, w = 100, h = 60): Rect => ({ x, y, w, h });
const P = (...xy: number[]): Vec2[] => {
  const out: Vec2[] = [];
  for (let i = 0; i < xy.length; i += 2) out.push({ x: xy[i]!, y: xy[i + 1]! });
  return out;
};

/** A line that may move. The sides follow from its first and last segment. */
function free(source: Rect, target: Rect, points: Vec2[], extra: Partial<LineContext> = {}): Line {
  const n = points.length;
  const side = (at: Vec2, next: Vec2): Side =>
    at.y === next.y ? (next.x > at.x ? "right" : "left") : next.y > at.y ? "bottom" : "top";
  return {
    points,
    free: {
      source,
      target,
      sourceSide: side(points[0]!, points[1]!),
      targetSide: side(points[n - 1]!, points[n - 2]!),
      obstacles: [],
      frames: [],
      ...extra,
    },
  };
}
const fixed = (points: Vec2[]): Line => ({ points, free: null });

/** The picture after separation: every line with its final points. */
function paths(lines: readonly Line[]): (readonly Vec2[])[] {
  const moved = separateLines(lines);
  return lines.map((l, i) => moved.get(i) ?? l.points);
}

/** Smallest distance between parallel segments of two lines that run side by side for more than 6px. */
function gapBetween(a: readonly Vec2[], b: readonly Vec2[]): number {
  let min = Infinity;
  for (const [a1, a2] of segments(a)) {
    for (const [b1, b2] of segments(b)) {
      for (const [u, v] of [["x", "y"], ["y", "x"]] as const) {
        if (a1[v] !== a2[v] || b1[v] !== b2[v]) continue;
        const shared = Math.min(Math.max(a1[u], a2[u]), Math.max(b1[u], b2[u])) - Math.max(Math.min(a1[u], a2[u]), Math.min(b1[u], b2[u]));
        if (shared > 6) min = Math.min(min, Math.abs(a1[v] - b1[v]));
      }
    }
  }
  return min;
}

const A = R(0, 0);
const B = R(300, 0);

describe("separateLines: moving lines off each other", () => {
  it("leaves lines alone that keep a lane between them", () => {
    const lines = [free(A, B, P(100, 20, 300, 20)), free(A, B, P(100, 40, 300, 40))];
    expect(separateLines(lines).size).toBe(0);
  });

  it("a request and its response on the same straight line become two parallel lines", () => {
    const lines = [free(A, B, P(100, 30, 300, 30)), free(B, A, P(300, 30, 100, 30))];
    const [first, second] = paths(lines);
    expect(first).toBe(lines[0]!.points);
    expect(gapBetween(first!, second!)).toBe(LANE_GAP);
    // Still straight, and still on the facing borders.
    expect(second).toHaveLength(2);
    expect(second!.map((p) => p.x)).toEqual([300, 100]);
  });

  it("widens a gap that is too narrow to see", () => {
    const [a, b] = paths([free(A, B, P(100, 30, 300, 30)), free(A, B, P(100, 33, 300, 33))]);
    expect(gapBetween(a!, b!)).toBe(LANE_GAP);
  });

  it("parts two lines that share a stretch in the middle only", () => {
    const C = R(0, 200);
    const D = R(300, 200);
    const lines = [
      free(A, D, P(100, 30, 200, 30, 200, 230, 300, 230)),
      free(C, B, P(100, 230, 200, 230, 200, 30, 300, 30)),
    ];
    const [a, b] = paths(lines);
    expect(pathsOverlap(a!, b!)).toBe(false);
    expect(gapBetween(a!, b!)).toBeGreaterThanOrEqual(LANE_GAP);
  });

  it("the nesting of a Z-shaped pair is settled without a crossing, if need be by moving the earlier line too", () => {
    // Both attach close to a corner, so the second line alone has no crossing-free lane.
    const C = R(300, 120);
    const z = P(100, 54, 200, 54, 200, 126, 300, 126);
    const [a, b] = paths([free(A, C, z), free(C, A, [...z].reverse())]);
    expect(gapBetween(a!, b!)).toBeGreaterThanOrEqual(LANE_GAP);
    expect(countCrossings(a!, b!)).toBe(0);
  });

  it("a line gives way to one that had to move into its path", () => {
    // All three turn at x=200. The second moves off the first and would then cross the third, which
    // itself no longer lies on top of anything.
    const lines = [
      free(R(0, 220), R(300, 100), P(100, 250, 200, 250, 200, 130, 300, 130)),
      free(R(0, 290), R(300, 100), P(100, 320, 200, 320, 200, 130, 300, 130)),
      free(R(0, 360), R(300, 250), P(100, 390, 200, 390, 200, 280, 300, 280)),
    ];
    const [a, b, c] = paths(lines);
    expect(countCrossings(a!, b!) + countCrossings(b!, c!) + countCrossings(a!, c!)).toBe(0);
    expect(gapBetween(b!, c!)).toBeGreaterThanOrEqual(LANE_GAP);
  });

  it("goes around a line that may not move, wherever it is in the document", () => {
    const own = free(A, B, P(100, 30, 300, 30));
    const trunk = fixed(P(50, 30, 400, 30));
    for (const lines of [[own, trunk], [trunk, own]]) {
      const moved = separateLines(lines);
      expect([...moved.keys()]).toEqual([lines.indexOf(own)]);
      expect(gapBetween(moved.get(lines.indexOf(own))!, trunk.points)).toBe(LANE_GAP);
    }
  });

  it("two lines that may not move stay on top of each other", () => {
    expect(separateLines([fixed(P(0, 0, 100, 0)), fixed(P(0, 0, 100, 0))]).size).toBe(0);
  });

  it("picks the side without a crossing", () => {
    // The fixed line turns down at x=200: below it, the second line would have to cross it.
    const C = R(300, 0, 100, 60);
    const turning = fixed(P(0, 30, 200, 30, 200, 300));
    const [, own] = paths([turning, free(A, C, P(100, 30, 300, 30))]);
    expect(countCrossings(own!, turning.points)).toBe(0);
    expect(own![0]!.y).toBeLessThan(30);
  });
});

describe("separateLines: what it respects", () => {
  it("does not run through a box to avoid an overlap", () => {
    // Boxes directly above and below the only free stretch: 4px of room on each side.
    const obstacles = [R(150, -40, 100, 66), R(150, 34, 100, 66)];
    const lines = [free(A, B, P(100, 30, 300, 30)), free(A, B, P(100, 30, 300, 30), { obstacles })];
    const [, own] = paths(lines);
    for (const [a, b] of segments(own!)) for (const o of obstacles) expect(segmentEntersRect(a, b, o)).toBe(false);
  });

  it("does not trade the overlap for running along a border", () => {
    // One lane up, the first choice, is exactly the container's top border.
    const frames = [R(-20, 30 - LANE_GAP, 500, 200)];
    const lines = [fixed(P(50, 30, 400, 30)), free(A, B, P(100, 30, 300, 30), { frames })];
    const [, own] = paths(lines);
    expect(own![0]!.y).toBe(30 + LANE_GAP);
  });

  it("many lines between two boxes: all apart, all attached to their sides", () => {
    const lines = Array.from({ length: 7 }, () => free(A, B, P(100, 30, 300, 30)));
    const all = paths(lines);
    for (const [i, p] of all.entries()) {
      expect(p[0]!.x).toBe(100);
      expect(p[p.length - 1]!.x).toBe(300);
      for (const end of [p[0]!, p[p.length - 1]!]) {
        expect(end.y).toBeGreaterThanOrEqual(12);
        expect(end.y).toBeLessThanOrEqual(48);
      }
      for (let j = 0; j < i; j++) expect(gapBetween(p, all[j]!)).toBeGreaterThanOrEqual(LANE_GAP / 2);
    }
  });

  it("does not squeeze the straight piece in front of a box below 6px", () => {
    // A 20px corridor that is taken along its middle: 4px would be left beside the other line.
    const near = R(120, 0);
    const lines = [fixed(P(110, -50, 110, 150)), free(A, near, P(100, 20, 110, 20, 110, 40, 120, 40))];
    const [, own] = paths(lines);
    expect(own![1]!.x - own![0]!.x).toBeGreaterThanOrEqual(6);
    expect(own![own!.length - 1]!.x - own![own!.length - 2]!.x).toBeGreaterThanOrEqual(6);
  });

  it("keeps a full side overlapped rather than leaving it", () => {
    const small = R(0, 0, 100, 20);
    const other = R(300, 0, 100, 20);
    const all = paths(Array.from({ length: 6 }, () => free(small, other, P(100, 10, 300, 10))));
    for (const p of all) for (const q of p) expect(q.y > 0 && q.y < 20).toBe(true);
  });

  it("a U-shaped detour keeps its two legs apart", () => {
    const C = R(140, 0);
    const u = P(50, 60, 50, 100, 190, 100, 190, 60);
    for (const p of paths([free(A, C, u), free(C, A, [...u].reverse())])) {
      expect(p).toHaveLength(4);
      expect(p[1]!.y).toBeGreaterThan(60);
      expect(Math.abs(p[1]!.x - p[2]!.x)).toBeGreaterThan(LANE_GAP);
    }
  });

  it("a line appended at the end does not move the lines before it that it does not touch", () => {
    const far = (y: number): Line => free(R(0, y), R(300, y), P(100, y + 30, 300, y + 30));
    const before = [far(0), far(0), far(200), far(200)];
    const then = paths(before);
    const now = paths([...before, far(200)]);
    expect(now.slice(0, 2)).toEqual(then.slice(0, 2));
    // The ones it does touch keep their place as well: the newcomer gives way.
    expect(now.slice(2, 4)).toEqual(then.slice(2, 4));
  });

  it("is deterministic", () => {
    const lines = Array.from({ length: 5 }, (_, i) => free(A, B, P(100, 20 + i, 300, 20 + i)));
    expect(paths(lines)).toEqual(paths(lines));
  });
});

describe("separateLines: container titles", () => {
  const text = (rect: Rect) => ({ rect, core: rect });
  const [top, bottom] = [R(0, 0), R(0, 200)];
  const straight = free(top, bottom, P(50, 60, 50, 200));

  it("slides a line off a title, without a new bend", () => {
    const moved = separateLines([straight], [text(R(0, 120, 60, 13))]).get(0)!;
    expect(moved).toHaveLength(2);
    expect(moved[0]!.x).toBeGreaterThanOrEqual(60 + 6);
  });

  it("leaves a line alone that only comes near one, or is in the part that may have no text", () => {
    expect(separateLines([straight], [text(R(0, 120, 45, 13))]).size).toBe(0);
    expect(separateLines([straight], [{ rect: R(0, 120, 60, 13), core: R(0, 120, 45, 13) }]).size).toBe(0);
  });

  it("does not cross another line for it, and stays if the whole side is title", () => {
    const neighbor = fixed(P(75, -50, 75, 300));
    expect(separateLines([straight, neighbor], [text(R(0, 120, 200, 13))]).size).toBe(0);
    // The free place on the right is beyond the neighbor, so the line goes to the left.
    const moved = separateLines([straight, neighbor], [text(R(40, 120, 60, 13))]).get(0)!;
    expect(moved[0]!.x).toBeLessThan(40);
  });

  it("moves the branch of a bundled line, not the trunk", () => {
    const target = R(300, 300);
    const points = P(50, 60, 50, 200, 350, 200, 350, 268, 350, 300);
    const other = P(650, 60, 650, 240, 350, 240, 350, 268, 350, 300);
    const branch = { ...free(top, target, P(50, 60, 50, 200, 350, 200, 350, 300)).free!, trunk: 32 };
    const lines = [{ points, free: null, branch }, { points: other, free: null }];
    const moved = separateLines(lines, [text(R(0, 120, 60, 13))]).get(0)!;
    expect(moved[0]!.x).toBeGreaterThanOrEqual(66);
    expect(moved[moved.length - 1]).toEqual({ x: 350, y: 300 });
    expect(moved[moved.length - 2]!.x).toBe(350);
    // Everything the two share is still shared.
    expect(moved[moved.length - 2]!.y).toBeLessThanOrEqual(240);
    // A title on the trunk stays struck.
    expect(separateLines(lines, [text(R(330, 250, 60, 13))]).size).toBe(0);
  });
});

describe("carryPoint", () => {
  const before = P(0, 0, 100, 0, 100, 100);
  it("keeps the share of the segment", () => {
    expect(carryPoint({ x: 50, y: 0 }, before, P(0, 12, 120, 12, 120, 100))).toEqual({ x: 60, y: 12 });
  });
  it("has no answer off the path or when a bend is gone", () => {
    expect(carryPoint({ x: 50, y: 40 }, before, before)).toBeUndefined();
    expect(carryPoint({ x: 50, y: 0 }, before, P(0, 0, 100, 0))).toBeUndefined();
  });
});
