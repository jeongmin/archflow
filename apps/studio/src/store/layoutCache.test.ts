import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve as resolvePath } from "node:path";

// Counts ELK calls, delegating to the real implementation. (By the nature of vitest module mocks, probe
// calls without a model can get mixed in, so only real calls with a model are counted.)
vi.mock("@archflow/layout", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@archflow/layout")>();
  return {
    ...actual,
    layout: vi.fn((model, opts) =>
      model
        ? actual.layout(model, opts)
        : Promise.resolve({ rects: new Map(), contentBounds: { x: 0, y: 0, w: 0, h: 0 }, autoPositioned: [] }),
    ),
  };
});

import { layout } from "@archflow/layout";
import { createEditorStore } from "./editorStore.js";
import { MemoryFilePort } from "@archflow/io";

const layoutMock = layout as unknown as ReturnType<typeof vi.fn>;
const realCalls = () => layoutMock.mock.calls.filter((c) => c[0] != null).length;
const here = dirname(fileURLToPath(import.meta.url));
const SRC = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

describe("layout cache (R37: view/session changes do not rerun ELK)", () => {
  beforeEach(() => layoutMock.mockClear());

  it("load = 1 call; view switch, dim/hide, collapse add 0; a doc edit adds 1", async () => {
    const store = createEditorStore(new MemoryFilePort("t.arch.yaml", SRC));
    await store.load(SRC);
    expect(realCalls()).toBe(1);

    await store.setActiveView("auth-view");
    await store.setOthersOverride("hide");
    await store.toggleSessionCollapse("live-captions");
    expect(realCalls()).toBe(1); // all cache hits: no extra ELK run

    await store.dispatch({ op: "node.set", id: "nginx", field: "label", value: "NGINX!" });
    expect(realCalls()).toBe(2); // doc changed → relayout
  });
});
