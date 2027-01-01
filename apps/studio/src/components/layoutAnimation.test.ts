/**
 * Layout conversion animation: 03-ux §4.3:644 (backlog #73).
 *
 * Most facts of this item come from **measurement overturning the backlog**, so they are pinned here:
 * - What moves is not the "children" but **all descendants** (measured 14/18). The backlog said
 *   "children 990~1382px".
 * - The container changes **in size, not in place** (1036x776 → 1640x400, position unchanged).
 * - **Nothing** outside the container moves: the backlog's "the whole document flows (bounds y 470 →
 *   −28)" was not reproduced.
 *
 * The effect itself (whether 200ms really is smooth) needs a DOM and cannot be seen at this layer. So
 * **what is told to move from where to where** is pinned in full: that is the policy this file owns.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_THEME } from "@archflow/core";
import type { NodeDef, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { MemoryFilePort } from "@archflow/io";
import { contentOffset, resolveOptions, toLayoutOptions } from "@archflow/layout";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import type { SelectionTarget } from "../selectionVisibility.js";
import {
  MOVE_EASING,
  MOVE_MS,
  armLayoutAnimation,
  capturePlacements,
  planLayoutAnimation,
  takeArmedPlacements,
  type Placement,
} from "./layoutAnimation.js";
import { planLayoutMode, type LayoutTarget } from "./layoutMode.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loaded(src = fixture): Promise<EditorStore> {
  const store = createEditorStore(new MemoryFilePort("f.arch.yaml", src));
  await store.load(src);
  return store;
}
const M = (s: EditorStore): ResolvedModel => s.getState().model!;
const S = (s: EditorStore): Scene => s.getState().scene!;
const W = (s: EditorStore): ReadonlySet<string> => s.getState().writableNodes;

/** Really applies the conversion and gives (previous places, new scene): what the entry point does. */
async function convert(s: EditorStore, ids: string[], target: LayoutTarget) {
  const offsetOf = (def: Readonly<NodeDef>): Vec2 =>
    contentOffset(def, resolveOptions(toLayoutOptions(s.getState().doc?.defaults?.layout)));
  const p = planLayoutMode({
    model: M(s),
    scene: S(s),
    writable: W(s),
    targets: ids.map((id): SelectionTarget => ({ kind: "node", id })),
    target,
    toRelativeIn: (pid, abs) => s.toRelativePositionIn(pid, abs),
    contentOffsetOf: offsetOf,
  });
  expect(p.ok, `plan failed: ${p.ok ? "" : p.message}`).toBe(true);
  const before = capturePlacements(S(s));
  if (!p.ok) throw new Error("unreachable");
  expect(await s.dispatch(p.ops)).toBe(true);
  return { before, after: S(s) };
}

const at = (x: number, y: number, w = 10, h = 10): Placement => ({ x, y, w, h });

/** A minimal scene, for looking at a single rule. */
function scene(nodes: { id: string; r: Placement; hidden?: boolean }[], edges: { id: string; from: string; to: string; hidden?: boolean }[] = []): Scene {
  return {
    nodes: nodes.map((n) => ({ id: n.id, rect: { ...n.r }, hidden: n.hidden === true }) as unknown as Scene["nodes"][number]),
    edges: edges.map((e) => ({ id: e.id, from: e.from, to: e.to, hidden: e.hidden === true }) as unknown as Scene["edges"][number]),
    bounds: { x: 0, y: 0, w: 0, h: 0 },
    revision: 1,
    theme: DEFAULT_THEME,
  };
}

describe("capturePlacements", () => {
  it("an empty map without a scene: the arming path must not blow up before a document is open", () => {
    expect(capturePlacements(null).size).toBe(0);
  });

  it("leaves out hidden nodes, which are not rendered and have nowhere to fly from", () => {
    const got = capturePlacements(scene([{ id: "a", r: at(0, 0) }, { id: "h", r: at(5, 5), hidden: true }]));
    expect([...got.keys()]).toEqual(["a"]);
  });

  it("copies the rect, so the old place survives the scene swap", () => {
    const s = scene([{ id: "a", r: at(1, 2, 3, 4) }]);
    const got = capturePlacements(s)!.get("a")!;
    expect(got).toEqual({ x: 1, y: 2, w: 3, h: 4 });
    expect(got).not.toBe(s.nodes[0]!.rect);
  });
});

