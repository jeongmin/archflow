/**
 * Obstacle avoidance routing ([[avoid]]): geometry units and properties.
 *
 * Three properties are the contract: **an avoidance path runs through no obstacle**, **every segment
 * is axis parallel**, and **the start and end are the attach points as is**. The shape of the path
 * itself (which way it goes around) is not pinned: tuning the cost constants may legitimately
 * change it, and what should fail then is a test that pins the constants, not the properties.
 */
import { describe, expect, it } from "vitest";
import type { Rect, Vec2 } from "@archflow/core";
import {
  AVOID_MARGIN,
  inflate,
  leavesCleanly,
  orthogonalAvoidPath,
  pathClear,
  segmentHitsRect,
} from "./avoid.js";
import { route, routeOrthogonal } from "./route.js";

const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

/** Property check helper: orthogonality, endpoints and no run-through at once. */
function expectAvoidProperties(points: Vec2[], start: Vec2, end: Vec2, obstacles: Rect[]): void {
  expect(points[0]).toEqual(start);
  expect(points[points.length - 1]).toEqual(end);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    expect(a.x === b.x || a.y === b.y, `segment ${i} is orthogonal`).toBe(true);
  }
  expect(pathClear(points, obstacles), "runs through nothing").toBe(true);
}

describe("segmentHitsRect: open interior penetration test", () => {
  const r = rect(10, 10, 20, 20);
  it("a horizontal or vertical segment passing through the interior runs through", () => {
    expect(segmentHitsRect({ x: 0, y: 20 }, { x: 40, y: 20 }, r)).toBe(true);
    expect(segmentHitsRect({ x: 20, y: 0 }, { x: 20, y: 40 }, r)).toBe(true);
  });
  it("a segment following the boundary only grazes and does not run through", () => {
    expect(segmentHitsRect({ x: 0, y: 10 }, { x: 40, y: 10 }, r)).toBe(false);
    expect(segmentHitsRect({ x: 30, y: 0 }, { x: 30, y: 40 }, r)).toBe(false);
  });
  it("a segment ending outside the rect is irrelevant", () => {
    expect(segmentHitsRect({ x: 0, y: 20 }, { x: 5, y: 20 }, r)).toBe(false);
  });
  it("a segment ending inside also runs through", () => {
    expect(segmentHitsRect({ x: 0, y: 20 }, { x: 20, y: 20 }, r)).toBe(true);
  });
});

describe("inflate / pathClear", () => {
  it("inflate grows the rect equally on all sides", () => {
    expect(inflate(rect(10, 10, 20, 20), 5)).toEqual(rect(5, 5, 30, 30));
  });
  it("pathClear is false if any one segment runs through", () => {
    const obs = [rect(50, 0, 20, 100)];
    expect(pathClear([{ x: 0, y: 50 }, { x: 100, y: 50 }], obs)).toBe(false);
    expect(pathClear([{ x: 0, y: 50 }, { x: 0, y: 120 }, { x: 100, y: 120 }], obs)).toBe(true);
  });
});

