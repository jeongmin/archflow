/**
 * Edits that **write to** an anchored value: ADR 0006 Phase 2 / backlog #9.
 *
 * Phase 1 only dealt with edits that **delete or intercept** an anchor (graph + unified guard).
 * This closes the other half: core (memory) and io (text) diverged when an anchored value was
 * **modified**.
 *
 * ## Two policies
 *
 * | What the batch contains | What io does | Result |
 * |---|---|---|
 * | The definition site only | **Expand, then edit**: copy the old value's bytes into each alias site and give only the definition the new value | Sharing is broken. Matches core |
 * | The definition + **all** alias sites with the same value | Write only the definition and **skip** the alias ops | Sharing is kept. Matches core |
 *
 * The second is the key assertion of this file. The ADR designed [all of them] as an "N-op fan-out",
 * but **implemented literally, the anchor dies**: the value range at an alias site is `*v` itself,
 * so the replacement overwrites it. The document hashes match, but `&v` is left orphaned with zero
 * aliases and nothing is shared from the next edit on.
 *
 * ## Expansion is a **byte copy**, not re-serialization
 *
 * The source bytes of the definition value go into the alias site as they are. The notation
 * (`[10, 20]` vs `{x: 10, y: 20}`) is preserved for free and `styledValue` is not involved.
 * In exchange, **a multi-line value cannot be copied**: putting it in an inline position breaks the
 * indentation. Edits to the definition site of such an anchor are rejected.
 *
 * ## The anchor token stays
 *
 * After expansion `&v` is an orphan with zero aliases, but it is **entirely valid** (0 diagnostics).
 * Removing it would need a span helper that differs depending on whether the value is on the same
 * line or the next one (removing it unconditionally gives `BLOCK_AS_IMPLICIT_KEY`), and it would
 * throw away a name a person wrote by hand. Following P6 (minimal intrusion), we **leave it alone**.
 */
import { describe, expect, it } from "vitest";
import { applyOps, hashValue, validate, type ArchDoc, type DocPatchOp } from "@archflow/core";
import { applyOpsToSource, parseDocument } from "./document.js";

const docOf = (src: string): ArchDoc => {
  const d = validate(parseDocument(src).data).doc;
  if (!d) throw new Error(`the base document is invalid: ${src}`);
  return d;
};

/** Are the io result and the core result **the same document**? The only contract between the two ledgers. */
const converges = (src: string, ops: DocPatchOp[]): boolean => {
  const io = validate(parseDocument(applyOpsToSource(src, ops)).data).doc;
  const core = validate(applyOps(docOf(src), ops).doc).doc;
  return io !== null && hashValue(io) === hashValue(core);
};

const set = (id: string, field: string, value: unknown): DocPatchOp =>
  ({ op: "node.set", id, field, value }) as DocPatchOp;

describe("editing only the definition site: expand, then edit", () => {
  const SRC = "version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}]\n";

  it("puts the old value in the alias site and gives only the definition the new value", () => {
    expect(applyOpsToSource(SRC, [set("a", "label", "NEW")])).toBe(
      "version: 1\nnodes: [{id: a, label: &v NEW}, {id: b, label: L}]\n",
    );
  });

  it("converges with core (this is the substance of #9)", () => {
    expect(converges(SRC, [set("a", "label", "NEW")])).toBe(true);
  });

  it("expands all of them when there are several aliases", () => {
    const src = "version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}, {id: c, label: *v}]\n";
    expect(applyOpsToSource(src, [set("a", "label", "NEW")])).toBe(
      "version: 1\nnodes: [{id: a, label: &v NEW}, {id: b, label: L}, {id: c, label: L}]\n",
    );
    expect(converges(src, [set("a", "label", "NEW")])).toBe(true);
  });

  it("preserves the notation because expansion is a **byte copy**: sequence shorthand position (#50)", () => {
    const src = "version: 1\nnodes: [{id: a, position: &p [10, 20]}, {id: b, position: *p}]\n";
    expect(applyOpsToSource(src, [set("a", "position", { x: 30, y: 40 })])).toBe(
      "version: 1\nnodes: [{id: a, position: &p [30, 40]}, {id: b, position: [10, 20]}]\n",
    );
  });

  it("keeps the anchor token: an orphan with zero aliases is valid YAML", () => {
    const out = applyOpsToSource(SRC, [set("a", "label", "NEW")]);
    expect(out).toContain("&v NEW");
    expect(validate(parseDocument(out).data).diagnostics).toEqual([]);
  });

  it("handles only the node-side aliases even when the definition is outside the nodes (kinds)", () => {
    const src = "version: 1\nkinds: {sync: {label: &v L}}\nnodes: [{id: a, label: *v}]\n";
    // Editing an alias site: the definition is untouched, so this is a plain replacement, not expansion.
    expect(applyOpsToSource(src, [set("a", "label", "NEW")])).toBe(
      "version: 1\nkinds: {sync: {label: &v L}}\nnodes: [{id: a, label: NEW}]\n",
    );
    expect(converges(src, [set("a", "label", "NEW")])).toBe(true);
  });

  it("converges even when the alias is **unreachable** by any op (kinds, meta, views)", () => {
    // Byte expansion is independent of core's op vocabulary: kinds only has to keep the old value,
    // and since core does not touch it either, the two ledgers match. Today they diverged silently.
    for (const src of [
      "version: 1\nnodes: [{id: a, label: &v L}]\nkinds: {sync: {label: *v}}\n",
      "version: 1\nnodes: [{id: a, label: &v L}]\nmeta: {note: *v}\n",
      "version: 1\nnodes: [{id: a, label: &v L}]\nx-ref: *v\n",
    ]) {
      expect(converges(src, [set("a", "label", "NEW")]), src).toBe(true);
    }
  });

  it("converges when the definition and the alias are in the same node", () => {
    const src = "version: 1\nnodes: [{id: a, label: &v L, sublabel: *v}]\n";
    expect(applyOpsToSource(src, [set("a", "label", "NEW")])).toBe(
      "version: 1\nnodes: [{id: a, label: &v NEW, sublabel: L}]\n",
    );
    expect(converges(src, [set("a", "label", "NEW")])).toBe(true);
  });

  it("expands map values too", () => {
    const src = "version: 1\nnodes: [{id: a, style: &s {fill: red}}, {id: b, style: *s}]\n";
    expect(applyOpsToSource(src, [set("a", "style", { fill: "blue" })])).toBe(
      "version: 1\nnodes: [{id: a, style: &s {fill: blue}}, {id: b, style: {fill: red}}]\n",
    );
    expect(converges(src, [set("a", "style", { fill: "blue" })])).toBe(true);
  });
});

