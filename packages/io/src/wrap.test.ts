/**
 * io source-level `node.wrap` / `node.unwrap`: backlog #67.
 *
 * The contract has three parts.
 * 1. It produces **the same document as core** (tree comparison), via the fast path or the
 *    synthesis fallback.
 * 2. It **lifts and moves the source text**: comments, flow notation and column alignment remain,
 *    and a comment above a grouped item follows that item.
 * 3. **A contiguous selection round-trips byte for byte** (wrap → core inverse → original bytes).
 *    A non-contiguous one round-trips as a tree: the rule that the inverse's `node.move` leaves
 *    comments at the origin (#52 (a)) is not changed by this item.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { applyOps, type ArchDoc, type DocPatchOp, type NodeDef } from "@archflow/core";
import { applyOpsToSource, parseDocument } from "./document.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolvePath(here, "../../../fixtures/platform.arch.yaml"), "utf-8");

const data = (src: string): ArchDoc => parseDocument(src).data as ArchDoc;

/** Checks that io and core produce the same document; returns the io result and core inverse. */
function both(src: string, op: DocPatchOp): { out: string; inverse: DocPatchOp[] } {
  const core = applyOps(data(src), [op]);
  const out = applyOpsToSource(src, [op]);
  expect(data(out)).toEqual(core.doc);
  return { out, inverse: core.inverse };
}

const wrap = (ids: string[], container: NodeDef = { id: "g" }): DocPatchOp => ({ op: "node.wrap", ids, container });

describe("node.wrap: source text relocation", () => {
  it("reproduces #67: a comment above a grouped item follows that item into the group", () => {
    const src = ["version: 1", "nodes:", "  - {id: x}", "  # a note", "  - {id: a}", "  - {id: b}", "  - {id: c}", ""].join("\n");
    const { out } = both(src, wrap(["a", "b"], { id: "g", label: "Group" } as NodeDef));
    expect(out).toBe(
      [
        "version: 1",
        "nodes:",
        "  - {id: x}",
        "  - id: g",
        "    label: Group",
        "    children:",
        "      # a note",
        "      - {id: a}",
        "      - {id: b}",
        "  - {id: c}",
        "",
      ].join("\n"),
    );
  });

  it("a contiguous selection round-trips byte for byte, including blank lines and comments between items", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - {id: x}",
      "",
      "  # ── section ──",
      "",
      "  # a note",
      "  - {id: a, label: A}     # end of line",
      "",
      "  # b note",
      "  - id: b",
      "    label: B",
      "    # b inner tail",
      "  # c note",
      "  - {id: c}",
      "edges: []",
      "",
    ].join("\n");
    const { out, inverse } = both(src, wrap(["a", "b"]));
    expect(out).toContain("      - {id: a, label: A}     # end of line");
    expect(out).toContain("        # b inner tail");
    // c's description belongs to c: a shallowly indented comment is not the tail of the previous item.
    expect(out).toMatch(/ {2}# c note\n {2}- \{id: c\}/);
    expect(applyOpsToSource(out, inverse)).toBe(src);
  });

  it("blank lines before the run stay outside the container: `children:` is not followed by a blank line", () => {
    const src = ["version: 1", "nodes:", "  - {id: x}", "", "  # a", "  - {id: a}", ""].join("\n");
    const { out } = both(src, wrap(["a"]));
    expect(out).toContain("  - {id: x}\n\n  - id: g\n    children:\n      # a\n      - {id: a}\n");
  });

  it("the order of ids is the child order: each item takes its own comment even if document order differs", () => {
    const src = ["version: 1", "nodes:", "  # a note", "  - {id: a}", "  # b note", "  - {id: b}", ""].join("\n");
    const { out, inverse } = both(src, wrap(["b", "a"]));
    expect(out).toContain("    children:\n      # b note\n      - {id: b}\n      # a note\n      - {id: a}\n");
    expect(data(applyOpsToSource(out, inverse))).toEqual(data(src));
  });

  it("non-contiguous siblings: same document as core, and the inverse returns as a tree (#68)", () => {
    const src = ["version: 1", "nodes:", "  - {id: p}", "  - {id: q}", "  # r note", "  - {id: r}", "  - {id: s}", ""].join("\n");
    const { out, inverse } = both(src, wrap(["p", "r"]));
    expect(out).toContain("    children:\n      - {id: p}\n      # r note\n      - {id: r}\n");
    expect(data(applyOpsToSource(out, inverse)).nodes.map((n) => n.id)).toEqual(["p", "q", "r", "s"]);
  });

  it("nested siblings: the container goes into the parent's children at the same indentation", () => {
    const src = ["version: 1", "nodes:", "  - id: P", "    children:", "      - {id: a}", "      - {id: b}", ""].join("\n");
    const { out, inverse } = both(src, wrap(["a", "b"]));
    expect(out).toContain("      - id: g\n        children:\n          - {id: a}\n          - {id: b}\n");
    expect(applyOpsToSource(out, inverse)).toBe(src);
  });

  it("keeps the structure intact when the file has no trailing newline", () => {
    const src = ["version: 1", "nodes:", "  - {id: a}", "  - {id: b}"].join("\n");
    both(src, wrap(["a", "b"]));
  });
});

describe("node.wrap: synthesis fallback", () => {
  it("flow sequences cannot relocate source text, so existing ops are composed; same document as core", () => {
    const src = ["version: 1", "nodes: [{id: a}, {id: b}, {id: c}]", ""].join("\n");
    const { out, inverse } = both(src, wrap(["a", "c"]));
    expect(out).not.toContain("-tmp");
    expect(data(applyOpsToSource(out, inverse))).toEqual(data(src));
  });
});

