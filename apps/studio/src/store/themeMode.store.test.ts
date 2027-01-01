import { describe, expect, it } from "vitest";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore } from "./editorStore.js";

const SOURCE = `version: 1
# kept
nodes:
  - id: api
    label: API
`;

const open = async () => {
  const store = createEditorStore(new MemoryFilePort("a.arch.yaml", SOURCE));
  await store.load(SOURCE);
  return store;
};

describe("setThemeMode", () => {
  it("writes the mode, recolors the scene, and is one undo entry", async () => {
    const store = await open();
    expect(await store.setThemeMode("dark")).toBe(true);
    expect(store.getState().source).toBe(`${SOURCE}theme:\n  mode: dark\n`);
    expect(store.getState().scene!.theme.mode).toBe("dark");
    expect(store.getState().rf!.nodes[0]!.data.theme.mode).toBe("dark");
    await store.undo();
    expect(store.getState().source).toBe(SOURCE);
    expect(store.getState().scene!.theme.mode).toBe("light");
    await store.redo();
    expect(store.getState().scene!.theme.mode).toBe("dark");
  });

  it("does not merge with the source typing around it", async () => {
    const store = await open();
    await store.setThemeMode("dark");
    await store.setThemeMode("light");
    expect(store.getState().source).toBe(SOURCE);
    await store.applySourceEdit(`${SOURCE}# more\n`);
    await store.undo();
    expect(store.getState().source).toBe(SOURCE);
    await store.undo();
    expect(store.getState().scene!.theme.mode).toBe("dark");
  });
});
