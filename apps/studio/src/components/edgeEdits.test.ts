/**
 * Bulk edge editing: backlog #60 (03-ux §8.2).
 *
 * Three oracles:
 * 1. **Op count**: the defect of this item ran both ways, "0 ops emitted" (silent no-op) and "an op
 *    emitted although the value already matches" (excess). The counts are pinned exactly.
 * 2. **Diagnostics**: a missing kind is `E203` (error), so the document cannot be read on the next
 *    load. There must be 0 after commit.
 * 3. **Bytes**: for the same reason as `grouping.test.ts` and `layoutMode.test.ts`. A kind change
 *    rewrites the EdgeString, and a tree comparison does not show what happens to alignment, comments
 *    and `#tag`.
 *
 * ## Merged edges **cannot be reproduced with the fixture**
 *
 * The merge key in `compileEdges` requires all three of `${visFrom} ${visTo} ${kind}` to match. No
 * view of the fixture has any merge (measured): in `overview` the scene edges drop from 14 to 12, but
 * those two became self-loops and were discarded, not merged. So the test for the
 * representative-comparison defect uses a **synthetic document** (`MERGED`). This is one more case of
 * what this session kept running into: "the fixture never exercised the condition, so the golden
 * stayed silent".
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { validate, type ResolvedModel, type Scene } from "@archflow/core";
import { MemoryFilePort, parseDocument } from "@archflow/io";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import type { SelectionTarget } from "../selectionVisibility.js";
import { autoAsAbsent } from "./inspectorEdits.js";
import {
  commonEdgeValue,
  describeEdgeKind,
  edgeTagBuckets,
  edgeTargets,
  planAddEdgeTag,
  planEdgeFieldForAll,
  planEdgeKind,
  planEdgeReverse,
  planRemoveEdgeTag,
} from "./edgeEdits.js";
import { blankAsAbsent } from "./inspectorEdits.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loaded(src = fixture): Promise<EditorStore> {
  const store = createEditorStore(new MemoryFilePort("f.arch.yaml", src));
  await store.load(src);
  return store;
}

/**
 * A merge only happens in a view that collapses `box`: `MERGED` marks that view `default: true`, and
 * the store applies it when opening the document (01-schema §218, #75).
 *
 * **The point is not calling `setActiveView`.** When #60 was written the store did not read `default`
 * (#75, filed then), so the view had to be set here explicitly. Now opening is enough, and the
 * `expect` below pins that fact: if #75 regresses, every test using this helper loses the merge and
 * fails.
 */
async function folded(): Promise<EditorStore> {
  const store = await loaded(MERGED);
  expect(store.getState().viewState.activeViewId).toBe("folded");
  return store;
}
const M = (s: EditorStore): ResolvedModel => s.getState().model!;
const S = (s: EditorStore): Scene => s.getState().scene!;
const sel = (...ids: string[]): SelectionTarget[] => ids.map((id) => ({ kind: "edge", id }));
const diags = (s: EditorStore) => validate(parseDocument(s.getState().source).data).diagnostics;
const errors = (s: EditorStore) => diags(s).filter((d) => d.severity === "error");
const targetsOf = (s: EditorStore, ids: string[]) =>
  edgeTargets({ model: M(s), scene: S(s), targets: sel(...ids) });

/**
 * A synthetic document **where a merge happens**: collapsing `box` lifts `a` and `b` to `box`, so
 * `(box, out, access)` become identical and merge into one scene edge (2 sources).
 * Only `a->out` has `fromSide: top`, which creates a **group with differing values**.
 */
