import { describe, it, expect } from "vitest";
import { getSmoothStepPath, getStraightPath, getBezierPath, Position } from "@xyflow/system";
import { roundedOrthogonalPath, type Rect, type RouteInput, type Vec2 } from "@archflow/core";
import {
  route,
  routeOrthogonal,
  routeStraight,
  routeBezier,
  resolveAttachment,
  polylineFromStepPath,
  SIDE_TO_POSITION,
  BORDER_RADIUS,
} from "./route.js";

const R = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

const input = (
  source: Rect,
  target: Rect,
  routing: RouteInput["routing"] = "orthogonal",
  sourceSideHint: RouteInput["sourceSideHint"] = "auto",
  targetSideHint: RouteInput["targetSideHint"] = "auto",
): RouteInput => ({ source, target, routing, sourceSideHint, targetSideHint });

// Representative placements
const LR = input(R(0, 0, 100, 50), R(300, 0, 120, 60)); // left → right
const RL = input(R(300, 0, 100, 50), R(0, 0, 120, 60)); // right → left
const TB = input(R(0, 0, 100, 50), R(0, 300, 120, 60)); // top → bottom
const BT = input(R(0, 300, 100, 50), R(0, 0, 120, 60)); // bottom → top
const DIAG = input(R(0, 0, 100, 50), R(300, 220, 120, 60)); // diagonal (bends occur)
const PINNED = input(R(0, 0, 100, 50), R(300, 220, 120, 60), "orthogonal", "bottom", "top");

describe("RF parity: orthogonal svgPath === a direct getSmoothStepPath call", () => {
  for (const [name, inp] of Object.entries({ LR, RL, TB, BT, DIAG, PINNED })) {
    it(name, () => {
      const out = routeOrthogonal(inp);
      const att = resolveAttachment(inp);
      const [expected] = getSmoothStepPath({
        sourceX: att.sourcePoint.x,
        sourceY: att.sourcePoint.y,
        sourcePosition: SIDE_TO_POSITION[att.sourceSide],
        targetX: att.targetPoint.x,
        targetY: att.targetPoint.y,
        targetPosition: SIDE_TO_POSITION[att.targetSide],
        borderRadius: BORDER_RADIUS,
      });
      expect(out.svgPath).toBe(expected); // Identical character for character
    });
  }
});

describe("RF parity: straight / bezier", () => {
  it("straight === getStraightPath", () => {
    const out = routeStraight(LR);
    const att = resolveAttachment(LR);
    const [expected] = getStraightPath({
      sourceX: att.sourcePoint.x,
      sourceY: att.sourcePoint.y,
      targetX: att.targetPoint.x,
      targetY: att.targetPoint.y,
    });
    expect(out.svgPath).toBe(expected);
  });
  it("bezier === getBezierPath", () => {
    const out = routeBezier(DIAG);
    const att = resolveAttachment(DIAG);
    const [expected] = getBezierPath({
      sourceX: att.sourcePoint.x,
      sourceY: att.sourcePoint.y,
      sourcePosition: SIDE_TO_POSITION[att.sourceSide],
      targetX: att.targetPoint.x,
      targetY: att.targetPoint.y,
      targetPosition: SIDE_TO_POSITION[att.targetSide],
    });
    expect(out.svgPath).toBe(expected);
  });
});

describe("route() mode dispatch", () => {
  it("orthogonal", () => {
    expect(route(input(R(0, 0, 100, 50), R(300, 0, 120, 60), "orthogonal")).svgPath).toBe(
      routeOrthogonal(LR).svgPath,
    );
  });
  it("straight", () => {
    expect(route(input(R(0, 0, 100, 50), R(300, 0, 120, 60), "straight")).svgPath).toBe(
      routeStraight(LR).svgPath,
    );
  });
  it("bezier", () => {
    expect(route(input(R(0, 0, 100, 50), R(300, 220, 120, 60), "bezier")).svgPath).toBe(
      routeBezier(DIAG).svgPath,
    );
  });
});

