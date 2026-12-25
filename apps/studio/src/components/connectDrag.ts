/**
 * 엣지 **드래그** 생성(03-ux §8.1 기본 경로 · #49)의 순수 계층 — 포트 점 자리, 휠 kind 순환, Esc 단계.
 *
 * **포트 점만 연결을 시작한다**(2026-12-16 결정). 스펙의 "테두리 임의 지점" 은 컨테이너 보더 그립과
 * 리사이즈 핸들이 이미 쓰는 링이고, 드래그 수식키는 셋 다 배정돼 있다(Shift 선택 · Alt 복제 · Mod
 * 거들지 않기). 나머지 테두리는 하던 일을 그대로 한다.
 *
 * 판정·커밋·고스트는 연결 도구(E)와 같은 것을 쓴다([[edgeCreation]]) — 드래그는 `ConnectMode.drag`
 * 가 켜진 연결 도구 세션이고, 놓으면 세션이 끝난다.
 */
import type { NodeId, Rect, ResolvedModel, Side, Vec2 } from "@archflow/core";
import { isAncestor, type ConnectMode } from "./edgeCreation.js";
import type { EscapeState } from "../escape.js";

/** 보이는 지름(§8.1 "지름 10px") — 화면 px. */
export const PORT_DOT = 10;
/** 잡히는 지름 — 보이는 점보다 조금 넉넉하게. */
export const PORT_HIT = 16;
/** 이만큼 움직여야 드래그다(화면 px). 그 전에 떼면 노드 클릭으로 넘긴다. */
export const DRAG_THRESHOLD = 4;
/**
 * 짧은 변이 화면에서 이보다 작으면 점을 그리지 않는다 — 점이 노드를 덮어 선택·이동할 자리가 없어진다.
 * 그 배율에서는 연결 도구(E)를 쓴다.
 */
export const PORT_MIN_SIDE = 28;

export interface PortPoint {
  side: Side;
  at: Vec2;
}

/** 네 변 가운데의 포트 점(flow 좌표). 너무 작게 보이는 노드면 빈 배열. */
export function portPoints(rect: Rect, zoom: number): PortPoint[] {
  if (Math.min(rect.w, rect.h) * zoom < PORT_MIN_SIDE) return [];
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  return [
    { side: "top", at: { x: cx, y: rect.y } },
    { side: "right", at: { x: rect.x + rect.w, y: cy } },
    { side: "bottom", at: { x: cx, y: rect.y + rect.h } },
    { side: "left", at: { x: rect.x, y: cy } },
  ];
}

export function passedThreshold(from: Vec2, to: Vec2): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) >= DRAG_THRESHOLD;
}

/**
 * 커서 아래 노드를 드롭 대상으로 볼 것인가. 출발 노드 자신과 **그것을 감싼 컨테이너**는 빈 공간이다.
 *
 * 컨테이너는 안쪽 빈 곳까지 자기 영역으로 잡히므로, 걸러 내지 않으면 부모 안에서 끄는 내내 부모에
 * 무효 테가 뜨고 조금 끌다 놓아도 "포함 관계" 거부가 나온다. §8.1 의 "빈 공간에 드롭 = 취소" 가 이
 * 자리의 뜻이다. 반대 방향(컨테이너 → 자기 자식)은 노드를 콕 집은 것이라 거부 사유를 알린다.
 */
export function dragTarget(model: ResolvedModel | null, from: NodeId, hit: NodeId | null): NodeId | null {
  if (hit === null || hit === from) return null;
  return model !== null && isAncestor(model, hit, from) ? null : hit;
}

/** 마우스 휠 한 칸(보통 100)은 한 번, 트랙패드의 잔 델타는 모아서 한 번. */
const WHEEL_STEP = 60;

/**
 * 드래그 중 휠 = kind 순환(§8.1). 누적 델타를 받아 이번에 넘길 방향과 남은 누적을 돌려준다.
 * 한 이벤트가 아무리 커도 한 칸만 넘긴다 — 관성 스크롤이 목록을 몇 바퀴 돌리지 않게.
 */
export function wheelKindStep(acc: number, deltaY: number): { acc: number; step: 1 | -1 | 0 } {
  // 방향을 바꾸면 쌓인 것을 버린다 — 아니면 되돌리는 첫 칸이 먹힌다.
  const next = Math.sign(acc) === -Math.sign(deltaY) ? deltaY : acc + deltaY;
  if (Math.abs(next) < WHEEL_STEP) return { acc: next, step: 0 };
  return { acc: 0, step: next > 0 ? 1 : -1 };
}

/**
 * `Esc` 사다리가 볼 연결 상태. 드래그는 소스가 찍혀 있어도 `idle` 이다 — 소스만 비우면 도구가
 * 켜진 채 남는데, 사용자는 도구를 켠 적이 없다.
 */
export function connectEscapeState(connect: ConnectMode | null): EscapeState["connect"] {
  if (connect === null) return "off";
  return connect.source === null || connect.drag === true ? "idle" : "armed";
}
