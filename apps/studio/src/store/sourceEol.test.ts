/**
 * CRLF round-trip preservation (#32): defect regression + invariants.
 *
 * Why it is separate from `editorStore.test.ts`: that one is structured as per-feature describes, while
 * this suite's axes are **"is the defect gone"** and **"does the invariant hold"**. Also, only this file
 * pulls in `@codemirror/state`: the premise of the design is "CodeMirror's document creation and `toLf`
 * give the same result", and that equation can **only be checked by calling CodeMirror directly**.
 *
 * > [!warning] Do not commit test fixtures as CRLF files
 * > The repo has no `.gitattributes`, so checkout can change line endings. Read an LF fixture and derive
 * > **at runtime**. Fold with `replace(/\r\n/g, "\n")` first and then transform, so the derived result
 * > is exact whatever the checkout state.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { EditorState } from "@codemirror/state";
import { MemoryFilePort, buildSourceMap, detectEol, findSpanOwner, toLf } from "@archflow/io";
import { createEditorStore, type EditorStore } from "./editorStore.js";
import { minimalChange } from "../components/minimalChange.js";

const here = dirname(fileURLToPath(import.meta.url));
/** Baseline fixture folded to LF regardless of checkout state. */
const LF = toLf(readFileSync(resolvePath(here, "../../../../fixtures/platform.arch.yaml"), "utf-8"));
const CRLF = LF.replace(/\n/g, "\r\n");
const CR = LF.replace(/\n/g, "\r");
/** CRLF dominant + 2 lone LFs: the shape of mixed file archflow itself used to make (io insert path). */
const MIXED = CRLF.replace("\r\n", "\n").replace("\r\n", "\n");

async function open(raw: string): Promise<{ store: EditorStore; port: MemoryFilePort }> {
  const port = new MemoryFilePort("t.arch.yaml", raw);
  const store = createEditorStore(port);
  await store.load(raw);
  return { store, port };
}

/** What SourcePanel does: builds a CodeMirror document from the store source. */
const docOf = (source: string): string => EditorState.create({ doc: source }).doc.toString();

describe("#32 invariant: the whole design rests on this", () => {
  it("toLf gives **the same result character for character** as CodeMirror's document creation", () => {
    // If this equation breaks, "editor doc == store source" becomes false and 4 defects return at once.
    for (const raw of [LF, CRLF, CR, MIXED, "a\r\nb\rc\nd", "\r\n\r\n", "", "one line"]) {
      expect(docOf(toLf(raw)), JSON.stringify(raw.slice(0, 12))).toBe(toLf(raw));
      // must also equal CodeMirror folding the original
      expect(docOf(raw)).toBe(toLf(raw));
    }
  });

  it("the store source has no `\\r`, whatever EOL the file was opened with", async () => {
    for (const raw of [LF, CRLF, MIXED]) {
      const { store } = await open(raw);
      expect(/\r/.test(store.getState().source)).toBe(false);
    }
  });
});

describe("#32 defect regression: five disappear at once on CRLF files", () => {
  it("defect 1: the §2.2 reverse direction behaves **the same** on CRLF as on LF (same offset domain)", async () => {
    // The oracle is **not** "the midpoint points at itself": a container span wraps child spans, so the
    // midpoint falls inside a child and `findSpanOwner` rightly returns the child (4 of 18 do so even on
    // LF). The invariant to keep is that **EOL does not change the result**.
    const resolveAll = async (raw: string): Promise<string[]> => {
      const { store } = await open(raw);
      const source = store.getState().source;
      const map = buildSourceMap(source);
      const doc = docOf(source); // the domain the caret comes from
      expect(doc).toBe(source); // invariant A: the two offset domains are the same
      return [...map.nodes].map(
        ([id, span]) => `${id} → ${findSpanOwner(map, Math.floor((span.start + span.end) / 2), doc)?.id ?? "null"}`,
      );
    };

    const lf = await resolveAll(LF);
    expect(lf.length).toBeGreaterThan(10); // premise: the map is not empty
    // Before the fix, later definitions on CRLF slid to a neighbor (CRs accumulate, so proportional to line
    // number: 6 of 18).
    expect(await resolveAll(CRLF)).toEqual(lf);
    expect(await resolveAll(CR)).toEqual(lf);
    expect(await resolveAll(MIXED)).toEqual(lf);
  });

  it("defect 2: the dirty candidate is false, since editor text and store source are equal", async () => {
    const { store } = await open(CRLF);
    const source = store.getState().source;
    // the comparison SourcePanel `:351` makes
    expect(docOf(source) !== source).toBe(false);
    expect(store.getState().dirty).toBe(false);
  });

  it("defects 3 and 5: no [source] replacement happens at all, neither a full replacement nor a ghost blank line", async () => {
    const { store } = await open(CRLF);
    const source = store.getState().source;
    const doc = docOf(source);

    // the early return at SourcePanel `:392` fires → no reason to call minimalChange
    expect(doc === source).toBe(true);
    // Call it anyway: it must be no change (before the fix it produced a 98.3% replacement)
    expect(minimalChange(doc, source)).toBeNull();

    // And doc must have the same number of lines as the file: before the fix the replacement insert ended
    // with a lone CR, which CodeMirror split as a line break, **adding one blank line** (101 → 102 lines).
    const st = EditorState.create({ doc: source });
    expect(st.doc.lines).toBe(LF.split("\n").length);
  });

  it("defect 4: the appliedRef comparison holds, so my commit is recognized when it returns", async () => {
    const { store } = await open(CRLF);
    // the panel commits the editor text; the store returns the store source
    const committed = docOf(store.getState().source);
    await store.applySourceEdit(committed);
    expect(store.getState().source).toBe(committed); // equal, so the "my commit" skip works
  });

  it("today's first source edit does not rewrite the file to LF (what rejected plan A did)", async () => {
    const { store, port } = await open(CRLF);
    const doc = docOf(store.getState().source);
    await store.applySourceEdit(doc);
    await store.save();
    expect((await port.read()).content).toBe(CRLF);
  });
});

