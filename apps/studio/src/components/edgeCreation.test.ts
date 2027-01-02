/**
 * Edge creation policy (§8.1): rejection rules, the shape left in the file, the ghost path.
 *
 * Getting this wrong **turns the document red the moment the edge is made**: a self-loop is E206,
 * ancestor↔descendant is E211, a missing kind is E203. So each rejection reason is checked together
 * with "which diagnostic would have appeared had it been let through". If policy and diagnostics
 * drift apart (only one side blocks), this test catches the broken pair.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryFilePort } from "@archflow/io";
import { validate, type DocPatchOp, type EdgeDef } from "@archflow/core";
import { applyOpsToSource, parseDocument } from "@archflow/io";
import { createEditorStore } from "../store/editorStore.js";
import { cycleKind, ghostPath, kindOptions, normalizeKind, planEdgeCreation } from "./edgeCreation.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureSource = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loadedStore() {
  const store = createEditorStore(new MemoryFilePort("platform.arch.yaml", fixtureSource));
  await store.load(fixtureSource);
  return store;
}
type Store = Awaited<ReturnType<typeof loadedStore>>;

const modelOf = (store: Store) => store.getState().model;
const rectOf = (store: Store, id: string) => store.getState().scene!.nodes.find((n) => n.id === id)!.rect;
const errorsOf = (store: Store) => store.getState().diagnostics.filter((d) => d.severity === "error");

/**
 * Which diagnostic would appear had this connection **really gone through**: checks that policy and
 * validation match.
 *
 * Instead of appending a line by hand, this runs the real `edge.add` writer: in the fixture `views:`
 * follows `edges:`, so appending at the end of the file would make **an item of the views sequence**
 * (that trap was hit once).
 */
function diagnosticsIfApplied(from: string, to: string, kind?: string): string[] {
  const edge: EdgeDef = kind === undefined ? { from, to } : { from, to, kind };
  const { data } = parseDocument(applyOpsToSource(fixtureSource, [{ op: "edge.add", edge }]));
  return validate(data)
    .diagnostics.filter((d) => d.severity === "error")
    .map((d) => d.code);
}

