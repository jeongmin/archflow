/**
 * ELK layered execution wrapper (R36/R37).
 * - Runs scoped to the subgraph of children without a position only (no global relayout).
 * - Returns a Map of relative positions normalized to min-corner→(0,0) (from the parent
 *   content-box origin).
 * elkjs runs elk.bundled.js synchronously inside Node as a fake worker → deterministic.
 */
import ElkDefault, { type ELK as ElkInstance, type ElkPort } from "elkjs/lib/elk.bundled.js";
import type { Vec2 } from "@archflow/core";
import { elkGraphOptions, GHOST_ELK_OPTIONS, type Direction, type LayoutOptions } from "./options.js";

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
  /**
   * Lines meet this node in the middle of a side: a diamond. ELK spreads the lines of a box along its side
   * and lines up each with its partner, so a partner would end up beside the corner and not level with it.
   */
  corners?: boolean;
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

const portId = (id: string, role: "in" | "out"): string => `${id}:${role}`;

/** One port in the middle of the side that faces the flow, and one on the side it leaves by. */
function cornerPorts(c: ElkChild, direction: Direction): ElkPort[] {
  const { w, h } = c;
  const middle = {
    WEST: { x: 0, y: h / 2 },
    EAST: { x: w, y: h / 2 },
    NORTH: { x: w / 2, y: 0 },
    SOUTH: { x: w / 2, y: h },
  };
  const [from, to] = ({ RIGHT: ["WEST", "EAST"], LEFT: ["EAST", "WEST"], DOWN: ["NORTH", "SOUTH"], UP: ["SOUTH", "NORTH"] } as const)[direction];
  const port = (role: "in" | "out", side: keyof typeof middle): ElkPort => ({
    id: portId(c.id, role),
    width: 0,
    height: 0,
    ...middle[side],
    layoutOptions: { "elk.port.side": side },
  });
  return [port("in", from), port("out", to)];
}

/** Lays out only children without a position. Returns id → normalized position (min corner 0,0). */
export async function runElk(
  children: ElkChild[],
  edges: ElkEdgeIn[],
  opts: LayoutOptions,
): Promise<Map<string, Vec2>> {
  const elk = getElk();
  const cornered = new Set(children.filter((c) => c.corners === true).map((c) => c.id));
  const end = (id: string, role: "in" | "out"): string => (cornered.has(id) ? portId(id, role) : id);
  // There and back again between the same two is one connection: a second line would only push the box at
  // the other end off the level of the corner.
  const joined = new Set<string>();
  const drawn = edges.filter((e) => {
    if (!cornered.has(e.from) && !cornered.has(e.to)) return true;
    const pair = [e.from, e.to].sort().join(" ");
    return joined.has(pair) ? false : joined.add(pair);
  });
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
        ...(c.corners ? { "elk.portConstraints": "FIXED_POS" } : {}),
      },
      ...(c.corners ? { ports: cornerPorts(c, opts.direction) } : {}),
    })),
    edges: drawn.map((e) => ({ id: e.id, sources: [end(e.from, "out")], targets: [end(e.to, "in")] })),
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
