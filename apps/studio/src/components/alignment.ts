/**
 * 정렬·분산 플래너 — 03-ux §4.2 (백로그 #58).
 *
 * `planNodeDeletion`·`planReparent`·`planEdgeCreation` 과 같은 층·같은 반환 형태다. 좌표 변환은
 * `planReparent` 의 선례대로 **주입받는다**(`toRelativeIn`) — #35 계약의 소유자는 스토어다.
 *
 * ## 이 파일의 절반은 정렬이 아니라 **bake** 다
 *
 * 정렬은 선택분에 `position` 을 쓰는 일인데, 이 문서 모델에서 **좌표를 쓰는 것 자체가 위험하다**:
 * free 컨테이너는 좌표 **없는** 자식만 ELK 에 넘기고(`layout.ts` `placeFree`) 좌표 있는 형제는
 * 장애물로 seed 한다. 그래서 형제 하나를 핀하면 ELK 입력 그래프가 달라져 **나머지가 통째로
 * 재배치된다** — 실측: `cloud` 의 네 형제 중 하나를 **지금 있는 자리 그대로** 굳혀도
 * 비선택 `llm-path` 가 `(-392, +792)px` 이탈한다. 좌표를 1px 도 안 바꾸는 정렬조차 그림을 부순다.
 *
 * 해법은 **정렬 전에 관련 노드를 전부 굳히는 것**(bake)이고, 그 범위가 이 파일에서 가장 틀리기
 * 쉬운 부분이다. 부모 한 층으로는 부족하다 — auto 크기가 위로 번져 조상 레벨의 ELK 입력을 바꾸기
 * 때문이다(실측: 자식 높이 400→1200 에서 조부모 형제가 `(0,104)`→`(360,0)`). 범위별 실측:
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
 * 정렬은 그 그룹과 조상 체인을 **영구히 핀으로 바꾼다** — `placeFree` 의 AABB 자동 회피를 잃는다.
 * §4.3 의 *"역변환(row→free): 현재 렌더된 좌표를 free 좌표로 동결"* 과 같은 성질이고, 대안은
 * 정렬을 아예 안 내보내는 것뿐이라 수용한다. 대신 UI 가 배너로 알린다.
 */
