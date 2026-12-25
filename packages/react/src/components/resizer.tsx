/**
 * 리사이즈 핸들 — 선택된 노드에 크기 조절 그립(03-ux §3.2).
 *
 * 이 컴포넌트는 **표시만** 한다. 핸들을 줄지(`data.resize` 유무)와 하한(`minW`/`minH`)은 스튜디오가
 * 판단해 노드 data 로 주입하고([[toReactFlow]] 의 `ArchNodeData.resize`), 드래그 결과는 RF 가
 * `onNodesChange` 의 `dimensions`/`position` 변경으로 흘려보낸다 — 노드 컴포넌트는 스토어를 모른다.
 *
 * 상한은 두지 않는다. `size` 에는 진단이 없어 하한만이 방어선이고(0·음수가 그대로 rect 로 나간다)
 * 상한은 스펙에 근거가 없다.
 */
import { NodeResizeControl, NodeResizer } from "@xyflow/react";
import { ACCENT } from "@archflow/core";
import type { CSSProperties } from "react";
import type { ArchNodeData } from "../toReactFlow.js";

/**
 * `pointerEvents: "auto"` 가 **필수**다. `ContainerNode` 의 루트가 `pointer-events: none` 이라
 * (내부 빈 영역이 pane 으로 투과되어야 한다) 자손인 핸들이 그것을 물려받아 잡히지 않는다 —
 * 실측으로 컨테이너 핸들이 전혀 안 잡혔다. 리프는 루트가 none 이 아니라 증상이 없었다.
 */
const HANDLE_STYLE: CSSProperties = {
  pointerEvents: "auto",
  width: 9,
  height: 9,
  borderRadius: 2,
};

export interface NodeResizeHandlesProps {
  resize: ArchNodeData["resize"];
  selected: boolean | undefined;
  /**
   * 컨테이너는 **모서리 4개만** 준다. 변(line) 그립은 보더 링과 겹치는데, 링은 컨테이너의
   * 드래그 그립이라(hitModel) 변에 리사이즈를 걸면 컨테이너를 옮길 수 없게 된다.
   * 스펙이 8핸들을 요구하는 대상은 리프다(§3.2).
   */
  cornersOnly?: boolean;
}

const CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"] as const;

export function NodeResizeHandles({ resize, selected, cornersOnly }: NodeResizeHandlesProps) {
  if (!resize || selected !== true) return null;
  const common = { minWidth: resize.minW, minHeight: resize.minH, color: ACCENT.base };

  if (cornersOnly) {
    return (
      <>
        {CORNERS.map((position) => (
          <NodeResizeControl key={position} {...common} position={position} style={HANDLE_STYLE} />
        ))}
      </>
    );
  }
  return <NodeResizer {...common} handleStyle={HANDLE_STYLE} lineStyle={{ pointerEvents: "auto" }} />;
}