const MERGED = [
  "version: 1",
  "kinds:",
  "  access: {label: Access}",
  "  data: {label: Data}",
  "nodes:",
  "  - id: box",
  "    position: {x: 0, y: 0}",
  "    children:",
  "      - {id: a, position: {x: 0, y: 0}}",
  "      - {id: b, position: {x: 200, y: 0}}",
  "  - {id: out, position: {x: 500, y: 0}}",
  "edges:",
  "  - {from: a, to: out, kind: access, fromSide: top}",
  '  - "b -> out : access"',
  "views:",
  "  - {id: folded, label: Collapsed, match: {}, collapse: [box], default: true}",
  "",
].join("\n");

describe("the facts about merged edges: the premise of this defect", () => {
  it("the fixture has **no** merged edge at all, so a synthetic document is needed", async () => {
    const s = await loaded();
    for (const view of [null, "overview", "auth-view", "caption-view"]) {
      await s.setActiveView(view);
      const merged = S(s).edges.filter((e) => e.sources.length > 1);
      expect(merged, `view=${view}`).toEqual([]);
    }
  });

  it("the synthetic document yields a scene edge with 2 sources, represented by the first in document order", async () => {
    const s = await folded();
    const merged = S(s).edges.filter((e) => e.sources.length > 1);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.sources).toEqual(["a->out~0", "b->out~0"]);
    // Representative id = sources[0] = first in document order. `compileEdges` uses `group[0].edge.id`.
    expect(merged[0]!.id).toBe("a->out~0");
    expect(merged[0]!.mergedCount).toBe(2);
  });
});

describe("representative-comparison defect: pins the op count (the core of #60)", () => {
  it("**when the representative already has the value in a split group**, the old code emitted 0 ops", async () => {
    const s = await folded();
    const se = S(s).edges.find((e) => e.sources.length > 1)!;
    const sources = se.sources.map((id) => M(s).edges.find((e) => e.id === id)!);
    expect(sources.map((e) => e.fromSide)).toEqual(["top", "auto"]);

    // Fixed rule: judge each target separately, so only `b` changes.
    const ops = planEdgeFieldForAll(sources, "fromSide", (e) => e.fromSide, autoAsAbsent, "top");
    expect(ops).toHaveLength(1);
    expect(ops[0]).toEqual({ op: "edge.set", id: "b->out~0", field: "fromSide", value: "top" });
  });

  it("fixes the other side too: no **excess op** for targets that already have the value", async () => {
    const s = await folded();
    const sources = S(s).edges.find((e) => e.sources.length > 1)!.sources.map((id) => M(s).edges.find((e) => e.id === id)!);
    // Choosing `auto` must change only `a` (top): before, ops were emitted for both.
    const ops = planEdgeFieldForAll(sources, "fromSide", (e) => e.fromSide, autoAsAbsent, "auto");
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ id: "a->out~0", value: undefined });
  });

  it("emits 0 ops when all already have the value, so there is no phantom history", async () => {
    const s = await folded();
    const sources = S(s).edges.find((e) => e.sources.length > 1)!.sources.map((id) => M(s).edges.find((e) => e.id === id)!);
    expect(planEdgeFieldForAll(sources, "kind", (e) => e.kind, (v) => v, "access")).toEqual([]);
  });

  it("after a real commit, **both sources** have the wanted value", async () => {
    const s = await folded();
    const se = S(s).edges.find((e) => e.sources.length > 1)!;
    const sources = se.sources.map((id) => M(s).edges.find((e) => e.id === id)!);
    const ops = planEdgeFieldForAll(sources, "fromSide", (e) => e.fromSide, autoAsAbsent, "top");
    expect(await s.dispatch(ops)).toBe(true);
    for (const id of ["a->out~0", "b->out~0"]) {
      expect(M(s).edges.find((e) => e.id === id)!.fromSide, id).toBe("top");
    }
    expect(errors(s)).toEqual([]);
  });
});

