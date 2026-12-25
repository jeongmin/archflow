/**
 * 그룹으로 묶기 / 그룹 해제 플래너 — 03-ux §4.2 (백로그 #59).
 *
 * `planDeletion`·`planAlign`·`planReparent` 와 같은 층·같은 반환 형태다.
 *
 * ## `node.wrap` 하나로 묶는다 (#67)
 *
 * ```
 * node.wrap(선택 → {id: gid, label})                             ← 문서 순서로
 * node.set(gid, position) · node.set(자식, position) × n         ← 좌표는 **별도 op**로
 * ```
 *
 * 처음(#59)에는 io 가 `node.wrap` 을 던졌기 때문에 `node.add`(플레이스홀더 자식을 둔 컨테이너) +
 * `node.move` × n + `node.remove`(플레이스홀더)로 합성했다. 그 합성은 두 흔적을 남겼다. 배치 중간에만
 * 사는 `gid-tmp` 노드와, 이동이 주석을 출발지에 남기는 규칙(#52 (a)) 때문에 **묶인 항목 위의 주석이
 * 그룹 블록 아래로 밀려 다음 형제를 설명하는 것처럼 남는** 문제다. io 가 원문을 들어 옮기는
 * `node.wrap` 을 갖게 되면서(#67) 둘 다 없어졌다. 주석은 항목을 따라 그룹 안으로 가고, 연속 선택의
 * undo 는 바이트로 돌아온다.
 *
 * 컨테이너는 첫 선택(문서 순서) 자리에 들어간다 — core 의 `node.wrap` 계약이고, 그룹이 원래 자리에
 * 남아야 문서 diff 가 작다.
 *
 * ### 좌표는 `node.wrap` payload 가 아니라 별도 `node.set`
 *
 * payload 에 넣으면 **블록 표기**로 쓰인다(`position:\n  x: -16\n  y: -44`). 별도 op 면 인라인이다.
 *
 * ## 가드는 여전히 이 파일의 본체다
 *
 * 이제 core·io 의 `node.wrap` 이 형제 동일성·id 충돌을 거부하지만, 그것은 **누른 뒤의 실패**다. 사용자에게는
 * 누르기 전에 사유를 문장으로 줘야 하고(`renameNode` 머리 주석의 관례), 합성 시절에는 아래가 전부
 * **조용히 통과**했다:
 *
 * - 조상+자손을 함께 묶으면 조상이 `children: []` 가 되고 자손이 형제로 승격된다(진단 0건)
 * - 다른 부모를 섞으면 남의 컨테이너에서 노드를 뽑아 온다(진단 0건)
 * - 선택 순서가 문서 순서와 다르면 형제가 재정렬되어 **왕복 바이트가 깨진다**
 *
 * 그래서 아래 다섯 가드는 **장식이 아니라 이 파일의 본체**다.
 */
