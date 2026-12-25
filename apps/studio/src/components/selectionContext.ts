/**
 * 선택 컨텍스트 스택 — 03-ux §3.1 클릭 규칙 · §3.3 진입/탈출 · §1.4 브레드크럼 (백로그 #61).
 *
 * **컨텍스트는 "지금 무엇의 안에 있는가" 하나다.** 스펙이 "스택" 이라고 부르지만 스택을 들 필요가
 * 없다 — 컨텍스트를 바꾸는 경로 셋(더블클릭/Enter 진입 · 컨텍스트 밖 클릭 · 브레드크럼 세그먼트
 * 클릭) 모두 **목표 컨테이너를 직접 지정**하고, 탈출은 부모 하나 위다. 조상 체인이 곧 스택이라
 * `contextId` 에서 파생하면 된다. 별도 배열을 들면 그것과 문서가 어긋나는 상태(지워진 중간 노드,
 * 접힌 조상)를 따로 관리해야 하는데, 파생하면 그 상태가 존재할 수 없다.
 *
 * **정본은 `Scene` 이다**(문서가 아니라). 컨텍스트는 화면의 개념이고, scene 이 접힘·뷰 숨김을 이미
 * 반영한다 — 접힌 컨테이너의 자식은 scene 에 `hidden` 으로 있으므로 "직계 자식" 을 물으면 자동으로
 * 빠진다. 예외는 `pruneContext` 하나다: **지워진** 노드는 scene 에 아예 없어서 조상 체인을 문서에서
 * 읽어야 한다(`visibleTarget` 이 같은 이유로 doc 을 함께 받는다).
 *
 * ## §3.1 클릭 규칙이 이 파일의 이유다
 *
 * 스펙: *"클릭 = **현재 선택 컨텍스트의 직계 자식 중 최상단** 요소 선택 (Figma 프레임 규칙)"*.
 * 이 리포는 오늘 히트한 것을 그대로 선택했다(`applyClick` 은 대상을 손대지 않는다) — 즉 §3.1 의
 * 클릭 행은 **미구현이었고**, 컨텍스트 없이는 구현할 수도 없었다. 그래서 #61 은 제스처를 더하는
 * 작업이 아니라 **클릭의 의미를 바꾸는** 작업이다.
 *
 * 02-boxmodel §5-2 는 반대 순서(*"리프 > 가장 깊은 컨테이너의 헤더/테두리 > 캔버스"*)를 적어 두었고
 * 그 충돌은 판결이 없었다 — **R41** 로 ux 채택을 기록했다(그 문단이 "컨텍스트가 없다" 는 전제로
 * 쓰였기 때문). 깊은 것을 직접 고르는 길은 `Alt+클릭`(R42)과 진입(R24)이 맡는다.
 */
import { plural } from "@archflow/core";
import type { ArchDoc, NodeId, Scene, SceneNode } from "@archflow/core";
import { ancestorChain, type SelectionTarget } from "../selectionVisibility.js";

/** `null` = 루트 컨텍스트(최상위 노드들이 직계 자식). */
export type ContextId = NodeId | null;

const visible = (scene: Scene): SceneNode[] => scene.nodes.filter((n) => !n.hidden);

const nodeIn = (scene: Scene, id: NodeId): SceneNode | undefined =>
  scene.nodes.find((n) => n.id === id && !n.hidden);

/**
 * 컨텍스트의 **직계 자식** — 보이는 것만, **scene 순서**대로.
 *
 * scene 은 부모 선행 topological 정렬이고 한 부모 안에서는 문서 순서를 지킨다(§7 어댑터 계약).
 * §3.1 의 `Tab` 이 *"문서 순서"* 를 요구하므로 이 순서에 의존한다 — 픽스처로 고정해 둔다.
 */
export function directChildren(scene: Scene | null, contextId: ContextId): SceneNode[] {
  if (scene === null) return [];
  return visible(scene).filter((n) => n.parentId === (contextId ?? null));
}

/**
 * 컨텍스트의 조상 체인 — **바깥에서 안으로**, 컨텍스트 자신이 마지막. 루트는 포함하지 않는다
 * (브레드크럼이 `루트` 세그먼트를 직접 그린다 — §1.4 의 `루트 > 앱 서버 (EC2) > 서비스`).
 */
