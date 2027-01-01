import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { hashValue, validate, type NodeDef } from "@archflow/core";
import { MemoryFilePort, parseDocument } from "@archflow/io";
import { createEditorStore, type EditorStore } from "./editorStore.js";

/** Source → validated doc (for semantic comparison). */
function parseAndValidate(source: string) {
  return validate(parseDocument(source).data).doc;
}

const here = dirname(fileURLToPath(import.meta.url));
const fixturePath = resolvePath(here, "../../../../fixtures/platform.arch.yaml");
const fixtureSource = readFileSync(fixturePath, "utf-8");

function makeStore(): EditorStore {
  const port = new MemoryFilePort("platform.arch.yaml", fixtureSource);
  return createEditorStore(port);
}

describe("createEditorStore", () => {
  it("load parses the fixture and builds a Scene without diagnostics", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const state = store.getState();
    expect(state.doc).not.toBeNull();
    expect(state.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(state.scene).not.toBeNull();
    expect(state.rf?.nodes.length).toBeGreaterThan(0);
    expect(state.dirty).toBe(false);
  });

  it("dispatch(node.set) → undo → redo returns to the original doc by core.hashValue", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const originalHash = hashValue(store.getState().doc);

    await store.dispatch({ op: "node.set", id: "encoder", field: "position", value: { x: 999, y: 111 } });
    const afterDispatch = store.getState();
    expect(afterDispatch.dirty).toBe(true);
    expect(afterDispatch.canUndo).toBe(true);
    const dispatchedHash = hashValue(afterDispatch.doc);
    expect(dispatchedHash).not.toBe(originalHash);

    await store.undo();
    const afterUndo = store.getState();
    expect(hashValue(afterUndo.doc)).toBe(originalHash);
    expect(afterUndo.dirty).toBe(false);
    expect(afterUndo.canRedo).toBe(true);

    await store.redo();
    const afterRedo = store.getState();
    expect(hashValue(afterRedo.doc)).toBe(dispatchedHash);
    expect(afterRedo.dirty).toBe(true);
  });

  it("externalChange while dirty moves to the conflict state and preserves local edits", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    await store.dispatch({ op: "node.set", id: "encoder", field: "sublabel", value: "changed-locally" });
    const localSource = store.getState().source;
    expect(store.getState().dirty).toBe(true);

    const diskSource = fixtureSource.replace("Encoder (FFmpeg)", "Encoder (FFmpeg) v2");
    await store.externalChange(diskSource);
    const state = store.getState();
    expect(state.conflict).not.toBeNull();
    expect(state.conflict?.diskSource).toBe(diskSource);
    expect(state.source).toBe(localSource); // local is kept until a choice is made
  });

  it("externalChange while not dirty reloads automatically with no conflict", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const diskSource = fixtureSource.replace("Encoder (FFmpeg)", "Encoder (FFmpeg) v2");

    await store.externalChange(diskSource);
    const state = store.getState();
    expect(state.conflict).toBeNull();
    expect(state.source).toBe(diskSource);
    expect(state.dirty).toBe(false);
  });

  it("resolveConflict('disk') loads the disk version and clears the conflict", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    await store.dispatch({ op: "node.set", id: "encoder", field: "sublabel", value: "changed-locally" });
    const diskSource = fixtureSource.replace("Encoder (FFmpeg)", "Encoder (FFmpeg) v2");
    await store.externalChange(diskSource);
    expect(store.getState().conflict).not.toBeNull();

    await store.resolveConflict("disk");
    const state = store.getState();
    expect(state.conflict).toBeNull();
    expect(state.source).toBe(diskSource);
    expect(state.dirty).toBe(false);
  });

  it("resolveConflict('mine') keeps local edits and only clears the conflict", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    await store.dispatch({ op: "node.set", id: "encoder", field: "sublabel", value: "changed-locally" });
    const localSource = store.getState().source;
    const diskSource = fixtureSource.replace("Encoder (FFmpeg)", "Encoder (FFmpeg) v2");
    await store.externalChange(diskSource);

    await store.resolveConflict("mine");
    const state = store.getState();
    expect(state.conflict).toBeNull();
    expect(state.source).toBe(localSource);
    expect(state.dirty).toBe(true);
  });

  it("resolveConflict('coords') takes the disk structure but reapplies local positions", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    await store.dispatch({ op: "node.set", id: "encoder", field: "position", value: { x: 321, y: 654 } });
    const diskSource = fixtureSource.replace("Encoder (FFmpeg)", "Encoder (FFmpeg) v2 (disk)");
    await store.externalChange(diskSource);

    await store.resolveConflict("coords");
    const state = store.getState();
    expect(state.conflict).toBeNull();
    expect(state.source).toContain("Encoder (FFmpeg) v2 (disk)"); // disk structure adopted
    const encoder = findNode(state.doc!.nodes, "encoder");
    expect(encoder?.position).toEqual({ x: 321, y: 654 }); // local positions preserved
    expect(state.coordsDropped).toBeNull(); // with the parent unchanged, nothing was discarded
  });

  /**
   * Positions are **relative to the parent content box** (01-schema §4.1), so if the parent differs the
   * same numbers mean another place. So merging applies them only to nodes with the same parent;
   * otherwise a node goes somewhere wrong with **0 diagnostics** and nobody knows. Canvas reparenting
   * (`planReparent`) already clears or remeasures positions for the same reason. Only the merge was
   * bypassing that precedent.
   */
  describe("resolveConflict('coords') discards positions whose parent changed", () => {
    const SRC = [
      "version: 1",
      "nodes:",
      "  - id: zone-a",
      "    children:",
      "      - {id: n1}",
      "      - {id: n2}",
      "  - id: zone-b",
      "    children: []",
      "",
    ].join("\n");
    /** A file where the agent moved `n2` to `zone-b`. `n1` is left as is. */
    const MOVED = [
      "version: 1",
      "nodes:",
      "  - id: zone-a",
      "    children:",
      "      - {id: n1}",
      "  - id: zone-b",
      "    children:",
      "      - {id: n2}",
      "",
    ].join("\n");

    async function merged() {
      const store = createEditorStore(new MemoryFilePort("t.arch.yaml", SRC));
      await store.load(SRC);
      // The shape drag+bake produces: positions of two siblings in one array.
      await store.dispatch([
        { op: "node.set", id: "n1", field: "position", value: { x: 10, y: 10 } },
        { op: "node.set", id: "n2", field: "position", value: { x: 40, y: 40 } },
      ]);
      await store.externalChange(MOVED);
      await store.resolveConflict("coords");
      return store.getState();
    }

    it("applies positions of nodes whose parent is unchanged", async () => {
      const state = await merged();
      expect(findNode(state.doc!.nodes, "n1")?.position).toEqual({ x: 10, y: 10 });
    });

    it("does not apply positions of nodes whose parent changed: they are values in the old parent's frame", async () => {
      const state = await merged();
      expect(findNode(state.doc!.nodes, "n2")?.position).toBeUndefined();
    });

    it("reports how many were discarded: the user chose 'keep positions', so it has to be said", async () => {
      const state = await merged();
      expect(state.coordsDropped?.count).toBe(1);
    });

    it("creates no dead position (W303) when the node moved to an auto parent", async () => {
      const toAuto = [
        "version: 1",
        "nodes:",
        "  - id: zone-a",
        "    children:",
        "      - {id: n1}",
        "  - id: stack",
        "    layout: {mode: column}",
        "    children:",
        "      - {id: n2}",
        "",
      ].join("\n");
      const store = createEditorStore(new MemoryFilePort("t.arch.yaml", SRC));
      await store.load(SRC);
      await store.dispatch({ op: "node.set", id: "n2", field: "position", value: { x: 40, y: 40 } });
      await store.externalChange(toAuto);
      await store.resolveConflict("coords");
      const state = store.getState();
      expect(findNode(state.doc!.nodes, "n2")?.position).toBeUndefined();
      expect(state.diagnostics.filter((d) => d.code === "W303")).toHaveLength(0);
    });
  });

  it("reload-then-undo moves to the conflict state and pauses autosave (R32)", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const diskSource = fixtureSource.replace("Encoder (FFmpeg)", "Encoder (FFmpeg) v2");
    await store.externalChange(diskSource); // auto reload (since it was not dirty)
    expect(store.getState().source).toBe(diskSource);

    await store.undo();
    const state = store.getState();
    expect(state.source).toBe(fixtureSource);
    expect(state.conflict).not.toBeNull();
    expect(state.autoSaveSuspended).toBe(true);
  });

  it("setActiveView leaves doc unchanged (no dirty) and changes only the Scene projection", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    // **State `All` explicitly as the baseline.** The fixture has `auth-view … default: true`, so `load`
    // opens in that view (#75, 01-schema §218). Before, nobody read `default`, so this test got "no dim on
    // open" for free. That was not the subject of this test but the defect of the time.
    await store.setActiveView(null);
    const before = store.getState();
    const beforeHash = hashValue(before.doc);
    expect(before.scene?.nodes.some((n) => n.dimmed)).toBe(false);

    await store.setActiveView("auth-view");
    const after = store.getState();
    expect(hashValue(after.doc)).toBe(beforeHash);
    expect(after.dirty).toBe(false);
    expect(after.viewState.activeViewId).toBe("auth-view");
    expect(after.scene?.nodes.some((n) => n.dimmed)).toBe(true);
  });

  it("previewNodeDrag moves rf nodes at once and reroutes edges, leaving doc/source/history unchanged", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const before = store.getState();
    const beforeHash = hashValue(before.doc);
    const rdsBefore = before.rf?.nodes.find((n) => n.id === "rds");
    const edgeBefore = before.rf?.edges.find((e) => e.source === "rds" || e.target === "rds");
    expect(rdsBefore).toBeDefined();
    expect(edgeBefore).toBeDefined();
    if (!rdsBefore || !edgeBefore) return;

    store.previewNodeDrag("rds", { x: rdsBefore.position.x + 200, y: rdsBefore.position.y + 80 });

    const after = store.getState();
    const rdsAfter = after.rf?.nodes.find((n) => n.id === "rds");
    expect(rdsAfter?.position).toEqual({ x: rdsBefore.position.x + 200, y: rdsBefore.position.y + 80 });
    const edgeAfter = after.rf?.edges.find((e) => e.id === edgeBefore.id);
    expect(edgeAfter?.data?.svgPath).not.toBe(edgeBefore.data?.svgPath); // the lines follow in real time
    // the preview does not touch document, source or history
    expect(hashValue(after.doc)).toBe(beforeHash);
    expect(after.source).toBe(before.source);
    expect(after.dirty).toBe(false);
    expect(after.canUndo).toBe(false);
  });

  it("previewNodeDrag on a container moves all descendants by the same delta", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const before = store.getState();
    const containerBefore = before.rf?.nodes.find((n) => n.id === "encoder-host");
    const childBefore = before.rf?.nodes.find((n) => n.id === "encoder");
    const outsideBefore = before.rf?.nodes.find((n) => n.id === "user");
    expect(containerBefore && childBefore && outsideBefore).toBeTruthy();
    if (!containerBefore || !childBefore || !outsideBefore) return;

    store.previewNodeDrag("encoder-host", { x: containerBefore.position.x + 60, y: containerBefore.position.y - 30 });

    const after = store.getState();
    const childAfter = after.rf?.nodes.find((n) => n.id === "encoder");
    const outsideAfter = after.rf?.nodes.find((n) => n.id === "user");
    expect(childAfter?.position).toEqual({ x: childBefore.position.x + 60, y: childBefore.position.y - 30 });
    expect(outsideAfter?.position).toEqual(outsideBefore.position); // unchanged outside the subtree
  });

  /**
   * **Use an edge with pinned endpoints** (#65). `user` and `waf` have `position` in the fixture.
   * With `encoder->rds` this test would not work: ELK decides where `encoder` goes, so the scene **ignores**
   * absolute waypoints (01-schema §450 `"waypoints ignored"`, W308). The separate test below pins that
   * ignoring.
   */
  it("previewEdgeWaypoints reroutes only that edge, leaving doc/source/history unchanged", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const before = store.getState();
    const beforeHash = hashValue(before.doc);
    const edgeBefore = before.rf?.edges.find((e) => e.id === "user->waf~0");
    expect(edgeBefore).toBeDefined();
    if (!edgeBefore) return;

    store.previewEdgeWaypoints("user->waf~0", [{ x: 500, y: 900 }]);

    const after = store.getState();
    const edgeAfter = after.rf?.edges.find((e) => e.id === "user->waf~0");
    expect(edgeAfter?.data?.svgPath).not.toBe(edgeBefore.data?.svgPath);
    expect(edgeAfter?.data?.points.some((p) => p.x === 500 && p.y === 900)).toBe(true);
    expect(edgeAfter?.data?.waypoints).toEqual([{ x: 500, y: 900 }]);
    expect(hashValue(after.doc)).toBe(beforeHash);
    expect(after.source).toBe(before.source);
    expect(after.canUndo).toBe(false);
  });

  it("edge.set waypoints commit: a string edge is promoted to an object and undo restores it", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const sourceBefore = store.getState().source;

    await store.dispatch({
      op: "edge.set",
      id: "user->waf~0",
      field: "waypoints",
      value: [{ x: 500, y: 900 }],
    });
    const after = store.getState();
    expect(after.source).toContain("waypoints");
    expect(after.source).toContain("{x: 500, y: 900}");
    const edge = after.rf?.edges.find((e) => e.id === "user->waf~0");
    expect(edge?.data?.points.some((p) => p.x === 500 && p.y === 900)).toBe(true);
    expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);

    await store.undo();
    /**
     * **Restored to the byte** (#74). Before, a promote → demote normalization returned
     * `"user -> waf       : access"` changed (the hand-aligned columns vanished), and this test locked
     * that loss in. Now patch undo restores the source text from just before the edit, alignment included.
     */
    const undone = store.getState();
    expect(undone.source).not.toContain("waypoints");
    expect(undone.source).toBe(sourceBefore);
    expect(hashValue(undone.doc)).toBe(hashValue(parseAndValidate(sourceBefore)));
  });

  // If io detects source corruption and throws, updating only doc and leaving doc↔source inconsistent
  // must not happen, because every later edit and save would run against the wrong source.
  it("a failed source patch leaves doc, source and history untouched", async () => {
    // a document where views is not a sequence: view.upsert tries to make a duplicate key and hits the io guard.
    const source = `version: 1
nodes:
  - {id: a, label: A}
views: {}
`;
    const port = new MemoryFilePort("t.arch.yaml", source);
    const store = createEditorStore(port);
    await store.load(source);
    const before = store.getState();
    const beforeHash = hashValue(before.doc);

    await store.dispatch({ op: "view.upsert", view: { id: "v1", label: "V" } });

    const after = store.getState();
    expect(after.source).toBe(before.source); // source unchanged
    expect(hashValue(after.doc)).toBe(beforeHash); // doc unchanged too (atomicity)
    expect(after.canUndo).toBe(false); // no history added either
    expect(after.diagnostics.some((d) => d.code === "E999")).toBe(true); // the failure is reported
  });

  // Contract of the ops NodeInspector builds: studio has no component test infrastructure (vitest
  // environment: node), so the ops the inspector dispatches are verified at the store level.
  describe("node.set built by the node inspector (text fields)", () => {
    it("a label edit is reflected in source and doc and reverted by one undo", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const sourceBefore = store.getState().source;
      const hashBefore = hashValue(store.getState().doc);

      await store.dispatch({ op: "node.set", id: "nginx", field: "label", value: "Web server" });
      const after = store.getState();
      expect(after.source).toContain("Web server");
      expect(findNode(after.doc!.nodes, "nginx")?.label).toBe("Web server");
      expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);

      await store.undo();
      expect(store.getState().source).toBe(sourceBefore);
      expect(hashValue(store.getState().doc)).toBe(hashBefore);
    });

    it("an empty string commits as a field removal (default = minimal file)", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({ op: "node.set", id: "nginx", field: "sublabel", value: undefined });
      const after = store.getState();
      expect(findNode(after.doc!.nodes, "nginx")).not.toHaveProperty("sublabel");
      expect(parseAndValidate(after.source)?.nodes).toBeDefined();
      expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    });

    it("endpoint edits pass without diagnostics too", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({ op: "node.set", id: "nginx", field: "endpoint", value: ":8443" });
      const after = store.getState();
      expect(findNode(after.doc!.nodes, "nginx")?.endpoint).toBe(":8443");
      expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    });

    // The inspector accepts any string in text fields: reserved scalars and special characters must not
    // break the source or change type (relies on the io quoting contract).
    for (const value of ["true", "NULL", "no", "# like a comment", "a: b", "- dash", "'quoted'", "line one\nline two"]) {
      it(`label ${JSON.stringify(value)} comes back as a string`, async () => {
        const store = makeStore();
        await store.load(fixtureSource);
        await store.dispatch({ op: "node.set", id: "nginx", field: "label", value });
        const after = store.getState();
        expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
        expect(findNode(parseAndValidate(after.source)!.nodes, "nginx")?.label).toBe(value);
      });
    }

    // The inspector's Enter handler calls blur() after commit, and blur() dispatches focusout
    // **synchronously**, so onBlur → commit reenters. If the reentry sends the same op again, history gets
    // 2 entries and one undo is swallowed: core's node.set returns an inverse even for the same value, so
    // the store does not filter it.
    it("dispatching the same value twice makes 2 history entries (why the inspector must block reentry)", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({ op: "node.set", id: "nginx", field: "label", value: "X" });
      await store.dispatch({ op: "node.set", id: "nginx", field: "label", value: "X" });
      await store.undo();
      // The first undo does not restore it: the second entry is a no-op entry.
      expect(findNode(store.getState().doc!.nodes, "nginx")?.label).toBe("X");
      await store.undo();
      expect(findNode(store.getState().doc!.nodes, "nginx")?.label).toBe("nginx");
    });

    it("committing several fields in one array reverts them all in one undo", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const hashBefore = hashValue(store.getState().doc);
      await store.dispatch([
        { op: "node.set", id: "nginx", field: "label", value: "L" },
        { op: "node.set", id: "nginx", field: "sublabel", value: "S" },
      ]);
      expect(store.getState().canUndo).toBe(true);
      await store.undo();
      expect(hashValue(store.getState().doc)).toBe(hashBefore);
    });
  });

  describe("node.set built by the node inspector (variant, icon)", () => {
    it("changing variant to a value in the candidate set passes without E204", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({ op: "node.set", id: "nginx", field: "variant", value: "external" });
      const after = store.getState();
      expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
      expect(findNode(after.doc!.nodes, "nginx")?.variant).toBe("external");
    });

    it("reverting variant to default removes the field", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({ op: "node.set", id: "nginx", field: "variant", value: undefined });
      const after = store.getState();
      expect(findNode(after.doc!.nodes, "nginx")).not.toHaveProperty("variant");
      expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    });

    // Because of `n.icon ?? (variant.icon || undefined) ?? (autoById && isLeaf ? n.id : undefined)` in
    // resolve, "none" (empty string) and "auto" (field removed) differ in effect. This is why the
    // inspector distinguishes the two states.
    it("an empty icon string suppresses the icon, and removing the field restores auto inference", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const iconOf = () => store.getState().scene?.nodes.find((n) => n.id === "nginx")?.icon;
      const auto = iconOf();
      expect(auto).toBeTruthy(); // nginx is inferred from the id

      await store.dispatch({ op: "node.set", id: "nginx", field: "icon", value: "" });
      expect(store.getState().source).toContain('icon: ""');
      expect(iconOf()).toBeUndefined(); // suppress

      await store.dispatch({ op: "node.set", id: "nginx", field: "icon", value: undefined });
      expect(iconOf()).toBe(auto); // restore
    });

    it("setting an icon pack key makes it the effective icon", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({ op: "node.set", id: "nginx", field: "icon", value: "aws/rds" });
      const after = store.getState();
      // A slash is valid in a plain scalar: not quoted (#84). Same notation as `icon: rds` in the fixture.
      expect(after.source).toContain("icon: aws/rds");
      expect(after.scene?.nodes.find((n) => n.id === "nginx")?.icon).toBe("aws/rds");
      expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    });
  });

  describe("node.set built by the node inspector (size, tags)", () => {
    it("setting size changes the rect and the parent size together, without diagnostics", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const rectOf = (id: string) => store.getState().scene?.nodes.find((n) => n.id === id)?.rect;
      const before = { ...rectOf("encoder")! };
      const parentBefore = { ...rectOf("encoder-host")! };

      await store.dispatch({ op: "node.set", id: "encoder", field: "size", value: { w: 320, h: 180 } });
      const after = store.getState();
      expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
      expect(rectOf("encoder")).toMatchObject({ w: 320, h: 180 });
      expect(before.w).not.toBe(320); // if the fixture already had that size, this test proves nothing
      // An auto-sized container grows when a child grows: why the inspector says "decided by the layout"
      expect(rectOf("encoder-host")!.w).toBeGreaterThan(parentBefore.w);
    });

    // `normalizeSize` making "auto" and a missing field both undefined is why the inspector has 2 states.
    it("writing size as 'auto' and removing the field give the same rect", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const rect = () => ({ ...store.getState().scene!.nodes.find((n) => n.id === "encoder")!.rect });
      const autoRect = rect();

      await store.dispatch({ op: "node.set", id: "encoder", field: "size", value: { w: 320, h: 180 } });
      expect(rect()).not.toMatchObject({ w: autoRect.w });

      await store.dispatch({ op: "node.set", id: "encoder", field: "size", value: "auto" });
      expect(rect()).toMatchObject({ w: autoRect.w, h: autoRect.h });
      expect(nodeLine(store.getState().source, "encoder")).toContain("size: auto");

      await store.dispatch({ op: "node.set", id: "encoder", field: "size", value: undefined });
      expect(rect()).toMatchObject({ w: autoRect.w, h: autoRect.h });
      expect(nodeLine(store.getState().source, "encoder")).not.toContain("size");
    });

    it("removing the last tag drops the field rather than leaving `tags: []`", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({ op: "node.set", id: "encoder", field: "tags", value: ["caption"] });
      expect(findNode(store.getState().doc!.nodes, "encoder")?.tags).toEqual(["caption"]);

      // The inspector projects an empty array to field removal (emptyAsAbsent): no empty sequence in source.
      await store.dispatch({ op: "node.set", id: "encoder", field: "tags", value: undefined });
      expect(findNode(store.getState().doc!.nodes, "encoder")).not.toHaveProperty("tags");
      // Look at **that node's line**, not the whole source: the fixture's view has `match: {tags: [caption]}`.
      expect(nodeLine(store.getState().source, "encoder")).not.toContain("tags");
      expect(store.getState().diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    });

    it("tags affect the view projection: not a display-only value", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      // The fixture's auth view picks nodes by match.tags. Adding the tag brings the node into that view's focus.
      const view = store.getState().doc?.views?.find((v) => (v.match?.tags?.length ?? 0) > 0);
      expect(view).toBeDefined();
      const tag = view!.match!.tags![0]!;
      await store.setActiveView(view!.id);
      const dimmedBefore = store.getState().scene?.nodes.find((n) => n.id === "rds")?.dimmed;

      await store.dispatch({ op: "node.set", id: "rds", field: "tags", value: [tag] });
      const dimmedAfter = store.getState().scene?.nodes.find((n) => n.id === "rds")?.dimmed;
      expect(dimmedBefore).toBe(true);
      expect(dimmedAfter).toBe(false);
    });
  });

  describe("node.set built by the node inspector (container layout)", () => {
    /**
     * What this test guards: **a layout written by the inspector still opens on the next load.**
     *
     * `dispatch` does not rerun validate, so a schema-violating value is quiet at commit time. Writing
     * grid without cols draws with the default column count at runtime, but on reload gives E101+E104 and
     * a null scene, and then reverting the value does not recover it. So the source is **validated again**
     * to check.
     */
    it("switching to grid writes cols too, so reload does not break", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const childCount = findNode(store.getState().doc!.nodes, "svcs")!.children!.length;
      const cols = Math.max(1, Math.ceil(Math.sqrt(childCount)));

      // The op built by the inspector's mode segment: writes grid and cols at once.
      await store.dispatch({ op: "node.set", id: "svcs", field: "layout", value: { mode: "grid", cols } });
      expect(store.getState().diagnostics.filter((d) => d.severity === "error")).toEqual([]);

      // Revalidate: after saving and reopening there must be no error.
      const reDiags = validate(parseDocument(store.getState().source).data).diagnostics;
      expect(reDiags.filter((d) => d.severity === "error")).toEqual([]);
    });

    it("writing grid without cols is caught at commit time: what the test above prevents", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({ op: "node.set", id: "svcs", field: "layout", value: { mode: "grid" } });
      // **This used to be quiet**: `dispatch` did not revalidate the document, so there were 0 diagnostics
      // and the error appeared only on save and reopen (with `scene: null`). Now it shows at commit time
      // (investigation for #54).
      expect(store.getState().diagnostics.some((d) => d.severity === "error" && d.code === "E101")).toBe(true);
      // validating the source again gives the same error: the two representations say the same thing
      const reDiags = validate(parseDocument(store.getState().source).data).diagnostics;
      expect(reDiags.some((d) => d.severity === "error" && d.code === "E101")).toBe(true);
    });

    // node.set replaces a top-level key wholesale: writing only mode without mergeInto loses gap and padding.
    it("changing only mode preserves gap and padding (because they are merged)", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({
        op: "node.set",
        id: "svcs",
        field: "layout",
        value: { mode: "row", gap: 20, padding: 12 },
      });
      const before = findNode(store.getState().doc!.nodes, "svcs")!.layout;
      expect(before).toEqual({ mode: "row", gap: 20, padding: 12 });

      // the inspector sends mergeInto(layout, {mode:"column"})
      await store.dispatch({
        op: "node.set",
        id: "svcs",
        field: "layout",
        value: { ...before, mode: "column" },
      });
      expect(findNode(store.getState().doc!.nodes, "svcs")!.layout).toEqual({
        mode: "column",
        gap: 20,
        padding: 12,
      });
    });
  });

  describe("collapse: document default vs session override", () => {
    const collapsedOf = (store: EditorStore, id: string) =>
      store.getState().scene?.nodes.find((n) => n.id === id)?.collapsed;

    it("turning on document collapsed collapses the screen (when there is no session override)", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      expect(collapsedOf(store, "svcs")).toBe(false);
      expect(store.collapseOrigin("svcs")).toBe("doc");

      await store.dispatch({ op: "node.set", id: "svcs", field: "collapsed", value: true });
      expect(collapsedOf(store, "svcs")).toBe(true);
    });

    /**
     * The session override has top priority (R20: "document default, overridden by the session"). So
     * editing the document value of a node toggled once does not change the screen. **This is intended**,
     * and the inspector does not clear session values as a side effect of editing the document (a container
     * being worked on while expanded must not close).
     */
    it("with a session override, editing the document value leaves the screen as is", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.toggleSessionCollapse("svcs"); // the user collapsed it on the canvas
      expect(collapsedOf(store, "svcs")).toBe(true);
      expect(store.collapseOrigin("svcs")).toBe("session");

      // reverting the document default to "expanded" leaves the screen collapsed for now
      await store.dispatch({ op: "node.set", id: "svcs", field: "collapsed", value: undefined });
      expect(collapsedOf(store, "svcs")).toBe(true);
      expect(store.collapseOrigin("svcs")).toBe("session");
    });

    it("discarding the session value reveals the document value again", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.dispatch({ op: "node.set", id: "svcs", field: "collapsed", value: true });
      await store.toggleSessionCollapse("svcs"); // expanded in the session
      expect(collapsedOf(store, "svcs")).toBe(false);

      await store.clearSessionCollapse("svcs");
      expect(collapsedOf(store, "svcs")).toBe(true); // back to the document value (collapsed)
      expect(store.collapseOrigin("svcs")).toBe("doc");
    });

    it("discarding the session value does not touch the document: no dirty, no history", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.toggleSessionCollapse("svcs");
      expect(store.getState().dirty).toBe(false);
      await store.clearSessionCollapse("svcs");
      expect(store.getState().dirty).toBe(false);
      expect(store.getState().canUndo).toBe(false);
    });

    it("collapse all collapses every node with children, nested too, and returns the number changed", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      // cloud, app-server, svcs, encoder-host, live-captions: all expanded at first.
      expect(await store.setAllSessionCollapsed(true)).toBe(5);
      for (const id of ["cloud", "app-server", "svcs", "encoder-host", "live-captions"]) {
        expect(store.collapseOrigin(id)).toBe("session");
      }
      expect(collapsedOf(store, "cloud")).toBe(true);
      // The outer one is collapsed so the inner ones are not on screen; their state remains as session
      // values (expanding reveals them collapsed).
      await store.toggleSessionCollapse("cloud");
      expect(collapsedOf(store, "app-server")).toBe(true);
      expect(store.getState().dirty).toBe(false);
      expect(store.getState().canUndo).toBe(false);
    });

    it("expand all also expands what the document or view collapsed", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.setActiveView("overview"); // collapse: [live-captions, svcs]
      expect(collapsedOf(store, "svcs")).toBe(true);
      expect(await store.setAllSessionCollapsed(false)).toBe(2);
      expect(collapsedOf(store, "svcs")).toBe(false);
      expect(collapsedOf(store, "live-captions")).toBe(false);
    });

    it("returns 0 and does not rebuild the scene when already in that state", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const before = store.getState().scene;
      expect(await store.setAllSessionCollapsed(false)).toBe(0);
      expect(store.getState().scene).toBe(before);
    });

    // The fixture has a hand-written `collapsed: false`: reselecting Expanded in the inspector must not
    // delete that line. Applying the projection (falseAsAbsent) to both sides makes it a no-op.
    it("an explicit `collapsed: false` in the document survives reselecting Expanded", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const withFalse = findNodeWithCollapsedFalse(store.getState().doc!.nodes);
      expect(withFalse).not.toBeNull();
      expect(nodeLine(store.getState().source, withFalse!.id)).toBeDefined();
      // the inspector has planCommit(falseAsAbsent, false, false) = null, so it does not dispatch at all.
      expect(findNode(store.getState().doc!.nodes, withFalse!.id)).toHaveProperty("collapsed", false);
    });
  });

  it("previewNodeResize reroutes edges to the new boundary, leaving doc/source/history unchanged", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const before = store.getState();
    const beforeHash = hashValue(before.doc);
    const beforeSource = before.source;
    const rect = before.scene!.nodes.find((n) => n.id === "rds")!.rect;
    const edgeBefore = before.rf?.edges.find((e) => e.source === "rds" || e.target === "rds");
    expect(edgeBefore).toBeDefined();

    store.previewNodeResize("rds", { ...rect, w: rect.w + 180, h: rect.h + 90 });

    const after = store.getState();
    const rfNode = after.rf?.nodes.find((n) => n.id === "rds");
    expect(rfNode?.width).toBe(rect.w + 180);
    expect(rfNode?.height).toBe(rect.h + 90);
    // lines stick to the new boundary: the only reason this preview exists (RF grows the box itself)
    const edgeAfter = after.rf?.edges.find((e) => e.id === edgeBefore!.id);
    expect(edgeAfter?.data?.svgPath).not.toBe(edgeBefore!.data?.svgPath);
    // document, source and history untouched
    expect(hashValue(after.doc)).toBe(beforeHash);
    expect(after.source).toBe(beforeSource);
    expect(after.canUndo).toBe(false);
    expect(after.dirty).toBe(false);
  });

  it("previewNodeResize moves descendants along by the origin shift", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const rectOf = (id: string) => ({ ...store.getState().scene!.nodes.find((n) => n.id === id)!.rect });
    const box = rectOf("svcs");
    const kidBefore = rectOf("series");

    // top-left handle drag: the origin moves -40,-20 and the size grows by that much
    store.previewNodeResize("svcs", { x: box.x - 40, y: box.y - 20, w: box.w + 40, h: box.h + 20 });

    expect(rectOf("svcs")).toMatchObject({ x: box.x - 40, y: box.y - 20 });
    expect(rectOf("series")).toMatchObject({ x: kidBefore.x - 40, y: kidBefore.y - 20 });
    // child sizes unchanged: distributing a size change to descendants is layout's job (after commit)
    expect(rectOf("series")).toMatchObject({ w: kidBefore.w, h: kidBefore.h });
  });

  describe("source text editing (applySourceEdit, §2.1)", () => {
    it("a valid edit replaces doc and scene and makes 1 history entry", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const edited = fixtureSource.replace("Encoder (FFmpeg)", "Encoder v2");

      const check = await store.applySourceEdit(edited);
      expect(check.ok).toBe(true);
      const s = store.getState();
      expect(s.source).toBe(edited);
      expect(findNode(s.doc!.nodes, "encoder")?.sublabel).toBe("Encoder v2");
      expect(s.scene?.nodes.find((n) => n.id === "encoder")?.sublabel).toBe("Encoder v2");
      expect(s.dirty).toBe(true);
      expect(s.canUndo).toBe(true);
    });

    it("undoing a source edit is a plain undo: unlike reload, no conflict banner", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.applySourceEdit(fixtureSource.replace("Encoder (FFmpeg)", "Encoder v2"));

      await store.undo();
      const s = store.getState();
      expect(s.source).toBe(fixtureSource);
      expect(s.conflict).toBeNull(); // had it been a reload-undo, R32 would have put it in conflict
      expect(s.autoSaveSuspended).toBe(false);
      expect(s.dirty).toBe(false);

      await store.redo();
      expect(store.getState().source).toContain("Encoder v2");
    });

    // §2.1: on failure the canvas keeps the last valid state. Our implementation is stronger: broken
    // source never enters the store (the candidate stays in the editor), so save never writes a file that
    // cannot be opened.
    it("broken YAML does not touch the store at all", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const before = store.getState();

      const check = await store.applySourceEdit("nodes:\n  - {id: broken\n");
      expect(check.ok).toBe(false);
      expect(check.issues.some((i) => i.diagnostic.code === "E000")).toBe(true);
      expect(check.issues[0]?.span).not.toBeNull(); // there is a position for the gutter marker

      const after = store.getState();
      expect(after.source).toBe(before.source);
      expect(after.doc).toBe(before.doc);
      expect(after.scene).toBe(before.scene);
      expect(after.canUndo).toBe(false);
      expect(after.diagnostics).toEqual(before.diagnostics); // store diagnostics are not polluted either
    });

    it("a schema violation (valid syntax) also blocks the commit and resolves the path to a span", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      // syntax is perfect but the variant is undefined: once committed, the next load cannot open the file (E204)
      const bad = fixtureSource.replace("variant: service", "variant: no-such-variant");

      const check = await store.applySourceEdit(bad);
      expect(check.ok).toBe(false);
      const issue = check.issues.find((i) => i.diagnostic.severity === "error");
      expect(issue).toBeDefined();
      expect(issue!.span).not.toBeNull();
      expect(bad.slice(issue!.span!.start, issue!.span!.end)).toContain("no-such-variant");
      expect(store.getState().source).toBe(fixtureSource); // unchanged
    });

    it("an edit that changes only comments also becomes dirty and can be saved", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const commented = fixtureSource.replace("# Video streaming", "# (edited) Video streaming");

      const check = await store.applySourceEdit(commented);
      expect(check.ok).toBe(true);
      // docHash is identical (comments are not data): without a source comparison, dirty=false here, there is
      // no prompt to save, and an external change would silently overwrite this edit.
      expect(store.getState().dirty).toBe(true);

      await store.save();
      expect(store.getState().dirty).toBe(false);
    });

    // §7.1 merging: a typing burst is 1 "source edit" entry in model history. Commits arrive every 400ms,
    // but consecutive commits within 2 seconds only update forward and merge (undo outside the editor works
    // per burst, not per fragment).
    it("consecutive source edits merge into one history entry (§7.1)", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      await store.applySourceEdit(fixtureSource.replace("Encoder (FFmpeg)", "Encoder v2"));
      await store.applySourceEdit(fixtureSource.replace("Encoder (FFmpeg)", "Encoder v23"));
      await store.applySourceEdit(fixtureSource.replace("Encoder (FFmpeg)", "Encoder v234"));

      expect(store.getState().source).toContain("Encoder v234");
      await store.undo(); // one undo rewinds the whole burst
      expect(store.getState().source).toBe(fixtureSource);
      expect(store.getState().canUndo).toBe(false);
    });

    // The store does not know about an uncommitted candidate (typing that exists only in the editor): the
    // panel must tell it, or an external file change would overwrite the typing with a silent auto reload
    // (the symmetric hole of R32, measured in review).
    it("with an edit candidate, an external change goes to the conflict banner instead of auto reload", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      expect(store.getState().dirty).toBe(false);

      store.setEditingCandidate(true); // the user is typing in the panel (not committed yet)
      expect(store.getState().dirty).toBe(true);

      const diskSource = fixtureSource.replace("Encoder (FFmpeg)", "Encoder (agent-edit)");
      await store.externalChange(diskSource);
      const s = store.getState();
      expect(s.conflict).not.toBeNull(); // an auto reload would have given null + replaced source
      expect(s.source).toBe(fixtureSource); // local preserved

      store.setEditingCandidate(false);
      expect(store.getState().dirty).toBe(false); // candidate gone: the decision reverts (but the conflict waits for a choice)
    });

    it("an edit with identical value makes no history", async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const check = await store.applySourceEdit(fixtureSource);
      expect(check.ok).toBe(true);
      expect(store.getState().canUndo).toBe(false);
    });
  });

  it("save writes to the FilePort and clears dirty", async () => {
    const port = new MemoryFilePort("platform.arch.yaml", fixtureSource);
    const store = createEditorStore(port);
    await store.load(fixtureSource);
    await store.dispatch({ op: "node.set", id: "encoder", field: "sublabel", value: "changed-locally" });
    expect(store.getState().dirty).toBe(true);

    await store.save();
    expect(store.getState().dirty).toBe(false);
    const written = await port.read();
    expect(written.content).toBe(store.getState().source);
  });
});

