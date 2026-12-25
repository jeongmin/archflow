/**
 * Node label inline editing policy: 03-ux §3.1 double-click (leaf), §9.1 `Enter`/`F2`, right after §4.2
 * `Mod+G` (backlog #66).
 *
 * ## Four entry points with different rules
 *
 * | Entry | Target | Basis |
 * |---|---|---|
 * | Double-click | **Leaves only** | §3.1:469: double-clicking a container went to context entry (R24) |
 * | `Enter` | **Leaves only** | §3.3 assigns `Enter` on a selected **container** to context entry |
 * | `F2` | **All nodes** | §9.1 assigns it unconditionally: the only key to edit a container label |
 * | Right after `Mod+G` | New container | §4.2:587 *"enter inline label editing immediately"* |
 *
 * So "can this be edited" **depends on the entry path**. Mashing it into one predicate lets double-click
 * edit containers and override R24.
 *
 * ## Value rules are **the same** as the inspector's
 *
 * `label` shows the `id` when omitted (01-schema §85). So an empty string is not an "empty label" but
 * **field deletion**, which `blankAsAbsent` already covers. The commit also goes through `planCommit`, so
 * no op is emitted for an equal value: with two copies, an inline fix and an inspector fix would make
 * different documents.
 */
import type { DocPatchOp, NodeId, ResolvedModel, Scene } from "@archflow/core";
import { blankAsAbsent, planCommit } from "./inspectorEdits.js";

/** The path that started the edit: eligibility differs by path (table above). */
export type LabelEditEntry = "dblclick" | "enter" | "f2" | "group";

export type LabelEditRefusal = {
  ok: false;
  reason: "nomodel" | "notfound" | "hidden" | "container";
  message: string;
};
export type LabelEditOk = {
  ok: true;
  nodeId: NodeId;
  /** Value put in the input at edit start: **empty string** without a label (placeholder shows the id). */
  initial: string;
};

/**
 * Can this node be edited inline through this path?
 *
 * Why `hidden` is rejected: a node inside a collapsed ancestor or hidden by a view has no rect on screen,
 * so there is no place for the edit box. The same rule as `pruneSelection` keeping "the selection is on
 * screen".
 */
export function labelEditScope(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  nodeId: NodeId;
  entry: LabelEditEntry;
}): LabelEditOk | LabelEditRefusal {
  const { model, scene, nodeId, entry } = args;
  if (model === null) return { ok: false, reason: "nomodel", message: "No document yet" };
  const node = model.nodes.get(nodeId);
  if (node === undefined) return { ok: false, reason: "notfound", message: `No such node: ${nodeId}` };

  const sceneNode = scene?.nodes.find((n) => n.id === nodeId && !n.hidden);
  if (sceneNode === undefined) {
    return { ok: false, reason: "hidden", message: "A node that is not on screen cannot be edited" };
  }

  // Double-click and Enter leave containers alone: that gesture belongs to context entry (R24, §3.3).
  if (node.isContainer && (entry === "dblclick" || entry === "enter")) {
    return {
      ok: false,
      reason: "container",
      message: "Press F2 to edit a container label; double-click and Enter go inside it",
    };
  }

  return { ok: true, nodeId, initial: node.def.label ?? "" };
}

/**
 * Commit: **an empty array** if the value is unchanged (no undo entry is created).
 *
 * An empty string is field deletion (`blankAsAbsent`). So clearing the label of `nginx` removes the
 * `label` key from the document while the screen keeps the id: to the user it looks "as before", which is
 * what the schema default means (01-schema §85 *"the id as is when omitted"*).
 */
export function planLabelCommit(args: {
  model: ResolvedModel | null;
  nodeId: NodeId;
  next: string;
}): DocPatchOp[] {
  const { model, nodeId, next } = args;
  const current = model?.nodes.get(nodeId)?.def.label;
  const plan = planCommit(blankAsAbsent, current, next.trim());
  if (plan === null) return [];
  return [{ op: "node.set", id: nodeId, field: "label", value: plan.value }];
}

/** Banner text: tells deletion and change apart. */
export function describeLabelCommit(nodeId: NodeId, next: string): string {
  return next.trim() === ""
    ? `Cleared the label of "${nodeId}"; the id is shown instead · Mod+Z to undo`
    : `Changed the label to "${next.trim()}" · Mod+Z to undo`;
}