import { plural } from "@archflow/core";
import type { DocPatchOp, NodeId, Rect, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { bakeRectOf, bakeTargets } from "./bake.js";
import { isAutoParent } from "./reparent.js";
import { nodeIdsOf, type SelectionTarget } from "../selectionVisibility.js";

export type AlignOp =
  | "left" | "hcenter" | "right"
  | "top" | "vcenter" | "bottom"
  | "distributeH" | "distributeV";

/** 정렬 축이 오른쪽·아래·중앙을 쓰는가 — 접힘 노드의 `w`·`h` 가 프리셋이라 그때만 문제가 된다. */
const USES_EXTENT: Record<AlignOp, boolean> = {
  left: false, top: false,
  hcenter: true, right: true, vcenter: true, bottom: true,
  distributeH: true, distributeV: true,
};

export type AlignRefusalReason = "few" | "mixed-parent" | "managed" | "collapsed" | "degenerate" | "nomodel";

export interface AlignRefusal {
  ok: false;
  reason: AlignRefusalReason;
  /** 사용자에게 그대로 보여 줄 문장(툴팁·배너 공용). */
  message: string;
}

export interface AlignPlan {
  ok: true;
  /** **한 배열** — bake 와 정렬이 undo 1엔트리로 묶여야 한다. */
  ops: DocPatchOp[];
  /** 정렬 때문에 좌표가 문서에 새로 고정된 노드 수(선택분 제외). 0 이 아니면 UI 가 알린다. */
  bakedCount: number;
  /** 실제로 움직인 선택 노드 수. */
  movedCount: number;
  /** 정렬 결과 **완전히 겹치는** 노드 쌍 수 — 정렬은 한 축만 맞추므로 실제로 생긴다. */
  overlapPairs: number;
  /** 겹침을 푸는 축(#64) — 정렬 축과 수직. 겹침이 없으면 `null`. */
  remedy: SpacingAxis | null;
}

const refuse = (reason: AlignRefusalReason, message: string): AlignRefusal => ({ ok: false, reason, message });

/** 선택에서 정렬 대상 노드만 — 엣지는 무시한다(`MultiSelectFrame` 과 같은 규칙). */
export function alignTargets(targets: readonly SelectionTarget[]): NodeId[] {
  return nodeIdsOf(targets);
}

const rectOf = (scene: Scene | null, id: NodeId): Rect | undefined =>
  scene?.nodes.find((n) => n.id === id && !n.hidden)?.rect;

const isCollapsed = (scene: Scene | null, id: NodeId): boolean =>
  scene?.nodes.find((n) => n.id === id)?.collapsed === true;

/**
 * 이 선택에 이 동작을 걸 수 있는가 — 툴바 버튼의 활성 판정이 그대로 이 함수다.
 *
 * 거부 문구는 **스펙 원문**을 쓴다(§4.2:520 *"같은 컨테이너의 요소만 정렬할 수 있습니다"*).
 */
/**
 * 좌표를 쓰는 배치 도구 **전부**가 공유하는 가드 — 정렬·분산(#58)과 간격 균등(#62).
 *
 * `alignScope` 에서 추출했다. 셋 다 free 컨테이너에 `position` 을 쓰는 같은 부류라 거부 조건도
 * 같아야 한다 — 두 벌이 되면 한쪽만 고쳐지고 "먹지 않는 버튼" 이 다시 생긴다.
 */
function coordScope(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  /** `w`·`h` 를 쓰는 동작인가 — 접힘 거부 여부가 갈린다. */
  usesExtent: boolean;
  /** 거부 문구의 동작 이름(스펙 원문을 쓴다). */
  verb: string;
}): { ok: true; ids: NodeId[]; parentId: NodeId | null } | AlignRefusal {
  const { model, scene, targets, usesExtent, verb } = args;
  if (model === null) return refuse("nomodel", "No document yet");

  const ids = alignTargets(targets).filter((id) => rectOf(scene, id) !== undefined);
  if (ids.length < 2) return refuse("few", "Select two or more");

  const parents = new Set(ids.map((id) => model.nodes.get(id)?.parentId ?? null));
  if (parents.size > 1) return refuse("mixed-parent", `Only items in the same container can be ${verb}`);
  const parentId = [...parents][0] ?? null;

  // row/column/grid 부모는 자식 좌표를 **무시한다**(W303). 막지 않으면 dispatch 는 성공하고
  // 소스에 `position` 이 써지는데 화면은 그대로다 — dirty 와 undo 엔트리만 남는 "먹지 않는 버튼"
  // 이 되고 문서에는 죽은 필드가 쌓인다(실측).
  if (isAutoParent(model, parentId)) {
    const mode = model.nodes.get(parentId)?.def.layout?.mode ?? "auto";
    return refuse("managed", `In a ${mode} layout the array order decides placement; positions are ignored`);
  }

  // 접힌 컨테이너의 rect 는 x·y 만 정확하고 **w·h 는 프리셋 축소 카드**다(R15/§5.2). 그것을 쓰는
  // 동작(우·하·중앙·분산·간격)은 펼치는 순간 어긋난다(실측: 우변 32px). 좌·상 정렬은 x·y 만 본다.
  if (usesExtent && ids.some((id) => isCollapsed(scene, id))) {
    return refuse("collapsed", `Items cannot be ${verb} while a container is collapsed; its card is smaller, so they would be off once expanded`);
  }

  return { ok: true, ids, parentId };
}

export function alignScope(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  op: AlignOp;
}): { ok: true; ids: NodeId[]; parentId: NodeId | null } | AlignRefusal {
  const { model, scene, targets, op } = args;
  const common = coordScope({ model, scene, targets, usesExtent: USES_EXTENT[op], verb: "aligned" });
  if (!common.ok) return common;
  const { ids } = common;

  if (op === "distributeH" || op === "distributeV") {
    if (ids.length < 3) return refuse("few", "Select three or more to distribute");
    const rects = ids.map((id) => rectOf(scene, id)!);
    const horiz = op === "distributeH";
    const span = horiz
      ? Math.max(...rects.map((r) => r.x + r.w)) - Math.min(...rects.map((r) => r.x))
      : Math.max(...rects.map((r) => r.y + r.h)) - Math.min(...rects.map((r) => r.y));
    const total = rects.reduce((s, r) => s + (horiz ? r.w : r.h), 0);
    if ((span - total) / (rects.length - 1) < 0) {
      // 겹치게 밀어 넣으면 **순서가 뒤집힌다**(실측). 스펙이 이 경우의 구제책으로 둔 `간격 균등`
      // (§4.2)이 #62 로 구현됐으므로 그쪽으로 보낸다 — 그것은 bbox 를 늘려서 겹침을 피한다.
      return refuse("degenerate", "The items are wider in total than the selected range, so they cannot be distributed evenly. Use `Spacing ▾` in the toolbar");
    }
  }

  return common;
}

