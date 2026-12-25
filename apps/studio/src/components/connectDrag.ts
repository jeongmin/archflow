/**
 * Pure layer of **drag** edge creation (the default path of 03-ux §8.1 · #49): port dot places, wheel
 * kind cycle, Esc steps.
 *
 * **Only port dots start a connection** (decided 2026-12-16). The spec's "anywhere on the border" is a
 * ring already used by the container border grip and resize handles, and all three drag modifiers are
 * taken (Shift select · Alt duplicate · Mod no assist). The rest of the border keeps doing what it did.
 *
 * Decision, commit and ghost are the same as the connect tool's (E) ([[edgeCreation]]): a drag is a
 * connect tool session with `ConnectMode.drag` on, and release ends the session.
 */
import type { NodeId, Rect, ResolvedModel, Side, Vec2 } from "@archflow/core";
import { isAncestor, type ConnectMode } from "./edgeCreation.js";
import type { EscapeState } from "../escape.js";

/** Visible diameter (§8.1 "10px diameter"), in screen px. */
export const PORT_DOT = 10;
/** Grabbable diameter: a bit more generous than the visible dot. */
export const PORT_HIT = 16;
/** Movement needed to count as a drag (screen px). Releasing before that passes it on as a node click. */
export const DRAG_THRESHOLD = 4;
/**
 * Dots are not drawn if the short side on screen is smaller than this: they would cover the node and
 * leave no spot to select or move it. At that zoom use the connect tool (E).
 */
export const PORT_MIN_SIDE = 28;

export interface PortPoint {
  side: Side;
  at: Vec2;
}

/** Port dots at the middle of the four sides (flow coordinates). Empty array if the node looks too small. */
export function portPoints(rect: Rect, zoom: number): PortPoint[] {
  if (Math.min(rect.w, rect.h) * zoom < PORT_MIN_SIDE) return [];
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  return [
    { side: "top", at: { x: cx, y: rect.y } },
    { side: "right", at: { x: rect.x + rect.w, y: cy } },
    { side: "bottom", at: { x: cx, y: rect.y + rect.h } },
    { side: "left", at: { x: rect.x, y: cy } },
  ];
}

export function passedThreshold(from: Vec2, to: Vec2): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) >= DRAG_THRESHOLD;
}

/**
 * Is the node under the cursor a drop target? The source node itself and **containers wrapping it** are
 * empty space.
 *
 * A container's area includes its inner empty space, so without filtering, the parent gets an invalid
 * outline the whole time you drag within it, and even a short drag and drop yields an "inside relation"
 * rejection. The §8.1 "drop on empty space = cancel" is what applies here. The other direction
 * (container → its own child) points at a specific node, so the rejection reason is given.
 */
export function dragTarget(model: ResolvedModel | null, from: NodeId, hit: NodeId | null): NodeId | null {
  if (hit === null || hit === from) return null;
  return model !== null && isAncestor(model, hit, from) ? null : hit;
}

/** One mouse wheel notch (usually 100) counts once; small trackpad deltas accumulate into one. */
const WHEEL_STEP = 60;

/**
 * Wheel during drag = kind cycle (§8.1). Takes the accumulated delta and returns the direction to step
 * now and the remaining accumulation. However large one event, it steps only once, so momentum
 * scrolling does not spin through the list several times.
 */
export function wheelKindStep(acc: number, deltaY: number): { acc: number; step: 1 | -1 | 0 } {
  // Discard the accumulation on a direction change, or the first step back is swallowed.
  const next = Math.sign(acc) === -Math.sign(deltaY) ? deltaY : acc + deltaY;
  if (Math.abs(next) < WHEEL_STEP) return { acc: next, step: 0 };
  return { acc: 0, step: next > 0 ? 1 : -1 };
}

/**
 * Connect state as seen by the `Esc` ladder. A drag is `idle` even with a source picked: clearing only
 * the source would leave the tool on, but the user never turned it on.
 */
export function connectEscapeState(connect: ConnectMode | null): EscapeState["connect"] {
  if (connect === null) return "off";
  return connect.source === null || connect.drag === true ? "idle" : "armed";
}
