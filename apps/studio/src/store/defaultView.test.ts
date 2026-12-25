/**
 * A `default: true` view = the initial view when opening a document: 01-schema §218, backlog #75.
 *
 * The field was parsed and preserved, and E208 even checked its uniqueness, but **nothing read it**.
 * So even though the fixture has `auth-view … default: true`, the studio always opened in `All`.
 *
 * What is pinned here is not one value but the **boundary**: `load` (opening a document) applies it,
 * while `externalChange`/`resolveConflict` (updates of the same document) keep the view the user chose.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve as resolvePath } from "node:path";
import { MemoryFilePort } from "@archflow/io";
import { createEditorStore, type EditorStore } from "./editorStore.js";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8");

async function open(src: string): Promise<EditorStore> {
  const store = createEditorStore(new MemoryFilePort("t.arch.yaml", src));
  await store.load(src);
  return store;
}

const activeOf = (store: EditorStore): string | null => store.getState().viewState.activeViewId;

/** Two views: `wide` is `default: true`. Split by edge kind so the view's effect is observable. */
function docWith(views: string): string {
  return [
    "version: 1",
    "kinds:",
    "  auth: {label: Auth}",
    "  data: {label: Data}",
    "nodes:",
    "  - {id: a, label: A, position: [0, 0]}",
    "  - {id: b, label: B, position: [200, 0]}",
    "  - {id: c, label: C, position: [400, 0]}",
    "edges:",
    '  - "a -> b : auth"',
    '  - "b -> c : data"',
    "views:",
    views,
    "",
  ].join("\n");
}

const TWO_VIEWS = docWith(
  ["  - {id: only-auth, label: Auth, match: {kinds: [auth]}, default: true}", "  - {id: only-data, label: Data, match: {kinds: [data]}}"].join(
    "\n",
  ),
);

describe("#75 default: true view: applied when opening a document", () => {
  it("opening the fixture activates auth-view: before it was always null (All)", async () => {
    const store = await open(FIXTURE);
    // the fixture's `{id: auth-view, label: Auth, match: {kinds: [auth]}, default: true}`
    expect(activeOf(store)).toBe("auth-view");
  });

  it("the view declaring default becomes active: that one, not the first view", async () => {
    const store = await open(
      docWith(
        [
          "  - {id: only-data, label: Data, match: {kinds: [data]}}",
          "  - {id: only-auth, label: Auth, match: {kinds: [auth]}, default: true}",
        ].join("\n"),
      ),
    );
    // The first view in document order is only-data: this checks that `default` is read, not order.
    expect(activeOf(store)).toBe("only-auth");
  });

  it("stays All (null) without a default view", async () => {
    const store = await open(docWith("  - {id: only-auth, label: Auth, match: {kinds: [auth]}}"));
    expect(activeOf(store)).toBeNull();
  });

  it("explicit default: false is All (null) too", async () => {
    const store = await open(docWith("  - {id: only-auth, label: Auth, match: {kinds: [auth]}, default: false}"));
    expect(activeOf(store)).toBeNull();
  });

  it("is safe even with no views key at all", async () => {
    const store = await open(
      ["version: 1", "nodes:", "  - {id: a, label: A, position: [0, 0]}", ""].join("\n"),
    );
    expect(activeOf(store)).toBeNull();
  });

  it("**the view actually takes effect**: non-focused elements are already dim in the initial state", async () => {
    const store = await open(TWO_VIEWS);
    const scene = store.getState().scene;
    expect(scene).not.toBeNull();
    // only-auth = only `a -> b : auth` is focused. `b -> c : data` gets the others default (dim), so it
    // fades instead of vanishing: observable evidence that the active view reached the compile.
    const dimmed = scene!.edges.filter((e) => e.dimmed === true).map((e) => e.id);
    const lit = scene!.edges.filter((e) => e.dimmed !== true).map((e) => e.id);
    expect(lit).toEqual(["a->b~0"]);
    expect(dimmed).toEqual(["b->c~0"]);
  });

  it("going back to All removes the dim: the initial value is not forced", async () => {
    const store = await open(TWO_VIEWS);
    await store.setActiveView(null);
    expect(activeOf(store)).toBeNull();
    expect(store.getState().scene!.edges.some((e) => e.dimmed === true)).toBe(false);
  });

  it("opening a document does not make it dirty: view state belongs to the session (§9)", async () => {
    const store = await open(TWO_VIEWS);
    expect(activeOf(store)).toBe("only-auth");
    expect(store.getState().dirty).toBe(false);
  });
});

