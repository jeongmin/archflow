/**
 * **Back to auto layout**: clears baked positions and hands placement back to ELK. Backlog #81-D.
 *
 * Every gesture where baking (#58, #81) writes a position plants `position` in the document, so
 * **without a way to clear it, it is a one-way ticket**. Past the undo horizon, the only way back for
 * a canvas user is editing the source panel by hand.
 *
 * The rule is the **same** as the Auto/Custom toggle of `size`: "Auto" means **removing** the field,
 * not writing some value (§10.1 P5: defaults are not written to the file). So a reverted document is
 * **byte-identical** to one that never had positions (measured: returns exactly to the original
 * source).
 *
 * The global auto layout in §4.5 is the opposite: it **writes** positions (it applies, not reverts).
 */
import { plural } from "@archflow/core";
import type { DocPatchOp, NodeId, ResolvedModel } from "@archflow/core";

export interface UnbakePlan {
  ok: true;
  /** **One array**: comes back together in a single undo (R35). */
  ops: DocPatchOp[];
  /** Number of nodes whose position was cleared. */
  count: number;
}

export interface UnbakeRefusal {
  ok: false;
  reason: "nomodel" | "nonode" | "none";
  message: string;
}

/**
 * `scope: "self"`: only this node. `scope: "children"`: all direct children (container action).
 *
 * The children scope goes down **only one level**. Sweeping all descendants would also throw away
 * placement the user arranged by hand inside other containers, which they can clear by selecting
 * that container and pressing again. The hard-to-undo option is not the default.
 */
export function planUnbake(args: {
  model: ResolvedModel | null;
  nodeId: NodeId;
  scope: "self" | "children";
}): UnbakePlan | UnbakeRefusal {
  const { model, nodeId, scope } = args;
  if (model === null) return { ok: false, reason: "nomodel", message: "No document yet" };
  const node = model.nodes.get(nodeId);
  if (node === undefined) return { ok: false, reason: "nonode", message: `No such node: "${nodeId}"` };

  const ids = scope === "self" ? [nodeId] : node.childIds;
  const ops: DocPatchOp[] = [];
  for (const id of ids) {
    if (model.nodes.get(id)?.def.position == null) continue;
    ops.push({ op: "node.set", id, field: "position", value: undefined });
  }
  if (ops.length === 0) {
    return {
      ok: false,
      reason: "none",
      message: scope === "self" ? "Already on auto layout" : "No child has a fixed position",
    };
  }
  return { ok: true, ops, count: ops.length };
}

export function describeUnbake(plan: UnbakePlan): string {
  return `Cleared ${plural(plan.count, "position")}; auto layout places them again · Mod+Z to undo`;
}