/** 정렬 후 목표 절대좌표(왼쪽 위). 축 하나만 바꾸고 나머지는 그대로. */
function targetOrigin(op: AlignOp, r: Rect, box: { l: number; t: number; rgt: number; btm: number }): Vec2 {
  switch (op) {
    case "left": return { x: box.l, y: r.y };
    case "right": return { x: box.rgt - r.w, y: r.y };
    case "hcenter": return { x: (box.l + box.rgt) / 2 - r.w / 2, y: r.y };
    case "top": return { x: r.x, y: box.t };
    case "bottom": return { x: r.x, y: box.btm - r.h };
    case "vcenter": return { x: r.x, y: (box.t + box.btm) / 2 - r.h / 2 };
    default: return { x: r.x, y: r.y }; // 분산은 아래에서 따로
  }
}

/**
 * 분산 목표 — 양끝 고정, 중간 등간격(§4.2).
 *
 * **누적 반올림을 하지 않는다.** exact 로 누적하고 항별로 독립 반올림해야 한다 — 누적하면
 * 7요소에서 오른쪽 끝이 2px 밀린다(실측: 독립 1000 / 누적 998). 양끝은 정의상 정확히 제자리다.
 */
function distributeOrigins(ids: readonly NodeId[], rects: ReadonlyMap<NodeId, Rect>, horiz: boolean): Map<NodeId, Vec2> {
  const sorted = [...ids].sort((a, b) => (horiz ? rects.get(a)!.x - rects.get(b)!.x : rects.get(a)!.y - rects.get(b)!.y));
  const list = sorted.map((id) => rects.get(id)!);
  const start = horiz ? Math.min(...list.map((r) => r.x)) : Math.min(...list.map((r) => r.y));
  const end = horiz ? Math.max(...list.map((r) => r.x + r.w)) : Math.max(...list.map((r) => r.y + r.h));
  const total = list.reduce((s, r) => s + (horiz ? r.w : r.h), 0);
  const gap = (end - start - total) / (list.length - 1);

  const out = new Map<NodeId, Vec2>();
  let cursor = start;
  for (const id of sorted) {
    const r = rects.get(id)!;
    out.set(id, horiz ? { x: cursor, y: r.y } : { x: r.x, y: cursor });
    cursor += (horiz ? r.w : r.h) + gap;
  }
  return out;
}

/** 두 사각형이 겹치는가(경계 접촉은 제외). */
const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export interface OverlapForecast {
  /** 이 정렬 뒤에 겹칠 쌍 수. */
  pairs: number;
  /** 전체 쌍 수 — "21/28" 처럼 규모를 말할 때 쓴다. */
  total: number;
  /** 겹침을 푸는 축(정렬 축과 **수직**). 겹침이 없으면 `null`. */
  remedy: SpacingAxis | null;
}

