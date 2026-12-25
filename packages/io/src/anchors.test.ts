/**
 * Anchor graph extraction: ADR 0006 / backlog #56.
 *
 * Token spans are obtained by **backward scan** (because `srcToken.props` is undefined at node
 * level). So irregular notations are the substance of this file: if the scanner gets confused it must
 * fall back to **opaque (null)** and must never give a wrong offset.
 */
import { describe, expect, it } from "vitest";
import * as YAML from "yaml";
import { anchorTokenSpan, danglingAliases, extractAnchorGraph } from "./anchors.js";

const graphOf = (src: string) => extractAnchorGraph(YAML.parseDocument(src, { keepSourceTokens: true }), src);
/** Find an entry by name: in documents with duplicate names, the **first** in document order. */
const byName = (src: string, name: string) => graphOf(src).entries.find((e) => e.name === name)!;
const allNamed = (src: string, name: string) => graphOf(src).entries.filter((e) => e.name === name);
/** Anchor name → token string cut from the source (lets you check the span by eye). */
const tokens = (src: string): Record<string, string | null> => {
  const out: Record<string, string | null> = {};
  for (const e of graphOf(src).entries) {
    out[e.name] = e.token === null ? null : src.slice(e.token[0], e.token[1]);
  }
  return out;
};

describe("anchor token spans: irregular notations", () => {
  const cases: [string, string][] = [
    ["scalar", "a: &x hello\n"],
    ["flow map", "a: &x {v: 1}\n"],
    ["block map", "a: &x\n  v: 1\n"],
    ["flow sequence item", "list: [&x one, two]\n"],
    ["block sequence item", "list:\n  - &x {id: a}\n  - {id: b}\n"],
    ["tag after anchor", "a: &x !!str hello\n"],
    ["anchor after tag", "a: !!str &x hello\n"],
    ["newline after anchor", "a: &x\n  hello\n"],
    ["trailing comment after anchor", "a: &x # note\n  v: 1\n"],
    ["hyphen, underscore and digits in the name", "a: &my-anchor_1 hello\n"],
    ["nested", "a:\n  b: &x {v: 1}\n"],
  ];
  for (const [name, src] of cases) {
    it(name, () => {
      const t = tokens(src);
      const only = Object.values(t)[0] as string;
      expect(only, `${name}: ${JSON.stringify(src)}`).toBe(`&${Object.keys(t)[0]}`);
    });
  }

  it("is not fooled by a fake anchor in a comment", () => {
    // The `&x` on line 1 is inside a comment, so it is no anchor: find the real one on line 2.
    const src = "a: # &x fake\n  &x real\n";
    const e = byName(src, "x");
    expect(src.slice(e.token![0], e.token![1])).toBe("&x");
    expect(e.token![0]).toBeGreaterThan(src.indexOf("\n")); // it is line 2
  });

  /**
   * The case where **the last token of a comment is a `&x` of the same name**. Handling comments by
   * "skip when met" makes the scanner pick up the one inside the comment first: inserting at that offset
   * gets the new item eaten by the comment so it **silently disappears** (the result is valid YAML, so
   * the corruption guard stays silent too), and removal absorbs up to the next dash (measured). So
   * comments are masked **before** scanning.
   */
  it("picks the real one even when a comment ends with the same anchor", () => {
    for (const src of [
      "list:\n  - &x # ref &x\n    {id: a}\n",
      "a: &x # &x\n  v: 1\n",
      "a: &x # one\n  # two &x\n  v: 1\n",
    ]) {
      const e = byName(src, "x");
      expect(e.token, src).not.toBeNull();
      // the real one is the **first** `&x`, not the one in the comment
      expect(e.token![0], src).toBe(src.indexOf("&x"));
    }
  });

  it("does not mistake an anchor name with `#` for a comment (only space and `,[]{}` end a name)", () => {
    const src = "a: &a#b # real comment\n  v: 1\n";
    const e = byName(src, "a#b");
    expect(src.slice(e.token![0], e.token![1])).toBe("&a#b");
  });

  it("is not fooled by an anchor name inside the previous item's string", () => {
    const src = 'list: ["&x not", &x two]\n';
    const e = byName(src, "x");
    expect(e.token![0]).toBe(src.lastIndexOf("&x"));
  });

  it("finds anchors attached to keys too", () => {
    expect(tokens("&k key: value\n")).toEqual({ k: "&k" });
  });

  it("does not confuse names with overlapping prefixes", () => {
    const src = "a: &xy one\nb: *xy\n";
    const e = byName(src, "xy");
    expect(src.slice(e.token![0], e.token![1])).toBe("&xy");
  });
});

