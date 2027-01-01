/**
 * **patch undo returns to the bytes from just before the edit**: backlog #74.
 *
 * Inverse ops carry only values and do not know notation, quoting or key position. The three measured
 * losses are pinned directly here (six existing tests had locked that loss in with `not.toBe`, and #74
 * flipped them):
 *
 * | Measured | Old loss |
 * |---|---|
 * | delete → undo `position: [280, 20]` | `{x: 280, y: 20}` (collection notation) |
 * | delete → undo `sublabel: Reverse proxy` | `"Reverse proxy"` (plain → quoted) |
 * | delete → undo `layout` | not the original place but the §10.2 canonical place |
 *
 * All three have the same meaning and 0 diagnostics, so **the goldens were silent**: this file, which
 * compares `source` directly, is the only oracle.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve as resolvePath } from "node:path";
import { hashValue, type DocPatchOp } from "@archflow/core";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore, type EditorStore } from "./editorStore.js";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function loaded(src = FIXTURE): Promise<EditorStore> {
  const store = createEditorStore(new MemoryFilePort("t.arch.yaml", src));
  await store.load(src);
  await store.setActiveView(null);
  return store;
}

/** Is the edit → undo round trip byte-identical? Also checks that the edit actually changed the source. */
async function roundTrip(store: EditorStore, ops: DocPatchOp[]): Promise<{ same: boolean; changed: boolean }> {
  const before = store.getState().source;
  const applied = await store.dispatch(ops);
  expect(applied).toBe(true);
  const changed = store.getState().source !== before;
  await store.undo();
  return { same: store.getState().source === before, changed };
}

describe("all three #74 losses are closed", () => {
  it("collection notation: deleting and undoing `position: [280, 20]` keeps the short notation", async () => {
    const s = await loaded();
    expect(s.getState().source).toContain("position: [280, 20]");
    const r = await roundTrip(s, [{ op: "node.set", id: "nginx", field: "position", value: undefined }]);
    expect(r.changed).toBe(true);
    expect(r.same).toBe(true);
    expect(s.getState().source).toContain("position: [280, 20]");
    expect(s.getState().source).not.toContain("{x: 280, y: 20}");
  });

  it("scalar quoting: a Korean value written plain is not quoted when it comes back", async () => {
    const s = await loaded();
    expect(s.getState().source).toContain("sublabel: Reverse proxy");
    const r = await roundTrip(s, [{ op: "node.set", id: "nginx", field: "sublabel", value: undefined }]);
    expect(r.changed).toBe(true);
    expect(r.same).toBe(true);
    expect(s.getState().source).not.toContain('"Reverse proxy"');
  });

  it("key position: `layout` returns to its **original place**, not the §10.2 canonical one", async () => {
    const s = await loaded();
    // The fixture hand-writes `layout` **before** `tags` (canonical order is the opposite).
    const before = s.getState().source;
    const layoutAt = before.indexOf("layout: {mode: row");
    const tagsAt = before.indexOf("tags: [svc]");
    expect(layoutAt).toBeLessThan(tagsAt);

    const r = await roundTrip(s, [{ op: "node.set", id: "svcs", field: "layout", value: undefined }]);
    expect(r.changed).toBe(true);
    expect(r.same).toBe(true);
    const after = s.getState().source;
    expect(after.indexOf("layout: {mode: row")).toBeLessThan(after.indexOf("tags: [svc]"));
  });

  it("deleting `tags` behaves the same", async () => {
    const s = await loaded();
    const r = await roundTrip(s, [{ op: "node.set", id: "svcs", field: "tags", value: undefined }]);
    expect(r.changed).toBe(true);
    expect(r.same).toBe(true);
  });
});

describe("#74 one op array = one undo (R35), down to the bytes", () => {
  it("deleting several fields in one array and undoing once gives the original text", async () => {
    const s = await loaded();
    const r = await roundTrip(s, [
      { op: "node.set", id: "nginx", field: "position", value: undefined },
      { op: "node.set", id: "nginx", field: "sublabel", value: undefined },
      { op: "node.set", id: "svcs", field: "layout", value: undefined },
    ]);
    expect(r.changed).toBe(true);
    expect(r.same).toBe(true);
  });

  it("deleting and undoing a node subtree also gives the original text", async () => {
    const s = await loaded();
    const r = await roundTrip(s, [
      { op: "edge.remove", id: "signin->svcs~0" },
      { op: "edge.remove", id: "nginx->svcs~0" },
      { op: "edge.remove", id: "svcs->signin~0" },
      { op: "edge.remove", id: "svcs->rds~0" },
      { op: "edge.remove", id: "svcs->apigw~0" },
      { op: "node.remove", id: "svcs" },
    ]);
    expect(r.changed).toBe(true);
    expect(r.same).toBe(true);
  });
});

