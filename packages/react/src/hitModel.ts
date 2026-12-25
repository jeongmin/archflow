/**
 * 컨테이너 히트 모델 — docs/design/spike-rf-hit.md 채택안(래퍼 pointer-events 조합)의
 * 순수 로직화. 내부 채움(fill)=none(투과), 헤더/보더=auto(그립). ContainerNode 는
 * 이 함수들의 결과를 그대로 스타일에 반영하는 얇은 래퍼로만 존재한다.
 */
import type { Rect, Vec2 } from "@archflow/core";

export type ContainerPart = "fill" | "border" | "header";
export type ContainerHitZone = ContainerPart | "outside";

/** 스파이크 채택안 그대로: fill 만 투과(none), 헤더/보더는 그립(auto). */
export function pointerEventsFor(part: ContainerPart): "none" | "auto" {
  return part === "fill" ? "none" : "auto";
}

export interface ContainerHitTestInput {
  /** 컨테이너의 렌더 사각형(x/y 는 point 와 같은 좌표계 원점이어야 함 — 보통 0,0). */
  rect: Rect;
  /** rect 원점 기준 상대 좌표의 히트 포인트. */
  point: Vec2;
  /** 보더 프레임 링 두께(px). 스파이크 권장 ≈8px. */
  borderWidth: number;
  /**
   * 헤더 스트립 높이(px). 0 또는 미지정 = 헤더 없음(예: collapsed 카드).
   *
   * > [!note] 프로덕션 호출자가 생기면 넣을 값은 **렌더 밴드 높이**(`ContainerNode` 의 `HEADER_HEIGHT`)
   * > 이지 `@archflow/layout` 의 `contentOffset(def).y` 가 **아니다** — 후자는 `padding.t` 를 포함하므로
   * > 헤더 히트 영역이 그만큼 과대해진다(그립 영역이 첫 자식 위까지 먹는다).
   */
  headerHeight?: number;
}

/**
 * 포인트가 컨테이너의 어느 영역에 해당하는지 판정한다 — fill(투과) / border(그립) /
 * header(그립) / outside(사각형 밖). ContainerNode 는 이 판정에 대응해
 * pointerEventsFor 로 얻은 값을 각 DOM 영역에 적용한다.
 */
export function hitTestContainer(input: ContainerHitTestInput): ContainerHitZone {
  const { rect, point, borderWidth, headerHeight = 0 } = input;
  const { x, y } = point;

  if (x < 0 || y < 0 || x > rect.w || y > rect.h) return "outside";
  if (headerHeight > 0 && y <= headerHeight) return "header";

  const nearLeft = x <= borderWidth;
  const nearRight = x >= rect.w - borderWidth;
  const nearTop = y <= borderWidth;
  const nearBottom = y >= rect.h - borderWidth;
  if (nearLeft || nearRight || nearTop || nearBottom) return "border";

  return "fill";
}
