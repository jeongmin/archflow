/**
 * floating 직교 엣지의 순수 기하 헬퍼.
 *
 * 부착점(attach point)은 두 노드 사각형의 **중심선-테두리 교점**에서 결정한다
 * (React Flow 공식 floating-edge 레시피와 문자 그대로 동일한 계산 — R29/export D2).
 * 이 모듈은 DOM/React 무의존 순수 TS 이며 core 의 Rect/Vec2/Side 만 소비한다.
 */
import type { Rect, Vec2, Side } from "@archflow/core";

/** 사각형 중심 좌표. */
export function rectCenter(r: Rect): Vec2 {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/**
 * 사각형 `a` 의 중심에서 사각형 `b` 의 중심으로 그은 선이 `a` 의 테두리와 만나는 점.
 * RF `getSmoothStepPath` floating 레시피(FloatingEdge.tsx)와 동일 공식.
 * 퇴화 사각형(폭/높이 0)은 중심을 반환해 NaN 전파를 막는다.
 */
export function borderIntersection(a: Rect, b: Rect): Vec2 {
  const aw = a.w / 2;
  const ah = a.h / 2;
  if (aw === 0 || ah === 0) return rectCenter(a);

  const x2 = a.x + aw; // a 중심 x
  const y2 = a.y + ah; // a 중심 y
  const x1 = b.x + b.w / 2; // b 중심 x
  const y1 = b.y + b.h / 2; // b 중심 y

  const xx1 = (x1 - x2) / (2 * aw) - (y1 - y2) / (2 * ah);
  const yy1 = (x1 - x2) / (2 * aw) + (y1 - y2) / (2 * ah);
  const d = Math.abs(xx1) + Math.abs(yy1) || 1;
  const k = 1 / d;

  return {
    x: aw * (k * xx1 + k * yy1) + x2,
    y: ah * (-k * xx1 + k * yy1) + y2,
  };
}

/**
 * 점 `p` 가 사각형 `r` 의 어느 변 위에 있는지 판정 (RF `sideOf` 레시피).
 * 반올림 후 테두리 ±1px 허용으로 부동소수 경계를 흡수한다.
 */
export function sideOfPoint(r: Rect, p: Vec2): Side {
  const px = Math.round(p.x);
  const py = Math.round(p.y);
  if (px <= Math.round(r.x) + 1) return "left";
  if (px >= Math.round(r.x + r.w) - 1) return "right";
  if (py <= Math.round(r.y) + 1) return "top";
  return "bottom";
}

/** 지정한 변의 중앙점(고정 부착 — fromSide/toSide 가 auto 가 아닐 때). */
export function sideMidpoint(r: Rect, side: Side): Vec2 {
  switch (side) {
    case "top":
      return { x: r.x + r.w / 2, y: r.y };
    case "bottom":
      return { x: r.x + r.w / 2, y: r.y + r.h };
    case "left":
      return { x: r.x, y: r.y + r.h / 2 };
    case "right":
      return { x: r.x + r.w, y: r.y + r.h / 2 };
  }
}

/**
 * 두 사각형의 상대 위치(dx,dy 비교)로 `from` 이 `to` 를 바라보는 변을 자동 선택.
 * 수평 우세(|dx| >= |dy|)면 right/left, 수직 우세면 bottom/top.
 * floating 교점 기반 `sideOfPoint` 와 정렬된 배치에서 동일 결과를 준다.
 */
export function autoSide(from: Rect, to: Rect): Side {
  const fc = rectCenter(from);
  const tc = rectCenter(to);
  const dx = tc.x - fc.x;
  const dy = tc.y - fc.y;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "bottom" : "top";
}