describe("#32 byte round trip: entry point matrix", () => {
  // Add a row here when adding a new disk entry point. The defensive `toLf` in `ingestSource` keeps the
  // invariant but **silently turns** a path that did not strip EOL into LF: this is the only safety net.
  const PURE: [string, string][] = [
    ["LF", LF],
    ["CRLF", CRLF],
    ["CR-only", CR],
    ["no trailing newline (CRLF)", CRLF.replace(/\r\n$/, "")],
    // BOM belongs to this matrix too (backlog #45): store and io are already BOM safe, and the defect was in
    // the port's decoding (`Blob.text()` strips the BOM). Here the intactness of everything **after that**
    // is pinned.
    ["BOM+LF", "﻿" + LF],
    ["BOM+CRLF", "﻿" + CRLF],
  ];

  for (const [name, raw] of PURE) {
    it(`load → save gives identical bytes: ${name}`, async () => {
      const { store, port } = await open(raw);
      await store.save();
      expect((await port.read()).content).toBe(raw);
    });
  }

  it("externalChange → save adopts the disk EOL", async () => {
    const { store, port } = await open(LF); // open as LF
    await store.externalChange(CRLF); // the agent rewrites it as CRLF
    expect(/\r/.test(store.getState().source)).toBe(false); // still LF inside
    await store.save();
    expect((await port.read()).content).toBe(CRLF); // CRLF on disk
  });

  it("undoing a reload reverts EOL too", async () => {
    const { store, port } = await open(CRLF);
    await store.externalChange(LF); // disk changed to LF → reload
    await store.undo(); // undo that reload
    await store.save();
    expect((await port.read()).content).toBe(CRLF); // back to the original CRLF bytes
  });

  it("redoing a reload moves EOL forward again", async () => {
    const { store, port } = await open(CRLF);
    await store.externalChange(LF);
    await store.undo();
    await store.redo();
    await store.save();
    expect((await port.read()).content).toBe(LF);
  });

  it("resolving a conflict with disk adopts the disk EOL", async () => {
    const { store, port } = await open(LF);
    // make dirty, then external change → conflict
    await store.dispatch({ op: "node.add", parentId: null, node: { id: "tmp", label: "tmp" } });
    await store.externalChange(CRLF);
    expect(store.getState().conflict).not.toBeNull();
    await store.resolveConflict("disk");
    await store.save();
    expect((await port.read()).content).toBe(CRLF);
  });

  it("resolving with coords also adopts the disk EOL: YAML.stringify emits LF, so it must not be redetected", async () => {
    const { store, port } = await open(LF);
    await store.dispatch({ op: "node.add", parentId: null, node: { id: "tmp", label: "tmp" } });
    await store.externalChange(CRLF);
    await store.resolveConflict("coords");
    await store.save();
    const written = (await port.read()).content;
    // a merge product cannot match the original bytes, but **EOL must be CRLF**
    expect(/\r\n/.test(written)).toBe(true);
    expect(/(?<!\r)\n/.test(written)).toBe(false); // no lone LF
  });

  it("resolving with mine keeps my EOL", async () => {
    const { store, port } = await open(CRLF);
    await store.dispatch({ op: "node.add", parentId: null, node: { id: "tmp", label: "tmp" } });
    await store.externalChange(LF);
    await store.resolveConflict("mine");
    await store.save();
    expect(/\r\n/.test((await port.read()).content)).toBe(true);
  });
});

