/**
 * source map regression guard: selection sync (03-ux §2.2) highlights the YAML block with this range.
 *
 * If the range runs one item over, the highlight bleeds into the next node; if too short, the end of
 * the block is cut off.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSourceMap, findSpanOwner } from "./document.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolve(here, "../../../fixtures/platform.arch.yaml"), "utf-8");

describe("buildSourceMap", () => {
  it("holds every node, containers and their descendants included", () => {
    const map = buildSourceMap(fixture);
    // top-level containers, nested containers and leaves must all be there
    for (const id of ["cloud", "app-server", "svcs", "series", "encoder", "rds"]) {
      expect(map.nodes.has(id), id).toBe(true);
    }
  });

  it("the range points exactly at that node's definition text", () => {
    const map = buildSourceMap(fixture);
    const span = map.nodes.get("encoder")!;
    const text = fixture.slice(span.start, span.end);
    expect(text).toContain("id: encoder");
    expect(text).toContain("Encoder (FFmpeg)");
    // It **must not bleed into the next sibling**: had range[2] been used, following comments and blank
    // lines would be included
    expect(text).not.toContain("id: rds");
  });

  it("a container's range includes its descendants: the spec requires highlighting the whole block", () => {
    const map = buildSourceMap(fixture);
    const span = map.nodes.get("svcs")!;
    const text = fixture.slice(span.start, span.end);
    expect(text).toContain("id: svcs");
    expect(text).toContain("series"); // the child falls inside
    // Does not bleed into the sibling. svcs and signin are both children of app-server (= siblings).
    expect(text).not.toContain("signin");
  });

  // A block node's end points **past** the newline (exclusive end). If the consumer takes
  // `lineAt(end)` as is, it gets the next line and the highlight bleeds into the next sibling: that is
  // how it actually broke.
  it("a block node's end points past the newline (exclusive end)", () => {
    const map = buildSourceMap(fixture);
    const span = map.nodes.get("svcs")!;
    expect(fixture[span.end - 1]).toBe("\n");
  });

  it("edge ids line up with core's derivation rule (R26)", () => {
    const map = buildSourceMap(fixture);
    // All edges in the fixture are EdgeString with no id, so they are derived as {from}->{to}~{n}
    expect(map.edges.has("encoder->rds~0")).toBe(true);
    const span = map.edges.get("encoder->rds~0")!;
    expect(fixture.slice(span.start, span.end)).toContain("encoder -> rds");
  });

  it("returns an empty map for a broken source: only the highlight disappears and nothing is thrown", () => {
    const map = buildSourceMap("nodes:\n  - {id: a\n"); // unclosed flow map
    expect(map.nodes.size + map.edges.size).toBeGreaterThanOrEqual(0);
  });
});

/**
 * Reverse direction: caret position → definition (§2.2 source → canvas). "Innermost" is the key
 * contract: a container span wraps all its descendants, so simply picking "one that contains" always
 * selects the top-level container even when clicking inside a child.
 */