describe("#75 boundary: reload keeps the view the user chose", () => {
  it("externalChange does not revert the active view to default", async () => {
    const store = await open(TWO_VIEWS);
    await store.setActiveView("only-data"); // the user picked a non-default view

    // the disk changed (one letter in a label): an update of the same document.
    await store.externalChange(TWO_VIEWS.replace("label: A", "label: A2"));

    expect(activeOf(store)).toBe("only-data");
    expect(store.getState().source).toContain("label: A2");
  });

  it("reloading after choosing All (null) stays All: kept, not reverted", async () => {
    const store = await open(TWO_VIEWS);
    await store.setActiveView(null);
    await store.externalChange(TWO_VIEWS.replace("label: A", "label: A2"));
    expect(activeOf(store)).toBeNull();
  });

  it("undoing a reload leaves the active view: history holds no view state", async () => {
    const store = await open(TWO_VIEWS);
    await store.setActiveView("only-data");
    await store.externalChange(TWO_VIEWS.replace("label: A", "label: A2"));
    await store.undo();
    expect(store.getState().source).toContain("label: A,"); // it is a flow map, so `,` follows
    expect(store.getState().source).not.toContain("label: A2");
    expect(activeOf(store)).toBe("only-data");
  });

  it("loading again (opening the document) then returns to the default", async () => {
    const store = await open(TWO_VIEWS);
    await store.setActiveView("only-data");
    await store.load(TWO_VIEWS);
    expect(activeOf(store)).toBe("only-auth");
  });
});

describe("#75 pruneActiveView: a dead active view id falls back to All", () => {
  it("deleting the active view's entry in the source gives All (null)", async () => {
    const store = await open(TWO_VIEWS);
    expect(activeOf(store)).toBe("only-auth");

    const without = TWO_VIEWS.split("\n")
      .filter((l) => !l.includes("id: only-auth"))
      .join("\n");
    await store.applySourceEdit(without);

    expect(activeOf(store)).toBeNull();
  });

  it("renaming the active view's id gives All instead of following the new id", async () => {
    const store = await open(TWO_VIEWS);
    // Rename and delete cannot be told apart, so go to `All`: see the reasoning in the `pruneActiveView` comment.
    await store.applySourceEdit(TWO_VIEWS.replace("id: only-auth", "id: renamed-auth"));
    expect(activeOf(store)).toBeNull();
  });

  it("deleting with the view.remove op behaves the same: no reliance on App's explicit reset", async () => {
    const store = await open(TWO_VIEWS);
    const ok = await store.dispatch({ op: "view.remove", id: "only-auth" });
    expect(ok).toBe(true);
    expect(activeOf(store)).toBeNull();
  });

  it("a live view is left alone: unrelated edits do not bounce the view", async () => {
    const store = await open(TWO_VIEWS);
    await store.dispatch({ op: "node.set", id: "a", field: "label", value: "A!" });
    expect(activeOf(store)).toBe("only-auth");
  });

  it('the reserved id `all` is kept even if not in the document: symmetric with R21 (implicit all view)', async () => {
    // `resolveActiveViewDef` also filters `all` at the same place (both treat it as null). If prune did
    // not know that, the stored representation would silently change `all` → `null` and the two functions
    // would write the same state differently. A document cannot declare `all` (R21, verify:contract), so a
    // model lookup never finds it.
    const store = await open(TWO_VIEWS);
    await store.setActiveView("all");
    expect(activeOf(store)).toBe("all");

    await store.dispatch({ op: "node.set", id: "a", field: "label", value: "A!" }); // recompute → prune
    expect(activeOf(store)).toBe("all");
    expect(store.getState().scene!.edges.some((e) => e.dimmed === true)).toBe(false); // behaves as All
  });
});