describe("orthogonalAvoidPath: properties", () => {
  it("goes over or under when an obstacle blocks the straight head-on connection", () => {
    const start = { x: 100, y: 150 };
    const end = { x: 400, y: 150 };
    const obstacles = [rect(200, 0, 100, 300)];
    const out = orthogonalAvoidPath({ start, startSide: "right", end, endSide: "left", obstacles });
    expect(out).not.toBeNull();
    expectAvoidProperties(out!, start, end, obstacles);
  });

  it("goes straight without obstacles: no detour coordinates are invented", () => {
    const start = { x: 100, y: 150 };
    const end = { x: 400, y: 150 };
    const out = orthogonalAvoidPath({ start, startSide: "right", end, endSide: "left", obstacles: [] });
    expect(out).toEqual([start, end]);
  });

  it("keeps the properties with multiple staggered obstacles", () => {
    const start = { x: 0, y: 50 };
    const end = { x: 500, y: 250 };
    const obstacles = [rect(100, 0, 60, 200), rect(250, 100, 60, 300), rect(400, 0, 60, 220)];
    const out = orthogonalAvoidPath({ start, startSide: "right", end, endSide: "left", obstacles });
    expect(out).not.toBeNull();
    expectAvoidProperties(out!, start, end, obstacles);
  });

  it("returns null when fully enclosed: the fallback is the caller's job", () => {
    const start = { x: 100, y: 100 };
    const end = { x: 500, y: 100 };
    // A wall surrounding start on all sides (thick enough to include the exit point)
    const walls = [
      rect(0, 0, 300, 40),
      rect(0, 160, 300, 40),
      rect(200, 0, 40, 200),
      rect(-40, 0, 40, 200),
    ];
    const out = orthogonalAvoidPath({ start, startSide: "right", end, endSide: "left", obstacles: walls });
    expect(out).toBeNull();
  });

  it("avoids an adjacent neighbor that swallows the exit point by shrinking inflation (packed row sibling)", () => {
    // The measured pattern where the arrival exit point (12px below end = y 62) is inside the neighbor's
    // **inflated** rect (top 66−12 = 54) but outside the original (top 66) (all 5 remaining
    // run-throughs in the AWS document were this: child spacing larger than the exit distance but
    // smaller than the sum of inflations). start is **below** the neighbor, so excluding the neighbor
    // makes the entry segment run straight through it: this test catches the exclude-entirely
    // regression (mutant).
    const start = { x: 0, y: 300 };
    const end = { x: 300, y: 50 }; // Arrival attach point (bottom side), exit point (300, 62)
    const sibling = rect(100, 66, 300, 100); // 16px from end: outside the original, inside the inflation
    const out = orthogonalAvoidPath({ start, startSide: "right", end, endSide: "bottom", obstacles: [sibling] });
    expect(out).not.toBeNull();
    expectAvoidProperties(out!, start, end, [sibling]);
  });

  it("gives up only the neighbor whose **original** rect holds the exit point: better than not arriving", () => {
    // A pathological placement with spacing (10) < exit distance (12): halving only shrinks the
    // inflation, so penetrating the original cannot be rescued. That neighbor drops out of the obstacles
    // (grazing allowed) and a path still comes out. This extends the fallback principle that not drawing
    // the line at all is the worst outcome.
    const start = { x: 0, y: 300 };
    const end = { x: 300, y: 50 };
    const sibling = rect(100, 60, 300, 100); // 10px from end: the exit point (300,62) is inside the original
    const out = orthogonalAvoidPath({ start, startSide: "right", end, endSide: "bottom", obstacles: [sibling] });
    expect(out).not.toBeNull(); // A path must come out (running through the sibling is allowed)
  });

  it("the first and last segments leave and enter perpendicular to the attachment side", () => {
    // Pins only the **direction**, not coordinates: the exit point (start+MARGIN) may be absorbed into
    // the next point by collinear merging, and rightly so (continuing in the same direction right after
    // exiting makes the midpoint redundant).
    const start = { x: 100, y: 150 };
    const end = { x: 400, y: 150 };
    const obstacles = [rect(200, 0, 100, 300)];
    const out = orthogonalAvoidPath({ start, startSide: "right", end, endSide: "left", obstacles })!;
    const first = out[1]!;
    const last = out[out.length - 2]!;
    expect(first.y).toBe(start.y); // right exit = horizontal
    expect(first.x).toBeGreaterThanOrEqual(start.x + AVOID_MARGIN); // Normal direction, minimum margin
    expect(last.y).toBe(end.y); // left entry = horizontal
    expect(last.x).toBeLessThanOrEqual(end.x - AVOID_MARGIN);
  });
});

describe("routeOrthogonal × obstacles: integration contract", () => {
  const src = rect(0, 100, 100, 100);
  const tgt = rect(500, 100, 100, 100);
  const base = routeOrthogonal({
    source: src,
    target: tgt,
    sourceSideHint: "auto",
    targetSideHint: "auto",
    routing: "orthogonal",
  });

  it("omitting obstacles is literally identical to before (R9 non-breaking)", () => {
    const withEmpty = routeOrthogonal({
      source: src,
      target: tgt,
      sourceSideHint: "auto",
      targetSideHint: "auto",
      routing: "orthogonal",
      obstacles: [],
    });
    expect(withEmpty).toEqual(base);
  });

  it("a clean path stays as is even with obstacles: looks are preserved", () => {
    const out = routeOrthogonal({
      source: src,
      target: tgt,
      sourceSideHint: "auto",
      targetSideHint: "auto",
      routing: "orthogonal",
      obstacles: [rect(200, 400, 100, 100)], // Outside the path
    });
    expect(out).toEqual(base);
  });

  it("a blocked path detours, and the detour runs through nothing", () => {
    const wall = rect(250, 0, 60, 400);
    const out = routeOrthogonal({
      source: src,
      target: tgt,
      sourceSideHint: "auto",
      targetSideHint: "auto",
      routing: "orthogonal",
      obstacles: [wall],
    });
    expect(out.svgPath).not.toBe(base.svgPath);
    expect(pathClear(out.points, [wall])).toBe(true);
    // The attach points (on the border) are kept regardless of avoidance: mid-height of the facing sides
    expect(out.points[0]).toEqual(base.points[0]);
    expect(out.points[out.points.length - 1]).toEqual(base.points[base.points.length - 1]);
  });

  it("a head-on aligned straight line is also checked: regression where an early return skipped it", () => {
    // The case where the two sides line up exactly (measured: internet→igw ran through sec-tools via
    // the straight-line branch).
    const alignedTgt = rect(500, 100, 100, 100); // Same y as src: center aligned
    const wall = rect(250, 50, 60, 200);
    const out = routeOrthogonal({
      source: src,
      target: alignedTgt,
      sourceSideHint: "auto",
      targetSideHint: "auto",
      routing: "orthogonal",
      obstacles: [wall],
    });
    expect(pathClear(out.points, [wall])).toBe(true);
    expect(out.points.length).toBeGreaterThan(2); // A detour, not a straight line
  });

  it("falls back to the old path when avoidance is impossible: a vanishing line is the worst outcome", () => {
    const walls = [
      rect(-50, 40, 300, 40), // Above src
      rect(-50, 220, 300, 40), // Below src
      rect(150, 40, 40, 220), // Right of src
      rect(-90, 40, 40, 220), // Left of src
    ];
    const out = routeOrthogonal({
      source: src,
      target: tgt,
      sourceSideHint: "auto",
      targetSideHint: "auto",
      routing: "orthogonal",
      obstacles: walls,
    });
    expect(out.svgPath).toBe(base.svgPath); // Drawn even if it runs through
  });

  it("avoidance does not intervene when there are waypoints: the manual path takes precedence", () => {
    // The waypoints branch belongs to the dispatcher route() (scene and CLI inject route too). Calling
    // routeOrthogonal directly knows nothing of waypoints, so this contract is verified at route level.
    const wall = rect(250, 0, 60, 400);
    const wp = [{ x: 280, y: 150 }]; // Manual waypoints that deliberately go through the inside of the wall
    const withObs = route({
      source: src,
      target: tgt,
      sourceSideHint: "auto",
      targetSideHint: "auto",
      routing: "orthogonal",
      waypoints: wp,
      obstacles: [wall],
    });
    const withoutObs = route({
      source: src,
      target: tgt,
      sourceSideHint: "auto",
      targetSideHint: "auto",
      routing: "orthogonal",
      waypoints: wp,
    });
    expect(withObs).toEqual(withoutObs);
  });
});

