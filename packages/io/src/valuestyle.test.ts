/**
 * Value notation preservation (01-schema §10.1·§10.2, backlog #50).
 *
 * The schema allows two or more notations for `vec2` and `size` (`{x,y}` | `[x,y]`), but the writer
 * wrote looking only at the shape of the JS value. So **dragging once** a node written as
 * `position: [280, 20]` changed the notation to a map, mixing punctuation changes into a diff where
 * only the value should change (undo does not bring it back either). This file locks that contract.
 *
 * What is kept is the **collection kind** (sequence as sequence, map as map) and **block/flow style**.
 * The latter is #51, which was not a matter of notation taste but **silent information loss**: see the
 * header comment of the `#51` section below.
 *
 * The lower half is **guard** tests. Keeping the notation requires judging "is this object a position
 * pair", and if that judgment is loose, data disappears (folding `{x,y,z}` into `[x,y]` loses `z`). A
 * mutant sweep revealed that all of those guards were unprotected, so they were added: only 1 of 8 was
 * detected.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import * as YAML from "yaml";
import type { DocPatchOp } from "@archflow/core";
import { applyOpsToSource, parseDocument } from "./document.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolvePath(here, "../../../fixtures/platform.arch.yaml"), "utf-8");

/** A document with a single node: `lines` is the body of that node. */
const doc = (lines: string[]): string =>
  ["version: 1", "nodes:", "  - id: a", "    label: A", ...lines.map((l) => `    ${l}`), "  - {id: b, label: B}", ""].join("\n");

const setA = (field: string, value: unknown): DocPatchOp => ({ op: "node.set", id: "a", field: field as never, value });

/** Only the lines where that field is written. Narrows the notation comparison. */
const fieldLines = (src: string, field: string): string[] => {
  const out: string[] = [];
  const lines = src.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (!new RegExp(`(^|[{,\\s])${field}:`).test(lines[i]!)) continue;
    out.push(lines[i]!);
    // for a block value, the following indented lines too
    for (let j = i + 1; j < lines.length && /^\s{6,}(-|[a-z]+:)/.test(lines[j]!); j++) out.push(lines[j]!);
  }
  return out;
};

describe("position: keeps the collection kind that was written", () => {
  it("sequence shorthand goes out as a sequence", () => {
    const out = applyOpsToSource(doc(["position: [280, 20]"]), [setA("position", { x: 300, y: 40 })]);
    expect(fieldLines(out, "position")).toEqual(["    position: [300, 40]"]);
  });

  it("map notation goes out as a map, with no normalization in the reverse direction either", () => {
    const out = applyOpsToSource(doc(["position: {x: 280, y: 20}"]), [setA("position", { x: 300, y: 40 })]);
    expect(fieldLines(out, "position")).toEqual(["    position: {x: 300, y: 40}"]);
  });

  it("keeps it inside a flow map node too, the notation the fixture uses", () => {
    const src = "version: 1\nnodes:\n  - {id: a, label: A, position: [40, 470], variant: external}\n";
    const out = applyOpsToSource(src, [setA("position", { x: 1, y: 2 })]);
    expect(out).toBe("version: 1\nnodes:\n  - {id: a, label: A, position: [1, 2], variant: external}\n");
  });

  it("does not lose end-of-line comments", () => {
    const out = applyOpsToSource(doc(["position: [280, 20]   # value tuned by hand"]), [setA("position", { x: 300, y: 40 })]);
    expect(fieldLines(out, "position")).toEqual(["    position: [300, 40]   # value tuned by hand"]);
  });

  it("a block sequence stays a block sequence (#51)", () => {
    const out = applyOpsToSource(doc(["position:", "  - 280", "  - 20"]), [setA("position", { x: 300, y: 40 })]);
    expect(fieldLines(out, "position")).toEqual(["    position:", "      - 300", "      - 40"]);
  });

  it("a block map stays a block map (#51)", () => {
    const out = applyOpsToSource(doc(["position:", "  x: 280", "  y: 20"]), [setA("position", { x: 300, y: 40 })]);
    expect(fieldLines(out, "position")).toEqual(["    position:", "      x: 300", "      y: 40"]);
  });

  it("a **new addition** is a flow map, as there is no source to keep (§10.1)", () => {
    const out = applyOpsToSource(doc(["variant: external"]), [setA("position", { x: 300, y: 40 })]);
    expect(fieldLines(out, "position")).toEqual(["    position: {x: 300, y: 40}"]);
  });
});

