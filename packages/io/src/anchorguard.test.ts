/**
 * Regression guard for the unified anchor rule: ADR 0006 / backlog #56·#39·#53.
 *
 * > An anchor definition whose alias remains **outside** the edit span is neither deleted nor
 * > replaced.
 *
 * **Do not assert with diagnostics or hashes.** The danger of these defects is exactly that they are
 * "quiet": both the hijacking of #39 and the rebinding of #53 give **0 YAML errors, 0 diagnostics
 * and identical core↔io hashes** (measured). So here things are pinned by the **resolved value of the
 * alias** (what `*x` actually points to) and by the **output bytes**. Only those see rebinding.
 */
import { describe, expect, it } from "vitest";
import * as YAML from "yaml";
import { applyOpsToSource } from "./document.js";
import type { DocPatchOp } from "@archflow/core";

/** Parses the result and gets the value the alias holder points to: the only window on rebinding. */
function resolved(out: string, holder = "x-ref"): unknown {
  return (YAML.parse(out) as Record<string, unknown>)[holder];
}
const errs = (out: string): string[] => YAML.parseDocument(out).errors.map((e) => e.code as string);

describe("#39 a flow sequence insert does not hijack the anchor", () => {
  const src = 'version: 1\nnodes: [&an {id: a}, {id: c}]\nx-ref: *an\n';

  it("the insertion point is **before** the anchor, so the anchor stays on the original item", () => {
    const out = applyOpsToSource(src, [{ op: "node.add", parentId: null, node: { id: "new" }, index: 0 }]);
    expect(errs(out)).toEqual([]);
    // Before, it became `[&an {id: new}, {id: a}, …]` and `*an` pointed to the **new item**.
    expect(resolved(out)).toEqual({ id: "a" });
    expect(out).toContain("[{id: new}, &an {id: a}");
  });

  it("the inverse of that insert works (undo used to be a dead end)", () => {
    // The new item has no anchor, so removal is not rejected (before, the anchor stuck to the new item
    // and `Mod+Z` failed forever with "removing a flow item with an anchor or tag is not supported").
    const added = applyOpsToSource(src, [{ op: "node.add", parentId: null, node: { id: "new" }, index: 0 }]);
    const back = applyOpsToSource(added, [{ op: "node.remove", id: "new" }]);
    expect(errs(back)).toEqual([]);
    expect(resolved(back)).toEqual({ id: "a" });
    expect(back).toBe(src);
  });

  it("the same for tags: the type does not move to the next item", () => {
    const t = "version: 1\nnodes: [!!map {id: a}, {id: c}]\n";
    const out = applyOpsToSource(t, [{ op: "node.add", parentId: null, node: { id: "new" }, index: 0 }]);
    expect(out).toContain("[{id: new}, !!map {id: a}");
  });

  it("block sequence insert was already right: pins that it was left untouched", () => {
    const b = "version: 1\nnodes:\n  - &an {id: a}\n  - {id: c}\nx-ref: *an\n";
    const out = applyOpsToSource(b, [{ op: "node.add", parentId: null, node: { id: "new" }, index: 0 }]);
    expect(errs(out)).toEqual([]);
    expect(resolved(out)).toEqual({ id: "a" });
  });
});

