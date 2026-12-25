/**
 * FloatingHandles — RF v12 는 엣지 양끝 노드에 Handle 앵커가 있어야 엣지를 마운트한다.
 * archflow 는 floating 엣지(svgPath 사전계산)라 Handle "위치"는 경로에 영향이 없지만,
 * 앵커가 없으면 RF 가 엣지를 아예 렌더하지 않으므로 시각적으로 숨긴 source/target 핸들을 둔다.
 */
import { Handle, Position } from "@xyflow/react";

const HIDDEN: React.CSSProperties = {
  opacity: 0,
  width: 1,
  height: 1,
  minWidth: 0,
  minHeight: 0,
  border: "none",
  background: "transparent",
  pointerEvents: "none",
};

export function FloatingHandles() {
  return (
    <>
      <Handle type="source" position={Position.Top} style={HIDDEN} isConnectable={false} />
      <Handle type="target" position={Position.Bottom} style={HIDDEN} isConnectable={false} />
    </>
  );
}