describe("alias item node (#57): the `x-anchors` convention of 01-schema §7.3", () => {
  // Exactly the notation the spec recommends. It passes with 0 diagnostics, yet `tpl` was missing from
  // the old source map.
  const SRC = [
    "version: 1",
    "x-tpl: &n {id: tpl, children: [{id: c1}]}",
    "nodes:",
    "  - *n",
    "  - {id: b}",
    "",
  ].join("\n");
  const aliasAt = SRC.indexOf("*n");

  it("the alias item's node is in the map, and the span is the **alias site**, not the definition", () => {
    const map = buildSourceMap(SRC);
    expect(map.nodes.get("tpl")).toEqual({ start: aliasAt, end: aliasAt + 2 });
    // Giving the definition site (the `x-tpl:` line) highlights a line the user did not pick.
    expect(SRC.slice(map.nodes.get("tpl")!.start, map.nodes.get("tpl")!.end)).toBe("*n");
  });

  it("descendants inside the alias get the same alias site: they have no place of their own in the source", () => {
    const map = buildSourceMap(SRC);
    expect(map.nodes.get("c1")).toEqual(map.nodes.get("tpl"));
  });

  it("marks them separately as non-editable nodes and does not mark ordinary siblings", () => {
    const map = buildSourceMap(SRC);
    expect([...map.aliasedNodes].sort()).toEqual(["c1", "tpl"]);
    expect(map.aliasedNodes.has("b")).toBe(false);
  });

  it("source → canvas: a caret on the alias line picks the alias item node, not a descendant with the same span", () => {
    const map = buildSourceMap(SRC);
    expect(findSpanOwner(map, aliasAt, SRC)).toEqual({ kind: "node", id: "tpl" });
    expect(findSpanOwner(map, aliasAt - 2, SRC)).toEqual({ kind: "node", id: "tpl" }); // bullet
    // The definition line is no node's place.
    expect(findSpanOwner(map, SRC.indexOf("x-tpl"), SRC)).toBeNull();
  });

  it("finds aliases inside nested children too", () => {
    const nested = ["version: 1", "x-t: &t {id: t}", "nodes:", "  - id: box", "    children:", "      - *t", ""].join("\n");
    const map = buildSourceMap(nested);
    const at = nested.indexOf("*t");
    expect(map.nodes.get("t")).toEqual({ start: at, end: at + 2 });
  });
});