describe("#32 mixed line endings: healed to the dominant EOL (intended P6 exception)", () => {
  it("a mixed file is saved unified to the dominant EOL", async () => {
    expect(detectEol(MIXED)).toBe("\r\n"); // premise: CRLF dominant
    const { store, port } = await open(MIXED);
    await store.save();
    const written = (await port.read()).content;
    expect(written).not.toBe(MIXED); // healed
    expect(written).toBe(CRLF);
    expect(/(?<!\r)\n/.test(written)).toBe(false); // 0 lone LFs
  });

  it("healing is idempotent: saving twice changes nothing more", async () => {
    const { store, port } = await open(MIXED);
    await store.save();
    const once = (await port.read()).content;
    await store.save();
    expect((await port.read()).content).toBe(once);
  });
});

/**
 * Status bar line ending indicator (03-ux §1.6): backlog #44 (mixed notice) merged into #46 (EOL
 * indicator).
 *
 * Why it is not a diagnostic: mixed EOL is a problem with **the file's bytes, not the document's
 * content**, and the W3xx range is for schema validation (01-schema §8.3, W301~W308 all assigned), so
 * putting it there would misclassify it. Also `checkSource` only sees the editor text (always LF since
 * #32), so it **structurally cannot see** mixedness: putting it there would be dead code with 0 live
 * producers.
 */
