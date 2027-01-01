/**
 * Layout conversion animation: 03-ux §4.3:644 *"for 1.2 seconds right after conversion, children animate
 * to their new positions (200ms ease), showing what happened"* (backlog #73).
 *
 * ## Why WAAPI and not a CSS transition (measured)
 *
 * RF nodes are placed with an inline `transform: translate(x,y)`, so one line of
 * `transition: transform 200ms` looks sufficient. Actually applied, **only 4 of the 14 that moved in one
 * conversion animated** (`platform`, `cloud` free→row: only `live-captions`, `apigw`, `lambda`, `caption`
 * showed up in `getAnimations()` and the other 10 teleported). Writing transform to the same elements
 * directly from a script catches all 18, so the problem is not the elements but **the order in which
 * styles are flushed during the React commit**: this repo already has an effect that runs
 * `getBoundingClientRect` through `updateNodeInternals` every time the scene changes (`Canvas.tsx`, for
 * edges not mounting in headless tabs). A transition relies on comparing "style just before" with "style
 * just after", so it is at the mercy of that order.
 *
 * With WAAPI **we specify** the keyframes, so it does not rely on that comparison. Two side benefits:
 * - Nodes have no permanent transition, so **the problem of drags lagging the cursor cannot
 *   structurally occur** (with a transition on, it trails 200ms behind). No open/close state machine is
 *   needed either.
 * - Start and end coordinates come from `scene.rect`, not the DOM, so **the policy is a pure function**
 *   (this file).
 *
 * ## Taking coordinates from data also guards against timing
 *
 * Even when `snapshot.rf` changes, RF passes it through its internal store **once more** to update the
 * node DOM. So when our `useLayoutEffect` runs, the DOM may still have the old transform. Had it been
 * written as deltas (`translate` composition), the direction would flip then: absolute coordinate
 * keyframes are always right regardless of the DOM's current value.
 *
 * ## What it does not do
 *
 * - **Does not move the camera.** Measured: the conversion result is 1624 flow px but the viewport is
 *   1177, so **44% overflows the screen**. `canvasApi.focusRect` keeps the zoom and only pans (the §1.3
 *   target rule), so panning does not bring it in either. §4.3 asks for no camera, and the only place the
 *   spec states fit is §5.3 focus entry (300ms).
 * - **Does not make "1.2 seconds" a window.** `recompute` calls `notify()` only once per conversion, so
 *   no later snapshot settles: there is nothing to keep a window open for. One 200ms move is all.
 * - **Undo is not animated.** §4.3 says *"right after conversion"*. Arming happens only at the conversion
 *   entry point.
 */
import type { EdgeId, NodeId, Scene } from "@archflow/core";

/** The values §4.3 specifies. */
export const MOVE_MS = 200;
export const MOVE_EASING = "ease";

/** An invisible move has nothing to animate. */
const EPS = 0.5;

export interface Placement {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface NodeMove {
  id: NodeId;
  from: Placement;
  to: Placement;
  /** The place changed: a `transform` keyframe is needed. */
  moved: boolean;
  /** The size changed: `width`/`height` keyframes are needed (container boxes). */
  resized: boolean;
}

export interface AnimationPlan {
  moves: NodeMove[];
  /**
   * Edges with a moved endpoint: the fade targets.
   *
   * Edge paths are SVG paths **precomputed** by our router and cannot be recomputed every frame. Left
   * alone, while the nodes fly for 200ms the lines already connect the destinations and point at empty
   * space (measured: all 14). So only those lines brighten from transparent: edges whose ends did not move
   * do not misalign and are left alone.
   */
  fadeEdgeIds: EdgeId[];
}

/** Where things are on screen now, taken **just before** the conversion. Hidden nodes are left out. */
export function capturePlacements(scene: Scene | null): Map<NodeId, Placement> {
  const out = new Map<NodeId, Placement>();
  if (scene === null) return out;
  for (const n of scene.nodes) {
    if (n.hidden) continue;
    out.set(n.id, { x: n.rect.x, y: n.rect.y, w: n.rect.w, h: n.rect.h });
  }
  return out;
}

const differs = (a: number, b: number): boolean => Math.abs(a - b) >= EPS;

/**
 * What moved from where to where: without reading the DOM.
 *
 * Nodes not in `before` (containers the conversion made, nodes coming out of hiding) are left out
 * because **they have nowhere to fly from**. Appearance effects are a different item (§7.2 change flash).
 */
export function planLayoutAnimation(args: {
  before: ReadonlyMap<NodeId, Placement>;
  after: Scene | null;
  /** `prefers-reduced-motion: reduce`: when on, nothing is animated. */
  reducedMotion?: boolean;
}): AnimationPlan {
  const { before, after, reducedMotion = false } = args;
  const empty: AnimationPlan = { moves: [], fadeEdgeIds: [] };
  if (after === null || reducedMotion) return empty;

  const moves: NodeMove[] = [];
  for (const n of after.nodes) {
    if (n.hidden) continue;
    const from = before.get(n.id);
    if (from === undefined) continue;
    const to = { x: n.rect.x, y: n.rect.y, w: n.rect.w, h: n.rect.h };
    const moved = differs(from.x, to.x) || differs(from.y, to.y);
    const resized = differs(from.w, to.w) || differs(from.h, to.h);
    if (!moved && !resized) continue;
    moves.push({ id: n.id, from, to, moved, resized });
  }
  // With empty `moves` the edge scan below yields an empty list by itself: an early return would be
  // duplication, not a rule.
  const movedIds = new Set(moves.filter((m) => m.moved).map((m) => m.id));
  const fadeEdgeIds = after.edges
    .filter((e) => !e.hidden && (movedIds.has(e.from) || movedIds.has(e.to)))
    .map((e) => e.id);
  return { moves, fadeEdgeIds };
}

/**
 * Arming slot: connects the conversion entry point (App) and the applying side (Canvas).
 *
 * Module scope for the same reason as the overlay stack in `escape.ts`: raising a value with a single
 * owner, unrelated to rendering, to state only adds re-renders. It is **one slot**: if conversions come in
 * a row the later one wins (the earlier one was already consumed by its own snapshot, or if not, its
 * result is meaningless).
 *
 * > Invariant: arm **only right before an edit that is bound to produce a snapshot**. If no snapshot
 * > comes, the arming stays and starts **the next unrelated snapshot** from stale places. `dispatch`
 * > always ends with `recompute` → `notify`, and `planLayoutMode` with `ok` holds at least one
 * > `layout.mode` op, so it holds for now (`same` is filtered out as a rejection).
 */
let armed: ReadonlyMap<NodeId, Placement> | null = null;

export function armLayoutAnimation(placements: ReadonlyMap<NodeId, Placement>): void {
  armed = placements;
}

/** Consumed only once: the next snapshot must not animate again. */
export function takeArmedPlacements(): ReadonlyMap<NodeId, Placement> | null {
  const p = armed;
  armed = null;
  return p;
}