describe("leavesCleanly: does the path leave its own box cleanly", () => {
  const src = rect(0, 100, 100, 50);
  const tgt = rect(300, 0, 100, 50);
  it("true when it goes out and comes in from outside", () => {
    const pts = [{ x: 100, y: 125 }, { x: 350, y: 125 }, { x: 350, y: 50 }];
    expect(leavesCleanly(pts, src, "right", tgt, "bottom")).toBe(true);
  });
  it("false when it leaves the top side and runs along the top side", () => {
    const pts = [{ x: 50, y: 100 }, { x: 350, y: 100 }, { x: 350, y: 50 }];
    expect(leavesCleanly(pts, src, "top", tgt, "bottom")).toBe(false);
  });
  it("false when it leaves the top side and goes down into the box", () => {
    const pts = [{ x: 50, y: 100 }, { x: 50, y: 170 }, { x: 350, y: 170 }, { x: 350, y: 50 }];
    expect(leavesCleanly(pts, src, "top", tgt, "bottom")).toBe(false);
  });
  it("false when it pierces the target box and reaches the opposite side", () => {
    const pts = [{ x: 100, y: 125 }, { x: 350, y: 125 }, { x: 350, y: 0 }];
    expect(leavesCleanly(pts, src, "right", tgt, "top")).toBe(false);
  });
});

describe("routeOrthogonal: searches again when an avoidance path sticks to or pierces its own box", () => {
  // The LiteLLM(dev) → Bedrock placement in the onboarding document. A neighbor sits just above the
  // top side (36px), and the inflated bottom side of the upper-right container is at the **same
  // height** (408) as the start box's top side, so a path that returns from the exit point and runs
  // along the top side looks cheapest.
  const source = rect(312, 408, 160, 84);
  const target = rect(824, 24, 160, 84);
  const obstacles = [rect(312, 288, 168, 84), rect(560, 24, 208, 372)];
  const go = (sourceSideHint: "auto" | "top") =>
    routeOrthogonal({ source, target, sourceSideHint, targetSideHint: "auto", routing: "orthogonal", obstacles });

  it("with auto it leaves from the less blocked side and bends only once", () => {
    const out = go("auto");
    expect(out.sourceSide).toBe("right");
    expect(out.points).toHaveLength(3);
    expect(pathClear(out.points, obstacles)).toBe(true);
    expect(leavesCleanly(out.points, source, out.sourceSide, target, out.targetSide)).toBe(true);
  });

  it("keeps the side the user chose but does not stick to the border", () => {
    const out = go("top");
    expect(out.sourceSide).toBe("top");
    expect(pathClear(out.points, obstacles)).toBe(true);
    expect(leavesCleanly(out.points, source, "top", target, out.targetSide)).toBe(true);
  });

  it("leaves by another side instead of piercing a tight neighbor (spacing < exit distance)", () => {
    // 8px from the neighbor above: the exit point is inside it, so the search gives it up and runs through.
    const s = rect(0, 100, 100, 60);
    const above = rect(0, 32, 100, 60);
    const t = rect(60, -300, 100, 60);
    const out = routeOrthogonal({
      source: s,
      target: t,
      sourceSideHint: "auto",
      targetSideHint: "auto",
      routing: "orthogonal",
      obstacles: [above],
    });
    expect(pathClear(out.points, [above])).toBe(true);
  });
});
