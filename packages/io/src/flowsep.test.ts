/**
 * The span that takes **one separator** along when deleting an item or pair from a flow collection:
 * that scan was blind to comments (a correctness defect hidden by the "`removeFlowSeqItem`
 * duplication" of backlog #11).
 *
 * There are two symptoms, each arising in a different function:
 *
 * 1. **Comment after the separator**: `removeFlowSeqItem` eats all the space after the separator and
 *    `[` and `#` stick together. A YAML comment needs a space before it, so the document breaks with
 *    `MISSING_CHAR`. The corruption guard (ADR 0005) catches it so the file is not damaged, but in the
 *    studio the whole op is cancelled with only an `E999`: **that node can be neither deleted nor
 *    moved.**
 * 2. **Comment before the separator**: the scans were `/\s/`, so they stopped at `#` and did not find
 *    the separator. Deleting the first item leaves an orphan comma, `[ , {id: b}]` →
 *    `UNEXPECTED_TOKEN`. This one is in **both** sequences and maps.
 *
 * This file pins both symptoms, and also pins that **the bytes of shapes without comments are
 * unchanged**: the "also absorbs the following separator and space" golden of `document.test.ts:632`
 * holds that tidiness as a contract.
 */
import { describe, expect, it } from "vitest";
import * as YAML from "yaml";
import { applyOpsToSource } from "./document.js";
import { applyOps, validate } from "@archflow/core";
import { parseDocument } from "./document.js";
import type { DocPatchOp } from "@archflow/core";

/** Is the source patch result valid YAML + does it mean the same as core. */
function bothWays(src: string, ops: DocPatchOp[]): { out: string; errors: string[]; same: boolean } {
  const out = applyOpsToSource(src, ops);
  const re = YAML.parseDocument(out);
  const { data } = parseDocument(src);
  const { doc } = validate(data);
  const core = applyOps(doc!, ops).doc;
  const fromSource = validate(YAML.parse(out)).doc;
  return {
    out,
    errors: re.errors.map((e) => e.code as string),
    same: JSON.stringify(fromSource) === JSON.stringify(core),
  };
}

describe("flow separator absorption: comment after the separator (#11)", () => {
  it("removing the first item does not glue `[` and `#` together", () => {
    const src = "version: 1\nnodes: [{id: a}, # why b exists\n  {id: b}]\n";
    const r = bothWays(src, [{ op: "node.remove", id: "a" }]);
    expect(r.errors).toEqual([]);
    expect(r.same).toBe(true);
    expect(r.out).toContain(" # why b exists");
  });

  it("keeps one column even with several spaces or tabs", () => {
    for (const gap of ["  ", "   ", "\t"]) {
      const src = `version: 1\nnodes: [{id: a},${gap}# comment\n  {id: b}]\n`;
      const r = bothWays(src, [{ op: "node.remove", id: "a" }]);
      expect(r.errors, JSON.stringify(gap)).toEqual([]);
      expect(r.same).toBe(true);
    }
  });

  it("is the same in edge, view and child sequences", () => {
    const edges = 'version: 1\nnodes: [{id: a}, {id: b}]\nedges: ["a -> b", # why it is reversed\n  "b -> a"]\n';
    expect(bothWays(edges, [{ op: "edge.remove", id: "a->b~0" }]).errors).toEqual([]);

    const children = "version: 1\nnodes:\n  - id: p\n    children: [{id: a}, # a is temporary\n      {id: b}]\n";
    const r = bothWays(children, [{ op: "node.remove", id: "a" }]);
    expect(r.errors).toEqual([]);
    expect(r.same).toBe(true);
  });

  it("node.move uses the same span: it must be possible to move", () => {
    const src = "version: 1\nnodes: [{id: a}, # a note\n  {id: b}]\n";
    const r = bothWays(src, [{ op: "node.move", id: "a", parentId: null, index: 1 }]);
    expect(r.errors).toEqual([]);
    expect(r.same).toBe(true);
  });

  it("removing a map pair does not glue `{` and `#` together either", () => {
    // The mirror side: it was fine originally. Guards that the unification does not break it.
    const src = "version: 1\nnodes: [{label: L, # id is below\n  id: a}]\n";
    const r = bothWays(src, [{ op: "node.set", id: "a", field: "label", value: undefined }]);
    expect(r.errors).toEqual([]);
    expect(r.same).toBe(true);
  });
});

