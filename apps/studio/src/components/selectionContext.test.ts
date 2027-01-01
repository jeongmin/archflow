/**
 * Selection context: the §3.1 click rules, §3.3 enter/exit, `Tab`/`Mod+A`/rubber band (#61 Phase 1).
 *
 * **Pinned with the fixture.** The click rules change "what gets selected", so testing only with
 * synthetic documents would leave nobody guarding the result on a real document (= what the user
 * experiences). Fixture tree:
 *
 *   root ─ user · waf · cloud
 *          cloud ─ app-server · encoder-host · rds · live-captions
 *                     app-server ─ nginx · svcs · signin
 *                               svcs ─ series · channels · wishlist · clips   (row band)
 *
 * So the situation in the §3.1 example really exists: clicking `channels` at the root selects
 * **`cloud`**, not `channels` (lifted to the direct child).
 */
import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve as resolvePath } from "node:path";
import type { ArchDoc, Scene } from "@archflow/core";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import type { SelectionTarget } from "../selectionVisibility.js";
import { planDeletion } from "./deletion.js";
import {
  contextChain,
  cycleSibling,
  describeContext,
  directChildren,
  enterContext,
  exitContext,
  filterToContext,
  hoistToContext,
  isInContext,
  planContextEntry,
  pruneContext,
  resolveClick,
  rovingTabIndex,
  selectAllInContext,
  type ContextId,
} from "./selectionContext.js";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

let store: EditorStore;
let scene: Scene;
let doc: ArchDoc;

beforeAll(async () => {
  store = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
  await store.load(FIXTURE);
  // The fixture opens with `auth-view … default: true` (#75). That view has others=dim, so nothing is
  // hidden, but context is a screen concept, so it is pinned to the **all view**; differences per view
  // are tested separately.
  await store.setActiveView(null);
  scene = store.getState().scene!;
  doc = store.getState().doc!;
});

const node = (id: string): SelectionTarget => ({ kind: "node", id });
const ids = (ts: readonly SelectionTarget[]): string[] => ts.map((t) => t.id);

describe("directChildren: direct children of the context", () => {
  it("the root context is the three top-level nodes", () => {
    expect(directChildren(scene, null).map((n) => n.id)).toEqual(["user", "waf", "cloud"]);
  });

  it("a container gives only its own children, not descendants", () => {
    expect(directChildren(scene, "app-server").map((n) => n.id)).toEqual(["nginx", "svcs", "signin"]);
  });

  it("children of a row band keep document order: Tab depends on this order (§3.1)", () => {
    expect(directChildren(scene, "svcs").map((n) => n.id)).toEqual(["series", "channels", "wishlist", "clips"]);
  });

  it("a leaf has no children", () => {
    expect(directChildren(scene, "nginx")).toEqual([]);
  });

  it("returns an empty array without a scene: guards calls during boot", () => {
    expect(directChildren(null, null)).toEqual([]);
  });
});

describe("§3.1 click rule: lifts up to the direct children of the context", () => {
  it("clicking channels at the root selects cloud: the example from the spec", () => {
    const r = resolveClick({ scene, contextId: null, hit: node("channels") });
    expect(r.target).toEqual(node("cloud"));
    expect(r.contextId).toBeNull();
    expect(r.contextChanged).toBe(false);
  });

  it("clicking a top-level node at the root keeps it: nowhere to lift", () => {
    expect(resolveClick({ scene, contextId: null, hit: node("waf") }).target).toEqual(node("waf"));
  });

  it("clicking channels inside app-server selects svcs: up only one level", () => {
    const r = resolveClick({ scene, contextId: "app-server", hit: node("channels") });
    expect(r.target).toEqual(node("svcs"));
    expect(r.contextChanged).toBe(false);
  });

  it("clicking channels inside svcs selects channels: a direct child", () => {
    expect(resolveClick({ scene, contextId: "svcs", hit: node("channels") }).target).toEqual(node("channels"));
  });

  it("Alt+click (deep) ignores the context and returns the hit itself: R42", () => {
    const r = resolveClick({ scene, contextId: null, hit: node("channels"), deep: true });
    expect(r.target).toEqual(node("channels"));
    expect(r.contextId).toBeNull(); // The context does not move
    expect(r.contextChanged).toBe(false);
  });

  it("an edge click touches neither context nor target", () => {
    const hit: SelectionTarget = { kind: "edge", id: "user->waf~0" };
    const r = resolveClick({ scene, contextId: "svcs", hit });
    expect(r.target).toEqual(hit);
    expect(r.contextId).toBe("svcs");
  });
});