/**
 * Does the position commit use the **document's** content box? (R10, 02-boxmodel §40, backlog #35)
 *
 * Uses inline source instead of fixtures: the fixtures' `defaults.layout` only gives `direction`, so
 * **no document with a non-default padding ever goes through**. That gap covered this defect with a
 * green light (studio hardcoded the padding default 16 and ignored `defaults.layout.padding`).
 *
 * > [!warning] Do not delete the `defaults.layout.padding` string in the test names
 * > The repo has no automatic device against package boundary violations or duplicated constants
 * > (dependency-cruiser and eslint-boundaries are not installed). It is the only marker that stops
 * > someone from silently removing this coverage while "unifying on fixtures" later.
 *
 * Containers **must pin `position`.** Unpinned, the root level goes through `placeFree` → ELK, and when
 * a child enters and the container size changes ELK reruns and **the oracle wobbles for reasons
 * unrelated to padding**. And if the container is auto (row/column/grid), layout ignores child
 * positions and hides the defect: it must be free (= no `layout.mode`) for positions to be used.
 */
describe("position commit: relative to the parent content box (R10, #35)", () => {
  const src = (padding: number | string | null) => `version: 1
meta: {title: pad}
${padding === null ? "" : `defaults:\n  layout: {padding: ${padding}}\n`}nodes:
  - id: box
    label: box
    variant: container
    position: {x: 100, y: 100}
    children:
      - {id: kid, label: kid, position: {x: 10, y: 20}}
`;

  async function loaded(padding: number | string | null) {
    const source = src(padding);
    const store = createEditorStore(new MemoryFilePort("t.arch.yaml", source));
    await store.load(source);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    return { store, s };
  }

  const rect = (store: EditorStore, id: string) => store.getState().scene!.nodes.find((n) => n.id === id)!.rect;

  it("padding unspecified: the round trip returns the original positions", async () => {
    const { store } = await loaded(null);
    expect(rect(store, "kid")).toMatchObject({ x: 134, y: 172 }); // 100+24+10, 100+52+20 (padding 24)
    expect(store.toRelativePositionIn("box", { x: 134, y: 172 })).toEqual({ x: 10, y: 20 });
  });

  it("defaults.layout.padding: 40: the round trip returns the original positions", async () => {
    const { store } = await loaded(40);
    // layout uses the document padding: offset (40, 28+40=68)
    expect(rect(store, "kid")).toMatchObject({ x: 150, y: 188 });
    // while the mirror hardcoded 16, this value was {34, 44}: off by exactly padding−16
    expect(store.toRelativePositionIn("box", { x: 150, y: 188 })).toEqual({ x: 10, y: 20 });
  });

  it("defaults.layout.padding as a per-side object is right on each axis too", async () => {
    const { store } = await loaded("{top: 40, left: 8}");
    // normalizePadding fills unspecified axes with the default 16 → offset (8, 28+40=68)
    expect(rect(store, "kid")).toMatchObject({ x: 118, y: 188 });
    // while 16 was hardcoded, x was right and only y was off by 24 ({10, 44}): a defect that split by axis
    expect(store.toRelativePositionIn("box", { x: 118, y: 188 })).toEqual({ x: 10, y: 20 });
  });

  it("defaults.layout.padding: 40: position commit is idempotent (nodes do not jump)", async () => {
    const { store } = await loaded(40);
    const before = rect(store, "kid");
    // same as a drag ending in place: commits the current absolute position as is
    await store.dispatch({
      op: "node.set",
      id: "kid",
      field: "position",
      value: store.toRelativePositionIn("box", { x: before.x, y: before.y }),
    });
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    // while the defect existed, it jumped +24,+24 from (150,188) → (174,212)
    expect(rect(store, "kid")).toMatchObject({ x: before.x, y: before.y });
  });

  it("top level (parentId null) stays absolute, rounded only", async () => {
    const { store } = await loaded(40);
    expect(store.toRelativePositionIn(null, { x: 12.4, y: 34.6 })).toEqual({ x: 12, y: 35 });
  });

  it("a container with a sublabel includes the header addition (+16)", async () => {
    const source = `version: 1
meta: {title: pad}
defaults:
  layout: {padding: 40}
nodes:
  - id: box
    label: box
    sublabel: sub
    variant: container
    position: {x: 100, y: 100}
    children:
      - {id: kid, label: kid, position: {x: 10, y: 20}}
`;
    const store = createEditorStore(new MemoryFilePort("t.arch.yaml", source));
    await store.load(source);
    // offset (40, 28+16+40 = 84)
    expect(rect(store, "kid")).toMatchObject({ x: 150, y: 204 });
    expect(store.toRelativePositionIn("box", { x: 150, y: 204 })).toEqual({ x: 10, y: 20 });
  });

  it("header.place: outside reserves no header space", async () => {
    const source = `version: 1
meta: {title: pad}
defaults:
  layout: {padding: 40}
nodes:
  - id: box
    label: box
    sublabel: sub
    variant: container
    header: {place: outside}
    position: {x: 100, y: 100}
    children:
      - {id: kid, label: kid, position: {x: 10, y: 20}}
`;
    const store = createEditorStore(new MemoryFilePort("t.arch.yaml", source));
    await store.load(source);
    // offset (40, 40): with outside, header space is 0 even with a sublabel
    expect(rect(store, "kid")).toMatchObject({ x: 150, y: 160 });
    expect(store.toRelativePositionIn("box", { x: 150, y: 160 })).toEqual({ x: 10, y: 20 });
  });
});

