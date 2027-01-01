/**
 * The pure policy for bulk edge editing: 03-ux §8.2 (backlog #60).
 *
 * Sister file of `multiEdits.ts` (the node side). Its header comment **had already written down** the
 * defect this file fixes: *"when `EdgeInspector` applies a value to a merged edge, it runs
 * `planCommit` on one representative and applies the result to all `sources` ... no commit is emitted
 * at all (separate backlog #60)."*
 *
 * ## The defect was reproduced by measurement, and it was wrong **in both directions**
 *
 * When the sources of a merged scene edge are `[a->out~0(top), b->out~0(auto)]`, the representative is
 * `a->out~0`, the first in document order. The number of ops the current code emits:
 *
 * | Chosen value | Now | Correct | What is wrong |
 * |---|---|---|---|
 * | `top` | **0** | 1 (`b`) | The representative is already `top` → `planCommit` returns `null` → **nothing happens** |
 * | `bottom` | 2 | 2 | Right by coincidence |
 * | `auto` | 2 | 1 (`a`) | Emits an **unneeded op** for `b`, which is already `auto` |
 *
 * The first row is the silent failure the backlog points at, and the third is the other side (excess).
 * Both have one cause: **judging by a single representative**. Judging each target separately makes
 * both disappear.
 *
 * ## Merging **does not happen** in the fixture
 *
 * The merge key in `compileEdges` requires all three of `${visFrom} ${visTo} ${kind}` to match
 * (measured). No view of the fixture has any merge: in `overview` (`collapse: [live-captions, svcs]`) the
 * scene edges drop from 14 to 12, but those two **became self-loops and were discarded**
 * (`apigw->lambda` and `lambda->caption` are both lifted to `live-captions`), not merged. So testing this
 * defect needs a **synthetic document**: one more case of what this session kept running into, "the
 * fixture never exercised the condition, so the golden stayed silent".
 *
 * ## The representative is deterministic
 *
 * `compileEdges` uses the id of `group[0]` (first in document order) as the scene edge id. So a scene
 * edge id is always in model.edges and equals `sources[0]` (measured). Relying on this is safe.
 *
 * ## A kind change does not change derived ids
 *
 * An R26 derived id is `{from}->{to}~{n}`, so changing `kind`, `tags` or `label` leaves the **id
 * unchanged** (measured 3/3). So the selection survives right after a bulk change. A **merged group
 * can split**, though: kind is part of the merge key, so changing the kind of only some sources would
 * break that scene edge in two. This file always changes **all sources** to the same value, so it
 * never creates that situation.
 */
import type { DocPatchOp, EdgeField, EdgeId, ResolvedEdge, ResolvedModel, Scene } from "@archflow/core";
import { canonicalJson, plural } from "@archflow/core";
import type { Projection } from "./inspectorEdits.js";
import { DEFAULT_KIND } from "./edgeCreation.js";
import type { CommonValue } from "./multiEdits.js";
import { edgeIdsOf, type SelectionTarget } from "../selectionVisibility.js";

export type EdgeEditRefusalReason = "nomodel" | "noedge" | "same";

export interface EdgeEditRefusal {
  ok: false;
  reason: EdgeEditRefusalReason;
  /** The sentence to show the user as is. */
  message: string;
}

const refuse = (reason: EdgeEditRefusalReason, message: string): EdgeEditRefusal => ({ ok: false, reason, message });

/**
 * Gets the set of **document edges** from the selection: one scene edge can merge N document edges, so
 * `sources` is expanded.
 *
 * Why go through the scene: the selection holds **scene edge ids** (`onEdgeClick` puts in `edge.id`).
 * Looking those up directly in model.edges misses the other merged sources: "2 edges selected" may
 * really be 5 document edges. Duplicates are removed (two scene edges cannot hold the same source, but
 * this stays safe while the selection is out of step with the scene, between recomputes).
 */
export function edgeTargets(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
}): ResolvedEdge[] {
  const { model, scene, targets } = args;
  if (model === null) return [];
  const wanted = new Set(edgeIdsOf(targets));
  const ids: EdgeId[] = [];
  const seen = new Set<EdgeId>();
  for (const se of scene?.edges ?? []) {
    if (!wanted.has(se.id)) continue;
    for (const src of se.sources) {
      if (seen.has(src)) continue;
      seen.add(src);
      ids.push(src);
    }
  }
  // Selections not in the scene (stale ids between recomputes) are silently dropped: `pruneSelection`
  // filters them out soon after.
  return ids.map((id) => model.edges.find((e) => e.id === id)).filter((e): e is ResolvedEdge => e !== undefined);
}

/**
 * Does the whole selection share one value? The edge version of `multiEdits.commonValue`.
 *
 * Why the signatures are not unified: `commonValue` is tied to `NodeDef[]` (that file's type), while
 * edges are `ResolvedEdge`. Merging them into a generic would make both callers write type arguments
 * by hand and read worse: a 12-line duplication is cheaper than that.
 */