describe("#53 removing a map pair leaves no key anchor behind", () => {
  it("does not create an empty key that was not there", () => {
    const src = "version: 1\nnodes: [{id: a, &k label: L}]\n";
    const out = applyOpsToSource(src, [{ op: "node.set", id: "a", field: "label", value: undefined }]);
    expect(errs(out)).toEqual([]);
    // Before: `{id: a, &k }`: a `""` key appeared, giving E102.
    expect(out).toBe("version: 1\nnodes: [{id: a}]\n");
  });

  it("**does not rebind to the following pair**: with 0 diagnostics, only this catches it", () => {
    const src = 'version: 1\nnodes: [{id: a, &k label: L, sublabel: S}]\nx-ref: *k\n';
    const before = resolved(src);
    expect(before).toBe("label"); // the anchor is attached to the **key**
    // Before: `&k` stayed and **rebound to the `sublabel` key** → the value of `*k` silently changed
    // from "label" to "sublabel" (0 YAML errors, 0 diagnostics). Now the alias remains outside, so it
    // is **rejected with the reason**; before, only the corruption guard caught it, as `UNREADABLE`.
    expect(() =>
      applyOpsToSource(src, [{ op: "node.set", id: "a", field: "label", value: undefined }]),
    ).toThrow(/alias \*k/);
  });

  it("an anchor on a value is inside the original span, so it works as is", () => {
    const src = "version: 1\nnodes: [{id: a, label: &v L}]\n";
    const out = applyOpsToSource(src, [{ op: "node.set", id: "a", field: "label", value: undefined }]);
    expect(out).toBe("version: 1\nnodes: [{id: a}]\n");
  });

  it("the block map path was already right", () => {
    const src = "version: 1\nnodes:\n  - id: a\n    &k label: L\n";
    const out = applyOpsToSource(src, [{ op: "node.set", id: "a", field: "label", value: undefined }]);
    expect(errs(out)).toEqual([]);
    expect(out).toBe("version: 1\nnodes:\n  - id: a\n");
  });
});

describe("unified rule: whether there is an alias decides the outcome", () => {
  const removeA: DocPatchOp[] = [{ op: "node.remove", id: "a" }];

  it("no alias → delete together with the anchor (same for flow and block)", () => {
    expect(applyOpsToSource("version: 1\nnodes: [&an {id: a}, {id: b}]\n", removeA)).toBe(
      "version: 1\nnodes: [{id: b}]\n",
    );
    expect(applyOpsToSource("version: 1\nnodes:\n  - &an {id: a}\n  - {id: b}\n", removeA)).toBe(
      "version: 1\nnodes:\n  - {id: b}\n",
    );
  });

  it("with an alias → reject (same for flow and block); before, only flow rejected", () => {
    for (const src of [
      "version: 1\nnodes: [&an {id: a}, {id: b}]\nx-ref: *an\n",
      "version: 1\nnodes:\n  - &an {id: a}\n  - {id: b}\nx-ref: *an\n",
    ]) {
      expect(() => applyOpsToSource(src, removeA), src).toThrow(/alias \*an/);
    }
  });

  it("the same with **1 item**: before, 2 items were rejected and 1 was silently deleted", () => {
    const one = "version: 1\nnodes:\n  - id: p\n    children: [&an {id: a}]\nx-ref: *an\n";
    expect(() => applyOpsToSource(one, removeA)).toThrow(/alias \*an/);
    // without an alias it passes and becomes an empty sequence
    const noAlias = "version: 1\nnodes:\n  - id: p\n    children: [&an {id: a}]\n";
    expect(applyOpsToSource(noAlias, removeA)).toContain("children: []");
  });

  it("anchors **inside** the subtree count too: deleting the whole thing breaks them as well", () => {
    const src = "version: 1\nnodes:\n  - id: box\n    children:\n      - {id: a, label: &inner L}\nx-ref: *inner\n";
    expect(() => applyOpsToSource(src, [{ op: "node.remove", id: "box" }])).toThrow(/alias \*inner/);
  });

  it("passes when definition and alias disappear **together**: no over-rejection", () => {
    const src =
      "version: 1\nnodes:\n  - id: box\n    children:\n      - {id: a, label: &inner L}\n      - {id: b, label: *inner}\n";
    const out = applyOpsToSource(src, [{ op: "node.remove", id: "box" }]);
    expect(errs(out)).toEqual([]);
    expect(out).toBe("version: 1\nnodes: []\n");
  });

  it("edge and view removal use the same rule", () => {
    const e = 'version: 1\nnodes: [{id: a}, {id: b}]\nedges: [&ed {from: a, to: b}]\nx-ref: *ed\n';
    expect(() => applyOpsToSource(e, [{ op: "edge.remove", id: "a->b~0" }])).toThrow(/alias \*ed/);
    const v = "version: 1\nnodes: [{id: a}]\nviews: [&vw {id: v1}]\nx-ref: *vw\n";
    expect(() => applyOpsToSource(v, [{ op: "view.remove", id: "v1" }])).toThrow(/alias \*vw/);
  });
});

