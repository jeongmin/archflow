/**
 * 들어오는 엣지 합치기(fan-in bundling) — 같은 목적지로 들어오는 같은 종류의 선들 가운데 출발 상자가
 * 목적지의 **같은 쪽**에 모여 있는 것들을 상자 바로 앞 **합류점** 하나로 모아 한 줄기로 들여보낸다.
 *
 * 진입 변은 처음 그린 경로가 아니라 출발 상자의 위치로 고른다 — 처음 경로는 상자 중심을 향해
 * 붙으므로 바로 옆에 있는 두 출발 상자가 아래 변과 오른쪽 변으로 갈라져 들어가곤 한다.
 *
 * 선마다 따로 라우팅하면 한 상자에 화살표가 여러 개 꽂히고 평행선이 늘어선다. 합친 선은 각자
 * `출발 → … → 합류점 J → 진입점 T` 로 다시 그리는데, `J → T` 구간(줄기)은 모든 선이 **같은 좌표**라
 * 겹쳐 한 줄·화살촉 하나로 보인다. 그래서 Scene IR 은 바뀌지 않는다 — 엣지는 여전히 하나씩이고
 * (스튜디오 선택·호버가 그대로 동작한다) 렌더러도 손댈 것이 없다.
 *
 * 묶지 않는 경우(보수적으로 — 합친 그림이 더 나빠지면 안 된다):
 * - 종류·스타일·dim/강조 상태가 다른 선(줄기의 색·점선이 무엇을 뜻하는지 흐려진다)
 * - orthogonal 이 아닌 선, 수동 경유점이 있는 선(사용자가 정한 모양이다)
 * - 출발 상자가 합류점보다 바깥에 있지 않은 선(줄기를 거슬러 돌아 들어와야 한다)
 * - 다시 그린 경로가 다른 상자를 관통하는 선(회피 라우팅이 피해 둔 것을 되돌리지 않는다)
 * - 다시 그린 경로가 다른 선이나 출발 상자 테두리와 한 직선 위에서 겹치는 선(어느 선이 어디로 가는지
 *   알아볼 수 없다 — 출발 변 가운데는 대개 다른 화살표가 꽂히는 자리다)
 * 이렇게 걸러 남은 선이 둘 이상일 때만 묶는다. 묶은 결과가 다른 선과 **더 많이 교차**하면 그 묶음은
 * 버린다 — 줄기를 세우려고 갈래가 돌아가다 이웃 선을 건너는 경우가 있다(W403 이 느는 것을 막는다).
 */
import type { Rect, RouteFn, RouteOutput, Side, SideHint, Vec2 } from "@archflow/core";
import { countCrossings, pathsOverlap, rectOutline, segmentEntersRect } from "./geometry.js";

/** 합류점과 상자 변 사이 거리의 상·하한(px). 실제 값은 가장 가까운 출발 상자까지 간격의 절반. */
export const BUNDLE_JUNCTION_MIN = 12;
export const BUNDLE_JUNCTION_MAX = 32;
/**
 * 다시 그린 갈래가 남의 상자와 띄워야 하는 거리(px). 테두리에 붙어 흐르는 선은 관통이 아니어도
 * 테두리와 겹쳐 보여 합치기 전보다 지저분하다.
 */
const CLEAR_MARGIN = 6;

export interface BundleCandidate {
  /** `bundleFanIn` 에 넘긴 `paths` 에서 이 선의 인덱스. */
  edge: number;
  /** 묶을 수 있는 선끼리 같은 값 — 호출자가 목적지·종류·스타일·상태로 만든다. */
  groupKey: string;
  source: Rect;
  target: Rect;
  sourceSideHint: SideHint;
  /** 엣지마다 따로 그린 경로. 진입 변이 같은 출발 상자가 동률일 때 이 경로의 진입 변을 따른다. */
  route: RouteOutput;
  /** 이 선이 피해야 하는 상자(양 끝과 그 조상·자손은 호출자가 이미 뺐다). */
  obstacles: readonly Rect[];
}

