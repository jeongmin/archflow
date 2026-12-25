/**
 * 장애물 회피 라우팅([[avoid]]) — 기하 단위 + 성질.
 *
 * 성질 셋이 계약이다: **회피 경로는 장애물을 관통하지 않고**, **모든 세그먼트가 축 평행**이며,
 * **시작·끝이 부착점 그대로**다. 경로 모양 자체(어느 쪽으로 도는가)는 고정하지 않는다 —
 * 비용 상수를 조정하면 합법적으로 바뀔 수 있고, 그때 울어야 하는 것은 성질이 아니라 상수를
 * 고정한 테스트다.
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

/** 성질 검증 헬퍼 — 직교성·끝점·관통 없음을 한꺼번에. */
function expectAvoidProperties(points: Vec2[], start: Vec2, end: Vec2, obstacles: Rect[]): void {
  expect(points[0]).toEqual(start);
  expect(points[points.length - 1]).toEqual(end);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    expect(a.x === b.x || a.y === b.y, `세그먼트 ${i} 직교`).toBe(true);
  }
  expect(pathClear(points, obstacles), "관통 없음").toBe(true);
}

describe("segmentHitsRect — 열린 내부 관통 판정", () => {
  const r = rect(10, 10, 20, 20);
  it("내부를 지나는 수평/수직 세그먼트는 관통", () => {
    expect(segmentHitsRect({ x: 0, y: 20 }, { x: 40, y: 20 }, r)).toBe(true);
    expect(segmentHitsRect({ x: 20, y: 0 }, { x: 20, y: 40 }, r)).toBe(true);
  });
  it("경계 위를 따라가는 세그먼트는 스침 — 관통 아님", () => {
    expect(segmentHitsRect({ x: 0, y: 10 }, { x: 40, y: 10 }, r)).toBe(false);
    expect(segmentHitsRect({ x: 30, y: 0 }, { x: 30, y: 40 }, r)).toBe(false);
  });
  it("rect 밖에서 끝나는 세그먼트는 무관", () => {
    expect(segmentHitsRect({ x: 0, y: 20 }, { x: 5, y: 20 }, r)).toBe(false);
  });
  it("내부에서 끝나는 세그먼트도 관통", () => {
    expect(segmentHitsRect({ x: 0, y: 20 }, { x: 20, y: 20 }, r)).toBe(true);
  });
});

describe("inflate / pathClear", () => {
  it("inflate 는 사방 균등 부풀림", () => {
    expect(inflate(rect(10, 10, 20, 20), 5)).toEqual(rect(5, 5, 30, 30));
  });
  it("pathClear 는 어느 한 세그먼트라도 관통이면 false", () => {
    const obs = [rect(50, 0, 20, 100)];
    expect(pathClear([{ x: 0, y: 50 }, { x: 100, y: 50 }], obs)).toBe(false);
    expect(pathClear([{ x: 0, y: 50 }, { x: 0, y: 120 }, { x: 100, y: 120 }], obs)).toBe(true);
  });
});

