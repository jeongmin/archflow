/**
 * `간격 ▾` 드롭다운 — 03-ux §4.2 툴바의 `[간격균등 ▾]` 칸(백로그 #62).
 *
 * 활성 판정을 여기서 다시 하지 않는다 — [[alignment]] 의 `spacingScope` 하나가 활성·거부 문구·
 * 실제 커밋 가드를 전부 담당한다(`AlignGrid`·`LayoutModeMenu` 와 같은 규칙).
 *
 * ## 왜 축마다 입력칸이 따로인가
 *
 * §4.2 는 *"현재 평균 간격으로 균등화 + 드롭다운에서 간격 값 직접 입력"* 이다. 그 "현재 간격" 이
 * **축마다 다르다**(실측: `cloud` 네 자식은 H 20 · V 20 이지만 platform 루트 3개는 H 10 · V 48).
 * 입력칸을 하나만 두면 한쪽 축에는 틀린 기본값을 채우게 된다. 그래서 행을 둘로 나눠 각자
 * `suggestGap` 값을 담는다 — 그 자리에서 고쳐 쓸 수도 있다.
 *
 * 드롭다운 골격(바깥 클릭·Escape·캡처 단계 리스너)은 `LayoutModeMenu` 와 같다. 두 벌이지만
 * 공통화하지 않는다 — 한쪽은 항목 목록, 한쪽은 숫자 입력 폼이라 공유할 몸통이 열기·닫기뿐이고
 * 그것을 추상화하면 각자의 포커스 처리가 그 추상 밖으로 새어 나온다(입력칸은 Enter 커밋이 필요하다).
 */
import { useRef, useState, type CSSProperties } from "react";
import { ACCENT, ELEVATION, INK, LINE, SURFACE } from "@archflow/core";
import type { ResolvedModel, Scene } from "@archflow/core";
import type { SelectionTarget } from "../selectionVisibility.js";
import { spacingScope, suggestGap, type SpacingAxis } from "./alignment.js";
import { useDismissable } from "./useDismissable.js";

const AXES: readonly { axis: SpacingAxis; label: string }[] = [
  { axis: "h", label: "Horizontal" },
  { axis: "v", label: "Vertical" },
];

const trigger = (open: boolean, enabled: boolean): CSSProperties => ({
  height: 24,
  padding: "0 8px",
  fontSize: 11,
  border: `1px solid ${LINE.border}`,
  borderRadius: 6,
  background: open ? ACCENT.soft : SURFACE.panel,
  color: enabled ? INK.strong : INK.faint,
  cursor: enabled ? "pointer" : "not-allowed",
  flex: "none",
  whiteSpace: "nowrap",
});

export interface SpacingMenuProps {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  onApply(axis: SpacingAxis, gap: number): void;
}

export function SpacingMenu({ model, scene, targets, onApply }: SpacingMenuProps) {
  const [open, setOpen] = useState(false);
  /** 사용자가 고친 값만 담는다 — 비어 있으면 `suggestGap` 이 보인다(인스펙터 draft 와 같은 관례). */
  const [draft, setDraft] = useState<Partial<Record<SpacingAxis, string>>>({});
  const root = useRef<HTMLDivElement>(null);

  // 바깥 클릭 + `Esc` 체인 등록은 공용 훅이 갖는다(#77).
  useDismissable(open, root, () => setOpen(false));

  // 선택이 바뀌면 draft 를 버린다 — 남으면 다른 선택에 남의 숫자가 채워져 보인다.
  const key = targets.map((t) => `${t.kind}:${t.id}`).join(",");
  const lastKey = useRef(key);
  if (lastKey.current !== key) {
    lastKey.current = key;
    if (Object.keys(draft).length > 0) setDraft({});
  }

  const scope = spacingScope({ model, scene, targets });

  function apply(axis: SpacingAxis): void {
    const raw = draft[axis];
    const n = raw === undefined || raw === "" ? suggestGap({ scene, targets, axis }) : Number(raw);
    // 무효 입력은 버린다 — 다음 렌더에 제안값으로 돌아온다(`CommitInput` 의 Esc 와 같은 결말).
    if (!Number.isFinite(n) || n < 0) return;
    setOpen(false);
    onApply(axis, n);
  }

  return (
    <div ref={root} style={{ position: "relative", flex: "none" }}>
      <button
        type="button"
        data-testid="spacing-trigger"
        disabled={!scope.ok}
        // 비활성 이유를 **툴팁이 말한다** — 이 앱에는 모달이 없다.
        title={scope.ok ? "Even spacing (§4.2): the first item stays and the rest move" : scope.message}
        style={trigger(open, scope.ok)}
        onClick={() => setOpen((v) => !v)}
      >
        Spacing ▾
      </button>
      {open && (
        <div
          data-testid="spacing-menu"
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            zIndex: 20,
            padding: 6,
            borderRadius: 8,
            background: SURFACE.panel,
            border: `1px solid ${LINE.border}`,
            boxShadow: ELEVATION.high,
          }}
        >
          {AXES.map(({ axis, label }) => (
            <div key={axis} style={{ display: "flex", alignItems: "center", gap: 4, marginTop: axis === "v" ? 4 : 0 }}>
              <span style={{ fontSize: 11, color: INK.muted, width: 26, flex: "none" }}>{label}</span>
              <input
                data-testid={`spacing-input-${axis}`}
                type="number"
                min={0}
                step={4}
                // 값이 비어 있으면 **제안값**을 보여 준다(§4.2 "현재 평균 간격") — 축마다 다르다.
                value={draft[axis] ?? String(suggestGap({ scene, targets, axis }))}
                style={{ width: 56, height: 22, fontSize: 11, padding: "0 4px", border: `1px solid ${LINE.border}`, borderRadius: 4 }}
                // 포커스된 number 입력 위의 휠은 값을 증감시킨다 — `CommitInput` 과 같은 방어.
                onWheel={(e) => e.currentTarget.blur()}
                onChange={(e) => setDraft((d) => ({ ...d, [axis]: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Enter") {
                    e.preventDefault();
                    apply(axis);
                    return;
                  }
                  /**
                   * **입력칸이 자기 `Esc` 를 소유한다**(#77). `Esc` 체인은 편집 표면에 양보하므로
                   * (`yieldsToEditor`) 여기서 처리하지 않으면 숫자 칸에 포커스가 있는 동안 `Esc` 가
                   * **아무 일도 하지 않는다** — 예전에는 메뉴 자신의 window 리스너가 받아 닫혔다.
                   * draft 를 따로 되돌리지 않는 이유: 메뉴가 닫히면 선택이 바뀔 때 draft 가 버려지고,
                   * 다시 열면 제안값이 보인다(그 관례가 이미 있다).
                   */
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setOpen(false);
                  }
                }}
              />
              <button
                type="button"
                data-testid={`spacing-apply-${axis}`}
                title={`Set the ${label.toLowerCase()} spacing to this value`}
                style={{
                  height: 22,
                  padding: "0 8px",
                  fontSize: 11,
                  border: `1px solid ${LINE.border}`,
                  borderRadius: 4,
                  background: SURFACE.panel,
                  cursor: "pointer",
                  flex: "none",
                }}
                onClick={() => apply(axis)}
              >
                Apply
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
