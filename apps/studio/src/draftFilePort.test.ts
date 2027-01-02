import { describe, expect, it } from "vitest";
import { MemoryFilePort } from "@archflow/io";
import { DraftFilePort } from "./draftFilePort.js";
import { createEditorStore } from "./store/editorStore.js";

const SOURCE = "version: 1\nnodes:\n  - {id: a, label: A}\n";
const EDITED = SOURCE.replace("label: A", "label: B");

async function editedStore(port: DraftFilePort) {
  const store = createEditorStore(port);
  await store.load(SOURCE);
  await store.dispatch([{ op: "node.set", id: "a", field: "label", value: "B" }]);
  expect(store.getState().dirty).toBe(true);
  return store;
}

describe("DraftFilePort", () => {
  it("asks for a file on the first save only, and is that file afterwards", async () => {
    const file = new MemoryFilePort("mine.arch.yaml");
    const asked: string[] = [];
    const port = new DraftFilePort("example.arch.yaml", SOURCE, async (name) => {
      asked.push(name);
      return file;
    });
    const store = await editedStore(port);
    expect(port.hasFile).toBe(false);

    await store.save();
    await store.save();

    expect(asked).toEqual(["example.arch.yaml"]);
    expect((await file.read()).content).toBe(EDITED);
    expect(port.hasFile).toBe(true);
    expect(store.getState()).toMatchObject({ dirty: false, fileName: "mine.arch.yaml", canUndo: true });
  });

  it("stays unsaved when the person cancels, and asks again", async () => {
    let asked = 0;
    const port = new DraftFilePort("example.arch.yaml", SOURCE, async () => {
      asked++;
      throw new DOMException("cancelled", "AbortError");
    });
    const store = await editedStore(port);

    await expect(store.save()).rejects.toThrow("cancelled");
    expect(store.getState()).toMatchObject({ dirty: true, fileName: "example.arch.yaml" });
    await expect(store.save()).rejects.toThrow("cancelled");
    expect(asked).toBe(2);
  });

  it("asks again when the chosen file could not be written", async () => {
    const broken = new MemoryFilePort("broken.arch.yaml");
    broken.write = async () => {
      throw new Error("disk failure");
    };
    const port = new DraftFilePort("example.arch.yaml", SOURCE, async () => broken);
    const store = await editedStore(port);

    await expect(store.save()).rejects.toThrow("disk failure");
    expect(port.hasFile).toBe(false);
    expect(store.getState()).toMatchObject({ dirty: true, fileName: "example.arch.yaml" });
  });

  it("hands over a copy on every save where the browser has no files", async () => {
    const copies: string[] = [];
    const port = new DraftFilePort("example.arch.yaml", SOURCE, async (_name, content) => {
      copies.push(content);
      return null;
    });
    const store = await editedStore(port);

    await store.save();
    await store.save();

    expect(copies).toEqual([EDITED, EDITED]);
    expect(port.hasFile).toBe(false);
    expect(store.getState().dirty).toBe(false);
  });
});
