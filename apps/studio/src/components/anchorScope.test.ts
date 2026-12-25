/**
 * The model the edit scope toggle reads: ADR 0006 Phase 2.
 *
 * Two things are easy to get quietly wrong, so they are pinned here:
 * 1. Taking the **field key** from the last segment of the site path yields `w` for `size.w` and `0`
 *    for `tags[0]`.
 * 2. If an alias is somewhere ops cannot reach, such as `kinds` or `meta`, the fan-out is
 *    **incomplete**: sending only part makes the rest change along with the anchor and the two ledgers
 *    diverge. In that case it must be blocked altogether.
 */
import { describe, expect, it } from "vitest";
import { validate, type ArchDoc } from "@archflow/core";
import { extractAnchorGraph, parseDocument, type AnchorGraph } from "@archflow/io";
import { nodeFieldAtPath, scopeSummaryOf, sharedFieldsOf } from "./anchorScope.js";

function load(src: string): { graph: AnchorGraph; doc: ArchDoc } {
  const { data, doc: ydoc } = parseDocument(src);
  const doc = validate(data).doc;
  if (!doc) throw new Error(`invalid document: ${src}`);
  return { graph: extractAnchorGraph(ydoc, src), doc };
}

describe("sharedFieldsOf", () => {
  it("holds only fields with a definition: a borrowing place has nothing to choose", () => {
    const { graph, doc } = load("version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}]\n");
    const atA = sharedFieldsOf(graph, doc, ["nodes", 0]);
    expect([...atA.keys()]).toEqual(["label"]);
    expect(atA.get("label")).toEqual({ aliasCount: 1, targets: [{ id: "b", field: "label" }], canFanOut: true });
    expect(sharedFieldsOf(graph, doc, ["nodes", 1]).size).toBe(0);
  });

  it("has several targets for several aliases", () => {
    const { graph, doc } = load(
      "version: 1\nnodes: [{id: a, style: &s {fill: red}}, {id: b, style: *s}, {id: c, style: *s}]\n",
    );
    expect(sharedFieldsOf(graph, doc, ["nodes", 0]).get("style")?.targets).toEqual([
      { id: "b", field: "style" },
      { id: "c", field: "style" },
    ]);
  });

  it("treats an anchor under descendants (children) as that node's, not the parent's", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: box",
      "    children:",
      "      - {id: a, label: &v L}",
      "      - {id: b, label: *v}",
      "",
    ].join("\n");
    const { graph, doc } = load(src);
    expect(sharedFieldsOf(graph, doc, ["nodes", 0]).size).toBe(0);
    expect(sharedFieldsOf(graph, doc, ["nodes", 0, "children", 0]).get("label")?.targets).toEqual([
      { id: "b", field: "label" },
    ]);
  });

  it("counts even when definition and alias are **in the same node**: 'this node only' does not hold", () => {
    const { graph, doc } = load("version: 1\nnodes: [{id: a, label: &v L, sublabel: *v}]\n");
    const s = sharedFieldsOf(graph, doc, ["nodes", 0]).get("label");
    expect(s).toEqual({ aliasCount: 1, targets: [{ id: "a", field: "sublabel" }], canFanOut: true });
  });

  it("blocks the fan-out when there is an alias ops cannot reach", () => {
    for (const src of [
      "version: 1\nnodes: [{id: a, label: &v L}]\nkinds: {sync: {label: *v}}\n",
      "version: 1\nnodes: [{id: a, label: &v L}]\nmeta: {note: *v}\n",
      "version: 1\nnodes: [{id: a, label: &v L}]\nx-ref: *v\n",
      "version: 1\nnodes: [{id: a, label: &v L}, {id: b}]\nedges: [{from: a, to: b, label: *v}]\n",
    ]) {
      const { graph, doc } = load(src);
      expect(sharedFieldsOf(graph, doc, ["nodes", 0]).get("label")?.canFanOut, src).toBe(false);
    }
  });

  it("has nothing to choose when there is an anchor but 0 aliases", () => {
    const { graph, doc } = load("version: 1\nnodes: [{id: a, label: &v L}]\n");
    expect(sharedFieldsOf(graph, doc, ["nodes", 0]).size).toBe(0);
  });
});

describe("nodeFieldAtPath", () => {
  const { doc } = load(
    "version: 1\nnodes:\n  - id: box\n    children: [{id: a, label: L}]\n  - {id: b, size: {w: 10, h: 20}, tags: [x]}\n",
  );

  it("points at a field of a nested node", () => {
    expect(nodeFieldAtPath(doc, ["nodes", 0, "children", 0, "label"])).toEqual({ id: "a", field: "label" });
  });

  it("cannot build an op for **the inside of a field**: size.w · tags[0]", () => {
    expect(nodeFieldAtPath(doc, ["nodes", 1, "size", "w"])).toBeNull();
    expect(nodeFieldAtPath(doc, ["nodes", 1, "tags", 0])).toBeNull();
    // The field itself can be pointed at.
    expect(nodeFieldAtPath(doc, ["nodes", 1, "size"])).toEqual({ id: "b", field: "size" });
  });

  it("returns null outside nodes, for unknown fields and missing indexes", () => {
    expect(nodeFieldAtPath(doc, ["kinds", "sync", "label"])).toBeNull();
    expect(nodeFieldAtPath(doc, ["nodes", 1, "id"])).toBeNull();
    expect(nodeFieldAtPath(doc, ["nodes", 9, "label"])).toBeNull();
    expect(nodeFieldAtPath(null, ["nodes", 0, "label"])).toBeNull();
  });
});

describe("scopeSummaryOf", () => {
  it("draws no toggle without sharing", () => {
    expect(scopeSummaryOf(new Map())).toBeNull();
  });

  it("shows the **maximum** when several fields are shared, and blocks all if any is unreachable", () => {
    const { graph, doc } = load(
      "version: 1\nnodes: [{id: a, label: &v L, style: &s {fill: red}}, {id: b, label: *v, style: *s}, {id: c, style: *s}]\n",
    );
    const shared = sharedFieldsOf(graph, doc, ["nodes", 0]);
    expect(scopeSummaryOf(shared)).toEqual({ maxAliases: 2, canFanOut: true, fields: ["label", "style"] });

    const blocked = load("version: 1\nnodes: [{id: a, label: &v L}]\nmeta: {note: *v}\n");
    const s2 = sharedFieldsOf(blocked.graph, blocked.doc, ["nodes", 0]);
    expect(scopeSummaryOf(s2)?.canFanOut).toBe(false);
  });
});
