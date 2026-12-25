/**
 * InteractiveFloatingEdge: a studio-only edge that puts waypoint editing handles on top of FloatingEdge
 * (03-ux §8.3). Handles appear only on the selected edge:
 *  - existing waypoint = filled square handle (8px): drag to move (8px snap), double-click to remove
 *  - middle of each segment = translucent ghost handle: drag to add a waypoint there
 *    (on orthogonal segments the drag axis is restricted to perpendicular to the segment)
 *  - on drop, it auto-merges if within 12px of an adjacent waypoint
 * While dragging it reroutes live with store.previewEdgeWaypoints, and on release it commits with a
 * single edge.set(waypoints) (1 undo step).
 */
import { createContext, useContext, useEffect, useRef } from "react";
import { ACCENT, SURFACE } from "@archflow/core";
import { useKeyPress, useReactFlow, type EdgeProps } from "@xyflow/react";
import { FloatingEdge, type ArchEdge } from "@archflow/react";
import type { Vec2 } from "@archflow/core";
import type { EditorStore } from "../store/editorStore.js";
import { gridStep } from "../settings.js";
import { snapToGrid } from "./smartGuides.js";

/**
 * The path this edge component uses. **It does not dispatch commits itself** (#65): a waypoint commit may
 * need to pin endpoint positions too (`planWaypointCommit`), with rejection and banner, so the policy
 * lives in the same place as for other tools (App). Only `store` for previews during a drag remains here.
 */
export interface EdgeEditApi {
  store: EditorStore;
  /** Called on drop and removal. `undefined` = remove all. */
  commitWaypoints(edgeId: string, waypoints: readonly Vec2[] | undefined): void;
}

export const EdgeEditContext = createContext<EdgeEditApi | null>(null);

const HANDLE = 8; // Side of the square handle (px)
const MERGE_DIST = 12; // Auto-merge distance to adjacent waypoints (px)

/** Move snap (§8.3). Spacing shares the node drag setting: turned off, only integer rounding remains. */
const snap = (v: number): number => snapToGrid(v, gridStep());
const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

/** On drop, merge if within 12px of an adjacent waypoint (removes the moved or added point). */
function mergeAdjacent(waypoints: Vec2[], touchedIndex: number): Vec2[] {
  const w = waypoints[touchedIndex];
  if (!w) return waypoints;
  const prev = waypoints[touchedIndex - 1];
  const next = waypoints[touchedIndex + 1];
  if ((prev && dist(prev, w) < MERGE_DIST) || (next && dist(next, w) < MERGE_DIST)) {
    return waypoints.filter((_, i) => i !== touchedIndex);
  }
  return waypoints;
}

/**
 * Maps polyline segment → waypoint insertion position (gap).
 * anchors (attachment points, waypoints) are included by the router in the polyline as is, so they are
 * found by ordered matching. If segment i is gap g, a waypoint added on it is spliced at waypoints[g].
 */
function segmentGaps(points: readonly Vec2[], waypoints: readonly Vec2[]): number[] {
  const gaps: number[] = [];
  let g = 0;
  for (let i = 0; i < points.length - 1; i++) {
    gaps.push(g);
    const end = points[i + 1]!;
    const wp = waypoints[g];
    if (wp && wp.x === end.x && wp.y === end.y) g += 1;
  }
  return gaps;
}

interface DragState {
  pointerId: number;
  base: Vec2[]; // waypoints at drag start
  mode: { kind: "move"; index: number } | { kind: "insert"; gap: number; axis: "h" | "v" | null; mid: Vec2 };
  moved: boolean;
}