export function commonEdgeValue<In, Out>(
  edges: readonly ResolvedEdge[],
  read: (e: ResolvedEdge) => In | undefined,
  project: Projection<In, Out>,
): CommonValue<Out> {
  if (edges.length === 0) return { kind: "same", value: undefined };
  const first = project(read(edges[0]!));
  const key = canonicalJson(first);
  for (const e of edges.slice(1)) {
    if (canonicalJson(project(read(e))) !== key) return { kind: "mixed" };
  }
  return { kind: "same", value: first };
}

/**
 * The op list that commits the same value to the whole selection, **leaving out targets that already
 * have it**.
 *
 * This is the core of #60. `EdgeInspector` judged by one representative; here each target is judged.
 * On an empty array the caller skips dispatch (an empty banner would be a lie: the same convention as
 * `multiEdits`).
 */
export function planEdgeFieldForAll<In, Out>(
  edges: readonly ResolvedEdge[],
  field: EdgeField,
  read: (e: ResolvedEdge) => In | undefined,
  project: Projection<In, Out>,
  next: In | undefined,
): DocPatchOp[] {
  const value = project(next);
  const key = canonicalJson(value);
  const ops: DocPatchOp[] = [];
  for (const e of edges) {
    if (canonicalJson(project(read(e))) === key) continue;
    ops.push({ op: "edge.set", id: e.id, field, value });
  }
  return ops;
}

/**
 * `"default"` = field deletion, the same class as `autoAsAbsent` (attachment side) and
 * `inheritAsAbsent` (routing).
 *
 * It does two things: (a) keeps this repo's **"default = delete the field"** convention (§10.1,
 * minimal files). (b) **Works around the #15 trap** of `kind`: `ResolvedEdge.kind` is the effective
 * value already filled in by `resolve`, so "the document did not write it" cannot be told apart from
 * "`: default` was written by hand" (`routing` solved this by carrying the original separately, but
 * kind has no such field). Folding both into the same domain **makes the no-op check work**, so picking
 * `Default` again creates no phantom history.
 *
 * > [!note] This projection was first added for a **different reason**, which no longer applies
 * > Originally `edge.set kind="default"` **split doc↔source**: io **removed** `: default` when
 * > reserialising the EdgeString while core kept `kind: "default"`, so `hashValue` did not match
 * > (0 diagnostics). The io fix in the same commit (`inPlaceEdgeFieldEdit`) removed that divergence:
 * > an in-place replacement writes `: default` as is, so now **they match even when written as a
 * > string** (measured). So this projection is not for correctness but for the convention and the
 * > no-op check.
 */
export const defaultKindAsAbsent: Projection<string> = (v) => (v === undefined || v === DEFAULT_KIND ? undefined : v);

/**
 * Plan for a bulk kind change (§8.2 *"with multiple edges selected, the inspector can change their
 * kind in bulk"*).
 *
 * **`kind` has the #15 trap**: `ResolvedEdge.kind` is the effective value already filled in by
 * `resolve`, so "the document did not write it" cannot be told apart from "`: default` was written by
 * hand" (`routing` solved this by carrying the original `def.routing` separately, but kind has no such
 * field). The projection above folds both into the same domain and **makes the check work**: a cheap
 * way around the trap (extending the model is possible via R9, but this feature does not need it).
 */
export interface EdgeKindPlan {
  ok: true;
  ops: DocPatchOp[];
  kind: string;
  /** The number of document edges that actually change. */
  changedCount: number;
  /** The number of target document edges (including those already of that kind). */
  targetCount: number;
  /** The number of selected scene edges: it can differ from `targetCount` because of merging. */
  selectedCount: number;
}

export function planEdgeKind(args: {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  kind: string;
}): EdgeKindPlan | EdgeEditRefusal {
  const { model, scene, targets, kind } = args;
  if (model === null) return refuse("nomodel", "No document yet");
  const edges = edgeTargets({ model, scene, targets });
  if (edges.length === 0) return refuse("noedge", "Select at least one edge");
  // A missing kind is **E203 (error)** (measured): the document cannot be read on the next load. The UI
  // offers no value outside the list, but this function is the only gate, so it blocks here too (why not
  // `normalizeKind`: silently switching to another value would give a result other than what the user
  // picked, and rejecting is honest).
  if (!model.kinds.has(kind)) {
    return refuse("noedge", `The document has no such kind: ${kind}. Define it in kinds first`);
  }
  const ops = planEdgeFieldForAll(edges, "kind", (e) => e.kind, defaultKindAsAbsent, kind);
  if (ops.length === 0) {
    return refuse("same", edges.length === 1 ? `Already ${kind}` : `All ${edges.length} selected edges are already ${kind}`);
  }
  return {
    ok: true,
    ops,
    kind,
    changedCount: ops.length,
    targetCount: edges.length,
    selectedCount: edgeIdsOf(targets).length,
  };
}