/**
 * **누르기 전에** 이 정렬이 몇 쌍을 겹치게 하는지(백로그 #64).
 *
 * 겹침은 정렬의 **정상 결과**다 — 한 축만 맞추므로 다른 축이 그대로면 요소가 한 줄로 쌓인다. #58 은
 * 그것을 사후 배너에 세는 데까지만 했고, 그래서 사용자는 **누른 뒤에야** 무슨 일이 났는지 알았다.
 *
 * 실측이 설계를 정했다(minimal 픽스처 최상위 8개, x 로 240px 간격·y 는 거의 같음):
 * - `좌측 정렬` → **21/28 쌍** 겹침 (퍼져 있던 축을 접었다)
 * - `상단 정렬` → **1/28 쌍** (이미 같던 축을 접었다 — 손해가 없다)
 *
 * 즉 재앙과 무해가 **같은 버튼 묶음 안에서 갈리고**, 그 갈림은 누르기 전에 계산할 수 있다. 그래서
 * 진단(W3xx)이 아니라 **툴팁 예보**로 냈다. 진단이 아닌 이유는 둘이다:
 * 1. **구조적으로 불가능하다** — 겹침은 레이아웃 이후의 기하인데 `layout`·`scene` 은 진단을 내보내는
 *    통로가 없고(확인: `Diagnostic` 참조 0건) `validate` 는 문서만 본다(`ResolvedNode` 에 size 가 없다).
 * 2. **소음이다** — 한 번의 정렬이 21건을 쏟으면 진단 패널이 쓸모없어진다.
 *
 * 구제책은 **이미 있다**: 정렬 축과 수직으로 `간격 균등`(#62). 실측 — 좌정렬로 21쌍이 겹친 뒤
 * 세로 균등을 적용하면 **0쌍**이 되고 x=0 한 줄로 정리된다. 그래서 `remedy` 로 그 축을 함께 준다.
 */
export function forecastOverlap(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  op: AlignOp;
}): OverlapForecast {
  const { model, scene, targets, op } = args;
  const scope = alignScope({ model, scene, targets, op });
  if (!scope.ok) return { pairs: 0, total: 0, remedy: null };
  const { ids } = scope;

  const rects = new Map<NodeId, Rect>(ids.map((id) => [id, rectOf(scene, id)!]));
  const after = alignedRects(ids, rects, op);
  let pairs = 0;
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      if (overlaps(after.get(ids[i]!)!, after.get(ids[j]!)!)) pairs += 1;
    }
  }
  // 정렬 축과 **수직**으로 푼다: 가로 정렬(left/hcenter/right)이 접은 것은 x 라 세로로 벌린다.
  const remedy: SpacingAxis | null = pairs === 0 ? null : isHorizontalOp(op) ? "v" : "h";
  return { pairs, total: (ids.length * (ids.length - 1)) / 2, remedy };
}

/** 가로축을 건드리는 op 인가 — `remedy` 축을 고르는 데 쓴다. */
const isHorizontalOp = (op: AlignOp): boolean =>
  op === "left" || op === "hcenter" || op === "right" || op === "distributeH";

/**
 * 정렬 뒤의 절대 rect — `planAlign` 과 `forecastOverlap` 이 **같은 계산**을 써야 한다.
 *
 * 두 벌이면 툴팁이 예보한 수와 배너가 보고한 수가 갈리고, 그건 "경고가 거짓말을 한다" 로 읽힌다.
 */
function alignedRects(
  ids: readonly NodeId[],
  rects: ReadonlyMap<NodeId, Rect>,
  op: AlignOp,
): Map<NodeId, Rect> {
  const all = [...rects.values()];
  const box = {
    l: Math.min(...all.map((r) => r.x)),
    t: Math.min(...all.map((r) => r.y)),
    rgt: Math.max(...all.map((r) => r.x + r.w)),
    btm: Math.max(...all.map((r) => r.y + r.h)),
  };
  const wanted =
    op === "distributeH" || op === "distributeV"
      ? distributeOrigins(ids, rects, op === "distributeH")
      : new Map(ids.map((id) => [id, targetOrigin(op, rects.get(id)!, box)]));
  return new Map(
    ids.map((id) => {
      const r = rects.get(id)!;
      const w = wanted.get(id)!;
      return [id, { x: w.x, y: w.y, w: r.w, h: r.h }];
    }),
  );
}

/** 예보 한 문장 — 툴팁이 쓴다. 겹침이 없으면 `null`(툴팁에 아무 말도 붙이지 않는다). */
export function describeForecast(f: OverlapForecast): string | null {
  if (f.pairs === 0 || f.remedy === null) return null;
  const axis = f.remedy === "v" ? "vertical" : "horizontal";
  return `⚠ Aligning this way overlaps ${f.pairs} of ${f.total} pairs; afterwards, fix it with even ${axis} spacing in \`Spacing ▾\``;
}

