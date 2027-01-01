/**
 * Comment ownership: **a comment on the preceding line belongs to the item after it** (backlog #38).
 *
 * In YAML a `#` comment on its own line before an item is that item's `commentBefore` (the parser's
 * model). But `itemLineStart` gave the line start of the item **range** as the insertion point, and
 * **the comment line is outside the range**, so an insert at an index wedged itself between the
 * comment and its owner and **the comment became the new item's**.
 *
 * The resulting YAML is valid, so the corruption guard (ADR 0005) cannot catch it and there are 0
 * diagnostics: on save the comment's meaning changes silently. The `svcs` children in the fixture
 * have no comments, so the existing tests did not catch it either. That is why this file was written
 * first (all failing) and the implementation fixed afterwards.
 *
 * Three paths use the same insertion point: `node.add` (index) · `edge.add` (index) · `node.move`
 * (destination).
 *
 * > [!note] **The removal side was deliberately not made symmetric**: the last describe below pins
 * > that current behavior. The rationale is in `docs/backlog.md` #52.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import * as YAML from "yaml";
import { applyOps, hashValue, validate, type DocPatchOp } from "@archflow/core";
import { applyOpsToSource, parseDocument } from "./document.js";

/** A minimal document with only a child sequence. */
const doc = (kids: string[]): string =>
  // Blank lines are left **truly empty**: with indent-only lines, the `trim()` check and the source
  // assertion would disagree.
  ["version: 1", "nodes:", "  - id: p", "    children:", ...kids.map((k) => (k === "" ? "" : `      ${k}`)), ""].join("\n");
/** Only the lines of the children area: seeing the **relative order** of comments and items needs a line array. */
const kidsOf = (src: string): string[] =>
  src
    .split("\n")
    .filter((l) => /^ {6}\S/.test(l))
    .map((l) => l.trim());

const addAt = (index: number): DocPatchOp => ({ op: "node.add", parentId: "p", node: { id: "new" }, index });

describe("node.add(index): does not wedge between a comment and its owner", () => {
  it("leaves the comment before the target item **with the target**", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "# b is the payment gateway", "- {id: b}"]), [addAt(1)]);
    expect(kidsOf(out)).toEqual(["- {id: a}", "- id: new", "# b is the payment gateway", "- {id: b}"]);
  });

  it("leaves the whole block with the target when the comment spans several lines", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "# first line", "# second line", "- {id: b}"]), [addAt(1)]);
    expect(kidsOf(out)).toEqual(["- {id: a}", "- id: new", "# first line", "# second line", "- {id: b}"]);
  });

  it("index 0: the comment before the first item stays with that item too", () => {
    const out = applyOpsToSource(doc(["# a is the first service", "- {id: a}", "- {id: b}"]), [addAt(0)]);
    expect(kidsOf(out)).toEqual(["- id: new", "# a is the first service", "- {id: a}", "- {id: b}"]);
  });

  it("inserts before the whole group of blank line + comment, so visual groups stay intact", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "", "# b note", "- {id: b}"]), [addAt(1)]);
    // `kidsOf` filters out blank lines, so check the source text
    expect(out).toContain("      - {id: a}\n      - id: new\n\n      # b note\n      - {id: b}");
  });

  it("carries along the blank line after a comment too", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "# b note", "", "- {id: b}"]), [addAt(1)]);
    expect(out).toContain("      - {id: a}\n      - id: new\n      # b note\n\n      - {id: b}");
  });

  it("behaves as before without comments: blank-lines-only cases are left alone", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "", "- {id: b}"]), [addAt(1)]);
    expect(out).toContain("      - {id: a}\n\n      - id: new\n      - {id: b}");
  });

  it("an **end-of-line** comment on the previous item was never a problem (regression guard)", () => {
    const out = applyOpsToSource(doc(["- {id: a}   # a note", "- {id: b}"]), [addAt(1)]);
    expect(kidsOf(out)).toEqual(["- {id: a}   # a note", "- id: new", "- {id: b}"]);
  });

  it("append (no index) goes after the last item, regardless of comments", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "# b note", "- {id: b}"]), [
      { op: "node.add", parentId: "p", node: { id: "new" } },
    ]);
    expect(kidsOf(out)).toEqual(["- {id: a}", "# b note", "- {id: b}", "- id: new"]);
  });
});