describe("size: the same rule + `auto` has no notation", () => {
  it("a sequence stays a sequence", () => {
    const out = applyOpsToSource(doc(["size: [160, 84]"]), [setA("size", { w: 200, h: 100 })]);
    expect(fieldLines(out, "size")).toEqual(["    size: [200, 100]"]);
  });

  it("a map stays a map", () => {
    const out = applyOpsToSource(doc(["size: {w: 160, h: 84}"]), [setA("size", { w: 200, h: 100 })]);
    expect(fieldLines(out, "size")).toEqual(["    size: {w: 200, h: 100}"]);
  });

  it("`auto` cannot be expressed as a sequence, so it is written as a scalar", () => {
    const out = applyOpsToSource(doc(["size: [160, 84]"]), [setA("size", "auto")]);
    expect(fieldLines(out, "size")).toEqual(["    size: auto"]);
  });

  it("the size shorthand breaks if the `w/h` pair is not accepted: catches that regression", () => {
    // Reverting to accept only x/y turns the first case above into `{w: 200, h: 100}`.
    const out = applyOpsToSource(doc(["size: [160, 84]"]), [setA("size", { w: 200, h: 100 })]);
    expect(out).not.toContain("{w:");
  });
});

describe("waypoints: the notation is **inside the array**", () => {
  const edgeDoc = (wp: string): string =>
    [
      "version: 1",
      "nodes:",
      "  - {id: a, label: A}",
      "  - {id: b, label: B}",
      "edges:",
      "  - from: a",
      "    to: b",
      `    waypoints: ${wp}`,
      "",
    ].join("\n");
  const setWp = (value: unknown): DocPatchOp => ({ op: "edge.set", id: "a->b~0", field: "waypoints" as never, value });

  it("keeps shorthand per item", () => {
    const out = applyOpsToSource(edgeDoc("[[100, 200], [300, 400]]"), [
      setWp([
        { x: 110, y: 200 },
        { x: 300, y: 400 },
      ]),
    ]);
    expect(fieldLines(out, "waypoints")).toEqual(["    waypoints: [[110, 200], [300, 400]]"]);
  });

  it("a map item stays a map", () => {
    const out = applyOpsToSource(edgeDoc("[{x: 100, y: 200}]"), [setWp([{ x: 110, y: 200 }])]);
    expect(fieldLines(out, "waypoints")).toEqual(["    waypoints: [{x: 110, y: 200}]"]);
  });

  it("keeps each item's own notation when mixed", () => {
    const out = applyOpsToSource(edgeDoc("[[100, 200], {x: 300, y: 400}]"), [
      setWp([
        { x: 110, y: 200 },
        { x: 300, y: 410 },
      ]),
    ]);
    expect(fieldLines(out, "waypoints")).toEqual(["    waypoints: [[110, 200], {x: 300, y: 410}]"]);
  });

  it("when items are added, those with no counterpart in the source use the default notation", () => {
    const out = applyOpsToSource(edgeDoc("[[100, 200]]"), [
      setWp([
        { x: 100, y: 200 },
        { x: 300, y: 400 },
      ]),
    ]);
    expect(fieldLines(out, "waypoints")).toEqual(["    waypoints: [[100, 200], {x: 300, y: 400}]"]);
  });
});