import type { ArchDoc, DocPatchOp, NodeDef, NodeId, Rect, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { applyOps, resolve, plural } from "@archflow/core";
import { bakeRectOf, bakeTargets } from "./bake.js";
import { planDeletion } from "./deletion.js";
import { uniqueNodeId } from "./nodeCreation.js";
import { isAutoParent, planReparent } from "./reparent.js";
import { nodeIdsOf, type SelectionTarget } from "../selectionVisibility.js";

export type GroupRefusalReason = "few" | "mixed-parent" | "ancestor" | "managed" | "nomodel" | "notcontainer";

export interface GroupRefusal {
  ok: false;
  reason: GroupRefusalReason;
  message: string;
}

export interface GroupPlan {
  ok: true;
  ops: DocPatchOp[];
  /** 새 컨테이너 id — UI 가 만든 뒤 그것을 선택하고 인스펙터를 연다(포커스는 주지 않는다 — App 주석). */
  containerId: NodeId;
  /** 묶인 노드 수. */
  memberCount: number;
  /** 정렬 때와 같은 이유로 굳혀진 좌표 수(선택분 제외). */
  bakedCount: number;
}

export interface UngroupPlan {
  ok: true;
  ops: DocPatchOp[];
  /** 조부모로 올라가는 자식 수. */
  promotedCount: number;
  /** **함께 지워지는 엣지** — 그 컨테이너를 엔드포인트로 쓰던 것들. 남기면 E201 이다. */
  removedEdges: readonly string[];
  rewrittenViews: readonly string[];
}

const refuse = (reason: GroupRefusalReason, message: string): GroupRefusal => ({ ok: false, reason, message });

const rectOf = (scene: Scene | null, id: NodeId): Rect | undefined =>
  scene?.nodes.find((n) => n.id === id && !n.hidden)?.rect;

/** `id` 의 조상 사슬에 `maybe` 가 있는가. */
function isAncestorOf(model: ResolvedModel, maybe: NodeId, id: NodeId): boolean {
  for (let cur = model.nodes.get(id)?.parentId ?? null; cur !== null; cur = model.nodes.get(cur)?.parentId ?? null) {
    if (cur === maybe) return true;
  }
  return false;
}

/**
 * 묶을 수 있는가 — 툴바 버튼의 활성 판정.
 *
 * 다섯 가드 중 넷이 여기 있다(다섯째 "문서 순서 정렬" 은 `planGroup` 이 한다). 전부 실측상
 * **조용히 통과하던** 것이라, 여기가 유일한 방어선이다.
 */
export function groupScope(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
}): { ok: true; ids: NodeId[]; parentId: NodeId | null } | GroupRefusal {
  const { model, scene, targets } = args;
  if (model === null) return refuse("nomodel", "No document yet");

  const ids = nodeIdsOf(targets).filter((id) => rectOf(scene, id) !== undefined);
  if (ids.length < 2) return refuse("few", "Select two or more");

  const parents = new Set(ids.map((id) => model.nodes.get(id)?.parentId ?? null));
  if (parents.size > 1) return refuse("mixed-parent", "Only items in the same container can be grouped");
  const parentId = [...parents][0] ?? null;

  // 조상과 자손을 함께 고르면 조상이 자식을 잃고 `children: []` 가 된다(진단 0건, 실측).
  // 부모가 같으면 조상↔자손일 수 없으므로 사실상 도달 불가지만, 가드를 지우면 조용히 깨지는
  // 부류라 남긴다(위 `mixed-parent` 를 먼저 통과해야 여기 온다).
  for (const a of ids) {
    for (const b of ids) {
      if (a !== b && isAncestorOf(model, a, b)) {
        return refuse("ancestor", "An ancestor and its descendant cannot be grouped together");
      }
    }
  }

  // row/column/grid 부모 안에서는 **절대좌표 보존이 원리적으로 불가능**하다: 좌표를 주면 무시되고
  // (W303) 안 주면 자식이 컨테이너의 contentOffset 만큼 밀린다. 스펙이 요구하는 불변식
  // ("자식 절대좌표 유지")을 지킬 수 없으므로 거부한다(백로그 #72).
  if (isAutoParent(model, parentId)) {
    const mode = model.nodes.get(parentId)?.def.layout?.mode ?? "auto";
    return refuse("managed", `Items inside a ${mode} layout cannot be grouped, because child positions are ignored`);
  }

  return { ok: true, ids, parentId };
}

/**
 * 선택을 **문서 순서**로. 이걸 빼면 형제가 재정렬되어 왕복 바이트가 깨진다(실측).
 *
 * `export` 인 이유: `planGroup` 이 자식을 이 순서로 넣는다는 것이 **계약**이고, #63 의 배치 변환이
 * 그 위에 §4.3 의 좌표 순서를 다시 얹어야 한다(`layoutMode.ts`). 그쪽이 "묶은 직후 자식 순서" 를
 * 알아야 재정렬 op 을 만들 수 있다 — 모르면 좌우가 뒤집힌다(실브라우저 실측).
 */
