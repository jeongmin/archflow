/**
 * 경유점 커밋 정책 — 03-ux §8.3 · 01-schema §4.1(좌표계) · W308 (백로그 #65).
 *
 * ## 왜 커밋이 좌표를 함께 고정하나
 *
 * `waypoints` 는 **절대좌표**다(§4.1). 그래서 엔드포인트의 자리를 레이아웃이 정하면(자동배치) 재배치
 * 때마다 경유점이 어긋나고, 스펙은 그 경우 *"W308 경고 + waypoints 무시"* 로 정했다(§450).
 *
 * 그 규칙을 그대로 켜 보니 **출하된 경유점 편집이 사실상 죽었다**(실측: platform 엣지 14개 중 유효 1개,
 * minimal 8개 중 0개). 스펙의 전제가 *"수동 좌표를 이미 확정한 다이어그램"* 인데 이 리포의 문서들은
 * 자동배치가 기본이라 그 전제가 성립하지 않는다 — R23 이 v1 으로 끌어올린 기능이 거의 못 쓰이게 된다.
 *
 * 그래서 **전제를 UI 가 만들어 준다**: 경유점을 만드는 순간 그 엔드포인트를 지금 자리에 고정한다.
 * 그러면 경유점이 유효해지고 W308 도 뜨지 않는다. #58 의 정렬이 같은 이유로 같은 일을 한다(정렬은
 * 좌표를 쓰므로 관련 노드를 먼저 굳힌다) — 그 `bakeTargets` 를 그대로 재사용한다.
 *
 * ## bake 범위는 엔드포인트 하나가 아니다
 *
 * free 컨테이너는 **좌표 없는 자식만** ELK 에 넘기고 좌표 있는 형제는 장애물로 seed 한다. 그래서
 * 형제 하나를 핀하면 나머지가 통째로 재배치된다 — `alignment.ts` 머리의 실측 표가 그 범위를
 * 기록해 뒀다(부모 레벨만으로는 부족하고 **조상 각 층의 좌표 없는 형제 전부**가 필요하다).
 * `bakeTargets` 가 이미 그 규칙이다.
 *
 * ## 고정할 수 없는 자리도 있다
 *
 * 엔드포인트가 `row`/`column`/`grid` 부모 안이면 `position` 은 아예 무시된다(W303). 그때는 고정으로
 * 경유점을 유효하게 만들 수 없으므로 **거부한다** — 조용히 커밋하면 문서에 죽은 좌표만 남고 화면은
 * 그대로다("먹지 않는 버튼" 의 변종).
 */
