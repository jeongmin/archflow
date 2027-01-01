/**
 * Reordering within the same parent with `node.move`: moves the source text as is (P1·P6, backlog #42).
 *
 * The damage the re-serialization fallback did: a one-line flow `- {id: a, label: A}` turned into
 * several block lines while the siblings stayed flow, **mixing styles and losing comments**. Reordering
 * happens often by dragging, so the damage accumulates: that is why only this path was changed to a
 * text transfer.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDocument, applyOpsToSource } from "./document.js";
import { validate, applyOps, type ArchDoc } from "@archflow/core";

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(resolvePath(here, "../../../fixtures/platform.arch.yaml"), "utf-8");

const move = (s: string, id: string, parentId: string | null, index?: number): string =>
  applyOpsToSource(s, [{ op: "node.move", id, parentId, index }]);

const childIds = (s: string, parent: string): string[] => {
  const doc = validate(parseDocument(s).data).doc!;
  const find = (nodes: readonly { id: string; children?: readonly unknown[] }[]): string[] | null => {
    for (const n of nodes) {
      if (n.id === parent) return ((n.children ?? []) as { id: string }[]).map((c) => c.id);
      const hit = n.children ? find(n.children as { id: string; children?: readonly unknown[] }[]) : null;
      if (hit) return hit;
    }
    return null;
  };
  return find(doc.nodes as never) ?? [];
};

/** Do core (memory) and io (source) produce the same order: the contract of this op. */
const coreOrder = (id: string, parentId: string | null, index?: number): string[] => {
  const base = validate(parseDocument(src).data).doc as ArchDoc;
  const next = applyOps(base, [{ op: "node.move", id, parentId, index }]).doc;
  const find = (nodes: readonly { id: string; children?: readonly unknown[] }[]): string[] | null => {
    for (const n of nodes) {
      if (n.id === "svcs") return ((n.children ?? []) as { id: string }[]).map((c) => c.id);
      const hit = n.children ? find(n.children as { id: string; children?: readonly unknown[] }[]) : null;
      if (hit) return hit;
    }
    return null;
  };
  return find(next.nodes as never) ?? [];
};

describe("node.move: reordering within the same parent preserves formatting", () => {
  // The 4 children of `svcs` in the fixture are **flow maps with alignment spaces**:
  //   - {id: channels,  variant: service}
  // Re-serializing loses those spaces and the flow notation.
  it("the source text of the moved item survives character for character", () => {
    const line = src.split("\n").find((l) => l.includes("id: series"))!;
    expect(line).toContain("{id: series"); // premise: it is a one-line flow map
    const out = move(src, "series", "svcs", 2);
    expect(out.split("\n").some((l) => l === line)).toBe(true);
  });

  it("the alignment spaces of the siblings are unchanged too", () => {
    const out = move(src, "series", "svcs", 2);
    for (const id of ["channels", "wishlist", "clips"]) {
      const before = src.split("\n").find((l) => l.includes(`id: ${id}`))!;
      expect(out.split("\n").some((l) => l === before), id).toBe(true);
    }
  });

  it("the order matches core: index is relative to the list after removal", () => {
    for (const [id, index] of [
      ["series", 2],
      ["series", 3],
      ["clips", 0],
      ["clips", 1],
      ["channels", 2],
    ] as [string, number][]) {
      const out = move(src, id, "svcs", index);
      expect(childIds(out, "svcs"), `${id}→${index}`).toEqual(coreOrder(id, "svcs", index));
    }
  });

  it("actual order: move(series, 2) comes after channels and wishlist", () => {
    expect(childIds(move(src, "series", "svcs", 2), "svcs")).toEqual([
      "channels",
      "wishlist",
      "series",
      "clips",
    ]);
  });

  it("omitting index goes to the end", () => {
    expect(childIds(move(src, "series", "svcs"), "svcs")).toEqual([
      "channels",
      "wishlist",
      "clips",
      "series",
    ]);
  });

  // This is the core of P6: undoing must give **the same bytes**.
  it("the round trip is byte-identical", () => {
    // Moving series to 2 gives [channels, wishlist, series, clips].
    // To undo: before position 0 of the list after removal [channels, wishlist, clips] = index 0.
    const moved = move(src, "series", "svcs", 2);
    expect(moved).not.toBe(src);
    expect(move(moved, "series", "svcs", 0)).toBe(src);
  });

  it("a move to the same place does not touch the bytes", () => {
    // series is at 0. Before position 0 in the list after removal = same place.
    expect(move(src, "series", "svcs", 0)).toBe(src);
  });

  it("a first ↔ last round trip is byte-identical too", () => {
    const toEnd = move(src, "series", "svcs", 3);
    expect(childIds(toEnd, "svcs")).toEqual(["channels", "wishlist", "clips", "series"]);
    expect(move(toEnd, "series", "svcs", 0)).toBe(src);
  });

  it("no change with 1 child: nowhere to move", () => {
    // `encoder-host` has 1 child (encoder)
    expect(move(src, "encoder", "encoder-host", 0)).toBe(src);
  });

  it("an item with a comment moves together with its comment", () => {
    const doc = `version: 1
meta: {title: t}
nodes:
  - id: p
    label: p
    layout: {mode: row}
    children:
      - {id: a, label: A}          # first
      - {id: b, label: B}          # second
      - {id: c, label: C}          # third
`;
    const out = move(doc, "a", "p", 2);
    expect(childIds(out, "p")).toEqual(["b", "c", "a"]);
    // the comment went **with its item**
    expect(out).toContain("- {id: a, label: A}          # first");
    expect(out.indexOf("# third")).toBeLessThan(out.indexOf("# first"));
    // round trip is byte-identical
    expect(move(out, "a", "p", 0)).toBe(doc);
  });

  it("the order is right even when the parent changes", () => {
    const out = move(src, "series", "live-captions", 0);
    expect(childIds(out, "live-captions")[0]).toBe("series");
    expect(childIds(out, "svcs")).toEqual(["channels", "wishlist", "clips"]);
  });
});