export function planAlign(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  op: AlignOp;
  /** 소스가 고칠 수 있는 노드 id(스토어 `writableNodes`) — bake 가 별칭 항목을 건드려 배치 전체가
   * 취소되는 것을 막는다(#57). `bakeTargets` 주석 참조. */
  writable: ReadonlySet<NodeId>;
  /** 절대(월드) 좌표 → 그 부모의 content-box 상대. 스토어가 소유한다(#35). */
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
}): AlignPlan | AlignRefusal {
  const { model, scene, targets, op, toRelativeIn, writable } = args;
  const scope = alignScope({ model, scene, targets, op });
  if (!scope.ok) return scope;
  const { ids, parentId } = scope;
  const m = model!;

  const rects = new Map<NodeId, Rect>(ids.map((id) => [id, rectOf(scene, id)!]));
  const all = [...rects.values()];
  const box = {
    l: Math.min(...all.map((r) => r.x)),
    t: Math.min(...all.map((r) => r.y)),
    rgt: Math.max(...all.map((r) => r.x + r.w)),
    btm: Math.max(...all.map((r) => r.y + r.h)),
  };

  const wanted =
    op === "distributeH" || op === "distributeV"
      ? distributeOrigins(ids, rects, op === "distributeH")
      : new Map(ids.map((id) => [id, targetOrigin(op, rects.get(id)!, box)]));

  // ── bake 먼저. 선택분은 바로 아래에서 새 좌표를 받으므로 제외한다(같은 노드에 op 두 개 금지).
  const selected = new Set(ids);
  const baked = bakeTargets(m, scene, parentId, writable).filter((id) => !selected.has(id));
  const bakeOps: DocPatchOp[] = baked.map((id) => {
    const r = bakeRectOf(scene, id)!;
    const level = m.nodes.get(id)?.parentId ?? null;
    return { op: "node.set", id, field: "position", value: toRelativeIn(level, { x: r.x, y: r.y }) };
  });

  const alignOps: DocPatchOp[] = [];
  let movedCount = 0;
  for (const id of ids) {
    const r = rects.get(id)!;
    const w = wanted.get(id)!;
    const next = toRelativeIn(parentId, w);
    const cur = toRelativeIn(parentId, { x: r.x, y: r.y });
    const unchanged = next.x === cur.x && next.y === cur.y;
    // **안 움직였어도 굳힌다** — 문서에 좌표가 없으면 다음 재계산에서 ELK 가 다시 놓는다.
    if (!unchanged) movedCount += 1;
    if (!unchanged || m.nodes.get(id)?.def.position == null) {
      alignOps.push({ op: "node.set", id, field: "position", value: next });
    }
  }

  // 겹침은 정렬의 **정상 결과**다(한 축만 맞추므로). 막지 않고 센다 — 툴팁이 미리(#64), 배너가 사후에
  // 알린다. **예보와 같은 함수를 쓴다** — 두 벌이면 경고한 수와 보고한 수가 갈린다.
  const forecast = forecastOverlap({ model, scene, targets, op });

  return {
    ok: true,
    ops: [...bakeOps, ...alignOps],
    bakedCount: bakeOps.length,
    movedCount,
    overlapPairs: forecast.pairs,
    remedy: forecast.remedy,
  };
}

/** 결과 한 문장 — 배너가 쓴다. 문장 조립을 UI 층에 두는 관례를 따른다. */
export function describeAlign(plan: AlignPlan): string {
  const parts = [`Moved ${plural(plan.movedCount, "item")}`];
  if (plan.bakedCount > 0) parts.push(`${plural(plan.bakedCount, "position")} fixed in the document`);
  // 겹침을 세는 것으로 끝내지 않고 **푸는 방법을 이름으로** 말한다(#64) — #62 의 분산 거부 문구가
  // `간격 ▾` 를 가리키는 것과 같은 관례다. 숫자만 주면 사용자는 undo 밖에 할 게 없다.
  if (plan.overlapPairs > 0) {
    const axis = plan.remedy === "v" ? "vertical" : "horizontal";
    parts.push(`${plural(plan.overlapPairs, "pair overlaps", "pairs overlap")}; fix it with even ${axis} spacing in \`Spacing ▾\``);
  }
  return `${parts.join(" · ")} · Mod+Z to undo`;
}

// ══════════════════════════════════════════════════════════════════
// 간격 균등 (§4.2 `간격균등 ▾` · 백로그 #62)
// ══════════════════════════════════════════════════════════════════

