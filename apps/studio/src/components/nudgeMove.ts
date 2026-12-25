/**
 * 미세 이동 플래너 — §4.4. 키 판정은 [[nudge]] 가, 여기서는 **문서를 어떻게 고칠지**를 정한다.
 *
 * ## 부모의 layout 모드가 갈래를 결정한다
 *
 * free 부모는 `position` 을, auto 부모(row/column/grid)는 **순서**를 고친다. auto 자식에 좌표를
 * 쓰면 무시되고(W303) 죽은 필드만 파일에 남는다 — 드래그 커밋이 같은 이유로 같은 갈래를 탄다
 * (`handleNodeDragStop` 의 `isAuto` 분기, S6-A "고무줄 노드").
 *
 * | 부모 | ←/→ | ↑/↓ |
 * |---|---|---|
 * | free | `position.x` ± step | `position.y` ± step |
 * | row | 순서 ∓1 | — (교차축) |
 * | column | — | 순서 ∓1 |
 * | grid | 순서 ∓1 | 순서 ∓`cols` — 한 줄 위/아래가 시각과 맞는다 |
 *
 * `row` 에서 ↑ 를 눌러도 아무 일이 없는 것은 **의도**다. 그 축으로는 배치가 자유롭지 않고, 억지로
 * 순서를 바꾸면 눈에 보이는 방향과 결과가 어긋난다.
 *
 * ## 좌표를 쓰면 형제를 굳힌다
 *
 * 1px 이동도 ELK 입력을 바꿔 형제가 재배치된다(#81). 그래서 호출자는 이 플래너의 ops 앞에
 * `planCreationBake`(같은 레벨 bake)를 붙인다 — [[bake]] 머리 주석의 계약이다.
 *
 * ## 다중 선택
 *
 * free 부모의 노드는 **전부 함께** 움직인다(정렬과 같다). auto 부모의 순서 이동은 **단일 선택만**
 * 이다 — 여럿을 한 칸씩 밀면 서로의 인덱스를 밟아 결과가 입력 순서에 의존한다. 건너뛴 개수를
 * 문구로 알린다.
 */
