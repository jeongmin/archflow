/**
 * 인스펙터 공용 셸 — 패널 프레임·헤더·행 레이블·세그먼트 버튼 스타일.
 * 노드/엣지 인스펙터가 같은 자리(우측 도킹 컬럼)를 점유하며 같은 형태를 공유한다.
 *
 * 컬럼 자체(폭 304px·접힘·경계선)는 App 이 소유한다 — 여기서는 그 안을 채우는 프레임만 그린다.
 * 캔버스 위 **오버레이가 아니다**: 오버레이는 그 아래 노드의 리사이즈 핸들·엣지를 가려서 오른쪽 끝
 * 노드는 선택하는 순간 자기 핸들을 못 쓰게 됐다(실측). §1.1 이 요구하는 배치가 원래 도킹 컬럼이다.
 */
import type { CSSProperties, ReactNode } from "react";
import { ACCENT, INK, LINE, STATE, SURFACE } from "@archflow/core";

const panel: CSSProperties = {
  // 컬럼을 꽉 채우고 넘치면 이 안에서만 스크롤한다 — 섹션이 늘어나도 캔버스 높이에 영향이 없다.
  height: "100%",
  overflowY: "auto",
  boxSizing: "border-box",
  padding: "10px 12px",
  fontSize: 12,
  color: INK.strong,
};

/** 섹션·필드 위 캡션. */
export const rowLabel: CSSProperties = { color: INK.muted, margin: "8px 0 4px" };

/** 보조 텍스트(읽기 전용 값·안내). */
export const muted: CSSProperties = { color: INK.muted };

/** 세그먼트 버튼 한 칸. */
/**
 * 세그먼트 버튼 한 칸.
 *
 * **인스펙터 밖에서도 쓴다** — 상태바의 테마 전환이 같은 어휘를 쓴다(`compact`). 세그먼트는 이
 * 앱에서 "배타 선택" 을 뜻하는 모양이므로, 자리마다 다시 그리면 같은 뜻이 두 모양이 된다.
 *
 * `active` 일 때 글자색이 `SURFACE.panel` 인 것에 주의 — `INK.inverse` 가 아니다. 강조 위 글자는
 * 패널색과 같아야 라이트·다크에서 모두 대비가 맞는다(다크의 `ink.inverse` 는 캔버스색이다).
 */
export const seg = (active: boolean, compact = false): CSSProperties => ({
  flex: compact ? "0 0 auto" : 1,
  border: "1px solid",
  borderColor: active ? ACCENT.base : LINE.border,
  background: active ? ACCENT.base : SURFACE.panel,
  color: active ? SURFACE.panel : INK.strong,
  fontSize: compact ? 10 : 12,
  padding: compact ? "1px 6px" : "3px 0",
  fontFamily: "inherit",
  lineHeight: compact ? 1.5 : undefined,
  cursor: "pointer",
});

/** 세그먼트 그룹에서 i 번째 칸의 모서리·겹침 보정. */
export function segRadius(i: number, n: number): CSSProperties {
  return {
    borderTopLeftRadius: i === 0 ? 6 : 0,
    borderBottomLeftRadius: i === 0 ? 6 : 0,
    borderTopRightRadius: i === n - 1 ? 6 : 0,
    borderBottomRightRadius: i === n - 1 ? 6 : 0,
    marginLeft: i === 0 ? 0 : -1,
  };
}

/** 한 줄 텍스트 입력. */
export const textInput: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  border: `1px solid ${LINE.border}`,
  borderRadius: 6,
  padding: "3px 6px",
  fontSize: 12,
  color: INK.strong,
  background: SURFACE.panel,
};

/** 한 줄 보조 버튼(세그먼트 아님) — 목록 옆의 단발 동작. */
export const chipButton: CSSProperties = {
  ...seg(false),
  flex: "none",
  padding: "3px 8px",
  borderRadius: 6,
};

/** 파괴적 액션(#54 삭제) — `chipButton` 과 같은 골격에 색만 위험 쪽으로. */
export const dangerButton: CSSProperties = {
  ...chipButton,
  color: STATE.danger.text,
  borderColor: STATE.danger.line,
  width: "100%",
  textAlign: "center",
};

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  /** 호버 툴팁 — 값이 문서에 어떻게 기록되는지 설명하는 자리. */
  title?: string;
  /**
   * **이 칸만** 고를 수 없다 — 그룹 전체를 끄는 `disabled` 와 다르다.
   *
   * 나머지 칸이 멀쩡한데 그룹을 끄면 "아무것도 못 고른다" 로 보인다(실브라우저 실측: 앵커
   * 범위 토글에서 언제나 가능한 `이 자리만` 까지 회색이 됐다). 선택지가 **줄어든** 것과
   * 컨트롤이 **죽은** 것은 다른 상태다.
   */
  disabled?: boolean;
}

export interface SegmentGroupProps<T extends string> {
  options: readonly SegmentOption<T>[];
  /**
   * 활성 칸. 세그먼트 그룹이 나타내는 값 집합은 **닫혀 있고 기본값이 있으므로** 항상 한 칸이
   * 활성이다 — `undefined` 를 허용하면 "아무 칸도 안 눌린" 잘못된 렌더를 타입이 막지 못한다.
   * 문서에 필드가 없는 상태는 기본값 칸(`auto`/`자동`)으로 표현된다.
   */
  active: T;
  /** 현재 상태에서 이 값을 바꾸는 것이 무의미할 때 — 이유는 호출부가 옆에 표기한다. */
  disabled?: boolean;
  onPick(value: T): void;
}

