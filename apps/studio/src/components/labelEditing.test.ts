/**
 * Label inline editing policy: #66.
 *
 * The key point is that **eligibility differs by entry path** (§3.1 double-click = leaves only, §9.1 `F2`
 * = all). Mashing them into one predicate makes double-clicking a container override R24 (entering the
 * context).
 */
import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve as resolvePath } from "node:path";
import type { ResolvedModel, Scene } from "@archflow/core";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore, type EditorStore } from "../store/editorStore.js";
import { describeLabelCommit, labelEditScope, planLabelCommit, type LabelEditEntry } from "./labelEditing.js";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

let store: EditorStore;
let model: ResolvedModel;
let scene: Scene;

beforeAll(async () => {
  store = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
  await store.load(FIXTURE);
  await store.setActiveView(null);
  model = store.getState().model!;
  scene = store.getState().scene!;
});

const scopeOf = (nodeId: string, entry: LabelEditEntry) => labelEditScope({ model, scene, nodeId, entry });

describe("labelEditScope: eligibility differs by path", () => {
  it("a leaf is editable through all four paths", () => {
    for (const entry of ["dblclick", "enter", "f2", "group"] as const) {
      const r = scopeOf("nginx", entry);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.initial).toBe("nginx");
    }
  });

  it("**a container is not edited by double-click or Enter**: R24 and §3.3 own that gesture", () => {
    for (const entry of ["dblclick", "enter"] as const) {
      const r = scopeOf("svcs", entry);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.reason).toBe("container");
        expect(r.message).toContain("F2");
      }
    }
  });

  it("a container is editable with F2, which §9.1 assigns without conditions", () => {
    const r = scopeOf("svcs", "f2");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.initial).toBe("Services (signed-in session)");
  });

  it("the container made by Mod+G is immediately editable too (§4.2:587)", () => {
    expect(scopeOf("svcs", "group").ok).toBe(true);
  });

  it("a node without a label starts as an empty string, with the placeholder showing the id", () => {
    // `channels` has no label in the fixture (`{id: channels, variant: service}`).
    const r = scopeOf("channels", "dblclick");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.initial).toBe("");
  });

  it("rejects a missing node or missing document", () => {
    const a = scopeOf("nope", "f2");
    expect(a.ok).toBe(false);
    if (!a.ok) expect(a.reason).toBe("notfound");
    const b = labelEditScope({ model: null, scene, nodeId: "nginx", entry: "f2" });
    expect(b.ok).toBe(false);
    if (!b.ok) expect(b.reason).toBe("nomodel");
  });

  it("rejects a node not on screen, as there is no rect to place the edit box on", async () => {
    const s2 = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
    await s2.load(FIXTURE);
    await s2.setActiveView(null);
    await s2.toggleSessionCollapse("svcs"); // The children disappear from the screen
    const r = labelEditScope({
      model: s2.getState().model,
      scene: s2.getState().scene,
      nodeId: "channels",
      entry: "f2",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("hidden");
  });
});

describe("planLabelCommit: the same value rules as the inspector", () => {
  it("emits no op for an equal value, so there is no empty undo entry", () => {
    expect(planLabelCommit({ model, nodeId: "nginx", next: "nginx" })).toEqual([]);
  });

  it("a difference in whitespace only is equal too: compared after trim", () => {
    expect(planLabelCommit({ model, nodeId: "nginx", next: "  nginx  " })).toEqual([]);
  });

  it("a change is one node.set", () => {
    expect(planLabelCommit({ model, nodeId: "nginx", next: "NGINX!" })).toEqual([
      { op: "node.set", id: "nginx", field: "label", value: "NGINX!" },
    ]);
  });

  it("**an empty string deletes the field**: clearing a label shows the id (01-schema §85)", () => {
    expect(planLabelCommit({ model, nodeId: "nginx", next: "" })).toEqual([
      { op: "node.set", id: "nginx", field: "label", value: undefined },
    ]);
  });

  it("committing an empty value to a label-less node emits no op, as there is nothing to delete", () => {
    expect(planLabelCommit({ model, nodeId: "channels", next: "   " })).toEqual([]);
  });

  it("giving a value to a label-less node creates the field", () => {
    expect(planLabelCommit({ model, nodeId: "channels", next: "Live TV" })).toEqual([
      { op: "node.set", id: "channels", field: "label", value: "Live TV" },
    ]);
  });

  it("does not throw without a document", () => {
    expect(() => planLabelCommit({ model: null, nodeId: "nginx", next: "x" })).not.toThrow();
  });
});

describe("planLabelCommit: the document really changes through the store", () => {
  it("after commit, the document and the screen show the same label", async () => {
    const s2 = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
    await s2.load(FIXTURE);
    await s2.setActiveView(null);
    const ops = planLabelCommit({ model: s2.getState().model, nodeId: "nginx", next: "Reverse proxy" });
    expect(await s2.dispatch(ops)).toBe(true);
    expect(s2.getState().model!.nodes.get("nginx")!.def.label).toBe("Reverse proxy");
    expect(s2.getState().scene!.nodes.find((n) => n.id === "nginx")!.label).toBe("Reverse proxy");
    expect(s2.getState().source).toContain("Reverse proxy");
  });

  it("clearing a label removes the key from the source and the screen shows the id", async () => {
    const s2 = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
    await s2.load(FIXTURE);
    await s2.setActiveView(null);
    const before = s2.getState().source;
    expect(before).toContain("label: nginx");
    const ops = planLabelCommit({ model: s2.getState().model, nodeId: "nginx", next: "" });
    expect(await s2.dispatch(ops)).toBe(true);
    expect(s2.getState().source).not.toContain("label: nginx");
    // The scene label is the result of default injection, so the id comes through.
    expect(s2.getState().scene!.nodes.find((n) => n.id === "nginx")!.label).toBe("nginx");
  });

  it("undo restores the source down to the bytes", async () => {
    const s2 = createEditorStore(new MemoryFilePort("t.arch.yaml", FIXTURE));
    await s2.load(FIXTURE);
    await s2.setActiveView(null);
    const before = s2.getState().source;
    await s2.dispatch(planLabelCommit({ model: s2.getState().model, nodeId: "nginx", next: "X" }));
    await s2.undo();
    expect(s2.getState().source).toBe(before);
  });
});

describe("describeLabelCommit", () => {
  it("tells deletion and change apart", () => {
    expect(describeLabelCommit("nginx", "")).toContain("Cleared the label");
    expect(describeLabelCommit("nginx", "  ")).toContain("the id is shown");
    expect(describeLabelCommit("nginx", "New name")).toContain('"New name"');
  });
});