describe("#46 status bar line ending indicator and mixed notice", () => {
  it("a pure file reports its EOL and that it is not mixed", async () => {
    for (const [raw, eol] of [
      [LF, "\n"],
      [CRLF, "\r\n"],
      [CR, "\r"],
    ] as [string, string][]) {
      const { store } = await open(raw);
      const s = store.getState();
      expect(s.eol, JSON.stringify(eol)).toBe(eol);
      expect(s.eolMixed, JSON.stringify(eol)).toBe(false);
    }
  });

  it("a mixed file shows the dominant EOL + mixed mark", async () => {
    const { store } = await open(MIXED);
    expect(store.getState().eol).toBe("\r\n"); // dominant
    expect(store.getState().eolMixed).toBe(true);
  });

  it("saving heals it, so the mixed mark goes away: the counterpart of the advance notice", async () => {
    const { store, port } = await open(MIXED);
    expect(store.getState().eolMixed).toBe(true);
    await store.save();
    expect(store.getState().eolMixed).toBe(false);
    // and the disk actually became pure
    expect((await port.read()).content).toBe(CRLF);
  });

  it("a source edit does not shake the indicator: it is a field, even as `ingestSource` overwrites diagnostics", async () => {
    const { store } = await open(CRLF);
    await store.applySourceEdit(store.getState().source);
    expect(store.getState().eol).toBe("\r\n");
    expect(store.getState().eolMixed).toBe(false);

    const m = await open(MIXED);
    await m.store.dispatch({ op: "node.add", parentId: null, node: { id: "tmp", label: "tmp" } });
    expect(m.store.getState().eolMixed).toBe(true); // the patch does not clear it
  });

  it("the mark turns on when a mixed file arrives by external change", async () => {
    const { store } = await open(LF);
    expect(store.getState().eolMixed).toBe(false);
    await store.externalChange(MIXED);
    expect(store.getState().eolMixed).toBe(true);
    expect(store.getState().eol).toBe("\r\n");
  });

  it("during a conflict, disk is not adopted yet, so my state is kept", async () => {
    const { store } = await open(LF);
    await store.dispatch({ op: "node.add", parentId: null, node: { id: "tmp", label: "tmp" } });
    await store.externalChange(MIXED); // dirty → conflict
    expect(store.getState().conflict).not.toBeNull();
    expect(store.getState().eolMixed).toBe(false); // still based on my file
    await store.resolveConflict("disk"); // disk adopted
    expect(store.getState().eol).toBe("\r\n");
  });

  /**
   * `eol` and `mixed` describe **the same thing**: *"the disk bytes the current buffer came from"*. So if
   * even one update point diverges, the indicator silently lies.
   *
   * In the first implementation `eol` was updated in 6 places but `mixed` was wired into only 2, so
   * **5 transitions were wrong**. And the "kept during conflict" test above asserted only `eol` **after**
   * resolution, so it passed green through the gap: the failure mode repeated throughout this session
   * (a condition never passed through once has 0 coverage).
   *
   * Now they are bundled into one `EolInfo` value, so **diverging is impossible by type**. This describe
   * pins down **the result per transition** rather than the invariant, so it is caught if someone later
   * unbundles them.
   */
  describe("eol and mixed move together at every transition", () => {
    const pair = (s: { eol: string; eolMixed: boolean }) => [s.eol, s.eolMixed];

    async function dirtyThen(mine: string, disk: string) {
      const { store, port } = await open(mine);
      await store.dispatch({ op: "node.add", parentId: null, node: { id: "tmp", label: "tmp" } });
      await store.externalChange(disk); // dirty → conflict
      expect(store.getState().conflict).not.toBeNull();
      return { store, port };
    }

    it("resolve(disk) ← mixed disk: adopts mixed too", async () => {
      const { store } = await dirtyThen(CRLF, MIXED);
      await store.resolveConflict("disk");
      expect(pair(store.getState())).toEqual(["\r\n", true]); // before: ("\r\n", false), healing without notice
    });

    it("resolve(disk) ← pure disk (mine mixed): mixed goes away", async () => {
      const { store } = await dirtyThen(MIXED, LF);
      await store.resolveConflict("disk");
      expect(pair(store.getState())).toEqual(["\n", false]); // before: ("\n", true), a false warning on a pure file
    });

    it("resolve(coords) ← mixed disk: adopts the disk traits as a whole", async () => {
      const { store } = await dirtyThen(CRLF, MIXED);
      await store.resolveConflict("coords");
      expect(pair(store.getState())).toEqual(["\r\n", true]);
    });

    it("resolve(mine): keeps my traits", async () => {
      const { store } = await dirtyThen(MIXED, LF);
      await store.resolveConflict("mine");
      expect(pair(store.getState())).toEqual(["\r\n", true]);
    });

    it("reload undo: undoing the mix clears mixed too", async () => {
      const { store } = await open(CRLF);
      await store.externalChange(MIXED);
      expect(pair(store.getState())).toEqual(["\r\n", true]);
      await store.undo();
      expect(pair(store.getState())).toEqual(["\r\n", false]); // before: true, a false warning color
    });

    it("reload undo: returning to a mix turns mixed back on", async () => {
      const { store } = await open(MIXED);
      await store.externalChange(CRLF);
      expect(pair(store.getState())).toEqual(["\r\n", false]);
      await store.undo();
      expect(pair(store.getState())).toEqual(["\r\n", true]); // before: false, silence
    });

    it("reload redo: going forward again takes those traits", async () => {
      const { store } = await open(CRLF);
      await store.externalChange(MIXED);
      await store.undo();
      await store.redo();
      expect(pair(store.getState())).toEqual(["\r\n", true]);
    });

    /**
     * `save()` clears mixed **after** `await write`: if the write fails the file is still mixed.
     *
     * > [!warning] This assertion is observable only **after forcing the next notify**
     * > `getState()` returns the **cached snapshot** baked at `notify()` time. A failed `save()` never
     * > reaches `notify()`, so `getState()` right after it is the snapshot from **before** the save and
     * > always looks `true` regardless of when the field changed. That is why the first test written was
     * > vacuous (it passed even with a mutant that reversed the order). Look only after forcing the snapshot
     * > to be rebaked.
     */
    it("a failed save keeps the mixed mark (until the next rerender)", async () => {
      const source = MIXED;
      const port = new MemoryFilePort("t.arch.yaml", source);
      const store = createEditorStore(port);
      await store.load(source);
      expect(store.getState().eolMixed).toBe(true);

      port.write = () => Promise.reject(new Error("disk failure"));
      await expect(store.save()).rejects.toThrow("disk failure");

      // rebake the snapshot: now the field value actually shows.
      await store.setOthersOverride(null);
      expect(store.getState().eolMixed).toBe(true); // the file is still mixed
    });
  });
});

describe("#32 CR-only files now load correctly", () => {
  it("before the fix it failed with E000 (doc === null)", async () => {
    const { store } = await open(CR);
    const s = store.getState();
    expect(s.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(s.doc).not.toBeNull();
    expect(s.scene).not.toBeNull();
  });

  it("and saving restores CR bytes", async () => {
    const { store, port } = await open(CR);
    await store.save();
    expect((await port.read()).content).toBe(CR);
  });
});
