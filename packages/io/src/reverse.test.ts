/**
 * Source edit of `edge.reverse`: 03-ux §8.2 direction reversal (backlog #85).
 *
 * Three oracles:
 * 1. **Bytes**: reversal does not change the notation. A string edge down to the alignment columns, an
 *    object edge down to quotes and key order.
 * 2. **Agreement with core**: the canonical hashes of the `applyOps` result and the io result must be
 *    equal (the condition the studio checks on every dispatch). If they differ, the screen and the
 *    saved bytes diverge.
 * 3. **Round trip**: reversing a reversed edge again (the inverse op) returns the original bytes.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { applyOps, hashValue, reverseEdgeString, validate, type ArchDoc } from "@archflow/core";
import { applyOpsToSource, parseDocument } from "./document.js";

const HEAD = ["version: 1", "kinds:", "  access: {}", "  k: {}", "  x: {}", "  y: {}", "nodes:", "  - {id: user}", "  - {id: circle}", "  - {id: a}", "  - {id: bb}", "edges:"];
const docOf = (...edges: string[]) => [...HEAD, ...edges, ""].join("\n");

/** Runs io and core together and returns the resulting source: fails if the two diverge. */
function reverse(src: string, id: string): string {
  const next = applyOpsToSource(src, [{ op: "edge.reverse", id }]);
  const io = validate(parseDocument(next).data);
  expect(io.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const base = validate(parseDocument(src).data).doc as ArchDoc;
  const core = validate(applyOps(base, [{ op: "edge.reverse", id }]).doc).doc;
  expect(hashValue(io.doc)).toBe(hashValue(core));
  return next;
}

describe("reverseEdgeString: in-place replacement", () => {
  it("keeps the alignment columns", () => {
    expect(reverseEdgeString("user   -> circle   : access")).toBe("circle -> user     : access");
  });
  it("works with only tags and a label, without a kind", () => {
    expect(reverseEdgeString("a -> bb #web | label")).toBe("bb -> a #web | label");
  });
  it("does not pad when nothing follows", () => {
    expect(reverseEdgeString("a -> bb")).toBe("bb -> a");
  });
  it("inserts no spaces into an unaligned document: the total length is equal, so the separator column lines up by itself", () => {
    expect(reverseEdgeString("a -> circle : k")).toBe("circle -> a : k");
    expect(reverseEdgeString("circle -> a : k")).toBe("a -> circle : k");
  });
  it("in a document aligned only on `:` (the fixture's notation), keeps only the `:` column and adds no space before the arrow", () => {
    expect(reverseEdgeString("user -> circle       : access")).toBe("circle -> user       : access");
    expect(reverseEdgeString("circle -> user       : access")).toBe("user -> circle       : access");
  });
  it("known limitation: in a document aligned at the arrow too, a full-width id moving to the from place loses the arrow column on reversal back", () => {
    const once = reverseEdgeString("user   -> circle   : access")!;
    expect(once).toBe("circle -> user     : access");
    // Looking at one line alone, one cannot tell whether `circle` fills the arrow column or there is no
    // alignment.
    expect(reverseEdgeString(once)).toBe("user -> circle     : access");
  });
  it("leaves bidirectional and undirected arrows as they are", () => {
    expect(reverseEdgeString("a <-> bb : k")).toBe("bb <-> a : k");
    expect(reverseEdgeString("a -- bb")).toBe("bb -- a");
  });
  it("property: reversing twice restores the meaning", () => {
    const id = fc.stringMatching(/^[a-z][a-z0-9-]{0,8}$/);
    const pad = fc.stringMatching(/^ {0,4}$/);
    fc.assert(
      fc.property(id, id, pad, pad, fc.constantFrom("", " : k", " : k #t", " #t | L", " | L"), (f, t, p1, p2, tail) => {
        fc.pre(f !== t);
        const raw = `${f}${p1} -> ${t}${tail ? p2 : ""}${tail}`;
        const once = reverseEdgeString(raw);
        expect(once).not.toBeNull();
        const twice = reverseEdgeString(once!);
        expect(twice).not.toBeNull();
        // The width may grow, but the meaning (whitespace normalized) must be the same.
        expect(twice!.replace(/\s+/g, " ")).toBe(raw.replace(/\s+/g, " "));
      }),
    );
  });
});

describe("edge.reverse: io source edit", () => {
  it("string edge: leaves quotes, alignment and comments and changes only the two ids", () => {
    const src = docOf("  # login", '  - "user -> circle   : access"  # SSO', '  - "a -> bb          : access"');
    const out = reverse(src, "user->circle~0");
    expect(out).toBe(docOf("  # login", '  - "circle -> user   : access"  # SSO', '  - "a -> bb          : access"'));
    expect(reverse(out, "circle->user~0")).toBe(src);
  });

  it("works on an unquoted string edge too", () => {
    const src = docOf("  - a -> bb");
    expect(reverse(src, "a->bb~0")).toBe(docOf("  - bb -> a"));
  });

  it("object edge: swaps the from/to and side values, and renames the key of a lone side", () => {
    const src = docOf("  - {from: a, to: bb, fromSide: top, toSide: left}", "  - {from: user, to: circle, fromSide: right}");
    const once = reverse(reverse(src, "a->bb~0"), "user->circle~0");
    expect(once).toBe(
      docOf("  - {from: bb, to: a, fromSide: left, toSide: top}", "  - {from: circle, to: user, toSide: right}"),
    );
    expect(reverse(reverse(once, "bb->a~0"), "circle->user~0")).toBe(src);
  });

  it("object edge: reverses the waypoints order, keeping block notation", () => {
    const src = docOf(
      "  - from: a",
      "    to: bb",
      "    waypoints:",
      "      - {x: 10, y: 20}",
      "      - {x: 30, y: 40}",
    );
    const out = reverse(src, "a->bb~0");
    expect(parseDocument(out).data).toMatchObject({
      edges: [{ from: "bb", to: "a", waypoints: [{ x: 30, y: 40 }, { x: 10, y: 20 }] }],
    });
    expect(out).toContain("  - from: bb\n    to: a\n    waypoints:\n");
    expect(reverse(out, "bb->a~0")).toBe(src);
  });

  it("parallel edges: only the reversed one moves to the new pair and the remaining one inherits ordinal 0", () => {
    const src = docOf('  - "a -> bb : x"', '  - "a -> bb : y"');
    const out = reverse(src, "a->bb~0");
    expect(out).toBe(docOf('  - "bb -> a : x"', '  - "a -> bb : y"'));
  });

  it("rejects an edge with an anchor: changing a shared value diverges from core", () => {
    const src = docOf("  - &e {from: a, to: bb}");
    expect(() => applyOpsToSource(src, [{ op: "edge.reverse", id: "a->bb~0" }])).toThrow(/anchor/);
  });
});

describe("edge.reverse: exhaustive over the real fixtures", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const name of ["platform.arch.yaml", "aws-reference.arch.yaml"]) {
    const path = resolvePath(here, "../../../fixtures", name);
    if (!existsSync(path)) continue;
    it(`${name}: reverse every edge → agrees with core; reverse again → the original bytes`, () => {
      const src = readFileSync(path, "utf-8");
      const doc = validate(parseDocument(src).data).doc as ArchDoc;
      const ids = applyOps(doc, []).doc.edges!.map((_, i) => i);
      expect(ids.length).toBeGreaterThan(0);
      for (const i of ids) {
        const before = validate(parseDocument(src).data).doc!;
        const id = edgeIdAt(before, i);
        const once = reverse(src, id);
        const after = validate(parseDocument(once).data).doc!;
        expect(reverse(once, edgeIdAt(after, i)), id).toBe(src);
      }
    });
  }
});

/** Id of the i-th edge of the document: the derivation rule (R26) is counted the same way as in core. */
function edgeIdAt(doc: ArchDoc, i: number): string {
  const seen = new Map<string, number>();
  let out = "";
  (doc.edges ?? []).forEach((e, k) => {
    const key = `${e.from}->${e.to}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    if (k === i) out = e.id ?? `${key}~${n}`;
  });
  return out;
}