describe("edgeTargets: the selection is scene edges, the edit targets are document edges", () => {
  it("selecting 1 merged scene edge points to 2 document edges", async () => {
    const s = await folded();
    const got = targetsOf(s, ["a->out~0"]);
    expect(got.map((e) => e.id)).toEqual(["a->out~0", "b->out~0"]);
  });

  it("is 1:1 without a merge", async () => {
    const s = await loaded();
    expect(targetsOf(s, ["user->waf~0"]).map((e) => e.id)).toEqual(["user->waf~0"]);
  });

  it("a multi-selection is a union without duplicates", async () => {
    const s = await loaded();
    const got = targetsOf(s, ["user->waf~0", "waf->signin~0"]);
    expect(got.map((e) => e.id)).toEqual(["user->waf~0", "waf->signin~0"]);
  });

  it("ignores node selections and keeps only edges", async () => {
    const s = await loaded();
    const mixed: SelectionTarget[] = [{ kind: "node", id: "rds" }, { kind: "edge", id: "user->waf~0" }];
    expect(edgeTargets({ model: M(s), scene: S(s), targets: mixed }).map((e) => e.id)).toEqual(["user->waf~0"]);
  });

  it("silently drops stale ids that are not in the scene", async () => {
    const s = await loaded();
    expect(targetsOf(s, ["nosuch->edge~0"])).toEqual([]);
  });
});

describe("commonEdgeValue: mixed display", () => {
  it("returns the value when all agree, and mixed when they differ", async () => {
    const s = await loaded();
    const same = targetsOf(s, ["user->waf~0", "waf->signin~0"]); // Both are access
    expect(commonEdgeValue(same, (e) => e.kind, (v) => v)).toEqual({ kind: "same", value: "access" });
    const mixed = targetsOf(s, ["user->waf~0", "nginx->svcs~0"]); // access / proxy
    expect(commonEdgeValue(mixed, (e) => e.kind, (v) => v)).toEqual({ kind: "mixed" });
  });

  it("an empty selection is same/undefined", () => {
    expect(commonEdgeValue([], (e) => e.kind, (v) => v)).toEqual({ kind: "same", value: undefined });
  });
});

describe("planEdgeKind: guards and op count", () => {
  it("rejects when there are no edges", async () => {
    const s = await loaded();
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: [{ kind: "node", id: "rds" }], kind: "data" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("noedge");
  });

  it("**rejects a kind missing from the document**: letting it through fails the next load with E203", async () => {
    const s = await loaded();
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("user->waf~0"), kind: "nosuchkind" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("Define it in kinds first");
  });

  it("passes silently without the guard (control), and E203 appears", async () => {
    const s = await loaded();
    await s.dispatch([{ op: "edge.set", id: "user->waf~0", field: "kind", value: "nosuchkind" }]);
    expect(diags(s).filter((d) => d.code === "E203")).toHaveLength(1);
  });

  it("rejects when all already have the kind, so no empty banner appears", async () => {
    const s = await loaded();
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("user->waf~0"), kind: "access" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("same");
  });

  it("emits ops **only for the part** that differs", async () => {
    const s = await loaded();
    // user->waf=access, nginx->svcs=proxy: changing to data changes both.
    const both = planEdgeKind({ model: M(s), scene: S(s), targets: sel("user->waf~0", "nginx->svcs~0"), kind: "data" });
    expect(both.ok).toBe(true);
    if (both.ok) expect(both.changedCount).toBe(2);
    // svcs->rds is already data: selecting three and changing to data emits only 2.
    const three = planEdgeKind({
      model: M(s),
      scene: S(s),
      targets: sel("user->waf~0", "nginx->svcs~0", "svcs->rds~0"),
      kind: "data",
    });
    expect(three.ok).toBe(true);
    if (three.ok) {
      expect(three.targetCount).toBe(3);
      expect(three.changedCount).toBe(2);
    }
  });

  it("a merged edge targets all of its sources", async () => {
    const s = await folded();
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("a->out~0"), kind: "data" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.selectedCount).toBe(1);
    expect(r.targetCount).toBe(2);
    expect(r.changedCount).toBe(2);
    expect(await s.dispatch(r.ops)).toBe(true);
    for (const id of ["a->out~0", "b->out~0"]) {
      expect(M(s).edges.find((e) => e.id === id)!.kind, id).toBe("data");
    }
    expect(errors(s)).toEqual([]);
  });
});