describe("flow separator absorption: comment before the separator (#11)", () => {
  it("deletes the first item even when the comma is on the next line", () => {
    // The comment is **between** the item and the separator after it. Before, the `/\s/` scan stopped at
    // `#`, did not eat the comma and left `[ , {id: b}]` → UNEXPECTED_TOKEN.
    const src = "version: 1\nnodes: [{id: a} # a note\n  , {id: b}]\n";
    const r = bothWays(src, [{ op: "node.remove", id: "a" }]);
    expect(r.errors).toEqual([]);
    expect(r.same).toBe(true);
  });

  it("is the same for map pairs", () => {
    const src = "version: 1\nnodes: [{label: L # note on the label\n  , id: a}]\n";
    const r = bothWays(src, [{ op: "node.set", id: "a", field: "label", value: undefined }]);
    expect(r.errors).toEqual([]);
    expect(r.same).toBe(true);
  });
});

describe("flow separator absorption: shapes without comments keep their bytes (#11)", () => {
  const cases: [string, string, DocPatchOp[]][] = [
    [
      "first item (golden, document.test.ts:632)",
      "version: 1\nnodes: [{id: a}, {id: b}]\n",
      [{ op: "node.remove", id: "a" }],
    ],
    ["middle item", "version: 1\nnodes: [{id: a}, {id: b}, {id: c}]\n", [{ op: "node.remove", id: "b" }]],
    ["last item", "version: 1\nnodes: [{id: a}, {id: b}]\n", [{ op: "node.remove", id: "b" }]],
    ["trailing comma", "version: 1\nnodes: [{id: a}, {id: b},]\n", [{ op: "node.remove", id: "a" }]],
    ["irregular spacing", "version: 1\nnodes: [{id: a},{id: b} ,  {id: c}]\n", [{ op: "node.remove", id: "b" }]],
    [
      "multi-line flow",
      "version: 1\nnodes: [\n  {id: a},\n  {id: b}]\n",
      [{ op: "node.remove", id: "a" }],
    ],
    [
      "first pair of a map",
      "version: 1\nnodes: [{label: L, id: a}]\n",
      [{ op: "node.set", id: "a", field: "label", value: undefined }],
    ],
  ];
  const expected = new Map<string, string>([
    ["first item (golden, document.test.ts:632)", "version: 1\nnodes: [{id: b}]\n"],
    ["last item", "version: 1\nnodes: [{id: a}]\n"],
  ]);

  for (const [name, src, ops] of cases) {
    it(name, () => {
      const out = applyOpsToSource(src, ops);
      expect(YAML.parseDocument(out).errors).toEqual([]);
      const want = expected.get(name);
      if (want !== undefined) expect(out).toBe(want);
    });
  }
});

/**
 * Domain of the insertion `index`: io rejects with **the same predicate as core** too (backlog #11).
 * Before, a negative value was a silent append (→ doc↔source divergence) and a decimal surfaced as a
 * raw `TypeError`.
 */
describe("insertion index domain: io (#11)", () => {
  const src = "version: 1\nnodes:\n  - id: p\n    children:\n      - {id: a}\n      - {id: b}\n";
  const bad = [-1, -2, 0.5, 1.5, NaN, Infinity];

  it("rejects node.add, node.move and edge.add with SourcePatchError", () => {
    for (const index of bad) {
      expect(() => applyOpsToSource(src, [{ op: "node.add", parentId: "p", node: { id: "c" }, index }]),
        String(index)).toThrow(/integer of 0 or more/);
      expect(() => applyOpsToSource(src, [{ op: "node.move", id: "a", parentId: null, index }]))
        .toThrow(/integer of 0 or more/);
      expect(() => applyOpsToSource(src, [{ op: "edge.add", edge: { from: "a", to: "b" }, index }]))
        .toThrow(/integer of 0 or more/);
    }
  });

  it("a rejection does not touch the source", () => {
    try {
      applyOpsToSource(src, [{ op: "node.add", parentId: "p", node: { id: "c" }, index: -1 }]);
    } catch {
      /* expected rejection */
    }
    expect(applyOpsToSource(src, [])).toBe(src);
  });

  it("is the same in flow notation, which used to give different results per notation", () => {
    const flow = "version: 1\nnodes:\n  - id: p\n    children: [{id: a}, {id: b}]\n";
    expect(() => applyOpsToSource(flow, [{ op: "node.add", parentId: "p", node: { id: "c" }, index: -1 }]))
      .toThrow(/integer of 0 or more/);
    expect(() => applyOpsToSource(flow, [{ op: "node.move", id: "a", parentId: null, index: -1 }]))
      .toThrow(/integer of 0 or more/);
  });

  it("the legal domain gives the same result as core", () => {
    for (const index of [0, 1, 2, 99]) {
      const r = bothWays(src, [{ op: "node.add", parentId: "p", node: { id: "c" }, index }]);
      expect(r.errors, String(index)).toEqual([]);
      expect(r.same, String(index)).toBe(true);
    }
  });
});