describe("definition + all aliases with the same value: changes them all while keeping them shared", () => {
  const SRC = "version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}]\n";
  const FANOUT = [set("a", "label", "NEW"), set("b", "label", "NEW")];

  it("skips the alias ops so that `*v` survives: **key assertion**", () => {
    expect(applyOpsToSource(SRC, FANOUT)).toBe(
      "version: 1\nnodes: [{id: a, label: &v NEW}, {id: b, label: *v}]\n",
    );
  });

  it("converges with core", () => {
    expect(converges(SRC, FANOUT)).toBe(true);
  });

  it("gives the same result with the op order reversed", () => {
    expect(applyOpsToSource(SRC, [FANOUT[1]!, FANOUT[0]!])).toBe(applyOpsToSource(SRC, FANOUT));
  });

  it("round-trips **byte for byte** on undo", () => {
    const { inverse } = applyOps(docOf(SRC), FANOUT);
    expect(applyOpsToSource(applyOpsToSource(SRC, FANOUT), inverse)).toBe(SRC);
  });

  it("keeps sharing only when all three aliases are included; with one missing it falls back to expansion but converges", () => {
    const src = "version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}, {id: c, label: *v}]\n";
    const partial = [set("a", "label", "NEW"), set("b", "label", "NEW")];
    expect(applyOpsToSource(src, partial)).toBe(
      "version: 1\nnodes: [{id: a, label: &v NEW}, {id: b, label: NEW}, {id: c, label: L}]\n",
    );
    expect(converges(src, partial)).toBe(true);
    // A partial fan-out **silently diverged with 0 diagnostics** today; that silence is why this
    // assertion exists.
    expect(converges(src, [...partial, set("c", "label", "NEW")])).toBe(true);
    expect(applyOpsToSource(src, [...partial, set("c", "label", "NEW")])).toContain("*v");
  });

  it("fans out even when the definition and the alias are **in the same node**", () => {
    const src = "version: 1\nnodes: [{id: a, label: &v L, sublabel: *v}]\n";
    const ops = [set("a", "label", "NEW"), set("a", "sublabel", "NEW")];
    expect(applyOpsToSource(src, ops)).toBe("version: 1\nnodes: [{id: a, label: &v NEW, sublabel: *v}]\n");
    expect(converges(src, ops)).toBe(true);
  });

  it("treats differing values as not a fan-out and expands", () => {
    const out = applyOpsToSource(SRC, [set("a", "label", "NEW"), set("b", "label", "OTHER")]);
    expect(out).toBe("version: 1\nnodes: [{id: a, label: &v NEW}, {id: b, label: OTHER}]\n");
    expect(converges(SRC, [set("a", "label", "NEW"), set("b", "label", "OTHER")])).toBe(true);
  });

  it("lets the last value win **when one place is written several times in a batch**: regression caught by a property test", () => {
    // Counterexample fast-check found after 20000+ runs: write the definition (a) twice and the alias
    // (b) twice, and if their *final* values differ (a→SHARED0, b→L140) it is not a fan-out. The old
    // check asked "is the value this op writes also somewhere in the batch?", so it mistook a's
    // **intermediate value** (L140) happening to equal b's **final value** (L140) for a fan-out and
    // skipped b. a's final value is SHARED0, but b followed it through the anchor and diverged from
    // core (a=SHARED0, b=L140).
    const src = "version: 1\nnodes:\n  - id: box\n    children:\n      - {id: a, label: &v L}\n      - {id: b, label: *v}\n";
    const ops = [
      set("a", "label", "L140"),
      set("box", "label", "SHARED0"),
      set("a", "label", "SHARED0"),
      set("b", "label", "SHARED0"),
      set("b", "label", "L140"),
    ];
    expect(converges(src, ops)).toBe(true);
  });

  it("decides by the **final value** even when the definition is written several times (reverse regression)", () => {
    // Symmetric to the above: if the final values on the definition side and the alias side really are
    // **equal**, it must be a fan-out (the anchor is preserved). Judging them "different" too early from
    // an intermediate value and expanding needlessly is wrong.
    const ops = [set("a", "label", "TEMP"), set("a", "label", "NEW"), set("b", "label", "NEW")];
    expect(applyOpsToSource(SRC, ops)).toBe("version: 1\nnodes: [{id: a, label: &v NEW}, {id: b, label: *v}]\n");
    expect(converges(SRC, ops)).toBe(true);
  });
});

