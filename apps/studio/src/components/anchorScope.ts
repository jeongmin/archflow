/**
 * "Where is this field shared with?": the pure model read by the inspector's **edit scope toggle**
 * (ADR 0006 Phase 2).
 *
 * [[anchorBadge]] only says "this item **has** shared values" (per node, read-only). The toggle needs
 * one step more: **which field** is shared, and **which ops** must go out when [all shared] is
 * pressed.
 *
 * ## The field key is the segment **after** the prefix
 *
 * The last segment of the site path must not be used: `["nodes",0,"size","w"]` yields `w` and
 * `["nodes",0,"tags",0]` yields `0`. Neither is a `NodeField`, and no op can be built from them. The
 * slot right after the prefix is the field of the node.
 *
 * ## Some aliases cannot be fanned out to
 *
 * If an alias points into `kinds`, `meta`, `views`, a root unknown key or an edge item, **no op targets
 * that place** (`DocPatchOp` handles only nodes, edges and views, and edges are left out of Phase 2
 * because their derived ids (R26) risk shifting ordinals). Such anchors cannot offer [all shared]:
 * fanning out to only part makes the rest change along with the anchor and the two ledgers diverge.
 *
 * **[this place only] is always possible.** io's expansion is a byte copy unrelated to core's op
 * vocabulary, so it does not ask about reachability.
 */
import type { ArchDoc, NodeDef, NodeField, NodeId } from "@archflow/core";
import type { AnchorGraph } from "@archflow/io";

/** The place one fan-out op targets. */
export interface FanoutTarget {
  id: NodeId;
  field: NodeField;
}

export interface FieldSharing {
  /** Number of aliases referring to this value, inside and outside this node. */
  aliasCount: number;
  /** One per alias site. Incomplete if `canFanOut` is false, so must not be used. */
  targets: readonly FanoutTarget[];
  /** Is every alias reachable by `node.set`? If false, [all shared] is blocked. */
  canFanOut: boolean;
}

const NODE_FIELDS = new Set<string>([
  "label", "sublabel", "variant", "icon", "endpoint", "tags",
  "position", "size", "z", "header", "layout", "collapsed", "style", "badges",
]);

const isNodeField = (v: unknown): v is NodeField => typeof v === "string" && NODE_FIELDS.has(v);

/**
 * Document path (`["nodes",0,"children",1,"style"]`) → that node's id and field.
 *
 * `null` if it does not start with `nodes` (= `kinds`, `meta`, `views`, unknown keys) or the field is
 * not a `NodeField`: `node.set` cannot reach that place.
 */
export function nodeFieldAtPath(
  doc: ArchDoc | null,
  path: readonly (string | number)[],
): FanoutTarget | null {
  if (doc === null || path[0] !== "nodes") return null;
  let list: readonly NodeDef[] | undefined = doc.nodes;
  let node: NodeDef | undefined;
  let i = 1;
  for (;;) {
    const idx = path[i];
    if (typeof idx !== "number" || list === undefined) return null;
    node = list[idx];
    if (node === undefined) return null;
    i += 1;
    if (path[i] !== "children") break;
    list = node.children;
    i += 1;
  }
  const field = path[i];
  // It must be **exactly the field slot**. `size.w` (more segments after) is a partial value that no op
  // can build.
  if (!isNodeField(field) || i !== path.length - 1) return null;
  return { id: node.id, field };
}

/** Does the path start with prefix, followed by this node's own field (under `children` is another's)? */
function ownFieldOf(
  path: readonly (string | number)[],
  prefix: readonly (string | number)[],
): NodeField | null {
  if (path.length <= prefix.length) return null;
  if (!prefix.every((seg, i) => path[i] === seg)) return null;
  const rest = path.slice(prefix.length);
  if (rest.includes("children")) return null;
  return isNodeField(rest[0]) ? rest[0] : null;
}

/**
 * Fields for which this node **holds a definition referenced from outside**. Fields that only borrow
 * via alias are excluded: editing there changes only that place today too, so there is no choice.
 */
export function sharedFieldsOf(
  graph: AnchorGraph,
  doc: ArchDoc | null,
  prefix: readonly (string | number)[],
): Map<NodeField, FieldSharing> {
  const out = new Map<NodeField, FieldSharing>();
  for (const entry of graph.entries) {
    if (entry.aliases.length === 0) continue;
    const field = ownFieldOf(entry.definition.path, prefix);
    if (field === null) continue;
    const targets: FanoutTarget[] = [];
    let canFanOut = true;
    for (const site of entry.aliases) {
      const t = nodeFieldAtPath(doc, site.path);
      if (t === null) canFanOut = false;
      else targets.push(t);
    }
    out.set(field, { aliasCount: entry.aliases.length, targets, canFanOut });
  }
  return out;
}

/**
 * Is there **anything to choose** on this node now, i.e. whether to draw the toggle. `null` if no field
 * is shared.
 *
 * Several fields can be shared, with different numbers ("label in 2 places, style in 3"). There is
 * just one toggle per node, showing the **maximum**: one toggle per field would require changing the
 * signatures of five sections (Phase 1 chose per node for the badge for the same reason). The actual
 * fan-out goes out with the site list of **the edited field**, so only the number is representative
 * and the behavior is exact.
 */
export function scopeSummaryOf(shared: Map<NodeField, FieldSharing>): {
  maxAliases: number;
  canFanOut: boolean;
  fields: readonly NodeField[];
} | null {
  if (shared.size === 0) return null;
  let maxAliases = 0;
  let canFanOut = true;
  for (const s of shared.values()) {
    maxAliases = Math.max(maxAliases, s.aliasCount);
    if (!s.canFanOut) canFanOut = false;
  }
  return { maxAliases, canFanOut, fields: [...shared.keys()] };
}
