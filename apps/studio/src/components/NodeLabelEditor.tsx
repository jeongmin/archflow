/**
 * 노드 라벨 **제자리 편집칸** — 03-ux §3.1 *"리프면 라벨 인라인 편집 진입"* (백로그 #66).
 *
 * ## 왜 오버레이인가 (노드 컴포넌트 안이 아니라)
 *
 * 노드 렌더는 `packages/react` 소관이고 편집은 **스튜디오의 일**이다. 노드 컴포넌트에 편집 모드를
 * 넣으면 렌더러 패키지가 스튜디오의 상태·커밋 정책을 알아야 한다 — 이 리포가 계속 지켜 온 층
 * 분리를 깬다. 그래서 `ViewportPortal` 로 노드 rect 위에 겹친다(`MultiSelectFrame`·`DragHintOverlay`
 * 와 같은 자리·같은 좌표계).
 *
 * **`zIndex` 가 필수다.** `ViewportPortal` 은 `z-index: auto` 라 그냥 두면 **모든 노드 아래**에
 * 깔린다 — #63 에서 정렬 툴바가 그 함정에 빠져 실브라우저가 잡았고 `zIndex: 5000` 으로 넘었다.
 * 편집칸은 클릭·타이핑을 받아야 하므로 같은 값을 쓴다.
 *
 * ## 커밋 규칙은 인스펙터의 것을 **그대로** 쓴다
 *
 * `inspectorShell` 의 커밋 입력이 이미 이 계약을 갖고 있다: `Enter` = 커밋 + blur · `Esc` = 취소 +
 * blur · `blur` = 커밋 · IME 조합 중 `Enter` 는 무시. 두 벌이 되면 "인스펙터에서는 되는데 제자리
 * 편집에서는 안 되는" 차이가 생긴다.
 *
 * `blur` 가 **취소가 아니라 커밋**인 것은 스펙의 실측 기록과 맞춘 것이다 — §2.2 에 *"라벨 편집 후
 * Enter 없이 `crm` 줄을 클릭하면 **커밋되면서** 선택이 따라온다"* 가 있다.
 *
 * `Esc` 는 이 입력칸이 **자기 것으로** 처리한다 — #77 의 체인이 편집 표면에 양보하기 때문이다
 * (`yieldsToEditor`). 그 계약의 첫 실제 주체가 이 컴포넌트다.
 */
import { useEffect, useRef, useState } from "react";
import { ACCENT, ELEVATION, INK, SURFACE } from "@archflow/core";
import { ViewportPortal } from "@xyflow/react";
import type { Rect } from "@archflow/core";

export interface NodeLabelEditorProps {
  /** 편집 대상의 절대(flow) rect — 노드 위에 겹칠 자리. */
  rect: Rect;
  /** 시작 값. 빈 문자열이면 placeholder 가 id 를 보여 준다. */
  initial: string;
  /** placeholder 로 쓸 id — 라벨을 지우면 이것이 표시된다는 사실을 미리 보여 준다. */
  idHint: string;
  onCommit(next: string): void;
  onCancel(): void;
}

/** 카드 상단에 얹는다 — 리프 카드의 라벨이 그 자리이고, 컨테이너는 헤더 밴드가 거기다. */
const H = 26;

export function NodeLabelEditor({ rect, initial, idHint, onCommit, onCancel }: NodeLabelEditorProps) {
  const [draft, setDraft] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  /** 커밋·취소를 **한 번만** 낸다 — `Enter` 가 blur 를 부르고 blur 가 또 커밋하면 op 이 두 번 간다. */
  const done = useRef(false);

  // 열리면 곧바로 전체 선택 — 이름을 바꾸려고 들어온 것이므로 타이핑이 기존 값을 덮어써야 한다
  // (Figma 의 이름 편집과 같다). `autoFocus` 는 StrictMode 이중 마운트에서 신뢰하기 어려워 직접 부른다.
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    el.focus();
    el.select();
  }, []);

  const finish = (commit: boolean): void => {
    if (done.current) return;
    done.current = true;
    if (commit) onCommit(draft);
    else onCancel();
  };

  return (
    <ViewportPortal>
      <div
        data-testid="label-editor"
        className="nopan nodrag nowheel"
        style={{
          position: "absolute",
          transform: `translate(${rect.x}px, ${rect.y}px)`,
          width: rect.w,
          zIndex: 5000, // ViewportPortal 은 z-index: auto — 없으면 노드 아래로 깔린다(#63 의 교훈)
        }}
      >
        <input
          ref={ref}
          data-testid="label-editor-input"
          value={draft}
          placeholder={idHint}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => finish(true)}
          onKeyDown={(e) => {
            // IME 조합 중의 Enter 는 "조합 확정" 이지 커밋이 아니다(인스펙터와 같은 규칙).
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              finish(true);
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              // 이 입력칸이 `Esc` 를 **소유한다**(#77) — 체인은 편집 표면에 양보한다.
              e.preventDefault();
              e.stopPropagation();
              finish(false);
              e.currentTarget.blur();
            }
          }}
          style={{
            width: "100%",
            height: H,
            boxSizing: "border-box",
            padding: "2px 6px",
            border: `2px solid ${ACCENT.base}`,
            borderRadius: 4,
            background: SURFACE.panel,
            color: INK.strong,
            fontFamily: "inherit",
            fontSize: 12,
            fontWeight: 600,
            outline: "none",
            boxShadow: ELEVATION.mid,
          }}
        />
      </div>
    </ViewportPortal>
  );
}