describe("orthogonalAvoidPath — 성질", () => {
  it("정면 직결을 장애물이 막으면 위나 아래로 돈다", () => {
    const start = { x: 100, y: 150 };
    const end = { x: 400, y: 150 };
    const obstacles = [rect(200, 0, 100, 300)];
    const out = orthogonalAvoidPath({ start, startSide: "right", end, endSide: "left", obstacles });
    expect(out).not.toBeNull();
    expectAvoidProperties(out!, start, end, obstacles);
  });

  it("장애물이 없으면 곧게 간다 — 우회 좌표를 만들어내지 않는다", () => {
    const start = { x: 100, y: 150 };
    const end = { x: 400, y: 150 };
    const out = orthogonalAvoidPath({ start, startSide: "right", end, endSide: "left", obstacles: [] });
    expect(out).toEqual([start, end]);
  });

  it("계단식 다중 장애물도 성질을 지킨다", () => {
    const start = { x: 0, y: 50 };
    const end = { x: 500, y: 250 };
    const obstacles = [rect(100, 0, 60, 200), rect(250, 100, 60, 300), rect(400, 0, 60, 220)];
    const out = orthogonalAvoidPath({ start, startSide: "right", end, endSide: "left", obstacles });
    expect(out).not.toBeNull();
    expectAvoidProperties(out!, start, end, obstacles);
  });

  it("완전 포위면 null — 폴백은 호출자 몫", () => {
    const start = { x: 100, y: 100 };
    const end = { x: 500, y: 100 };
    // start 를 사방으로 감싸는 벽(진출점까지 포함해 두껍게)
    const walls = [
      rect(0, 0, 300, 40),
      rect(0, 160, 300, 40),
      rect(200, 0, 40, 200),
      rect(-40, 0, 40, 200),
    ];
    const out = orthogonalAvoidPath({ start, startSide: "right", end, endSide: "left", obstacles: walls });
    expect(out).toBeNull();
  });

  it("진출점을 삼키는 인접 이웃은 부풀림을 줄여서라도 피한다 — 다닥다닥 row 의 형제", () => {
    // 도착 진출점(end 아래 12px = y 62)이 이웃의 **부풀린** rect(top 66−12 = 54) 안에, 그러나
    // 원본(top 66) 밖에 놓이는 실측 패턴(AWS 문서 잔여 관통 5건이 전부 이것 — 자식 간격이
    // 진출량보다는 크고 부풀림 합보다는 작다). start 는 이웃 **아래**라 이웃을 제외하면 진입
    // 세그먼트가 이웃을 정통으로 관통한다 — 통째 제외 회귀(mutant)를 이 테스트가 잡는다.
    const start = { x: 0, y: 300 };
    const end = { x: 300, y: 50 }; // 도착 부착점(bottom 변) — 진출점 (300, 62)
    const sibling = rect(100, 66, 300, 100); // end 와 16px 간격: 원본 밖 · 부풀림 안
    const out = orthogonalAvoidPath({ start, startSide: "right", end, endSide: "bottom", obstacles: [sibling] });
    expect(out).not.toBeNull();
    expectAvoidProperties(out!, start, end, [sibling]);
  });

  it("진출점이 이웃의 **원본** 안까지 들어가면 그 이웃만 포기한다 — 관통 허용이 미도달보다 낫다", () => {
    // 간격(10) < 진출량(12) 인 병리 배치 — 반감은 부풀림만 줄이므로 원본 침투는 구제 불가.
    // 그 이웃은 장애물에서 빠지고(스침 허용) 경로는 여전히 나온다. 선이 안 그려지는 것이
    // 최악이라는 폴백 원칙의 연장이다.
    const start = { x: 0, y: 300 };
    const end = { x: 300, y: 50 };
    const sibling = rect(100, 60, 300, 100); // end 와 10px 간격 — 진출점 (300,62)가 원본 안
    const out = orthogonalAvoidPath({ start, startSide: "right", end, endSide: "bottom", obstacles: [sibling] });
    expect(out).not.toBeNull(); // 경로는 반드시 나온다 (sibling 관통은 허용)
  });

  it("첫·마지막 세그먼트는 부착 변과 수직 방향으로 진출·진입한다", () => {
    // 좌표가 아니라 **방향**만 고정한다 — 진출점(start+MARGIN)은 collinear 병합이 다음 점에
    // 흡수할 수 있고, 그것이 옳다(진출 직후 같은 방향으로 계속 가면 중간점은 군더더기다).
    const start = { x: 100, y: 150 };
    const end = { x: 400, y: 150 };
    const obstacles = [rect(200, 0, 100, 300)];
    const out = orthogonalAvoidPath({ start, startSide: "right", end, endSide: "left", obstacles })!;
    const first = out[1]!;
    const last = out[out.length - 2]!;
    expect(first.y).toBe(start.y); // right 진출 = 수평
    expect(first.x).toBeGreaterThanOrEqual(start.x + AVOID_MARGIN); // 법선 방향, 최소 여백
    expect(last.y).toBe(end.y); // left 진입 = 수평
    expect(last.x).toBeLessThanOrEqual(end.x - AVOID_MARGIN);
  });
});