describe("node.wrap: the same guards as core", () => {
  const src = ["version: 1", "nodes:", "  - {id: a}", "  - id: P", "    children:", "      - {id: b}", ""].join("\n");
  it.each([
    ["empty list", wrap([]), /Nothing to wrap/],
    ["duplicate", wrap(["a", "a"]), /duplicates/],
    ["missing node", wrap(["a", "zz"]), /No such node/],
    ["not siblings", wrap(["a", "b"]), /siblings/],
    ["container id conflict", wrap(["a"], { id: "P" }), /container id already exists/],
  ] as const)("%s", (_name, op, msg) => {
    expect(() => applyOpsToSource(src, [op])).toThrow(msg);
  });

  it("rejects with a reason when an alias would end up before its anchor definition", () => {
    const anchored = ["version: 1", "nodes:", "  - {id: a, label: &L x}", "  - {id: b, label: *L}", ""].join("\n");
    expect(() => applyOpsToSource(anchored, [wrap(["b", "a"])])).toThrow(/Group: .*alias \*L/);
  });
});

describe("node.unwrap", () => {
  it("replaces the container with its children: comments above it stay, trailing container keys go too", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  # note on the group",
      "  - id: g",
      "    children:",
      "      - {id: a}     # ay",
      "      # b note",
      "      - {id: b}",
      "    position: {x: 1, y: 2}",
      "  - {id: c}",
      "",
    ].join("\n");
    const { out } = both(src, { op: "node.unwrap", id: "g" });
    expect(out).toBe(
      ["version: 1", "nodes:", "  # note on the group", "  - {id: a}     # ay", "  # b note", "  - {id: b}", "  - {id: c}", ""].join("\n"),
    );
  });

  it("a container with no children simply disappears", () => {
    const src = ["version: 1", "nodes:", "  - {id: g, children: []}", "  - {id: c}", ""].join("\n");
    both(src, { op: "node.unwrap", id: "g" });
  });

  it("a flow container goes through synthesis", () => {
    const src = ["version: 1", "nodes:", "  - {id: g, children: [{id: a}, {id: b}]}", "  - {id: c}", ""].join("\n");
    both(src, { op: "node.unwrap", id: "g" });
  });

  it("rejects when the disappearing container has an aliased anchor (the synthesis removal guard)", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: g",
      "    label: &L Group",
      "    children:",
      "      - {id: a}",
      "  - {id: c, label: *L}",
      "",
    ].join("\n");
    expect(() => applyOpsToSource(src, [{ op: "node.unwrap", id: "g" }])).toThrow(/anchor &L/);
  });
});

describe("fixtures", () => {
  it("grouping siblings inside cloud and reverting with the core inverse restores the original bytes", () => {
    const d = data(fixture);
    const prod = d.nodes.find((n) => n.id === "cloud")!;
    const kids = prod.children!.map((c) => c.id);
    // Two neighbors: a contiguous selection, so a byte round trip is part of the contract.
    const { out, inverse } = both(fixture, wrap([kids[0]!, kids[1]!], { id: "g", label: "Group" } as NodeDef));
    expect(applyOpsToSource(out, inverse)).toBe(fixture);
  });

  it("matches core and round-trips byte for byte for every adjacent pair under every parent", () => {
    const d = data(fixture);
    const walk = (nodes: NodeDef[]): string[][] => {
      const pairs: string[][] = [];
      for (let i = 0; i + 1 < nodes.length; i++) pairs.push([nodes[i]!.id, nodes[i + 1]!.id]);
      for (const n of nodes) if (n.children) pairs.push(...walk(n.children));
      return pairs;
    };
    const pairs = walk(d.nodes);
    expect(pairs.length).toBeGreaterThan(5);
    for (const ids of pairs) {
      const { out, inverse } = both(fixture, wrap(ids, { id: "zz-group" }));
      expect(applyOpsToSource(out, inverse), ids.join(",")).toBe(fixture);
    }
  });
});

describe("property: matches core for arbitrary siblings, comments and notations", () => {
  /** One item: a single flow line or two block lines, possibly with a comment above. */
  const item = (id: string, block: boolean, comment: boolean, blank: boolean): string[] => [
    ...(blank ? [""] : []),
    ...(comment ? [`  # ${id} note`] : []),
    ...(block ? [`  - id: ${id}`, `    label: L${id}`] : [`  - {id: ${id}}`]),
  ];

  it("any subset and order: io = core, inverse restores the tree; contiguous in order, bytes (≥300 runs)", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ block: fc.boolean(), comment: fc.boolean(), blank: fc.boolean() }), { minLength: 1, maxLength: 7 }),
        fc.infiniteStream(fc.nat()),
        (shapes, rnd) => {
          const ids = shapes.map((_, i) => `n${i}`);
          const src = ["version: 1", "nodes:", ...shapes.flatMap((s, i) => item(ids[i]!, s.block, s.comment, s.blank)), ""].join("\n");
          const it = rnd[Symbol.iterator]();
          const pick = ids.filter(() => it.next().value! % 2 === 0);
          if (pick.length === 0) pick.push(ids[0]!);
          const order = [...pick].sort(() => (it.next().value! % 2 === 0 ? 1 : -1));
          const { out, inverse } = both(src, wrap(order));
          const back = applyOpsToSource(out, inverse);
          expect(data(back)).toEqual(data(src));
          const idx = order.map((id) => ids.indexOf(id));
          const contiguousInOrder = idx.every((v, k) => k === 0 || v === idx[k - 1]! + 1);
          if (contiguousInOrder) expect(back).toBe(src);
        },
      ),
      { numRuns: 300 },
    );
  });
});
