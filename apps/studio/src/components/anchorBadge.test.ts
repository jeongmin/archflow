/**
 * Decision for the shared badge: ADR 0006 Phase 1.
 *
 * The badge is **read-only**, but its text must state the consequence. Phase 1 does not block editing
 * anchored values (#9 Phase 2), so a status label like "shared ×N" would not tell users what to watch
 * out for.
 */
import { describe, expect, it } from "vitest";
import * as YAML from "yaml";
import { extractAnchorGraph } from "@archflow/io";
import { anchorBadge } from "./anchorBadge.js";

const graphOf = (src: string) => extractAnchorGraph(YAML.parseDocument(src, { keepSourceTokens: true }), src);
/** Inspect the badge without rendering: only the props. */
const textOf = (node: unknown): string | undefined =>
  (node as { props?: { children?: string } } | undefined)?.props?.children;
const titleOf = (node: unknown): string | undefined =>
  (node as { props?: { title?: string } } | undefined)?.props?.title;

describe("anchorBadge", () => {
  const src = "version: 1\nnodes:\n  - {id: a, label: &v L}\n  - {id: b, label: *v}\n";

  it("a node holding a definition states the **consequence**, not the status", () => {
    const b = anchorBadge(graphOf(src), ["nodes", 0]);
    expect(textOf(b)).toBe("editing changes 1 other place");
    expect(titleOf(b)).toContain("label");
  });

  it("a node on the alias side says the value is borrowed, without mixing roles", () => {
    const b = anchorBadge(graphOf(src), ["nodes", 1]);
    expect(textOf(b)).toBe("value borrowed from 1 place");
  });

  it("has no badge without an anchor or when it is unrelated to this node", () => {
    expect(anchorBadge(graphOf("version: 1\nnodes: [{id: a}]\n"), ["nodes", 0])).toBeUndefined();
    // An anchor with 0 aliases is not shared: nothing to report
    expect(anchorBadge(graphOf("version: 1\nnodes: [{id: a, label: &v L}]\n"), ["nodes", 0])).toBeUndefined();
  });

  it("does not count a descendant's anchor as the parent's", () => {
    const nested =
      "version: 1\nnodes:\n  - id: box\n    children:\n      - {id: a, label: &v L}\n  - {id: b, label: *v}\n";
    // box itself has no anchor: it belongs to the child
    expect(anchorBadge(graphOf(nested), ["nodes", 0])).toBeUndefined();
    expect(textOf(anchorBadge(graphOf(nested), ["nodes", 0, "children", 0]))).toBe("editing changes 1 other place");
  });
});