describe("cornerRadius: which paths the caller may move", () => {
  const far = { source: R(0, 0, 100, 50), target: R(300, 220, 120, 60) };
  it("set for free orthogonal paths, and redrawing them with it keeps the corners", () => {
    for (const obstacles of [[], [R(60, 90, 300, 60)]]) {
      const out = route({ ...input(far.source, far.target, "orthogonal"), obstacles });
      expect(out.cornerRadius).toBeGreaterThan(0);
      expect(polylineFromStepPath(roundedOrthogonalPath(out.points, out.cornerRadius!))).toEqual(
        polylineFromStepPath(out.svgPath),
      );
    }
  });
  it("absent for shapes the user chose", () => {
    const at = (routing: "orthogonal" | "straight" | "bezier", waypoints: Vec2[]) =>
      route({ ...input(far.source, far.target, routing), waypoints }).cornerRadius;
    expect(at("straight", [])).toBeUndefined();
    expect(at("bezier", [])).toBeUndefined();
    expect(at("orthogonal", [{ x: 200, y: 100 }])).toBeUndefined();
  });
});

describe("automatic attachment side selection (sideHint=auto)", () => {
  it("left-right placement → (right, left)", () => {
    const out = routeOrthogonal(LR);
    expect(out.sourceSide).toBe("right");
    expect(out.targetSide).toBe("left");
  });
  it("right-left placement → (left, right)", () => {
    const out = routeOrthogonal(RL);
    expect(out.sourceSide).toBe("left");
    expect(out.targetSide).toBe("right");
  });
  it("top-bottom placement → (bottom, top)", () => {
    const out = routeOrthogonal(TB);
    expect(out.sourceSide).toBe("bottom");
    expect(out.targetSide).toBe("top");
  });
  it("bottom-top placement → (top, bottom)", () => {
    const out = routeOrthogonal(BT);
    expect(out.sourceSide).toBe("top");
    expect(out.targetSide).toBe("bottom");
  });
});

describe("explicit attachment side (sideHint != auto)", () => {
  it("uses the given side as is and attaches at the middle of that side", () => {
    const out = routeOrthogonal(PINNED);
    expect(out.sourceSide).toBe("bottom");
    expect(out.targetSide).toBe("top");
    const att = resolveAttachment(PINNED);
    // Source bottom middle (0..100, 0..50) → (50, 50)
    expect(att.sourcePoint).toEqual({ x: 50, y: 50 });
    // Target top middle (300..420, 220..280) → (360, 220)
    expect(att.targetPoint).toEqual({ x: 360, y: 220 });
  });
  it("mixed: source explicit / target auto", () => {
    const inp = input(R(0, 0, 100, 50), R(300, 0, 120, 60), "orthogonal", "top", "auto");
    const out = routeOrthogonal(inp);
    expect(out.sourceSide).toBe("top");
    expect(out.targetSide).toBe("left"); // The target is still auto → left
  });
});

describe("points / labelAnchor", () => {
  it("first point = source attach point, last point = target attach point", () => {
    const out = routeOrthogonal(DIAG);
    const att = resolveAttachment(DIAG);
    const first = out.points[0];
    const last = out.points[out.points.length - 1];
    expect(first).toEqual(att.sourcePoint);
    expect(last).toEqual(att.targetPoint);
  });
  it("an aligned left-right placement has 2 points, start and end (straight line)", () => {
    // Same height, same y → perfectly horizontal → a 2-point polyline with no bends
    const aligned = input(R(0, 0, 100, 50), R(300, 0, 100, 50));
    const out = routeOrthogonal(aligned);
    expect(out.points).toEqual([
      { x: 100, y: 25 },
      { x: 300, y: 25 },
    ]);
  });
  it("labelAnchor = the getSmoothStepPath center", () => {
    const out = routeOrthogonal(DIAG);
    const att = resolveAttachment(DIAG);
    const [, lx, ly] = getSmoothStepPath({
      sourceX: att.sourcePoint.x,
      sourceY: att.sourcePoint.y,
      sourcePosition: SIDE_TO_POSITION[att.sourceSide],
      targetX: att.targetPoint.x,
      targetY: att.targetPoint.y,
      targetPosition: SIDE_TO_POSITION[att.targetSide],
      borderRadius: BORDER_RADIUS,
    });
    expect(out.labelAnchor).toEqual({ x: lx, y: ly });
  });
  it("all polyline points lie on the corners (Q control points) of the path before rounding", () => {
    const out = routeOrthogonal(DIAG);
    // Orthogonal polyline → adjacent points must share x or y (horizontal/vertical segments)
    for (let i = 1; i < out.points.length; i++) {
      const a = out.points[i - 1]!;
      const b = out.points[i]!;
      const orthogonal = Math.abs(a.x - b.x) < 1e-6 || Math.abs(a.y - b.y) < 1e-6;
      expect(orthogonal).toBe(true);
    }
  });
});

