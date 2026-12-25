/**
 * SceneEdge 확정 — §4.4 승격/병합 + 라우팅.
 * 1) 비가시 엔드포인트(collapse 자손·뷰 hide)를 가장 가까운 가시 조상으로 승격.
 * 2) 승격 후 (from,to,kind) 동일 엣지 병합 → mergedCount + sources[].
 * 3) 자기루프(from==to)·**조상↔자손**·승격 불가·뷰 hide 엣지는 숨김(씬에서 제외).
 * 4) 각 가시 엣지에 router 로 points/svgPath/sides 채움.
 * 5) 같은 목적지로 들어오는 같은 종류의 선을 한 줄기로 합친다(`bundleFanIn`, 문서가 끄지 않았으면).
 */
import { isLayoutPlaced } from "@archflow/core";
import { bundleFanIn, type BundleCandidate } from "./bundle.js";
import type {
  ResolvedModel,
  ResolvedEdge,
  SceneEdge,
  NodeId,
  EdgeId,
  Rect,
  RouteFn,
} from "@archflow/core";

export interface EdgeContext {
  /** 노드 최종 hidden 여부(collapse 자손 OR 뷰 hide). */
  isHidden: (id: NodeId) => boolean;
  rectOf: ReadonlyMap<NodeId, Rect>;
  /** 포커스 엣지 집합. null = 프로젝션 없음(전부 포커스). */
  focusEdges: ReadonlySet<EdgeId> | null;
  othersHide: boolean;
  highlightOn: boolean;
  router: RouteFn;
  /**
   * 회피 장애물 후보 — **가시 노드 전부**의 (id, rect). 엣지별 제외(양 끝 자신·조상·자손)는
   * 여기서 한다: 제외는 모델(부모 체인)을 알아야 하고, 라우터는 기하만 알아야 하기 때문이다
   * (route-contract 의 obstacles 주석이 이 분업을 계약으로 적는다).
   */
  visibleRects: ReadonlyArray<{ id: NodeId; rect: Rect }>;
}

/** `a` 가 `b` 의 조상인가. 부모 체인만 올라간다. */
function isAncestorOf(model: ResolvedModel, a: NodeId, b: NodeId): boolean {
  for (let p = model.nodes.get(b)?.parentId ?? null; p !== null; p = model.nodes.get(p)?.parentId ?? null) {
    if (p === a) return true;
  }
  return false;
}

/** 자기 자신부터 조상으로 올라가며 처음 만나는 가시 노드. 없으면 null. */
function nearestVisible(
  id: NodeId,
  model: ResolvedModel,
  isHidden: (n: NodeId) => boolean,
): NodeId | null {
  let cur: NodeId | null = id;
  while (cur !== null) {
    if (!isHidden(cur)) return cur;
    cur = model.nodes.get(cur)?.parentId ?? null;
  }
  return null;
}

interface Pending {
  edge: ResolvedEdge;
  visFrom: NodeId;
  visTo: NodeId;
  dimmed: boolean;
  highlighted: boolean;
}

