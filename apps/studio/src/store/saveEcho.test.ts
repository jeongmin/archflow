/**
 * Save and file watch running together: 03-ux §2.3 (ignore echoes), §7.2 (autosave), R32.
 *
 * Everything here is a path that **silently loses edits**. With autosave on, saving happens every 2
 * seconds, so races that were rare when a person pressed `Mod+S` become routine.
 */
import { describe, expect, it } from "vitest";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore, type EditorStore } from "./editorStore.js";

const SRC = "version: 1\nnodes:\n  - {id: a}\n  - {id: b}\n";
const label = (id: string, value: string) => ({ op: "node.set", id, field: "label", value }) as const;

async function open(raw = SRC): Promise<{ store: EditorStore; port: MemoryFilePort; disk(): Promise<string> }> {
  const port = new MemoryFilePort("t.arch.yaml", raw);
  const store = createEditorStore(port);
  await store.load(raw);
  return { store, port, disk: async () => (await port.read()).content };
}

/** A port whose writes are finished by hand: creates the time **while** a save is in progress. */
function holdWrites(port: MemoryFilePort): { release(): void; pending(): number } {
  const write = port.write.bind(port);
  const gates: (() => void)[] = [];
  port.write = (content) => new Promise<void>((go) => gates.push(go)).then(() => write(content));
  return { release: () => gates.shift()!(), pending: () => gates.length };
}
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe("§2.3 ignore echoes", () => {
  it("history and redo stay as they are when my own saved content returns through the watch", async () => {
    for (const raw of [SRC, SRC.replace(/\n/g, "\r\n")]) {
      const { store, disk } = await open(raw);
      await store.dispatch(label("a", "A"));
      await store.dispatch(label("b", "B"));
      await store.undo();
      await store.save();
      await store.externalChange(await disk());
      expect(store.getState().canRedo).toBe(true);
      await store.undo(); // my edit is undone, not a reload
      expect(store.getState().conflict).toBeNull();
      expect(store.getState().source).toBe(SRC);
    }
  });

  it("an echo arriving after further edits since the save is not a conflict", async () => {
    const { store, disk } = await open();
    await store.dispatch(label("a", "A"));
    await store.save();
    await store.dispatch(label("b", "B"));
    await store.externalChange(await disk());
    expect(store.getState().conflict).toBeNull();
    expect(store.getState().source).toContain("label: B");
  });

  it("content whose write failed is not on disk, so the same content from outside is accepted", async () => {
    const { store, port } = await open();
    await store.dispatch(label("a", "A"));
    const mine = store.getState().source;
    port.write = () => Promise.reject(new Error("disk failure"));
    await expect(store.save()).rejects.toThrow("disk failure");
    expect(store.getState().dirty).toBe(true);
    await store.externalChange(mine);
    expect(store.getState().conflict).not.toBeNull();
  });
});

describe("edits during a save", () => {
  it("edits made during the write do not count as saved", async () => {
    const { store, port, disk } = await open();
    const gate = holdWrites(port);
    await store.dispatch(label("a", "A"));
    const saving = store.save();
    await tick();
    await store.dispatch(label("b", "B"));
    gate.release();
    await saving;
    expect(await disk()).not.toContain("label: B");
    expect(store.getState().dirty).toBe(true);
  });

  it("overlapping saves write in order, so the last content stays on disk", async () => {
    const { store, port, disk } = await open();
    const gate = holdWrites(port);
    await store.dispatch(label("a", "A"));
    const first = store.save();
    await tick();
    await store.dispatch(label("b", "B"));
    const second = store.save();
    await tick();
    expect(gate.pending()).toBe(1); // the second waits for the first
    gate.release();
    await first;
    await tick();
    gate.release();
    await second;
    expect(await disk()).toBe(store.getState().source);
    expect(store.getState().dirty).toBe(false);
  });
});

describe("autoSave (§7.2)", () => {
  it("writes if dirty, otherwise does nothing", async () => {
    const { store, disk } = await open();
    expect(store.getState().autoSaveReady).toBe(false);
    expect(await store.autoSave()).toBe("skipped");
    await store.dispatch(label("a", "A"));
    expect(store.getState().autoSaveReady).toBe(true);
    expect(await store.autoSave()).toBe("saved");
    expect(await disk()).toContain("label: A");
  });

  it("does not overwrite an external change the watch has not seen yet but turns it into a conflict", async () => {
    const { store, port, disk } = await open();
    await store.dispatch(label("a", "A"));
    const agent = SRC.replace("{id: b}", "{id: b, label: Agent}");
    port.externalWrite(agent);
    expect(await store.autoSave()).toBe("external");
    expect(await disk()).toBe(agent);
    expect(store.getState().conflict).not.toBeNull();
    expect(store.getState().autoSaveReady).toBe(false); // paused while the banner is up
    expect(await store.autoSave()).toBe("skipped");

    await store.resolveConflict("mine"); // resumes once the user decides
    expect(await store.autoSave()).toBe("saved");
    expect(await disk()).toContain("label: A");
  });

  it("R32: undoing a reload pauses it, and choosing to keep my changes resumes it", async () => {
    const { store, port } = await open();
    const agent = SRC.replace("{id: b}", "{id: b, label: Agent}");
    port.externalWrite(agent);
    await store.externalChange(agent);
    await store.undo();
    expect(store.getState().autoSaveSuspended).toBe(true);
    expect(await store.autoSave()).toBe("skipped");
    await store.resolveConflict("mine");
    expect(store.getState().autoSaveSuspended).toBe(false);
    expect(await store.autoSave()).toBe("saved");
  });

  it("does not write while the source panel has an uncommitted candidate: dirty would not clear and it would repeat forever", async () => {
    const { store } = await open();
    store.setEditingCandidate(true);
    expect(store.getState().dirty).toBe(true);
    expect(store.getState().autoSaveReady).toBe(false);
  });

  it("does not write when the document has new errors (same rule as #55)", async () => {
    const { store, disk } = await open(`${SRC}edges:\n  - "a -> b"\n`);
    const before = await disk();
    await store.dispatch({ op: "node.remove", id: "b" });
    expect(await store.autoSave()).toBe("refused");
    expect(await disk()).toBe(before);
  });
});

describe("R32 merge positions only", () => {
  it("the merge result is not on disk yet: shows as unsaved, and saving keeps the positions", async () => {
    const { store, port, disk } = await open();
    await store.dispatch({ op: "node.set", id: "a", field: "position", value: { x: 40, y: 40 } });
    const agent = SRC.replace("{id: b}", "{id: b, label: Agent}");
    port.externalWrite(agent);
    await store.externalChange(agent);
    await store.resolveConflict("coords");
    expect(store.getState().dirty).toBe(true);
    await store.undo();
    await store.redo();
    expect(store.getState().dirty).toBe(true);
    expect(await store.autoSave()).toBe("saved");
    expect(await disk()).toContain("Agent");
    expect(await disk()).toContain("x: 40");
  });
});