describe("`default` must delete the field, to prevent doc↔source divergence", () => {
  it("choosing `default` removes the kind notation from the EdgeString", async () => {
    const s = await loaded();
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("user->waf~0"), kind: "default" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // The projection folds `default` into `undefined` (field deletion).
    expect(r.ops[0]).toMatchObject({ field: "kind", value: undefined });
    expect(await s.dispatch(r.ops)).toBe(true);
    expect(s.getState().source).toContain('"user -> waf"');
    expect(errors(s)).toEqual([]);
  });

  /**
   * This path used to **split doc↔source**: io removed `: default` when reserialising while core kept
   * `kind: "default"`, so `hashValue` did not match (silently, with 0 diagnostics). The io fix in the
   * same commit (`inPlaceEdgeFieldEdit`) removed it: an in-place replacement uses the token as is.
   */
  it("doc and source match even when written as a string: in-place replacement in io removed the divergence", async () => {
    const s = await loaded();
    await s.dispatch([{ op: "edge.set", id: "user->waf~0", field: "kind", value: "default" }]);
    const fromSource = validate(parseDocument(s.getState().source).data).doc!;
    const inStore = s.getState().doc!;
    const kindIn = (d: typeof inStore) => (d.edges![0] as { kind?: string }).kind;
    expect(kindIn(inStore)).toBe("default");
    expect(kindIn(fromSource)).toBe("default"); // They do not diverge
    expect(s.getState().source).toContain(": default");
    expect(diags(s).filter((d) => d.severity === "error")).toEqual([]);
  });

  it("choosing `default` again on a `default` edge emits no op", async () => {
    const s = await loaded(
      [
        "version: 1",
        "nodes: [{id: a}, {id: b}]",
        "edges:",
        '  - "a -> b"',
        "",
      ].join("\n"),
    );
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("a->b~0"), kind: "default" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("same");
  });
});

describe("bytes: how a kind change alters the document", () => {
  it("keeps `#tag`", async () => {
    const s = await loaded();
    expect(s.getState().source).toContain("call #caption");
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("svcs->apigw~0"), kind: "auth" });
    if (!r.ok) throw new Error(r.message);
    await s.dispatch(r.ops);
    expect(s.getState().source).toContain("auth #caption");
    expect(errors(s)).toEqual([]);
  });

  it("the end-of-line comment survives", async () => {
    const s = await loaded();
    expect(s.getState().source).toContain("# ← a container (row band) as an endpoint");
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("signin->svcs~0"), kind: "data" });
    if (!r.ok) throw new Error(r.message);
    await s.dispatch(r.ops);
    expect(s.getState().source).toContain("# ← a container (row band) as an endpoint");
  });

  it("derived ids do not change, so the selection survives right after a bulk change", async () => {
    const s = await loaded();
    const before = M(s).edges.map((e) => e.id);
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("user->waf~0"), kind: "data" });
    if (!r.ok) throw new Error(r.message);
    await s.dispatch(r.ops);
    expect(M(s).edges.map((e) => e.id)).toEqual(before);
  });

  it("undo restores the document", async () => {
    const s = await loaded();
    const kindBefore = M(s).edges.find((e) => e.id === "user->waf~0")!.kind;
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("user->waf~0"), kind: "data" });
    if (!r.ok) throw new Error(r.message);
    await s.dispatch(r.ops);
    await s.undo();
    expect(M(s).edges.find((e) => e.id === "user->waf~0")!.kind).toBe(kindBefore);
    expect(errors(s)).toEqual([]);
  });
});

