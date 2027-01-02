/**
 * The editor, `archflow export` and MCP `diagram_render` show the same picture of a document with a
 * `default: true` view. Each picks the view itself, so this compares what comes out of them.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { toSvg } from "@archflow/export";
import { MemoryFilePort } from "@archflow/io";
import { render } from "../packages/cli/src/index.js";
import { diagramRender } from "../packages/mcp/src/tools.js";
import { createEditorStore } from "../apps/studio/src/store/editorStore.js";

/** The SVGs the MCP server hands to the rasteriser. */
const rasterised = vi.hoisted((): string[] => []);
vi.mock("@archflow/cli", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@archflow/cli")>();
  return {
    ...actual,
    svgToPng: (...args: Parameters<typeof actual.svgToPng>) => {
      rasterised.push(args[0]);
      return actual.svgToPng(...args);
    },
  };
});

const path = (name: string): string => fileURLToPath(new URL(`../${name}`, import.meta.url));

describe("the picture of a document on opening it", () => {
  it.each([
    ["fixtures/platform.arch.yaml", "auth-view"],
    ["examples/shop.arch.yaml", null],
  ])("%s: editor, export and diagram_render agree (view %s)", async (name, view) => {
    const source = readFileSync(path(name), "utf8");
    const store = createEditorStore(new MemoryFilePort("t.arch.yaml", source));
    await store.load(source);
    const { scene, viewState } = store.getState();
    expect(viewState.activeViewId).toBe(view);
    const opened = toSvg(scene!, { motion: false });

    expect((await render(source, { motion: false })).svg).toBe(opened);
    rasterised.length = 0;
    await diagramRender({ file: path(name) });
    expect(rasterised).toEqual([opened]);

    const everything = (await render(source, { view: "all", motion: false })).svg;
    if (view === null) expect(everything).toBe(opened);
    else expect(everything).not.toBe(opened);
  }, 30_000);
});