export function inDocOrder(model: ResolvedModel, ids: readonly NodeId[]): NodeId[] {
  return [...ids].sort(
    (a, b) => (model.nodes.get(a)?.orderIndex ?? 0) - (model.nodes.get(b)?.orderIndex ?? 0),
  );
}

export function planGroup(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  /** 소스가 고칠 수 있는 노드 id(스토어 `writableNodes`) — bake 가 별칭 항목을 건드려 배치 전체가
   * 취소되는 것을 막는다(#57). `bakeTargets` 주석 참조. */
  writable: ReadonlySet<NodeId>;
  /** 새 컨테이너의 라벨(스펙: 만든 뒤 곧바로 고칠 수 있게 한다). */
  label?: string;
  /** 절대 → 부모 content-box 상대. 스토어가 소유한다(#35). */
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
  /**
   * 컨테이너 정의 → 그 content-box 원점 오프셋. **주입받는다** — 여기서 `16` 을 하드코딩하면
   * `defaults.layout.padding: 40` 문서에서 (24,24) 어긋난다(#35 가 고친 바로 그 결함).
   */
  contentOffsetOf(def: Readonly<NodeDef>): Vec2;
}): GroupPlan | GroupRefusal {
  const { model, scene, targets, label = "Group", toRelativeIn, contentOffsetOf, writable } = args;
  const scope = groupScope({ model, scene, targets });
  if (!scope.ok) return scope;
  const m = model!;
  const { parentId } = scope;
  const ids = inDocOrder(m, scope.ids);

  const gid = uniqueNodeId("group", m.nodes);
  const gDef: NodeDef = { id: gid, label } as NodeDef;

  const rects = ids.map((id) => rectOf(scene, id)!);
  const bbox = {
    x: Math.min(...rects.map((r) => r.x)),
    y: Math.min(...rects.map((r) => r.y)),
  };
  // 컨테이너 원점은 bbox 에서 **content-box 오프셋만큼 되물린다** — 그래야 자식의 상대좌표가
  // `childAbs − bbox` 라는 순수 뺄셈이 되고(오프셋이 상쇄) 절대좌표가 그대로 유지된다.
  const gPos = toRelativeIn(parentId, {
    x: bbox.x - contentOffsetOf(gDef).x,
    y: bbox.y - contentOffsetOf(gDef).y,
  });

  // 정렬과 같은 이유로 굳힌다 — 좌표를 새로 쓰는 편집은 ELK 입력 그래프를 바꿔 비선택 형제를
  // 날린다(`alignment.ts` 머리 표 참조).
  const selected = new Set(ids);
  const baked = bakeTargets(m, scene, parentId, writable).filter((id) => !selected.has(id));
  const bakeOps: DocPatchOp[] = baked.map((id) => {
    const r = bakeRectOf(scene, id)!;
    const level = m.nodes.get(id)?.parentId ?? null;
    return { op: "node.set", id, field: "position", value: toRelativeIn(level, { x: r.x, y: r.y }) };
  });

  return {
    ok: true,
    containerId: gid,
    memberCount: ids.length,
    bakedCount: bakeOps.length,
    ops: [
      ...bakeOps,
      // 자식 순서 = ids 순서 = 문서 순서. 컨테이너 자리는 core 가 첫 선택 자리로 정한다.
      { op: "node.wrap", ids, container: gDef },
      { op: "node.set", id: gid, field: "position", value: gPos },
      ...ids.map((id, i): DocPatchOp => ({
        op: "node.set",
        id,
        field: "position",
        value: { x: rects[i]!.x - bbox.x, y: rects[i]!.y - bbox.y },
      })),
    ],
  };
}