function WaypointHandles({ id, data }: Pick<EdgeProps<ArchEdge>, "id" | "data">) {
  const api = useContext(EdgeEditContext);
  const store = api?.store ?? null;
  const rf = useReactFlow();
  const dragRef = useRef<DragState | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanupRef.current?.(), []);
  /**
   * Hides the handles under the hand tool (Space, §9.1): `beginDrag` hijacks the drag with
   * `stopPropagation` + `preventDefault`, so left alone, a Space+drag starting on a handle would be a
   * **waypoint edit** instead of a pan. That is not what the hand cursor (`af-pan`) promises (the canvas
   * resize handles are removed for the same reason).
   *
   * A drag in progress is not cut: the listeners are on `window` and this component is not unmounted, so
   * pressing Space mid-drag still ends that edit normally (cancelling midway would leave the preview).
   */
  const spacePressed = useKeyPress("Space");

  if (!store || !data || spacePressed) return null;
  const points = data.points;
  const waypoints = data.waypoints;
  const gaps = segmentGaps(points, waypoints);

  function currentWaypoints(state: DragState, flow: Vec2): { list: Vec2[]; touched: number } {
    if (state.mode.kind === "move") {
      const index = state.mode.index;
      const list = state.base.map((w, i) => (i === index ? { x: snap(flow.x), y: snap(flow.y) } : w));
      return { list, touched: index };
    }
    // insert: an orthogonal segment allows only the perpendicular axis (stays orthogonal), others (straight
    // etc.) move freely
    const { gap, axis, mid } = state.mode;
    const p: Vec2 =
      axis === "h" ? { x: mid.x, y: snap(flow.y) } : axis === "v" ? { x: snap(flow.x), y: mid.y } : { x: snap(flow.x), y: snap(flow.y) };
    const list = [...state.base.slice(0, gap), p, ...state.base.slice(gap)];
    return { list, touched: gap };
  }

  function beginDrag(evt: React.PointerEvent, mode: DragState["mode"]): void {
    evt.stopPropagation();
    evt.preventDefault();
    const state: DragState = { pointerId: evt.pointerId, base: waypoints.map((w) => ({ ...w })), mode, moved: false };
    dragRef.current = state;

    const onMove = (e: PointerEvent): void => {
      if (e.pointerId !== state.pointerId) return;
      state.moved = true;
      const flow = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      store!.previewEdgeWaypoints(id, currentWaypoints(state, flow).list);
    };
    const onUp = (e: PointerEvent): void => {
      if (e.pointerId !== state.pointerId) return;
      cleanup();
      if (!state.moved) return; // Just a click: no change
      const flow = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      const { list, touched } = currentWaypoints(state, flow);
      const merged = mergeAdjacent(
        list.map((w) => ({ x: Math.round(w.x), y: Math.round(w.y) })),
        touched,
      );
      api!.commitWaypoints(id, merged.length > 0 ? merged : undefined);
    };
    const cleanup = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      dragRef.current = null;
      cleanupRef.current = null;
    };
    cleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function removeWaypoint(evt: React.MouseEvent, index: number): void {
    evt.stopPropagation();
    const next = waypoints.filter((_, i) => i !== index).map((w) => ({ x: w.x, y: w.y }));
    api!.commitWaypoints(id, next.length > 0 ? next : undefined);
  }

  return (
    <g>
      {/* Ghost handle: middle of a segment, drag to add a waypoint */}
      {points.slice(0, -1).map((a, i) => {
        const b = points[i + 1]!;
        if (dist(a, b) < HANDLE * 2.5) return null; // Skip segments that are too short
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const axis: "h" | "v" | null = a.y === b.y ? "h" : a.x === b.x ? "v" : null;
        return (
          <rect
            key={`ghost-${i}`}
            x={mid.x - HANDLE / 2}
            y={mid.y - HANDLE / 2}
            width={HANDLE}
            height={HANDLE}
            rx={1.5}
            fill={ACCENT.base}
            fillOpacity={0.35}
            stroke={SURFACE.panel}
            strokeWidth={1}
            style={{ pointerEvents: "all", cursor: axis === "h" ? "ns-resize" : axis === "v" ? "ew-resize" : "move" }}
            onPointerDown={(e) => beginDrag(e, { kind: "insert", gap: gaps[i]!, axis, mid })}
            onClick={(e) => e.stopPropagation()}
          />
        );
      })}
      {/* Existing waypoint handle: drag to move, double-click to remove */}
      {waypoints.map((w, i) => (
        <rect
          key={`wp-${i}`}
          x={w.x - HANDLE / 2}
          y={w.y - HANDLE / 2}
          width={HANDLE}
          height={HANDLE}
          rx={1.5}
          fill={ACCENT.base}
          stroke={SURFACE.panel}
          strokeWidth={1.5}
          style={{ pointerEvents: "all", cursor: "move" }}
          onPointerDown={(e) => beginDrag(e, { kind: "move", index: i })}
          onDoubleClick={(e) => removeWaypoint(e, i)}
          onClick={(e) => e.stopPropagation()}
        />
      ))}
    </g>
  );
}

export function InteractiveFloatingEdge(props: EdgeProps<ArchEdge>) {
  return (
    <>
      <FloatingEdge {...props} />
      {props.selected && <WaypointHandles id={props.id} data={props.data} />}
    </>
  );
}

/** RF edgeTypes: a module-level constant for referential stability. */
export const studioEdgeTypes = { floating: InteractiveFloatingEdge };