/** The result in one sentence, used by the banner (the `describeAlign`/`describeSpacing` convention). */
export function describeEdgeKind(plan: EdgeKindPlan): string {
  const parts = [`Changed ${plural(plan.changedCount, "edge")} to ${plan.kind}`];
  // Because of merging, the selected count and changed count can differ: mention it only then (§4.4,
  // lifting/merging).
  if (plan.targetCount !== plan.selectedCount) {
    parts.push(`${plan.selectedCount} selected, standing for ${plan.targetCount} in the document (merged)`);
  } else if (plan.changedCount !== plan.targetCount) {
    parts.push(`skipped ${plan.targetCount - plan.changedCount} that already had that value`);
  }
  return `${parts.join(" · ")} · Mod+Z to undo`;
}

/**
 * The two tones of edge tags: the edge version of `multiEdits.tagBuckets` (backlog #85, §8.2 inspector
 * tag).
 *
 * A merged edge (N sources) can have differing tags. Showing the representative's tags and writing
 * that list wholesale would **silently overwrite the tags of the other sources** (a defect of the same
 * family as #60). So the rule of node multi-selection applies: tags everyone has (`all`) are removed
 * from all with ✕, and tags only some have (`some`) are filled into all on click. For an unmerged edge
 * (1), `some` is always empty and it is an ordinary chip input.
 */
export function edgeTagBuckets(edges: readonly ResolvedEdge[]): { all: string[]; some: string[] } {
  const count = new Map<string, number>();
  for (const e of edges) for (const t of new Set(e.tags)) count.set(t, (count.get(t) ?? 0) + 1);
  const all: string[] = [];
  const some: string[] = [];
  for (const [tag, n] of count) (n === edges.length ? all : some).push(tag);
  return { all, some };
}

/** Adds a tag to all targets, skipping those that have it (no phantom history). */
export function planAddEdgeTag(edges: readonly ResolvedEdge[], tag: string): DocPatchOp[] {
  const ops: DocPatchOp[] = [];
  for (const e of edges) {
    if (e.tags.includes(tag)) continue;
    ops.push({ op: "edge.set", id: e.id, field: "tags", value: [...e.tags, tag] });
  }
  return ops;
}

/** Removes a tag from all targets; the last tag deletes the field ("default = delete the field"). */
export function planRemoveEdgeTag(edges: readonly ResolvedEdge[], tag: string): DocPatchOp[] {
  const ops: DocPatchOp[] = [];
  for (const e of edges) {
    if (!e.tags.includes(tag)) continue;
    const kept = e.tags.filter((t) => t !== tag);
    ops.push({ op: "edge.set", id: e.id, field: "tags", value: kept.length === 0 ? undefined : kept });
  }
  return ops;
}

/**
 * Plan for reversing direction (03-ux §8.2, backlog #85): the op list and **the id to select after the
 * reversal**.
 *
 * ## Op order: from the back of the document
 *
 * The ordinal of a derived id (R26) is assigned by looking **only at earlier items**. So when two
 * parallel edges of the same pair (`a->b~0`, `a->b~1`) are reversed from the front, the second is
 * renamed to `a->b~0` after the first op and the second op fails with "No such edge" (the ordinal trap
 * of #54). Reversing from the back, the items before the one each op points to are still untouched, so
 * the original ids stay valid.
 *
 * ## The id the selection follows
 *
 * Reversal changes a derived id to `{to}->{from}~n`, which breaks the selection (the same problem
 * `planRename` solves for nodes). A scene edge id is that of the first of the merged group in document
 * order (`compileEdges`), so the representative's new id is computed and returned. An explicit id does
 * not change on reversal: `ResolvedEdge` does not distinguish explicit from derived, so "same shape as
 * the derivation rule means derived".
 */
export function planEdgeReverse(
  model: ResolvedModel,
  sources: readonly ResolvedEdge[],
): { ops: DocPatchOp[]; selectId: EdgeId } | null {
  if (sources.length === 0) return null;
  const targets = new Set(sources.map((e) => e.id));
  const all = model.edges;
  const derivedSeen = new Map<string, number>();
  const isDerived = all.map((e) => {
    const key = `${e.from}->${e.to}`;
    const n = derivedSeen.get(key) ?? 0;
    derivedSeen.set(key, n + 1);
    return e.id === `${key}~${n}`;
  });
  const ops: DocPatchOp[] = [];
  for (let i = all.length - 1; i >= 0; i--) {
    if (targets.has(all[i]!.id)) ops.push({ op: "edge.reverse", id: all[i]!.id });
  }
  const after = new Map<string, number>();
  const rep = sources[0]!.id;
  let selectId: EdgeId = rep;
  all.forEach((e, i) => {
    const flip = targets.has(e.id);
    const key = flip ? `${e.to}->${e.from}` : `${e.from}->${e.to}`;
    const n = after.get(key) ?? 0;
    after.set(key, n + 1);
    if (e.id === rep) selectId = isDerived[i] ? `${key}~${n}` : e.id;
  });
  return { ops, selectId };
}