describe("guard: does the judgment for keeping notation avoid losing data", () => {
  it("does not fold an object with three keys: folding would lose the third key", () => {
    const out = applyOpsToSource(doc(["meta: [1, 2]"]), [setA("meta", { x: 3, y: 4, z: 5 })]);
    // had it been folded into an array, z would be gone
    expect(out).toContain("z: 5");
    // `data` of `parseDocument` is `unknown`: re-parse and check that the value survived.
    const data = parseDocument(out).data as { nodes?: { meta?: unknown }[] };
    expect(data.nodes?.[0]?.meta).toEqual({ x: 3, y: 4, z: 5 });
  });

  it("does not fold an object that is not a position pair", () => {
    const out = applyOpsToSource(doc(["meta: [1, 2]"]), [setA("meta", { a: 1, b: 2 })]);
    expect(fieldLines(out, "meta")).toEqual(["    meta: {a: 1, b: 2}"]);
  });

  it("does not fold non-finite numbers: `[NaN, 1]` is not a schema number", () => {
    const out = applyOpsToSource(doc(["position: [280, 20]"]), [setA("position", { x: Number.NaN, y: 1 })]);
    expect(out).not.toContain("NaN");
    expect(fieldLines(out, "position")).toEqual(["    position: {x: null, y: 1}"]);
  });

  it("does not apply array notation to a sequence that does not have 2 elements", () => {
    const out = applyOpsToSource(doc(["meta: [1, 2, 3]"]), [setA("meta", { x: 9, y: 8 })]);
    expect(fieldLines(out, "meta")).toEqual(["    meta: {x: 9, y: 8}"]);
  });

  it("does not apply it to a non-numeric 2-element sequence either", () => {
    const out = applyOpsToSource(doc(["tags: [svc, ops]"]), [setA("tags", { x: 1, y: 2 })]);
    expect(fieldLines(out, "tags")).toEqual(["    tags: {x: 1, y: 2}"]);
  });
});

/**
 * #51: a value written as block stays block.
 *
 * **This section is the only safety net.** A wrongly written block is not caught by re-parsing
 * (measured: a body indented one level short gives `errors=0` but `position: null`, with `x`/`y`
 * leaking to the node level): both the corruption guard and the studio's post-patch revalidation
 * (which looks at the core in-memory document) stay silent. So **assert the bytes**.
 *
 * Half of it checks not "keeps the block" but **"does not touch the key line"**. That was the substance
 * of #51: the old path swapped from right after the colon and **silently erased** the end-of-line
 * comment, anchor and tag in front of the value (0 re-parse errors). A flow value on the same line was
 * replaced in place and was fine, so the loss was an asymmetry of block values only.
 */