import type { DocPatchOp, NodeId, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { deltaOf, type NudgeDir } from "../nudge.js";
import type { SelectionTarget } from "../selectionVisibility.js";

/**
 * 아무 일도 못 한 이유. **추측하지 않는다** — 처음에는 `describeNudge` 가 "교차축이거나 목록 끝"
 * 이라고 뭉쳐서 말했는데, 다중 선택으로 막힌 경우에도 그 문장이 나갔다(테스트가 잡았다).
 * 이 리포의 다른 플래너들(`planDeletion`·`planRename`·`planReparent`)처럼 사유를 들고 온다.
 */
export type NudgeBlock = "no-node" | "unwritable" | "cross-axis" | "list-end" | "multi-auto";

export interface NudgePlan {
  ops: readonly DocPatchOp[];
  /** 좌표를 쓴 노드가 있는가 — 호출자가 bake 를 붙일지 판단한다. */
  wrotePosition: boolean;
  /** 순서를 옮긴 노드 수. */
  reordered: number;
  /** 규칙에 걸려 건너뛴 노드 수(교차축 화살표 · 다중 선택의 auto 자식 · 쓸 수 없는 노드). */
  skipped: number;
  /** `ops` 가 비었을 때 그 이유. 뭐라도 했으면 `null`. */
  block: NudgeBlock | null;
}

const EMPTY: NudgePlan = { ops: [], wrotePosition: false, reordered: 0, skipped: 0, block: null };

type Mode = "free" | "row" | "column" | "grid";

function modeOf(model: ResolvedModel, parentId: NodeId | null): Mode {
  if (parentId === null) return "free";
  const m = model.nodes.get(parentId)?.def.layout?.mode;
  return m === "row" || m === "column" || m === "grid" ? m : "free";
}

/** auto 부모에서 이 방향이 옮길 인덱스 걸음. `null` = 그 축으로는 안 움직인다. */
function orderStep(mode: Exclude<Mode, "free">, dir: NudgeDir, cols: number): number | null {
  const horizontal = dir === "left" || dir === "right";
  const sign = dir === "left" || dir === "up" ? -1 : 1;
  if (mode === "row") return horizontal ? sign : null;
  if (mode === "column") return horizontal ? null : sign;
  return horizontal ? sign : sign * cols; // grid — ↑/↓ 는 한 줄
}

export function planNudge(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  dir: NudgeDir;
  step: number;
  writable: ReadonlySet<NodeId>;
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
  /**
   * 합친 입력 수(기본 1) — [[editQueue]] 가 아직 시작하지 않은 연타를 한 작업으로 합칠 때 준다.
   * **auto 부모의 순서 걸음에만 곱한다**: free 부모는 합친 이동량이 이미 `step` 에 들어 있고,
   * 순서 걸음은 입력 하나가 한 칸이라 `Shift`(10px)와 무관하게 입력 수가 걸음 수다.
   */
  times?: number;
}): NudgePlan {
  const { model, scene, targets, dir, step, writable, toRelativeIn } = args;
  const times = Math.max(1, Math.floor(args.times ?? 1));
  if (model === null || scene === null) return EMPTY;
  const nodes = targets.filter((t) => t.kind === "node").map((t) => t.id).filter((id) => model.nodes.has(id));
  if (nodes.length === 0) return { ...EMPTY, skipped: targets.length, block: targets.length === 0 ? null : "no-node" };

  const { dx, dy } = deltaOf(dir, step);
  const ops: DocPatchOp[] = [];
  let wrotePosition = false;
  let reordered = 0;
  let skipped = targets.length - nodes.length; // 엣지 등
  const blocks: NudgeBlock[] = skipped > 0 ? ["no-node"] : [];

  for (const id of nodes) {
    const n = model.nodes.get(id)!;
    // 소스에 없는 노드(별칭 항목 등)는 좌표를 쓸 수 없다 — #81 이 같은 가드를 bake 에 뒀다.
    if (!writable.has(id)) {
      skipped++;
      blocks.push("unwritable");
      continue;
    }
    const mode = modeOf(model, n.parentId);
    if (mode === "free") {
      const r = scene.nodes.find((s) => s.id === id)?.rect;
      if (r === undefined) {
        skipped++;
        blocks.push("unwritable");
        continue;
      }
      const at = toRelativeIn(n.parentId, { x: r.x + dx, y: r.y + dy });
      ops.push({ op: "node.set", id, field: "position", value: at });
      wrotePosition = true;
      continue;
    }
    // ── auto 부모: 순서 이동 ──
    if (nodes.length > 1) {
      skipped++;
      blocks.push("multi-auto");
      continue;
    }
    const cols = model.nodes.get(n.parentId!)?.def.layout?.cols ?? 1;
    const walk = orderStep(mode, dir, Math.max(cols, 1));
    if (walk === null) {
      skipped++;
      blocks.push("cross-axis");
      continue;
    }
    const siblings = model.nodes.get(n.parentId!)?.childIds ?? [];
    /**
     * 걸음은 **온전한 걸음 단위로만** 줄인다 — 끝 인덱스에서 그냥 자르면 안 된다. grid 의 ↑/↓ 는
     * 한 걸음이 `cols` 칸이라, 자르면 "위로" 가 같은 행의 왼쪽 칸 이동이 된다(방향과 결과가
     * 어긋난다 — 교차축 무동작과 같은 원칙). 들어갈 수 있는 최대 걸음 수만큼만 간다.
     */
    const room = walk > 0 ? siblings.length - 1 - n.orderIndex : n.orderIndex;
    const steps = Math.min(times, Math.floor(room / Math.abs(walk)));
    // 한 걸음도 못 가면 무동작이다 — 되돌릴 것이 없는 op 로 undo 스택을 더럽히지 않는다.
    if (steps <= 0) {
      skipped++;
      blocks.push("list-end");
      continue;
    }
    const next = n.orderIndex + walk * steps;
    ops.push({ op: "node.move", id, parentId: n.parentId, index: next });
    reordered++;
  }
  return { ops, wrotePosition, reordered, skipped, block: ops.length === 0 ? (blocks[0] ?? null) : null };
}

const BLOCK_TEXT: Record<NudgeBlock, string> = {
  "no-node": "Edges cannot be moved with the arrow keys; select a node",
  unwritable: "This node cannot store a position; an item written entirely as an alias cannot be located in the source",
  "cross-axis": "There is no order in this direction; it is the cross axis of an auto layout container",
  "list-end": "This is the end of the list",
  "multi-auto": "Items in an auto layout container can only be reordered one at a time",
};

/** 사후 배너 — 건너뛴 것이 있을 때만 말한다(성공은 화면이 이미 보여 준다). */
export function describeNudge(plan: NudgePlan): string | null {
  if (plan.block !== null) return BLOCK_TEXT[plan.block];
  if (plan.skipped === 0) return null;
  return `skipped ${plan.skipped}`;
}
