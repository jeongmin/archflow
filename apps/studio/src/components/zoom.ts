/**
 * 휠 줌 — 03-ux §9.1 카메라 행 *"휠 / Mod+휠 → 줌 / **정밀 줌**"*.
 *
 * ## 왜 직접 받는가
 *
 * RF v12 에는 **줌 속도 prop 이 없다** — d3-zoom 의 기본 `wheelDelta` 를 그대로 쓴다. 실측:
 *
 * | 입력 | 배율/틱(deltaY 100) |
 * |---|---|
 * | 휠 | **×1.149**(15%) — 사용자 지적: *"감도가 너무 쎄서 원하는 정도로 확대 축소가 어렵다"* |
 * | `Mod`+휠 | ×1.149 — **일반 휠과 똑같다.** §9.1 의 "정밀 줌" 이 미구현이었다 |
 * | 트랙패드 핀치 | ×1.516(52%) — d3 의 `wheelDelta` 가 `ctrlKey` 에 **10배**를 곱한다 |
 *
 * 속도를 바꿀 손잡이가 없으므로 `zoomOnScroll` 을 끄고 휠을 우리가 받는다.
 *
 * ## 지수 곡선을 쓴다
 *
 * `factor = exp(-deltaY × k)`. 곱셈이라 **어느 배율에서든 같은 비율**로 움직이고(선형 가감산은
 * 100% 에서 10%p 와 20% 에서 10%p 가 전혀 다른 느낌이다), **대칭**이다 — 확대했다 같은 양을 축소하면
 * 정확히 제자리다(`exp(a)·exp(−a) = 1`). d3 기본값은 그 왕복이 1.0007 로 미세하게 어긋났다.
 *
 * ## 커서 아래 지점을 붙잡는다
 *
 * 줌은 화면 중심이 아니라 **포인터**를 기준으로 해야 한다 — 보고 있는 것을 향해 들어가야 한다.
 * `anchoredViewport` 가 그 보정을 한다: 확대 전후로 커서 아래의 flow 좌표가 같게 translate 를 고친다.
 */
import type { Vec2 } from "@archflow/core";

/**
 * 입력 종류별 감도(`k`). deltaY 100 당 배율이 `exp(100k)` 다.
 *
 * - `normal` 5% — 기존 15% 의 1/3. 한 틱이 눈에 보이되 두세 틱으로 원하는 배율에 닿는다.
 * - `precise` 1.5% — `Mod` 홀드. 마감 작업에서 한 단씩 미는 용도다.
 * - `pinch` 10% — 트랙패드 두 손가락. 제스처가 연속이라 틱당 값은 작아야 하고, 손가락 이동량에
 *   비례하는 느낌은 브라우저가 주는 deltaY 크기가 이미 담고 있다.
 */
export const ZOOM_K = {
  normal: Math.log(1.05) / 100,
  precise: Math.log(1.015) / 100,
  pinch: Math.log(1.1) / 100,
} as const;

export type ZoomMode = keyof typeof ZOOM_K;

/**
 * 이 휠 이벤트가 어느 모드인가.
 *
 * **`Mod` 와 트랙패드 핀치가 Windows 에서 겹친다** — 둘 다 `ctrlKey` 다(macOS 는 Mod 가 `metaKey` 라
 * 갈린다). 겹칠 때는 `precise` 를 택한다: 사용자가 의도적으로 누른 수식키가 우연한 제스처보다
 * 우선이고, 핀치가 정밀해지는 것은 나빠지는 방향이 아니다.
 */
export function zoomModeOf(e: { ctrlKey: boolean; metaKey: boolean }): ZoomMode {
  if (e.metaKey) return "precise"; // macOS 의 Mod
  if (e.ctrlKey) return "precise"; // Windows 의 Mod — 핀치와 겹치지만 위 주석 참조
  return "normal";
}

/** 휠 한 번의 배율. `deltaY < 0` 이 확대다(위로 굴리면 가까워진다). */
export function zoomFactor(deltaY: number, mode: ZoomMode = "normal"): number {
  return Math.exp(-deltaY * ZOOM_K[mode]);
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

/**
 * 새 배율을 적용하되 **포인터 아래 지점을 제자리에 붙잡는** 뷰포트.
 *
 * `pointer` 는 캔버스 컨테이너 기준 화면 좌표다(컨테이너 좌상단이 원점). 커서 아래 flow 좌표
 * `f = (p − t) / z` 가 확대 뒤에도 같아야 하므로 `t' = p − f·z'` 다.
 *
 * `min`·`max` 로 먼저 배율을 자른 **뒤에** 보정한다 — 자르기 전 배율로 translate 를 계산하면
 * 한계에 닿았을 때 화면이 옆으로 밀린다.
 */
export function anchoredViewport(
  vp: Viewport,
  factor: number,
  pointer: Vec2,
  min: number,
  max: number,
): Viewport {
  const zoom = Math.min(max, Math.max(min, vp.zoom * factor));
  if (zoom === vp.zoom) return vp; // 한계에 붙어 있으면 아무것도 안 한다(팬이 새지 않게)
  const fx = (pointer.x - vp.x) / vp.zoom;
  const fy = (pointer.y - vp.y) / vp.zoom;
  return { x: pointer.x - fx * zoom, y: pointer.y - fy * zoom, zoom };
}