/**
 * Verified with a **real fixture**, not a synthetic document: the reason this defect is dangerous is
 * right there in the fixture. `# ── External ──` and `# ── AWS production ──` are not item
 * descriptions but **section headers**. An index insert that wedges into one makes the header the
 * new node's and the document structure is misread.
 */
describe("section headers in the real fixture", () => {
  const FIXTURE = readFileSync(resolvePath(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/platform.arch.yaml"), "utf-8");

  it("a top-level index 2 insert does not steal the `# ── AWS production ──` header", () => {
    // Top-level index 2 = the `cloud` position. A blank line + section header comes before it.
    const out = applyOpsToSource(FIXTURE, [{ op: "node.add", parentId: null, node: { id: "newbox" }, index: 2 }]);
    const lines = out.split("\n");
    const header = lines.findIndex((l) => l.includes("── AWS production"));
    const newNode = lines.findIndex((l) => l.includes("id: newbox"));
    const awsProd = lines.findIndex((l) => l.includes("id: cloud"));
    // The order must be new node → (blank line) → header → cloud
    expect(newNode).toBeLessThan(header);
    expect(header).toBeLessThan(awsProd);
    // `# ── External ──` stays in front of user
    const outer = lines.findIndex((l) => l.includes("── External"));
    expect(outer).toBeLessThan(lines.findIndex((l) => l.includes("id: user")));
    expect(lines.findIndex((l) => l.includes("id: waf"))).toBeLessThan(newNode);
  });

  it("inserting before `# ── External ──` (index 0) leaves the header with user", () => {
    const out = applyOpsToSource(FIXTURE, [{ op: "node.add", parentId: null, node: { id: "first" }, index: 0 }]);
    const lines = out.split("\n");
    expect(lines.findIndex((l) => l.includes("id: first"))).toBeLessThan(lines.findIndex((l) => l.includes("── External")));
  });

  it("keeps the number of comments unchanged: none duplicated or lost", () => {
    const count = (t: string): number => (t.match(/^\s*#/gm) ?? []).length;
    const out = applyOpsToSource(FIXTURE, [{ op: "node.add", parentId: null, node: { id: "newbox" }, index: 2 }]);
    expect(count(out)).toBe(count(FIXTURE));
  });
});

describe("edge.add(index): uses the same insertion point", () => {
  const edgeDoc = (items: string[]): string =>
    ["version: 1", "nodes:", "  - {id: a}", "  - {id: b}", "edges:", ...items.map((i) => `  ${i}`), ""].join("\n");

  it("leaves the comment before the target edge with that edge", () => {
    const out = applyOpsToSource(edgeDoc(['- "a -> b"', "# note on the second edge", '- "b -> a"']), [
      { op: "edge.add", edge: { from: "a", to: "b", kind: "x" }, index: 1 },
    ]);
    // `nodes:` items have the same 2-space indent, so look only **from the edges section on**
    const lines = out.split("\n");
    const from = lines.findIndex((l) => l.startsWith("edges:"));
    expect(
      lines
        .slice(from + 1)
        .filter((l) => /^ {2}\S/.test(l))
        .map((l) => l.trim()),
    ).toEqual(['- "a -> b"', '- "a -> b : x"', "# note on the second edge", '- "b -> a"']);
  });
});

describe("node.move (destination): uses the same insertion point", () => {
  it("places the moved node before the destination's comment", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "# b note", "- {id: b}", "- {id: c}"]), [
      { op: "node.move", id: "c", parentId: "p", index: 1 },
    ]);
    expect(kidsOf(out)).toEqual(["- {id: a}", "- {id: c}", "# b note", "- {id: b}"]);
  });

  it("re-parses the whole document and preserves its meaning", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "# b note", "- {id: b}", "- {id: c}"]), [
      { op: "node.move", id: "c", parentId: "p", index: 1 },
    ]);
    expect(out).toContain("# b note");
    // The comment appears only once: it was not duplicated
    expect(out.split("# b note").length - 1).toBe(1);
  });
});

/**
 * **The removal and move-source sides were not made symmetric**: that decision is pinned here
 * (backlog #52).
 *
 * ADR 0004 left the lesson that "fixing only insertion lets removal create that state", but that case
 * was a correctness defect in which the removal path wrote **invalid YAML**. This one is different:
 * both options give valid YAML, and "who owns the comment" is a **judgment call**. And the parser
 * cannot tell a section header from an item description:
 *
 * ```yaml
 * nodes:
 *   # ── External ──────────────
 *   - {id: user}      ← this comment belongs to the **section**, not to user (the fixture does this)
 * ```
 *
 * Deleting the comment along with `user` makes **the section header disappear**, an invisible data
 * loss. Keeping it makes it read as describing the next item, but that shows in the diff and can be
 * undone. Both are imperfect; the reversible one was chosen.
 */
