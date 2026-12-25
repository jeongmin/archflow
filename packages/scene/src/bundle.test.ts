import { describe, it, expect } from "vitest";
import { resolve } from "@archflow/core";
import type { ArchDoc, LayoutResult, Rect, RouteFn, Side, SideHint, Vec2 } from "@archflow/core";
import { bundleFanIn, BUNDLE_JUNCTION_MAX, type BundleCandidate } from "./bundle.js";
import { compile } from "./compile.js";

const R = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

function sideMid(r: Rect, side: Side): Vec2 {
  switch (side) {
    case "top":
      return { x: r.x + r.w / 2, y: r.y };
    case "bottom":
      return { x: r.x + r.w / 2, y: r.y + r.h };
    case "left":
      return { x: r.x, y: r.y + r.h / 2 };
    case "right":
      return { x: r.x + r.w, y: r.y + r.h / 2 };
  }
}

/**
 * 시험용 직교 라우터 — 출발 상자가 목적지 위에 있는 배치만 다룬다. 출발 변(자동이면 아래)에서 내려와
 * 가운데 높이에서 꺾고, 목적지 변(자동이면 위)으로 세로로 들어간다. 라벨 앵커는 가운데 가로 구간의 중점.
 */
const zRouter: RouteFn = (input) => {
  const ss: Side = input.sourceSideHint === "auto" ? "bottom" : input.sourceSideHint;
  const ts: Side = input.targetSideHint === "auto" ? "top" : input.targetSideHint;
  const s = sideMid(input.source, ss);
  const t = sideMid(input.target, ts);
  const midY = (s.y + t.y) / 2;
  const points = [s, { x: s.x, y: midY }, { x: t.x, y: midY }, t];
  return {
    points,
    svgPath: "M" + points.map((p) => `${p.x} ${p.y}`).join("L"),
    sourceSide: ss,
    targetSide: ts,
    labelAnchor: { x: (s.x + t.x) / 2, y: midY },
  };
};

const A = R(0, 0, 100, 40);
const B = R(200, 0, 100, 40);
const T = R(100, 200, 100, 40);

function cand(edge: number, source: Rect, extra: Partial<BundleCandidate> = {}): BundleCandidate {
  const sourceSideHint: SideHint = "auto";
  return {
    edge,
    groupKey: "T",
    source,
    target: T,
    sourceSideHint,
    route: zRouter({ source, target: T, sourceSideHint, targetSideHint: "auto", routing: "orthogonal", obstacles: [] }),
    obstacles: [],
    ...extra,
  };
}

/** 후보들의 처음 경로(합치기 전 그림). */
const pathsOf = (cs: readonly BundleCandidate[]): Vec2[][] => cs.map((c) => [...c.route.points]);

