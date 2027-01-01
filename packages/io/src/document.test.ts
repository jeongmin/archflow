import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import fc from "fast-check";
import * as YAML from "yaml";
import { validate, applyOps, hashValue, type ArchDoc, type DocPatchOp, type NodeDef } from "@archflow/core";
import { parseDocument, serialize, roundtrip, applyOpsToSource, detectUnquotedEdgeTag } from "./document.js";

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = resolve(here, "../../../fixtures/platform.arch.yaml");
const MINIMAL = resolve(here, "../../../fixtures/minimal.arch.yaml");
const src = readFileSync(FIXTURE, "utf8");
const minimalSrc = readFileSync(MINIMAL, "utf8");

function baseDoc(source: string): ArchDoc {
  const { data } = parseDocument(source);
  const { doc } = validate(data);
  if (!doc) throw new Error("fixture invalid");
  return doc;
}

/**
 * Re-reads the patch result to confirm it is intact both syntactically and semantically, and returns
 * the doc. A broken source fails here, so callers' assertions never compare undefined.
 */
function reparseValid(out: string): ArchDoc {
  const { data, doc: parsed } = parseDocument(out);
  expect(parsed.errors.map((e) => e.code)).toEqual([]);
  const { doc, diagnostics } = validate(data);
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  if (!doc) throw new Error("validate did not return a doc");
  return doc;
}

/** Finds a node by id at any nesting depth. */
function findNodeDeep(nodes: readonly NodeDef[], id: string): NodeDef | undefined {
  for (const n of nodes) {
    if (n.id === id) return n;
    const hit = n.children ? findNodeDeep(n.children, id) : undefined;
    if (hit) return hit;
  }
  return undefined;
}

/** Normalizes both paths (core.applyOps vs applyOpsToSource) with validate, then compares hashes. */
function semanticHashes(source: string, base: ArchDoc, ops: DocPatchOp[]): { a: string; b: string; out: string } {
  const docA = validate(applyOps(base, ops).doc).doc;
  const out = applyOpsToSource(source, ops);
  const docB = validate(parseDocument(out).data).doc;
  if (!docA || !docB) throw new Error("validate returned no doc");
  return { a: hashValue(docA), b: hashValue(docB), out };
}

// ══════════════════════════════════════════════════════════════════
describe("roundtrip: byte preservation", () => {
  it("restores the fixture byte for byte (comments, key order, alignment spaces, quotes)", () => {
    expect(roundtrip(src)).toBe(src);
  });

  // EOL variant canary (#32). **All of these already pass today**: a regression watch, not a fix.
  // `roundtrip` writes the CST tokens back as they are, so it never has to look at line terminators,
  // and that property is the premise of the studio boundary "LF inside, restored on save". If this
  // breaks, `cli fmt --write` silently changes the file's EOL (`fmt` uses only `roundtrip`).
  describe("EOL variants: canary", () => {
    const lf = src.replace(/\r\n/g, "\n");
    const variants: [string, string][] = [
      ["CRLF", lf.replace(/\n/g, "\r\n")],
      ["CR-only", lf.replace(/\n/g, "\r")],
      ["BOM+CRLF", "﻿" + lf.replace(/\n/g, "\r\n")],
      ["mixed (mostly CRLF + 2 bare LF)", lf.replace(/\n/g, "\r\n").replace("\r\n", "\n").replace("\r\n", "\n")],
      ["no trailing newline (CRLF)", lf.replace(/\n/g, "\r\n").replace(/\r\n$/, "")],
    ];
    for (const [name, variant] of variants) {
      it(`byte-identical: ${name}`, () => {
        expect(roundtrip(variant)).toBe(variant);
      });
      it(`applyOpsToSource (0 ops) is byte-identical too: ${name}`, () => {
        expect(applyOpsToSource(variant, [])).toBe(variant);
      });
    }
  });

  it("the minimal fixture is byte-identical too", () => {
    expect(roundtrip(minimalSrc)).toBe(minimalSrc);
  });

  it("a source without a trailing newline is byte-identical too", () => {
    const noTrail = "version: 1\nnodes:\n  - {id: a}";
    expect(roundtrip(noTrail)).toBe(noTrail);
  });

  it("preserves anchors and flow alignment", () => {
    const s = "version: 1\nnodes:\n  - {id: a,   label: A}\n  - {id: b}\n";
    expect(roundtrip(s)).toBe(s);
  });
});

// ══════════════════════════════════════════════════════════════════
describe("parseDocument / serialize", () => {
  it("data becomes a valid ArchDoc through core.validate", () => {
    const { data, doc } = parseDocument(src);
    expect(doc).toBeDefined();
    const { doc: validated, diagnostics } = validate(data);
    expect(validated).toBeDefined();
    expect(diagnostics.some((d) => d.severity === "error")).toBe(false);
  });

  it("serialize returns the Document as a string", () => {
    const { doc } = parseDocument(minimalSrc);
    expect(typeof serialize(doc)).toBe("string");
    expect(serialize(doc)).toContain("version: 1");
  });
});

// ══════════════════════════════════════════════════════════════════
describe("detectUnquotedEdgeTag — R4", () => {
  it("returns an error for a source with an unquoted #tag", () => {
    const bad = ["version: 1", "nodes:", "  - {id: a}", "  - {id: b}", "edges:", "  - a -> b : k #tag", ""].join("\n");
    const diags = detectUnquotedEdgeTag(bad);
    expect(diags.length).toBeGreaterThan(0);
    expect(diags[0]!.severity).toBe("error");
    expect(diags[0]!.code).toBe("E106");
    expect(diags[0]!.path).toEqual(["edges", 0]);
  });

  it("a quoted EdgeString is safe (no error)", () => {
    const good = ["version: 1", "nodes:", "  - {id: a}", "  - {id: b}", "edges:", '  - "a -> b : k #tag"', ""].join("\n");
    expect(detectUnquotedEdgeTag(good)).toHaveLength(0);
  });

  it("the fixture (all quoted) has no diagnostics", () => {
    expect(detectUnquotedEdgeTag(src)).toHaveLength(0);
  });

  it("does not false-positive on an unquoted edge without a tag", () => {
    const s = ["version: 1", "nodes:", "  - {id: a}", "  - {id: b}", "edges:", "  - a -> b", ""].join("\n");
    expect(detectUnquotedEdgeTag(s)).toHaveLength(0);
  });
});