import type { DocPatchOp, NodeId, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { isLayoutPlaced, plural } from "@archflow/core";
import { bakeTargets } from "./bake.js";
import { isAutoParent } from "./reparent.js";

export interface WaypointPlan {
  ok: true;
  /** **한 배열** — bake 와 경유점이 undo 1엔트리로 묶여야 한다(R35). */
  ops: DocPatchOp[];
  /** 이 커밋이 좌표를 문서에 새로 고정한 노드 수. 0 이면 이미 전부 고정돼 있었다. */
  bakedCount: number;
}
export interface WaypointRefusal {
  ok: false;
  reason: "nomodel" | "noedge" | "managed";
  message: string;
}

const parentModeOf = (model: ResolvedModel, id: NodeId): string | undefined => {
  const n = model.nodes.get(id);
  if (n === undefined || n.parentId === null) return undefined;
  return model.nodes.get(n.parentId)?.def.layout?.mode;
};

/** 이 노드의 자리를 레이아웃이 정하는가 — `validate`(W308)·`compileEdges` 와 **같은 술어**다. */
export function endpointIsLoose(model: ResolvedModel, id: NodeId): boolean {
  const n = model.nodes.get(id);
  if (n === undefined) return false;
  return isLayoutPlaced(n.def.position != null, parentModeOf(model, id));
}

/**
 * 경유점 커밋 계획 — 필요하면 엔드포인트(와 그 조상 층의 free 형제)를 지금 자리에 고정한다.
 *
 * `waypoints === undefined` (전부 제거)면 고정할 이유가 없다 — 지울 때 문서에 좌표를 심으면
 * "지우기" 가 남의 좌표를 굳히는 부작용을 갖게 된다.
 */
export function planWaypointCommit(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  edgeId: string;
  /** 소스가 고칠 수 있는 노드 id(스토어 `writableNodes`) — bake 가 별칭 항목을 건드려 배치 전체가
   * 취소되는 것을 막는다(#57). `bakeTargets` 주석 참조. */
  writable: ReadonlySet<NodeId>;
  waypoints: readonly Vec2[] | undefined;
  /** 절대(월드) → 부모 content-box 상대. 스토어가 소유한다(#35, `planAlign` 과 같은 주입). */
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
}): WaypointPlan | WaypointRefusal {
  const { model, scene, edgeId, waypoints, toRelativeIn, writable } = args;
  if (model === null) return { ok: false, reason: "nomodel", message: "No document yet" };
  const edge = model.edges.find((e) => e.id === edgeId);
  if (edge === undefined) return { ok: false, reason: "noedge", message: `No such edge: ${edgeId}` };

  const set: DocPatchOp = {
    op: "edge.set",
    id: edgeId,
    field: "waypoints",
    value: waypoints !== undefined && waypoints.length > 0 ? [...waypoints] : undefined,
  };
  // 제거는 고정하지 않는다 — 지우는 동작이 남의 좌표를 굳히면 안 된다.
  if (waypoints === undefined || waypoints.length === 0) return { ok: true, ops: [set], bakedCount: 0 };

  const loose = [edge.from, edge.to].filter((id) => endpointIsLoose(model, id));
  if (loose.length === 0) return { ok: true, ops: [set], bakedCount: 0 };

  // auto 부모 안에서는 좌표가 무시되므로 고정으로 유효화할 수 없다(W303).
  const managed = loose.filter((id) => isAutoParent(model, model.nodes.get(id)?.parentId ?? null));
  if (managed.length > 0) {
    const mode = model.nodes.get(model.nodes.get(managed[0]!)!.parentId!)?.def.layout?.mode ?? "auto";
    return {
      ok: false,
      reason: "managed",
      message: `The endpoint (${managed.join(", ")}) is inside a ${mode} layout and its position cannot be fixed, so waypoints are ignored; change that container to free`,
    };
  }

  // 각 엔드포인트의 부모 레벨부터 루트까지 좌표 없는 형제 전부(#58 의 실측 범위). 중복 제거.
  // 숨은 형제도 굳힌다 — `bakeRectOf` 와 같은 이유다(안 굳히면 화면 밖에서 재배치된다).
  const rectOf = (id: NodeId): Vec2 | undefined => {
    const r = scene?.nodes.find((n) => n.id === id)?.rect;
    return r === undefined ? undefined : { x: r.x, y: r.y };
  };
  const seen = new Set<NodeId>();
  const bakeOps: DocPatchOp[] = [];
  for (const endpoint of loose) {
    const parentId = model.nodes.get(endpoint)?.parentId ?? null;
    for (const id of bakeTargets(model, scene, parentId, writable)) {
      if (seen.has(id)) continue;
      seen.add(id);
      const at = rectOf(id);
      if (at === undefined) continue;
      const level = model.nodes.get(id)?.parentId ?? null;
      bakeOps.push({ op: "node.set", id, field: "position", value: toRelativeIn(level, at) });
    }
  }

  return { ok: true, ops: [...bakeOps, set], bakedCount: bakeOps.length };
}

/** 결과 한 문장 — 좌표를 굳혔을 때만 말한다(그것이 사용자가 시키지 않은 부분이다). */
export function describeWaypointCommit(plan: WaypointPlan): string | null {
  if (plan.bakedCount === 0) return null;
  return `Fixed ${plural(plan.bakedCount, "position")} in the document to apply the waypoint · Mod+Z to undo`;
}
