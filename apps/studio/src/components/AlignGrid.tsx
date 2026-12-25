/**
 * 정렬·분산 버튼 묶음 — 03-ux §4.2 의 툴바와 §1.5 의 인스펙터 그리드가 **같은 컴포넌트**다
 * (§1.5:181 이 *"정렬 버튼 그리드(4.2와 동일 아이콘)"* 라고 적었다).
 *
 * 활성 판정을 여기서 다시 하지 않는다 — [[alignment]] 의 `alignScope` 하나가 툴바 활성·거부 문구·
 * 실제 커밋 가드를 **전부** 담당한다. 두 벌이 되면 "눌리는데 아무 일도 안 일어나는" 버튼이 생긴다.
 *
 * 아이콘은 문자다. 이 리포에 아이콘 세트가 없고(팔레트도 이모지·문자로 버틴다) 8개를 위해 SVG
 * 자산을 들이는 것보다 낫다 — 툴팁이 이름과 단축키를 말한다.
 */
import type { CSSProperties } from "react";
import { INK, LINE, STATE, SURFACE } from "@archflow/core";
import type { ResolvedModel, Scene } from "@archflow/core";
import type { SelectionTarget } from "../selectionVisibility.js";
import { alignScope, describeForecast, forecastOverlap, type AlignOp } from "./alignment.js";

interface Item {
  op: AlignOp;
  glyph: string;
  name: string;
  key: string;
}

/** §4.2 의 배치 순서 그대로 — `[좌][수평중앙][우] | [상][수직중앙][하] | [수평분산][수직분산]`. */
const ITEMS: readonly (Item | "gap")[] = [
  { op: "left", glyph: "⇤", name: "Align left", key: "Alt+A" },
  { op: "hcenter", glyph: "↔", name: "Align horizontal centers", key: "Alt+H" },
  { op: "right", glyph: "⇥", name: "Align right", key: "Alt+D" },
  "gap",
  { op: "top", glyph: "⇧", name: "Align top", key: "Alt+W" },
  { op: "vcenter", glyph: "↕", name: "Align vertical centers", key: "Alt+V" },
  { op: "bottom", glyph: "⇩", name: "Align bottom", key: "Alt+S" },
  "gap",
  { op: "distributeH", glyph: "⇹", name: "Distribute horizontally", key: "Alt+Shift+H" },
  { op: "distributeV", glyph: "⇳", name: "Distribute vertically", key: "Alt+Shift+V" },
];

/**
 * `warns` = 이 방향이 겹침을 만든다(#64). **막지 않는다** — 겹침은 정렬의 정상 결과이고 의도한
 * 경우도 있다. 테두리 색만 바꿔 눈에 걸리게 하고 이유는 툴팁이 말한다(비활성 회색과 구별되게
 * 글자색은 그대로 둔다 — 호박색 테두리는 "가능하지만 주의" 로 읽힌다).
 */
const btn = (enabled: boolean, warns = false): CSSProperties => ({
  width: 26,
  height: 24,
  padding: 0,
  fontSize: 13,
  lineHeight: "22px",
  textAlign: "center",
  border: `1px solid ${enabled && warns ? STATE.warn.line : LINE.border}`,
  borderRadius: 6,
  background: SURFACE.panel,
  color: enabled ? INK.strong : INK.faint,
  cursor: enabled ? "pointer" : "not-allowed",
  flex: "none",
});

export interface AlignGridProps {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  onAlign(op: AlignOp): void;
}

export function AlignGrid({ model, scene, targets, onAlign }: AlignGridProps) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
      {ITEMS.map((item, i) => {
        if (item === "gap") return <span key={`gap${i}`} style={{ width: 6, flex: "none" }} />;
        const scope = alignScope({ model, scene, targets, op: item.op });
        const enabled = scope.ok;
        /**
         * **누르기 전 겹침 예보**(#64). 정렬은 한 축만 맞추므로 다른 축이 그대로면 요소가 한 줄로
         * 쌓이는데, 그 결과가 버튼마다 극단적으로 갈린다 — 실측(minimal 8개): `좌측 정렬` 21/28쌍
         * 겹침, `상단 정렬` 1/28. 예보가 없으면 사용자는 누른 뒤 undo 로 배우게 된다.
         *
         * 비활성 버튼에는 계산하지 않는다 — `forecastOverlap` 이 같은 `alignScope` 로 거부를 걸러
         * 0 을 주지만, 툴팁은 거부 문구를 보여 주는 것이 우선이라 굳이 부르지 않는다.
         */
        const warn = enabled ? describeForecast(forecastOverlap({ model, scene, targets, op: item.op })) : null;
        return (
          <button
            key={item.op}
            type="button"
            disabled={!enabled}
            // 비활성 이유를 **툴팁이 말한다** — 이 앱에는 모달이 없고, 왜 못 누르는지 모르는 회색
            // 버튼이 가장 나쁜 상태다(#56 에서 같은 교훈을 얻었다). 겹침 예보도 같은 자리에 붙인다.
            title={
              enabled
                ? warn === null
                  ? `${item.name} (${item.key})`
                  : `${item.name} (${item.key})\n${warn}`
                : `${item.name} — ${scope.message}`
            }
            style={btn(enabled, warn !== null)}
            onClick={() => onAlign(item.op)}
          >
            {item.glyph}
          </button>
        );
      })}
    </div>
  );
}
