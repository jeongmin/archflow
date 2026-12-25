/**
 * New key insertion position = canonical order (first bullet of 01-schema §10.2: backlog #20).
 *
 * > The order of existing keys is never rearranged; **only new keys** are inserted at the closest
 * > position in the canonical order table → diff stability.
 *
 * The repo had **not a single** test locking this contract. The new-key cases of `valuestyle.test.ts`
 * collect lines with a regex in `fieldLines`, so they are order-insensitive, and the semantic
 * equivalence and property tests compare `hashValue` (keys sorted), so they are immune in principle.
 * So the suite stayed green while the implementation inserted unconditionally **after the first
 * pair**: this file was written first and the implementation fixed afterwards.
 *
 * The SSOT of the order is `KNOWN_KEYS` (core). No separate constant was created: the same order
 * already appears four times in the code (schema declaration order, KNOWN_KEYS, the NodeDef interface,
 * the §3.1 table), so a fifth would add one more drift point. Instead `keyorder.sync` ties KNOWN_KEYS
 * to the schema declaration order.
 */
import { describe, expect, it } from "vitest";
import { KNOWN_KEYS, SCHEMA, type DocPatchOp } from "@archflow/core";
import { applyOpsToSource } from "./document.js";

/** Only the body lines of that node (indent 4 or more). Seeing the order as is needs a line array. */
const bodyOf = (src: string, id: string): string[] => {
  const lines = src.split("\n");
  const start = lines.findIndex((l) => l.includes(`id: ${id}`));
  if (start < 0) return [];
  const out = [lines[start]!];
  for (let i = start + 1; i < lines.length && /^\s{4,}\S/.test(lines[i]!) && !/^\s+- /.test(lines[i]!); i++) {
    out.push(lines[i]!);
  }
  return out;
};
/** Only the key names of the body, in order. */
const keysOf = (src: string, id: string): string[] =>
  bodyOf(src, id)
    .map((l) => /^\s*-?\s*([a-zA-Z][\w-]*):/.exec(l)?.[1])
    .filter((k): k is string => k !== undefined);

const blockNode = (lines: string[]): string =>
  ["version: 1", "nodes:", "  - id: a", ...lines.map((l) => `    ${l}`), "  - {id: z, label: Z}", ""].join("\n");
const setA = (field: string, value: unknown): DocPatchOp => ({ op: "node.set", id: "a", field: field as never, value });

describe("canonical order: a new key goes to its place in the order table (block map)", () => {
  it("`position` goes after `notes` and before `size`", () => {
    const out = applyOpsToSource(blockNode(["label: A", "notes: n", "size: auto", "children: []"]), [
      setA("position", { x: 1, y: 2 }),
    ]);
    expect(keysOf(out, "a")).toEqual(["id", "label", "notes", "position", "size", "children"]);
  });

  it("`variant` goes after `sublabel` and before `icon`, not after the first pair", () => {
    const out = applyOpsToSource(blockNode(["label: A", "sublabel: S", "icon: docker", "children: []"]), [
      setA("variant", "external"),
    ]);
    expect(keysOf(out, "a")).toEqual(["id", "label", "sublabel", "variant", "icon", "children"]);
  });

  it("the key last in the order table goes to the end", () => {
    const out = applyOpsToSource(blockNode(["label: A", "position: [1, 2]"]), [setA("style", { fill: "#fff" })]);
    expect(keysOf(out, "a")).toEqual(["id", "label", "position", "style"]);
  });

  it("goes in front of `children`, not pushed behind the child block", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: a",
      "    label: A",
      "    children:",
      "      - {id: kid, label: K}",
      "",
    ].join("\n");
    const out = applyOpsToSource(src, [setA("size", { w: 1, h: 2 })]);
    const lines = out.split("\n");
    expect(lines.findIndex((l) => l.includes("size:"))).toBeLessThan(lines.findIndex((l) => l.includes("children:")));
    // children unchanged
    expect(out).toContain("      - {id: kid, label: K}");
  });

  it("**does not rearrange existing keys**: a file written against the order table is left as is", () => {
    // `tags` comes after `endpoint` in the order table but is written after `layout` here (the fixture's
    // svcs is like that)
    const src = [
      "version: 1",
      "nodes:",
      "  - id: a",
      "    label: A",
      "    layout: {mode: row}",
      "    tags: [svc]",
      "    children: []",
      "",
    ].join("\n");
    const out = applyOpsToSource(src, [setA("variant", "band")]);
    // variant goes in after label, and the (out-of-order) existing order of layout and tags is preserved
    expect(keysOf(out, "a")).toEqual(["id", "label", "variant", "layout", "tags", "children"]);
  });

  it("a key not in the order table goes to the end: rank Infinity", () => {
    const out = applyOpsToSource(blockNode(["label: A", "position: [1, 2]"]), [setA("x-custom", 1)]);
    expect(keysOf(out, "a")).toEqual(["id", "label", "position", "x-custom"]);
  });

  it("several unknown keys stack at the end **in insertion order**: reverse order defect exposed by a mutant", () => {
    // Both ranks are Infinity, so with `<` as the anchor comparison the second goes **before** the first.
    const out = applyOpsToSource(blockNode(["label: A"]), [setA("x-a", 1), setA("x-b", 2)]);
    expect(keysOf(out, "a")).toEqual(["id", "label", "x-a", "x-b"]);
  });

  it("preserves indentation and end-of-line comments", () => {
    const src = ["version: 1", "nodes:", "  - id: a", "    label: A   # comment added by hand", "    children: []", ""].join("\n");
    const out = applyOpsToSource(src, [setA("variant", "external")]);
    expect(out).toContain("label: A   # comment added by hand");
    // The indentation must match the siblings: taken from the key column of the **first pair**, not the
    // anchor
    expect(out).toContain("\n    variant: external\n");
  });

  /**
   * **Pins a known defect (backlog #43) here**: the insertion path hardcodes the line terminator as
   * `\n`, so adding a new key to a CRLF document makes just that line LF. #20 did not create it (the
   * inserted text is unchanged).
   *
   * The store folds to LF when coming from disk and restores on save (#32), so it does not show on the
   * app path: the time to close #43 is when a consumer appears that uses `applyOpsToSource` directly on
   * a CRLF string. This check will fail then and give the signal.
   */
  it("a new line inserted into a CRLF document is still LF (#43)", () => {
    const src = ["version: 1", "nodes:", "  - id: a", "    label: A", "    children: []", ""].join("\r\n");
    const out = applyOpsToSource(src, [setA("variant", "external")]);
    expect(out).toContain("\n    variant: external\n");
    expect(out).not.toContain("\r\n    variant: external\r\n");
    // the CRLF of untouched lines stays
    expect(out).toContain("    label: A\r\n");
  });

  it("**does not steal the leading comment of the next key**: does not recreate the defect of backlog #38", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: a",
      "    label: A",
      "    # size is left on auto on purpose",
      "    size: auto",
      "",
    ].join("\n");
    const out = applyOpsToSource(src, [setA("notes", "n")]);
    // notes goes after label (order table: notes < position < size), and the comment must stay before size
    const lines = out.split("\n");
    const comment = lines.findIndex((l) => l.includes("# size is"));
    expect(lines[comment + 1]).toContain("size: auto");
  });
});