describe("planLayoutAnimation: a real conversion (platform, cloud free→row)", () => {
  it("all descendants move, not just the backlog's 'children'", async () => {
    const s = await loaded();
    const { before, after } = await convert(s, ["cloud"], "row");
    const plan = planLayoutAnimation({ before, after });

    const moved = plan.moves.filter((m) => m.moved).map((m) => m.id);
    expect(moved).toEqual([
      "app-server",
      "nginx",
      "svcs",
      "series",
      "channels",
      "wishlist",
      "clips",
      "signin",
      "encoder-host",
      "encoder",
      "live-captions",
      "apigw",
      "lambda",
      "caption",
    ]);
    // Grandchildren and great-grandchildren are all in: 4 children of `svcs`, 3 of `live-captions`.
    expect(moved).toContain("channels");
    expect(moved).toContain("caption");
  });

  it("nothing outside the container moves: 'the whole document flows' was not reproduced", async () => {
    const s = await loaded();
    const { before, after } = await convert(s, ["cloud"], "row");
    const ids = new Set(planLayoutAnimation({ before, after }).moves.map((m) => m.id));
    for (const outside of ["user", "waf"]) expect(ids.has(outside)).toBe(false);
    expect(before.get("user")).toEqual(after.nodes.find((n) => n.id === "user")!.rect);
  });

  it("the converted container changes **in size**, not in place", async () => {
    const s = await loaded();
    const { before, after } = await convert(s, ["cloud"], "row");
    const box = planLayoutAnimation({ before, after }).moves.find((m) => m.id === "cloud")!;
    expect(box.moved).toBe(false);
    expect(box.resized).toBe(true);
    // Measured (2026-12-20, after cross-container edges): it already flows horizontally in free, so
    // switching to row makes it wider and shorter.
    expect([box.from.w, box.from.h]).toEqual([1850, 580]);
    expect([box.to.w, box.to.h]).toEqual([2114, 452]);
  });

  it("movement is grouped by subtree: one subtree moves as a whole by one distance", async () => {
    const s = await loaded();
    const { before, after } = await convert(s, ["cloud"], "row");
    const model = s.getState().model!;
    // The direct child of `cloud` each node belongs to: that subtree is one group.
    const topOf = (id: string): string => {
      let cur = id;
      while (model.nodes.get(cur)!.parentId !== "cloud") cur = model.nodes.get(cur)!.parentId!;
      return cur;
    };
    const byTop = new Map<string, Set<number>>();
    for (const m of planLayoutAnimation({ before, after }).moves.filter((m) => m.moved)) {
      const d = Math.round(Math.hypot(m.to.x - m.from.x, m.to.y - m.from.y));
      const k = topOf(m.id);
      byTop.set(k, (byTop.get(k) ?? new Set()).add(d));
    }
    // The number of groups and the distances change with layout defaults and engine (2026-09-17 had two
    // groups 442/1080, three after the 2026-12-20 edge change). The point is **one distance per subtree**.
    expect(byTop.size).toBeGreaterThanOrEqual(2);
    for (const [top, ds] of byTop) expect([...ds], top).toHaveLength(1);
  });

  it("a node that did not move is not in the plan, as there is nothing to animate", async () => {
    const s = await loaded();
    const { before, after } = await convert(s, ["cloud"], "row");
    // `rds` stays in the first cell of the row (measured).
    expect(planLayoutAnimation({ before, after }).moves.find((m) => m.id === "rds")).toBeUndefined();
  });

  it("fades only edges with a moved endpoint", async () => {
    const s = await loaded();
    const { before, after } = await convert(s, ["cloud"], "row");
    const plan = planLayoutAnimation({ before, after });
    const movedIds = new Set(plan.moves.filter((m) => m.moved).map((m) => m.id));
    expect(plan.fadeEdgeIds.length).toBeGreaterThan(0);
    for (const id of plan.fadeEdgeIds) {
      const e = after.edges.find((x) => x.id === id)!;
      expect(movedIds.has(e.from) || movedIds.has(e.to)).toBe(true);
    }
    // An edge with both ends in place does not misalign: `user->waf` is that case.
    expect(plan.fadeEdgeIds).not.toContain("user->waf~0");
  });
});