// ══════════════════════════════════════════════════════════════════
describe("applyOpsToSource: position preservation (minimal-invasive)", () => {
  function diffLines(a: string, b: string): number[] {
    const la = a.split("\n");
    const lb = b.split("\n");
    const changed: number[] = [];
    const n = Math.max(la.length, lb.length);
    for (let i = 0; i < n; i++) if (la[i] !== lb[i]) changed.push(i);
    return changed;
  }

  it("node.set position (replacing an existing position) changes only one line", () => {
    const out = applyOpsToSource(src, [{ op: "node.set", id: "nginx", field: "position", value: { x: 300, y: 40 } }]);
    const changed = diffLines(src, out);
    expect(changed).toHaveLength(1);
    const line = out.split("\n")[changed[0]!]!;
    expect(line).toContain("nginx");
    // **Keeps the notation that was written** (#50): nginx in the fixture uses the `position: [280, 20]`
    // shorthand. It used to become `{x: 300, y: 40}`, mixing punctuation changes into a diff where only
    // the value should change.
    expect(line).toContain("[300, 40]");
  });

  it("node.set position (added to a flow node that had none) changes only one line", () => {
    const out = applyOpsToSource(src, [{ op: "node.set", id: "rds", field: "position", value: { x: 5, y: 6 } }]);
    const changed = diffLines(src, out);
    expect(changed).toHaveLength(1);
    const line = out.split("\n")[changed[0]!]!;
    expect(line).toContain("id: rds");
    expect(line).toContain("position: {x: 5, y: 6}");
  });

  it("leaves comments and other node lines unchanged", () => {
    const out = applyOpsToSource(src, [{ op: "node.set", id: "nginx", field: "position", value: { x: 1, y: 2 } }]);
    expect(out).toContain("# ── External ──────────────────────────────");
    expect(out).toContain("- {id: user,   label: User, variant: external, position: [40, 470]}");
    expect(out).toContain('"svcs -> apigw        : call #caption"');
  });
});

// ══════════════════════════════════════════════════════════════════
// A block-style value includes its trailing line terminator in the value range: when replacing it
// with a one-line flow value, failing to give the terminator back glues the next sibling key or item
// onto the value line and breaks the document. These cover every value replacement path.
describe("applyOpsToSource: replacing block-style values", () => {
  it("replacing a block map (layout) does not glue the next sibling key onto the value line", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: grp
    layout:
      mode: row
      gap: 20
    variant: band
    children:
      - {id: leaf}
`,
      [{ op: "node.set", id: "grp", field: "layout", value: { mode: "column", gap: 8 } }],
    );
    const grp = findNodeDeep(reparseValid(out).nodes, "grp");
    expect(grp?.layout).toEqual({ mode: "column", gap: 8 });
    expect(grp?.variant).toBe("band"); // sibling keys preserved
    expect(grp?.children).toHaveLength(1);
  });

  it("replacing a block sequence (tags) preserves sibling keys", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: leaf
    tags:
      - alpha
      - beta
    variant: external
`,
      [{ op: "node.set", id: "leaf", field: "tags", value: ["x", "y"] }],
    );
    const leaf = findNodeDeep(reparseValid(out).nodes, "leaf");
    expect(leaf?.tags).toEqual(["x", "y"]);
    expect(leaf?.variant).toBe("external");
  });

  it("replacing a block scalar (folded label) preserves sibling keys", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: leaf
    label: >-
      a very long label
    variant: external
`,
      [{ op: "node.set", id: "leaf", field: "label", value: "short" }],
    );
    const leaf = findNodeDeep(reparseValid(out).nodes, "leaf");
    expect(leaf?.label).toBe("short");
    expect(leaf?.variant).toBe("external");
  });

  it("does not break when the block map is the node's last key", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: grp
    children:
      - {id: leaf}
    layout:
      mode: row
`,
      [{ op: "node.set", id: "grp", field: "layout", value: { mode: "grid", cols: 2 } }],
    );
    expect(findNodeDeep(reparseValid(out).nodes, "grp")?.layout).toEqual({ mode: "grid", cols: 2 });
  });

  it("keeps the next edge alive when deleting a block-map edge's waypoints downgrades it to a string", () => {
    const out = applyOpsToSource(
      `version: 1
kinds:
  call: {}
  data: {}
nodes:
  - {id: a}
  - {id: b}
edges:
  - from: a
    to: b
    kind: call
    waypoints:
      - {x: 10, y: 20}
  - "a -> b : data"
`,
      [{ op: "edge.set", id: "a->b~0", field: "waypoints", value: undefined }],
    );
    const doc = reparseValid(out);
    expect(doc.edges).toHaveLength(2);
    expect(doc.edges?.[0]).toMatchObject({ from: "a", to: "b", kind: "call" });
    expect(doc.edges?.[0]?.waypoints).toBeUndefined();
    expect(doc.edges?.[1]).toMatchObject({ from: "a", to: "b", kind: "data" });
  });

  it("keeps the next edge alive when a block-scalar edge string is promoted to an object", () => {
    const out = applyOpsToSource(
      `version: 1
kinds:
  call: {}
  data: {}
nodes:
  - {id: a}
  - {id: b}
edges:
  - >-
    a -> b : call
  - "a -> b : data"
`,
      [{ op: "edge.set", id: "a->b~0", field: "waypoints", value: [{ x: 1, y: 2 }] }],
    );
    const doc = reparseValid(out);
    expect(doc.edges).toHaveLength(2);
    expect(doc.edges?.[0]?.waypoints).toEqual([{ x: 1, y: 2 }]);
    expect(doc.edges?.[1]).toMatchObject({ kind: "data" });
  });

  it("renaming a block-scalar id preserves sibling keys", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: >-
      grp
    label: G
`,
      [{ op: "node.rename", id: "grp", newId: "grp2" }],
    );
    const doc = reparseValid(out);
    expect(findNodeDeep(doc.nodes, "grp2")?.label).toBe("G");
    expect(findNodeDeep(doc.nodes, "grp")).toBeUndefined();
  });

  // YAML allows a block sequence in the same column as its key (the js-yaml/pyyaml default dump, k8s
  // manifests). In this style the value starts on the line after the key, in the same column, so a
  // flow value placed there is not a valid mapping value: the value must be pulled up to the key line.
  it("replacement is valid even with a block sequence in the same column as the key (standard style)", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: leaf
    tags:
    - alpha
    - beta
    variant: external
`,
      [{ op: "node.set", id: "leaf", field: "tags", value: ["x", "y"] }],
    );
    const leaf = findNodeDeep(reparseValid(out).nodes, "leaf");
    expect(leaf?.tags).toEqual(["x", "y"]);
    expect(leaf?.variant).toBe("external");
  });

  it("valid even when the same-column block sequence is the last key", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: leaf
    variant: external
    tags:
    - alpha
`,
      [{ op: "node.set", id: "leaf", field: "tags", value: ["x"] }],
    );
    const leaf = findNodeDeep(reparseValid(out).nodes, "leaf");
    expect(leaf?.tags).toEqual(["x"]);
    expect(leaf?.variant).toBe("external");
  });

  // An empty value, as in `layout:`, makes yaml create a zero-width value node. Replacing it in place
  // glues it to the colon, giving `layout:{mode: row}`, which parses but mangles the key and silently
  // loses data.
  it("inserts the separating space after the colon when replacing a key with an empty value", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: grp
    layout:
    children:
      - {id: leaf}
`,
      [{ op: "node.set", id: "grp", field: "layout", value: { mode: "row" } }],
    );
    const grp = findNodeDeep(reparseValid(out).nodes, "grp");
    expect(grp?.layout).toEqual({ mode: "row" });
    expect(grp?.children).toHaveLength(1);
  });

  it("does not write the same key twice for a scalar key with an empty value either", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: leaf
    label:
    variant: external
`,
      [{ op: "node.set", id: "leaf", field: "label", value: "new label" }],
    );
    expect(out.match(/^\s*label:/gm)).toHaveLength(1);
    const leaf = findNodeDeep(reparseValid(out).nodes, "leaf");
    expect(leaf?.label).toBe("new label");
    expect(leaf?.variant).toBe("external");
  });

  it("replacing a flow value inserts no newline (stays on one line)", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - {id: leaf, position: [40, 470], variant: external}
`,
      [{ op: "node.set", id: "leaf", field: "position", value: { x: 1, y: 2 } }],
    );
    // The point of this test is that no newline slips in, and that still holds. The value notation
    // follows the source (#50).
    expect(out).toBe(`version: 1
nodes:
  - {id: leaf, position: [1, 2], variant: external}
`);
  });

  it("does not turn the line terminators of a CRLF source into LF", () => {
    const crlf = "version: 1\r\nnodes:\r\n  - id: leaf\r\n    tags:\r\n      - a\r\n    variant: external\r\n";
    const out = applyOpsToSource(crlf, [{ op: "node.set", id: "leaf", field: "tags", value: ["b"] }]);
    expect(out).not.toMatch(/[^\r]\n/); // every newline is CRLF
    expect(findNodeDeep(reparseValid(out).nodes, "leaf")?.tags).toEqual(["b"]);
  });
});