/**
 * ## 분산과 무엇이 다른가 — **양끝을 안 고정한다**
 *
 * 분산(`distributeH/V`)은 첫·끝을 제자리에 두고 남는 공간을 나눈다. 그래서 **선택 폭 합이 범위보다
 * 크면 수학적으로 불가능**하고(gap 이 음수가 되어 순서가 뒤집힌다) `alignScope` 가 거부한다.
 * 간격 균등은 **첫 요소만 고정하고 뒤를 밀어낸다** — bbox 가 늘어나는 대신 언제나 성립한다.
 * §4.2 가 이것을 분산 옆에 따로 둔 이유가 그것이고, 실측이 그 필요를 확인해 준다:
 *
 * | 그룹 | 분산(H/V) | 간격 균등 |
 * |---|---|---|
 * | minimal 루트 8개 | **둘 다 거부**(-109 / -54) | 가능 |
 * | `cloud` 4개 | **둘 다 거부**(-181 / -69) | 가능 |
 * | `app-server` 3개 | **둘 다 거부**(-160 / -32) | 가능 |
 * | platform 루트 3개 | **둘 다 거부**(-160 / -18) | 가능 |
 *
 * 즉 **픽스처의 free 그룹 어디에서도 분산을 쓸 수 없다**(`svcs`·`llm-path` 는 gap 이 양수지만 관리
 * 배치라 `managed` 로 거부된다). §4.2 의 분산 묶음이 사실상 비어 있고 이것이 그 유일한 구제책이다.
 *
 * ## 겹침이 생기지 않는다
 *
 * 순차 배치라 `gap >= 0` 이면 주축에서 두 요소가 겹칠 수 없다 — `planAlign` 이 `overlapPairs` 를
 * 세는 것과 반대다(정렬은 한 축만 맞춰서 겹침이 정상 결과다). 그래서 이 계획에는 그 필드가 없다.
 */
export type SpacingAxis = "h" | "v";

export interface SpacingPlan {
  ok: true;
  /** bake 와 이동이 undo 1엔트리로 묶인다(R35). */
  ops: DocPatchOp[];
  bakedCount: number;
  movedCount: number;
  /** 적용한 간격. */
  gap: number;
  axis: SpacingAxis;
}

/**
 * 이 선택에 간격 균등을 걸 수 있는가 — 툴바 항목의 활성 판정 그 자체.
 *
 * `usesExtent: true` 다 — 순차 배치가 `w`/`h` 를 읽으므로 접힌 컨테이너의 프리셋 크기를 쓰면
 * 펼치는 순간 어긋난다. **분산과 달리 두 개부터** 된다(양끝 고정이 없어 중간 요소가 필요 없다).
 */
export function spacingScope(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
}): { ok: true; ids: NodeId[]; parentId: NodeId | null } | AlignRefusal {
  return coordScope({ ...args, usesExtent: true, verb: "evenly spaced" });
}

/**
 * 지금 배치의 간격 제안값 — 입력칸의 초기값(§4.2 *"현재 평균 간격으로 균등화"*).
 *
 * **평균이 아니라 양수 인접 간격의 median 이다.** #63 이 같은 문제를 먼저 만났다: 2차원 배치에서
 * 주축으로만 정렬하면 서로 다른 줄의 노드가 인접쌍이 되어 간격이 `-폭` 이 되고, 평균이 음수로
 * 끌려간다(실측: minimal 루트 H 인접 간격 `[-160,-160,20,-160,-160,20,-160]` → 평균 -109 ·
 * 양수 median **20**). 음수 gap 은 스키마·`validate` 를 진단 0건으로 통과하면서 자식을 겹친다.
 *
 * 양수 표본이 아예 없으면(전부 겹쳐 있으면) 엔진 기본값 `24` 를 준다 — `options.ts` 의 그 값이다.
 */
export function suggestGap(args: {
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  axis: SpacingAxis;
}): number {
  const { scene, targets, axis } = args;
  const horiz = axis === "h";
  const rects = alignTargets(targets)
    .map((id) => rectOf(scene, id))
    .filter((r): r is Rect => r !== undefined)
    .sort((a, b) => (horiz ? a.x - b.x : a.y - b.y));
  const gaps: number[] = [];
  for (let i = 1; i < rects.length; i++) {
    const prev = rects[i - 1]!;
    const cur = rects[i]!;
    const g = horiz ? cur.x - (prev.x + prev.w) : cur.y - (prev.y + prev.h);
    if (g > 0) gaps.push(g);
  }
  if (gaps.length === 0) return 24;
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  return Math.round(gaps.length % 2 === 1 ? gaps[mid]! : (gaps[mid - 1]! + gaps[mid]!) / 2);
}

