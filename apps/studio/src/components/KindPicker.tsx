/**
 * kind 선택 칩 묶음 — §8.2 *"인스펙터 kind 드롭다운(**색 견본**)"* · §8.1 연결 도구의 kind 고르기.
 *
 * `Palette` 의 연결 도구 칩에서 뽑았다. 같은 모양이 두 벌이 되기 직전이었고(엣지 인스펙터가 세 번째
 * 소비자다) 색 견본·활성 표시·툴팁 규칙이 갈리면 사용자에게는 다른 위젯으로 보인다.
 *
 * **드롭다운이 아니라 칩이다.** 스펙은 "드롭다운" 이라고 적었지만 이 리포의 kind 는 문서가 정의하는
 * 것이라 보통 5~7개이고(픽스처 6개) 색 견본이 붙어 **한눈에 고르는 것**이 요점이다. `<select>` 는
 * `<option>` 에 색을 못 넣고 항목별 툴팁도 브라우저가 대개 무시한다 — §8.1 이 이미 칩으로 구현돼
 * 있어서 그쪽과 같은 결로 맞춘다. 항목이 많아지면 그때 접는 형태를 고민한다.
 *
 * `mixed` 는 다중 선택에서 값이 갈렸다는 뜻이다(`multiEdits.CommonValue`) — 아무 칩도 활성이 아니고
 * 라벨이 그 사실을 말한다. 그 상태에서 하나를 고르면 **전원에게 그 값**이 간다.
 */
import type { CSSProperties } from "react";
import { ACCENT, INK, LINE, SURFACE } from "@archflow/core";
import type { KindOption } from "./edgeCreation.js";

export interface KindPickerProps {
  kinds: readonly KindOption[];
  /** 지금 값. `"mixed"` = 선택 안에서 갈렸다. `undefined` = 표시할 값이 없다. */
  active: string | "mixed" | undefined;
  onPick(kind: string): void;
  /** 칩 하나하나의 툴팁 앞에 붙일 문구 — 호출자가 맥락을 준다("이 선 3개를 " 등). */
  titlePrefix?: string;
}

const chip = (on: boolean): CSSProperties => ({
  display: "flex",
  alignItems: "center",
  gap: 5,
  padding: "3px 7px",
  borderRadius: 6,
  border: `1px solid ${on ? ACCENT.base : LINE.hairline}`,
  background: on ? ACCENT.soft : SURFACE.panel,
  cursor: "pointer",
  fontFamily: "inherit",
  fontSize: 11,
  color: INK.strong,
});

export function KindPicker({ kinds, active, onPick, titlePrefix }: KindPickerProps) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
      {kinds.map((k) => (
        <button
          key={k.name}
          type="button"
          title={`${titlePrefix ?? ""}${k.label === k.name ? k.name : `${k.name} — ${k.label}`}`}
          style={chip(active === k.name)}
          onClick={() => onPick(k.name)}
        >
          <span style={{ width: 14, height: 3, borderRadius: 2, background: k.color, flex: "0 0 auto" }} />
          {k.name}
        </button>
      ))}
    </div>
  );
}
