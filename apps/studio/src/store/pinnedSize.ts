/**
 * Keeps a widened box at its width when the editor pins it.
 *
 * Auto layout widens a leaf whose label does not fit the variant width, but only while the node has no
 * `position` (core `resolve.ts`). So writing just the position narrowed the box back to 160 and squeezed
 * its label, in every gesture that pins nodes: dragging, aligning, grouping, switching a container to
 * free layout, and the siblings pinned along with them.
 *
 * It is done here, on the op list `dispatch` receives, and not in each planner: more than ten planners
 * write positions, and a list of sites goes stale with the next gesture (the lesson of `bake.ts`).
 */
import { applyOps, normalizeSize, resolve } from "@archflow/core";
import type { ArchDoc, DocPatchOp, NodeField, NodeId, ResolvedModel, ResolvedNode, Size } from "@archflow/core";

/** Node fields that decide the automatic width. A rename counts too: the id is the label when there is none. */
const WIDTH_FIELDS: ReadonlySet<NodeField> = new Set<NodeField>(["label", "sublabel", "variant", "style"]);

/** The size to write when this node gets a position. `undefined`: the width does not depend on it. */
export function sizeToPin(node: ResolvedNode | undefined): Size | undefined {
  if (node?.autoSize === undefined) return undefined;
  if (node.def.position != null || normalizeSize(node.def.size) !== undefined) return undefined;
  return { ...node.autoSize };
}

/** Is the written size exactly what auto layout would give? Then dropping it changes nothing on screen. */
export function isPinnedAutoSize(node: ResolvedNode | undefined): boolean {
  const size = normalizeSize(node?.def.size);
  const auto = node?.autoSize;
  return size !== undefined && auto !== undefined && size.w === auto.w && size.h === auto.h;
}

/**
 * Is this pinned leaf at its automatic width? Either the written size equals it, or the label needs no
 * widening and no size is written. Any other size is the user's choice, or a box that was already narrow.
 */
function followsLabel(node: ResolvedNode | undefined): boolean {
  if (node === undefined || node.isContainer || node.def.position == null) return false;
  return node.autoSize === undefined ? normalizeSize(node.def.size) === undefined : isPinnedAutoSize(node);
}

/**
 * Size ops that keep pinned boxes at their automatic width when their label (or variant) changes. Left
 * alone, the old size would no longer equal the automatic one, so it would pass for a size the user chose
 * and survive `Back to auto layout`.
 */
function followLabels(doc: ArchDoc, model: ResolvedModel, ops: DocPatchOp[], skip: ReadonlySet<NodeId>): DocPatchOp[] {
  const changed = new Map<NodeId, NodeId>(); // id before the ops → id after
  for (const op of ops) {
    const relabels = op.op === "node.rename" || (op.op === "node.set" && WIDTH_FIELDS.has(op.field));
    if (!relabels || skip.has(op.id) || !followsLabel(model.nodes.get(op.id))) continue;
    changed.set(op.id, op.op === "node.rename" ? op.newId : (changed.get(op.id) ?? op.id));
  }
  if (changed.size === 0) return [];
  let after: ResolvedModel;
  try {
    after = resolve(applyOps(doc, ops).doc);
  } catch {
    return []; // `dispatch` applies the same ops next and reports the failure
  }
  const out: DocPatchOp[] = [];
  for (const id of changed.values()) {
    const node = after.nodes.get(id);
    if (node === undefined || node.isContainer) continue;
    const written = normalizeSize(node.def.size);
    const next = node.autoSize;
    if (written?.w === next?.w && written?.h === next?.h) continue;
    out.push({ op: "node.set", id, field: "size", value: next === undefined ? undefined : { ...next } });
  }
  return out;
}

/**
 * Adds the matching `size` op for each position op: written when a widened leaf gets its first position,
 * removed when the position is cleared, so `Back to auto layout` leaves no trace in the document. A pinned
 * box at its automatic width also follows label changes. A size set in the same op list wins.
 */
export function withPinnedSizes(doc: ArchDoc, model: ResolvedModel | null, ops: DocPatchOp[]): DocPatchOp[] {
  if (model === null) return ops;
  const pins = new Map<NodeId, boolean>();
  const sized = new Set<NodeId>();
  for (const op of ops) {
    if (op.op !== "node.set") continue;
    if (op.field === "position") pins.set(op.id, op.value != null);
    if (op.field === "size") sized.add(op.id);
  }
  const extra: DocPatchOp[] = [];
  for (const [id, pinned] of pins) {
    if (sized.has(id)) continue;
    const node = model.nodes.get(id);
    if (pinned) {
      const size = sizeToPin(node);
      if (size !== undefined) extra.push({ op: "node.set", id, field: "size", value: size });
    } else if (node?.def.position != null && isPinnedAutoSize(node)) {
      extra.push({ op: "node.set", id, field: "size", value: undefined });
    }
  }
  extra.push(...followLabels(doc, model, ops, new Set([...pins.keys(), ...sized])));
  return extra.length === 0 ? ops : [...ops, ...extra];
}
