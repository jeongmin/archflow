/**
 * FloatingHandles: RF v12 mounts an edge only if both end nodes have a Handle anchor. archflow uses
 * floating edges (svgPath precomputed), so the Handle "position" does not affect the path, but
 * without an anchor RF does not render the edge at all, so visually hidden source/target handles
 * are provided.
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
