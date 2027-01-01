/**
 * W308: waypoints on auto layout endpoints (backlog #65).
 *
 * The spec defined **a warning and ignoring as a pair** (01-schema §168, §450), but the
 * implementation had **neither**. Measured: 0 diagnostics, and lines detoured along stale absolute
 * positions. ADR 0002 noted *"they are currently ignored silently"*, but they were silently **used**.
 *
 * Turning the rule on as written would all but kill shipped waypoint editing (measured: 1 of 14 edges
 * in platform valid, 0 of 8 in minimal). So the commit **pins the endpoints to create the
 * precondition** (user decision (C)). This file pins down those three pieces: the diagnostic, the
 * ignoring in the scene, and the bake on commit.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve as resolvePath } from "node:path";
import { validate, type Vec2 } from "@archflow/core";
import { MemoryFilePort, parseDocument } from "@archflow/io";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import { describeWaypointCommit, endpointIsLoose, planWaypointCommit } from "./waypointEdits.js";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loaded(src: string): Promise<EditorStore> {
  const store = createEditorStore(new MemoryFilePort("t.arch.yaml", src));
  await store.load(src);
  await store.setActiveView(null);
  return store;
}

const WP: Vec2[] = [{ x: 9999, y: 9999 }];
const diagsOf = (src: string) => validate(parseDocument(src).data).diagnostics;

/** `b` has no position → ELK places it. */
const LOOSE = [
  "version: 1",
  "nodes:",
  "  - {id: a, label: A, position: [0, 0]}",
  "  - {id: b, label: B}",
  "edges:",
  '  - {from: a, to: b, waypoints: [[9999, 9999]]}',
  "",
].join("\n");

const PINNED = LOOSE.replace("{id: b, label: B}", "{id: b, label: B, position: [600, 0]}");

/** Children of a row parent are ignored even with a position (W303) → pinning cannot make them valid. */
const MANAGED = [
  "version: 1",
  "nodes:",
  "  - id: box",
  "    label: Box",
  "    layout: {mode: row, gap: 20}",
  "    children:",
  "      - {id: a, label: A}",
  "      - {id: b, label: B}",
  "edges:",
  '  - {from: a, to: b, waypoints: [[9999, 9999]]}',
  "",
].join("\n");

describe("W308 diagnostic: names the auto layout endpoint", () => {
  it("warns when an endpoint has no position", () => {
    const d = diagsOf(LOOSE).filter((x) => x.code === "W308");
    expect(d).toHaveLength(1);
    expect(d[0]!.severity).toBe("warning");
    expect(d[0]!.message).toContain("b");
    expect(d[0]!.message).toContain("waypoints ignored");
    expect(d[0]!.path).toEqual(["edges", 0, "waypoints"]);
  });

  it("does not warn when both sides are pinned", () => {
    expect(diagsOf(PINNED).filter((x) => x.code === "W308")).toEqual([]);
  });

  it("children of an auto parent are auto layout **even with a position**: pin both so only that applies", () => {
    // Pinning only one side lets the other's "no position" raise W308, leaving the auto parent condition unverified.
    const bothPinned = MANAGED
      .replace("{id: a, label: A}", "{id: a, label: A, position: [0, 0]}")
      .replace("{id: b, label: B}", "{id: b, label: B, position: [10, 10]}");
    const d = diagsOf(bothPinned).filter((x) => x.code === "W308");
    expect(d).toHaveLength(1);
    expect(d[0]!.message).toContain("a, b"); // the row decides where both go
    expect(diagsOf(bothPinned).map((x) => x.code)).toContain("W303"); // that position is itself ignored
  });

  it("does not warn without waypoints: the condition is that waypoints exist", () => {
    const noWp = LOOSE.replace(", waypoints: [[9999, 9999]]", "");
    expect(diagsOf(noWp).filter((x) => x.code === "W308")).toEqual([]);
  });

  it("an empty array does not warn either", () => {
    const empty = LOOSE.replace("waypoints: [[9999, 9999]]", "waypoints: []");
    expect(diagsOf(empty).filter((x) => x.code === "W308")).toEqual([]);
  });

  it("names both endpoints when both are auto layout", () => {
    const both = LOOSE.replace("{id: a, label: A, position: [0, 0]}", "{id: a, label: A}");
    const d = diagsOf(both).filter((x) => x.code === "W308");
    expect(d).toHaveLength(1);
    expect(d[0]!.message).toContain("a, b");
  });
});

