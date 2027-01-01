/**
 * Headless engine pipeline integration test: demonstrates the browser-independent part of GOAL (09 §6).
 * source → io.roundtrip → core.validate → resolve → layout → scene.compile(+routing) → export.
 * Verifies that the 5 engine packages assemble on the real platform fixture, not on handmade stubs.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { validate, resolve } from "@archflow/core";
import type { ViewState, DocPatchOp } from "@archflow/core";
import { roundtrip, applyOpsToSource } from "@archflow/io";
import { layout } from "@archflow/layout";
import { route } from "@archflow/routing";
import { compile } from "@archflow/scene";
import { toSvg, toStandaloneHtml, extractSceneJson } from "@archflow/export";

const SRC = readFileSync(new URL("../fixtures/platform.arch.yaml", import.meta.url), "utf8");

function emptyView(): ViewState {
  return { activeViewId: null, sessionCollapsed: new Map() };
}

describe("pipeline: platform AS-IS fixture", () => {
  it("io.roundtrip is byte-identical (preserves comments and key order)", () => {
    expect(roundtrip(SRC)).toBe(SRC);
  });

  it("validate reports 0 errors", () => {
    const { diagnostics } = validate(parse(SRC));
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("full pipeline → SVG/HTML output", async () => {
    const { doc } = validate(parse(SRC));
    const model = resolve(doc!);
    expect(model.nodes.size).toBeGreaterThan(15);

    const lay = await layout(model);
    expect(lay.rects.get("nginx")).toBeDefined();
    expect(lay.rects.get("signin")).toBeDefined();

    const scene = compile(model, lay, emptyView(), { router: route });
    expect(scene.nodes.length).toBeGreaterThan(0);
    expect(scene.edges.length).toBeGreaterThan(0);
    // every visible edge has a routed path
    for (const e of scene.edges.filter((e) => !e.hidden)) {
      expect(e.svgPath.length).toBeGreaterThan(0);
      expect(e.points.length).toBeGreaterThanOrEqual(2);
    }

    const svg = toSvg(scene);
    expect(svg).toContain("<svg");
    // self-contained: no external resource loads (the xmlns namespace URI is not a fetch)
    expect(svg).not.toMatch(/(?:xlink:href|href|src)\s*=\s*["']https?:\/\//i);
    expect(svg).not.toMatch(/url\(\s*["']?https?:\/\//i);

    const html = toStandaloneHtml(scene, { sourceYaml: SRC } as never);
    expect(html.toLowerCase()).toContain("<script");
    expect(html).not.toMatch(/(?:href|src)\s*=\s*["']https?:\/\//i);
    // Scene JSON can be re-extracted (viewer is self-contained)
    const raw = extractSceneJson(html);
    expect(raw).not.toBeNull();
    const re = JSON.parse(raw!) as typeof scene;
    expect(re.nodes.length).toBe(scene.nodes.length);
  });
});

describe("GOAL §6-3 headless: AI collaboration simulation", () => {
  it("even when AI adds nodes/edges without positions, manual placement (position) stays and new ones are auto laid out", async () => {
    // baseline
    const { doc: doc0 } = validate(parse(SRC));
    const lay0 = await layout(resolve(doc0!));

    // agent role: add 2 nodes + 3 edges without positions (minimal source invasion)
    const ops: DocPatchOp[] = [
      { op: "node.add", parentId: null, node: { id: "agent-a", label: "Agent A" } },
      { op: "node.add", parentId: null, node: { id: "agent-b", label: "Agent B" } },
      { op: "edge.add", edge: { from: "agent-a", to: "agent-b", kind: "call" } },
      { op: "edge.add", edge: { from: "agent-a", to: "rds", kind: "data" } },
      { op: "edge.add", edge: { from: "agent-b", to: "encoder", kind: "auth" } },
    ];
    const edited = applyOpsToSource(SRC, ops);

    // 3c: human-written position tokens remain in the source as is (the AI cannot touch them)
    expect(edited).toContain("position: [280, 20]"); // nginx
    expect(edited).toContain("position: [40, 470]"); // user
    // 6: comments preserved too
    expect(edited).toContain("# ── External ");

    // 3a/b: revalidate and relayout: 0 errors, new nodes placed
    const { doc: doc1, diagnostics } = validate(parse(edited));
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const model1 = resolve(doc1!);
    expect(model1.nodes.has("agent-a")).toBe(true);
    expect(model1.nodes.has("agent-b")).toBe(true);

    const lay1 = await layout(model1);
    // new ones (no position) are included in the ELK-placed set
    expect(lay1.autoPositioned).toContain("agent-a");
    // pinned nodes are not autoPositioned (manual placement respected)
    expect(lay1.autoPositioned).not.toContain("nginx");
    expect(lay1.autoPositioned).not.toContain("user");

    // pinned node's position relative to its parent unchanged: nginx def.position is still (280,20)
    expect(model1.nodes.get("nginx")!.def.position).toEqual({ x: 280, y: 20 });
  });
});

/**
 * **Does the highlight the fixture promises actually turn on?** Regression guard for #83.
 *
 * `caption-view` has `focus: highlight`, but the reader only looked at `highlight`, so turning the view
 * on gave **0 highlighted** (the 9 dimmed were fine). The schema allows both names, so there was not
 * even a diagnostic: the shipped document was quietly lying. It is locked **with the fixture**, not a
 * unit test: the essence of this defect is that "it was invisible in synthetic documents and visible
 * only in the real one".
 */