/**
 * 붙은 버튼 한 줄로 닫힌 값 집합을 고르게 한다 — 자유 입력을 주지 않는 것이 인스펙터의 검증
 * 전략이라(`dispatch` 경로에 `validate` 가 없다) 이 패턴이 두 인스펙터에 반복된다.
 */
export function SegmentGroup<T extends string>({ options, active, disabled, onPick }: SegmentGroupProps<T>) {
  return (
    <div style={{ display: "flex" }}>
      {options.map((o, i) => {
        const off = disabled === true || o.disabled === true;
        return (
          <button
            key={o.value}
            // 공용 컴포넌트라 앞으로 어디에 놓일지 모른다 — `<form>` 안이면 기본 type 이 submit 이다.
            type="button"
            title={o.title}
            disabled={off}
            style={{
              ...seg(active === o.value),
              ...segRadius(i, options.length),
              ...(off ? { opacity: 0.5, cursor: "not-allowed" } : null),
            }}
            onClick={() => onPick(o.value)}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export interface CommitInputProps {
  value: string;
  placeholder?: string;
  /** 숫자 입력이면 `type="number"` + min/step 을 붙인다. */
  numeric?: { min: number; step: number };
  /** `<datalist>` id — 자유 입력에 제안 목록을 붙인다(값 집합을 닫지는 않는다). */
  listId?: string;
  onInput(value: string): void;
  /** blur 또는 Enter. */
  onCommit(): void;
  /** Esc — draft 폐기. 뒤따르는 onBlur 의 커밋이 no-op 이 되어야 한다. */
  onDiscard(): void;
}

/**
 * blur|Enter 커밋 · Esc 폐기 규약을 지키는 한 줄 입력(03-ux §1.5).
 *
 * Enter·Esc 가 `blur()` 를 부르는 것이 규약의 핵심이다 — 포커스를 남겨 두면 다음 blur 가 이미
 * 커밋된 값을 다시 커밋한다. 재진입 방어는 draft 쪽에 있다([[inspectorDraft]]).
 */
export function CommitInput({ value, placeholder, numeric, listId, onInput, onCommit, onDiscard }: CommitInputProps) {
  return (
    <input
      style={textInput}
      placeholder={placeholder}
      value={value}
      type={numeric ? "number" : undefined}
      min={numeric?.min}
      step={numeric?.step}
      list={listId}
      // 포커스된 number 입력 위에서 휠을 굴리면 브라우저가 값을 증감시킨다 — 인스펙터는 스크롤
      // 컨테이너가 아니라 사용자가 휠에 아무 기대도 하지 않는데, 그 값이 다음 blur 에 커밋된다.
      onWheel={numeric ? (e) => e.currentTarget.blur() : undefined}
      onChange={(e) => onInput(e.target.value)}
      onBlur={onCommit}
      onKeyDown={(e) => {
        // 한글·일본어 등 IME 조합 중의 Enter 는 "조합 확정" 이지 커밋이 아니다.
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          onCommit();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          onDiscard();
          e.currentTarget.blur();
        }
      }}
    />
  );
}

export interface InspectorPanelProps {
  /** 헤더 제목 (선택 대상 식별). */
  title: ReactNode;
  /** 제목 우측 보조 표기(예: 병합 개수). */
  badge?: ReactNode;
  /** 제목 아래 한 줄 설명. */
  subtitle?: ReactNode;
  /** 선택 해제 — 컬럼은 그대로 두고 내용만 비운다(컬럼 접기는 툴바·Mod+Alt+B 소관). */
  onDeselect(): void;
  /**
   * 삭제(#54). 노드·엣지 인스펙터가 같은 자리를 쓰도록 셸이 소유한다.
   *
   * `label` 이 연쇄를 **누르기 전에** 알린다(예: `삭제 (엣지 5개 함께)`) — 이 앱에는 모달·다이얼로그
   * 프리미티브가 하나도 없고(§4.2 의 경고 모달은 스펙에만 있다) 삭제 하나를 위해 그것을 새로 만드는
   * 것보다, 결과를 라벨에 드러내고 사후 배너로 요약하는 편이 이 리포의 기존 결에 맞다.
   */
  onDelete?: () => void;
  deleteLabel?: string;
  deleteTitle?: string;
  children: ReactNode;
}

export function InspectorPanel({
  title,
  badge,
  subtitle,
  onDeselect,
  onDelete,
  deleteLabel,
  deleteTitle,
  children,
}: InspectorPanelProps) {
  return (
    <div style={panel}>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <strong style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {title}
        </strong>
        {badge}
        {/* 도킹 컬럼에서 ✕ 는 **선택 해제**다 — 컬럼을 닫는 것과 구분해야 한다(컬럼은 접이식이고
            툴바 버튼·Mod+Alt+B 로 접는다). 빈 캔버스 클릭과 같은 동작. */}
        <button
          type="button"
          onClick={onDeselect}
          title="Clear selection"
          style={{ border: "none", background: "none", cursor: "pointer", fontSize: 14, color: INK.muted, padding: 0 }}
        >
          ✕
        </button>
      </div>
      {subtitle != null && <div style={{ ...muted, marginTop: 2 }}>{subtitle}</div>}
      {children}
      {onDelete !== undefined && (
        <div style={{ marginTop: 12, paddingTop: 10, borderTop: `1px solid ${LINE.hairline}` }}>
          <button type="button" onClick={onDelete} title={deleteTitle} style={dangerButton}>
            {deleteLabel ?? "Delete"}
          </button>
        </div>
      )}
    </div>
  );
}