describe("#51 block notation preservation", () => {
  const setB = (field: string, value: unknown): DocPatchOp => ({ op: "node.set", id: "a", field: field as never, value });
  const one = (body: string[]): string => ["version: 1", "nodes:", "  - id: a", ...body, ""].join("\n");

  it("the indent width follows what the document used: 4 spaces stay 4", () => {
    const src = one(["    position:", "        x: 280", "        y: 20", "    label: A"]);
    expect(applyOpsToSource(src, [setB("position", { x: 300, y: 40 })])).toBe(
      one(["    position:", "        x: 300", "        y: 40", "    label: A"]),
    );
  });

  it("a block sequence in the same column as its key stays in that column", () => {
    const src = one(["    position:", "    - 280", "    - 20", "    label: A"]);
    expect(applyOpsToSource(src, [setB("position", { x: 300, y: 40 })])).toBe(
      one(["    position:", "    - 300", "    - 40", "    label: A"]),
    );
  });

  it("the key's end-of-line comment survives: the old path silently erased it", () => {
    const src = one(["    position: # value tuned by hand", "      x: 280", "      y: 20"]);
    expect(applyOpsToSource(src, [setB("position", { x: 300, y: 40 })])).toBe(
      one(["    position: # value tuned by hand", "      x: 300", "      y: 40"]),
    );
  });

  it("the anchor survives: erasing it kills the aliases pointing at it", () => {
    const src = one(["    position: &p", "      x: 280", "      y: 20"]);
    expect(applyOpsToSource(src, [setB("position", { x: 300, y: 40 })])).toBe(
      one(["    position: &p", "      x: 300", "      y: 40"]),
    );
  });

  it("the tag survives", () => {
    const src = one(["    position: !!map", "      x: 280", "      y: 20"]);
    expect(applyOpsToSource(src, [setB("position", { x: 300, y: 40 })])).toBe(
      one(["    position: !!map", "      x: 300", "      y: 40"]),
    );
  });

  it("a following comment in the **same column** as the value survives: the end is `valR[1]`", () => {
    // This comment is in `r1..r2` of the value range (measured `[48, 64, 84]`). Ending at `r2` would newly
    // kill it.
    const src = one(["    position:", "      x: 280", "      y: 20", "      # comment after the value", "    label: A"]);
    expect(applyOpsToSource(src, [setB("position", { x: 300, y: 40 })])).toBe(
      one(["    position:", "      x: 300", "      y: 40", "      # comment after the value", "    label: A"]),
    );
  });

  it("the indent width of nested maps follows the document too: 4 spaces all the way in", () => {
    const src = one(["    meta:", "        inner:", "            k: 1", "    label: A"]);
    expect(applyOpsToSource(src, [setB("meta", { inner: { k: 2 } })])).toBe(
      one(["    meta:", "        inner:", "            k: 2", "    label: A"]),
    );
  });

  it("a sequence item body uses the 2 columns of `- `, not the document width", () => {
    // A map goes down 4 columns, but a sequence item is structurally +2 because the dash takes exactly 2.
    const src = one(["    meta:", "        - - 1", "          - 2", "    label: A"]);
    expect(applyOpsToSource(src, [setB("meta", [[9, 8]])])).toBe(
      one(["    meta:", "        - - 9", "          - 8", "    label: A"]),
    );
  });

  it("does not write an empty map as block: leaving just `meta:` gives `null`", () => {
    const src = one(["    meta:", "      k: 1", "    label: A"]);
    expect(applyOpsToSource(src, [setB("meta", {})])).toBe(one(["    meta: {}", "    label: A"]));
  });

  it("does not create a newline at the end of a file that has none", () => {
    const src = "version: 1\nnodes:\n  - id: a\n    position:\n      x: 280\n      y: 20";
    expect(applyOpsToSource(src, [setB("position", { x: 300, y: 40 })])).toBe(
      "version: 1\nnodes:\n  - id: a\n    position:\n      x: 300\n      y: 40",
    );
  });

  it("a CRLF document gets CRLF on new lines too (R32)", () => {
    const src = "version: 1\r\nnodes:\r\n  - id: a\r\n    position:\r\n      x: 280\r\n      y: 20\r\n    label: A\r\n";
    const out = applyOpsToSource(src, [setB("position", { x: 300, y: 40 })]);
    expect(out).toBe("version: 1\r\nnodes:\r\n  - id: a\r\n    position:\r\n      x: 300\r\n      y: 40\r\n    label: A\r\n");
    expect(out.split("\n").filter((l) => l.length > 0 && !l.endsWith("\r"))).toEqual([]);
  });

  it("waypoints keeps the outer block and **the inner notation separately**", () => {
    const base = (wp: string[]) =>
      ["version: 1", "nodes:", "  - {id: a}", "  - {id: b}", "edges:", "  - from: a", "    to: b", "    waypoints:", ...wp, ""].join("\n");
    const set: DocPatchOp = { op: "edge.set", id: "a->b~0", field: "waypoints" as never, value: [[10, 20], [30, 40]] };
    expect(applyOpsToSource(base(["      - [100, 200]", "      - [300, 400]"]), [set])).toBe(
      base(["      - [10, 20]", "      - [30, 40]"]),
    );
    expect(applyOpsToSource(base(["      - - 100", "        - 200", "      - - 300", "        - 400"]), [set])).toBe(
      base(["      - - 10", "        - 20", "      - - 30", "        - 40"]),
    );
  });

  it("when items outnumber the source, new items go out as flow: there is no notation to keep", () => {
    const base = (wp: string[]) =>
      ["version: 1", "nodes:", "  - {id: a}", "  - {id: b}", "edges:", "  - from: a", "    to: b", "    waypoints:", ...wp, ""].join("\n");
    const out = applyOpsToSource(base(["      - [100, 200]"]), [
      { op: "edge.set", id: "a->b~0", field: "waypoints" as never, value: [[10, 20], [30, 40], [50, 60]] },
    ]);
    expect(out).toBe(base(["      - [10, 20]", "      - [30, 40]", "      - [50, 60]"]));
  });

  it("block cannot be kept when the kind changes: falls back to flow", () => {
    const src = one(["    size:", "      w: 160", "      h: 84"]);
    expect(applyOpsToSource(src, [setB("size", "auto")])).toBe(one(["    size: auto"]));
  });

  it("a block **scalar** does not enter the block branch: its range starts on the key line", () => {
    const src = one(["    label: |-", "      two lines", "      label"]);
    // Hangul and spaces are now written unquoted (#84). What this checks is that a block scalar folds
    // into one line.
    expect(applyOpsToSource(src, [setB("label", "new label")])).toBe(one(["    label: new label"]));
  });

  it("does not write an alias slot as a block: the value sits on the key line, so inserting one breaks it", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: a",
      "    position: &p",
      "      x: 1",
      "      y: 2",
      "  - id: b",
      "    position: *p",
      "",
    ].join("\n");
    const out = applyOpsToSource(src, [{ op: "node.set", id: "b", field: "position" as never, value: { x: 9, y: 9 } }]);
    expect(out).toContain("    position: {x: 9, y: 9}\n");
    expect(YAML.parseDocument(out).errors).toHaveLength(0);
  });

  it("does not write an empty collection as a block: a bare `tags:` would become `null`, not `[]`", () => {
    const src = one(["    tags:", "      - svc", "      - ops"]);
    const out = applyOpsToSource(src, [setB("tags", [])]);
    expect(out).toBe(one(["    tags: []"]));
    expect((parseDocument(out).data as { nodes: { tags: unknown }[] }).nodes[0]!.tags).toEqual([]);
  });

  it("does not preserve the source **key order**: keys follow the value's order (as flow already did)", () => {
    const block = one(["    position:", "      y: 20", "      x: 280"]);
    expect(applyOpsToSource(block, [setB("position", { x: 300, y: 40 })])).toBe(
      one(["    position:", "      x: 300", "      y: 40"]),
    );
    // Control: flow behaves the same. A block only makes this visible as a multi-line diff; it is not
    // a new defect.
    const flow = one(["    position: {y: 20, x: 280}"]);
    expect(applyOpsToSource(flow, [setB("position", { x: 300, y: 40 })])).toBe(one(["    position: {x: 300, y: 40}"]));
  });

  it("reparsing cannot catch a wrongly written block, so this section asserts the bytes", () => {
    // A body indented one level too little. Zero YAML errors, yet the value is completely different.
    const broken = "version: 1\nnodes:\n  - id: a\n    position:\n    x: 9\n    y: 9\n    label: A\n";
    const d = YAML.parseDocument(broken);
    expect(d.errors).toHaveLength(0);
    expect(d.toJS()).toEqual({ version: 1, nodes: [{ id: "a", position: null, x: 9, y: 9, label: "A" }] });
  });
});