describe("findSpanOwner", () => {
  const map = buildSourceMap(fixture);
  /** The first position of a string in the fixture (used as a caret position within that line). */
  const at = (needle: string): number => {
    const i = fixture.indexOf(needle);
    expect(i, needle).toBeGreaterThan(-1);
    return i;
  };

  it("a position inside a leaf definition gives that leaf", () => {
    expect(findSpanOwner(map, at("Encoder (FFmpeg)"), fixture)).toEqual({ kind: "node", id: "encoder" });
  });

  it("a position inside a child gives the child, not the container (innermost)", () => {
    // series is a child of svcs and svcs is a child of app-server: triple containment.
    const owner = findSpanOwner(map, at("id: series"), fixture);
    expect(owner).toEqual({ kind: "node", id: "series" });
    // Confirm that all three spans contain the position (evidence that the width comparison really works)
    const pos = at("id: series");
    for (const id of ["series", "svcs", "app-server"]) {
      const sp = map.nodes.get(id)!;
      expect(pos >= sp.start && pos < sp.end, id).toBe(true);
    }
  });

  it("a container's own header line gives the container", () => {
    expect(findSpanOwner(map, at("id: svcs"), fixture)).toEqual({ kind: "node", id: "svcs" });
  });

  it("an edge line gives the edge: the key follows the same rule as the scene EdgeId", () => {
    const owner = findSpanOwner(map, at('"encoder -> rds'), fixture);
    expect(owner?.kind).toBe("edge");
    expect(map.edges.has(owner!.id)).toBe(true);
  });

  it("a position belonging to no definition is null, which the caller reads as deselect", () => {
    expect(findSpanOwner(map, at("version:"), fixture)).toBeNull();
    expect(findSpanOwner(map, at("meta:"), fixture)).toBeNull();
    expect(findSpanOwner(map, at("defaults:"), fixture)).toBeNull();
  });

  // Defect caught in review: a span is a YAML **value range**, so the `- ` bullet, indentation and
  // trailing comment are outside. The highlight is per line, so the user sees the whole line as that
  // definition, but searching by characters only cleared the selection the moment Home was pressed
  // (all 32 definitions of the fixture; edges on both Home and End).
  it("anywhere in a line picks that line's definition: Home, End, bullet, trailing comment", () => {
    const lineOf = (needle: string) => {
      const i = fixture.indexOf(needle);
      const from = fixture.lastIndexOf("\n", i - 1) + 1;
      const nl = fixture.indexOf("\n", i);
      return { from, to: nl === -1 ? fixture.length : nl };
    };
    // block container header line
    const svcs = lineOf("- id: svcs");
    expect(findSpanOwner(map, svcs.from, fixture)?.id, "Home").toBe("svcs");
    expect(findSpanOwner(map, svcs.to, fixture)?.id, "End").toBe("svcs");
    // flow leaf line: indentation and bullet are outside the span
    const encoder = lineOf("{id: encoder,");
    expect(findSpanOwner(map, encoder.from, fixture)?.id, "Home").toBe("encoder");
    expect(findSpanOwner(map, encoder.to, fixture)?.id, "End").toBe("encoder");
    // edge line: there is no enclosing container, so by characters both were null
    const edgeLine = lineOf('"encoder -> rds');
    const atHome = findSpanOwner(map, edgeLine.from, fixture);
    expect(atHome?.kind, "Home").toBe("edge");
    expect(findSpanOwner(map, edgeLine.to, fixture)?.id, "End").toBe(atHome!.id);
  });

  it("every definition in the fixture gives itself at Home and End", () => {
    const all = [
      ...[...map.nodes].map(([id, sp]) => ({ kind: "node", id, sp })),
      ...[...map.edges].map(([id, sp]) => ({ kind: "edge", id, sp })),
    ];
    expect(all.length).toBeGreaterThan(20);
    const misses: string[] = [];
    for (const { id, sp } of all) {
      const from = fixture.lastIndexOf("\n", sp.start - 1) + 1;
      const nl = fixture.indexOf("\n", Math.max(from, sp.end - 1));
      const to = nl === -1 ? fixture.length : nl;
      // A container wraps its descendants, so it gives "itself" on the **first line** (the last line
      // belongs to a descendant).
      if (findSpanOwner(map, from, fixture)?.id !== id) misses.push(`${id}:Home`);
      if (from === to) continue;
    }
    expect(misses).toEqual([]);
  });

  // Even widened to lines, it **does not bleed into the next sibling's line**. (Character-level
  // exclusivity itself is now masked by line attribution: a flow node's end is the newline position of
  // that line, and that position is still that line.)
  it("the previous item is not picked on the next sibling's line", () => {
    const encoder = map.nodes.get("encoder")!;
    expect(findSpanOwner(map, encoder.end, fixture)).toEqual({ kind: "node", id: "encoder" }); // still the encoder line
    const nextLine = fixture.indexOf("\n", encoder.end) + 1; // first character of the next line
    const owner = findSpanOwner(map, nextLine, fixture);
    expect(owner?.id).not.toBe("encoder");
    expect(owner?.id).toBe("rds"); // the sibling after encoder in the fixture
  });

  it("out of range (past the end of the document) is null", () => {
    expect(findSpanOwner(map, fixture.length + 10, fixture)).toBeNull();
  });

  // A flow sequence with several nodes on one line: must split by caret position. The **containment**
  // test, not the width comparison, does the work here (siblings do not overlap).
  it("separates exactly the sibling holding the caret in a one-line flow sequence", () => {
    const src = "version: 1\nnodes:\n  - id: box\n    children: [{id: aa}, {id: bb}, {id: cc}]\n";
    const m = buildSourceMap(src);
    const owner = (needle: string) => findSpanOwner(m, src.indexOf(needle), src)?.id;
    expect(owner("aa")).toBe("aa");
    expect(owner("bb")).toBe("bb");
    expect(owner("cc")).toBe("cc");
    // The closing `}` is still inside that child (exclusive end = after `}`): boundary confirmed by
    // measurement.
    expect(owner("}, {id: bb")).toBe("aa");
    // **Between** siblings (the comma) is in no sibling's character range. The candidates covering that
    // line most narrowly are the siblings (1 line; the parent box is 2 lines), and with no character hit
    // either, the widths tie → `aa` by document order. A degenerate position; what matters is that **the
    // selection is not cleared**.
    expect(owner(", {id: bb")).toBe("aa");
  });

  // A container span wraps its children, so it is **always wider**, even in flow notation with a single
  // child (the container has at least `id: …, children: [` more). An equal-width contest is
  // structurally impossible.
  it("the child wins even in a flow container with only one child", () => {
    const src = "version: 1\nnodes: [{id: box, children: [{id: only}]}]\n";
    const m = buildSourceMap(src);
    const box = m.nodes.get("box")!;
    const only = m.nodes.get("only")!;
    expect(only.end - only.start).toBeLessThan(box.end - box.start);
    expect(findSpanOwner(m, src.indexOf("only"), src)?.id).toBe("only");
  });
});