// ══════════════════════════════════════════════════════════════════
// An empty sequence has no sibling item to derive indentation from, and treating it as "no key" and
// writing the key anew yields the same key twice (DUPLICATE_KEY). The value itself must be replaced
// with a block sequence.
describe("applyOpsToSource: inserting an item into an empty sequence", () => {
  it("node.add into empty children does not create the children key twice", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: grp
    children: []
`,
      [{ op: "node.add", parentId: "grp", node: { id: "leaf" } }],
    );
    expect(out.match(/^\s*children:/gm)).toHaveLength(1);
    const grp = findNodeDeep(reparseValid(out).nodes, "grp");
    expect(grp?.children).toEqual([{ id: "leaf" }]);
  });

  it("node.add into a children key without a value (`children:`)", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: grp
    children:
`,
      [{ op: "node.add", parentId: "grp", node: { id: "leaf" } }],
    );
    expect(out.match(/^\s*children:/gm)).toHaveLength(1);
    expect(findNodeDeep(reparseValid(out).nodes, "grp")?.children).toEqual([{ id: "leaf" }]);
  });

  it("node.add into empty top-level nodes does not place the item in column 0", () => {
    const out = applyOpsToSource(`version: 1\nnodes: []\n`, [
      { op: "node.add", parentId: null, node: { id: "leaf" } },
    ]);
    expect(out.match(/^nodes:/gm)).toHaveLength(1);
    expect(reparseValid(out).nodes).toEqual([{ id: "leaf" }]);
  });

  it("edge.add into empty edges does not create the edges key twice", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - {id: a}
  - {id: b}
edges: []
`,
      [{ op: "edge.add", edge: { from: "a", to: "b" } }],
    );
    expect(out.match(/^edges:/gm)).toHaveLength(1);
    expect(reparseValid(out).edges).toEqual([{ from: "a", to: "b" }]);
  });

  it("view.upsert into empty views does not create the views key twice", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - {id: a}
views: []
`,
      [{ op: "view.upsert", view: { id: "v1", label: "V" } }],
    );
    expect(out.match(/^views:/gm)).toHaveLength(1);
    expect(reparseValid(out).views).toEqual([{ id: "v1", label: "V" }]);
  });

  // A block sequence cannot be written inside a flow map (BLOCK_IN_FLOW). Every node in the minimal
  // fixture is a flow map, so this path is real: the style must be kept and filled inline.
  it("fills the empty children of a flow-map parent inline", () => {
    const out = applyOpsToSource(`version: 1\nnodes:\n  - {id: grp, children: []}\n`, [
      { op: "node.add", parentId: "grp", node: { id: "leaf" } },
    ]);
    expect(out).toBe(`version: 1\nnodes:\n  - {id: grp, children: [{id: leaf}]}\n`);
    expect(findNodeDeep(reparseValid(out).nodes, "grp")?.children).toEqual([{ id: "leaf" }]);
  });

  it("adds an inline key when the flow-map parent has no children key", () => {
    const out = applyOpsToSource(`version: 1\nnodes:\n  - {id: web, label: Web}\n`, [
      { op: "node.add", parentId: "web", node: { id: "side" } },
    ]);
    expect(findNodeDeep(reparseValid(out).nodes, "web")?.children).toEqual([{ id: "side" }]);
  });

  it("adding a child to the minimal fixture (all nodes are flow maps) does not break it", () => {
    const out = applyOpsToSource(minimalSrc, [
      { op: "node.add", parentId: "web", node: { id: "sidecar" } },
    ]);
    expect(findNodeDeep(reparseValid(out).nodes, "web")?.children).toEqual([{ id: "sidecar" }]);
  });

  // A `[]` written as flow is filled as flow, so the comment stays in place after the value.
  it("keeps the end-of-line comment when filling an empty flow sequence", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: grp
    children: []  # none yet
`,
      [{ op: "node.add", parentId: "grp", node: { id: "leaf", label: "l1\nl2" } }],
    );
    expect(out).toContain("# none yet");
    expect(findNodeDeep(reparseValid(out).nodes, "leaf")?.label).toBe("l1\nl2");
  });

  // A key with no value at all (block) is filled with a block sequence. The comment must not be pushed
  // to the item line (inside a block scalar it would be absorbed into the string value) but stay on
  // the key line.
  it("keeps the end-of-line comment on the key line when filling a valueless key as block", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: grp
    children:  # none yet
`,
      [{ op: "node.add", parentId: "grp", node: { id: "leaf", label: "l1\nl2" } }],
    );
    expect(out).toContain("children:  # none yet");
    expect(findNodeDeep(reparseValid(out).nodes, "leaf")?.label).toBe("l1\nl2");
  });

  it("preserves the anchor on an empty sequence value", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: grp
    children: &c []
`,
      [{ op: "node.add", parentId: "grp", node: { id: "leaf" } }],
    );
    expect(out).toContain("children: &c");
    expect(findNodeDeep(reparseValid(out).nodes, "grp")?.children).toEqual([{ id: "leaf" }]);
  });

  it("keeps line terminators when filling an empty sequence in a CRLF source", () => {
    const out = applyOpsToSource("version: 1\r\nnodes:\r\n  - id: grp\r\n    children: []\r\n", [
      { op: "node.add", parentId: "grp", node: { id: "leaf" } },
    ]);
    expect(out).not.toMatch(/[^\r]\n/);
    expect(findNodeDeep(reparseValid(out).nodes, "grp")?.children).toEqual([{ id: "leaf" }]);
  });

  it("fails with a domain error when the children value is not a sequence (no silent corruption)", () => {
    for (const bad of ["nope", "{}"]) {
      expect(() =>
        applyOpsToSource(`version: 1\nnodes:\n  - id: grp\n    children: ${bad}\n`, [
          { op: "node.add", parentId: "grp", node: { id: "leaf" } },
        ]),
      ).toThrow(/children is not a sequence/);
    }
  });

  it("insertion into a non-empty sequence keeps the existing behavior", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: grp
    children:
      - {id: first}
`,
      [{ op: "node.add", parentId: "grp", node: { id: "leaf" } }],
    );
    expect(out).toBe(`version: 1
nodes:
  - id: grp
    children:
      - {id: first}
      - id: leaf
`);
  });
});