export function contextChain(scene: Scene | null, contextId: ContextId): NodeId[] {
  if (scene === null || contextId === null) return [];
  const out: NodeId[] = [];
  let cur: NodeId | null = contextId;
  const guard = new Set<NodeId>(); // 순환 방어 — scene 이 깨져도 무한 루프는 만들지 않는다
  while (cur !== null && !guard.has(cur)) {
    guard.add(cur);
    const n = nodeIn(scene, cur);
    if (n === undefined) break;
    out.push(n.id);
    cur = n.parentId;
  }
  return out.reverse();
}

/** `id` 가 컨텍스트의 **자손**인가. 루트 컨텍스트는 보이는 전부를 담는다. 자기 자신은 자손이 아니다. */
export function isInContext(scene: Scene | null, contextId: ContextId, id: NodeId): boolean {
  if (scene === null) return false;
  if (contextId === null) return nodeIn(scene, id) !== undefined;
  let cur = nodeIn(scene, id)?.parentId ?? null;
  const guard = new Set<NodeId>();
  while (cur !== null && !guard.has(cur)) {
    if (cur === contextId) return true;
    guard.add(cur);
    cur = nodeIn(scene, cur)?.parentId ?? null;
  }
  return false;
}

/**
 * §3.1 클릭 규칙의 핵심 — `id` 를 **컨텍스트의 직계 자식**까지 끌어올린다.
 * `id` 가 컨텍스트의 자손이 아니면 `null`(= 컨텍스트 밖 클릭, `resolveClick` 이 처리).
 */
export function hoistToContext(scene: Scene | null, contextId: ContextId, id: NodeId): NodeId | null {
  if (scene === null) return null;
  let cur = nodeIn(scene, id);
  const guard = new Set<NodeId>();
  while (cur !== undefined && !guard.has(cur.id)) {
    if ((cur.parentId ?? null) === (contextId ?? null)) return cur.id;
    guard.add(cur.id);
    cur = cur.parentId === null ? undefined : nodeIn(scene, cur.parentId);
  }
  return null;
}

export interface ClickResolution {
  /** 이 클릭 뒤의 컨텍스트 — 바뀌지 않으면 입력과 같다. */
  contextId: ContextId;
  /** 실제로 선택될 대상. */
  target: SelectionTarget;
  /** 컨텍스트가 바뀌었나(배너·브레드크럼 갱신 판단용). */
  contextChanged: boolean;
}

/**
 * 클릭 한 번의 **컨텍스트 해석**. 무엇이 선택되고 컨텍스트가 어디로 가는지를 한 곳에서 정한다.
 *
 * - `deep`(`Alt+클릭`, R42): 컨텍스트를 **무시하고** 히트한 것을 그대로. 컨텍스트는 안 바뀐다 —
 *   §3.1 이 *"컨텍스트 무시"* 라고만 적었고, 깊은 것을 하나 집으려고 스코프까지 옮기면 다음 클릭이
 *   엉뚱한 곳을 고른다.
 * - 히트가 컨텍스트의 자손: 직계 자식까지 끌어올린다(§3.1).
 * - 그 밖(형제·조상·컨텍스트 자신): §3.3 *"클릭하면 컨텍스트가 그 요소의 부모로 자동 전환"* —
 *   컨텍스트를 히트의 부모로 옮기고 히트를 그대로 선택한다. 옮긴 컨텍스트에서 보면 히트는 직계
 *   자식이므로 규칙과 어긋나지 않는다. **컨텍스트 자신을 클릭하는 것도 이 분기다** — 자기 자신은
 *   자기 자손이 아니라서, 안에 있던 컨테이너를 누르면 한 칸 밖으로 나온다(Figma 동일).
 *
 * 엣지 클릭은 컨텍스트를 건드리지 않는다 — §3.1 의 엣지 행은 스코프를 말하지 않고, 엣지는 서로 다른
 * 컨텍스트의 노드를 잇는 것이라 "엣지의 부모" 가 정의되지 않는다.
 */