describe("§3.3 click outside the context: switches automatically to that element's parent", () => {
  it("clicking the sibling nginx inside svcs moves the context to app-server and selects nginx", () => {
    const r = resolveClick({ scene, contextId: "svcs", hit: node("nginx") });
    expect(r.contextId).toBe("app-server");
    expect(r.target).toEqual(node("nginx"));
    expect(r.contextChanged).toBe(true);
  });

  it("seen again from the moved context, the target is a direct child: the rule agrees with itself", () => {
    const r = resolveClick({ scene, contextId: "svcs", hit: node("nginx") });
    const again = resolveClick({ scene, contextId: r.contextId, hit: r.target });
    expect(again.target).toEqual(r.target);
    expect(again.contextChanged).toBe(false);
  });

  it("clicking the context itself goes out one level: it is not its own descendant", () => {
    const r = resolveClick({ scene, contextId: "svcs", hit: node("svcs") });
    expect(r.contextId).toBe("app-server");
    expect(r.target).toEqual(node("svcs"));
    expect(r.contextChanged).toBe(true);
  });

  it("clicking something far away goes to its parent: not one level at a time", () => {
    const r = resolveClick({ scene, contextId: "svcs", hit: node("caption") });
    expect(r.contextId).toBe("live-captions");
    expect(r.target).toEqual(node("caption"));
  });

  it("clicking a top-level node returns to the root", () => {
    const r = resolveClick({ scene, contextId: "svcs", hit: node("user") });
    expect(r.contextId).toBeNull();
    expect(r.target).toEqual(node("user"));
  });
});

describe("hoistToContext / isInContext", () => {
  it("the root context holds everything visible as descendants", () => {
    expect(isInContext(scene, null, "channels")).toBe(true);
    expect(isInContext(scene, null, "cloud")).toBe(true);
  });

  it("a node is not its own descendant", () => {
    expect(isInContext(scene, "svcs", "svcs")).toBe(false);
  });

  it("an ancestor is not a descendant", () => {
    expect(isInContext(scene, "svcs", "app-server")).toBe(false);
  });

  it("cannot lift from outside the context: null", () => {
    expect(hoistToContext(scene, "svcs", "nginx")).toBeNull();
    expect(hoistToContext(scene, "svcs", "svcs")).toBeNull();
  });

  it("lifts several levels at once", () => {
    expect(hoistToContext(scene, null, "caption")).toBe("cloud");
    expect(hoistToContext(scene, "cloud", "caption")).toBe("live-captions");
  });
});

describe("§3.3 enter: the rejection reason describes the screen state", () => {
  it("enters a container", () => {
    expect(enterContext(scene, "svcs", null)).toEqual({ ok: true, contextId: "svcs" });
  });

  it("rejects a leaf with reason leaf: the #66 label editing uses that branch", () => {
    const r = enterContext(scene, "nginx", null);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("leaf");
      expect(r.message).toContain("edit its label");
    }
  });

  it("rejects if already inside", () => {
    const r = enterContext(scene, "svcs", "svcs");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("same");
  });

  it("rejects a missing id", () => {
    const r = enterContext(scene, "nope", null);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("notfound");
  });

  it("rejects a collapsed container and points to Mod+.: R24 assigned collapse there", async () => {
    const s2 = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
    await s2.load(FIXTURE);
    await s2.setActiveView(null);
    await s2.toggleSessionCollapse("svcs");
    const collapsedScene = s2.getState().scene!;
    const r = enterContext(collapsedScene, "svcs", null);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("collapsed");
      expect(r.message).toContain("Mod+.");
    }
  });
});