describe("planEdgeCreation: success paths", () => {
  it("**does not write** the default kind into the file (P5), only `{from, to}`", async () => {
    const plan = planEdgeCreation({ model: modelOf(await loadedStore()), from: "user", to: "rds", kind: "default" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.ops).toEqual([{ op: "edge.add", edge: { from: "user", to: "rds" } }]);
    expect(Object.keys(plan.ops[0]!.op === "edge.add" ? (plan.ops[0] as { edge: object }).edge : {})).toEqual(["from", "to"]);
  });

  it("records a non-default kind", async () => {
    const plan = planEdgeCreation({ model: modelOf(await loadedStore()), from: "user", to: "rds", kind: "data" });
    expect(plan.ok && plan.ops).toEqual([{ op: "edge.add", edge: { from: "user", to: "rds", kind: "data" } }]);
  });

  it("connecting the same pair with **another kind** is fine: a duplicate requires the same kind too", async () => {
    const model = modelOf(await loadedStore());
    // The fixture has `svcs -> rds : data`
    expect(planEdgeCreation({ model, from: "svcs", to: "rds", kind: "data" }).ok).toBe(false);
    expect(planEdgeCreation({ model, from: "svcs", to: "rds", kind: "auth" }).ok).toBe(true);
  });
});

describe("planEdgeCreation: rejections", () => {
  it("itself (pairs with E206)", async () => {
    const r = planEdgeCreation({ model: modelOf(await loadedStore()), from: "svcs", to: "svcs", kind: "default" });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toBe("self");
    expect(!r.ok && r.message).toContain("svcs");
    // Had it gone through, E206 would have appeared
    expect(diagnosticsIfApplied("svcs", "svcs")).toContain("E206");
  });

  it("ancestor↔descendant, in both directions (pairs with E211)", async () => {
    const model = modelOf(await loadedStore());
    // svcs ⊂ app-server ⊂ cloud
    for (const [from, to] of [["cloud", "svcs"], ["svcs", "cloud"], ["app-server", "svcs"]] as const) {
      const r = planEdgeCreation({ model, from, to, kind: "default" });
      expect(r.ok, `${from}->${to}`).toBe(false);
      expect(!r.ok && r.reason, `${from}->${to}`).toBe("hierarchy");
      expect(diagnosticsIfApplied(from, to), `${from}->${to}`).toContain("E211");
    }
  });

  it("does not treat siblings or unrelated nodes as ancestors (guards against over-blocking)", async () => {
    const model = modelOf(await loadedStore());
    expect(planEdgeCreation({ model, from: "svcs", to: "encoder", kind: "default" }).ok).toBe(true);
    expect(planEdgeCreation({ model, from: "user", to: "caption", kind: "default" }).ok).toBe(true);
  });

  it("duplicate: same from/to/kind (no diagnostic, a UI-only rule)", async () => {
    const r = planEdgeCreation({ model: modelOf(await loadedStore()), from: "nginx", to: "encoder", kind: "proxy" });
    expect(!r.ok && r.reason).toBe("duplicate");
    // Why the spec says to block it in the UI: validation does not treat duplicate edges as errors
    expect(diagnosticsIfApplied("nginx", "encoder", "proxy")).toEqual([]);
  });

  it("a kind missing from the document (pairs with E203)", async () => {
    const r = planEdgeCreation({ model: modelOf(await loadedStore()), from: "user", to: "rds", kind: "nope" });
    expect(!r.ok && r.reason).toBe("kind");
    expect(diagnosticsIfApplied("user", "rds", "nope")).toContain("E203");
  });

  it("a missing node (pairs with E201), and no model", async () => {
    const model = modelOf(await loadedStore());
    expect(!planEdgeCreation({ model, from: "ghost", to: "rds", kind: "default" }).ok).toBe(true);
    const r = planEdgeCreation({ model, from: "user", to: "ghost", kind: "default" });
    expect(!r.ok && r.reason).toBe("missing");
    expect(diagnosticsIfApplied("user", "ghost")).toContain("E201");
    expect(planEdgeCreation({ model: null, from: "a", to: "b", kind: "default" }).ok).toBe(false);
  });

  it("checks self-loops **before** ancestry, since a node is not its own ancestor and would slip through", async () => {
    const r = planEdgeCreation({ model: modelOf(await loadedStore()), from: "cloud", to: "cloud", kind: "default" });
    expect(!r.ok && r.reason).toBe("self");
  });
});

describe("goes through the store", () => {
  it("is recorded in EdgeString shorthand with no new errors", async () => {
    const store = await loadedStore();
    const before = errorsOf(store).length;
    const plan = planEdgeCreation({ model: modelOf(store), from: "user", to: "rds", kind: "default" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    await store.dispatch(plan.ops);
    expect(store.getState().source).toContain('- "user -> rds"');
    expect(errorsOf(store).length).toBe(before);
    expect(store.getState().model!.edges.some((e) => e.from === "user" && e.to === "rds")).toBe(true);
  });

  it("coexists with ordinals when the same pair is connected repeatedly with different kinds", async () => {
    const store = await loadedStore();
    // The fixture already has `svcs -> rds : data`: the new edges are the second and third of that pair
    for (const kind of ["auth", "access"]) {
      const plan = planEdgeCreation({ model: modelOf(store), from: "svcs", to: "rds", kind });
      expect(plan.ok, kind).toBe(true);
      if (!plan.ok) return;
      await store.dispatch(plan.ops);
    }
    const pair = store.getState().model!.edges.filter((e) => e.from === "svcs" && e.to === "rds");
    expect(pair.map((e) => e.kind)).toEqual(["data", "auth", "access"]);
    // The ids must differ, or selection and the inspector get tangled
    expect(new Set(pair.map((e) => e.id)).size).toBe(3);
    expect(errorsOf(store)).toEqual([]);
  });

  it("disappears with one undo, so repeated wiring does not pollute the history", async () => {
    const store = await loadedStore();
    const source0 = store.getState().source;
    const plan = planEdgeCreation({ model: modelOf(store), from: "user", to: "rds", kind: "data" });
    if (!plan.ok) return;
    await store.dispatch(plan.ops);
    await store.undo();
    expect(store.getState().source).toBe(source0);
  });
});

describe("kind list and cycling", () => {
  it("`default` comes first, then document order; colours are used as is for the swatches", async () => {
    const opts = kindOptions(modelOf(await loadedStore()));
    expect(opts.map((o) => o.name)).toEqual(["default", "proxy", "auth", "data", "call", "access"]);
    expect(opts[0]!.color).toBe("#566275"); // built-in
    expect(opts.find((o) => o.name === "auth")!.color).toBe("#c0392b");
    expect(opts.find((o) => o.name === "auth")!.label).toBe("Session auth");
    // A kind without a label uses its name as the label
    expect(opts[0]!.label).toBe("default");
  });

  it("returns an empty list without a model and never suggests a missing kind", () => {
    expect(kindOptions(null)).toEqual([]);
  });

  it("cycling wraps around in both directions", () => {
    const names = ["default", "proxy", "auth"];
    expect(cycleKind(names, "default", 1)).toBe("proxy");
    expect(cycleKind(names, "auth", 1)).toBe("default");
    expect(cycleKind(names, "default", -1)).toBe("auth");
    expect(cycleKind(names, "proxy", -1)).toBe("default");
  });

  it("a current value not in the list enters from either end; an empty list leaves it unchanged", () => {
    expect(cycleKind(["a", "b"], "gone", 1)).toBe("a");
    expect(cycleKind(["a", "b"], "gone", -1)).toBe("b");
    expect(cycleKind([], "x", 1)).toBe("x");
  });

  it("normalizeKind: a vanished kind becomes the default, or the first item if even that is missing", () => {
    expect(normalizeKind(["default", "proxy"], "proxy")).toBe("proxy");
    expect(normalizeKind(["default", "proxy"], "gone")).toBe("default");
    expect(normalizeKind(["only"], "gone")).toBe("only");
    expect(normalizeKind([], "gone")).toBe("default");
  });
});

describe("ghostPath", () => {
  it("the ghost over a target node **matches the edge to be committed character for character**", async () => {
    const store = await loadedStore();
    // Pick a pair with no other box in between. The ghost does not avoid obstacles, so for a pair whose
    // committed edge takes an avoidance path (e.g. `user → rds`, now that `waf` sits right next to them)
    // the two could never be equal. Nor for a pair whose edge would run on top of an existing one and is
    // moved beside it (e.g. `waf → nginx`, next to `waf → signin`).
    const plan = planEdgeCreation({ model: modelOf(store), from: "waf", to: "svcs", kind: "default" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    await store.dispatch(plan.ops);
    // Compare with the rects after adding the edge, so both see the same state even if auto layout moved
    // positions
    const ghost = ghostPath(rectOf(store, "waf"), rectOf(store, "svcs"));
    const real = store.getState().scene!.edges.find((e) => e.from === "waf" && e.to === "svcs")!.svgPath;
    expect(ghost).toBe(real);
  });

  it("attaches right up to the point for a cursor (size 0): the attachment point is the cursor", async () => {
    const store = await loadedStore();
    const src = rectOf(store, "user");
    const cursor = { x: src.x + 400, y: src.y + 300 };
    const d = ghostPath(src, cursor);
    expect(d.length).toBeGreaterThan(0);
    // The last coordinate of the path is the cursor: `@xyflow/system` ends with `L{x} {y}` (space
    // separated)
    const last = /([-\d.]+)[ ,]([-\d.]+)\s*$/.exec(d.trim());
    expect(last).not.toBeNull();
    expect(Number(last![1])).toBeCloseTo(cursor.x, 0);
    expect(Number(last![2])).toBeCloseTo(cursor.y, 0);
  });

  it("starts at the corner of a decision, and ends at one", () => {
    const q = { x: 0, y: 0, w: 196, h: 112 };
    const box = { x: 400, y: 200, w: 160, h: 84 };
    expect(ghostPath(q, { x: 400, y: 60 }, { source: "diamond" })).toMatch(/^M ?196[ ,]56/);
    expect(ghostPath(q, { x: 90, y: 400 }, { source: "diamond" })).toMatch(/^M ?98[ ,]112/);
    const back = ghostPath(box, q, { source: "box", target: "diamond" });
    expect(back).toMatch(/(196[ ,]56|98[ ,]112)$/);
  });
});

/** Type contract: the op array goes into `dispatch` as is. */
const _typecheck: (p: { ok: true; ops: DocPatchOp[] }) => DocPatchOp[] = (p) => p.ops;
void _typecheck;