describe("describeEdgeKind: banner sentence", () => {
  it("states the number changed and how to revert it", async () => {
    const s = await loaded();
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("user->waf~0"), kind: "data" });
    if (!r.ok) throw new Error(r.message);
    const msg = describeEdgeKind(r);
    expect(msg).toContain("1 edge to data");
    expect(msg).toContain("Mod+Z");
  });

  it("reveals a merge, since the selected count differs from the changed count", async () => {
    const s = await folded();
    const r = planEdgeKind({ model: M(s), scene: S(s), targets: sel("a->out~0"), kind: "data" });
    if (!r.ok) throw new Error(r.message);
    expect(describeEdgeKind(r)).toContain("merged");
  });

  it("states how many targets were skipped for already having the value", async () => {
    const s = await loaded();
    const r = planEdgeKind({
      model: M(s),
      scene: S(s),
      targets: sel("user->waf~0", "svcs->rds~0"),
      kind: "data",
    });
    if (!r.ok) throw new Error(r.message);
    expect(describeEdgeKind(r)).toContain("skipped 1 that already had that value");
  });
});

/**
 * label and tags editing: backlog #85 (§8.2 inspector tag and label).
 *
 * The oracle is **bytes**. A string edge is a single line `a -> b : kind #tag | label`, so if adding
 * one tag promoted the line to a map or broke alignment or comments, the user's hand-written text
 * would be gone. This pins, via the studio path (op plan → dispatch), that io's `inPlaceEdgeFieldEdit`
 * changes only that span.
 */
describe("edge label and tags editing (#85)", () => {
  const DOC = [
    "version: 1",
    "kinds:",
    "  access: {label: Access}",
    "nodes:",
    "  - {id: a, position: {x: 0, y: 0}}",
    "  - {id: b, position: {x: 300, y: 0}}",
    "edges:",
    "  # user request",
    '  - "a -> b : access #web"',
    "",
  ].join("\n");
  const edgeLine = (s: EditorStore) => s.getState().source.split("\n").find((l) => l.includes("a -> b"));
  const one = (s: EditorStore) => M(s).edges.filter((e) => e.id === "a->b~0");

  it("adding a tag only extends #tag and keeps the string notation: comments and ids unchanged", async () => {
    const s = await loaded(DOC);
    expect(await s.dispatch(planAddEdgeTag(one(s), "db"))).toBe(true);
    expect(edgeLine(s)).toBe('  - "a -> b : access #web #db"');
    expect(s.getState().source).toContain("  # user request\n");
    expect(M(s).edges.map((e) => e.id)).toEqual(["a->b~0"]);
    expect(diags(s)).toEqual([]);
  });

  it("removing the last tag deletes the field and leaves no empty array", async () => {
    const s = await loaded(DOC);
    const ops = planRemoveEdgeTag(one(s), "web");
    expect(ops).toEqual([{ op: "edge.set", id: "a->b~0", field: "tags", value: undefined }]);
    expect(await s.dispatch(ops)).toBe(true);
    expect(edgeLine(s)).toBe('  - "a -> b : access"');
  });

  it("writing and then clearing a label round-trips to the original bytes", async () => {
    const s = await loaded(DOC);
    const set = planEdgeFieldForAll(one(s), "label", (e) => e.label, blankAsAbsent, "HTTPS");
    expect(await s.dispatch(set)).toBe(true);
    expect(edgeLine(s)).toBe('  - "a -> b : access #web | HTTPS"');
    expect(M(s).edges[0]!.label).toBe("HTTPS");
    const clear = planEdgeFieldForAll(one(s), "label", (e) => e.label, blankAsAbsent, "");
    expect(await s.dispatch(clear)).toBe(true);
    expect(s.getState().source).toBe(DOC);
  });

  it("committing the same label again emits no op, so there is no phantom history", async () => {
    const s = await loaded(DOC);
    expect(planEdgeFieldForAll(one(s), "label", (e) => e.label, blankAsAbsent, "")).toEqual([]);
  });

  it("merged edge: differing tags split into two tones, and filling emits ops only for the ones lacking it", async () => {
    const s = await folded();
    await s.dispatch([{ op: "edge.set", id: "a->out~0", field: "tags", value: ["core"] }]);
    const srcs = M(s).edges.filter((e) => e.to === "out");
    expect(srcs).toHaveLength(2);
    expect(edgeTagBuckets(srcs)).toEqual({ all: [], some: ["core"] });
    // Writing the representative's (a) whole list would have overwritten b's tags: each target is judged
    // separately, so only b changes.
    expect(planAddEdgeTag(srcs, "core")).toEqual([
      { op: "edge.set", id: "b->out~0", field: "tags", value: ["core"] },
    ]);
    expect(planRemoveEdgeTag(srcs, "nope")).toEqual([]);
  });

  it("merged edge: differing labels show mixed, not the representative's value", async () => {
    const s = await folded();
    await s.dispatch([{ op: "edge.set", id: "a->out~0", field: "label", value: "x" }]);
    const srcs = M(s).edges.filter((e) => e.to === "out");
    expect(commonEdgeValue(srcs, (e) => e.label, blankAsAbsent)).toEqual({ kind: "mixed" });
    expect(planEdgeFieldForAll(srcs, "label", (e) => e.label, blankAsAbsent, "x")).toHaveLength(1);
  });
});

