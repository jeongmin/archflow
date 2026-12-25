/**
 * 폴백 straight 라우터 — 두 사각형 중심을 직선으로 잇는다.
 * compile 은 시그니처상 router 를 필수로 받지만, 무주입/테스트 편의를 위해 이 구현을 기본값으로 둔다.
 * 실전 직교 라우팅은 @archflow/routing 이 RouteFn 을 구현해 주입한다.
 */
import type { RouteFn } from "@archflow/core";
import { center, sideToward } from "./geometry.js";

export const straightRouter: RouteFn = (input) => {
  const s = center(input.source);
  const t = center(input.target);
  const points = [s, t];
  return {
    points,
    svgPath: `M ${s.x} ${s.y} L ${t.x} ${t.y}`,
    sourceSide: sideToward(input.source, t),
    targetSide: sideToward(input.target, s),
    labelAnchor: { x: (s.x + t.x) / 2, y: (s.y + t.y) / 2 },
  };
};
