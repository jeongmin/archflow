import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore } from "./store/editorStore.js";
import { buildCommands, type CommandActions, type CommandEnv } from "./commands.js";
import { COMMAND_GROUPS } from "./commandPalette.js";
import { DEFAULT_SETTINGS } from "./settings.js";
import type { SelectionTarget } from "./selectionVisibility.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureSource = readFileSync(resolvePath(here, "../../../fixtures/platform.arch.yaml"), "utf-8");

/** Fake actions that record calls: every method leaves `[name, ...args]`. */
function recorder(): { act: CommandActions; calls: unknown[][] } {
  const calls: unknown[][] = [];
  const act = new Proxy({} as CommandActions, {
    get: (_t, name) => (...args: unknown[]) => void calls.push([name, ...args]),
  });
  return { act, calls };
}

async function envFor(selection: readonly SelectionTarget[], extra: Partial<CommandEnv> = {}) {
  const store = createEditorStore(new MemoryFilePort("platform.arch.yaml", fixtureSource));
  await store.load(fixtureSource);
  await store.setActiveView(null);
  const s = store.getState();
  const { act, calls } = recorder();
  const env: CommandEnv = {
    model: s.model,
    scene: s.scene,
    selection,
    canUndo: false,
    canRedo: false,
    canOpenFile: true,
    othersMode: "dim",
    hiddenCount: 0,
    panels: { palette: true, inspector: true, source: false, diagnostics: false },
    settings: DEFAULT_SETTINGS,
    theme: "system",
    act,
    ...extra,
  };
  return { cmds: buildCommands(env), calls };
}
const node = (id: string): SelectionTarget => ({ kind: "node", id });

describe("buildCommands", () => {
  it("offers the colors of the diagram, marking those of the document", async () => {
    const { cmds, calls } = await envFor([], { theme: "dark" });
    const diagram = cmds.filter((c) => c.id.startsWith("diagram."));
    expect(diagram.map((c) => [c.id, c.state])).toEqual([["diagram.light", "Current"], ["diagram.dark", undefined]]);
    diagram[1]!.run();
    expect(calls).toEqual([["setDiagramMode", "dark"]]);
  });

  it("has no duplicate ids, and every group is one of the §6 groups", async () => {
    const { cmds } = await envFor([]);
    expect(new Set(cmds.map((c) => c.id)).size).toBe(cmds.length);
    for (const c of cmds) expect(COMMAND_GROUPS).toContain(c.group);
  });

  it("lists no missing features: only what works is advertised", async () => {
    const { cmds } = await envFor([]);
    const titles = cmds.map((c) => c.title).join("\n");
    for (const absent of ["Save as", "Recent files", "PNG", "PDF", "Auto layout", "Focus", "New view", "Filter bar", "Onboarding"]) {
      expect(titles).not.toContain(absent);
    }
  });

  it("blocks commands that need a selection, with a reason, when nothing is selected", async () => {
    const { cmds } = await envFor([]);
    const by = (id: string) => cmds.find((c) => c.id === id)!;
    expect(by("edit.delete").disabled).toBe("Select something to delete first");
    expect(by("edit.duplicate").disabled).toBe("Select a node first");
    expect(by("align.left").disabled).not.toBeNull();
    expect(by("edit.undo").disabled).toBe("Nothing to undo");
    expect(by("hide.clear").disabled).toBe("No hidden nodes");
    // Commands unrelated to selection stay open.
    expect(by("file.save").disabled).toBeNull();
    expect(by("collapse.all").disabled).toBeNull();
    expect(by("camera.fit").disabled).toBeNull();
  });

  it("uses the same alignment check as the toolbar: two free nodes with the same parent enable it", async () => {
    const { cmds } = await envFor([node("user"), node("waf")]);
    expect(cmds.find((c) => c.id === "align.left")!.disabled).toBeNull();
    // Children inside a row container cannot use positions: the toolbar blocks with the same message.
    const inRow = await envFor([node("channels"), node("wishlist")]);
    expect(inRow.cmds.find((c) => c.id === "align.left")!.disabled).not.toBeNull();
  });

  it("gives even spacing an argument step and pre-fills the suggested gap", async () => {
    const { cmds, calls } = await envFor([node("user"), node("waf")]);
    const h = cmds.find((c) => c.id === "spacing.h")!;
    expect(h.disabled).toBeNull();
    expect(h.arg?.initial).toMatch(/^\d+$/);
    expect(h.arg?.parse("24")).toEqual({ ok: true, value: 24 });
    expect(h.arg?.parse("24px")).toEqual({ ok: true, value: 24 });
    expect(h.arg?.parse("-3").ok).toBe(false);
    expect(h.arg?.parse("abc").ok).toBe(false);
    h.run(24);
    expect(calls).toEqual([["evenSpacing", "h", 24]]);
  });

  it("attaches state to the row", async () => {
    const { cmds } = await envFor([], { othersMode: "hide", hiddenCount: 3, theme: "dark" });
    const by = (id: string) => cmds.find((c) => c.id === id)!;
    expect(by("view.others").state).toBe("Hide");
    expect(by("hide.clear").state).toBe("3 hidden");
    expect(by("theme.dark").state).toBe("Current");
    expect(by("theme.light").state).toBeUndefined();
    expect(by("panel.source").state).toBe("off");
    expect(by("settings.snap").state).toBe("8px");
  });

  it("enables collapse and ungroup for a single container, with a title that follows the current state", async () => {
    const { cmds, calls } = await envFor([node("svcs")]);
    const toggle = cmds.find((c) => c.id === "collapse.toggle")!;
    expect(toggle).toMatchObject({ title: "Collapse selection", disabled: null });
    expect(cmds.find((c) => c.id === "group.ungroup")!.disabled).toBeNull();
    toggle.run();
    expect(calls).toEqual([["toggleCollapse", "svcs"]]);
  });

  it("blocks collapse and ungroup for a single leaf, and enables select parent", async () => {
    const { cmds, calls } = await envFor([node("encoder")]);
    const by = (id: string) => cmds.find((c) => c.id === id)!;
    expect(by("collapse.toggle").disabled).toBe("Select a node that has children");
    expect(by("group.ungroup").disabled).toBe("Select a node that has children");
    by("select.parent").run();
    expect(calls).toEqual([["selectParent", "encoder-host"]]);
  });

  it("blocks select parent for a top-level node", async () => {
    const { cmds } = await envFor([node("user")]);
    expect(cmds.find((c) => c.id === "select.parent")!.disabled).toBe("Already at the top level");
  });

  it("passes the computed targets straight through for select all connected nodes", async () => {
    const { cmds, calls } = await envFor([node("user")]);
    cmds.find((c) => c.id === "select.connected")!.run();
    expect(calls).toEqual([["selectTargets", [node("user"), node("waf")]]]);
  });

  it("switches the palette mode for view switching and go to node", async () => {
    const { cmds, calls } = await envFor([]);
    cmds.find((c) => c.id === "view.switch")!.run();
    cmds.find((c) => c.id === "node.goto")!.run();
    expect(calls).toEqual([["switchMode", ":"], ["switchMode", "@"]]);
  });

  it("blocks opening files without the API", async () => {
    const { cmds } = await envFor([], { canOpenFile: false });
    expect(cmds.find((c) => c.id === "file.open")!.disabled).toMatch(/cannot open files/);
  });
});
