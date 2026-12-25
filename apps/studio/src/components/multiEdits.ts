/**
 * Pure policy for multi-selection bulk editing: the multi row of 03-ux §1.5.
 *
 * The spec asks for two things: (a) **show common values**, with a `Mixed` placeholder when values
 * differ, and (b) editing the value **applies it to the whole selection**.
 *
 * ## We do not copy the `EdgeInspector` precedent
 *
 * When spreading a value over merged edges, it runs `planCommit` on **one representative** and applies
 * the result to all of `sources`. In a group with differing values, if the representative already has
 * the value, `planCommit` returns `null` and **no commit goes out at all**: the rest stay unchanged
 * and the user does not know they were ignored (separate backlog item #60).
 *
 * Here **each target is judged separately**: nodes already at the value are silently skipped and only
 * the rest emit ops. That way "only 3 of N differed" goes out as exactly 3 ops, bundled into one
 * history entry.
 */
import type { DocPatchOp, NodeDef, NodeField, NodeId } from "@archflow/core";
import { canonicalJson } from "@archflow/core";
import type { Projection } from "./inspectorEdits.js";

/** Whether the whole selection has the same value. `mixed` if it differs. */
export type CommonValue<T> = { kind: "same"; value: T | undefined } | { kind: "mixed" };

/**
 * The value if all projected values are equal; `mixed` if even one differs.
 *
 * The comparison must be **the same structural comparison** as in `planCommit`: with `===`, two
 * `{w:120,h:80}` always look different, so object fields (size, tags, layout) would always show as
 * `Mixed`.
 */
export function commonValue<In, Out>(
  defs: readonly NodeDef[],
  read: (def: NodeDef) => In | undefined,
  project: Projection<In, Out>,
): CommonValue<Out> {
  if (defs.length === 0) return { kind: "same", value: undefined };
  const first = project(read(defs[0]!));
  const key = canonicalJson(first);
  for (const d of defs.slice(1)) {
    if (canonicalJson(project(read(d))) !== key) return { kind: "mixed" };
  }
  return { kind: "same", value: first };
}

/**
 * Ops that commit the same value to the whole selection, **excluding targets already at that value**.
 *
 * If the array is empty the caller must skip dispatch (with an empty op list `dispatch` returns
 * `false` and records nothing in history, but showing a banner too would be a lie).
 */
export function planFieldForAll<In, Out>(
  defs: readonly NodeDef[],
  field: NodeField,
  read: (def: NodeDef) => In | undefined,
  project: Projection<In, Out>,
  next: In | undefined,
): DocPatchOp[] {
  const value = project(next);
  const key = canonicalJson(value);
  const ops: DocPatchOp[] = [];
  for (const d of defs) {
    if (canonicalJson(project(read(d))) === key) continue;
    ops.push({ op: "node.set", id: d.id as NodeId, field, value });
  }
  return ops;
}

/**
 * Tags are a **set**, not a single value, so they are split into two tones instead of `Mixed`.
 *
 * - `all`: tags every selected item has. Pressing ✕ here removes them from all.
 * - `some`: tags only some have. Drawn dimmed, and pressing **adds them to all** (the default is
 *   adding, not removing. Removing what only some have is the harder direction to undo, so it is not
 *   the default action).
 */
export function tagBuckets(defs: readonly NodeDef[]): { all: string[]; some: string[] } {
  const count = new Map<string, number>();
  for (const d of defs) for (const t of new Set(d.tags ?? [])) count.set(t, (count.get(t) ?? 0) + 1);
  const all: string[] = [];
  const some: string[] = [];
  for (const [tag, n] of count) (n === defs.length ? all : some).push(tag);
  all.sort();
  some.sort();
  return { all, some };
}

/** Adds a tag to every selected item, skipping targets that already have it. */
export function planAddTag(defs: readonly NodeDef[], tag: string): DocPatchOp[] {
  const ops: DocPatchOp[] = [];
  for (const d of defs) {
    const cur = d.tags ?? [];
    if (cur.includes(tag)) continue;
    ops.push({ op: "node.set", id: d.id as NodeId, field: "tags", value: [...cur, tag] });
  }
  return ops;
}

/** Removes a tag from every selected item; skips targets without it, drops the field if last. */
export function planRemoveTag(defs: readonly NodeDef[], tag: string): DocPatchOp[] {
  const ops: DocPatchOp[] = [];
  for (const d of defs) {
    const cur = d.tags ?? [];
    if (!cur.includes(tag)) continue;
    const kept = cur.filter((t) => t !== tag);
    ops.push({
      op: "node.set",
      id: d.id as NodeId,
      field: "tags",
      // Delete the field instead of leaving an empty array: this repo's "default = delete the field" rule.
      value: kept.length === 0 ? undefined : kept,
    });
  }
  return ops;
}
