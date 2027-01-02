/**
 * The pure calculations the palette needs to create a node (03-ux §1.3 tab A).
 *
 * It does not touch the store: it only decides where to create (`containerAt`) and with which id
 * (`uniqueNodeId`). The actual creation is done by `dispatch({op: "node.add"})`.
 */
import type { DocPatchOp, NodeDef, NodeId, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { autoInsertionIndex, containerAt } from "./insertionIndex.js";

/**
 * Drop payload MIME. It lives **here, not in the component**: the canvas must know this contract too,
 * and one constant is no reason to pull the Palette component module into the canvas import graph.
 */
export const PALETTE_DND_MIME = "application/x-archflow-palette";

/** Palette item: on click or drop, its `make()` builds the NodeDef. */
export interface PaletteItem {
  key: string;
  label: string;
  /** What to draw on the 48×48 tile. Icon catalog items are a later step. */
  glyph: string;
  hint: string;
  make(id: NodeId): NodeDef;
}

/**
 * An unused id starting from `base`. If taken, `-2`, `-3` … is appended.
 *
 * An id must be unique across the document (schema E1xx), and edges and views refer to nodes by it,
 * so creating a colliding id breaks the document on the next load.
 */
export function uniqueNodeId(base: string, taken: { has(id: string): boolean }): NodeId {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * The §1.3 `Basic` section. The icon catalog (AWS, general) and variant presets are a later step:
 * this section alone already makes "you can create a node" true.
 *
 * The container is `variant: "container"`, the one in `BUILTIN_VARIANTS` defined for containers
 * (white translucent fill + border). At first `band` was used, but that is a tint without a border
 * and not meant for containers (it was confused with the fixtures using it as a band
 * style).
 *
 * `children: []` is included: this is the mark that "a container was declared", and `containerAt`
 * looks at it. Until a child arrives it renders as a card (correct, since there is nothing to wrap).
 */
export const BASIC_ITEMS: readonly PaletteItem[] = [
  {
    key: "leaf",
    label: "Empty node",
    glyph: "▭",
    hint: "Leaf node with only a label",
    make: (id) => ({ id, label: id }),
  },
  {
    key: "decision",
    label: "Decision",
    glyph: "◇",
    hint: "A question, with one line out for each answer",
    make: (id) => ({ id, label: id, variant: "decision" }),
  },
  {
    key: "container-free",
    label: "Container",
    glyph: "▢",
    hint: "No auto layout; you position the children",
    make: (id) => ({ id, label: id, variant: "container", children: [] }),
  },
  {
    key: "container-row",
    label: "row",
    glyph: "▥",
    hint: "Lays children out in a row",
    make: (id) => ({ id, label: id, variant: "container", layout: { mode: "row" }, children: [] }),
  },
  {
    key: "container-column",
    label: "column",
    glyph: "▤",
    hint: "Lays children out in a column",
    make: (id) => ({ id, label: id, variant: "container", layout: { mode: "column" }, children: [] }),
  },
  {
    key: "container-grid",
    label: "grid",
    glyph: "▦",
    hint: "Lays children out in a grid",
    make: (id) => ({ id, label: id, variant: "container", layout: { mode: "grid", cols: 2 }, children: [] }),
  },
];

/** key → item. Callers need not know the lists even as catalog sections grow. */
export function resolvePaletteItem(key: string): PaletteItem | null {
  return BASIC_ITEMS.find((i) => i.key === key) ?? null;
}

export interface CreationPlan {
  ops: DocPatchOp[];
  /** The node id to be created, used by the caller to select it right after creation. */
  id: NodeId;
  /** The parent it goes into (`null` = top level), used by the caller to bake that level (#81). */
  parentId: NodeId | null;
}

/**
 * Computes "create this item here" **as a list of ops**. All of the 03-ux §1.3 creation policy is
 * here.
 *
 * This time showed why assembling it in the UI layer (App) is wrong: with only a helper extracted and
 * the policy left in App, **the regression test rebuilt it by hand without going through the policy,
 * locking in the behavior the policy is meant to block (writing position into a row container)**
 * (`dispatch` does not rerun validate, so not even W303 fires).
 *
 * Four unimplemented features need the same policy: canvas drag reparent (02-boxmodel §36-40),
 * outline row DnD reparenting (§1.3 tab B), duplicate (`Mod+D`, §6) and grouping (`Mod+G`, §4.2).
 *
 * `toRelative` is taken as an argument: the absolute → parent-relative conversion needs the parent def
 * (header, padding) and the rendered rect, so the store owns it. Taking it as input keeps this
 * function pure and testable down to the numbers.
 */
export function planNodeCreation(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  item: PaletteItem;
  /** Drop point (flow coordinates). `null` if click creation could not get the viewport center. */
  at: Vec2 | null;
  toRelative(parentId: NodeId | null, absolute: Vec2): Vec2;
}): CreationPlan {
  const { model, scene, item, at, toRelative } = args;
  const parentId = containerAt(scene, model, at);
  const id = uniqueNodeId(item.key, model?.nodes ?? EMPTY_TAKEN);
  const node = item.make(id);
  // **Position and index are exclusive** (02-boxmodel §6 solution 4: "the drop target container's
  // layout.mode decides the interpretation: free means a position drop, auto means an index drop"). An
  // auto layout container ignores child positions (validate gives W303), so writing one only clutters
  // the document with a field that has no effect. Instead, **where** the drop point falls among the
  // siblings must be reflected in the `children` order (§39 · §132).
  const index = autoInsertionIndex({ model, scene, parentId, point: at });
  const position = index === null && at !== null ? toRelative(parentId, at) : undefined;
  const op: Extract<DocPatchOp, { op: "node.add" }> = {
    op: "node.add",
    parentId,
    node: position === undefined ? node : { ...node, position },
  };
  // `index` 0 is a valid value, so a truthy check would leak a front insertion to the end.
  // On the position path (`null`) the field itself is omitted: the same "omitted = append at end"
  // convention as `reparentOp`.
  if (index !== null) op.index = index;
  return { ops: [op], id, parentId };
}

const EMPTY_TAKEN: { has(id: string): boolean } = { has: () => false };
