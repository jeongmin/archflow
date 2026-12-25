/**
 * 열린 오버레이가 닫히는 방법 한 벌 — 바깥 클릭 + `Esc` 체인 등록 (#77).
 *
 * `LayoutModeMenu`(#63)와 `SpacingMenu`(#62)가 **같은 24줄을 복제**하고 있었다. 두 벌이면 한쪽만
 * 고쳐지고, 실제로 그렇게 됐다: 둘 다 `window` 에 `keydown` 을 달고 아무도 이벤트를 멈추지 않아
 * `Esc` 한 번이 메뉴와 연결 도구를 **함께** 소비했다(#77 의 그 버그).
 *
 * 그래서 `Esc` 는 이 훅이 **직접 처리하지 않는다** — `pushOverlay` 로 "열렸다"고 신고만 하고, 실제
 * 소비는 `App` 의 캡처 단계 리스너가 `escapeStep` 판정에 따라 한 번만 한다. 바깥 클릭은 서로 겹칠
 * 일이 없어(포인터는 한 곳만 맞는다) 여기 남는다.
 *
 * `pointerdown` 을 **캡처 단계**로 받는 것은 원래 두 메뉴가 하던 대로다 — 캔버스가 pointerdown 을
 * 먼저 삼키면 메뉴가 안 닫힌다(그쪽 주석의 실측).
 */
import { useEffect, type RefObject } from "react";
import { pushOverlay } from "../escape.js";

export function useDismissable(open: boolean, ref: RefObject<HTMLElement | null>, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent): void => {
      if (ref.current !== null && !ref.current.contains(e.target as Node)) close();
    };
    window.addEventListener("pointerdown", onDown, true);
    const unregister = pushOverlay(close);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      unregister();
    };
    // `close` 를 deps 에 넣지 않는다 — 호출자가 인라인 화살표로 주는 경우가 많아 매 렌더 재등록이
    // 된다(등록/해제가 왕복하면서 스택 순서가 흔들린다). 최신 함수가 필요한 상황이 아니다:
    // `close` 는 항상 같은 `setOpen(false)` 다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ref]);
}