export function resolveClick(args: {
  scene: Scene | null;
  contextId: ContextId;
  hit: SelectionTarget;
  deep?: boolean;
}): ClickResolution {
  const { scene, contextId, hit, deep = false } = args;
  const same = { contextId, target: hit, contextChanged: false };
  if (hit.kind === "edge" || scene === null || deep) return same;

  const hoisted = hoistToContext(scene, contextId, hit.id);
  if (hoisted !== null) return { contextId, target: { kind: "node", id: hoisted }, contextChanged: false };

  const node = nodeIn(scene, hit.id);
  if (node === undefined) return same; // 안 보이는 것은 애초에 클릭될 수 없다 — 방어만
  const next = node.parentId ?? null;
  return { contextId: next, target: hit, contextChanged: next !== contextId };
}

export type EnterRefusal = { ok: false; reason: "notfound" | "leaf" | "collapsed" | "empty" | "same"; message: string };
export type EnterOk = { ok: true; contextId: NodeId };

/**
 * §3.3 컨텍스트 진입(더블클릭 / 선택된 컨테이너에서 `Enter`) — R24 가 일반 더블클릭을 여기로 배정했다.
 *
 * 거부 사유가 넷이다. 전부 **들어가면 빈 스코프가 되는** 경우이고, 그때 6% 스크림은 화면 전체를
 * 눌러 버리면서 고를 것은 하나도 없는 상태를 만든다.
 * - `leaf`: 리프의 더블클릭은 §3.1 이 **라벨 인라인 편집**에 배정했다(백로그 #66, 미구현). 여기서
 *   삼켜 버리면 #66 이 왔을 때 이 함수가 조용히 가로막는다 — 사유를 따로 두어 호출부가 갈래를
 *   고를 수 있게 한다.
 * - `collapsed`: 접힌 컨테이너의 자식은 화면에 없다. 펼치는 것으로 대신하지 **않는다** — R24 가
 *   collapse 토글을 `Alt+더블클릭`·chevron·`Mod+.` 로 배정했고, 일반 더블클릭이 접힘까지 건드리면
 *   그 배정이 무의미해진다. 문구로 `Mod+.` 를 안내한다.
 */
export function enterContext(scene: Scene | null, id: NodeId, current: ContextId): EnterOk | EnterRefusal {
  const node = scene === null ? undefined : nodeIn(scene, id);
  if (node === undefined) return { ok: false, reason: "notfound", message: "That item is not on screen" };
  if (id === current) return { ok: false, reason: "same", message: "Already inside it" };
  if (!node.isContainer) {
    return { ok: false, reason: "leaf", message: "You cannot go inside a leaf; edit its label with double-click, Enter, or F2 (03-ux §3.1)" };
  }
  if (node.collapsed) {
    return { ok: false, reason: "collapsed", message: `"${node.label}" is collapsed; expand it with Mod+. first` };
  }
  if (directChildren(scene, id).length === 0) {
    return { ok: false, reason: "empty", message: `"${node.label}" has no visible children` };
  }
  return { ok: true, contextId: id };
}

export interface EntryPlan {
  ok: true;
  contextId: NodeId;
  /** 진입 직후 선택할 것 — §3.1 *"진입 후 그 안에서 커서 아래 자식 선택"*. 없으면 선택 해제. */
  select: SelectionTarget | null;
}

/**
 * 더블클릭 한 번의 **진입 계획** — §3.1 더블클릭 행 전체를 구현한다:
 * *"컨테이너면 **컨텍스트 진입**(3.3) 후 그 안에서 커서 아래 자식 선택"*.
 *
 * **한 번에 한 단계만 내려간다.** 커서 아래가 `magazine` 이어도 루트에서 들어가는 곳은 `aws-prod`
 * 다 — 커서가 가리키는 것을 담은 **현재 컨텍스트의 직계 자식**이 진입 대상이다. 이유 셋:
 * - `Esc` 가 한 단계만 나오므로(§3.3 ④) 대칭이다. 안 그러면 세 단계를 한 번에 들어갔다가 나올 때는
 *   세 번 눌러야 한다.
 * - 브레드크럼이 **경로**를 보여 주는 것이 그 점진적 하강을 전제한다(§1.4).
 * - 스펙 문장의 뒷부분이 그때만 의미를 갖는다: 진입한 곳의 *"커서 아래 자식"* 을 고르면 그것이 다음
 *   진입 대상이 되어 더블클릭을 반복하면 한 칸씩 내려간다. 한 번에 최하단으로 뛰면 그 문구가 늘
 *   커서 아래 그 요소 자신을 뜻해 무의미해진다.
 *
 * 실측으로 확인한 함정: RF 의 `onNodeDoubleClick` 은 **커서 아래 가장 깊은 노드**를 준다(컨테이너
 * 몸통이 클릭을 흡수하므로 자식이 없는 자리에서는 그 컨테이너). 그래서 히트 그대로 들어가면 루트에서
 * `svcs` 를 더블클릭했을 때 브레드크럼이 단번에 `루트 › AWS 운영망 › 앱 서버 (EC2) › 서비스` 가 됐다.
 */
