/**
 * Edge creation policy: the pure decisions used by the connect tool (03-ux §8.1).
 *
 * Without this module there was **no way at all to create an edge on the canvas**. The node side was
 * in place (palette creation, reordering, reparenting), but for relationships, the other half of a
 * diagram, typing the source by hand was the only path. There was no `onConnect` and nothing in the UI
 * emitted `edge.add`.
 *
 * **There is one more rejection reason than in the spec.** §8.1 lists only two (itself, duplicate),
 * but in this repo an ancestor↔descendant edge is **error E211** (R12: routing is undefined across a
 * containment relationship). Allowing it would raise a red diagnostic the moment it is made, so it is
 * blocked at creation. So every rejection reason maps 1:1 to "how the document would go wrong if this
 * were made": `self`=E206, `hierarchy`=E211, `kind`=E203, `missing`=E201. The only exception is
 * `duplicate`, the one **UI-only** rule with no diagnostic (§8.1).
 */
import { DEFAULTS, type DocPatchOp, type EdgeDef, type NodeId, type Rect, type ResolvedModel, type RouteInput, type Vec2 } from "@archflow/core";
import { route } from "@archflow/routing";
import { assignCorners, type EndShape } from "@archflow/scene";

/** The document's default kind. `resolve` uses this constant (not doc.defaults), so omission means it. */
export const DEFAULT_KIND: string = DEFAULTS.edge.kind ?? "default";

export type EdgeRefusalReason = "self" | "duplicate" | "hierarchy" | "kind" | "missing";

/**
 * Mode state of the connect tool (§8.1). `null` = tool off.
 *
 * The palette button and canvas clicks must see the same state, so App holds it and passes it to both.
 */
export interface ConnectMode {
  /** The node picked as the source. `null` = still waiting for a source. */
  source: NodeId | null;
  /** Kind of the edge to create. Cycle with `Tab`, or pick from the palette swatches. */
  kind: string;
  /**
   * A session opened by dragging a port dot (#49): it ends on release. It shares validation and the
   * ghost with the connect tool (E), but the palette button stays off and one `Esc` ends it
   * ([[connectDrag]]).
   */
  drag?: boolean;
}

/**
 * The new edge is **not selected**, so the derived id is not predicted. In the repeated wiring of
 * §8.1, opening the inspector every time would break the flow, and there is no kind/label editing yet
 * anyway (§8.2 not implemented).
 */
export interface EdgePlan {
  ok: true;
  ops: DocPatchOp[];
}

export interface EdgeRefusal {
  ok: false;
  reason: EdgeRefusalReason;
  /** The sentence to show the user as is (§8.1 "toast"). */
  message: string;
}

export interface KindOption {
  name: string;
  /** Swatch colour, used as is by the kind swatches of the palette (§8.2 "colour swatch"). */
  color: string;
  label: string;
}

const refuse = (reason: EdgeRefusalReason, message: string): EdgeRefusal => ({ ok: false, reason, message });

/** Is `ancestor` an ancestor of `of`? For the E211 check. Only walks up the parent chain. */
export function isAncestor(model: ResolvedModel, ancestor: NodeId, of: NodeId): boolean {
  let cur = model.nodes.get(of)?.parentId ?? null;
  while (cur !== null) {
    if (cur === ancestor) return true;
    cur = model.nodes.get(cur)?.parentId ?? null;
  }
  return false;
}

/** The `kind` notation: the default kind is left out of the sentence (as it is left out of the file). */
const kindSuffix = (kind: string): string => (kind === DEFAULT_KIND ? "" : ` : ${kind}`);

/**
 * Plans the op that connects two nodes. If it cannot be made, returns the reason without throwing.
 *
 * A default `kind` is **not written into the file** (P5: styles by name, omit defaults). io records
 * this op in EdgeString shorthand (`"a -> b"`), so it looks like a hand-written document.
 */