describe("the scene really ignores them, so the warning text is not false", () => {
  const usesWp = (s: EditorStore): boolean =>
    (s.getState().scene?.edges[0]?.points ?? []).some((p) => p.x > 5000 || p.y > 5000);

  it("waypoints on auto layout endpoints are not applied", async () => {
    const s = await loaded(LOOSE);
    expect(usesWp(s)).toBe(false);
    expect(s.getState().scene!.edges[0]!.waypoints).toEqual([]);
  });

  it("waypoints on pinned endpoints are applied (control)", async () => {
    const s = await loaded(PINNED);
    expect(usesWp(s)).toBe(true);
  });

  it("they are not applied inside an auto parent", async () => {
    const s = await loaded(MANAGED);
    expect(usesWp(s)).toBe(false);
  });

  it("**lifted** edges do not apply them either: the positions point at a different shape", async () => {
    // Both sides are pinned, so the auto layout condition does not apply. Collapsing `box` lifts `b` to
    // `box`, and then the absolute waypoints are invalid. That is ignored silently, with no document
    // diagnostic (it is the result of session state).
    const nested = [
      "version: 1",
      "nodes:",
      "  - {id: a, label: A, position: [0, 0]}",
      "  - id: box",
      "    label: Box",
      "    position: [600, 0]",
      "    children:",
      "      - {id: b, label: B, position: [10, 10]}",
      "edges:",
      '  - {from: a, to: b, waypoints: [[9999, 9999]]}',
      "",
    ].join("\n");
    const s = await loaded(nested);
    expect(usesWp(s)).toBe(true); // applied while expanded
    await s.toggleSessionCollapse("box");
    expect(usesWp(s)).toBe(false); // lifted → ignored
    expect(diagsOf(s.getState().source).filter((x) => x.code === "W308")).toEqual([]);
  });
});