describe("§3.1 double click = enter one level + select the child under the cursor", () => {
  it("double clicking a deep container at the root goes down **only one level**", () => {
    // RF gives the deepest node under the cursor (the container body absorbs clicks). Measured: double
    // clicking `svcs` at the root jumped the breadcrumb to 4 levels at once. Entry goes only as far as a
    // direct child of the context.
    const p = planContextEntry({ scene, contextId: null, hitId: "svcs" });
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.contextId).toBe("cloud");
    expect(p.select).toEqual(node("app-server")); // The child under the cursor in that scope
  });

  it("repeating goes down one level at a time, symmetric with Esc coming out one level at a time", () => {
    const steps: Array<string | null> = [];
    let ctx: ContextId = null;
    for (let i = 0; i < 3; i++) {
      const p = planContextEntry({ scene, contextId: ctx, hitId: "channels" });
      if (!p.ok) break;
      ctx = p.contextId;
      steps.push(ctx);
    }
    expect(steps).toEqual(["cloud", "app-server", "svcs"]);
  });

  it("double clicking a direct child container enters it and does not select a child inside", () => {
    const p = planContextEntry({ scene, contextId: "app-server", hitId: "svcs" });
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.contextId).toBe("svcs");
    expect(p.select).toBeNull(); // The hit itself is the entry target, so there is no "child under the cursor" inside it
  });

  it("rejects double clicking a leaf: the place for label editing (#66)", () => {
    const p = planContextEntry({ scene, contextId: "svcs", hitId: "channels" });
    expect(p.ok).toBe(false);
    if (p.ok) return;
    expect(p.reason).toBe("leaf");
  });

  it("double clicking outside the context moves the scope, then enters one level from there", () => {
    // Double click caption (child of live-captions) inside svcs → the click rule moves to live-captions,
    // and in that scope caption is a leaf so entry is rejected (the click already handled selection).
    const p = planContextEntry({ scene, contextId: "svcs", hitId: "caption" });
    expect(p.ok).toBe(false);
    if (p.ok) return;
    expect(p.reason).toBe("leaf");
  });

  it("double clicking a container outside the context enters that container", () => {
    const p = planContextEntry({ scene, contextId: "svcs", hitId: "apigw" });
    // apigw is a leaf of live-captions → the click rule moves to live-captions and apigw is rejected as a leaf.
    expect(p.ok).toBe(false);
    // Double clicking live-captions itself, on the other hand, enters it.
    const q = planContextEntry({ scene, contextId: "svcs", hitId: "live-captions" });
    expect(q.ok).toBe(true);
    if (!q.ok) return;
    expect(q.contextId).toBe("live-captions");
  });
});

describe("exitContext / contextChain", () => {
  it("out one level at a time, ending at the root", () => {
    expect(exitContext(scene, "svcs")).toBe("app-server");
    expect(exitContext(scene, "app-server")).toBe("cloud");
    expect(exitContext(scene, "cloud")).toBeNull();
    expect(exitContext(scene, null)).toBeNull();
  });

  it("the chain goes from outside in, itself last, with no root segment (§1.4)", () => {
    expect(contextChain(scene, "svcs")).toEqual(["cloud", "app-server", "svcs"]);
    expect(contextChain(scene, "cloud")).toEqual(["cloud"]);
    expect(contextChain(scene, null)).toEqual([]);
  });
});