describe("the fixture's focus: highlight works (#83)", () => {
  it("turning on caption-view gives a nonzero highlighted count", async () => {
    const { doc } = validate(parse(SRC));
    const model = resolve(doc!);
    const view: ViewState = { activeViewId: "caption-view", sessionCollapsed: new Map() };
    const scene = compile(model, await layout(model, view), view, { router: route });
    const hi = scene.nodes.filter((n) => n.highlighted).map((n) => n.id);
    const dim = scene.nodes.filter((n) => n.dimmed).length;
    expect(hi.length).toBeGreaterThan(0);
    expect(dim).toBeGreaterThan(0); // dim is the axis that already worked: confirm it did not die along with it
    // the highlight targets are the paths tagged caption.
    expect(hi).toContain("caption");
  });

  it("the fixtures use no deprecated names: W305 count is 0", () => {
    const { diagnostics } = validate(parse(SRC));
    expect(diagnostics.filter((d) => d.code === "W305")).toEqual([]);
  });
});

/**
 * Is the outside header label within the export bounds? 02-boxmodel §8 (S8-C), backlog #41.
 *
 * This is the user-visible symptom: before the fix the default padding (24) hid it, and **exporting
 * with `padding: 0` cut the label off**. It does not reproduce with the fixtures: the `cloud` band is
 * already inside bounds widened by other nodes (measured: band top 574 vs bounds.y 470), so a synthetic
 * document is needed.
 */
describe("the outside header is within the export bounds (§8 S8-C, #41)", () => {
  const VS: ViewState = { activeViewId: null, sessionCollapsed: new Map() };

  async function svgOf(padding: number): Promise<{ svg: string; vbY: number; inkTop: number }> {
    const { doc } = validate({
      version: 1,
      meta: { title: "outside" },
      nodes: [
        {
          id: "box",
          label: "outside header label",
          variant: "container",
          header: { place: "outside" },
          position: { x: 0, y: 0 },
          children: [{ id: "kid", label: "kid", position: { x: 0, y: 0 } }],
        },
      ],
    });
    const model = resolve(doc!);
    const scene = compile(model, await layout(model), VS, { router: route });
    const svg = toSvg(scene, { padding });
    const vbY = Number(svg.match(/viewBox="[\d.-]+ ([\d.-]+)/)![1]);
    const baseline = Number(svg.match(/<text[^>]*y="([\d.-]+)"/)![1]);
    const fs = Number(svg.match(/font-size="([\d.]+)"/)![1]);
    // ink top ≈ baseline − ascent. Ascent differs by font, so assume a generous 0.8em.
    return { svg, vbY, inkTop: baseline - fs * 0.8 };
  }

  it("the label is not clipped even at padding 0: before the fix it was", async () => {
    const { vbY, inkTop } = await svgOf(0);
    expect(inkTop).toBeGreaterThanOrEqual(vbY);
  });

  it("of course not clipped at the default padding (24) either: before, that was luck thanks to the padding", async () => {
    const { vbY, inkTop } = await svgOf(24);
    expect(inkTop).toBeGreaterThanOrEqual(vbY);
  });

  it("bounds grow only by the band, not excessively", async () => {
    const { doc } = validate({
      version: 1,
      meta: { title: "outside" },
      nodes: [
        {
          id: "box",
          label: "L",
          variant: "container",
          header: { place: "outside" },
          position: { x: 0, y: 0 },
          children: [{ id: "kid", label: "kid", position: { x: 0, y: 0 } }],
        },
      ],
    });
    const model = resolve(doc!);
    const scene = compile(model, await layout(model), VS, { router: route });
    const box = scene.nodes.find((n) => n.id === "box")!;
    expect(scene.bounds.y).toBe(box.rect.y - 28); // one-line header band
  });
});

/**
 * **Horizontal overflow is fitted by the renderer** (§8, backlog #48 decision (c)).
 *
 * The vertical case (#41) was closed by widening the bounds, but the horizontal one remained: layout does
 * not measure text, so box width does not know label length (leaf auto is the `defaultSize` constant).
 * Clipping is the wrong answer in export: a static SVG has no tooltips, so **there is no way to read the
 * cut-off characters**. Compressing with `textLength` keeps the full text.
 */
describe("horizontal overflow: delegated to textLength (§8, #48)", () => {
  const VS: ViewState = { activeViewId: null, sessionCollapsed: new Map() };

  it("exactly one overflowing header is caught in the real fixture", async () => {
    const { doc } = validate(parse(SRC));
    const model = resolve(doc!);
    const svg = toSvg(compile(model, await layout(model), VS, { router: route }));
    const fitted = [...svg.matchAll(/textLength="([\d.]+)"[^>]*>([^<]*)</g)].map((m) => m[2]);
    expect(fitted).toEqual(["Live captions (AWS managed)"]);
    // **Not clipped**: the full text is there
    expect(svg).toContain("Live captions (AWS managed)");
  });

  it("other labels are left alone: short text is not stretched", async () => {
    const { doc } = validate(parse(SRC));
    const model = resolve(doc!);
    const svg = toSvg(compile(model, await layout(model), VS, { router: route }));
    const texts = [...svg.matchAll(/<text[^>]*>([^<]+)</g)].length;
    const fitted = [...svg.matchAll(/textLength=/g)].length;
    expect(texts).toBeGreaterThan(10);
    expect(fitted).toBe(1);
  });
});
