/**
 * `배치 ▾` 드롭다운 — 03-ux §4.2 툴바의 `[row로 ▾]` 칸(백로그 #63).
 *
 * 활성 판정을 여기서 다시 하지 않는다 — [[layoutMode]] 의 `layoutModeScope` 하나가 툴바 활성·거부
 * 문구·실제 커밋 가드를 **전부** 담당한다(`AlignGrid` 가 `alignScope` 를 쓰는 것과 같은 규칙).
 * 두 벌이 되면 "눌리는데 아무 일도 안 일어나는" 항목이 생긴다.
 *
 * ## 드롭다운이 이 리포에 처음 생긴다
 *
 * 오버레이 선례 넷(정렬 툴바 · 연결 안내 칩 · 드롭 미리보기 · 다중 프레임)에 메뉴가 없다. `<select>`
 * 를 쓰지 않는 이유는 **항목마다 다른 거부 이유를 툴팁으로 말해야** 하기 때문이다(`<option>` 의
 * `title` 은 브라우저가 대개 무시한다). 그래서 버튼 + 절대배치 패널이고, 규모가 작아 라이브러리를
 * 들이지 않는다.
 *
 * 닫힘은 세 경로다: 항목 선택 · `Escape` · 바깥 pointerdown. 마지막이 필수다 — 캔버스 오버레이
 * 안이라 메뉴가 열린 채 남으면 그 아래 캔버스 조작을 가로챈다.
 */
import { useRef, useState, type CSSProperties } from "react";
import { ACCENT, ELEVATION, INK, LINE, SURFACE } from "@archflow/core";
import type { ResolvedModel, Scene } from "@archflow/core";
import type { SelectionTarget } from "../selectionVisibility.js";
import { layoutModeScope, type LayoutTarget } from "./layoutMode.js";
import { useDismissable } from "./useDismissable.js";

interface Item {
  target: LayoutTarget;
  label: string;
  hint: string;
}

/** §4.3 의 순서 — 정변환 셋을 먼저, 역변환을 끝에. */
const ITEMS: readonly Item[] = [
  { target: "row", label: "To row", hint: "One horizontal line, keeping the current x order" },
  { target: "column", label: "To column", hint: "One vertical line, keeping the current y order" },
  { target: "grid", label: "To grid", hint: "Row-first grid; the current number of columns is detected" },
  { target: "free", label: "To free layout", hint: "Freezes the positions currently on screen" },
];

const trigger = (open: boolean): CSSProperties => ({
  height: 24,
  padding: "0 8px",
  fontSize: 11,
  border: `1px solid ${LINE.border}`,
  borderRadius: 6,
  background: open ? ACCENT.soft : SURFACE.panel,
  color: INK.strong,
  cursor: "pointer",
  flex: "none",
  whiteSpace: "nowrap",
});

const itemStyle = (enabled: boolean): CSSProperties => ({
  display: "block",
  width: "100%",
  textAlign: "left",
  padding: "5px 10px",
  fontSize: 11,
  lineHeight: 1.3,
  border: "none",
  background: "none",
  color: enabled ? INK.strong : INK.faint,
  cursor: enabled ? "pointer" : "not-allowed",
  whiteSpace: "nowrap",
});

export interface LayoutModeMenuProps {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  onPick(target: LayoutTarget): void;
}

export function LayoutModeMenu({ model, scene, targets, onPick }: LayoutModeMenuProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  // 바깥 클릭 + `Esc` 체인 등록은 공용 훅이 갖는다(#77) — 예전엔 여기서 window 리스너를 직접 달았다.
  useDismissable(open, root, () => setOpen(false));

  // 하나라도 가능한 것이 있어야 트리거를 켠다 — 전부 불가면 이 칸 자체가 죽은 버튼이다.
  const scopes = ITEMS.map((it) => ({ it, scope: layoutModeScope({ model, scene, targets, target: it.target }) }));
  const anyEnabled = scopes.some(({ scope }) => scope.ok);

  return (
    <div ref={root} style={{ position: "relative", flex: "none" }}>
      <button
        type="button"
        data-testid="layout-mode-trigger"
        disabled={!anyEnabled}
        title={anyEnabled ? "Change layout (§4.3)" : "The layout of this selection cannot be changed"}
        style={{ ...trigger(open), ...(anyEnabled ? null : { color: INK.faint, cursor: "not-allowed" }) }}
        onClick={() => setOpen((v) => !v)}
      >
        Layout ▾
      </button>
      {open && (
        <div
          data-testid="layout-mode-menu"
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            zIndex: 20,
            padding: 3,
            borderRadius: 8,
            background: SURFACE.panel,
            border: `1px solid ${LINE.border}`,
            boxShadow: ELEVATION.high,
          }}
        >
          {scopes.map(({ it, scope }) => (
            <button
              key={it.target}
              type="button"
              disabled={!scope.ok}
              // 비활성 이유를 **툴팁이 말한다** — 이 앱에는 모달이 없다(`AlignGrid` 와 같은 관례).
              title={scope.ok ? it.hint : scope.message}
              style={itemStyle(scope.ok)}
              onClick={() => {
                setOpen(false);
                onPick(it.target);
              }}
            >
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