describe("removal and move-source keep comments (intentional asymmetry, #52)", () => {
  it("node.remove: the comment stays (it is not deleted)", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "# b note", "- {id: b}", "- {id: c}"]), [
      { op: "node.remove", id: "b" },
    ]);
    expect(kidsOf(out)).toEqual(["- {id: a}", "# b note", "- {id: c}"]);
  });

  it("node.move: the comment stays at the source (it does not follow)", () => {
    const out = applyOpsToSource(doc(["- {id: a}", "# b note", "- {id: b}", "- {id: c}"]), [
      { op: "node.move", id: "b", parentId: "p", index: 2 },
    ]);
    expect(kidsOf(out)).toEqual(["- {id: a}", "# b note", "- {id: c}", "- {id: b}"]);
  });

  it("the fixture's section headers justify this: there really are comments that must not be deleted", () => {
    // `# ── External ──` is not a description of `user` but the header of the group below it.
    const src = ["version: 1", "nodes:", "  # ── External ──", "  - {id: user}", "  - {id: waf}", ""].join("\n");
    const out = applyOpsToSource(src, [{ op: "node.remove", id: "user" }]);
    expect(out).toContain("# ── External ──");
  });
});

/**
 * **Lossless condition for edge downgrade**: §10.1 conditions the downgrade of an object edge to a
 * string on *"only when a lossless round trip is confirmed"*, but the implementation only checked
 * whether the fields were expressible and **did not count comments**. So it replaced the whole item
 * with a string and the comments inside silently vanished: 0 diagnostics, and the corruption guard
 * stayed silent (valid YAML).
 *
 * **Two shipped buttons** take this path: "Remove all" waypoints in the edge inspector
 * (`EdgeInspector`) and removing the last waypoint by double-click (`InteractiveEdge`). Both emit
 * `edge.set waypoints undefined`.
 */
describe("edge downgrade does not lose comments (#11 · §10.1)", () => {
  const withComments = [
    "version: 1",
    "nodes: [{id: a}, {id: b}]",
    "edges:",
    "  - from: a",
    "    to: b            # target picked by hand",
    "    waypoints: [[100, 200]]",
    "",
  ].join("\n");

  it("keeps the object notation instead of downgrading when there are comments", () => {
    const out = applyOpsToSource(withComments, [
      { op: "edge.set", id: "a->b~0", field: "waypoints", value: undefined },
    ]);
    expect(YAML.parseDocument(out).errors).toEqual([]);
    expect(out).toContain("# target picked by hand");
    expect(out).toContain("from: a"); // object notation kept
    expect(out).not.toContain('"a -> b"');
    // the data is the same as core's
    const core = applyOps(validate(parseDocument(withComments).data).doc!, [
      { op: "edge.set", id: "a->b~0", field: "waypoints", value: undefined },
    ]).doc;
    expect(hashValue(validate(YAML.parse(out)).doc)).toBe(hashValue(core));
  });

  it("preserves preceding-line comments too", () => {
    const src = [
      "version: 1",
      "nodes: [{id: a}, {id: b}]",
      "edges:",
      "  - from: a",
      "    to: b",
      "    # this waypoint is here to avoid an overlap",
      "    waypoints: [[100, 200]]",
      "",
    ].join("\n");
    const out = applyOpsToSource(src, [{ op: "edge.set", id: "a->b~0", field: "style", value: { width: 2 } }]);
    expect(out).toContain("# this waypoint");
  });

  it("downgrades as before when there are no comments: the return to canonical notation is kept", () => {
    const clean = [
      "version: 1",
      "nodes: [{id: a}, {id: b}]",
      "edges:",
      "  - from: a",
      "    to: b",
      "    waypoints: [[100, 200]]",
      "",
    ].join("\n");
    const out = applyOpsToSource(clean, [
      { op: "edge.set", id: "a->b~0", field: "waypoints", value: undefined },
    ]);
    expect(out).toContain('- "a -> b"');
    expect(out).not.toContain("from: a");
  });

  /**
   * The anchor side is **not a fixed defect but a conservative choice**. The anchor is outside the item
   * range, so it survives a downgrade (`&e1 "a -> b"`) and aliases still resolve; reverting this with a
   * mutant therefore does not fail the assertion. The reason to block it anyway: in a document that
   * aliases the same anchor **as an edge item** (`edges: [&e1 {...}, *e1]`), downgrading turns the
   * alias site into a string too, while `core.applyOps` changes only one item → doc↔source divergence
   * (family of #9). Rewriting less is safer, and it follows the precedent of ADR 0004 rejecting the
   * removal of an anchored flow item. A place to revisit once #9 is decided.
   */
  it("does not downgrade an anchored edge either: a conservative choice (#9)", () => {
    const anchored = [
      "version: 1",
      "nodes: [{id: a}, {id: b}]",
      "edges:",
      "  - &e1 {from: a, to: b, waypoints: [[1, 2]]}",
      "x-ref: *e1",
      "",
    ].join("\n");
    const out = applyOpsToSource(anchored, [
      { op: "edge.set", id: "a->b~0", field: "waypoints", value: undefined },
    ]);
    expect(YAML.parseDocument(out).errors).toEqual([]);
    expect(out).toContain("&e1");
  });
});