describe("SIDE_TO_POSITION mapping", () => {
  it("core Side → @xyflow Position", () => {
    expect(SIDE_TO_POSITION.top).toBe(Position.Top);
    expect(SIDE_TO_POSITION.right).toBe(Position.Right);
    expect(SIDE_TO_POSITION.bottom).toBe(Position.Bottom);
    expect(SIDE_TO_POSITION.left).toBe(Position.Left);
  });
});

describe("polylineFromStepPath", () => {
  it("straight path → 2 points, start and end", () => {
    expect(polylineFromStepPath("M100 25L120 25L150 25L180 25L200 25")).toEqual([
      { x: 100, y: 25 },
      { x: 200, y: 25 },
    ]);
  });
  it("recovers Q corners as bend points", () => {
    // M(0,0) → corner (20,0) → corner (20,100) → end (120,100)
    const path = "M0 0L14,0Q20,0 20,10L20,90Q20,100 26,100L120 100";
    expect(polylineFromStepPath(path)).toEqual([
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 100 },
      { x: 120, y: 100 },
    ]);
  });
  it("empty or invalid input", () => {
    expect(polylineFromStepPath("")).toEqual([]);
  });
});

describe("golden: svgPath snapshots of representative placements", () => {
  it("orthogonal placements", () => {
    expect({
      LR: routeOrthogonal(LR).svgPath,
      TB: routeOrthogonal(TB).svgPath,
      DIAG: routeOrthogonal(DIAG).svgPath,
      PINNED: routeOrthogonal(PINNED).svgPath,
    }).toMatchInlineSnapshot(`
      {
        "DIAG": "M84.44444444444443 50L84.44444444444443 70L 84.44444444444443,121Q 84.44444444444443,135 98.44444444444443,135L 304.66666666666663,135Q 318.66666666666663,135 318.66666666666663,149L318.66666666666663 200L318.66666666666663 220",
        "LR": "M100 25.806451612903224L120 25.806451612903224L 198.38709677419354,25.806451612903224Q 200,25.806451612903224 200,27.419354838709676L 200,27.419354838709676Q 200,29.032258064516128 201.61290322580646,29.032258064516128L280 29.032258064516128L300 29.032258064516128",
        "PINNED": "M50 50L50 70L 50,121Q 50,135 64,135L 346,135Q 360,135 360,149L360 200L360 220",
        "TB": "M50.81967213114754 50L50.81967213114754 70L 50.81967213114754,170.9016393442623Q 50.81967213114754,175 54.91803278688525,175L 54.91803278688525,175Q 59.016393442622956,175 59.016393442622956,179.0983606557377L59.016393442622956 280L59.016393442622956 300",
      }
    `);
  });
  it("straight / bezier", () => {
    expect({
      straight: routeStraight(LR).svgPath,
      bezier: routeBezier(DIAG).svgPath,
    }).toMatchInlineSnapshot(`
      {
        "bezier": "M84.44444444444443,50 C84.44444444444443,135 318.66666666666663,135 318.66666666666663,220",
        "straight": "M 100,25.806451612903224L 300,29.032258064516128",
      }
    `);
  });
  it("full orthogonal output (points/sides/labelAnchor)", () => {
    expect(routeOrthogonal(DIAG)).toMatchInlineSnapshot(`
      {
        "cornerRadius": 14,
        "labelAnchor": {
          "x": 201.55555555555554,
          "y": 135,
        },
        "points": [
          {
            "x": 84.44444444444443,
            "y": 50,
          },
          {
            "x": 84.44444444444443,
            "y": 135,
          },
          {
            "x": 318.66666666666663,
            "y": 135,
          },
          {
            "x": 318.66666666666663,
            "y": 220,
          },
        ],
        "sourceSide": "bottom",
        "svgPath": "M84.44444444444443 50L84.44444444444443 70L 84.44444444444443,121Q 84.44444444444443,135 98.44444444444443,135L 304.66666666666663,135Q 318.66666666666663,135 318.66666666666663,149L318.66666666666663 200L318.66666666666663 220",
        "targetSide": "top",
      }
    `);
  });
});