describe("editing only an alias site: today's behavior, unchanged", () => {
  const SRC = "version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}]\n";

  it("turns only that place into a literal and leaves the definition as is", () => {
    expect(applyOpsToSource(SRC, [set("b", "label", "NEW")])).toBe(
      "version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: NEW}]\n",
    );
    expect(converges(SRC, [set("b", "label", "NEW")])).toBe(true);
  });

  it("follows the **definition's notation** when writing to an alias site too (#50 regression guard)", () => {
    const src = "version: 1\nnodes: [{id: a, position: &p [10, 20]}, {id: b, position: *p}]\n";
    expect(applyOpsToSource(src, [set("b", "position", { x: 30, y: 40 })])).toBe(
      "version: 1\nnodes: [{id: a, position: &p [10, 20]}, {id: b, position: [30, 40]}]\n",
    );
  });
});

describe("rejects the edit when expansion is impossible", () => {
  it("cannot copy a multi-line definition value into an inline position", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: a",
      "    style: &s",
      "      fill: red",
      "  - {id: b, style: *s}",
      "",
    ].join("\n");
    expect(() => applyOpsToSource(src, [set("a", "style", { fill: "blue" })])).toThrow(/&s/);
  });

  it("edits a multi-line definition normally when it has no aliases", () => {
    const src = ["version: 1", "nodes:", "  - id: a", "    style: &s", "      fill: red", ""].join("\n");
    expect(() => applyOpsToSource(src, [set("a", "style", { fill: "blue" })])).not.toThrow();
    // **Deletion** must not be blocked either: with no alias to expand, being multi-line is irrelevant.
    // (Without the early return on `aliases.length === 0`, only deletion is rejected on this path.
    // Replacement happens to pass because the fan-out check is true through `every` over an empty set,
    // so deletion is the only signal.)
    expect(applyOpsToSource(src, [set("a", "style", undefined)])).toBe(
      ["version: 1", "nodes:", "  - id: a", ""].join("\n"),
    );
  });
});

describe("deleting a field", () => {
  const SRC = "version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}]\n";

  it("expands first when the definition site is deleted, so no alias is left unresolved", () => {
    expect(applyOpsToSource(SRC, [set("a", "label", undefined)])).toBe(
      "version: 1\nnodes: [{id: a}, {id: b, label: L}]\n",
    );
    expect(converges(SRC, [set("a", "label", undefined)])).toBe(true);
  });

  it("deletes the definition and the alias together successfully **in either order**", () => {
    const both = [set("a", "label", undefined), set("b", "label", undefined)];
    const want = "version: 1\nnodes: [{id: a}, {id: b}]\n";
    expect(applyOpsToSource(SRC, both)).toBe(want);
    expect(applyOpsToSource(SRC, [both[1]!, both[0]!])).toBe(want);
    expect(converges(SRC, both)).toBe(true);
  });

  it("leaves the definition as is when only the alias site is deleted", () => {
    expect(applyOpsToSource(SRC, [set("b", "label", undefined)])).toBe(
      "version: 1\nnodes: [{id: a, label: &v L}, {id: b}]\n",
    );
    expect(converges(SRC, [set("b", "label", undefined)])).toBe(true);
  });
});

describe("changes nothing in a document without anchors", () => {
  it("plain replacement, deletion and addition", () => {
    const src = "version: 1\nnodes: [{id: a, label: L}, {id: b}]\n";
    expect(applyOpsToSource(src, [set("a", "label", "NEW")])).toBe(
      "version: 1\nnodes: [{id: a, label: NEW}, {id: b}]\n",
    );
    expect(applyOpsToSource(src, [set("a", "label", undefined)])).toBe(
      "version: 1\nnodes: [{id: a}, {id: b}]\n",
    );
    expect(applyOpsToSource(src, [set("b", "label", "X")])).toBe(
      "version: 1\nnodes: [{id: a, label: L}, {id: b, label: X}]\n",
    );
  });
});