describe("opaque fallback: reject when the notation cannot be interpreted", () => {
  it("the token is not found because the map range starts after the first key anchor", () => {
    // Scanning back for `&mm` meets `&k` first → name mismatch → opaque.
    const src = "version: 1\nnodes:\n  - &mm\n    &k id: a\n";
    // Deleting that node in this document must be rejected without moving any bytes.
    expect(() => applyOpsToSource(src, [{ op: "node.remove", id: "a" }])).toThrow(/could not interpret|alias/);
  });
});

/**
 * #70: moving is not removing. Moving source text carries the anchor token along, so "deleting it
 * leaves it unresolved" is false, and the one real danger of a move is an alias ending up **before**
 * the definition. Before, that case was rejected for the wrong reason, and the case after it was
 * rejected for no reason (`UNREADABLE`).
 */
describe("#70 a move carries the anchor: rejected only when an alias would precede the definition", () => {
  const src = [
    "version: 1",
    "nodes:",
    "  - id: box",
    "    children:",
    "      - {id: tpl, label: &lab Shared}",
    "  - {id: other}",
    "  - {id: user, label: *lab}",
    "",
  ].join("\n");
  const move = (s: string, id: string, parentId: string | null, index?: number) =>
    applyOpsToSource(s, [{ op: "node.move", id, parentId, index } as DocPatchOp]);
  const labelOf = (out: string, id: string): unknown => {
    const find = (ns: Array<Record<string, unknown>>): unknown => {
      for (const n of ns) {
        if (n.id === id) return n.label;
        const hit = n.children ? find(n.children as Array<Record<string, unknown>>) : undefined;
        if (hit !== undefined) return hit;
      }
      return undefined;
    };
    return find((YAML.parse(out) as { nodes: Array<Record<string, unknown>> }).nodes);
  };

  it("an anchor definition node may move to another container if it stays ahead of the alias", () => {
    // Before: rejected with "Remove item: removing anchor &lab would leave alias *lab … unresolved".
    const out = move(src, "tpl", null, 0);
    expect(errs(out)).toEqual([]);
    expect(out).toContain("  - {id: tpl, label: &lab Shared}\n  - id: box");
    expect(labelOf(out, "user")).toBe("Shared");
  });

  it("moving an alias before the definition is rejected, and **says why**", () => {
    // Before: "The patch would corrupt the source (node.move): UNREADABLE": nothing on what broke or why.
    expect(() => move(src, "user", null, 0)).toThrow(/alias \*lab before the definition of anchor &lab/);
  });

  it("moving the definition node past the alias is rejected for the same reason (order, not deletion)", () => {
    expect(() => move(src, "tpl", null)).toThrow(/alias \*lab before the definition of anchor &lab/);
    expect(() => move(src, "tpl", null)).not.toThrow(/removing anchor/);
  });

  it("a real removal is still rejected: only moves were opened up", () => {
    expect(() => applyOpsToSource(src, [{ op: "node.remove", id: "tpl" }])).toThrow(/Remove item: removing anchor &lab/);
  });

  it("a move into a flow sequence would lose the anchor on reserialize, so it is rejected as a 'move'", () => {
    const flow = ["version: 1", "nodes: [{id: tpl, label: &lab Shared}, {id: user, label: *lab}]", ""].join("\n");
    expect(() => move(flow, "tpl", null)).toThrow(/^Move: .*drop anchor &lab/);
  });
});
