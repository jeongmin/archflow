/**
 * 엣지 생성 정책 — 연결 도구(03-ux §8.1)가 쓰는 순수 판정.
 *
 * 이 모듈이 없던 동안 **캔버스에서 엣지를 만들 방법이 아예 없었다**. 노드 쪽은 갖춰져 있었는데
 * (팔레트 생성·순서 변경·재부모화) 다이어그램의 나머지 절반인 관계는 소스를 직접 타이핑하는
 * 것이 유일한 경로였다. `onConnect` 도, UI 에서 `edge.add` 를 내는 곳도 없었다.
 *
 * **거부 사유가 스펙보다 하나 많다.** §8.1 은 둘(자기 자신·중복)만 적지만 이 리포에는 조상↔자손
 * 엣지가 **E211 오류**다(R12 — 포함 관계에서 라우팅이 정의되지 않는다). 만들게 두면 만드는 순간
 * 빨간 진단이 뜨므로 생성 시점에 막는다. 그래서 거부 사유는 전부 "이걸 만들면 문서가 어떻게
 * 잘못되는가" 와 1:1 로 대응한다 — `self`=E206, `hierarchy`=E211, `kind`=E203, `missing`=E201.
 * 유일한 예외가 `duplicate` 로, 이것만 진단이 없는 **UI 전용** 규칙이다(§8.1).
 */
import { DEFAULTS, type DocPatchOp, type EdgeDef, type NodeId, type Rect, type ResolvedModel, type Vec2 } from "@archflow/core";
import { route } from "@archflow/routing";

/** 문서 기본 kind. `resolve` 가 이 상수를 쓰므로(doc.defaults 가 아니라) 생략의 의미가 곧 이 값이다. */
export const DEFAULT_KIND: string = DEFAULTS.edge.kind ?? "default";

export type EdgeRefusalReason = "self" | "duplicate" | "hierarchy" | "kind" | "missing";

/**
 * 연결 도구의 모드 상태(§8.1). `null` = 도구 꺼짐.
 *
 * 팔레트 버튼과 캔버스 클릭이 같은 상태를 봐야 하므로 App 이 갖고 둘에 내려 준다.
 */
export interface ConnectMode {
  /** 소스로 찍힌 노드. `null` = 아직 소스를 기다린다. */
  source: NodeId | null;
  /** 만들 엣지의 kind. `Tab` 으로 순환하고 팔레트 스와치로 고른다. */
  kind: string;
  /**
   * 포트 점 드래그로 열린 세션(#49) — 놓으면 끝난다. 연결 도구(E)와 판정·고스트를 공유하지만
   * 팔레트 버튼은 켜지지 않고 `Esc` 한 번에 끝난다([[connectDrag]]).
   */
  drag?: boolean;
}

/**
 * 새 엣지를 **선택하지 않는다** — 그래서 파생 id 를 예측하지 않는다. §8.1 의 연속 배선에서
 * 매번 인스펙터가 열리면 배선이 끊기고, 어차피 kind/label 편집이 아직 없다(§8.2 미구현).
 */
export interface EdgePlan {
  ok: true;
  ops: DocPatchOp[];
}

export interface EdgeRefusal {
  ok: false;
  reason: EdgeRefusalReason;
  /** 사용자에게 그대로 보여 줄 문장(§8.1 "토스트"). */
  message: string;
}

export interface KindOption {
  name: string;
  /** 견본 색 — 팔레트의 kind 스와치가 그대로 쓴다(§8.2 "색 견본"). */
  color: string;
  label: string;
}

const refuse = (reason: EdgeRefusalReason, message: string): EdgeRefusal => ({ ok: false, reason, message });

/** `ancestor` 가 `of` 의 조상인가 — E211 판정용. 부모 체인만 걸어 올라간다. */
export function isAncestor(model: ResolvedModel, ancestor: NodeId, of: NodeId): boolean {
  let cur = model.nodes.get(of)?.parentId ?? null;
  while (cur !== null) {
    if (cur === ancestor) return true;
    cur = model.nodes.get(cur)?.parentId ?? null;
  }
  return false;
}

/** `kind` 표기 — 기본 kind 는 문장에서 생략한다(파일에 안 쓰는 것과 같은 이유). */
const kindSuffix = (kind: string): string => (kind === DEFAULT_KIND ? "" : ` : ${kind}`);