/**
 * 그룹 해제 — 자식을 조부모로 올리고 컨테이너를 지운다.
 *
 * **`doc` 을 받는 첫 플래너다.** 컨테이너를 지우는 연쇄(엣지·뷰)를 `planDeletion` 에 맡기려면
 * *자식이 이미 빠져나간* 모델이 필요하다 — 원래 모델로 부르면 자손까지 doomed 에 들어가 **자식을
 * 가리키던 엣지까지 지워진다**(실측: 스톡 픽스처는 우연히 통과하고, 자식에 엣지를 하나 더한
 * 변형에서 `project-w->rds~0` 이 조용히 사라진다).
 */
export function planUngroup(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  doc: ArchDoc | null;
  containerId: NodeId;
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
}): UngroupPlan | GroupRefusal {
  const { model, scene, doc, containerId, toRelativeIn } = args;
  if (model === null || doc === null) return refuse("nomodel", "No document yet");
  const node = model.nodes.get(containerId);
  if (node === undefined) return refuse("nomodel", `No such node: ${containerId}`);
  if (!node.isContainer || node.childIds.length === 0) {
    return refuse("notcontainer", "Only a container with children can be ungrouped");
  }

  const grandParent = node.parentId;
  const at = node.orderIndex;
  const children = inDocOrder(model, node.childIds);

  // 자식마다 `planReparent` 를 쓴다 — 좌표 변환·auto 부모에서의 좌표 삭제 규칙이 이미 거기 있다.
  const moveOps: DocPatchOp[] = [];
  children.forEach((id, i) => {
    const r = rectOf(scene, id);
    const p = planReparent({
      model,
      nodeId: id,
      parentId: grandParent,
      index: at + i,
      anchor: r ? { x: r.x, y: r.y } : null,
      toRelativeIn,
    });
    if (p.ok) moveOps.push(...p.ops);
  });

  // **그림자 모델** — 자식이 빠져나간 뒤의 문서로 연쇄를 계산한다.
  const shadowDoc = applyOps(doc, moveOps).doc;
  const shadow = resolve(shadowDoc);
  const removal = planDeletion({ model: shadow, scene: null, nodeIds: [containerId], edgeIds: [] });
  if (!removal.ok) return refuse("nomodel", removal.message);

  return {
    ok: true,
    // 순서 제약 하나 — `node.remove(컨테이너)` 는 모든 `node.move` **뒤**여야 한다.
    ops: [...moveOps, ...removal.ops],
    promotedCount: children.length,
    removedEdges: removal.removedEdges,
    rewrittenViews: removal.rewrittenViews,
  };
}

/** 해제 버튼 라벨 — 누르기 전에 연쇄를 밝힌다(#54 의 관례). */
export function describeUngroupLabel(plan: UngroupPlan | GroupRefusal): string {
  if (!plan.ok) return "Ungroup";
  const extra: string[] = [`${plural(plan.promotedCount, "child", "children")} moved up`];
  if (plan.removedEdges.length > 0) extra.push(`${plural(plan.removedEdges.length, "edge")} deleted`);
  if (plan.rewrittenViews.length > 0) extra.push(`${plural(plan.rewrittenViews.length, "view")} rewritten`);
  return `Ungroup (${extra.join(" · ")})`;
}

export function describeGroup(plan: GroupPlan): string {
  const parts = [`Grouped ${plural(plan.memberCount, "item")}`];
  if (plan.bakedCount > 0) parts.push(`${plural(plan.bakedCount, "position")} fixed in the document`);
  return `${parts.join(" · ")} · edit the label in the inspector · Mod+Z to undo`;
}

export function describeUngroup(plan: UngroupPlan): string {
  const parts = [`Moved ${plural(plan.promotedCount, "child", "children")} up`];
  if (plan.removedEdges.length > 0) parts.push(`${plural(plan.removedEdges.length, "edge")} deleted`);
  const head = parts.join(" · ");
  if (plan.rewrittenViews.length === 0) return `${head} · Mod+Z to undo`;
  return `${head} · rewrote ${plural(plan.rewrittenViews.length, "view")}; undo does not restore comments in those views`;
}