describe("via waypoints (R23)", () => {
  const isOrthogonal = (pts: readonly { x: number; y: number }[]): boolean => {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      if (a.x !== b.x && a.y !== b.y) return false;
    }
    return true;
  };
  const contains = (pts: readonly { x: number; y: number }[], p: { x: number; y: number }): boolean =>
    pts.some((q) => q.x === p.x && q.y === p.y);

  it("orthogonal: passes waypoints in order and stays orthogonal in every segment", () => {
    const wps = [{ x: 200, y: 150 }];
    const out = route({ ...DIAG, waypoints: wps });
    expect(contains(out.points, wps[0]!)).toBe(true);
    expect(isOrthogonal(out.points)).toBe(true);
    // Attachment aims at the first/last waypoint: start and end are on each rect's border
    const first = out.points[0]!;
    const last = out.points[out.points.length - 1]!;
    expect(first.x >= 0 && first.x <= 100 && first.y >= 0 && first.y <= 50).toBe(true);
    expect(last.x >= 300 && last.x <= 420 && last.y >= 220 && last.y <= 280).toBe(true);
  });

  it("orthogonal: multiple waypoints are passed in order too", () => {
    const wps = [
      { x: 150, y: 100 },
      { x: 250, y: 180 },
    ];
    const out = route({ ...DIAG, waypoints: wps });
    for (const w of wps) expect(contains(out.points, w)).toBe(true);
    expect(isOrthogonal(out.points)).toBe(true);
    const i0 = out.points.findIndex((p) => p.x === wps[0]!.x && p.y === wps[0]!.y);
    const i1 = out.points.findIndex((p) => p.x === wps[1]!.x && p.y === wps[1]!.y);
    expect(i0).toBeGreaterThan(0);
    expect(i1).toBeGreaterThan(i0);
  });

  it("an orthogonal via svgPath round-trips to points through polylineFromStepPath", () => {
    const out = route({ ...DIAG, waypoints: [{ x: 200, y: 150 }] });
    expect(polylineFromStepPath(out.svgPath)).toEqual(out.points);
  });

  it("with side hints, waypoint paths also start and arrive on the given sides", () => {
    const out = route({ ...PINNED, waypoints: [{ x: 60, y: 150 }] });
    expect(out.sourceSide).toBe("bottom");
    expect(out.targetSide).toBe("top");
    expect(out.points[0]!.y).toBe(50); // bottom side
    expect(out.points[out.points.length - 1]!.y).toBe(220); // top side
  });

  it("straight: connects the waypoints as a polyline", () => {
    const wps = [{ x: 200, y: 400 }];
    const out = route({ ...input(R(0, 0, 100, 50), R(300, 0, 120, 60), "straight"), waypoints: wps });
    expect(contains(out.points, wps[0]!)).toBe(true);
    expect(out.svgPath).toContain("L 200 400");
  });

  it("bezier: ignores waypoints (same as the automatic path)", () => {
    const base = input(R(0, 0, 100, 50), R(300, 0, 120, 60), "bezier");
    const auto = route(base);
    const withWp = route({ ...base, waypoints: [{ x: 200, y: 400 }] });
    expect(withWp.svgPath).toBe(auto.svgPath);
  });

  it("an empty waypoints array is the same as automatic routing", () => {
    expect(route({ ...DIAG, waypoints: [] })).toEqual(route(DIAG));
  });
});

describe("aroundEnds: an end on the corner of a diamond", () => {
  const Q = R(0, 0, 196, 112);
  const around = (target: Rect, from: RouteInput["sourceSideHint"], to: RouteInput["targetSideHint"]) =>
    route({ ...input(Q, target, "orthogonal", from, to), aroundEnds: true });

  it("starts and ends in the middle of the given sides", () => {
    const { points } = around(R(300, 200, 160, 84), "right", "left");
    expect(points[0]).toEqual({ x: 196, y: 56 });
    expect(points.at(-1)).toEqual({ x: 300, y: 242 });
  });

  it("takes one bend where the smoothstep path would double back", () => {
    // 16px below the corner: less than the 20px the smoothstep path wants before it turns.
    const at = { to: R(240, 72, 160, 84) };
    expect(around(at.to, "right", "top").points).toEqual([{ x: 196, y: 56 }, { x: 320, y: 56 }, { x: 320, y: 72 }]);
  });

  it("goes around its own two boxes when a corner points away from the other one", () => {
    const target = R(300, 14, 160, 84);
    const { points } = around(target, "left", "right");
    for (const [a, b] of points.slice(1).map((p, i) => [points[i]!, p] as const)) {
      for (const r of [Q, target]) {
        const enters =
          Math.min(a.x, b.x) < r.x + r.w && Math.max(a.x, b.x) > r.x && Math.min(a.y, b.y) < r.y + r.h && Math.max(a.y, b.y) > r.y;
        expect(enters).toBe(false);
      }
    }
  });
});
