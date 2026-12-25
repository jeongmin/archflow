/**
 * **bake — 좌표를 쓰기 전에 흔들릴 형제를 지금 자리에 고정한다.** 백로그 #58 · #81.
 *
 * ## 왜 필요한가
 *
 * free 컨테이너는 좌표 **없는** 자식만 ELK 에 넘기고(`layout.ts` `placeFree`) 좌표 있는 형제는
 * 장애물로 seed 한다. 그래서 형제 하나에 `position` 을 쓰면 ELK 입력 그래프가 달라져 **나머지가
 * 통째로 재배치된다** — 실측(`platform`): `app-server` 를 **20px** 끌면 11개가 흔들리고
 * `llm-path` 서브트리가 **902px** 이동한다. 좌표를 1px 도 안 바꾸는 정렬조차 그림을 부순다.
 *
 * 그래서 **좌표를 쓰는 제스처는 전부 bake 를 동반한다**. 이것이 draw.io·피그마 모델이다: 엔진은
 * 시킬 때 한 번 계산해 좌표를 넘기고 물러난다. 텍스트 경로(YAML 저작·에이전트·소스 패널)는 절대
 * bake 하지 않아 자동배치의 이점을 유지한다.
 *
 * > 계약: **free 스코프에 `position` 을 쓰는 플래너는 반드시 `planBake` 를 동반한다.** 사이트
 * > 열거가 아니라 계약이다 — 열거로 두면 새 제스처가 생길 때마다 같은 결함이 재발한다(실제로
 * > 드래그·리사이즈·생성·재부모화 넷이 그렇게 빠져 있었다).
 *
 * ## 범위가 이 파일에서 가장 틀리기 쉽다
 *
 * 부모 한 층으로는 부족하다 — auto 크기가 위로 번져 조상 레벨의 ELK 입력을 바꾼다(실측: 자식 높이
 * 400→1200 에서 조부모 형제가 `(0,104)`→`(360,0)`). 범위별 실측:
 *
 * | bake 범위 | 선택 밖 이탈 |
 * |---|---|
 * | 없음 | `app-server (604,-388)` + 그 자손 전부 |
 * | 부모의 free 형제만 | **여전히** `app-server (604,-388)` |
 * | + 부모 자신 | `llm-path (0, 2808)` |
 * | **+ 조상 각 층의 free 형제 전부** | **(없음)** |
 *
 * bake 자체는 무손실·멱등이다(이동 0 · 진단 0 · 소스 왕복 0 · 3회 반복 0).
 *
 * ## 대가 하나를 정직하게 적어 둔다
 *
 * bake 는 그 레벨과 조상 체인을 **영구히 핀으로 바꾼다** — `placeFree` 의 AABB 자동 회피를 잃는다.
 * 전부 핀이 된 레벨에서 auto 크기 부모가 커지면 굳은 형제를 **덮을 수 있고 진단은 0건이다**. §4.3 의
 * *"역변환(row→free): 현재 렌더된 좌표를 free 좌표로 동결"* 과 같은 성질이고, 대안은 제스처를 아예
 * 안 내보내는 것뿐이라 수용한다. 대신 UI 가 배너로 알리고 겹침은 예보한다(#64).
 */