export function planContextEntry(args: {
  scene: Scene | null;
  contextId: ContextId;
  hitId: NodeId;
}): EntryPlan | EnterRefusal {
  const { scene, contextId, hitId } = args;
  // 컨텍스트 밖을 더블클릭했으면 먼저 클릭 규칙이 스코프를 옮긴다(§3.3) — 그 스코프에서 다시 센다.
  const base = isInContext(scene, contextId, hitId)
    ? contextId
    : (resolveClick({ scene, contextId, hit: { kind: "node", id: hitId } }).contextId);
  const step = hoistToContext(scene, base, hitId);
  if (step === null) {
    // 히트 자신이 그 스코프의 컨테이너였다(= 컨텍스트 자신을 더블클릭). 그것으로 들어간다.
    const r = enterContext(scene, hitId, contextId);
    return r.ok ? { ok: true, contextId: r.contextId, select: null } : r;
  }
  const r = enterContext(scene, step, contextId);
  if (!r.ok) return r;
  // 진입한 스코프에서 커서 아래 자식 — 히트가 그 스코프의 자손일 때만 있다.
  const child = hoistToContext(scene, step, hitId);
  return { ok: true, contextId: r.contextId, select: child === null ? null : { kind: "node", id: child } };
}

/** §3.3 ESC ④ / 브레드크럼 — 컨텍스트 한 단계 밖으로. 루트면 그대로 `null`. */
export function exitContext(scene: Scene | null, contextId: ContextId): ContextId {
  if (contextId === null || scene === null) return null;
  return nodeIn(scene, contextId)?.parentId ?? null;
}

/**
 * 컨텍스트가 **살아 있는지** 확인해 가장 가까운 유효 조상으로 내린다 — `pruneHidden` ·
 * `pruneSelection` · `pruneActiveView`(#75) 와 같은 부류다.
 *
 * 컨텍스트는 문서 편집을 그냥 통과하는 세션 상태다. 안에 있던 컨테이너를 지우거나 조상을 접으면
 * 죽은 id 가 남고, 그러면 브레드크럼이 없는 이름을 그리고 `Mod+A`·러버밴드가 **아무것도** 못 고른다
 * (직계 자식이 0개다) — 화면에는 이유가 없다.
 *
 * **scene 만으로는 부족하다.** 지워진 노드는 scene 에 없어서 부모를 물을 수 없으므로 조상 체인은
 * 문서에서 읽는다(`visibleTarget` 과 같은 이유·같은 도구). 조상 중 보이는 **컨테이너**로 내리고,
 * 없으면 루트다 — 리프로 내리면 들어갈 수 없는 컨텍스트가 되어 규칙이 깨진다.
 */
export function pruneContext(doc: ArchDoc | null, scene: Scene | null, contextId: ContextId): ContextId {
  if (contextId === null || scene === null) return null;
  const live = nodeIn(scene, contextId);
  if (live !== undefined && live.isContainer && !live.collapsed) return contextId;
  for (const ancestor of ancestorChain(doc?.nodes, contextId)) {
    const n = nodeIn(scene, ancestor);
    if (n !== undefined && n.isContainer && !n.collapsed) return ancestor;
  }
  return null;
}

/**
 * §3.1 `Tab` / `Shift+Tab` — 현재 컨텍스트 안에서 형제 순환(문서 순서). 끝에서 돌아온다.
 *
 * 기준점은 **선택 안의 직계 자식 하나**다. 선택이 비었거나 컨텍스트 밖이면 첫(또는 마지막) 형제를
 * 준다 — 순환의 시작점이 있어야 첫 `Tab` 이 무동작으로 보이지 않는다.
 */
