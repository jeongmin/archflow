/**
 * 노드 인스펙터 `배치` 섹션(03-ux §1.5).
 *
 * x·y 를 편집 가능하게 만들지 않는 이유: 부모 레이아웃이 row/column/grid 면 자식 좌표가 무시되고
 * W303 경고만 난다(R11). 편집을 허용하면 입력이 먹지 않는 것처럼 보이므로, 사실을 표기만 한다.
 *
 * **읽기 전용은 아니다**(#81-D): 좌표를 지워 자동배치로 되돌리는 길이 여기 있다. bake 가 제스처마다
 * 좌표를 심으므로 지우는 길이 없으면 편도 티켓이고, undo 지평을 넘기면 소스 패널 수동 편집만 남는다.
 * `크기` 행의 `자동/지정` 과 같은 규칙이다 — "자동" 은 필드를 **지우는 것**이다.
 */
import type { LayoutMode, NodeDef, NodeId } from "@archflow/core";
import { ACCENT, STATE, ignoresChildPosition } from "@archflow/core";
import { muted, rowLabel } from "./inspectorShell.js";

const linkButton = {
  border: "none",
  background: "none",
  padding: 0,
  color: ACCENT.base,
  cursor: "pointer",
  fontSize: 12,
} as const;

export interface NodePlacementSectionProps {
  def: NodeDef;
  /** `null` 이면 루트 — `ResolvedNode.parentId` 를 그대로 받는다. */
  parentId: NodeId | null;
  /** 부모의 레이아웃 모드 — `free` 가 아니면 이 노드의 좌표는 무시된다. */
  parentLayout: LayoutMode | undefined;
  onSelectNode(id: NodeId): void;
  /** 자동배치로 되돌리기(#81-D). `scope` 는 이 노드만 / 직계 자식 전부. */
  onUnbake(scope: "self" | "children"): void;
  /** 직계 자식 중 좌표가 고정된 수 — 0 이면 자식 버튼을 감춘다. */
  pinnedChildren: number;
}

export function NodePlacementSection({
  def,
  parentId,
  parentLayout,
  onSelectNode,
  onUnbake,
  pinnedChildren,
}: NodePlacementSectionProps) {
  const managed = ignoresChildPosition(parentLayout);

  return (
    <>
      <div style={rowLabel}>배치</div>
      <div style={muted}>
        <div>
          부모:{" "}
          {parentId ? (
            <button onClick={() => onSelectNode(parentId)} style={linkButton}>
              {parentId}
            </button>
          ) : (
            "루트"
          )}
        </div>
        {/* 크기는 `모양` 섹션이 편집과 함께 보여준다(§1.5 가 size 를 모양에 둔다) — 여기서 또
            보여주면 같은 값이 두 곳에 뜬다. */}
        <div>
          좌표: {def.position ? `${def.position.x}, ${def.position.y}` : "자동배치"}
          {managed && <span style={{ color: STATE.warn.text }}> — {parentLayout} 레이아웃이 관리(무시됨)</span>}
          {/* 이미 자동이면 지울 것이 없다 — 버튼을 두면 "먹지 않는 버튼" 이 된다. */}
          {def.position != null && !managed && (
            <>
              {" · "}
              <button onClick={() => onUnbake("self")} style={linkButton} title="이 노드의 좌표를 지워 자동배치에 맡깁니다">
                자동배치로
              </button>
            </>
          )}
        </div>
        {pinnedChildren > 0 && (
          <div>
            자식 고정 좌표 {pinnedChildren}개{" · "}
            <button
              onClick={() => onUnbake("children")}
              style={linkButton}
              title="직계 자식의 좌표를 모두 지워 이 컨테이너를 다시 자동배치로 만듭니다"
            >
              모두 지우기
            </button>
          </div>
        )}
      </div>
    </>
  );
}