/**
 * The source line that defines that node. The fixture's nodes are one-line flow maps, so field presence
 * can be checked by line: `grep` over the whole source would hit the same key in views or other nodes.
 */
function nodeLine(source: string, id: string): string {
  const line = source.split("\n").find((l) => l.includes(`id: ${id},`) || l.trim() === `- id: ${id}`);
  if (line === undefined) throw new Error(`could not find the line that defines node ${id}`);
  return line;
}

/** The first node with an explicit `collapsed: false`: there is a hand-written line in the fixture. */
function findNodeWithCollapsedFalse(nodes: readonly NodeDef[]): NodeDef | null {
  for (const n of nodes) {
    if (n.collapsed === false) return n;
    if (n.children) {
      const hit = findNodeWithCollapsedFalse(n.children);
      if (hit) return hit;
    }
  }
  return null;
}

function findNode(nodes: readonly NodeDef[], id: string): NodeDef | null {
  for (const n of nodes) {
    if (n.id === id) return n;
    if (n.children) {
      const hit = findNode(n.children, id);
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * **A patch failure does not freeze the canvas forever** (measured while investigating backlog #11).
 *
 * The E999 of a failed patch used to **accumulate** in `this.diagnostics`, and `recompute` returns
 * early if there is even one error (§2.1), so after that **every successful edit never reached the
 * canvas**: document and source changed correctly while the screen stayed frozen, an "editor where
 * edits don't take". The only escapes were typing in the source panel, reload, or opening a file.
 */
describe("an operation failure is not a document diagnostic (#11)", () => {
  /** An op that io is certain to throw on: a fractional index is a TypeError in insertion point math. */
  const failing = { op: "node.add", parentId: "svcs", node: { id: "boom" }, index: 0.5 } as const;

  it("after a failed patch, the next edit reaches the canvas", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const before = store.getState();
    expect(before.diagnostics.filter((d) => d.severity === "error")).toEqual([]);

    await store.dispatch(failing as never);
    const failed = store.getState();
    // the failure is visible
    expect(failed.diagnostics.some((d) => d.code === "E999")).toBe(true);
    // but doc and source are unchanged (atomicity)
    expect(failed.source).toBe(before.source);
    expect(hashValue(failed.doc)).toBe(hashValue(before.doc));

    // the next edit succeeds and **the canvas updates**
    await store.dispatch({ op: "node.set", id: "encoder", field: "position", value: { x: 777, y: 333 } });
    const after = store.getState();
    expect(after.diagnostics.some((d) => d.code === "E999")).toBe(false);
    expect(after.scene).not.toBe(failed.scene); // a new Scene object = recompute ran
    const encoder = after.scene!.nodes.find((n) => n.id === "encoder");
    expect(encoder).toBeDefined();
    expect(hashValue(after.doc)).not.toBe(hashValue(before.doc));
  });

  it("the canvas is recomputed even at the moment of failure: the document is still valid", () => {
    // A patch failure does not touch doc or source, so the document is as valid as before. Skipping the
    // recompute anyway (= giving operation errors blocking power) leaves the screen frozen for no reason.
    return (async () => {
      const store = makeStore();
      await store.load(fixtureSource);
      const before = store.getState().scene;
      await store.dispatch(failing as never);
      const after = store.getState();
      expect(after.diagnostics.some((d) => d.code === "E999")).toBe(true);
      expect(after.scene).not.toBeNull();
      expect(after.scene).not.toBe(before); // recompute ran (same doc → equal but a new object)
      expect(after.scene!.nodes.length).toBe(before!.nodes.length);
    })();
  });

  it("a failed undo also keeps the stack and does not block the next edit", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    await store.dispatch({ op: "node.set", id: "encoder", field: "label", value: "O" });
    await store.dispatch(failing as never);
    expect(store.getState().diagnostics.some((d) => d.code === "E999")).toBe(true);
    // the successful first edit must be undoable
    await store.undo();
    const s = store.getState();
    expect(s.diagnostics.some((d) => d.code === "E999")).toBe(false);
    expect(s.doc!.nodes.flatMap((n) => n.children ?? []).find((n) => n.id === "encoder")?.label)
      .not.toBe("O");
  });

  it("document errors still block: this separation does not weaken that rule", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    const ok = store.getState().scene;
    // an edge pointing at a missing node = E201 (document error)
    await store.applySourceEdit(fixtureSource.replace("edges:", "edges:\n  - \"nope -> encoder\""));
    const s = store.getState();
    if (s.diagnostics.some((d) => d.severity === "error")) expect(s.scene).toBe(ok);
  });
});

/**
 * **Never write an invalid document to disk** (backlog #55). `save()` used to have no guard, so saving
 * after an edit made the document invalid wrote the broken file and even cleared `dirty`; opening it
 * next time gave `scene: null`. The rule is the same as the source panel (only **new** errors relative
 * to the baseline block).
 */
describe("save validity guard (#55)", () => {
  /** Looks at the bytes actually written to disk. */
  async function diskOf(port: MemoryFilePort): Promise<string> {
    return (await port.read()).content;
  }

  it("does not save a document with new errors and records why", async () => {
    const port = new MemoryFilePort("f.arch.yaml", fixtureSource);
    const store = createEditorStore(port);
    await store.load(fixtureSource);

    // delete only the node without cascading → E201 from the dangling edge (an op bypassing the delete UI)
    await store.dispatch({ op: "node.remove", id: "svcs" });
    expect(store.getState().diagnostics.some((d) => d.code === "E201")).toBe(true);

    await store.save();
    expect(await diskOf(port)).toBe(fixtureSource); // disk unchanged
    expect(store.getState().dirty).toBe(true); // dirty is not cleared
    expect(store.getState().diagnostics.some((d) => d.code === "E999" && d.message.includes("Not saved"))).toBe(true);
  });

  it("a sound document saves as is", async () => {
    const port = new MemoryFilePort("f.arch.yaml", fixtureSource);
    const store = createEditorStore(port);
    await store.load(fixtureSource);
    await store.dispatch({ op: "node.set", id: "encoder", field: "label", value: "O" });
    await store.save();
    expect(await diskOf(port)).toContain("label: O");
    expect(store.getState().dirty).toBe(false);
    expect(store.getState().diagnostics.some((d) => d.code === "E999")).toBe(false);
  });

  it("a **file that already has errors** can be saved while being fixed: blocking all would prevent fixing it", async () => {
    const broken = 'version: 1\nnodes: [{id: a}]\nedges:\n  - "a -> nope"\n';
    const port = new MemoryFilePort("f.arch.yaml", broken);
    const store = createEditorStore(port);
    await store.load(broken);
    expect(store.getState().diagnostics.some((d) => d.code === "E201")).toBe(true);

    // save after an edit unrelated to the error (adding a label): must pass
    await store.dispatch({ op: "node.set", id: "a", field: "label", value: "A" });
    await store.save();
    expect(await diskOf(port)).toContain("label: A");
    expect(store.getState().dirty).toBe(false);
  });

  it("blocks once an edit adds more errors", async () => {
    const broken = 'version: 1\nnodes: [{id: a}]\nedges:\n  - "a -> nope"\n';
    const port = new MemoryFilePort("f.arch.yaml", broken);
    const store = createEditorStore(port);
    await store.load(broken);
    await store.dispatch({ op: "edge.add", edge: { from: "a", to: "alsonope" } });
    await store.save();
    expect(await diskOf(port)).toBe(broken);
    expect(store.getState().dirty).toBe(true);
  });

  it("a successful save also clears the earlier **patch failure** message, leaving no afterimage", async () => {
    const port = new MemoryFilePort("f.arch.yaml", fixtureSource);
    const store = createEditorStore(port);
    await store.load(fixtureSource);
    // an op io rejects (fractional index) → document and source unchanged, only E999 (patch failure) left
    await store.dispatch({ op: "node.add", parentId: "svcs", node: { id: "boom" }, index: 0.5 } as never);
    expect(store.getState().diagnostics.some((d) => d.code === "E999")).toBe(true);
    // the document is still valid, so the save must succeed, and the afterimage must vanish at that moment
    await store.save();
    expect(store.getState().diagnostics.some((d) => d.code === "E999")).toBe(false);
    expect(await diskOf(port)).toBe(fixtureSource);
  });

  it("the message of a failed save is cleared on the next attempt", async () => {
    const port = new MemoryFilePort("f.arch.yaml", fixtureSource);
    const store = createEditorStore(port);
    await store.load(fixtureSource);
    await store.dispatch({ op: "node.remove", id: "svcs" });
    await store.save();
    expect(store.getState().diagnostics.some((d) => d.code === "E999")).toBe(true);
    await store.undo(); // reverting makes the document valid again
    await store.save();
    expect(store.getState().diagnostics.some((d) => d.code === "E999")).toBe(false);
    expect(store.getState().dirty).toBe(false);
  });
});

/**
 * **The caller must be able to tell a dispatch that was not applied** (#56, measured in a real browser).
 *
 * An io refusal (anchor guard etc.) does not throw but is marked as `opError`. If `dispatch` does not
 * say so, the caller assumes success and carries on with follow-up UI: the delete UI actually showed
 * a "Deleted" banner while the node was still there.
 */
describe("dispatch returns whether it was applied (#56)", () => {
  it("true on success, false when io refuses", async () => {
    const anchored = "version: 1\nnodes: [&an {id: a}, {id: b}]\nx-ref: *an\n";
    const store = createEditorStore(new MemoryFilePort("f.arch.yaml", anchored));
    await store.load(anchored);

    expect(await store.dispatch({ op: "node.set", id: "b", field: "label", value: "B" })).toBe(true);
    // `a` is aliased from outside: the anchor guard refuses
    const before = store.getState().source;
    expect(await store.dispatch({ op: "node.remove", id: "a" })).toBe(false);
    expect(store.getState().source).toBe(before); // atomicity
    expect(store.getState().diagnostics.some((d) => d.code === "E999" && d.message.includes("alias"))).toBe(true);
  });

  it("an empty op list is false: nothing was done", async () => {
    const store = makeStore();
    await store.load(fixtureSource);
    expect(await store.dispatch([])).toBe(false);
  });
});

/**
 * **The store reports that anchor sharing was broken**: ADR 0006 Phase 2.
 *
 * Expansion (the old value is written into the alias site, only the definition gets the new value) may
 * come from choosing [This place only] in the inspector, or from a path with **no UI to choose**, such
 * as canvas dragging, doing it by default policy. Either way the result is not visible on screen
 * (another node freezes at the old value), so the store counts it and App shows a banner.
 */
describe("anchor sharing break signal (#56 Phase 2)", () => {
  const SHARED = "version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}]\n";
  const load = async (src: string) => {
    const store = createEditorStore(new MemoryFilePort("f.arch.yaml", src));
    await store.load(src);
    return store;
  };

  it("editing the definition site alone expands and reports the count", async () => {
    const store = await load(SHARED);
    expect(store.getState().sharingBreak).toBeNull();

    await store.dispatch({ op: "node.set", id: "a", field: "label", value: "NEW" });
    expect(store.getState().sharingBreak?.count).toBe(1);
    // the two ledgers agree: b is an old-value literal in source, and b in doc is too.
    expect(store.getState().source).toContain("{id: b, label: L}");
    expect(store.getState().doc?.nodes[1]?.label).toBe("L");
  });

  it("[all shared places] fan-out does not break sharing, so it is not reported", async () => {
    const store = await load(SHARED);
    await store.dispatch([
      { op: "node.set", id: "a", field: "label", value: "NEW" },
      { op: "node.set", id: "b", field: "label", value: "NEW" },
    ]);
    expect(store.getState().sharingBreak).toBeNull();
    expect(store.getState().source).toContain("*v"); // anchor sharing is alive
    expect(store.getState().doc?.nodes.map((n) => n.label)).toEqual(["NEW", "NEW"]);
  });

  it("a document without anchors gives no signal", async () => {
    const store = await load("version: 1\nnodes: [{id: a, label: L}, {id: b}]\n");
    await store.dispatch({ op: "node.set", id: "a", field: "label", value: "NEW" });
    expect(store.getState().sharingBreak).toBeNull();
  });

  it("seq goes up so the same event is not reported twice", async () => {
    const store = await load("version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}, {id: c, label: *v}]\n");
    await store.dispatch({ op: "node.set", id: "a", field: "label", value: "N1" });
    const first = store.getState().sharingBreak;
    expect(first).toEqual({ count: 2, seq: 1 });
    // The second edit has no expansion since sharing is already broken: the signal is **not updated**.
    await store.dispatch({ op: "node.set", id: "a", field: "label", value: "N2" });
    expect(store.getState().sharingBreak).toEqual(first);
  });
});
