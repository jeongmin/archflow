/**
 * @archflow/routing 공개 API (WP4).
 *
 * floating 직교 엣지 라우팅: 두 노드 사각형의 중심선-테두리 교점 부착 +
 * `@xyflow/system` 의 path 생성기로 React Flow 와 문자 단위 동일한 svgPath 를 만든다(R29).
 * RouteFn 계약은 @archflow/core 의 route-contract 에 정의되어 있다.
 */
export {
  route,
  routeOrthogonal,
  routeStraight,
  routeBezier,
  resolveAttachment,
  polylineFromStepPath,
  SIDE_TO_POSITION,
  BORDER_RADIUS,
} from "./route.js";

export {
  orthogonalAvoidPath,
  pathClear,
  segmentHitsRect,
  inflate,
  AVOID_MARGIN,
  BEND_PENALTY,
} from "./avoid.js";

export {
  rectCenter,
  borderIntersection,
  sideOfPoint,
  sideMidpoint,
  autoSide,
} from "./geometry.js";
