/**
 * InteractiveFloatingEdge — FloatingEdge 위에 waypoint 편집 핸들을 얹은 studio 전용 엣지
 * (03-ux §8.3). 선택된 엣지에만 핸들이 뜬다:
 *  - 기존 waypoint = 채운 사각 핸들(8px) — 드래그 이동(8px 스냅), 더블클릭 제거
 *  - 각 세그먼트 중앙 = 반투명 고스트 핸들 — 드래그하면 그 자리에 waypoint 추가
 *    (직교 세그먼트는 드래그 축을 세그먼트에 수직으로 제한)
 *  - 드롭 시 인접 waypoint 와 12px 이내면 자동 병합
 * 드래그 중에는 store.previewEdgeWaypoints 로 실시간 재라우팅하고,
 * 놓을 때 edge.set(waypoints) 1회로 커밋한다(undo 1스텝).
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
 * 이 엣지 컴포넌트가 쓰는 통로. **커밋을 직접 dispatch 하지 않는다**(#65) — 경유점 커밋은 필요하면
 * 엔드포인트 좌표를 함께 고정해야 하고(`planWaypointCommit`) 거부·배너가 붙으므로, 다른 도구들과
 * 같은 자리(App)가 정책을 갖는다. 여기 남는 것은 드래그 중 미리보기용 `store` 뿐이다.
 */
export interface EdgeEditApi {
  store: EditorStore;
  /** 드롭·제거 시 호출. `undefined` = 전부 제거. */
  commitWaypoints(edgeId: string, waypoints: readonly Vec2[] | undefined): void;
}

export const EdgeEditContext = createContext<EdgeEditApi | null>(null);

const HANDLE = 8; // 사각 핸들 한 변(px)
const MERGE_DIST = 12; // 인접 waypoint 자동 병합 거리(px)

/** 이동 스냅(§8.3). 간격은 노드 드래그와 같은 설정을 쓴다 — 끄면 정수 반올림만 남는다. */
const snap = (v: number): number => snapToGrid(v, gridStep());
const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

/** 드롭 시 인접 waypoint 와 12px 이내면 병합(이동/추가된 점을 제거). */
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
 * 폴리라인 세그먼트 → waypoint 삽입 위치(gap) 매핑.
 * anchors(부착점·waypoint)는 라우터가 폴리라인에 원본 그대로 포함시키므로 순서 매칭으로 찾는다.
 * segment i 가 gap g 라면 그 세그먼트에서 추가되는 waypoint 는 waypoints[g] 자리에 splice.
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
  base: Vec2[]; // 드래그 시작 시점의 waypoints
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
   * 핸드 툴(Space, §9.1) 중에는 핸들을 감춘다 — `beginDrag` 가 `stopPropagation` + `preventDefault`
   * 로 드래그를 가로채므로 그냥 두면 핸들 위에서 시작한 Space+드래그가 팬이 아니라 **waypoint 편집**이
   * 된다. 손 커서(`af-pan`)가 약속한 동작이 아니다(캔버스의 리사이즈 핸들도 같은 이유로 뺀다).
   *
   * 진행 중인 드래그는 끊지 않는다 — 리스너가 `window` 에 있고 이 컴포넌트가 언마운트되지도 않으니
   * 드래그 도중 Space 를 눌러도 그 편집은 정상적으로 끝난다(중간에 취소하면 미리보기가 남는다).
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
    // insert — 직교 세그먼트는 수직 축만 이동 허용(직교 유지), 그 외(직선 등)는 자유 이동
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
      if (!state.moved) return; // 클릭만 — 변경 없음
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
      {/* 고스트 핸들 — 세그먼트 중앙, 드래그로 waypoint 추가 */}
      {points.slice(0, -1).map((a, i) => {
        const b = points[i + 1]!;
        if (dist(a, b) < HANDLE * 2.5) return null; // 너무 짧은 세그먼트는 생략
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
      {/* 기존 waypoint 핸들 — 드래그 이동, 더블클릭 제거 */}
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

/** RF edgeTypes — 참조 안정성을 위해 모듈 레벨 상수. */
export const studioEdgeTypes = { floating: InteractiveFloatingEdge };