/**
 * #84: **non-ASCII strings and strings with spaces are not quoted.**
 *
 * `isPlainSafe` first required a match of `/^[A-Za-z][A-Za-z0-9_-]*$/`, so it was far narrower
 * than the plain scalars YAML allows. Measured: of the **32** `label`/`sublabel`/`endpoint` values
 * that the fixtures write unquoted, **25** would be quoted by that rule. The shipped label editing
 * (#66) was adding quotes to those lines every time in Korean documents.
 *
 * Now the only question is **whether writing it as is and reading it back gives the same string**.
 * The slot is asked as **flow** (the strictest place), because the same output goes both after
 * `key: …` and inside `{…}`, and in measurements everything that passes in flow also passes in
 * block.
 */
describe("#84 quotes only when needed", () => {
  const label = (v: unknown) => applyOpsToSource(doc(["variant: external"]), [setA("label", v)]);

  it("does not quote Hangul, spaces, parentheses or slashes: these are the forms the fixtures use", () => {
    for (const v of ["Reverse proxy", "AWS production", "App server (EC2)", "/auth/session", "サーバー", "Core ⚡"]) {
      expect(fieldLines(label(v), "label"), v).toEqual([`    label: ${v}`, "  - {id: b, label: B}"]);
    }
  });

  it("reads back as the same string: dropping the quotes loses nothing", () => {
    for (const v of ["Reverse proxy", "App server (EC2)", "/auth/session", "a:b", "a#b"]) {
      const data = parseDocument(label(v)).data as { nodes: { label: unknown }[] };
      expect(data.nodes[0]!.label, v).toBe(v);
    }
  });

  it("**still quotes whatever would break**, as determined by asking the parser", () => {
    const evil = ["a: b", "a #b", "- a", "? a", '"a', "a ", "true", "12", "", "a, b", "a [b]", "a {b}"];
    for (const v of [...evil, "a}, injected: 1", "&anchor", "*alias", "!!str x", "line1\nline2"]) {
      const out = label(v);
      expect(YAML.parseDocument(out).errors, v).toEqual([]);
      const data = parseDocument(out).data as { nodes: { label: unknown }[] };
      expect(data.nodes[0]!.label, v).toBe(v); // The value survives intact
    }
  });

  it("a string with flow delimiters is safe **even inside flow**, which is why flow decides", () => {
    const src = "version: 1\nnodes:\n  - {id: a, label: X}\n";
    for (const v of ["a, b", "a [b]", "a {b}"]) {
      const out = applyOpsToSource(src, [{ op: "node.set", id: "a", field: "label" as never, value: v }]);
      expect(YAML.parseDocument(out).errors, v).toEqual([]);
      const data = parseDocument(out).data as { nodes: { label: unknown }[] };
      expect(data.nodes[0]!.label, v).toBe(v);
    }
  });

  it("applies the same test to keys: Hangul keys stay plain, keys with delimiters are quoted", () => {
    const out = applyOpsToSource(doc(["variant: external"]), [
      setA("meta", { "한글키": 1, "a,b": 2, "a b": 3, "a:b": 4, "a#b": 5, "a: b": 6 }),
    ]);
    expect(YAML.parseDocument(out).errors).toEqual([]);
    expect(out).toContain("한글키: 1");
    expect(out).toContain('"a,b": 2');
    expect(out).toContain("a b: 3");
    expect(out).toContain("a:b: 4");
    expect(out).toContain("a#b: 5");
    expect(out).toContain('"a: b": 6');
    const data = parseDocument(out).data as { nodes: { meta: Record<string, number> }[] };
    expect(data.nodes[0]!.meta).toEqual({ "한글키": 1, "a,b": 2, "a b": 3, "a:b": 4, "a#b": 5, "a: b": 6 });
  });

  it("also applies to values inside block notation (the #51 path)", () => {
    const src = ["version: 1", "nodes:", "  - id: a", "    meta:", "      k: old", ""].join("\n");
    const out = applyOpsToSource(src, [setA("meta", { k: "new value" })]);
    expect(out).toBe(["version: 1", "nodes:", "  - id: a", "    meta:", "      k: new value", ""].join("\n"));
  });
});