const OUTWARD: Record<Side, Vec2> = {
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/**
 * @param paths 씬의 **모든** 엣지 경로(후보가 아닌 선 포함) — 교차 가드가 본다. 받아들인 묶음은 이
 *   배열에도 반영해 다음 묶음이 바뀐 그림을 기준으로 판단하게 한다.
 * @returns 엣지 인덱스(`BundleCandidate.edge`) → 합친 경로. 묶이지 않은 선은 들어 있지 않다.
 */
export function bundleFanIn(
  cands: readonly BundleCandidate[],
  router: RouteFn,
  paths: (readonly Vec2[])[],
): Map<number, RouteOutput> {
  const out = new Map<number, RouteOutput>();
  const groups = new Map<string, number[]>();
  cands.forEach((c, i) => {
    const g = groups.get(c.groupKey);
    if (g) g.push(i);
    else groups.set(c.groupKey, [i]);
  });

  for (const idx of groups.values()) {
    // 한 목적지에 여러 쪽에서 선이 몰리면 쪽마다 따로 묶는다 — 가장 많이 모인 쪽부터.
    let rest = idx;
    while (rest.length >= 2) {
      const pick = pickSide(rest, cands);
      if (pick === null) break;
      const bundled = bundleSide(pick.side, pick.members, cands, router, paths);
      if (bundled.size > 0 && !addsCrossings(bundled, cands, paths)) {
        for (const [i, r] of bundled) {
          const e = cands[i]!.edge;
          out.set(e, r);
          paths[e] = r.points;
        }
      }
      const tried = new Set(pick.members);
      rest = rest.filter((i) => !tried.has(i));
    }
  }
  return out;
}

/** 묶음이 바꾸는 선들과 나머지 선의 교차 수가 묶기 전보다 늘어나는가. */
function addsCrossings(
  bundled: ReadonlyMap<number, RouteOutput>,
  cands: readonly BundleCandidate[],
  paths: readonly (readonly Vec2[])[],
): boolean {
  const after = new Map<number, readonly Vec2[]>();
  for (const [i, r] of bundled) after.set(cands[i]!.edge, r.points);
  const count = (pathOf: (e: number) => readonly Vec2[]): number => {
    let n = 0;
    const seen = new Set<number>();
    for (const e of after.keys()) {
      seen.add(e);
      for (let o = 0; o < paths.length; o++) if (!seen.has(o)) n += countCrossings(pathOf(e), pathOf(o));
    }
    return n;
  };
  return count((e) => after.get(e) ?? paths[e]!) > count((e) => paths[e]!);
}

const SIDES: readonly Side[] = ["top", "bottom", "left", "right"];

/**
 * 출발 상자가 가장 많이 모인 쪽. 출발 상자가 그 쪽으로 합류점 최소 거리의 두 배 넘게 떨어져 있어야
 * 그 사이에 합류점을 둘 수 있다. 동률이면 처음 경로가 그 변으로 들어가던 선이 많은 쪽, 그래도
 * 같으면 SIDES 순서(결정성).
 */
function pickSide(idx: readonly number[], cands: readonly BundleCandidate[]): { side: Side; members: number[] } | null {
  let best: { side: Side; members: number[]; already: number } | null = null;
  for (const side of SIDES) {
    const members = idx.filter((i) => gapBeyond(cands[i]!.source, cands[i]!.target, side) >= BUNDLE_JUNCTION_MIN * 2);
    if (members.length < 2) continue;
    const already = members.filter((i) => cands[i]!.route.targetSide === side).length;
    if (best === null || members.length > best.members.length ||
      (members.length === best.members.length && already > best.already)) {
      best = { side, members, already };
    }
  }
  return best === null ? null : { side: best.side, members: best.members };
}

/** 한 쪽의 선들을 합류점으로 다시 그린다. 둘 이상 성공해야 결과를 낸다. */
function bundleSide(
  side: Side,
  members: readonly number[],
  cands: readonly BundleCandidate[],
  router: RouteFn,
  paths: readonly (readonly Vec2[])[],
): Map<number, RouteOutput> {
  const target = cands[members[0]!]!.target;
  const t = sideMidpoint(target, side);
  // 합류점은 진입점 앞의 빈 칸 가운데 — 가장 가까운 출발 상자와, 줄기가 지나는 직선 위의 남의 상자
  // 가운데 가까운 쪽까지 거리의 절반이다. 출발 상자만 보면 그 사이에 낀 컨테이너 테두리에 붙는다.
  const blockers = members.flatMap((i) => cands[i]!.obstacles.filter((o) => onRay(o, t, side)));
  const minGap = Math.min(
    ...members.map((i) => gapBeyond(cands[i]!.source, target, side)),
    ...blockers.map((o) => gapBeyond(o, target, side)).filter((g) => g >= 0),
  );
  if (minGap < BUNDLE_JUNCTION_MIN * 2) return new Map();
  const d = Math.min(BUNDLE_JUNCTION_MAX, Math.floor(minGap / 2));
  const n = OUTWARD[side];
  const j = { x: t.x + n.x * d, y: t.y + n.y * d };

  const mine = new Set(members.map((i) => cands[i]!.edge));
  const others = paths.filter((_, e) => !mine.has(e));
  const rerouted = new Map<number, RouteOutput>();
  for (const i of members) {
    const c = cands[i]!;
    // 출발 변은 사용자가 정했으면 그것만, 아니면 합류점을 마주 보는 변 · 합류점 쪽 옆 변 · 자동을 모두
    // 그려 보고 앞 순서를 쓰되, 뒤 순서가 꺾임을 둘 이상 줄이면 그것을 쓴다. 마주 보는 변은 바로 앞에
    // 이웃 상자가 있으면(세로로 쌓인 상자) 나가자마자 여러 번 꺾인다.
    const hints: SideHint[] =
      c.sourceSideHint === "auto" ? [FACING[side], sideToward(c.source, j, side), "auto"] : [c.sourceSideHint];
    for (const hint of hints) {
      const routed = rerouteThroughJunction(c, target, side, hint, j, t, router, others);
      if (routed === null) continue;
      const prev = rerouted.get(i);
      if (prev === undefined || routed.points.length <= prev.points.length - 2) rerouted.set(i, routed);
    }
  }
  return rerouted.size >= 2 ? rerouted : new Map();
}

/** 출발 상자가 목적지의 `side` 쪽에 있을 때 합류점을 마주 보는 출발 변. */
const FACING: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };

/** 목적지 변과 수직인 두 옆 변 가운데 합류점 `j` 쪽 변. */
function sideToward(src: Rect, j: Vec2, side: Side): Side {
  if (side === "top" || side === "bottom") return j.x >= src.x + src.w / 2 ? "right" : "left";
  return j.y >= src.y + src.h / 2 ? "bottom" : "top";
}

/**
 * 출발 → 합류점 J → 진입점 T 로 다시 그린다. 갈래(출발 → J)는 J 를 크기 0 인 목적지로 보고 라우터에
 * 맡긴다 — 그래야 처음 경로처럼 남의 상자를 돌아가는 회피 경로를 얻는다(목적지 상자도 장애물에
 * 넣는다). J 에는 목적지 변 쪽에서 들어오게 해서 마지막 구간이 줄기(J → T)와 한 직선이 되게 한다.
 * 줄기가 어긋나거나, 다른 상자를 관통하거나, 다른 선(`others`)·출발 상자 테두리와 겹치면 null.
 */
function rerouteThroughJunction(
  c: BundleCandidate,
  target: Rect,
  side: Side,
  hint: SideHint,
  j: Vec2,
  t: Vec2,
  router: RouteFn,
  others: readonly (readonly Vec2[])[],
): RouteOutput | null {
  const branch = router({
    source: c.source,
    target: { x: j.x, y: j.y, w: 0, h: 0 },
    sourceSideHint: hint,
    targetSideHint: side,
    routing: "orthogonal",
    obstacles: [...c.obstacles, target],
  });
  const bp = branch.points;
  const end = bp[bp.length - 1];
  const prev = bp[bp.length - 2];
  if (!end || !prev || !same(end, j)) return null;
  // 마지막 구간이 줄기와 같은 직선이어야 J 에서 꺾이지 않고 겹친다.
  const vertical = side === "top" || side === "bottom";
  if (vertical ? prev.x !== j.x : prev.y !== j.y) return null;
  const pts = [...bp, t];
  if (!clear(pts, c.obstacles)) return null;
  if (pathsOverlap(pts, rectOutline(c.source)) || others.some((o) => pathsOverlap(pts, o))) return null;
  const routed: RouteOutput = {
    points: pts,
    svgPath: `${branch.svgPath}L${t.x} ${t.y}`,
    sourceSide: branch.sourceSide,
    targetSide: side,
  };
  // 라벨은 갈래 위에 둔다 — 줄기 위에 두면 같은 줄기를 타는 라벨끼리 겹친다.
  if (branch.labelAnchor) routed.labelAnchor = branch.labelAnchor;
  return routed;
}

function same(a: Vec2, b: Vec2): boolean {
  return Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
}

/** 목적지 변에서 바깥쪽으로 출발 상자의 가까운 변까지 거리. 음수면 출발 상자가 변 안쪽(뒤)에 있다. */
function gapBeyond(src: Rect, tgt: Rect, side: Side): number {
  switch (side) {
    case "top":
      return tgt.y - (src.y + src.h);
    case "bottom":
      return src.y - (tgt.y + tgt.h);
    case "left":
      return tgt.x - (src.x + src.w);
    case "right":
      return src.x - (tgt.x + tgt.w);
  }
}

function sideMidpoint(r: Rect, side: Side): Vec2 {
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

/** 진입점 `t` 에서 `side` 바깥으로 뻗는 직선(줄기가 놓이는 선)이 상자를 지나는가. */
function onRay(o: Rect, t: Vec2, side: Side): boolean {
  return side === "top" || side === "bottom" ? o.x < t.x && t.x < o.x + o.w : o.y < t.y && t.y < o.y + o.h;
}

function clear(pts: readonly Vec2[], obstacles: readonly Rect[]): boolean {
  for (const o of obstacles) {
    const m = CLEAR_MARGIN;
    const r = { x: o.x - m, y: o.y - m, w: o.w + m * 2, h: o.h + m * 2 };
    for (let k = 1; k < pts.length; k++) if (segmentEntersRect(pts[k - 1]!, pts[k]!, r)) return false;
  }
  return true;
}