/**
 * 두 노드를 잇는 op 를 계획한다. 만들 수 없으면 이유를 돌려준다 — 던지지 않는다.
 *
 * `kind` 가 기본값이면 **파일에 쓰지 않는다**(P5: 스타일은 이름으로, 기본은 생략). io 는 이 op 를
 * EdgeString 단축표기(`"a -> b"`)로 기록하므로 손으로 쓴 문서와 같은 모양이 된다.
 */
export function planEdgeCreation(args: {
  model: ResolvedModel | null;
  from: NodeId;
  to: NodeId;
  /** `kinds` 의 키. 기본 kind 면 생략되어 기록된다. */
  kind: string;
}): EdgePlan | EdgeRefusal {
  const { model, from, to, kind } = args;
  if (model === null) return refuse("missing", "No document yet");
  if (!model.nodes.has(from)) return refuse("missing", `No such node: "${from}"`);
  if (!model.nodes.has(to)) return refuse("missing", `No such node: "${to}"`);
  // 자기 루프 먼저 — 조상 판정보다 앞이어야 한다(자기 자신은 자기 조상이 아니라서 안 걸린다).
  if (from === to) return refuse("self", `A node cannot connect to itself: "${from}"`);
  if (!model.kinds.has(kind)) return refuse("kind", `The document has no such kind: "${kind}"`);
  if (isAncestor(model, from, to) || isAncestor(model, to, from)) {
    return refuse("hierarchy", `A container cannot connect to its own descendant: "${from}" ↔ "${to}" [R12]`);
  }
  // 중복은 **kind 까지 같을 때만**이다(§8.1) — 같은 쌍을 다른 kind 로 잇는 것은 정상이다.
  if (model.edges.some((e) => e.from === from && e.to === to && e.kind === kind)) {
    return refuse("duplicate", `This connection already exists: "${from}" → "${to}"${kindSuffix(kind)}`);
  }
  const edge: EdgeDef = kind === DEFAULT_KIND ? { from, to } : { from, to, kind };
  return { ok: true, ops: [{ op: "edge.add", edge }] };
}

/**
 * 문서가 정의한 kind 목록 — 연결 도구의 kind 선택이 쓴다.
 *
 * `resolve` 가 `default` 를 먼저 넣고 그 뒤에 문서 순서로 채우므로 Map 순서를 그대로 쓴다.
 * 스펙 §8.1 은 "7종 순환" 이라고 적지만 **내장 kind 는 `default` 1종**이고(01-schema §4.3)
 * 7종은 프로토타입 문서가 정의한 것이다 — 그래서 고정 7개가 아니라 이 문서의 kind 를 순환한다.
 */
export function kindOptions(model: ResolvedModel | null): KindOption[] {
  if (model === null) return [];
  return [...model.kinds].map(([name, k]) => ({ name, color: k.color, label: k.label === "" ? name : k.label }));
}

/** kind 순환(§8.1 `Tab`). 목록에 없는 현재 값이면 양 끝에서 들어간다 — 문서가 바뀌어 사라진 경우. */
export function cycleKind(names: readonly string[], current: string, dir: 1 | -1): string {
  if (names.length === 0) return current;
  const i = names.indexOf(current);
  if (i < 0) return (dir === 1 ? names[0] : names[names.length - 1])!;
  return names[(i + dir + names.length) % names.length]!;
}

/** 목록에 없는 kind 를 안전한 값으로 되돌린다 — 파일을 바꿔 kind 가 사라졌을 때. */
export function normalizeKind(names: readonly string[], current: string): string {
  if (names.includes(current)) return current;
  return names.includes(DEFAULT_KIND) ? DEFAULT_KIND : (names[0] ?? DEFAULT_KIND);
}

/**
 * 고스트 라인의 `d` — **실제 엣지와 같은 라우터**를 쓴다. 커서는 크기 0 사각형으로 넘긴다:
 * `borderIntersection` 이 폭·높이 0 을 중심점으로 되돌리므로 부착점이 커서 그 자리가 된다.
 *
 * 타깃 노드 위에 있을 때는 그 노드의 rect 를 넘겨 **확정될 엣지와 같은 경로**를 미리 보여 준다.
 */
export function ghostPath(source: Rect, target: Rect | Vec2): string {
  const rect: Rect = "w" in target ? target : { x: target.x, y: target.y, w: 0, h: 0 };
  return route({
    source,
    target: rect,
    sourceSideHint: "auto",
    targetSideHint: "auto",
    routing: "orthogonal",
  }).svgPath;
}