describe("a value diff changes only values across all fixtures", () => {
  it("moving a shorthand node changes **only the two numbers on its line**", () => {
    const out = applyOpsToSource(fixture, [{ op: "node.set", id: "nginx", field: "position", value: { x: 300, y: 40 } }]);
    const a = fixture.split("\n");
    const b = out.split("\n");
    expect(b.length).toBe(a.length);
    const changed = a.map((l, i) => (l === b[i] ? -1 : i)).filter((i) => i >= 0);
    expect(changed).toHaveLength(1);
    const [before, after] = [a[changed[0]!]!, b[changed[0]!]!];
    // Punctuation stays as is; only the numbers change
    expect(after.replace(/\d+/g, "#")).toBe(before.replace(/\d+/g, "#"));
    expect(after).toContain("[300, 40]");
  });

  it("other shorthand nodes that were not touched stay completely unchanged", () => {
    const out = applyOpsToSource(fixture, [{ op: "node.set", id: "nginx", field: "position", value: { x: 300, y: 40 } }]);
    expect(out).toContain("position: [40, 470]"); // user
    expect(out).toContain("position: [210, 470]"); // waf
  });
});

/**
 * **Zero-width value + end-of-line comment**: when a key with no value (`label:`) has an
 * end-of-line comment, the range of the parser's null value starts at `#`, so replacing the value
 * ate the space between the colon and `#`, and **the comment was absorbed into the value**
 * (measured while investigating backlog #11). Zero YAML errors, the damage guard passes, and the
 * meaning diverges from `core.applyOps`. This is silent value corruption, so this guard is the
 * only detector.
 */