describe("bundleFanIn — 들어오는 선 합치기", () => {
  it("같은 쪽에서 들어오는 두 선을 합류점 하나로 모아 같은 줄기로 들여보낸다", () => {
    const cs = [cand(0, A), cand(1, B)];
    const out = bundleFanIn(cs, zRouter, pathsOf(cs));
    expect(out.size).toBe(2);
    const t = { x: 150, y: 200 };
    const j = { x: 150, y: 200 - BUNDLE_JUNCTION_MAX };
    for (const r of out.values()) {
      // 줄기(J → T)는 두 선이 같은 좌표라 한 줄로 겹친다.
      expect(r.points.slice(-2)).toEqual([j, t]);
      expect(r.targetSide).toBe("top");
    }
  });

  it("라벨 앵커는 줄기가 아니라 갈래(출발 → 합류점) 위에 둔다", () => {
    const cs = [cand(0, A), cand(1, B)];
    const out = bundleFanIn(cs, zRouter, pathsOf(cs));
    // 갈래의 가운데 가로 구간 높이 = (출발 아래 변 40 + 합류점 168) / 2
    for (const r of out.values()) expect(r.labelAnchor?.y).toBe((40 + 168) / 2);
  });

  it("묶음 키가 다르거나 선이 하나뿐이면 합치지 않는다", () => {
    const diff = [cand(0, A), cand(1, B, { groupKey: "other" })];
    expect(bundleFanIn(diff, zRouter, pathsOf(diff)).size).toBe(0);
    const one = [cand(0, A)];
    expect(bundleFanIn(one, zRouter, pathsOf(one)).size).toBe(0);
  });

  it("갈래가 남의 상자를 지나면 그 선은 빠지고, 남은 선이 하나면 묶지 않는다", () => {
    // B 의 갈래는 x=250 에서 내려온다 — 그 자리에 상자를 둔다.
    const cs = [cand(0, A), cand(1, B, { obstacles: [R(230, 60, 40, 20)] })];
    expect(bundleFanIn(cs, zRouter, pathsOf(cs)).size).toBe(0);
  });

  it("갈래가 다른 선과 한 직선 위에서 겹치면 그 선은 빠진다", () => {
    const cs = [cand(0, A), cand(1, B)];
    // A 의 갈래가 내려오는 x=50 위를 흐르는 제3의 선.
    const paths = [...pathsOf(cs), [{ x: 50, y: 50 }, { x: 50, y: 90 }]];
    expect(bundleFanIn(cs, zRouter, paths).size).toBe(0);
  });

  it("합친 그림이 다른 선과 더 많이 교차하면 묶음을 버린다", () => {
    // 처음 경로는 y=80 을 지나지 않게 둔다 — 합친 갈래만 y=80 의 가로선을 건넌다.
    const cs = [cand(0, A), cand(1, B)];
    const before = [
      [{ x: -10, y: 20 }, { x: -20, y: 20 }],
      [{ x: 310, y: 20 }, { x: 320, y: 20 }],
    ];
    const crossing = [{ x: -30, y: 80 }, { x: 330, y: 80 }];
    expect(bundleFanIn(cs, zRouter, [...before, crossing]).size).toBe(0);
    // 그 선이 없으면 묶인다(가드가 아니라 다른 이유로 막힌 것이 아님을 확인).
    expect(bundleFanIn(cs, zRouter, before).size).toBe(2);
  });

  it("마주 보는 변이 여러 번 꺾이면 덜 꺾이는 옆 변으로 나간다", () => {
    // 아랫변에서 나가면 계단이 생기는(점 6개) 라우터 — 옆 변은 곧장 간다(점 3개).
    const stairs: RouteFn = (input) => {
      const j = { x: input.target.x, y: input.target.y };
      const ss: Side = input.sourceSideHint === "auto" ? "bottom" : input.sourceSideHint;
      const s = sideMid(input.source, ss);
      const points =
        ss === "bottom"
          ? [s, { x: s.x, y: 60 }, { x: s.x + 10, y: 60 }, { x: s.x + 10, y: 80 }, { x: j.x, y: 80 }, j]
          : [s, { x: j.x, y: s.y }, j];
      return { points, svgPath: "", sourceSide: ss, targetSide: "top" };
    };
    const cs = [cand(0, A), cand(1, B)];
    const out = bundleFanIn(cs, stairs, pathsOf(cs));
    expect(out.get(0)!.sourceSide).toBe("right");
    expect(out.get(1)!.sourceSide).toBe("left");
  });

  it("받아들인 묶음은 paths 에 반영한다", () => {
    const cs = [cand(0, A), cand(1, B)];
    const paths = pathsOf(cs);
    const out = bundleFanIn(cs, zRouter, paths);
    expect(paths[0]).toEqual(out.get(0)!.points);
    expect(paths[1]).toEqual(out.get(1)!.points);
  });
});

describe("compile — 합치기 배선", () => {
  const layout: LayoutResult = {
    rects: new Map([
      ["a", A],
      ["b", B],
      ["t", T],
    ]),
    contentBounds: R(0, 0, 300, 240),
    autoPositioned: [],
  };
  const view = { activeViewId: null, sessionCollapsed: new Map() };
  const docOf = (extra: Partial<ArchDoc> = {}, edges: ArchDoc["edges"] = [{ from: "a", to: "t" }, { from: "b", to: "t" }]): ArchDoc => ({
    version: 1,
    nodes: [{ id: "a" }, { id: "b" }, { id: "t" }],
    edges,
    ...extra,
  });
  // 시험 라우터는 원래도 두 선을 진입점 바로 위(y=120)에서 세로로 들여보낸다 — 합치면 꺾임점이
  // 합류점(y = 200 - BUNDLE_JUNCTION_MAX)으로 바뀐다.
  const J = { x: 150, y: 200 - BUNDLE_JUNCTION_MAX };
  const bundled = (doc: ArchDoc) =>
    compile(resolve(doc), layout, view, { router: zRouter }).edges.map((e) => {
      const p = e.points[e.points.length - 2]!;
      return p.x === J.x && p.y === J.y;
    });

  it("기본으로 켜져 있다", () => {
    expect(bundled(docOf())).toEqual([true, true]);
  });

  it("defaults.edge.bundle: false 면 합치지 않는다", () => {
    expect(bundled(docOf({ defaults: { edge: { bundle: false } } }))).toEqual([false, false]);
  });

  it("종류가 다른 선은 합치지 않는다", () => {
    const doc = docOf({ kinds: { call: {}, data: { color: "#16a34a" } } }, [
      { from: "a", to: "t", kind: "call" },
      { from: "b", to: "t", kind: "data" },
    ]);
    expect(bundled(doc)).toEqual([false, false]);
  });
});