// ══════════════════════════════════════════════════════════════════
// Deleting the only item line by line leaves a key without a value, like `edges:`, which is no longer
// an array (E104) and also differs in meaning from core.applyOps (which keeps an empty array): the
// whole value must be replaced with `[]`.
describe("applyOpsToSource: removing the only item leaves an empty collection", () => {
  it("deleting the last edge in edges gives `edges: []`", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - {id: a}
  - {id: b}
edges:
  - "a -> b"
`,
      [{ op: "edge.remove", id: "a->b~0" }],
    );
    expect(reparseValid(out).edges).toEqual([]);
  });

  it("deleting the last view in views gives `views: []`", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - {id: a}
views:
  - {id: v1, label: V}
`,
      [{ op: "view.remove", id: "v1" }],
    );
    expect(reparseValid(out).views).toEqual([]);
  });

  it("deleting the last node in the top-level nodes gives `nodes: []`", () => {
    const out = applyOpsToSource(`version: 1\nnodes:\n  - {id: a}\n`, [{ op: "node.remove", id: "a" }]);
    expect(reparseValid(out).nodes).toEqual([]);
  });

  it("removes only the line when there are two or more items (existing behavior)", () => {
    const out = applyOpsToSource(`version: 1\nnodes:\n  - {id: a}\n  - {id: b}\n`, [
      { op: "node.remove", id: "b" },
    ]);
    expect(out).toBe(`version: 1\nnodes:\n  - {id: a}\n`);
  });
});