describe("planWaypointCommit: the commit creates the precondition", () => {
  const rel = (s: EditorStore) => (pid: string | null, abs: Vec2) => s.toRelativePositionIn(pid, abs);

  /**
   * Hidden siblings are baked too, for the same reason as `bakeRectOf`. Otherwise only that sibling
   * stays in the ELK input and is **re-placed off screen**, which the user finds out only by
   * unhiding it.
   */
  it("hidden siblings are baked too: otherwise they get re-placed off screen", async () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - {id: a, label: A, position: [0, 0]}",
      "  - {id: b, label: B}",
      "  - {id: ghost, label: G}",
      "edges:",
      "  - {from: a, to: b}",
      "",
    ].join("\n");
    const s = await loaded(src);
    await s.toggleHidden("ghost"); // manual hide (§5.6): the document is unchanged
    expect(s.getState().scene!.nodes.find((n) => n.id === "ghost")?.hidden).toBe(true);

    const plan = planWaypointCommit({
      model: s.getState().model,
      scene: s.getState().scene,
      writable: s.getState().writableNodes,
      edgeId: "a->b~0",
      waypoints: [{ x: 100, y: 200 }],
      toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const baked = plan.ops.filter((o) => o.op === "node.set" && o.field === "position").map((o) => (o as { id: string }).id);
    expect(baked).toContain("ghost");
  });

  it("pins auto layout endpoints where they are and commits the waypoints with them", async () => {
    const s = await loaded(LOOSE.replace(", waypoints: [[9999, 9999]]", ""));
    const plan = planWaypointCommit({
      model: s.getState().model,
      scene: s.getState().scene,
      writable: s.getState().writableNodes,
      edgeId: "a->b~0",
      waypoints: [{ x: 100, y: 200 }],
      toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.bakedCount).toBeGreaterThan(0);
    // One array: the bake and the waypoints are bundled into a single undo entry (R35).
    expect(plan.ops.filter((o) => o.op === "edge.set")).toHaveLength(1);
    expect(plan.ops[plan.ops.length - 1]!.op).toBe("edge.set");

    expect(await s.dispatch(plan.ops)).toBe(true);
    // Now the waypoints are valid and there is no W308.
    expect(diagsOf(s.getState().source).filter((x) => x.code === "W308")).toEqual([]);
    expect(s.getState().scene!.edges[0]!.waypoints).toEqual([{ x: 100, y: 200 }]);
  });

  it("an already pinned edge is not baked, so no unrequested positions are planted", async () => {
    const s = await loaded(PINNED.replace(", waypoints: [[9999, 9999]]", ""));
    const plan = planWaypointCommit({
      model: s.getState().model,
      scene: s.getState().scene,
      writable: s.getState().writableNodes,
      edgeId: "a->b~0",
      waypoints: [{ x: 100, y: 200 }],
      toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.bakedCount).toBe(0);
    expect(plan.ops).toHaveLength(1);
    expect(describeWaypointCommit(plan)).toBeNull(); // nothing to report
  });

  it("**removal does not bake**: deleting must not plant positions on other nodes", async () => {
    const s = await loaded(LOOSE);
    for (const wps of [undefined, [] as Vec2[]]) {
      const plan = planWaypointCommit({
        model: s.getState().model,
        scene: s.getState().scene,
        writable: s.getState().writableNodes,
        edgeId: "a->b~0",
        waypoints: wps,
        toRelativeIn: rel(s),
      });
      expect(plan.ok).toBe(true);
      if (!plan.ok) continue;
      expect(plan.bakedCount).toBe(0);
      expect(plan.ops).toEqual([{ op: "edge.set", id: "a->b~0", field: "waypoints", value: undefined }]);
    }
  });

  it("refuses inside an auto parent and says why: the positions would be ignored even if pinned", async () => {
    const s = await loaded(MANAGED.replace(", waypoints: [[9999, 9999]]", ""));
    const plan = planWaypointCommit({
      model: s.getState().model,
      scene: s.getState().scene,
      writable: s.getState().writableNodes,
      edgeId: "a->b~0",
      waypoints: [{ x: 100, y: 200 }],
      toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.reason).toBe("managed");
    expect(plan.message).toContain("row");
    expect(plan.message).toContain("free");
  });

  it("auto layout edges in the fixtures become valid after commit, baking ancestor levels too (#58)", async () => {
    const s = await loaded(FIXTURE);
    expect(endpointIsLoose(s.getState().model!, "encoder")).toBe(true);
    const plan = planWaypointCommit({
      model: s.getState().model,
      scene: s.getState().scene,
      writable: s.getState().writableNodes,
      edgeId: "encoder->rds~0",
      waypoints: [{ x: 500, y: 900 }],
      toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(await s.dispatch(plan.ops)).toBe(true);
    expect(endpointIsLoose(s.getState().model!, "encoder")).toBe(false);
    const edge = s.getState().scene!.edges.find((e) => e.id === "encoder->rds~0")!;
    expect(edge.waypoints).toEqual([{ x: 500, y: 900 }]);
    expect(diagsOf(s.getState().source).filter((x) => x.code === "W308")).toEqual([]);
  });

  it("**does not bake just one endpoint**: all free siblings at every ancestor level (#58 measured)", async () => {
    const s = await loaded(FIXTURE);
    const plan = planWaypointCommit({
      model: s.getState().model,
      scene: s.getState().scene,
      writable: s.getState().writableNodes,
      edgeId: "encoder->rds~0",
      waypoints: [{ x: 500, y: 900 }],
      toRelativeIn: rel(s),
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const pinned = plan.ops.filter((o) => o.op === "node.set").map((o) => (o as { id: string }).id);
    // Besides the two endpoints, their siblings and ancestor levels must be baked too. Otherwise ELK
    // re-places the rest and the waypoint just placed points at the wrong spot (see the measured table
    // at the top of `alignment.ts`).
    expect(pinned).toContain("encoder");
    expect(pinned.length).toBeGreaterThan(2);
    for (const sibling of ["app-server", "encoder-host", "live-captions"]) expect(pinned).toContain(sibling);
  });

  it("a single undo reverts the bake as well: one array is one entry", async () => {
    const s = await loaded(FIXTURE);
    const before = s.getState().source;
    const plan = planWaypointCommit({
      model: s.getState().model,
      scene: s.getState().scene,
      writable: s.getState().writableNodes,
      edgeId: "encoder->rds~0",
      waypoints: [{ x: 500, y: 900 }],
      toRelativeIn: rel(s),
    });
    if (!plan.ok) return;
    await s.dispatch(plan.ops);
    await s.undo();
    expect(s.getState().source).toBe(before); // including the byte restoration of #74
  });

  it("refuses a missing edge or a missing document", async () => {
    const s = await loaded(LOOSE);
    const a = planWaypointCommit({ model: s.getState().model, scene: s.getState().scene, writable: s.getState().writableNodes, edgeId: "nope", waypoints: WP, toRelativeIn: rel(s) });
    expect(a.ok).toBe(false);
    if (!a.ok) expect(a.reason).toBe("noedge");
    const b = planWaypointCommit({ model: null, scene: null, writable: new Set<string>(), edgeId: "a->b~0", waypoints: WP, toRelativeIn: rel(s) });
    expect(b.ok).toBe(false);
    if (!b.ok) expect(b.reason).toBe("nomodel");
  });

  it("the banner states how many were baked", async () => {
    const s = await loaded(LOOSE.replace(", waypoints: [[9999, 9999]]", ""));
    const plan = planWaypointCommit({
      model: s.getState().model, scene: s.getState().scene, writable: s.getState().writableNodes, edgeId: "a->b~0",
      waypoints: [{ x: 1, y: 2 }], toRelativeIn: rel(s),
    });
    if (!plan.ok) return;
    expect(describeWaypointCommit(plan)).toContain(`${plan.bakedCount} position`);
  });
});