describe("pruneContext: a dead context goes to the nearest valid ancestor", () => {
  it("a live container stays as is", () => {
    expect(pruneContext(doc, scene, "svcs")).toBe("svcs");
  });

  it("a deleted node falls back to an ancestor: not in the scene, so the chain is read from the document", async () => {
    const s2 = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
    await s2.load(FIXTURE);
    await s2.setActiveView(null);
    const before = s2.getState().doc!;
    // **A bare `node.remove` cannot delete it**: the edges pointing to `svcs` would be orphaned, so the
    // atomic dispatch reverts everything (measured: dispatch=false, svcs still in the scene). This uses
    // the delete planner, the app's real path. This trap is part of why `pruneContext` must receive the
    // document from before deletion.
    const plan = planDeletion({ model: s2.getState().model, scene: s2.getState().scene, nodeIds: ["svcs"], edgeIds: [] });
    expect("ops" in plan).toBe(true);
    if (!("ops" in plan)) return;
    expect(await s2.dispatch(plan.ops)).toBe(true);
    expect(s2.getState().scene!.nodes.some((n) => n.id === "svcs")).toBe(false);

    // It is gone from the document, so the chain must be read from the **pre-delete document** to find the
    // ancestors. App calls it that way.
    expect(pruneContext(before, s2.getState().scene!, "svcs")).toBe("app-server");
    // Read from the post-delete document there is no chain, so it falls to the root: a safe fallback,
    // which is why the order matters.
    expect(pruneContext(s2.getState().doc, s2.getState().scene!, "svcs")).toBeNull();
  });

  it("falls back to the ancestor when collapsed: there is nothing to pick inside a collapsed one", async () => {
    const s2 = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
    await s2.load(FIXTURE);
    await s2.setActiveView(null);
    await s2.toggleSessionCollapse("svcs");
    expect(pruneContext(s2.getState().doc, s2.getState().scene!, "svcs")).toBe("app-server");
  });

  it("does not **stay** on a leaf but falls back to the nearest live container", () => {
    // `enterContext` rejects leaves, so this state does not arise on normal paths. Still, if it is held
    // (an external reload turning a container into a leaf), the parent container is closer than bouncing
    // to the root.
    expect(pruneContext(doc, scene, "nginx")).toBe("app-server");
  });

  it("a top-level leaf goes to the root: there is no container to go up to", () => {
    expect(pruneContext(doc, scene, "user")).toBeNull();
  });

  it("**skips** the nearest ancestor if it is invalid too: does not stop after one level", async () => {
    // Inside `svcs`, if its parent `app-server` collapses: svcs is hidden too, and app-server is a
    // container but **collapsed**, so it cannot be entered. Then it must go up to `cloud` above.
    const s2 = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
    await s2.load(FIXTURE);
    await s2.setActiveView(null);
    await s2.toggleSessionCollapse("app-server");
    const sc = s2.getState().scene!;
    expect(sc.nodes.find((n) => n.id === "app-server")?.collapsed).toBe(true);
    expect(pruneContext(s2.getState().doc, sc, "svcs")).toBe("cloud");
  });

  it("the root is always valid", () => {
    expect(pruneContext(doc, scene, null)).toBeNull();
  });
});

describe("§3.1 Tab / Shift+Tab: cycles siblings within the context", () => {
  const sel = (id?: string): SelectionTarget[] => (id === undefined ? [] : [node(id)]);

  it("starts from the first sibling with no selection", () => {
    expect(cycleSibling(scene, "svcs", sel(), 1)).toBe("series");
  });

  it("Shift+Tab starts from the last sibling", () => {
    expect(cycleSibling(scene, "svcs", sel(), -1)).toBe("clips");
  });

  it("next in document order", () => {
    expect(cycleSibling(scene, "svcs", sel("series"), 1)).toBe("channels");
    expect(cycleSibling(scene, "svcs", sel("channels"), 1)).toBe("wishlist");
  });

  it("wraps around at the end", () => {
    expect(cycleSibling(scene, "svcs", sel("clips"), 1)).toBe("series");
    expect(cycleSibling(scene, "svcs", sel("series"), -1)).toBe("clips");
  });

  it("picks a new anchor if the selection is outside the context, so the first Tab is not a no-op", () => {
    expect(cycleSibling(scene, "svcs", sel("nginx"), 1)).toBe("series");
  });

  it("null when there are no siblings", () => {
    expect(cycleSibling(scene, "nginx", sel(), 1)).toBeNull();
  });
});

describe("§3.1 Mod+A and rubber band: they follow the context", () => {
  it("Mod+A takes all direct children", () => {
    expect(ids(selectAllInContext(scene, "svcs"))).toEqual(["series", "channels", "wishlist", "clips"]);
    expect(ids(selectAllInContext(scene, null))).toEqual(["user", "waf", "cloud"]);
  });

  it("the rubber band is a **filter**: lifting would collapse N→1", () => {
    const rf = [node("series"), node("channels"), node("nginx"), node("cloud")];
    expect(ids(filterToContext(scene, "svcs", rf))).toEqual(["series", "channels"]);
  });

  it("edges pass the filter: §3.1 allows mixed selection and edges have no context", () => {
    const rf: SelectionTarget[] = [node("nginx"), { kind: "edge", id: "user->waf~0" }];
    expect(filterToContext(scene, "svcs", rf)).toEqual([{ kind: "edge", id: "user->waf~0" }]);
  });
});

