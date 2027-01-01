/**
 * id rename planner (§1.5, `planRename`).
 *
 * The op existed and only the UI was missing, so what this file locks is **the check before
 * pressing**. `core` blocks collisions by throwing (`PatchError`), and a throw does not tell the user
 * what to fix.
 *
 * The last section runs through io to see **whether references really follow**. That is where the
 * value of this edit lies.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createEditorStore } from "../store/editorStore.js";
import { MemoryFilePort } from "@archflow/io";
import { describeRename, planRename } from "./renameNode.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolve(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loaded() {
  const store = createEditorStore(new MemoryFilePort("f.arch.yaml", fixture));
  await store.load(fixture);
  return store;
}

describe("planRename: decides before pressing", () => {
  it("a normal name is a single op", async () => {
    const store = await loaded();
    const plan = planRename({ model: store.getState().model, id: "nginx", newId: "web-proxy" });
    expect(plan).toEqual({ ok: true, ops: [{ op: "node.rename", id: "nginx", newId: "web-proxy" }], from: "nginx", to: "web-proxy" });
  });

  it("no op for the same name: common, since a mere blur commits", async () => {
    const store = await loaded();
    const plan = planRename({ model: store.getState().model, id: "nginx", newId: "nginx" });
    expect(plan.ok && plan.ops).toEqual([]);
    expect(plan.ok && describeRename(plan)).toBe("The id is unchanged");
  });

  it("strips surrounding whitespace: common on paste, and it violates R3", async () => {
    const store = await loaded();
    const plan = planRename({ model: store.getState().model, id: "nginx", newId: "  web-proxy  " });
    expect(plan.ok && plan.ops).toEqual([{ op: "node.rename", id: "nginx", newId: "web-proxy" }]);
    // Also a no-op when stripping whitespace gives the same name.
    const same = planRename({ model: store.getState().model, id: "nginx", newId: " nginx " });
    expect(same.ok && same.ops).toEqual([]);
  });

  it("**rejects R3 violations**: letting them through gives E105 after save", async () => {
    const store = await loaded();
    for (const bad of ["Web", "1web", "web proxy", "web.proxy", "", "Web", "a".repeat(65)]) {
      const plan = planRename({ model: store.getState().model, id: "nginx", newId: bad });
      expect(plan.ok, bad).toBe(false);
      if (!plan.ok) expect(plan.reason).toBe("pattern");
    }
  });

  it("64 characters pass and 65 are blocked: the R3 boundary", async () => {
    const store = await loaded();
    const ok = planRename({ model: store.getState().model, id: "nginx", newId: "a".repeat(64) });
    expect(ok.ok).toBe(true);
  });

  it("**rejects collisions**: states the reason before core throws", async () => {
    const store = await loaded();
    const plan = planRename({ model: store.getState().model, id: "nginx", newId: "rds" });
    expect(plan.ok).toBe(false);
    if (!plan.ok) {
      expect(plan.reason).toBe("collision");
      expect(plan.message).toContain("rds");
    }
  });

  it("a missing node or document is also reported in a sentence", async () => {
    const store = await loaded();
    const gone = planRename({ model: store.getState().model, id: "ghost", newId: "x" });
    expect(gone.ok).toBe(false);
    if (!gone.ok) expect(gone.reason).toBe("missing");
    const noDoc = planRename({ model: null, id: "nginx", newId: "x" });
    expect(noDoc.ok).toBe(false);
  });
});

describe("references follow when applied: the value of this edit", () => {
  it("edge strings and view lists point to the new id", async () => {
    const store = await loaded();
    const before = store.getState().source;
    expect(before).toContain("nginx");

    const plan = planRename({ model: store.getState().model, id: "nginx", newId: "web-proxy" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    await store.dispatch(plan.ops);

    const after = store.getState();
    expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(after.model!.nodes.has("web-proxy")).toBe(true);
    expect(after.model!.nodes.has("nginx")).toBe(false);

    // All 3 edge string lines point to the new name (reference rewrite in io `renameNode`).
    expect(after.source).toContain('"web-proxy -> svcs');
    expect(after.source).toContain('"web-proxy -> signin');
    expect(after.source).toContain('"web-proxy -> encoder');
    expect(after.source).not.toContain('"nginx ->');
    expect(after.model!.edges.filter((e) => e.from === "web-proxy")).toHaveLength(3);

    /**
     * **The label is not touched.** The fixture writes `label: nginx`, the same string as the id, but
     * rename edits references, not the display name: the human-readable name belongs to the user.
     * (This assertion was first written as "the old name disappears from the document" and a test refuted
     * it.)
     */
    expect(after.source).toContain("label: nginx");
    expect(after.model!.nodes.get("web-proxy")!.def.label).toBe("nginx");
  });

  it("undo restores the old name", async () => {
    const store = await loaded();
    const before = store.getState().source;
    const plan = planRename({ model: store.getState().model, id: "nginx", newId: "web-proxy" });
    if (!plan.ok) return;
    await store.dispatch(plan.ops);
    await store.undo();
    expect(store.getState().source).toBe(before);
  });
});