export function planEvenSpacing(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  axis: SpacingAxis;
  /** 소스가 고칠 수 있는 노드 id(스토어 `writableNodes`) — bake 가 별칭 항목을 건드려 배치 전체가
   * 취소되는 것을 막는다(#57). `bakeTargets` 주석 참조. */
  writable: ReadonlySet<NodeId>;
  /** 적용할 간격(px, ≥ 0). UI 가 `suggestGap` 으로 초기값을 채우고 사용자가 고칠 수 있다. */
  gap: number;
  toRelativeIn(parentId: NodeId | null, absolute: Vec2): Vec2;
}): SpacingPlan | AlignRefusal {
  const { model, scene, targets, axis, gap, toRelativeIn, writable } = args;
  const scope = spacingScope({ model, scene, targets });
  if (!scope.ok) return scope;
  const { ids, parentId } = scope;
  const m = model!;
  // 음수는 받지 않는다 — 겹치라는 지시가 되고 진단이 울지 않는다(위 `suggestGap` 주석).
  const step = Math.max(0, Math.round(gap));
  const horiz = axis === "h";

  const rects = new Map<NodeId, Rect>(ids.map((id) => [id, rectOf(scene, id)!]));
  // 주축 오름차순 — 사용자가 보는 순서를 그대로 유지한다(정렬을 바꾸지 않는다).
  const sorted = [...ids].sort((a, b) =>
    horiz ? rects.get(a)!.x - rects.get(b)!.x : rects.get(a)!.y - rects.get(b)!.y,
  );

  // 첫 요소는 제자리, 그 뒤로 `이전 끝 + step`. 부축은 건드리지 않는다.
  const wanted = new Map<NodeId, Vec2>();
  let cursor = horiz ? rects.get(sorted[0]!)!.x : rects.get(sorted[0]!)!.y;
  for (const id of sorted) {
    const r = rects.get(id)!;
    wanted.set(id, horiz ? { x: cursor, y: r.y } : { x: r.x, y: cursor });
    cursor += (horiz ? r.w : r.h) + step;
  }

  // 정렬과 **같은 이유로** 굳힌다 — 좌표를 새로 쓰는 편집은 ELK 입력을 바꿔 비선택 형제를 날린다
  // (이 파일 머리 표). 선택분은 바로 아래에서 새 좌표를 받으므로 제외한다.
  const selected = new Set(ids);
  const baked = bakeTargets(m, scene, parentId, writable).filter((id) => !selected.has(id));
  const bakeOps: DocPatchOp[] = baked.map((id) => {
    const r = bakeRectOf(scene, id)!;
    const level = m.nodes.get(id)?.parentId ?? null;
    return { op: "node.set", id, field: "position", value: toRelativeIn(level, { x: r.x, y: r.y }) };
  });

  const moveOps: DocPatchOp[] = [];
  let movedCount = 0;
  for (const id of ids) {
    const r = rects.get(id)!;
    const next = toRelativeIn(parentId, wanted.get(id)!);
    const cur = toRelativeIn(parentId, { x: r.x, y: r.y });
    const unchanged = next.x === cur.x && next.y === cur.y;
    if (!unchanged) movedCount += 1;
    // **안 움직였어도 굳힌다** — 문서에 좌표가 없으면 다음 재계산에서 ELK 가 다시 놓는다(정렬과 같다).
    if (!unchanged || m.nodes.get(id)?.def.position == null) {
      moveOps.push({ op: "node.set", id, field: "position", value: next });
    }
  }

  return { ok: true, ops: [...bakeOps, ...moveOps], bakedCount: bakeOps.length, movedCount, gap: step, axis };
}

export function describeSpacing(plan: SpacingPlan): string {
  const parts = [`Set ${plan.axis === "h" ? "horizontal" : "vertical"} spacing to ${plan.gap} · moved ${plural(plan.movedCount, "item")}`];
  if (plan.bakedCount > 0) parts.push(`${plural(plan.bakedCount, "position")} fixed in the document`);
  return `${parts.join(" · ")} · Mod+Z to undo`;
}