import { plural } from "@archflow/core";
import type { DocPatchOp, NodeId, Rect, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { isAutoParent } from "./reparent.js";

/** 부모 사슬 — 가까운 부모부터 루트(`null`)까지. 마지막 원소는 항상 `null`(루트 레벨). */
function levelsUpFrom(model: ResolvedModel, parentId: NodeId | null): (NodeId | null)[] {
  const out: (NodeId | null)[] = [];
  for (let cur = parentId; cur !== null; cur = model.nodes.get(cur)?.parentId ?? null) out.push(cur);
  out.push(null);
  return out;
}

const siblingsAt = (model: ResolvedModel, level: NodeId | null): readonly NodeId[] =>
  level === null ? model.rootIds : (model.nodes.get(level)?.childIds ?? []);

/**
 * **bake 전용 rect 조회 — `hidden` 을 무시한다.**
 *
 * UI 대상 판정용 조회(`alignment.rectOf`)는 숨은 노드를 거른다. bake 는 반대다: 숨은 형제도 ELK
 * 입력에 그대로 들어가므로 안 굳히면 **화면 밖에서 재배치된다**(실측: 수동 숨김 §5.6 상태로
 * 드래그하면 숨은 형제가 500px 이상 이동하고, 사용자는 숨김을 풀어야 발견한다).
 *
 * 세션 상태가 문서로 새는 것이 아니다 — 레이아웃은 `viewState` 를 입력받지 않으므로(캐시 키가
 * `docHash` 다) 숨은 노드의 rect 는 **전체 뷰에서 보이는 그 좌표와 같다**. 문서 레벨 접힘의
 * 자손처럼 rect 자체가 없는 노드는 여전히 걸러진다.
 */
export const bakeRectOf = (scene: Scene | null, id: NodeId): Rect | undefined =>
  scene?.nodes.find((n) => n.id === id)?.rect;

/**
 * 굳혀야 하는 노드들 — **주어진 레벨부터 루트까지, 각 레벨의 좌표 없는 형제 전부**.
 *
 * 문서 유래 술어(`def.position == null`) + "씬 rect 있음" 교차로 판정한다 —
 * `LayoutResult.autoPositioned` 와 같은 집합이지만 **스토어 노출이 필요 없고**, 문서 레벨
 * `collapsed: true` 컨테이너의 자손처럼 `autoPositioned` 에는 있는데 **씬 rect 이 없는** 노드를
 * 자연히 걸러낸다.
 *
 * `writable` 은 **소스가 고칠 수 있는 노드**다(스토어의 `writableNodes`). 빠뜨리면 안 된다:
 * 스펙이 허용하는 별칭 항목 노드(`nodes: [*tpl]`, #57)에 좌표를 쓰면 io 가 던지고 dispatch 가
 * **배열 전체를 취소**한다 — 사용자가 만진 적 없는 형제 하나 때문에 제스처가 통째로 죽고,
 * 같은 집합이 매번 다시 만들어지므로 재시도도 계속 실패한다. 그 노드 하나는 흔들리게 두고
 * 제스처를 살린다(`skipped` 로 몇 개를 못 굳혔는지 알린다).
 */
export function bakeTargets(
  model: ResolvedModel,
  scene: Scene | null,
  parentId: NodeId | null,
  writable: ReadonlySet<NodeId>,
): NodeId[] {
  return bakeScan(model, scene, parentId, writable).targets;
}

/** 굳힐 것과 **못 굳힌 것**을 함께 준다 — 배너가 후자를 말해야 한다. */
export function bakeScan(
  model: ResolvedModel,
  scene: Scene | null,
  parentId: NodeId | null,
  writable: ReadonlySet<NodeId>,
): { targets: NodeId[]; skipped: NodeId[] } {
  const targets: NodeId[] = [];
  const skipped: NodeId[] = [];
  for (const level of levelsUpFrom(model, parentId)) {
    // 그 레벨 자체가 row/column/grid 로 관리되면 굳혀도 무시된다 — 죽은 필드만 남는다.
    if (isAutoParent(model, level)) continue;
    for (const id of siblingsAt(model, level)) {
      if (model.nodes.get(id)?.def.position != null) continue;
      if (bakeRectOf(scene, id) === undefined) continue;
      if (!writable.has(id)) {
        skipped.push(id);
        continue;
      }
      targets.push(id);
    }
  }
  return { targets, skipped };
}

export interface BakePlan {
  /** `position` 고정 op 들. 본 op **앞에** 놓아야 한다(같은 배열 = undo 1엔트리). */
  ops: DocPatchOp[];
  /** 새로 고정한 노드 수. 0 이면 이미 전부 고정돼 있었다 — 배너를 띄우지 않는다. */
  bakedCount: number;
  /** 소스가 못 고쳐서 **굳히지 못한** 노드. 이것들은 여전히 흔들린다. */
  skipped: NodeId[];
}

/**
 * 여러 레벨을 한 번에 굳힌다 — 중복 제거 + 제외 집합.
 *
 * `levels` 가 배열인 이유는 **재부모화**다: 나간 부모 사슬과 들어간 부모 사슬이 **둘 다** 흔들리고,
 * 두 사슬은 공통 조상부터 겹치므로 dedupe 없이 합치면 같은 노드에 op 가 두 개 간다.
 *
 * `exclude` 는 **"이 커밋이 `position` 을 쓰는 노드 전부"** 다 — "끌던 노드" 가 아니다. 리사이즈는
 * 커서가 좌표 정본이 아니라서, 자신을 빼면 그 레벨의 유일한 auto 노드로 남아 **자기가 점프한다**
 * (실측 192px). 다중 드래그·복제 같은 미래 제스처도 이 정의면 그대로 맞는다.
 */
export function planBake(args: {
  model: ResolvedModel;
  scene: Scene | null;
  writable: ReadonlySet<NodeId>;
  /** 굳힐 사슬의 출발 레벨들(부모 id). 중복은 알아서 걸러진다. */
  levels: readonly (NodeId | null)[];
  /** 이 커밋이 `position` 을 쓰는 노드 — 같은 노드에 op 두 개가 가면 안 된다. */
  exclude: ReadonlySet<NodeId>;
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
}): BakePlan {
  const { model, scene, writable, levels, exclude, toRelativeIn } = args;
  const seen = new Set<NodeId>();
  const skippedSeen = new Set<NodeId>();
  const ops: DocPatchOp[] = [];
  const skipped: NodeId[] = [];
  for (const level of levels) {
    const scan = bakeScan(model, scene, level, writable);
    for (const id of scan.skipped) {
      if (exclude.has(id) || skippedSeen.has(id)) continue;
      skippedSeen.add(id);
      skipped.push(id);
    }
    for (const id of scan.targets) {
      if (exclude.has(id) || seen.has(id)) continue;
      seen.add(id);
      const r = bakeRectOf(scene, id);
      if (r === undefined) continue;
      const parentId = model.nodes.get(id)?.parentId ?? null;
      ops.push({ op: "node.set", id, field: "position", value: toRelativeIn(parentId, { x: r.x, y: r.y }) });
    }
  }
  return { ops, bakedCount: ops.length, skipped };
}

/**
 * 배너 한 문장 — **굳혔거나 못 굳혔을 때만** 말한다.
 *
 * 문구는 경유점(#65)·정렬(#58) 판례의 틀을 쓴다: 무엇을 왜 했는지 + 되돌리는 법. 사용자가 시키지
 * 않은 부분(형제 좌표 고정)만 말하고, 시킨 부분(그 노드 이동)은 화면에 다 보이므로 말하지 않는다.
 */
export function describeBake(plan: BakePlan): string | null {
  const parts: string[] = [];
  if (plan.bakedCount > 0) parts.push(`Fixed ${plural(plan.bakedCount, "position")} in the document so that nearby nodes stay in place`);
  if (plan.skipped.length > 0) {
    parts.push(`${plural(plan.skipped.length, "node is", "nodes are")} written as an alias and could not be fixed, so they may move`);
  }
  if (parts.length === 0) return null;
  return `${parts.join(" · ")} · Mod+Z to undo`;
}

// ── bake 의 대가: 굳은 레벨은 겹침 회피를 잃는다 (#64 확장 · #81-D) ──────────

const boxesOverlap = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * 한 레벨에서 **서로 겹치는 형제 쌍 수**.
 *
 * ELK 는 자동배치분을 AABB 로 밀어내 겹침을 피하는데(R36), bake 가 레벨을 전부 핀으로 만들면 그
 * 장치가 사라진다 — 그 뒤로 부모가 커지거나 노드를 끌면 형제를 그대로 덮고 **진단은 0건**이다.
 * 그래서 커밋 전후로 이 수를 재서 **늘었을 때만** 알린다(늘지 않았으면 원래 있던 겹침이다).
 *
 * 접힌 컨테이너는 rect 가 축소 카드라 비교 대상에서 뺀다 — 펼치면 달라지는 크기로 겹침을 판정하면
 * 거짓 경보가 난다(`coordScope` 가 같은 이유로 접힘을 거부한다).
 */
export function countSiblingOverlaps(
  model: ResolvedModel | null,
  scene: Scene | null,
  parentId: NodeId | null,
): number {
  if (model === null || scene === null) return 0;
  const ids = parentId === null ? model.rootIds : (model.nodes.get(parentId)?.childIds ?? []);
  const boxes: Rect[] = [];
  for (const id of ids) {
    const n = scene.nodes.find((s) => s.id === id);
    if (n === undefined || n.hidden || n.collapsed) continue;
    boxes.push(n.rect);
  }
  let pairs = 0;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) if (boxesOverlap(boxes[i]!, boxes[j]!)) pairs += 1;
  }
  return pairs;
}

/** 겹침이 **늘었을 때만** 말한다. 원래 겹쳐 있던 것은 이 제스처의 결과가 아니다. */
export function describeNewOverlap(before: number, after: number): string | null {
  if (after <= before) return null;
  return `⚠ ${plural(after - before, "more pair of nodes overlaps", "more pairs of nodes overlap")}; nothing avoids overlaps automatically here (spread them with \`Spacing ▾\` in the toolbar, or press Mod+Z)`;
}