describe("canonical order: flow map", () => {
  it("inserts at the order table position within one line too", () => {
    const src = "version: 1\nnodes:\n  - {id: a, label: A, children: []}\n";
    const out = applyOpsToSource(src, [setA("position", { x: 1, y: 2 })]);
    expect(out).toBe("version: 1\nnodes:\n  - {id: a, label: A, position: {x: 1, y: 2}, children: []}\n");
  });

  it("appends a key that belongs last at the end (existing behavior kept)", () => {
    const src = "version: 1\nnodes:\n  - {id: a, label: A}\n";
    const out = applyOpsToSource(src, [setA("position", { x: 5, y: 6 })]);
    expect(out).toBe("version: 1\nnodes:\n  - {id: a, label: A, position: {x: 5, y: 6}}\n");
  });

  it("does not touch alignment spaces", () => {
    const src = "version: 1\nnodes:\n  - {id: a,   label: A,   children: []}\n";
    const out = applyOpsToSource(src, [setA("variant", "external")]);
    expect(out).toContain("{id: a,   label: A,   variant: external, children: []}");
  });
});

describe("canonical order: edge", () => {
  it("`label` goes after `tags` and before `fromSide`, without splitting from/to", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - {id: a}",
      "  - {id: b}",
      "edges:",
      "  - from: a",
      "    to: b",
      "    fromSide: top",
      "    waypoints: [[1, 2]]",
      "",
    ].join("\n");
    const out = applyOpsToSource(src, [{ op: "edge.set", id: "a->b~0", field: "label" as never, value: "L" }]);
    const keys = out
      .split("\n")
      .filter((l) => /^\s{4}[a-zA-Z]+:|^\s{2}- [a-zA-Z]+:/.test(l))
      .map((l) => /([a-zA-Z]+):/.exec(l)?.[1]);
    expect(keys).toEqual(["from", "to", "label", "fromSide", "waypoints"]);
  });
});

describe("SSOT of the order: KNOWN_KEYS ↔ schema declaration order", () => {
  /**
   * `KNOWN_KEYS` was originally an **allowed key list** for did-you-mean (schema.ts comment). #20 began
   * to use it as an **order contract** too, so if it diverges from the schema declaration order the
   * insertion position is silently wrong. This guard is the price of not creating a new constant.
   */
  const propsOf = (def: string): string[] =>
    Object.keys((SCHEMA.$defs as Record<string, { properties?: Record<string, unknown> }>)[def]?.properties ?? {});

  it("node: KNOWN_KEYS order == declaration order of the schema properties", () => {
    expect([...KNOWN_KEYS.node]).toEqual(propsOf("node"));
  });

  it("edge: the same", () => {
    expect([...KNOWN_KEYS.edge]).toEqual(propsOf("edge"));
  });

  it("view: the same", () => {
    expect([...KNOWN_KEYS.view]).toEqual(propsOf("view"));
  });

  it("the partial order given as an example in §10.2 actually holds", () => {
    const i = (k: string): number => (KNOWN_KEYS.node as readonly string[]).indexOf(k);
    for (const [a, b] of [
      ["id", "label"],
      ["label", "sublabel"],
      ["sublabel", "variant"],
      ["variant", "icon"],
      ["position", "size"],
      ["size", "layout"],
      ["layout", "children"],
    ] as const) {
      expect(i(a), `${a} < ${b}`).toBeLessThan(i(b));
    }
  });
});