export function planEdgeCreation(args: {
  model: ResolvedModel | null;
  from: NodeId;
  to: NodeId;
  /** A key of `kinds`. The default kind is omitted when recorded. */
  kind: string;
}): EdgePlan | EdgeRefusal {
  const { model, from, to, kind } = args;
  if (model === null) return refuse("missing", "No document yet");
  if (!model.nodes.has(from)) return refuse("missing", `No such node: "${from}"`);
  if (!model.nodes.has(to)) return refuse("missing", `No such node: "${to}"`);
  // Self-loop first: it must precede the ancestry check (a node is not its own ancestor, so that
  // check would miss it).
  if (from === to) return refuse("self", `A node cannot connect to itself: "${from}"`);
  if (!model.kinds.has(kind)) return refuse("kind", `The document has no such kind: "${kind}"`);
  if (isAncestor(model, from, to) || isAncestor(model, to, from)) {
    return refuse("hierarchy", `A container cannot connect to its own descendant: "${from}" ↔ "${to}" [R12]`);
  }
  // A duplicate requires **the same kind too** (§8.1): connecting the same pair with another kind is
  // fine.
  if (model.edges.some((e) => e.from === from && e.to === to && e.kind === kind)) {
    return refuse("duplicate", `This connection already exists: "${from}" → "${to}"${kindSuffix(kind)}`);
  }
  const edge: EdgeDef = kind === DEFAULT_KIND ? { from, to } : { from, to, kind };
  return { ok: true, ops: [{ op: "edge.add", edge }] };
}

/**
 * The kinds defined by the document, used by the kind picker of the connect tool.
 *
 * `resolve` puts `default` first and then fills in document order, so the Map order is used as is. Spec
 * §8.1 says "cycle through 7", but there is **only 1 built-in kind, `default`** (01-schema §4.3), and
 * the 7 are defined by the prototype document. So this cycles through this document's kinds, not a
 * fixed set of seven.
 */
export function kindOptions(model: ResolvedModel | null): KindOption[] {
  if (model === null) return [];
  return [...model.kinds].map(([name, k]) => ({ name, color: k.color, label: k.label === "" ? name : k.label }));
}

/** Cycles kinds (§8.1 `Tab`). A current value not in the list (it vanished) enters from either end. */
export function cycleKind(names: readonly string[], current: string, dir: 1 | -1): string {
  if (names.length === 0) return current;
  const i = names.indexOf(current);
  if (i < 0) return (dir === 1 ? names[0] : names[names.length - 1])!;
  return names[(i + dir + names.length) % names.length]!;
}

/** Resets a kind that is not in the list to a safe value, for when a file change removed the kind. */
export function normalizeKind(names: readonly string[], current: string): string {
  if (names.includes(current)) return current;
  return names.includes(DEFAULT_KIND) ? DEFAULT_KIND : (names[0] ?? DEFAULT_KIND);
}

/**
 * The `d` of the ghost line, using **the same router as real edges**. The cursor is passed as a
 * zero-size rectangle: `borderIntersection` turns width and height 0 back into the centre point, so
 * the attachment point is the cursor itself.
 *
 * Over a target node, that node's rect is passed, previewing **the same path as the committed edge**,
 * except for what depends on the rest of the picture: the committed edge also avoids other boxes, may
 * join a bundle, and moves off lines it would run on top of. On a diamond it takes the nearest corner,
 * while the committed edge leaves a corner to the lines that are there already.
 *
 * `shapes` are those of the two nodes.
 */
export function ghostPath(
  source: Rect,
  target: Rect | Vec2,
  shapes: { source: EndShape; target?: EndShape } = { source: "box" },
): string {
  const rect: Rect = "w" in target ? target : { x: target.x, y: target.y, w: 0, h: 0 };
  const ends = { source: shapes.source, target: shapes.target ?? "box" };
  const input: RouteInput = {
    source,
    target: rect,
    sourceSideHint: "auto",
    targetSideHint: "auto",
    routing: "orthogonal",
    ...(Object.values(ends).includes("diamond") ? { aroundEnds: true } : {}),
  };
  return route(assignCorners([{ from: "source", to: "target", look: "", input, ...ends }], route)[0]!).svgPath;
}
