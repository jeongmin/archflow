/**
 * FloatingEdge 렌더에 필요한 소소한 순수 변환 — dasharray 문자열화, 화살표 marker id 파생.
 * SVG marker 도형 자체는 컴포넌트에 남기되(JSX), 결정론적 값 계산은 여기로 뺀다.
 */
import type { ArrowMarker, Dash, Vec2 } from "@archflow/core";

/** core Dash("solid"|"dashed"|"dotted"|커스텀 SVG dasharray) → CSS strokeDasharray. */
export function dashArrayFor(dash: Dash): string | undefined {
  switch (dash) {
    case "solid":
      return undefined;
    case "dashed":
      return "6 5";
    case "dotted":
      return "2 4";
    default:
      return dash; // 이미 정규화된 커스텀 dasharray 문자열(types.ts Dash 주석 참조)
  }
}

/** 엣지별 화살표 marker <defs> id. arrowEnd="none" 이면 marker 자체를 안 그리므로 호출 불필요. */
export function markerIdFor(edgeId: string, arrowEnd: ArrowMarker): string {
  return `af-arrow-${arrowEnd}-${edgeId}`;
}

/** labelAnchor 미제공 시(커스텀 라우터 등) 폴백 — 폴리라인 중앙 근사점. */
export function midpointOf(points: readonly Vec2[]): Vec2 | undefined {
  if (points.length === 0) return undefined;
  const lo = Math.floor((points.length - 1) / 2);
  const hi = Math.ceil((points.length - 1) / 2);
  const a = points[lo];
  const b = points[hi];
  if (!a || !b) return undefined;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
