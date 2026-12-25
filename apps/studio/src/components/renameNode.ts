/**
 * Renaming a node id: the unimplemented 03-ux §1.5 inspector item (`edit id`).
 *
 * **The op existed from the start.** `node.rename` in `core` and the reference rewrite in io (edge
 * strings, `from`/`to`, `collapse`/`expand`/`match.nodes` in views) were in place; **only the place to
 * press was missing**: `id: nginx` in the inspector was static text.
 *
 * ## Why a separate planner
 *
 * `core` blocks collisions by **throwing** (`PatchError: The id already exists`). A throw makes the
 * store cancel the whole op and the user sees one red banner, which does not say what to fix.
 * Following this repo's convention (`planDeletion`, `planReparent`, `planGroup`), it decides **before
 * pressing** and gives the reason as a sentence.
 *
 * There are three checks, in the order useful to the user:
 * 1. Unchanged → quiet no-op (common, since a mere blur of the input commits)
 * 2. R3 violation → show the pattern as is. Failing it means **E105** even after saving
 * 3. Collision → say who already uses that id
 */
import { ID_RE, type DocPatchOp, type NodeId, type ResolvedModel } from "@archflow/core";

export interface RenamePlan {
  ok: true;
  /** Empty array if unchanged: even if the caller dispatches, no history is created. */
  ops: DocPatchOp[];
  from: NodeId;
  to: NodeId;
}

export interface RenameRefusal {
  ok: false;
  reason: "pattern" | "collision" | "missing";
  /** The sentence to show the user as is. */
  message: string;
}

export function planRename(args: {
  model: ResolvedModel | null;
  id: NodeId;
  newId: string;
}): RenamePlan | RenameRefusal {
  const { model, id } = args;
  // Surrounding whitespace is not what the user meant: common on paste, and it certainly violates R3.
  const to = args.newId.trim();
  if (model === null) return { ok: false, reason: "missing", message: "There is no document" };
  if (!model.nodes.has(id)) {
    return { ok: false, reason: "missing", message: `No such node: ${id}` };
  }
  if (to === id) return { ok: true, ops: [], from: id, to };
  if (!ID_RE.test(to)) {
    return {
      ok: false,
      reason: "pattern",
      message: `An id must be lowercase kebab-case: ^[a-z][a-z0-9_-]{0,63}$ (got ${to === "" ? "an empty value" : to})`,
    };
  }
  if (model.nodes.has(to)) {
    return { ok: false, reason: "collision", message: `This id already exists: ${to}` };
  }
  return { ok: true, ops: [{ op: "node.rename", id, newId: to }], from: id, to };
}

/**
 * Success message, used by the banner.
 *
 * **Says that references are updated too.** That is what the user most wants to know about this edit:
 * names inside edge strings and node lists in views follow without being touched (io `renameNode`).
 */
export function describeRename(plan: RenamePlan): string {
  if (plan.ops.length === 0) return "The id is unchanged";
  return `Renamed the id ${plan.from} → ${plan.to} and updated references in edges and views (Mod+Z to undo)`;
}