/**
 * **`view.upsert` now edits field by field** (backlog #80, 2026-08-07).
 *
 * This spot used to hold a test **pinning the status quo** that "the whole item is rewritten, an
 * accepted limitation for now". Its docblock listed three reasons and said *"when a decision changes
 * the behavior, the signal will come from here"*, and that signal did come. Two of the three were
 * closed:
 *
 * - Field granularity **preserves** anchors and so runs straight into **#9** (doc↔source semantic
 *   divergence on anchored value replacement) → **#9 was closed by #56 Phase 2** (2026-08-02).
 *   `planAnchorWrite` (ADR 0006 Phase 2) now holds that policy.
 * - The judgment to turn comment "loss" into "staleness" was **#52**, undecided → **#52 was settled
 *   as (a) keep the current behavior** (2026-08-01).
 *
 * The third ("core replaces the whole thing via `structuredClone`, so field granularity redefines
 * the op's meaning") is still a valid point, so it is **answered by equality of the resulting
 * document**: the last test below pins that with `hashValue`.
 *
 * What got better (measured, `platform`): **a `view.upsert` that changes no value does not touch a
 * single byte**. Before, that alone blew a one-line flow view up into a 6-line block (101 lines →
 * 106 lines).
 */
describe("view.upsert edits field by field (#80)", () => {
  const src = readFileSync(
    resolvePath(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/platform.arch.yaml"),
    "utf-8",
  );
  const viewsOf = (text: string) => (parseDocument(text).data as { views: Record<string, unknown>[] }).views;

  it("**leaves the bytes as they are when no value changes**: all three views", () => {
    for (const v of viewsOf(src)) {
      const out = applyOpsToSource(src, [{ op: "view.upsert", view: v as never }]);
      expect(out, `view ${String(v.id)}`).toBe(src);
    }
  });

  it("changes only the lines of the changed fields, so comments and notation inside the item survive", () => {
    // Modify a field that already exists in `overview` (a missing field is an addition and adds a line;
    // that is checked separately below).
    const v = { ...viewsOf(src).find((x) => x.id === "overview")!, label: "Bird" };
    const out = applyOpsToSource(src, [{ op: "view.upsert", view: v as never }]);
    // These two used to disappear.
    expect(out).toContain("match: {}                                  # focus everything");
    expect(out).toContain("# saved collapse state");
    expect(out).toContain("collapse: [live-captions, svcs]"); // not expanded into block style
    expect(out.split("\n")).toHaveLength(src.split("\n").length);
  });

  it("keeps a one-line flow view on one line, with no blow-up", () => {
    expect(src).toContain("- {id: auth-view,");
    const v = { ...viewsOf(src).find((x) => x.id === "auth-view")!, label: "auth" };
    const out = applyOpsToSource(src, [{ op: "view.upsert", view: v as never }]);
    expect(out).toContain("- {id: auth-view,");
    expect(out).toContain("label: auth");
    expect(out.split("\n")).toHaveLength(src.split("\n").length);
  });

  it("comments inside a flow item survive too (they used to disappear along with it)", () => {
    const flow = "version: 1\nnodes: [{id: a}]\nviews: [{id: v1, # why this view\n  others: dim}] # view list\n";
    const out = applyOpsToSource(flow, [{ op: "view.upsert", view: { id: "v1", others: "hide" } }]);
    expect(YAML.parseDocument(out).errors).toEqual([]);
    expect(out).toContain("# why this view");
    expect(out).toContain("# view list");
    expect(out).toContain("others: hide");
  });

  it("a flow item stays flow when a field is added", () => {
    const flow = "version: 1\nnodes: [{id: a}]\nviews: [{id: v1, others: dim}]\n";
    const out = applyOpsToSource(flow, [
      { op: "view.upsert", view: { id: "v1", others: "dim", highlight: true } },
    ]);
    expect(YAML.parseDocument(out).errors).toEqual([]);
    expect(out).toContain("[{id: v1,");
    expect(out).toContain("highlight: true");
    expect(out.split("\n")).toHaveLength(flow.split("\n").length); // no extra lines
  });

  it("adding and deleting fields also touches only that line", () => {
    const base = viewsOf(src).find((x) => x.id === "caption-view")!;
    const added = applyOpsToSource(src, [{ op: "view.upsert", view: { ...base, dimOpacity: 0.3 } as never }]);
    expect(added.split("\n")).toHaveLength(src.split("\n").length + 1);
    expect(added).toContain("dimOpacity: 0.3");

    const { focus: _drop, ...removed } = base;
    const out = applyOpsToSource(src, [{ op: "view.upsert", view: removed as never }]);
    expect(out.split("\n")).toHaveLength(src.split("\n").length - 1);
    expect(out).not.toContain("focus: highlight");
  });

  /**
   * The two below are cases where the value **grew**: if the same comparison function leaked into
   * "equal if the leading part is equal", the edit would be skipped and **the change the user asked
   * for would silently disappear**. A mutant sweep exposed that hole.
   */
  it("does not treat a sequence with an added element as equal", () => {
    const doc = [
      "version: 1",
      "nodes: [{id: a}, {id: b}]",
      "views:",
      "  - id: v1",
      "    collapse: [a]",
      "",
    ].join("\n");
    const out = applyOpsToSource(doc, [{ op: "view.upsert", view: { id: "v1", collapse: ["a", "b"] } }]);
    expect((parseDocument(out).data as { views: { collapse: string[] }[] }).views[0]!.collapse).toEqual(["a", "b"]);
  });

  it("does not treat a nested map with an added key as equal", () => {
    const doc = [
      "version: 1",
      "nodes: [{id: a}]",
      "views:",
      "  - id: v1",
      "    match: {tags: [x]}",
      "",
    ].join("\n");
    const out = applyOpsToSource(doc, [
      { op: "view.upsert", view: { id: "v1", match: { tags: ["x"], mode: "all" } } },
    ]);
    expect((parseDocument(out).data as { views: { match: unknown }[] }).views[0]!.match).toEqual({
      tags: ["x"],
      mode: "all",
    });
  });

  it("**gives the same resulting document as core**: field granularity does not change the op's meaning", () => {
    const view = { id: "overview", label: "changed", match: {}, collapse: ["svcs"] };
    const io = validate(parseDocument(applyOpsToSource(src, [{ op: "view.upsert", view: view as never }])).data).doc!;
    const core = applyOps(validate(parseDocument(src).data).doc!, [{ op: "view.upsert", view: view as never }]).doc;
    expect(hashValue(io)).toBe(hashValue(core));
  });
});


describe("end boundary of removal: does not delete a following shallower comment (found in #67)", () => {
  it("deleting a container whose last child has a trailing comment keeps the next sibling's description comment and indentation", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: g",
      "    children:",
      "      - {id: a}",
      "      # a tail",
      "  # c note",
      "  - {id: c}",
      "",
    ].join("\n");
    // Before: "nodes:\n- {id: c}\n": the comment vanished and c was pushed to column 0.
    expect(applyOpsToSource(src, [{ op: "node.remove", id: "g" }])).toBe(
      ["version: 1", "nodes:", "  # c note", "  - {id: c}", ""].join("\n"),
    );
  });

  it("keeps the top-level comment right below when the last item is deleted", () => {
    const src = ["version: 1", "nodes:", "  - {id: a}", "  - id: b", "    label: B", "    # b tail", "# edge section", "edges: []", ""].join("\n");
    expect(applyOpsToSource(src, [{ op: "node.remove", id: "b" }])).toBe(
      ["version: 1", "nodes:", "  - {id: a}", "# edge section", "edges: []", ""].join("\n"),
    );
  });
});