export function cycleSibling(
  scene: Scene | null,
  contextId: ContextId,
  selected: readonly SelectionTarget[],
  dir: 1 | -1,
): NodeId | null {
  const sibs = directChildren(scene, contextId);
  if (sibs.length === 0) return null;
  const ids = sibs.map((n) => n.id);
  const from = selected.filter((t) => t.kind === "node").map((t) => t.id).find((id) => ids.includes(id));
  if (from === undefined) return dir === 1 ? ids[0]! : ids[ids.length - 1]!;
  const at = ids.indexOf(from);
  return ids[(at + dir + ids.length) % ids.length]!;
}

/** §3.1 `Mod+A` — 현재 컨텍스트의 직계 자식 전체. */
export function selectAllInContext(scene: Scene | null, contextId: ContextId): SelectionTarget[] {
  return directChildren(scene, contextId).map((n) => ({ kind: "node", id: n.id }) as SelectionTarget);
}

/**
 * §3.1 러버밴드 — RF 가 준 id 집합을 **현재 컨텍스트의 직계 자식으로 필터**한다(승격 아님).
 *
 * 승격이면 안 된다: 컨테이너 하나를 스치면 그 안의 자식 넷이 전부 그 컨테이너로 뭉개져 "4개 선택"
 * 이 "1개" 가 된다 — `pruneSelection` 주석이 기록한 N→1 붕괴와 같은 함정이다. 엣지는 그대로 둔다
 * (§3.1 이 엣지 혼합 선택을 허용하고, 엣지에는 컨텍스트가 없다).
 */
export function filterToContext(
  scene: Scene | null,
  contextId: ContextId,
  targets: readonly SelectionTarget[],
): SelectionTarget[] {
  const ids = new Set(directChildren(scene, contextId).map((n) => n.id));
  return targets.filter((t) => t.kind === "edge" || ids.has(t.id));
}

/**
 * **로빙 tabindex 의 그 하나**(백로그 #78) — 캔버스가 가질 **단 하나의 탭 스톱**.
 *
 * #61 이 RF 의 `nodesFocusable` 를 껐다(RF 가 포커스된 노드의 `Esc`/`Enter` 로 자기 내부 선택을 직접
 * 바꿔 우리 장부와 갈렸다). 그 전에는 픽스처 18노드가 **전부** 탭 스톱이라 `Tab` 을 18번 눌러야 캔버스를
 * 지나갈 수 있었고, 그러면서 선택은 하나도 안 바뀌었다 — 접근성이 있는 척만 하는 상태였다.
 *
 * 로빙 규칙: **현재 컨텍스트의 직계 자식 중 하나만 `tabIndex=0`**, 나머지 직계 자식은 `-1`(프로그램적
 * 포커스는 가능, 탭 순서에는 없음), 스코프 밖 노드는 아예 탭 대상이 아니다. 그 하나는 `cycleSibling` 이
 * 기준점으로 쓰는 것과 **같은 것**이다 — 선택된 직계 자식, 없으면 첫 형제. 두 규칙이 갈리면 `Tab` 을
 * 눌렀을 때 포커스와 선택이 다른 곳으로 간다.
 */
export function rovingTabIndex(
  scene: Scene | null,
  contextId: ContextId,
  selected: readonly SelectionTarget[],
): NodeId | null {
  const sibs = directChildren(scene, contextId);
  if (sibs.length === 0) return null;
  const ids = sibs.map((n) => n.id);
  const chosen = selected.filter((t) => t.kind === "node").map((t) => t.id).find((id) => ids.includes(id));
  return chosen ?? ids[0]!;
}

/** 배너 문구 — 진입/탈출을 말로 확인해 준다(다른 도구들의 `describe*` 와 같은 결). */
export function describeContext(scene: Scene | null, contextId: ContextId): string {
  if (contextId === null) return "Root context: selecting top-level items";
  const label = (scene === null ? undefined : nodeIn(scene, contextId))?.label ?? contextId;
  const n = directChildren(scene, contextId).length;
  return `Inside "${label}": selecting its ${plural(n, "direct child", "direct children")} · Esc to go out`;
}