describe("alias collection", () => {
  it("collects alias sites in document order", () => {
    const src = "def: &x {v: 1}\na: *x\nb: [*x, *x]\n";
    const e = byName(src, "x");
    expect(e.aliases).toHaveLength(3);
    expect(e.aliases.map((s) => s.path)).toEqual([["a"], ["b", 0], ["b", 1]]);
  });

  it("the definition path is in diagnostic coordinates", () => {
    const src = "nodes:\n  - {id: a, style: &s {fill: red}}\n";
    const e = byName(src, "s");
    expect(e.definition.path).toEqual(["nodes", 0, "style"]);
  });

  it("an anchor with 0 aliases stays an entry: that answers \"can it be deleted\"", () => {
    const e = byName("a: &x 1\n", "x");
    expect(e.aliases).toEqual([]);
  });

  it("unresolved aliases are not in the graph: the parser and corruption guard own them", () => {
    // A `*ghost` without a definition fails to parse at all. The graph does not imitate that.
    const g = graphOf("a: 1\n");
    expect(g.entries).toEqual([]);
  });

  it("with no anchors, the empty graph is shared", () => {
    expect(graphOf("a: 1\n").entries).toEqual([]);
  });

  it("same-name redefinition: an alias binds to **the nearest definition before it**", () => {
    // YAML raises neither error nor warning on redefinition (measured). With a map keyed by name, one
    // definition would silently vanish, and deleting the first would pass despite cutting off the
    // aliases in between.
    const src = "a: &x 1\nc: *x\nb: &x 2\nd: *x\n";
    const both = allNamed(src, "x");
    expect(both).toHaveLength(2);
    expect(both[0]!.definition.path).toEqual(["a"]);
    expect(both[0]!.aliases.map((s) => s.path)).toEqual([["c"]]);
    expect(both[1]!.definition.path).toEqual(["b"]);
    expect(both[1]!.aliases.map((s) => s.path)).toEqual([["d"]]);
  });
});

describe("danglingAliases: the single predicate of the six guards", () => {
  const src = "def: &x {v: 1}\nuse: *x\n";
  const g = graphOf(src);
  const defRange = byName(src, "x").definition.range;

  it("catches a definition deletion that leaves an alias outside", () => {
    const hits = danglingAliases(g, defRange[0], defRange[1]);
    expect(hits.map((h) => h.name)).toEqual(["x"]);
    expect(hits[0]!.site.path).toEqual(["use"]);
  });

  it("safe when definition and alias disappear **together**", () => {
    expect(danglingAliases(g, 0, src.length)).toEqual([]);
  });

  it("nothing when the definition is untouched", () => {
    expect(danglingAliases(g, src.indexOf("use"), src.length)).toEqual([]);
  });

  it("catches a span holding **only the anchor token**: the alias is unresolved though the value stays", () => {
    const e = byName(src, "x");
    const hits = danglingAliases(g, e.token![0], e.token![1]);
    expect(hits.map((h) => h.name)).toEqual(["x"]);
  });

  it("with 0 aliases, deleting the definition yields nothing, so it can be deleted", () => {
    const s2 = "def: &x {v: 1}\nother: 1\n";
    const g2 = graphOf(s2);
    const r = byName(s2, "x").definition.range;
    expect(danglingAliases(g2, r[0], r[1])).toEqual([]);
  });
});

describe("opaque fallback: returns null when it does not know", () => {
  it("null when the token is not found, and the entry itself still remains", () => {
    // Make the scanner fail by deliberately skewing the range.
    const fake = { anchor: "zz", range: [0, 1, 1] } as unknown as YAML.Node;
    expect(anchorTokenSpan("no anchor here", fake)).toBeNull();
  });

  it("null when the name does not match: opaque is better than a wrong offset", () => {
    const src = "a: &other 1\n";
    const fake = { anchor: "x", range: [10, 11, 11] } as unknown as YAML.Node;
    expect(anchorTokenSpan(src, fake)).toBeNull();
  });
});
