import { describe, it, expect } from "vitest";
import { getSmoothStepPath, getStraightPath, getBezierPath, Position } from "@xyflow/system";
import type { Rect, RouteInput } from "@archflow/core";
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

// 대표 배치들
const LR = input(R(0, 0, 100, 50), R(300, 0, 120, 60)); // 좌→우
const RL = input(R(300, 0, 100, 50), R(0, 0, 120, 60)); // 우→좌
const TB = input(R(0, 0, 100, 50), R(0, 300, 120, 60)); // 상→하
const BT = input(R(0, 300, 100, 50), R(0, 0, 120, 60)); // 하→상
const DIAG = input(R(0, 0, 100, 50), R(300, 220, 120, 60)); // 대각(꺾임 발생)
const PINNED = input(R(0, 0, 100, 50), R(300, 220, 120, 60), "orthogonal", "bottom", "top");

describe("RF 패리티 — orthogonal svgPath === getSmoothStepPath 직접 호출", () => {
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
      expect(out.svgPath).toBe(expected); // 문자 단위 동일
    });
  }
});

describe("RF 패리티 — straight / bezier", () => {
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

describe("route() 모드 분기", () => {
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

describe("부착 변 자동 선택 (sideHint=auto)", () => {
  it("좌우 배치 → (right, left)", () => {
    const out = routeOrthogonal(LR);
    expect(out.sourceSide).toBe("right");
    expect(out.targetSide).toBe("left");
  });
  it("우좌 배치 → (left, right)", () => {
    const out = routeOrthogonal(RL);
    expect(out.sourceSide).toBe("left");
    expect(out.targetSide).toBe("right");
  });
  it("상하 배치 → (bottom, top)", () => {
    const out = routeOrthogonal(TB);
    expect(out.sourceSide).toBe("bottom");
    expect(out.targetSide).toBe("top");
  });
  it("하상 배치 → (top, bottom)", () => {
    const out = routeOrthogonal(BT);
    expect(out.sourceSide).toBe("top");
    expect(out.targetSide).toBe("bottom");
  });
});

describe("부착 변 지정 (sideHint != auto)", () => {
  it("지정한 변을 그대로 사용하고 해당 변 중앙에 부착", () => {
    const out = routeOrthogonal(PINNED);
    expect(out.sourceSide).toBe("bottom");
    expect(out.targetSide).toBe("top");
    const att = resolveAttachment(PINNED);
    // source 하단 중앙 (0..100, 0..50) → (50, 50)
    expect(att.sourcePoint).toEqual({ x: 50, y: 50 });
    // target 상단 중앙 (300..420, 220..280) → (360, 220)
    expect(att.targetPoint).toEqual({ x: 360, y: 220 });
  });
  it("mixed: source 지정 / target auto", () => {
    const inp = input(R(0, 0, 100, 50), R(300, 0, 120, 60), "orthogonal", "top", "auto");
    const out = routeOrthogonal(inp);
    expect(out.sourceSide).toBe("top");
    expect(out.targetSide).toBe("left"); // target 은 여전히 auto → 좌측
  });
});

describe("points / labelAnchor", () => {
  it("첫 점 = source 부착점, 끝 점 = target 부착점", () => {
    const out = routeOrthogonal(DIAG);
    const att = resolveAttachment(DIAG);
    const first = out.points[0];
    const last = out.points[out.points.length - 1];
    expect(first).toEqual(att.sourcePoint);
    expect(last).toEqual(att.targetPoint);
  });
  it("정렬된 좌우 배치는 시작·끝 2점(직선)", () => {
    // 동일 높이·동일 y → 완전 수평 → 꺾임 없는 2점 폴리라인
    const aligned = input(R(0, 0, 100, 50), R(300, 0, 100, 50));
    const out = routeOrthogonal(aligned);
    expect(out.points).toEqual([
      { x: 100, y: 25 },
      { x: 300, y: 25 },
    ]);
  });
  it("labelAnchor = getSmoothStepPath 중앙", () => {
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
  it("모든 폴리라인 점은 라운딩 전 path 모서리(Q 제어점) 위에 있다", () => {
    const out = routeOrthogonal(DIAG);
    // 직교 폴리라인 → 인접 점은 x 또는 y 가 같아야(수평/수직 세그먼트)
    for (let i = 1; i < out.points.length; i++) {
      const a = out.points[i - 1]!;
      const b = out.points[i]!;
      const orthogonal = Math.abs(a.x - b.x) < 1e-6 || Math.abs(a.y - b.y) < 1e-6;
      expect(orthogonal).toBe(true);
    }
  });
});

describe("SIDE_TO_POSITION 매핑", () => {
  it("core Side → @xyflow Position", () => {
    expect(SIDE_TO_POSITION.top).toBe(Position.Top);
    expect(SIDE_TO_POSITION.right).toBe(Position.Right);
    expect(SIDE_TO_POSITION.bottom).toBe(Position.Bottom);
    expect(SIDE_TO_POSITION.left).toBe(Position.Left);
  });
});

describe("polylineFromStepPath", () => {
  it("직선(straight) path → 시작·끝 2점", () => {
    expect(polylineFromStepPath("M100 25L120 25L150 25L180 25L200 25")).toEqual([
      { x: 100, y: 25 },
      { x: 200, y: 25 },
    ]);
  });
  it("Q 모서리를 꺾은점으로 복원", () => {
    // M(0,0) → 모서리(20,0) → 모서리(20,100) → 끝(120,100)
    const path = "M0 0L14,0Q20,0 20,10L20,90Q20,100 26,100L120 100";
    expect(polylineFromStepPath(path)).toEqual([
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 100 },
      { x: 120, y: 100 },
    ]);
  });
  it("빈/무효 입력", () => {
    expect(polylineFromStepPath("")).toEqual([]);
  });
});

describe("골든 — 대표 배치 svgPath 스냅샷", () => {
  it("orthogonal 배치들", () => {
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
  it("orthogonal 전체 출력 (points/sides/labelAnchor)", () => {
    expect(routeOrthogonal(DIAG)).toMatchInlineSnapshot(`
      {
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

describe("waypoint 경유 (R23)", () => {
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

  it("orthogonal: 경유점을 순서대로 지나고 전 구간 직교를 유지한다", () => {
    const wps = [{ x: 200, y: 150 }];
    const out = route({ ...DIAG, waypoints: wps });
    expect(contains(out.points, wps[0]!)).toBe(true);
    expect(isOrthogonal(out.points)).toBe(true);
    // 부착은 첫/마지막 경유점을 겨냥 — 시작·끝은 각 rect 테두리 위
    const first = out.points[0]!;
    const last = out.points[out.points.length - 1]!;
    expect(first.x >= 0 && first.x <= 100 && first.y >= 0 && first.y <= 50).toBe(true);
    expect(last.x >= 300 && last.x <= 420 && last.y >= 220 && last.y <= 280).toBe(true);
  });

  it("orthogonal: 다중 경유점도 순서대로 통과한다", () => {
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

  it("orthogonal via svgPath 는 polylineFromStepPath 로 points 와 왕복된다", () => {
    const out = route({ ...DIAG, waypoints: [{ x: 200, y: 150 }] });
    expect(polylineFromStepPath(out.svgPath)).toEqual(out.points);
  });

  it("변 힌트가 있으면 waypoint 경로도 지정 변에서 출발/도착한다", () => {
    const out = route({ ...PINNED, waypoints: [{ x: 60, y: 150 }] });
    expect(out.sourceSide).toBe("bottom");
    expect(out.targetSide).toBe("top");
    expect(out.points[0]!.y).toBe(50); // bottom 변
    expect(out.points[out.points.length - 1]!.y).toBe(220); // top 변
  });

  it("straight: 경유점 폴리라인으로 잇는다", () => {
    const wps = [{ x: 200, y: 400 }];
    const out = route({ ...input(R(0, 0, 100, 50), R(300, 0, 120, 60), "straight"), waypoints: wps });
    expect(contains(out.points, wps[0]!)).toBe(true);
    expect(out.svgPath).toContain("L 200 400");
  });

  it("bezier: waypoint 를 무시한다(자동 경로와 동일)", () => {
    const base = input(R(0, 0, 100, 50), R(300, 0, 120, 60), "bezier");
    const auto = route(base);
    const withWp = route({ ...base, waypoints: [{ x: 200, y: 400 }] });
    expect(withWp.svgPath).toBe(auto.svgPath);
  });

  it("빈 waypoints 배열은 자동 라우팅과 동일하다", () => {
    expect(route({ ...DIAG, waypoints: [] })).toEqual(route(DIAG));
  });
});
