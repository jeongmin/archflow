/**
 * Tiny store for canvas readouts (cursor position, zoom); only the status bar subscribes.
 *
 * Why a separate store: these values live inside RF, so they cannot be read outside the
 * `ReactFlowProvider` (the status bar). But putting them in App state or editorStore would
 * **re-render App→Canvas on every mouse move** (editorStore rebakes the snapshot and notifies every
 * subscriber). So a channel only the status bar subscribes to isolates the re-render to that line.
 *
 * `useSyncExternalStore` contract: if the value has not changed, `getSnapshot` must return **the same
 * reference** (otherwise it resubscribes every render and warns). So a new object is baked only on a
 * change.
 */
import type { Vec2 } from "@archflow/core";

export interface CanvasReadout {
  /** Canvas (world) coordinates. `null` when the pointer is outside the canvas. */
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

/** Coordinates are folded to integers: reporting decimals would re-render every frame per pixel. */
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
  // Displayed as an integer %, so report only at that resolution.
  if (Math.round(zoom * 100) === Math.round(current.zoom * 100)) return;
  emit({ ...current, zoom });
}