describe("#78 rovingTabIndex: the canvas has a single tab stop", () => {
  const sel = (...ids: string[]): SelectionTarget[] => ids.map(node);

  it("the first sibling with no selection: entering the canvas starts there", () => {
    expect(rovingTabIndex(scene, "svcs", [])).toBe("series");
    expect(rovingTabIndex(scene, null, [])).toBe("user");
  });

  it("the selected direct child becomes that one", () => {
    expect(rovingTabIndex(scene, "svcs", sel("wishlist"))).toBe("wishlist");
  });

  it("**must match the `cycleSibling` anchor**: otherwise Tab sends focus and selection apart", () => {
    for (const s of [[], sel("channels"), sel("nginx"), sel("clips", "wishlist")]) {
      const roving = rovingTabIndex(scene, "svcs", s);
      const next = cycleSibling(scene, "svcs", s, 1);
      const ids = directChildren(scene, "svcs").map((n) => n.id);
      // One step on from roving must be the cycleSibling result (when the selection is inside the scope).
      const inScope = s.some((t) => ids.includes(t.id));
      if (inScope) expect(next).toBe(ids[(ids.indexOf(roving!) + 1) % ids.length]);
      else expect(roving).toBe(ids[0]); // Outside it, both start from the first sibling
    }
  });

  it("falls back to the first sibling if the selection is outside the context: not a tab target", () => {
    expect(rovingTabIndex(scene, "svcs", sel("nginx"))).toBe("series");
  });

  it("a scope without children has no tab stop", () => {
    expect(rovingTabIndex(scene, "nginx", [])).toBeNull();
  });

  it("does not throw without a scene", () => {
    expect(rovingTabIndex(null, null, [])).toBeNull();
  });
});

describe("describeContext: the banner states facts", () => {
  it("root", () => {
    expect(describeContext(scene, null)).toContain("Root context");
  });

  it("a container reports its label and number of direct children", () => {
    const s = describeContext(scene, "svcs");
    expect(s).toContain("4 direct children");
    expect(s).toContain("Esc");
  });
});

describe("what the view hides is not in the context either: why the scene is the source of truth", () => {
  it("a child hidden in an others=hide view drops out of the direct children", async () => {
    const s2 = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
    await s2.load(FIXTURE);
    await s2.setActiveView("auth-view");
    await s2.setOthersOverride("hide");
    const hidden = s2.getState().scene!;
    const shown = directChildren(hidden, "svcs").map((n) => n.id);
    const all = directChildren(scene, "svcs").map((n) => n.id);
    expect(shown.length).toBeLessThan(all.length);
    for (const id of shown) expect(all).toContain(id);
  });
});

describe("boundary: does not throw even if the scene is null", () => {
  const cases: Array<[string, () => unknown]> = [
    ["resolveClick", () => resolveClick({ scene: null, contextId: "svcs", hit: node("x") })],
    ["enterContext", () => enterContext(null, "svcs", null)],
    ["exitContext", () => exitContext(null, "svcs")],
    ["contextChain", () => contextChain(null, "svcs")],
    ["cycleSibling", () => cycleSibling(null, null, [], 1)],
    ["selectAllInContext", () => selectAllInContext(null, null)],
    ["filterToContext", () => filterToContext(null, null, [node("x")])],
    ["pruneContext", () => pruneContext(null, null, "svcs")],
    ["describeContext", () => describeContext(null, "svcs")],
    ["isInContext", () => isInContext(null, null, "x")],
    ["hoistToContext", () => hoistToContext(null, null, "x")],
  ];
  for (const [name, fn] of cases) {
    it(`${name} does not throw`, () => {
      expect(fn).not.toThrow();
    });
  }

  it("context resolution with a null scene returns the input as is", () => {
    const r = resolveClick({ scene: null, contextId: "svcs" as ContextId, hit: node("x") });
    expect(r.contextId).toBe("svcs");
    expect(r.target).toEqual(node("x"));
  });
});