export function compileEdges(model: ResolvedModel, ctx: EdgeContext): SceneEdge[] {
  // 삽입 순서(문서 순서) 보존 병합 그룹.
  const groups = new Map<string, Pending[]>();

  for (const e of model.edges) {
    const focused = ctx.focusEdges === null ? true : ctx.focusEdges.has(e.id);

    // 뷰 hide: 비포커스 엣지는 숨김.
    if (ctx.focusEdges !== null && !focused && ctx.othersHide) continue;

    const visFrom = nearestVisible(e.from, model, ctx.isHidden);
    const visTo = nearestVisible(e.to, model, ctx.isHidden);
    if (visFrom === null || visTo === null) continue; // 승격 실패 → 숨김
    if (visFrom === visTo) continue; // 승격 후 자기루프 → 숨김
    // **승격 후 포함 관계**도 숨긴다 — R12/E211 이 정확히 이것을 금지한다("포함 관계에서 라우팅
    // 미정의"). 접힘만 있던 동안은 도달하지 않았다: 접힌 컨테이너는 **자신이 보이므로** 안쪽
    // 엔드포인트가 그 컨테이너로 승격돼 자기루프가 되고 위 줄에서 걸렸다. 수동 숨김(§5.6)은
    // **지목된 컨테이너 자신을 없애므로** 승격이 조부모까지 올라가고, 반대쪽 끝이 그 조부모 안에
    // 있으면 조상↔자손 엣지가 된다. 그때 라우터는 컨테이너 안에서 밖으로 나가는 선을 그려
    // **출발 노드 박스를 관통**한다(실측: `svcs` 숨김 → `nginx -> app-server` 가 nginx 를 통과).
    if (isAncestorOf(model, visFrom, visTo) || isAncestorOf(model, visTo, visFrom)) continue;

    const dimmed = ctx.focusEdges !== null && !focused; // others=dim (hide 는 위에서 제외)
    const highlighted = ctx.highlightOn && ctx.focusEdges !== null && focused;

    // \u0000 구분자 — id(R3)·kind 에 나올 수 없는 문자라 "a b"+"c" 류 합성 충돌이 원천 봉쇄된다.
    // 이스케이프로 적는 이유: 리터럴 널을 박으면 git·grep 이 파일을 바이너리로 취급해 diff 가 사라진다(실측).
    const key = `${visFrom}\u0000${visTo}\u0000${e.kind}`;
    const pending: Pending = { edge: e, visFrom, visTo, dimmed, highlighted };
    const arr = groups.get(key);
    if (arr) arr.push(pending);
    else groups.set(key, [pending]);
  }

  const out: SceneEdge[] = [];
  // 합치기 후보 — 라우팅이 끝난 뒤 한꺼번에 다시 그린다.
  const cands: BundleCandidate[] = [];
  for (const group of groups.values()) {
    const rep = group[0];
    if (!rep) continue; // 이론상 불가(그룹은 항상 ≥1)
    const src = ctx.rectOf.get(rep.visFrom);
    const tgt = ctx.rectOf.get(rep.visTo);
    if (!src || !tgt) continue; // 방어: 가시 노드인데 rect 없음

    // 부착변 힌트는 승격 없이 원래 엔드포인트에 붙을 때만 존중한다 — 조상으로 승격된
    // rect 에 원본 엣지의 변 힌트를 적용하면 의도와 다른 자리에 붙는다.
    const unpromoted = rep.visFrom === rep.edge.from && rep.visTo === rep.edge.to;
    /**
     * **waypoints 를 언제 무시하나** — 절대좌표라 엔드포인트가 어디 있는지에 달려 있다(§4.1).
     *
     * 두 경우 모두 무시한다(01-schema §450 `"waypoints 무시됨"`):
     * 1. **승격** — collapse·뷰 hide 로 엔드포인트가 조상으로 바뀌면 원본 좌표는 다른 도형을 가리킨다.
     * 2. **자동배치** — 엔드포인트의 자리를 ELK 가 정하면 재배치마다 경유점이 어긋난다. 이쪽이
     *    스펙이 W308 로 이름 붙인 경우이고 **구현돼 있지 않았다**(실측: 낡은 절대좌표로 선이
     *    우회했다). `validate` 가 같은 술어(`isLayoutPlaced`)로 W308 을 내므로 경고와 동작이 같다.
     *
     * 1번은 세션·뷰 상태라 문서 진단을 내지 않고 조용히 무시한다(열 때마다 뜨는 경고로는 맞지 않다).
     */
    const autoPlaced = (id: NodeId): boolean => {
      const n = model.nodes.get(id);
      if (n === undefined) return false;
      const parentMode = n.parentId === null ? undefined : model.nodes.get(n.parentId)?.def.layout?.mode;
      return isLayoutPlaced(n.def.position != null, parentMode);
    };
    const pinned = !autoPlaced(rep.edge.from) && !autoPlaced(rep.edge.to);
    const waypoints = unpromoted && pinned ? rep.edge.waypoints : [];
    /**
     * 회피 장애물 — 가시 rect 에서 넷을 뺀다: 양 끝 **자신**(부착 대상), 양 끝의 **조상**
     * (안에서 밖으로 나가는 통로 — R12 가 조상↔자손 엣지를 금지하는 것과 같은 기하 이유),
     * 양 끝의 **자손**(끝점 rect 가 이미 그 영역을 덮는다 — 컨테이너 부착점 근처의 자식을
     * 장애물로 남기면 진출로가 막힌다). 남는 것: 남의 노드와 남의 컨테이너 — 컨테이너가
     * 남아 있어서 선이 무관한 밴드를 관통하지 못한다.
     */
    const related = (id: NodeId): boolean =>
      id === rep.visFrom ||
      id === rep.visTo ||
      isAncestorOf(model, id, rep.visFrom) ||
      isAncestorOf(model, id, rep.visTo) ||
      isAncestorOf(model, rep.visFrom, id) ||
      isAncestorOf(model, rep.visTo, id);
    const obstacles: Rect[] = [];
    for (const v of ctx.visibleRects) if (!related(v.id)) obstacles.push(v.rect);
    const sourceSideHint = rep.visFrom === rep.edge.from ? rep.edge.fromSide : "auto";
    const route = ctx.router({
      source: src,
      target: tgt,
      sourceSideHint,
      targetSideHint: rep.visTo === rep.edge.to ? rep.edge.toSide : "auto",
      routing: rep.edge.style.routing,
      waypoints,
      obstacles,
    });

    const mergedCount = group.length;
    const edge: SceneEdge = {
      id: rep.edge.id,
      from: rep.visFrom,
      to: rep.visTo,
      kind: rep.edge.kind,
      style: rep.edge.style,
      points: route.points,
      svgPath: route.svgPath,
      sourceSide: route.sourceSide,
      targetSide: route.targetSide,
      mergedCount,
      sources: group.map((g) => g.edge.id),
      waypoints,
      dimmed: group.every((g) => g.dimmed), // 하나라도 포커스면 dim 아님
      hidden: false,
      highlighted: group.some((g) => g.highlighted),
    };
    if (route.labelAnchor) edge.labelAnchor = route.labelAnchor;
    if (mergedCount === 1 && rep.edge.label != null) edge.label = rep.edge.label;

    if (model.edgeBundle && edge.style.routing === "orthogonal" && waypoints.length === 0) {
      cands.push({
        edge: out.length,
        // 줄기는 한 줄로 그려지므로 보이는 모양이 같은 선끼리만 묶는다(종류·스타일·dim/강조).
        groupKey: [edge.to, edge.dimmed, edge.highlighted, JSON.stringify(edge.style)].join("\u0000"),
        source: src,
        target: tgt,
        sourceSideHint,
        route,
        obstacles,
      });
    }
    out.push(edge);
  }

  const paths = out.map((e) => e.points);
  for (const [i, r] of bundleFanIn(cands, ctx.router, paths)) {
    const e = out[i]!;
    e.points = r.points;
    e.svgPath = r.svgPath;
    e.sourceSide = r.sourceSide;
    e.targetSide = r.targetSide;
    if (r.labelAnchor) e.labelAnchor = r.labelAnchor;
    else delete e.labelAnchor;
  }

  return out;
}
