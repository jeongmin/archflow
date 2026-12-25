/**
 * 소스 패널 분리선 — §1.1 *"드래그 리사이즈 28~60%, 폭은 localStorage 유지"*(#87).
 *
 * 패널의 왼쪽 변에 겹쳐 놓는 6px 손잡이다. 계산은 전부 [[panels]] 의 순수 함수
 * (`sourceFractionFromDrag`·`clampSourceFraction`)가 하고, 여기는 포인터를 그 함수에 잇기만 한다.
 *
 * - **포인터 캡처**를 쓴다. 손잡이가 6px 라 빨리 끌면 포인터가 금방 벗어나는데, 캡처가 없으면 그 순간
 *   드래그가 끊긴다. 캔버스·CodeMirror 위를 지나도 이벤트가 이쪽으로 온다.
 * - **저장은 놓을 때 한 번**만 한다(`persist`). 프레임마다 쓰면 동기 I/O 가 드래그를 끊는다.
 * - **더블클릭 = 기본 40% 로 되돌리기.** 스펙에 없는 동작이지만 분리선의 흔한 관례(VS Code 등)이고,
 *   범위 끝까지 끌어 놓은 뒤 "원래 폭" 을 손으로 찾지 않게 한다.
 * - **키보드**: 포커스를 받으면 ←/→ 가 2% 씩 옮긴다(`role="separator"` 의 관례). 마우스 없이도 폭을
 *   바꿀 수 있어야 §1.1 의 기능이 접근 가능하다.
 */
import { useRef, useState, useSyncExternalStore } from "react";
import { ACCENT } from "@archflow/core";
import { getSourceFraction, setSourceFraction, SOURCE_FRACTION, sourceFractionFromDrag, subscribePanels } from "../panels.js";

const KEY_STEP = 0.02;

export function SourceSplitter() {
  const fraction = useSyncExternalStore(subscribePanels, getSourceFraction);
  const drag = useRef<{ startX: number; startFraction: number; cellWidth: number } | null>(null);
  const [active, setActive] = useState(false);

  function cellWidthOf(el: HTMLElement): number {
    // 손잡이 → 소스 패널 → 캔버스 셀. 비율의 분모는 셀 폭이다(패널 flex-basis 가 그 % 다).
    return el.parentElement?.parentElement?.getBoundingClientRect().width ?? 0;
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Source panel width"
      aria-valuemin={Math.round(SOURCE_FRACTION.min * 100)}
      aria-valuemax={Math.round(SOURCE_FRACTION.max * 100)}
      aria-valuenow={Math.round(fraction * 100)}
      tabIndex={0}
      title="Drag to resize · double-click to restore 40%"
      data-testid="source-splitter"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault(); // 텍스트 선택이 끌려가지 않게
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // 활성 포인터가 아니면 던진다(합성 이벤트 등). 캡처 없이도 손잡이 위에서는 동작한다.
        }
        drag.current = { startX: e.clientX, startFraction: fraction, cellWidth: cellWidthOf(e.currentTarget) };
        setActive(true);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d === null) return;
        setSourceFraction(sourceFractionFromDrag({ ...d, x: e.clientX }));
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        if (d === null) return;
        drag.current = null;
        setActive(false);
        setSourceFraction(sourceFractionFromDrag({ ...d, x: e.clientX }), { persist: true });
      }}
      onPointerCancel={() => {
        // 캡처를 잃었다(창 전환 등) — 지금 보이는 폭을 그대로 남긴다.
        drag.current = null;
        setActive(false);
        setSourceFraction(getSourceFraction(), { persist: true });
      }}
      onDoubleClick={() => setSourceFraction(SOURCE_FRACTION.default, { persist: true })}
      onKeyDown={(e) => {
        // 분리선은 패널의 왼쪽 변이다 — ← 가 넓히고 → 가 좁힌다(손잡이가 움직이는 방향).
        const step = e.key === "ArrowLeft" ? KEY_STEP : e.key === "ArrowRight" ? -KEY_STEP : 0;
        if (step === 0) return;
        e.preventDefault();
        // 전역 단축키(App 의 window 리스너)는 입력 칸만 걸러 낸다. 여기서 멈추지 않으면 같은 화살표가
        // 선택된 노드의 **미세 이동**(§4.4)으로도 들어가 폭과 문서가 함께 바뀐다.
        e.stopPropagation();
        setSourceFraction(fraction + step, { persist: true });
      }}
      style={{
        position: "absolute",
        left: -3,
        top: 0,
        bottom: 0,
        width: 6,
        cursor: "col-resize",
        zIndex: 5,
        touchAction: "none",
        // 잡는 동안에만 선을 진하게 — 평소엔 패널 테두리(1px)가 이미 경계를 보여 준다.
        background: active ? ACCENT.edge : "transparent",
      }}
    />
  );
}