describe("routeOrthogonal × obstacles — 통합 계약", () => {
  const src = rect(0, 100, 100, 100);
  const tgt = rect(500, 100, 100, 100);
  const base = routeOrthogonal({
    source: src,
    target: tgt,
    sourceSideHint: "auto",
    targetSideHint: "auto",
    routing: "orthogonal",
  });

  it("obstacles 생략 = 기존과 문자 그대로 동일 (R9 비파괴)", () => {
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

  it("깨끗한 경로는 장애물이 있어도 그대로 — 미학 보존", () => {
    const out = routeOrthogonal({
      source: src,
      target: tgt,
      sourceSideHint: "auto",
      targetSideHint: "auto",
      routing: "orthogonal",
      obstacles: [rect(200, 400, 100, 100)], // 경로 밖
    });
    expect(out).toEqual(base);
  });

  it("막힌 경로는 회피하고, 회피 결과도 관통이 없다", () => {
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
    // 부착점(테두리 위)은 회피와 무관하게 유지 — 양 rect 의 마주보는 변 중앙 높이
    expect(out.points[0]).toEqual(base.points[0]);
    expect(out.points[out.points.length - 1]).toEqual(base.points[base.points.length - 1]);
  });

  it("정면 정렬 직선도 회피를 거친다 — 조기 반환이 검사를 우회했던 회귀", () => {
    // 두 변이 정확히 정렬된 케이스(실측: internet→igw 가 직선 분기로 sec-tools 를 관통했다).
    const alignedTgt = rect(500, 100, 100, 100); // src 와 같은 y — 중심 정렬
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
    expect(out.points.length).toBeGreaterThan(2); // 직선이 아니라 우회
  });

  it("회피 불가면 기존 경로로 폴백 — 선이 사라지는 것이 최악", () => {
    const walls = [
      rect(-50, 40, 300, 40), // src 위
      rect(-50, 220, 300, 40), // src 아래
      rect(150, 40, 40, 220), // src 오른쪽
      rect(-90, 40, 40, 220), // src 왼쪽
    ];
    const out = routeOrthogonal({
      source: src,
      target: tgt,
      sourceSideHint: "auto",
      targetSideHint: "auto",
      routing: "orthogonal",
      obstacles: walls,
    });
    expect(out.svgPath).toBe(base.svgPath); // 관통하더라도 그린다
  });

  it("waypoints 가 있으면 회피가 개입하지 않는다 — 수동 경로 우선", () => {
    // waypoints 분기는 디스패처 route() 의 소관이다(scene·CLI 가 주입하는 것도 route).
    // routeOrthogonal 을 직접 부르면 waypoints 를 모르므로 이 계약은 route 층에서 검증한다.
    const wall = rect(250, 0, 60, 400);
    const wp = [{ x: 280, y: 150 }]; // 일부러 벽 내부를 지나는 수동 경유점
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

describe("leavesCleanly — 자기 상자를 깨끗이 떠나는가", () => {
  const src = rect(0, 100, 100, 50);
  const tgt = rect(300, 0, 100, 50);
  it("바깥으로 나가 바깥에서 들어오면 참", () => {
    const pts = [{ x: 100, y: 125 }, { x: 350, y: 125 }, { x: 350, y: 50 }];
    expect(leavesCleanly(pts, src, "right", tgt, "bottom")).toBe(true);
  });
  it("윗변에서 나가며 윗변을 따라 흐르면 거짓", () => {
    const pts = [{ x: 50, y: 100 }, { x: 350, y: 100 }, { x: 350, y: 50 }];
    expect(leavesCleanly(pts, src, "top", tgt, "bottom")).toBe(false);
  });
  it("윗변에서 나가며 상자 속으로 내려가면 거짓", () => {
    const pts = [{ x: 50, y: 100 }, { x: 50, y: 170 }, { x: 350, y: 170 }, { x: 350, y: 50 }];
    expect(leavesCleanly(pts, src, "top", tgt, "bottom")).toBe(false);
  });
  it("도착 상자를 뚫고 반대편 변에 닿으면 거짓", () => {
    const pts = [{ x: 100, y: 125 }, { x: 350, y: 125 }, { x: 350, y: 0 }];
    expect(leavesCleanly(pts, src, "right", tgt, "top")).toBe(false);
  });
});

describe("routeOrthogonal — 자기 상자에 붙거나 뚫는 회피 경로를 다시 찾는다", () => {
  // 온보딩 문서의 LiteLLM(dev) → Bedrock 배치. 윗변 바로 위(36px)에 이웃이 있고, 오른쪽 위 컨테이너의
  // 부풀린 아랫변이 출발 상자의 윗변과 **같은 높이**(408)라, 진출점에서 되돌아와 윗변을 따라 흐르는
  // 경로가 가장 싸 보인다.
  const source = rect(312, 408, 160, 84);
  const target = rect(824, 24, 160, 84);
  const obstacles = [rect(312, 288, 168, 84), rect(560, 24, 208, 372)];
  const go = (sourceSideHint: "auto" | "top") =>
    routeOrthogonal({ source, target, sourceSideHint, targetSideHint: "auto", routing: "orthogonal", obstacles });

  it("auto 면 덜 막힌 변으로 나가 한 번만 꺾는다", () => {
    const out = go("auto");
    expect(out.sourceSide).toBe("right");
    expect(out.points).toHaveLength(3);
    expect(pathClear(out.points, obstacles)).toBe(true);
    expect(leavesCleanly(out.points, source, out.sourceSide, target, out.targetSide)).toBe(true);
  });

  it("사용자가 변을 정했으면 그 변을 지키되 테두리에는 붙지 않는다", () => {
    const out = go("top");
    expect(out.sourceSide).toBe("top");
    expect(pathClear(out.points, obstacles)).toBe(true);
    expect(leavesCleanly(out.points, source, "top", target, out.targetSide)).toBe(true);
  });

  it("바짝 붙은 이웃(간격 < 진출량)을 뚫는 대신 다른 변으로 나간다", () => {
    // 위 이웃과 8px 간격 — 진출점이 이웃 속이라 탐색이 그 이웃을 포기하고 관통한다.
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
