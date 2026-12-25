/**
 * 라우팅 계약 — scene(소비)과 routing(구현)이 core 만 의존하도록 여기 둔다(R9 비파괴 추가).
 * scene 은 RouteFn 을 주입받아 SceneEdge.points/svgPath 를 채운다. routing 이 이 시그니처를 구현.
 */
import type { Rect, Vec2, Side, SideHint, RoutingMode } from "./types.js";

export interface RouteInput {
  /** 출발/도착 노드의 절대 사각형(승격 후 가시 엔드포인트). */
  source: Rect;
  target: Rect;
  sourceSideHint: SideHint; // auto = floating 교점 자동 결정
  targetSideHint: SideHint;
  routing: RoutingMode; // orthogonal | straight | bezier
  /**
   * [R23] 수동 경유점(절대좌표, 순서대로 통과). 생략/빈 배열 = 자동 라우팅.
   * orthogonal 은 직교 유지하며 경유, straight 는 폴리라인, bezier 는 무시.
   */
  waypoints?: readonly Vec2[];
  /**
   * 회피 장애물(절대좌표). 생략/빈 배열 = 회피 없음 — 기존 동작과 문자 그대로 동일(R9 비파괴).
   *
   * 호출자(scene)가 **양 끝 노드 자신과 그 조상·자손을 이미 제외**하고 넘긴다 — 라우터는
   * 목록을 신뢰하고 전부 피한다. orthogonal 에서만 소비한다: straight/bezier 는 사용자가
   * 명시한 형태라 우회시키면 그 모드가 아니게 되고, waypoints 는 수동 경로라 회피보다 우선한다.
   */
  obstacles?: readonly Rect[];
}

export interface RouteOutput {
  points: Vec2[]; // 폴리라인(절대 좌표). 시작=출발 부착점, 끝=도착 부착점
  svgPath: string; // 렌더용 d 속성(라운딩 포함)
  sourceSide: Side; // 실제 부착 변
  targetSide: Side;
  labelAnchor?: Vec2; // 레이블 배치 기준점(대개 중앙)
}

export type RouteFn = (input: RouteInput) => RouteOutput;