describe("#74 undo/redo round trips are stable", () => {
  it("undo → redo → undo alternates between the two byte strings", async () => {
    const s = await loaded();
    const before = s.getState().source;
    await s.dispatch([{ op: "node.set", id: "nginx", field: "position", value: undefined }]);
    const edited = s.getState().source;
    expect(edited).not.toBe(before);

    await s.undo();
    expect(s.getState().source).toBe(before);
    await s.redo();
    expect(s.getState().source).toBe(edited); // same op on the same text → same result
    await s.undo();
    expect(s.getState().source).toBe(before);
  });

  it("undoing several steps in a row yields each step's bytes", async () => {
    const s = await loaded();
    const s0 = s.getState().source;
    await s.dispatch([{ op: "node.set", id: "nginx", field: "label", value: "A" }]);
    const s1 = s.getState().source;
    await s.dispatch([{ op: "node.set", id: "nginx", field: "position", value: undefined }]);
    const s2 = s.getState().source;
    expect(new Set([s0, s1, s2]).size).toBe(3);

    await s.undo();
    expect(s.getState().source).toBe(s1);
    await s.undo();
    expect(s.getState().source).toBe(s0);
  });

  it("dirty comes back too: after undoing, the state is saved", async () => {
    const s = await loaded();
    expect(s.getState().dirty).toBe(false);
    await s.dispatch([{ op: "node.set", id: "nginx", field: "label", value: "A" }]);
    expect(s.getState().dirty).toBe(true);
    await s.undo();
    expect(s.getState().dirty).toBe(false);
  });
});

describe("what #74 also closed: anchors come back", () => {
  /**
   * ADR 0006: editing an anchored value makes io **expand the alias sites into literals** (the default
   * policy). Inverse ops know only values, so they could not revert that expansion: `*v` stayed frozen as
   * a literal. A source snapshot reverts the text, so **even the alias notation** comes back.
   */
  const ANCHORED = [
    "version: 1",
    "nodes:",
    "  - {id: a, label: A, size: &sz {w: 200, h: 100}}",
    "  - {id: b, label: B, size: *sz}",
    "",
  ].join("\n");

  it("an expanded alias returns to `*sz` on undo", async () => {
    const s = await loaded(ANCHORED);
    const before = s.getState().source;
    expect(before).toContain("*sz");

    await s.dispatch([{ op: "node.set", id: "a", field: "size", value: { w: 300, h: 100 } }]);
    // expansion happened: `b`'s `*sz` froze into a literal (or the anchor disappeared).
    expect(s.getState().source).not.toBe(before);

    await s.undo();
    expect(s.getState().source).toBe(before);
    expect(s.getState().source).toContain("*sz");
  });

  it("undo **does not report** the anchor sharing break **again**", async () => {
    const s = await loaded(ANCHORED);
    await s.dispatch([{ op: "node.set", id: "a", field: "size", value: { w: 300, h: 100 } }]);
    const seqAfterEdit = s.getState().sharingBreak?.seq ?? 0;
    await s.undo();
    // Undo is not an edit that breaks sharing: reporting the same event twice would make the banner lie.
    expect(s.getState().sharingBreak?.seq ?? 0).toBe(seqAfterEdit);
  });
});

describe("#74 meaning is restored as well, not just the bytes", () => {
  it("the doc hash equals the one before the edit", async () => {
    const s = await loaded();
    const before = hashValue(s.getState().doc);
    await s.dispatch([{ op: "node.set", id: "svcs", field: "layout", value: undefined }]);
    expect(hashValue(s.getState().doc)).not.toBe(before);
    await s.undo();
    expect(hashValue(s.getState().doc)).toBe(before);
  });

  it("0 diagnostics after undo: doc is rederived from text, so they cannot diverge", async () => {
    const s = await loaded();
    await s.dispatch([{ op: "node.set", id: "nginx", field: "position", value: undefined }]);
    await s.undo();
    expect(s.getState().diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(s.getState().scene).not.toBeNull();
  });
});