describe("planEdgeReverse: reversing direction (#85)", () => {
  it("single edge: the selection follows the new derived id, and the fixture bytes keep the `:` column", async () => {
    const s = await loaded();
    const src = M(s).edges.filter((e) => e.id === "user->waf~0");
    const plan = planEdgeReverse(M(s), src)!;
    expect(plan).toEqual({ ops: [{ op: "edge.reverse", id: "user->waf~0" }], selectId: "waf->user~0" });
    expect(await s.dispatch(plan.ops)).toBe(true);
    expect(S(s).edges.some((e) => e.id === plan.selectId)).toBe(true);
    expect(s.getState().source).toContain('  - "waf -> user          : access"\n');
    expect(diags(s)).toEqual([]);
  });

  it("reverses two parallel edges from the back of the document, or the second id would vanish", async () => {
    const DOC = [
      "version: 1",
      "nodes:",
      "  - {id: a, position: {x: 0, y: 0}}",
      "  - {id: b, position: {x: 300, y: 0}}",
      "edges:",
      '  - "a -> b"',
      '  - "a -> b"',
      "",
    ].join("\n");
    const s = await loaded(DOC);
    const plan = planEdgeReverse(M(s), M(s).edges)!;
    expect(plan.ops).toEqual([
      { op: "edge.reverse", id: "a->b~1" },
      { op: "edge.reverse", id: "a->b~0" },
    ]);
    expect(plan.selectId).toBe("b->a~0");
    expect(await s.dispatch(plan.ops)).toBe(true);
    expect(M(s).edges.map((e) => e.id)).toEqual(["b->a~0", "b->a~1"]);
  });

  it("merged edge: reverses all sources, and the selection points at the re-merged scene edge", async () => {
    const s = await folded();
    const se = S(s).edges.find((e) => e.sources.length > 1)!;
    const srcs = se.sources.map((id) => M(s).edges.find((e) => e.id === id)!);
    const plan = planEdgeReverse(M(s), srcs)!;
    expect(plan.ops).toHaveLength(2);
    expect(await s.dispatch(plan.ops)).toBe(true);
    const after = S(s).edges.find((e) => e.id === plan.selectId);
    expect(after?.sources).toHaveLength(2);
    // `fromSide: top` on an object-notation edge becomes `toSide: top`: it must stay attached at the
    // opposite end to keep the same shape.
    expect(s.getState().source).toContain("{from: out, to: a, kind: access, toSide: top}");
  });
});