describe("planLayoutAnimation: rules", () => {
  const before = new Map<string, Placement>([["a", at(0, 0)]]);

  it("an empty plan without a scene", () => {
    expect(planLayoutAnimation({ before, after: null })).toEqual({ moves: [], fadeEdgeIds: [] });
  });

  it("animates nothing under prefers-reduced-motion", () => {
    const after = scene([{ id: "a", r: at(500, 0) }]);
    expect(planLayoutAnimation({ before, after, reducedMotion: true })).toEqual({ moves: [], fadeEdgeIds: [] });
    expect(planLayoutAnimation({ before, after }).moves).toHaveLength(1); // Control
  });

  it("leaves out nodes that did not exist before: a new container has nowhere to fly from", () => {
    const after = scene([{ id: "a", r: at(0, 0) }, { id: "new one", r: at(9, 9) }]);
    expect(planLayoutAnimation({ before, after }).moves).toHaveLength(0);
  });

  it("leaves out nodes hidden in the new scene: moving the invisible is pointless", () => {
    const after = scene([{ id: "a", r: at(500, 0), hidden: true }]);
    expect(planLayoutAnimation({ before, after }).moves).toHaveLength(0);
  });

  it("ignores an invisible move (0.4px) and animates from 0.5px", () => {
    expect(planLayoutAnimation({ before, after: scene([{ id: "a", r: at(0.4, 0) }]) }).moves).toHaveLength(0);
    expect(planLayoutAnimation({ before, after: scene([{ id: "a", r: at(0.5, 0) }]) }).moves).toHaveLength(1);
    expect(planLayoutAnimation({ before, after: scene([{ id: "a", r: at(0, 0.5) }]) }).moves).toHaveLength(1);
  });

  it("a size-only change is animated too, and moved is false", () => {
    const plan = planLayoutAnimation({ before, after: scene([{ id: "a", r: at(0, 0, 99, 10) }]) });
    expect(plan.moves).toMatchObject([{ id: "a", moved: false, resized: true }]);
  });

  it("the size check uses the 0.5px threshold too, for width and height each", () => {
    expect(planLayoutAnimation({ before, after: scene([{ id: "a", r: at(0, 0, 10.4, 10) }]) }).moves).toHaveLength(0);
    expect(planLayoutAnimation({ before, after: scene([{ id: "a", r: at(0, 0, 10.5, 10) }]) }).moves).toHaveLength(1);
    expect(planLayoutAnimation({ before, after: scene([{ id: "a", r: at(0, 0, 10, 10.5) }]) }).moves).toHaveLength(1);
  });

  it("a node that only changed size does not fade its edges, since the lines do not misalign", () => {
    const after = scene([{ id: "a", r: at(0, 0, 99, 10) }, { id: "b", r: at(50, 0) }], [{ id: "e", from: "a", to: "b" }]);
    const plan = planLayoutAnimation({ before: new Map([["a", at(0, 0)], ["b", at(50, 0)]]), after });
    expect(plan.moves).toHaveLength(1);
    expect(plan.fadeEdgeIds).toEqual([]);
  });

  it("hidden edges are not in the fade list", () => {
    const after = scene(
      [{ id: "a", r: at(500, 0) }, { id: "b", r: at(50, 0) }],
      [{ id: "visible", from: "a", to: "b" }, { id: "hidden", from: "a", to: "b", hidden: true }],
    );
    const plan = planLayoutAnimation({ before: new Map([["a", at(0, 0)], ["b", at(50, 0)]]), after });
    expect(plan.fadeEdgeIds).toEqual(["visible"]);
  });

  it("leaves edges alone when nothing moved", () => {
    const after = scene([{ id: "a", r: at(0, 0) }], [{ id: "e", from: "a", to: "a" }]);
    expect(planLayoutAnimation({ before, after })).toEqual({ moves: [], fadeEdgeIds: [] });
  });

  it("uses the values §4.3 specifies: 200ms ease", () => {
    expect(MOVE_MS).toBe(200);
    expect(MOVE_EASING).toBe("ease");
  });
});

describe("arming slot", () => {
  it("is consumed only once, so the next snapshot does not animate again", () => {
    const p = new Map<string, Placement>([["a", at(0, 0)]]);
    armLayoutAnimation(p);
    expect(takeArmedPlacements()).toBe(p);
    expect(takeArmedPlacements()).toBeNull();
  });

  it("is null when not armed: ordinary snapshots end here", () => {
    expect(takeArmedPlacements()).toBeNull();
  });

  it("arming twice in a row, the later one wins", () => {
    const first = new Map<string, Placement>([["a", at(0, 0)]]);
    const second = new Map<string, Placement>([["b", at(1, 1)]]);
    armLayoutAnimation(first);
    armLayoutAnimation(second);
    expect(takeArmedPlacements()).toBe(second);
  });
});
