/**
 * 컨텍스트 브레드크럼 — 03-ux §1.4 *"좌상단 오버레이(캔버스 내부, Panel): **컨텍스트 브레드크럼** —
 * 컨테이너 진입 시 `루트 > 앱 서버 (EC2) > 서비스` 표시, 각 세그먼트 클릭으로 해당 스코프 복귀(3.3)"*.
 *
 * **`Panel` 이다**(`ViewportPortal` 이 아니다). 스펙이 그 단어를 썼고, 그래야 화면 좌표에 고정돼
 * 팬·줌과 무관하게 좌상단에 남는다. `ViewportPortal` 은 flow 좌표계라 캔버스를 끌면 같이 흘러가고,
 * 게다가 `z-index: auto` 라 모든 노드 아래에 깔린다(#63 에서 정렬 툴바가 그 함정에 빠져 `zIndex:
 * 5000` 이 필요했다). `.react-flow__panel` 은 z-index 5 로 `.react-flow__renderer`(4) 위라 그 문제가 없다.
 *
 * `nopan`·`nodrag` 를 붙인다 — 이 위에서 드래그가 캔버스를 팬하면 세그먼트를 누르려다 화면이 움직인다.
 *
 * **02-boxmodel §5-4 는 이것을 인스펙터에 두라고 적었다.** 판결이 없던 충돌이라 **R43** 으로 §1.4 를
 * 채택했다: 컨텍스트는 선택과 독립이라 **선택이 없을 때도 보여야** 하는데 인스펙터는 그때 비어 있다.
 *
 * 루트만일 때는 **그리지 않는다** — 항상 `루트` 한 조각이 떠 있으면 빈 상태에서 노이즈이고, 스펙도
 * *"컨테이너 진입 시"* 라고 조건을 달았다.
 */
import type { CSSProperties } from "react";
import { ELEVATION, INK, LINE, SURFACE } from "@archflow/core";
import type { Scene } from "@archflow/core";
import { contextChain, type ContextId } from "./selectionContext.js";

export interface BreadcrumbProps {
  scene: Scene | null;
  contextId: ContextId;
  /** 세그먼트 클릭 — `null` = 루트로 복귀. */
  onJump(next: ContextId): void;
}

const seg = (current: boolean): CSSProperties => ({
  border: "none",
  background: "none",
  padding: "1px 4px",
  borderRadius: 4,
  cursor: current ? "default" : "pointer",
  fontFamily: "inherit",
  fontSize: 11,
  color: current ? INK.strong : INK.muted,
  fontWeight: current ? 600 : 400,
  maxWidth: 140,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export function Breadcrumb({ scene, contextId, onJump }: BreadcrumbProps) {
  const chain = contextChain(scene, contextId);
  if (chain.length === 0) return null;

  // 라벨은 scene 에서 읽고 없으면 id — 아웃라인(`outlineRows`)이 쓰는 것과 같은 폴백이다.
  const labelOf = (id: string): string => scene?.nodes.find((n) => n.id === id)?.label ?? id;

  return (
    <div
      className="nopan nodrag"
      data-testid="breadcrumb"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 2,
        padding: "3px 6px",
        borderRadius: 6,
        border: `1px solid ${LINE.hairline}`,
        background: SURFACE.overlay,
        boxShadow: ELEVATION.low,
        maxWidth: "min(70vw, 520px)",
      }}
    >
      <button type="button" style={seg(false)} title="Back to the root scope" onClick={() => onJump(null)}>
        Root
      </button>
      {chain.map((id, i) => {
        const current = i === chain.length - 1;
        return (
          <span key={id} style={{ display: "inline-flex", alignItems: "center", gap: 2, minWidth: 0 }}>
            <span style={{ color: INK.faint, fontSize: 10 }}>›</span>
            <button
              type="button"
              style={seg(current)}
              title={current ? `Current scope: ${labelOf(id)}` : `Back to the "${labelOf(id)}" scope`}
              onClick={() => {
                if (!current) onJump(id);
              }}
            >
              {labelOf(id)}
            </button>
          </span>
        );
      })}
    </div>
  );
}
