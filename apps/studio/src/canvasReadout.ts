/**
 * 캔버스 읽기값(커서 좌표·줌) 전용 초소형 스토어 — 상태바만 구독한다.
 *
 * 왜 별도 스토어인가: 이 값들은 RF 내부에 있어서 `ReactFlowProvider` 밖(상태바)에서 못 읽는다.
 * 그렇다고 App state 나 editorStore 에 올리면 **마우스를 움직일 때마다 App→Canvas 가 리렌더된다**
 * (editorStore 는 스냅샷을 다시 굽고 모든 구독자에게 알린다). 그래서 상태바만 구독하는 통로를
 * 따로 둬서 리렌더를 그 한 줄에 격리한다.
 *
 * `useSyncExternalStore` 계약: 값이 안 바뀌었으면 `getSnapshot` 이 **같은 참조**를 돌려줘야 한다
 * (안 그러면 매 렌더 재구독 + 경고). 그래서 변경이 있을 때만 새 객체를 굽는다.
 */
import type { Vec2 } from "@archflow/core";

export interface CanvasReadout {
  /** 캔버스(월드) 좌표. 포인터가 캔버스 밖이면 `null`. */
  cursor: Vec2 | null;
  zoom: number;
}

let current: CanvasReadout = { cursor: null, zoom: 1 };
const listeners = new Set<() => void>();

function emit(next: CanvasReadout): void {
  current = next;
  for (const l of listeners) l();
}

export function subscribeCanvasReadout(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getCanvasReadout(): CanvasReadout {
  return current;
}

/** 좌표는 정수로 접어서 알린다 — 소수까지 알리면 픽셀 하나에 매 프레임 리렌더가 걸린다. */
export function setCursor(cursor: Vec2 | null): void {
  const rounded = cursor === null ? null : { x: Math.round(cursor.x), y: Math.round(cursor.y) };
  const same =
    rounded === null
      ? current.cursor === null
      : current.cursor !== null && current.cursor.x === rounded.x && current.cursor.y === rounded.y;
  if (same) return;
  emit({ ...current, cursor: rounded });
}

export function setZoom(zoom: number): void {
  // 표시가 % 정수라 그 해상도로만 알린다.
  if (Math.round(zoom * 100) === Math.round(current.zoom * 100)) return;
  emit({ ...current, zoom });
}