/**
 * Parent change (reparent, #47): the dash column differs, so the captured text is **shifted as a
 * whole**.
 *
 * The damage the re-serialization fallback did (measured): a one-line flow became 3 block lines,
 * **the comment disappeared** and a round trip did not restore it (3667 → 3683 → 3695). reparent
 * happens often by dragging, so the damage accumulates.
 */
describe("node.move: changing the parent preserves formatting too", () => {
  it("the one source line survives with only its indentation changed", () => {
    // svcs children have a 14-column dash, live-captions children a 10-column dash → outdent by 4
    const out = move(src, "series", "live-captions", 0);
    const orig = src.split("\n").find((l) => l.includes("id: series"))!;
    const moved = out.split("\n").find((l) => l.includes("id: series"))!;
    expect(orig.trim()).toBe(moved.trim()); // the content is character for character
    expect(moved).toContain("{id: series"); // flow notation kept
    expect(moved.length).toBeLessThan(orig.length); // only the indentation shrank
  });

  it("the comment moves along, which the fallback lost", () => {
    const doc = `version: 1
meta: {title: t}
nodes:
  - id: p
    label: p
    layout: {mode: row}
    children:
      - {id: a, label: A}          # first
      - {id: b, label: B}
  - id: q
    label: q
    children:
      - {id: z, label: Z}
`;
    const out = move(doc, "a", "q", 0);
    expect(childIds(out, "q")).toEqual(["a", "z"]);
    expect(childIds(out, "p")).toEqual(["b"]);
    expect(out).toContain("# first");
  });

  it("works toward deeper indentation too, and the round trip is byte-identical", () => {
    const doc = `version: 1
meta: {title: t}
nodes:
  - {id: top, label: TOP}          # top level
  - id: p
    label: p
    children:
      - {id: a, label: A}
`;
    // from top (4 columns) → into p's children (6 columns): indented 2 more
    const into = move(doc, "top", "p", 0);
    expect(childIds(into, "p")).toEqual(["top", "a"]);
    expect(into).toContain("# top level");
    expect(into.split("\n").find((l) => l.includes("id: top"))).toBe("      - {id: top, label: TOP}          # top level");
    // undoing gives the original bytes: to position 0 of the top-level list
    expect(move(into, "top", null, 0)).toBe(doc);
  });

  /**
   * Moving a **node with blank lines** in a CRLF source (a defect of mine that the #43 reconnaissance
   * caught).
   *
   * `split("\n")` leaves the trailing `\r` in CRLF, so a blank line is `"\r"`, not `""`. Seen as a line
   * with content, its leading space is only 1 column, short of the outdent width, so `shiftIndent`
   * triggered the fallback, **losing comments and blank lines and even producing mixed EOL**. The same
   * op was intact with LF.
   */
  describe("blank lines in a CRLF source (defect caught by the #43 reconnaissance)", () => {
    const LF_DOC = `version: 1
meta: {title: t}
nodes:
  - id: p
    label: p
    children:
      - id: c1
        label: C1

        variant: service          # a comment and the blank line above
      - {id: c2, label: C2}
`;
    const CRLF_DOC = LF_DOC.replace(/\n/g, "\r\n");
    const loneLf = (s: string): number => (s.match(/(?<!\r)\n/g) ?? []).length;

    it("comments and blank lines survive an outdent (child → root): same for LF and CRLF", () => {
      for (const [name, doc] of [
        ["LF", LF_DOC],
        ["CRLF", CRLF_DOC],
      ] as [string, string][]) {
        const out = move(doc, "c1", null, 0);
        expect(out, name).toContain("# a comment and the blank line above");
        expect(childIds(out, "p"), name).toEqual(["c2"]);
      }
    });

    it("CRLF stays CRLF: the fallback does not create mixed EOL", () => {
      const out = move(CRLF_DOC, "c1", null, 0);
      expect(loneLf(out)).toBe(0);
    });

    it("the indent direction (root → child) is the same: no trailing spaces on blank lines", () => {
      const doc = `version: 1
meta: {title: t}
nodes:
  - id: top
    label: TOP

    variant: service          # below a blank line
  - id: p
    label: p
    children:
      - {id: a, label: A}
`.replace(/\n/g, "\r\n");
      const out = move(doc, "top", "p", 0);
      expect(childIds(out, "p")).toEqual(["top", "a"]);
      expect(out).toContain("# below a blank line");
      expect(loneLf(out)).toBe(0);
      // blank lines pass through as is: indenting them would create trailing spaces
      expect(out).not.toMatch(/[ \t]+\r\n/);
    });
  });

  it("falls back to re-serialization when the target is an empty sequence: no dash column or insertion point", () => {
    const doc = `version: 1
meta: {title: t}
nodes:
  - id: p
    label: p
    children:
      - {id: a, label: A}
  - id: q
    label: q
    children: []
`;
    const out = move(doc, "a", "q", 0);
    expect(childIds(out, "q")).toEqual(["a"]); // the behavior is correct
    expect(childIds(out, "p")).toEqual([]);
  });
});