// ══════════════════════════════════════════════════════════════════
// A flow sequence cannot be handled line by line: deleting an item's line removes the whole
// collection, and appending a block dash item wedges a block inside the brackets and breaks the
// document.
describe("applyOpsToSource: insertion and removal in flow sequences", () => {
  it("removing an item from flow nodes keeps the collection", () => {
    const out = applyOpsToSource(`version: 1\nnodes: [{id: a}, {id: b}]\n`, [{ op: "node.remove", id: "b" }]);
    expect(out).toBe(`version: 1\nnodes: [{id: a}]\n`);
  });

  it("removing the first item of flow nodes also absorbs the following separator and space", () => {
    const out = applyOpsToSource(`version: 1\nnodes: [{id: a}, {id: b}]\n`, [{ op: "node.remove", id: "a" }]);
    expect(out).toBe(`version: 1\nnodes: [{id: b}]\n`);
  });

  // Inserting before the closing `]` when `]` is on its own line puts the new item in that column,
  // violating the flow continuation-line indent rule, and the item is silently lost: it must be
  // appended to the end of the last item.
  it("appending to a multi-line flow with the closing `]` on its own line stays valid", () => {
    const out = applyOpsToSource(`version: 1\nnodes: [\n  {id: a},\n  {id: b}\n]\n`, [
      { op: "node.add", parentId: null, node: { id: "zz" } },
    ]);
    expect(reparseValid(out).nodes.map((n) => n.id)).toEqual(["a", "b", "zz"]);
  });

  it("appending to children whose closing `]` is aligned with the key column stays valid", () => {
    const out = applyOpsToSource(
      `version: 1\nnodes:\n  - id: p\n    children: [\n      {id: a}\n    ]\n`,
      [{ op: "node.add", parentId: "p", node: { id: "b" } }],
    );
    expect(findNodeDeep(reparseValid(out).nodes, "p")?.children?.map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("appending to multi-line flow edges and views stays valid", () => {
    const e = applyOpsToSource(`version: 1\nnodes:\n  - {id: a}\n  - {id: b}\nedges: [\n  "a -> b"\n]\n`, [
      { op: "edge.add", edge: { from: "b", to: "a" } },
    ]);
    expect(reparseValid(e).edges).toHaveLength(2);
    const v = applyOpsToSource(`version: 1\nnodes:\n  - {id: a}\nviews: [\n  {id: v1, label: V}\n]\n`, [
      { op: "view.upsert", view: { id: "v2", label: "W" } },
    ]);
    expect(reparseValid(v).views).toHaveLength(2);
  });

  // YAML allows a trailing comma: adding another separator gives `,,`, a parse error.
  it("appending to a flow with a trailing comma does not produce `,,`", () => {
    const out = applyOpsToSource(`version: 1\nnodes: [{id: a},]\n`, [
      { op: "node.add", parentId: null, node: { id: "b" } },
    ]);
    expect(out).toBe(`version: 1\nnodes: [{id: a}, {id: b}]\n`);
  });

  it("an empty sequence written as flow stays flow when refilled", () => {
    const out = applyOpsToSource(`version: 1\nnodes: [{id: a}]\n`, [
      { op: "node.remove", id: "a" },
      { op: "node.add", parentId: null, node: { id: "b" } },
    ]);
    expect(out).toBe(`version: 1\nnodes: [{id: b}]\n`);
  });

  /**
   * This used to be rejected **whenever there was an anchor or tag**. The test is now "does an alias
   * remain?" (ADR 0006): with no alias, deleting the anchor along with the item is safe, and when the
   * same document had a single item it was already being deleted silently (that inconsistency is gone).
   */
  it("rejects removing an anchored item whose alias remains outside", () => {
    expect(() =>
      applyOpsToSource(`version: 1\nnodes: [&a {id: x}, {id: y}]\nx-ref: *a\n`, [{ op: "node.remove", id: "x" }]),
    ).toThrow(/alias \*a/);
  });

  it("deletes the anchor token too when there is no alias: leaving it would rebind it to the next item", () => {
    const out = applyOpsToSource(`version: 1\nnodes: [&a {id: x}, {id: y}]\n`, [{ op: "node.remove", id: "x" }]);
    // Simply lifting the old rejection would have produced `nodes: [&a {id: y}]`: valid YAML, so a
    // silent rebinding on which both the guard and the diagnostics stay quiet.
    expect(out).toBe(`version: 1\nnodes: [{id: y}]\n`);
  });

  it("an item with only a tag now passes: a tag cannot be aliased", () => {
    const out = applyOpsToSource(`version: 1\nnodes: [!!map {id: x}, {id: y}]\n`, [{ op: "node.remove", id: "x" }]);
    expect(out).toBe(`version: 1\nnodes: [{id: y}]\n`);
  });
});

// ══════════════════════════════════════════════════════════════════
describe("applyOpsToSource: replacing an empty collection preserves the key line", () => {
  it("does not delete the anchor on a sequence value (aliases must resolve)", () => {
    const out = applyOpsToSource(`version: 1\nmeta: {title: T}\nnodes: &nl\n  - {id: a}\n`, [
      { op: "node.remove", id: "a" },
    ]);
    expect(out).toContain("nodes: &nl []");
    expect(reparseValid(out).nodes).toEqual([]); // throws here if the alias fails to resolve
  });

  it("does not delete the end-of-line comment on a collection key", () => {
    const out = applyOpsToSource(
      `version: 1
nodes:
  - id: g
    children:            # free mode
      - {id: rds}
`,
      [{ op: "node.remove", id: "rds" }],
    );
    expect(out).toContain("children: []  # free mode");
    expect(findNodeDeep(reparseValid(out).nodes, "g")?.children).toEqual([]);
  });

  it("inserts inline into flow nodes", () => {
    const out = applyOpsToSource(`version: 1\nnodes: [{id: a}]\n`, [
      { op: "node.add", parentId: null, node: { id: "b" } },
    ]);
    expect(out).toBe(`version: 1\nnodes: [{id: a}, {id: b}]\n`);
  });

  it("inserts before the given index in flow nodes", () => {
    const out = applyOpsToSource(`version: 1\nnodes: [{id: a}, {id: c}]\n`, [
      { op: "node.add", parentId: null, node: { id: "b" }, index: 1 },
    ]);
    expect(reparseValid(out).nodes.map((n) => n.id)).toEqual(["a", "b", "c"]);
  });

  it("inserts inline into flow edges", () => {
    const out = applyOpsToSource(
      `version: 1\nnodes:\n  - {id: a}\n  - {id: b}\nedges: ["a -> b"]\n`,
      [{ op: "edge.add", edge: { from: "b", to: "a" } }],
    );
    expect(out).toContain(`edges: ["a -> b", "b -> a"]`);
    expect(reparseValid(out).edges).toHaveLength(2);
  });

  it("replaces an existing view in flow views inline", () => {
    const out = applyOpsToSource(`version: 1\nnodes:\n  - {id: a}\nviews: [{id: v1, label: Old}]\n`, [
      { op: "view.upsert", view: { id: "v1", label: "New" } },
    ]);
    expect(reparseValid(out).views).toEqual([{ id: "v1", label: "New" }]);
  });

  it("deleting the only child inside a flow map gives `children: []`", () => {
    const out = applyOpsToSource(`version: 1\nnodes:\n  - {id: grp, children: [{id: c}]}\n`, [
      { op: "node.remove", id: "c" },
    ]);
    expect(out).toBe(`version: 1\nnodes:\n  - {id: grp, children: []}\n`);
  });
});

// ══════════════════════════════════════════════════════════════════
// Range-based splicing can produce invalid edits depending on the notation, and the lenient
// re-parse lets that corruption pass without diagnostics. Fail instead of returning a silently
// broken source.
describe("applyOpsToSource: corruption detection guard", () => {
  it("throws without creating a duplicate key when the collection key is not a sequence", () => {
    for (const [collection, op] of [
      ["views: {}", { op: "view.upsert", view: { id: "v1", label: "V" } } as DocPatchOp],
      ["views: nope", { op: "view.upsert", view: { id: "v1", label: "V" } } as DocPatchOp],
      ["edges: {}", { op: "edge.add", edge: { from: "a", to: "a" } } as DocPatchOp],
      ["edges: nope", { op: "edge.add", edge: { from: "a", to: "a" } } as DocPatchOp],
    ] as const) {
      expect(() => applyOpsToSource(`version: 1\nnodes:\n  - {id: a}\n${collection}\n`, [op])).toThrow(
        /would corrupt the source.*DUPLICATE_KEY/,
      );
    }
  });

  it("excludes YAML errors the input already had as a baseline, so editing is not blocked", () => {
    // A document with an indentation error further down: editing the nodes above must still work.
    const broken = `version: 1\nnodes:\n  - {id: a}\nzz: [1, 2\n`;
    expect(YAML.parseDocument(broken).errors.length).toBeGreaterThan(0);
    const out = applyOpsToSource(broken, [{ op: "node.set", id: "a", field: "label", value: "L" }]);
    expect(out).toContain("label: L");
    // the number of errors did not grow
    expect(YAML.parseDocument(out).errors.map((e) => e.code)).toEqual(
      YAML.parseDocument(broken).errors.map((e) => e.code),
    );
  });

  it("edits a document that has a tab indentation error too", () => {
    const broken = "version: 1\nnodes:\n  - {id: a}\nzz:\n\tbad: 1\n";
    const out = applyOpsToSource(broken, [{ op: "node.set", id: "a", field: "label", value: "L" }]);
    expect(out).toContain("label: L");
  });

  it("also catches an edit that makes the document unreadable (unresolved alias)", () => {
    // If the anchor disappears, doc.errors does not catch it but toJS throws: counted as UNREADABLE.
    // (The current implementation preserves anchors, so this path must pass: it checks that the guard
    // does not over-trigger.)
    const out = applyOpsToSource(`version: 1\nmeta: {t: T}\nnodes: &nl\n  - {id: a}\nx: *nl\n`, [
      { op: "node.remove", id: "a" },
    ]);
    expect(out).toContain("nodes: &nl []");
  });
});

// ══════════════════════════════════════════════════════════════════
describe("applyOpsToSource: quoting YAML reserved scalars", () => {
  // Values that, written unquoted, would be tagged bool or null on re-parse and stop being strings.
  for (const value of ["true", "True", "TRUE", "false", "False", "FALSE", "null", "Null", "NULL"]) {
    it(`label ${JSON.stringify(value)} is quoted and comes back as a string`, () => {
      const out = applyOpsToSource(src, [{ op: "node.set", id: "nginx", field: "label", value }]);
      const nginx = findNodeDeep(reparseValid(out).nodes, "nginx");
      expect(typeof nginx?.label).toBe("string");
      expect(nginx?.label).toBe(value);
    });
  }

  // The contract is YAML 1.2 core (schema §0): yes/no/on/off are 1.1-only bools, so they are strings
  // in core. No over-quoting. A `%YAML 1.1` document is outside the contract (even the `{x, y}` keys
  // we write become bools, so quoting cannot protect it).
  it("does not quote YAML 1.1-only tokens (yes/no/on/off), which are strings in core", () => {
    const out = applyOpsToSource(src, [{ op: "node.set", id: "nginx", field: "label", value: "no" }]);
    expect(out).toContain("label: no");
    expect(findNodeDeep(reparseValid(out).nodes, "nginx")?.label).toBe("no");
    expect(YAML.parse("k: no")).toEqual({ k: "no" }); // grounds under 1.2 core
  });

  it("plain values that are not reserved words stay unquoted (no needless quotes)", () => {
    const out = applyOpsToSource(src, [{ op: "node.set", id: "nginx", field: "variant", value: "service" }]);
    expect(out).toContain("variant: service");
    expect(out).not.toContain('variant: "service"');
  });
});

// ══════════════════════════════════════════════════════════════════
describe("applyOpsToSource: semantic equivalence per op (against core.applyOps)", () => {
  const base = baseDoc(src);

  it("node.set position", () => {
    const { a, b } = semanticHashes(src, base, [
      { op: "node.set", id: "encoder", field: "position", value: { x: 12, y: 34 } },
    ]);
    expect(a).toBe(b);
  });

  it("node.add (root)", () => {
    const { a, b } = semanticHashes(src, base, [
      { op: "node.add", parentId: null, node: { id: "newsvc", label: "New Service" } },
    ]);
    expect(a).toBe(b);
  });

  it("node.add (children of an existing container)", () => {
    const { a, b } = semanticHashes(src, base, [
      { op: "node.add", parentId: "svcs", node: { id: "extra", label: "Extra", variant: "service" } },
    ]);
    expect(a).toBe(b);
  });

  // #34 (drop into an auto-layout container = insertion index) is the first real use of `index`.
  // Until then this file verified only append, so **the mid-sequence insertion path had never been
  // checked for doc↔source equivalence**. `svcs` is a block sequence with 4 children (series, channels,
  // wishlist, clips) written as flow maps.
  describe("node.add index: mid-sequence insertion is doc↔source equivalent too", () => {
    for (const index of [0, 1, 2, 3, 4]) {
      it(`index=${index}`, () => {
        const { a, b } = semanticHashes(src, base, [
          { op: "node.add", parentId: "svcs", index, node: { id: "ins", label: "Ins", variant: "service" } },
        ]);
        expect(a).toBe(b);
      });
    }

    // An out-of-range index must be clamped to the end on **both** sides. Negatives diverge (core has
    // splice(-1) semantics, io appends), so `autoInsertionIndex` structurally excludes that domain:
    // backlog #11.
    it("out of range (99) goes to the end on both sides", () => {
      const { a, b } = semanticHashes(src, base, [
        { op: "node.add", parentId: "svcs", index: 99, node: { id: "ins", label: "Ins", variant: "service" } },
      ]);
      expect(a).toBe(b);
    });
  });

  it("edge.add (with kind)", () => {
    const { a, b } = semanticHashes(src, base, [
      { op: "edge.add", edge: { from: "encoder", to: "rds", kind: "data" } },
    ]);
    expect(a).toBe(b);
  });

  it("edge.add (with tag: quoted, so safe under R4)", () => {
    const { a, b, out } = semanticHashes(src, base, [
      { op: "edge.add", edge: { from: "nginx", to: "rds", kind: "call", tags: ["caption"] } },
    ]);
    expect(a).toBe(b);
    expect(detectUnquotedEdgeTag(out)).toHaveLength(0);
  });

  it("node.remove (leaf)", () => {
    const { a, b } = semanticHashes(src, base, [{ op: "node.remove", id: "lambda" }]);
    expect(a).toBe(b);
  });

  it("node.remove (container subtree)", () => {
    const { a, b } = semanticHashes(src, base, [{ op: "node.remove", id: "encoder-host" }]);
    expect(a).toBe(b);
  });

  it("node.rename (rewrites edge and view references)", () => {
    const { a, b } = semanticHashes(src, base, [{ op: "node.rename", id: "svcs", newId: "svcs-new" }]);
    expect(a).toBe(b);
  });

  it("node.rename (leaf, rewrites edges)", () => {
    const { a, b } = semanticHashes(src, base, [{ op: "node.rename", id: "nginx", newId: "nginx2" }]);
    expect(a).toBe(b);
  });

  it("node.move (container child → root)", () => {
    const { a, b } = semanticHashes(src, base, [{ op: "node.move", id: "lambda", parentId: null }]);
    expect(a).toBe(b);
  });

  it("edge.remove (derived id)", () => {
    const { a, b } = semanticHashes(src, base, [{ op: "edge.remove", id: "nginx->encoder~0" }]);
    expect(a).toBe(b);
  });

  it("edge.set (string edge → promoted to object, then label)", () => {
    const { a, b } = semanticHashes(src, base, [
      { op: "edge.set", id: "user->waf~0", field: "label", value: "Access" },
    ]);
    expect(a).toBe(b);
  });

  it("view.upsert (new)", () => {
    const { a, b } = semanticHashes(src, base, [
      { op: "view.upsert", view: { id: "svc-view", label: "Service", match: { tags: ["svc"] } } },
    ]);
    expect(a).toBe(b);
  });

  it("view.upsert (replaces an existing one)", () => {
    const { a, b } = semanticHashes(src, base, [
      { op: "view.upsert", view: { id: "auth-view", label: "Auth (edited)", match: { kinds: ["auth"] } } },
    ]);
    expect(a).toBe(b);
  });

  it("view.remove", () => {
    const { a, b } = semanticHashes(src, base, [{ op: "view.remove", id: "overview" }]);
    expect(a).toBe(b);
  });

  it("composite op sequence (add → set → edge.add → remove)", () => {
    const { a, b } = semanticHashes(src, base, [
      { op: "node.add", parentId: null, node: { id: "gw", label: "Gateway" } },
      { op: "node.set", id: "gw", field: "position", value: { x: 100, y: 200 } },
      { op: "edge.add", edge: { from: "gw", to: "rds", kind: "data" } },
      { op: "node.remove", id: "caption" },
    ]);
    expect(a).toBe(b);
  });
});

// ══════════════════════════════════════════════════════════════════
describe("applyOpsToSource: equivalence property (fast-check)", () => {
  const base = baseDoc(src);

  // ids of the base leaves (containers excluded to avoid remove cascades)
  function collectLeaves(nodes: ArchDoc["nodes"]): string[] {
    const out: string[] = [];
    for (const n of nodes) {
      if (n.children && n.children.length > 0) out.push(...collectLeaves(n.children));
      else out.push(n.id);
    }
    return out;
  }
  const KINDS = ["proxy", "auth", "data", "call", "cicd", "access"];

  interface Cmd {
    t: number;
    i: number;
    j: number;
    x: number;
    y: number;
    k: number;
  }

  /** Command seeds → an always-valid op sequence (tracks live ids). */
  function buildOps(seeds: Cmd[]): DocPatchOp[] {
    const live = collectLeaves(base.nodes);
    const ops: DocPatchOp[] = [];
    let counter = 0;
    const pick = (idx: number) => live[((idx % live.length) + live.length) % live.length]!;
    for (const c of seeds) {
      let t = c.t % 4;
      if (live.length === 0) t = 1; // must add
      if (t === 0) {
        ops.push({ op: "node.set", id: pick(c.i), field: "position", value: { x: c.x, y: c.y } });
      } else if (t === 1) {
        const id = `gen-${counter++}`;
        // Mixes in `index`: #34 (drop into an auto-layout container = insertion index) started using this
        // field for real, and until then this property only swept append, so **it had never taken the
        // mid-sequence insertion path**. 0…7 covers both in-range and out-of-range (both sides clamp an
        // overflow to the end). Negatives and decimals are **deliberately left out**: there core and io
        // really do diverge (backlog #11), and `autoInsertionIndex` structurally excludes that domain by
        // counting.
        ops.push({ op: "node.add", parentId: null, index: c.j % 8, node: { id, label: `L${counter}` } });
        live.push(id);
      } else if (t === 2) {
        const from = pick(c.i);
        const to = live.length > 1 ? pick(c.i + 1) : from;
        const kind = KINDS[c.k % KINDS.length]!;
        ops.push({ op: "edge.add", edge: { from, to, kind } });
      } else {
        if (live.length <= 1) {
          const id = `gen-${counter++}`;
          ops.push({ op: "node.add", parentId: null, node: { id, label: `L${counter}` } });
          live.push(id);
        } else {
          const idx = ((c.i % live.length) + live.length) % live.length;
          const id = live[idx]!;
          ops.push({ op: "node.remove", id });
          live.splice(idx, 1);
        }
      }
    }
    return ops;
  }

  const cmdArb = fc.record({
    t: fc.integer({ min: 0, max: 3 }),
    i: fc.nat({ max: 1000 }),
    j: fc.nat({ max: 1000 }),
    x: fc.integer({ min: -500, max: 2000 }),
    y: fc.integer({ min: -500, max: 2000 }),
    k: fc.nat({ max: 100 }),
  });

  it("arbitrary op sequence: parseDocument(applyOpsToSource).data means the same as core.applyOps", () => {
    fc.assert(
      fc.property(fc.array(cmdArb, { minLength: 1, maxLength: 12 }), (seeds) => {
        const ops = buildOps(seeds);
        const { a, b } = semanticHashes(src, base, ops);
        return a === b;
      }),
      { numRuns: 400 },
    );
  });

  it("coverage: a sequence containing all 4 major op types passes", () => {
    const ops: DocPatchOp[] = [
      { op: "node.add", parentId: null, node: { id: "cov1", label: "Cov" } },
      { op: "node.set", id: "cov1", field: "position", value: { x: 7, y: 8 } },
      { op: "edge.add", edge: { from: "cov1", to: "encoder", kind: "data" } },
      { op: "node.remove", id: "rds" },
    ];
    const { a, b } = semanticHashes(src, base, ops);
    expect(a).toBe(b);
  });
});

// ══════════════════════════════════════════════════════════════════
// edge.set in-place replacement: alignment preservation + anchor policy (backlog #60)
// ══════════════════════════════════════════════════════════════════

describe("edge.set preserves EdgeString alignment (#60)", () => {
  /** The `:` column of the fixture's edge lines: aligned by hand, and what P6 and §10.1 say to keep. */
  const colonColumns = (source: string): number[] =>
    source
      .split("\n")
      .filter((l) => /^\s+- "/.test(l) && l.includes(" -> "))
      .map((l) => l.indexOf(" : "))
      .filter((i) => i >= 0);

  it("changing a single kind does not scatter the columns", () => {
    const before = colonColumns(src);
    expect(new Set(before).size, "this test only means something if the fixture aligns its columns").toBe(1);
    const out = applyOpsToSource(src, [{ op: "edge.set", id: "user->waf~0", field: "kind", value: "data" }]);
    expect(colonColumns(out)).toEqual(before);
    expect(out).toContain('"user -> waf          : data"');
  });

  it("a **bulk change of 14** does not scatter the columns either: the real scenario #60 creates", () => {
    const doc = baseDoc(src);
    const ops: DocPatchOp[] = (doc.edges ?? []).map((e, i) => ({
      op: "edge.set",
      id: `${e.from}->${e.to}~${(doc.edges ?? []).slice(0, i).filter((p) => p.from === e.from && p.to === e.to).length}`,
      field: "kind",
      value: "auth",
    }));
    const out = applyOpsToSource(src, ops);
    expect(colonColumns(out)).toEqual(colonColumns(src));
    // all of them became auth.
    expect(reparseValid(out).edges!.every((e) => e.kind === "auth")).toBe(true);
  });

  it("`#tag` and end-of-line comments survive", () => {
    const out = applyOpsToSource(src, [{ op: "edge.set", id: "svcs->apigw~0", field: "kind", value: "auth" }]);
    expect(out).toContain(": auth #caption");
    expect(out).toContain("# ← a container (row band) as an endpoint");
  });

  it("**undo restores the bytes exactly**: the re-serialization path lost 72 bytes", () => {
    const doc = baseDoc(src);
    const ops: DocPatchOp[] = [{ op: "edge.set", id: "user->waf~0", field: "kind", value: "data" }];
    const fwd = applyOps(doc, ops);
    const mid = applyOpsToSource(src, ops);
    expect(mid).not.toBe(src);
    expect(applyOpsToSource(mid, fwd.inverse)).toBe(src);
  });

  it("falls back to re-serialization for shapes it cannot be sure of: a tag splitting the kind", () => {
    const weird = ["version: 1", "kinds:", "  x: {}", "nodes: [{id: a}, {id: b}]", "edges:", '  - "a -> b : k1 #t k2"', ""].join("\n");
    // Even on fallback the **meaning must be right** (only alignment is lost).
    const out = applyOpsToSource(weird, [{ op: "edge.set", id: "a->b~0", field: "kind", value: "x" }]);
    const doc = reparseValid(out);
    expect(doc.edges![0]!.kind).toBe("x");
  });

  it("**offsets cannot be trusted for an escaped quoted value**: the meaning is right even on fallback", () => {
    // `src.slice(r[0]+1, r[1]-1)` differs from the parsed value (backslashes are folded), so the span
    // arithmetic is off. Removing the offset check here **cuts the wrong bytes**.
    const esc = [
      "version: 1",
      "kinds:",
      "  x: {}",
      "  call: {}",
      "nodes: [{id: a}, {id: b}]",
      "edges:",
      '  - "a -> b : call | q\\"uote"',
      "",
    ].join("\n");
    const before = reparseValid(esc);
    expect(before.edges![0]!.label).toBe('q"uote');
    const out = applyOpsToSource(esc, [{ op: "edge.set", id: "a->b~0", field: "kind", value: "x" }]);
    const after = reparseValid(out);
    // The meaning must be intact: only the kind changes and the quotes in the label must survive.
    expect(after.edges![0]!.kind).toBe("x");
    expect(after.edges![0]!.label).toBe('q"uote');
    expect(after.edges![0]!.from).toBe("a");
  });

  it("**`#` in an unquoted scalar is a comment**: only an after-the-fact value comparison catches the loss", () => {
    // It must be unquoted with no space after the colon for YAML to read it as a scalar (` : ` makes it
    // a mapping).
    const plain = [
      "version: 1",
      "kinds:",
      "  k: {}",
      "nodes: [{id: a}, {id: b}]",
      "edges:",
      "  - a -> b:k | label",
      "",
    ].join("\n");
    expect(reparseValid(plain).edges![0]!.label).toBe("label");
    // Only a **`#` after a space** becomes a YAML comment (`series#item`, with no space, is not one). The
    // in-place replacement would be swallowed by the comment, so fall back and write a quoted string.
    const out = applyOpsToSource(plain, [{ op: "edge.set", id: "a->b~0", field: "label", value: "has #hash" }]);
    const after = reparseValid(out);
    expect(after.edges![0]!.label, "the label must not be swallowed as a comment").toBe("has #hash");
  });

  it("removing the kind canonicalizes: the colon disappears, so alignment cannot be preserved", () => {
    const out = applyOpsToSource(src, [{ op: "edge.set", id: "user->waf~0", field: "kind", value: undefined }]);
    expect(out).toContain('"user -> waf"');
    expect(reparseValid(out).edges![0]!.kind).toBeUndefined();
  });
});

describe("an anchored EdgeString follows the ADR 0006 policy too (silent divergence caught by #60)", () => {
  const anchored = [
    "version: 1",
    "kinds:",
    "  call: {label: Call}",
    "  auth: {label: Auth}",
    "nodes: [{id: a}, {id: b}, {id: c}]",
    "edges:",
    '  - &shared "a -> b : call"',
    "  - *shared",
    '  - "a -> c : call"',
    "",
  ].join("\n");

  it("writing the definition site **expands the aliases**: no divergence from core", () => {
    const doc = baseDoc(anchored);
    const ops: DocPatchOp[] = [{ op: "edge.set", id: "a->b~0", field: "kind", value: "auth" }];
    const out = applyOpsToSource(anchored, ops);
    // The old value is expanded as a literal into the alias site and only the definition gets the new one.
    expect(out).toContain('&shared "a -> b : auth"');
    expect(out).not.toContain("*shared");
    expect(hashValue(applyOps(doc, ops).doc)).toBe(hashValue(reparseValid(out)));
  });

  it("would have diverged before the fix: losing this property makes the screen and saved bytes differ", () => {
    // While `setValueRange` returned null for scalars, `planAnchorWrite` came out as `plain`, so the
    // alias followed the definition: **core (definition only) ≠ io (both)** (0 diagnostics). The test
    // above is the regression guard.
    const doc = baseDoc(anchored);
    const ops: DocPatchOp[] = [{ op: "edge.set", id: "a->b~0", field: "kind", value: "auth" }];
    const io = reparseValid(applyOpsToSource(anchored, ops));
    const core = applyOps(doc, ops).doc;
    expect(io.edges!.map((e) => e.kind)).toEqual(core.edges!.map((e) => e.kind));
  });
});

// ══════════════════════════════════════════════════════════════════
// #76: downgrade is **triggered by removal**. Value edits leave the notation alone (§10.1, decision (a))
// ══════════════════════════════════════════════════════════════════

/** One edge written as a flow map. `label` is expressible as EdgeString, `waypoints` is not. */
const MAP_EDGE = [
  "version: 1",
  "nodes:",
  "  - {id: a, label: A}",
  "  - {id: b, label: B}",
  "kinds:",
  "  auth: {label: Auth}",
  "  data: {label: Data}",
  "edges:",
  '  - {from: a, to: b, kind: auth, label: "Session"}',
  "",
].join("\n");

describe("#76 value edits keep the map notation", () => {
  const base = () => baseDoc(MAP_EDGE);

  it("**stays a map even when kind changes**: this is the behavior #76 fixed", () => {
    // Before: `- {from: a, to: b, kind: auth, label: "session"}` → `- "a -> b : data | session"` (measured)
    const ops: DocPatchOp[] = [{ op: "edge.set", id: "a->b~0", field: "kind", value: "data" }];
    const out = applyOpsToSource(MAP_EDGE, ops);
    expect(out).toContain("{from: a, to: b, kind: data");
    expect(out).not.toContain('"a -> b');
    const { a, b } = semanticHashes(MAP_EDGE, base(), ops);
    expect(a).toBe(b); // The notation is kept, and the two ledgers still describe the same document
  });

  it("stays a map when label changes too", () => {
    const out = applyOpsToSource(MAP_EDGE, [{ op: "edge.set", id: "a->b~0", field: "label", value: "Re-auth" }]);
    expect(out).toContain("{from: a, to: b, kind: auth");
    expect(out).toContain("Re-auth");
    expect(out).not.toContain('"a -> b');
  });

  it("stays a map even when an inexpressible field is **added** (as it already did)", () => {
    const out = applyOpsToSource(MAP_EDGE, [{ op: "edge.set", id: "a->b~0", field: "fromSide", value: "top" }]);
    expect(out).toContain("fromSide: top");
    expect(out).not.toContain('"a -> b');
  });

  it("an edge written as a block map stays block after a value edit too", () => {
    const block = [
      "version: 1",
      "nodes:",
      "  - {id: a, label: A}",
      "  - {id: b, label: B}",
      "kinds:",
      "  auth: {label: Auth}",
      "  data: {label: Data}",
      "edges:",
      "  - from: a",
      "    to: b",
      "    kind: auth",
      "",
    ].join("\n");
    const out = applyOpsToSource(block, [{ op: "edge.set", id: "a->b~0", field: "kind", value: "data" }]);
    expect(out).toContain("  - from: a");
    expect(out).toContain("    kind: data");
    expect(out).not.toContain('"a -> b');
    reparseValid(out);
  });

  it("**deleting an expressible field is not a trigger**: removing label does not downgrade", () => {
    // The remaining fields {from,to,kind} are expressible, but §10.1 speaks of removing an
    // *inexpressible* field.
    const out = applyOpsToSource(MAP_EDGE, [{ op: "edge.set", id: "a->b~0", field: "label", value: undefined }]);
    expect(out).toContain("{from: a, to: b, kind: auth}");
    expect(out).not.toContain('"a -> b');
    reparseValid(out);
  });
});

describe("#76 deleting an inexpressible field still downgrades: the condition in the spec", () => {
  const withWp = [
    "version: 1",
    "nodes:",
    "  - {id: a, label: A}",
    "  - {id: b, label: B}",
    "kinds:",
    "  auth: {label: Auth}",
    "edges:",
    '  - {from: a, to: b, kind: auth, waypoints: [[10, 20]]}',
    "",
  ].join("\n");

  it("removing waypoints → returns to string notation", () => {
    const ops: DocPatchOp[] = [{ op: "edge.set", id: "a->b~0", field: "waypoints", value: undefined }];
    const out = applyOpsToSource(withWp, ops);
    expect(out).toContain('"a -> b : auth"');
    expect(out).not.toContain("waypoints");
    const { a, b } = semanticHashes(withWp, baseDoc(withWp), ops);
    expect(a).toBe(b);
  });

  it("removing fromSide triggers it too: EdgeString cannot hold that field", () => {
    const withSide = withWp.replace("waypoints: [[10, 20]]", "fromSide: top");
    const out = applyOpsToSource(withSide, [{ op: "edge.set", id: "a->b~0", field: "fromSide", value: undefined }]);
    expect(out).toContain('"a -> b : auth"');
  });

  it("does not downgrade while an inexpressible field **remains**", () => {
    const two = withWp.replace("waypoints: [[10, 20]]", "waypoints: [[10, 20]], fromSide: top");
    const out = applyOpsToSource(two, [{ op: "edge.set", id: "a->b~0", field: "waypoints", value: undefined }]);
    expect(out).toContain("fromSide: top");
    expect(out).not.toContain('"a -> b');
  });

  it("does not downgrade when comments are attached: lossless condition (#11)", () => {
    const commented = withWp.replace(
      '  - {from: a, to: b, kind: auth, waypoints: [[10, 20]]}',
      '  - {from: a, to: b, kind: auth, waypoints: [[10, 20]]} # waypoint tuned by hand',
    );
    const out = applyOpsToSource(commented, [{ op: "edge.set", id: "a->b~0", field: "waypoints", value: undefined }]);
    expect(out).toContain("waypoint tuned by hand");
    expect(out).not.toContain('"a -> b');
  });
});

describe("an edge with `style.animated` keeps the object notation", () => {
  // EdgeString has no syntax for `style`, so demoting such an edge would drop the override.
  const source = MAP_EDGE.replace("kind: auth,", "kind: auth, style: {animated: false},");

  it("starts from a map that carries the override", () => {
    expect(source).toContain("style: {animated: false}");
  });

  it.each([
    ["kind", "data"],
    ["label", undefined],
  ] as const)("edge.set %s leaves it a map with `animated` intact", (field, value) => {
    const out = applyOpsToSource(source, [{ op: "edge.set", id: "a->b~0", field, value }]);
    expect(out).toContain("style: {animated: false}");
    expect(out).not.toContain('"a -> b');
    expect(reparseValid(out).edges![0]).toMatchObject({ from: "a", to: "b", style: { animated: false } });
  });
});
