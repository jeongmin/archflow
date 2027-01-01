/**
 * ELK layered execution wrapper (R36/R37).
 * - Runs scoped to the subgraph of children without a position only (no global relayout).
 * - Returns a Map of relative positions normalized to min-corner→(0,0) (from the parent
 *   content-box origin).
 * elkjs runs elk.bundled.js synchronously inside Node as a fake worker → deterministic.
 */
import ElkDefault, { type ELK as ElkInstance } from "elkjs/lib/elk.bundled.js";
import type { Vec2 } from "@archflow/core";
import { elkGraphOptions, GHOST_ELK_OPTIONS, type LayoutOptions } from "./options.js";

// elkjs is a CJS (browserify) bundle: the default export is the constructor itself (ELKNode, and
// .default is itself too). To absorb interop differences between bundlers, prefer default and
// otherwise treat the module itself as the constructor.
type ElkCtorType = new () => ElkInstance;
const ElkCtor: ElkCtorType =
  (ElkDefault as unknown as { default?: ElkCtorType }).default ??
  (ElkDefault as unknown as ElkCtorType);

export interface ElkChild {
  id: string;
  w: number;
  h: number;
  /**
   * A node that only takes part in layout and is left out of the result: a placeholder for a partner
   * outside the container (two-stage layout). It is also excluded from the normalization reference
   * (min corner), so it does not affect the container size.
   */
  ghost?: boolean;
  /** Pins to the first/last layer (`elk.layered.layering.layerConstraint`). */
  layer?: "FIRST" | "LAST";
}
export interface ElkEdgeIn {
  id: string;
  from: string;
  to: string;
}

let _elk: ElkInstance | null = null;
function getElk(): ElkInstance {
  if (_elk === null) _elk = new ElkCtor();
  return _elk;
}

/**
 * Injection point for the ELK instance (R38). The default is elk.bundled (synchronous on the main
 * thread, safe for Node/CLI/tests). The browser (studio) injects a Web Worker backed ELK (elk-api +
 * elk-worker) to run layout off the main thread, so ELK (≈120ms) does not block the UI thread
 * during editing. The layout API and results are the same.
 */
export function setElk(elk: ElkInstance): void {
  _elk = elk;
}

/** Lays out only children without a position. Returns id → normalized position (min corner 0,0). */
export async function runElk(
  children: ElkChild[],
  edges: ElkEdgeIn[],
  opts: LayoutOptions,
): Promise<Map<string, Vec2>> {
  const elk = getElk();
  const graph = {
    id: "__elk_root__",
    layoutOptions: elkGraphOptions(opts),
    children: children.map((c) => ({
      id: c.id,
      width: c.w,
      height: c.h,
      layoutOptions: {
        ...(c.layer ? { "elk.layered.layering.layerConstraint": c.layer } : {}),
        ...(c.ghost ? GHOST_ELK_OPTIONS : {}),
      },
    })),
    edges: edges.map((e) => ({ id: e.id, sources: [e.from], targets: [e.to] })),
  };
  const res = await elk.layout(graph);

  let minX = Infinity;
  let minY = Infinity;
  const raw = new Map<string, Vec2>();
  const ghosts = new Set(children.filter((c) => c.ghost === true).map((c) => c.id));
  for (const ch of res.children ?? []) {
    if (ghosts.has(ch.id)) continue;
    const x = ch.x ?? 0;
    const y = ch.y ?? 0;
    raw.set(ch.id, { x, y });
    if (x < minX) minX = x;
    if (y < minY) minY = y;
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
  }
  const out = new Map<string, Vec2>();
  // Round to integers (R17). With edges, ELK produces .5 coordinates while aligning nodes to edge
  // centers, and if fractions stay in relative positions, studio's bake (freezing to integers) shifts
  // the descendants by 1px each.
  for (const [id, p] of raw) out.set(id, { x: Math.round(p.x - minX), y: Math.round(p.y - minY) });
  return out;
}