describe("end-of-line comment on a zero-width value (#11)", () => {
  const set = (src: string, field: string, value: unknown) =>
    applyOpsToSource(src, [{ op: "node.set", id: "a", field: field as never, value } as DocPatchOp]);

  it("a string value does not absorb the comment", () => {
    const src = "version: 1\nnodes:\n  - id: a\n    label: # todo\n";
    const out = set(src, "label", "L");
    expect(out).toBe("version: 1\nnodes:\n  - id: a\n    label: L # todo\n");
    expect((YAML.parse(out) as { nodes: { label: string }[] }).nodes[0]!.label).toBe("L");
  });

  it("the same holds for numbers and booleans: absorption would even change the type (E104)", () => {
    const z = set("version: 1\nnodes:\n  - id: a\n    z: # later\n", "z", 5);
    expect((YAML.parse(z) as { nodes: { z: number }[] }).nodes[0]!.z).toBe(5);
    const c = set("version: 1\nnodes:\n  - id: a\n    collapsed: # comment\n", "collapsed", true);
    expect((YAML.parse(c) as { nodes: { collapsed: boolean }[] }).nodes[0]!.collapsed).toBe(true);
  });

  it("the same holds for flow collection values: the damage guard used to block them with MISSING_CHAR", () => {
    const src = "version: 1\nnodes:\n  - id: a\n    position: # comment\n";
    const out = set(src, "position", { x: 1, y: 2 });
    expect(YAML.parseDocument(out).errors).toEqual([]);
    expect(out).toContain("# comment");
  });

  it("a valueless key without a comment produces the same bytes as before", () => {
    expect(set("version: 1\nnodes:\n  - id: a\n    label:\n", "label", "L"))
      .toBe("version: 1\nnodes:\n  - id: a\n    label: L\n");
    // `~` (explicit null) has a width, so it keeps the in-place replacement path
    expect(set("version: 1\nnodes:\n  - id: a\n    label: ~\n", "label", "L"))
      .toBe("version: 1\nnodes:\n  - id: a\n    label: L\n");
  });

  it("the same holds for edge fields, on an edge that is not demoted", () => {
    // It has `waypoints`, so it is not demoted to an EdgeString. A demoted edge has its whole item
    // rewritten and loses the comment, but that is separate from the §10.1 condition "only when a
    // lossless round trip is confirmed".
    const src =
      "version: 1\nnodes: [{id: a}, {id: b}]\nedges:\n  - from: a\n    to: b\n    waypoints: [[1, 2]]\n    label: # comment\n";
    const out = applyOpsToSource(src, [{ op: "edge.set", id: "a->b~0", field: "label", value: "L" }]);
    expect(out).toContain("label: L # comment");
  });
});

/**
 * The path that adds a key to an empty **map**: the spot ADR 0003 left as "empty sequences were
 * fixed but empty maps were not verified" (backlog #11). Measured result: **there is no defect**.
 * No op inserts a key into a nested map at all (`NodeField`/`EdgeField` are flat, so
 * `node.set style` replaces the whole map value), and replacing an empty flow map also works.
 * It was not a defect, just unchecked, so the check is kept as a test.
 */
describe("putting a value into an empty map (#11: confirmed no defect)", () => {
  const cases: [string, string, string, unknown, string][] = [
    ["nested empty flow map", "version: 1\nnodes: [{id: a, style: {}}]\n", "style", { fill: "#eee" },
      'version: 1\nnodes: [{id: a, style: {fill: "#eee"}}]\n'],
    ["empty map in a block node", "version: 1\nnodes:\n  - id: a\n    layout: {}\n", "layout", { mode: "grid" },
      "version: 1\nnodes:\n  - id: a\n    layout: {mode: grid}\n"],
    ["empty map + trailing comment", "version: 1\nnodes:\n  - id: a\n    style: {} # later\n", "style", { fill: "#eee" },
      'version: 1\nnodes:\n  - id: a\n    style: {fill: "#eee"} # later\n'],
    // A multi-line empty flow map: the closing `}` is valid only if indented deeper than the parent
    // (at column 0 the input itself is BAD_INDENT. In that case the damage guard treats it as an
    // **existing error** and does not blame the patch, which is correct).
    ["multi-line empty map", "version: 1\nnodes:\n  - id: a\n    style: {\n      }\n", "style", { fill: "#eee" },
      'version: 1\nnodes:\n  - id: a\n    style: {fill: "#eee"}\n'],
  ];
  for (const [name, src, field, value, want] of cases) {
    it(name, () => {
      const out = applyOpsToSource(src, [{ op: "node.set", id: "a", field: field as never, value } as DocPatchOp]);
      expect(YAML.parseDocument(out).errors).toEqual([]);
      expect(out).toBe(want);
    });
  }

  it("loudly rejects an empty map where a collection belongs", () => {
    expect(() => applyOpsToSource("version: 1\nnodes:\n  - id: a\n    children: {}\n",
      [{ op: "node.add", parentId: "a", node: { id: "c" } }])).toThrow(/is not a sequence/);
    expect(() => applyOpsToSource("version: 1\nnodes: {}\n",
      [{ op: "node.add", parentId: null, node: { id: "c" } }])).toThrow();
  });
});
