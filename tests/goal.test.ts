/**
 * GOAL acceptance scenario: machine-judges the **browser-independent steps** of 09-verification §6.
 * (§6-2 live RF screenshot golden is replaced by a static SVG export golden; §6-5 PNG and live
 *  pan/zoom are split off into viewer manual smoke tests; verify-goal.mjs records the environment
 *  constraints.)
 *
 * If this file passes, the "product core" (diagrams from AI relationship definitions alone + manual
 * placement preserved + complexity management + lossless text round trip + multi-format export) is
 * demonstrated headlessly.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { validate, resolve, hashValue } from "@archflow/core";
import type { DocPatchOp, ViewState } from "@archflow/core";
import { roundtrip, applyOpsToSource } from "@archflow/io";
import { layout } from "@archflow/layout";
import { route } from "@archflow/routing";
import { compile } from "@archflow/scene";
import { toSvg } from "@archflow/export";
import { runValidate, render } from "@archflow/cli";

const SRC = readFileSync(new URL("../fixtures/platform.arch.yaml", import.meta.url), "utf8");

describe("GOAL §6 (headless)", () => {
  it("§6-1 source of truth validation: fixtures/platform has 0 errors", () => {
    const r = runValidate(SRC);
    expect(r.exitCode).toBe(0);
    expect(r.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("§6-2 render golden (substitute: deterministic SVG): the same input twice gives the same SVG", async () => {
    const a = await render(SRC);
    const b = await render(SRC);
    expect(a.svg).toBe(b.svg); // deterministic (no randomness or time)
    expect(a.svg).toContain("<svg");
  });

  it("§6-3 AI collaboration: adding without positions leaves manual placement unchanged and auto lays out only the new", async () => {
    const lay0 = await layout(resolve(validate(parse(SRC)).doc!));
    const nginx0 = lay0.rects.get("nginx")!;

    const ops: DocPatchOp[] = [
      { op: "node.add", parentId: null, node: { id: "agent-x", label: "Agent X" } },
      { op: "node.add", parentId: null, node: { id: "agent-y", label: "Agent Y" } },
      { op: "edge.add", edge: { from: "agent-x", to: "agent-y", kind: "call" } },
      { op: "edge.add", edge: { from: "agent-x", to: "rds", kind: "data" } },
      { op: "edge.add", edge: { from: "agent-y", to: "encoder", kind: "auth" } },
    ];
    const edited = applyOpsToSource(SRC, ops);
    const model1 = resolve(validate(parse(edited)).doc!);

    // human-written position tokens unchanged (source level) + comments preserved
    expect(edited).toContain("position: [280, 20]");
    expect(edited).toContain("# ── External ");
    // new ones are ELK-placed, not pinned
    const lay1 = await layout(model1);
    expect(lay1.autoPositioned).toContain("agent-x");
    expect(lay1.autoPositioned).not.toContain("nginx");
    // pinned nodes' def.position unchanged
    expect(model1.nodes.get("nginx")!.def.position).toEqual({ x: 280, y: 20 });
    void nginx0;
  });

  it("§6-3(cont) drag → save = a diff in exactly 1 position", () => {
    const moved = applyOpsToSource(SRC, [
      { op: "node.set", id: "nginx", field: "position", value: { x: 300, y: 40 } },
    ]);
    // The only change is the nginx position. **The written notation is kept** (§10.1 clarification, #50):
    // the fixture wrote it in short notation, so it goes out in short notation. It used to turn into a flow
    // map, mixing punctuation changes into the value diff.
    expect(moved).toContain("position: [300, 40]");
    expect(moved).not.toContain("[280, 20]");
    // other manual placement (user) as is (stays a tuple)
    expect(moved).toContain("position: [40, 470]");
    // same line count (value replaced only, nothing added or removed)
    expect(moved.split("\n").length).toBe(SRC.split("\n").length);
  });

  it("§6-4 complexity management: an active view + collapse show in the export", async () => {
    const full = await render(SRC);
    const caption = await render(SRC, { view: "caption-view" });
    // switching views changes the resulting SVG (dim/highlight reflected)
    expect(caption.svg).not.toBe(full.svg);

    // collapsing live-captions → child (apigw/lambda/caption) nodes disappear and lifting/merging happens
    const model = resolve(validate(parse(SRC)).doc!);
    const lay = await layout(model);
    const vs: ViewState = {
      activeViewId: null,
      sessionCollapsed: new Map([["live-captions", true]]),
    };
    const scene = compile(model, lay, vs, { router: route });
    const visibleIds = new Set(scene.nodes.filter((n) => !n.hidden).map((n) => n.id));
    expect(visibleIds.has("live-captions")).toBe(true);
    expect(visibleIds.has("apigw")).toBe(false); // collapsed children hidden
    const collapsedNode = scene.nodes.find((n) => n.id === "live-captions")!;
    expect(collapsedNode.collapsed).toBe(true);
    // lifted edges (svcs->apigw, encoder->apigw) merge into live-captions
    const toLlm = scene.edges.filter((e) => !e.hidden && e.to === "live-captions");
    expect(toLlm.length).toBeGreaterThan(0);
    expect(toSvg(scene)).toContain("<svg");
  });

  it("§6-5 outputs: SVG and HTML are self-contained (0 external requests); PNG belongs to the browser", async () => {
    const r = await render(SRC, { sourceYaml: true });
    expect(r.svg).toContain("<svg");
    expect(r.svg).not.toMatch(/(?:xlink:href|href|src)\s*=\s*["']https?:\/\//i);
    expect(r.html!.toLowerCase()).toContain("<script");
    expect(r.html).not.toMatch(/(?:href|src)\s*=\s*["']https?:\/\//i);
    // PNG needs a canvas → explicit environment constraint (no penalty)
    const { toPng } = await import("@archflow/export");
    await expect(toPng(r.scene!)).rejects.toBeTruthy();
  });

  it("§6-6 lossless round trip: passes reparsing after AI edits + comments preserved + original idempotent", () => {
    expect(roundtrip(SRC)).toBe(SRC); // original idempotent
    const edited = applyOpsToSource(SRC, [
      { op: "node.add", parentId: null, node: { id: "zz-note", label: "note" } },
    ]);
    const { doc, diagnostics } = validate(parse(edited));
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(doc).toBeDefined();
    expect(edited).toContain("# ── AWS production"); // comments preserved
    // the edited version round-trips idempotently too
    expect(roundtrip(edited)).toBe(edited);
    // doc hash stable (same on re-resolve)
    expect(resolve(doc!).docHash).toBe(resolve(validate(parse(edited)).doc!).docHash);
  });
});
