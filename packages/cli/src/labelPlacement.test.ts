/**
 * Edge labels of real pictures: readable, next to their own line, and left alone where nothing is wrong.
 * Checked with the real layout and router, which is why it lives here: `@archflow/scene` depends on
 * neither.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { parse } from "yaml";
import { EDGE_ARROW, edgeLabelRect, resolve, validate } from "@archflow/core";
import type { LayoutResult, Rect, ResolvedEdge, ResolvedModel, Scene, SceneEdge, Vec2 } from "@archflow/core";
import { layout, toLayoutOptions } from "@archflow/layout";
import { route } from "@archflow/routing";
import { compile, lintScene } from "@archflow/scene";

interface Loaded {
  name: string;
  model: ResolvedModel;
  lay: LayoutResult;
}

async function load(name: string, source: string): Promise<Loaded> {
  const { doc, diagnostics } = validate(parse(source));
  if (!doc || diagnostics.some((d) => d.severity === "error")) throw new Error(JSON.stringify(diagnostics));
  const model = resolve(doc);
  return { name, model, lay: await layout(model, toLayoutOptions(doc.defaults?.layout)) };
}

const documents = ["fixtures", "examples", "evals/compare/scenario"].flatMap((dir) => {
  const base = new URL(`../../../${dir}/`, import.meta.url);
  return readdirSync(base)
    .filter((f) => f.endsWith(".arch.yaml"))
    .map((f) => ({ name: `${dir}/${f}`, source: readFileSync(new URL(f, base), "utf8") }));
});
// The same scenario without the fixed order of its groups: other lines cross other labels.
const trade = documents.find((d) => d.name.endsWith("/trade.arch.yaml"))!;
documents.push({ name: "trade without a fixed order", source: trade.source.replace("mode: row, ", "") });

const loaded = Promise.all(documents.map((d) => load(d.name, d.source)));

function sceneOf({ model, lay }: Loaded, edges: readonly ResolvedEdge[] = model.edges): Scene {
  return compile({ ...model, edges }, lay, { activeViewId: null, sessionCollapsed: new Map() }, { router: route });
}

/** The picture with every label where the router and the separation of lines put it. */
function unplaced(d: Loaded): Scene {
  const scene = sceneOf(d);
  // Without labels there is nothing to place, so the anchors are the original ones.
  const bare = sceneOf(d, d.model.edges.map(({ label: _, ...e }) => e));
  return { ...scene, edges: scene.edges.map((e, i) => ({ ...e, labelAnchor: bare.edges[i]!.labelAnchor })) };
}

/** Labels that no place and no other way of a line could help. */
const UNCLEAR = ["evals/compare/scenario/trade.arch.yaml risk->redis~0"];

/** Edges named in W404, W409 and W412. */
function defects(scene: Scene, { model }: Loaded): string[] {
  const ctx = { nodePath: () => [], edgePath: (id: string) => [id], fontSize: model.fontSize };
  return lintScene(scene, ctx)
    .filter((d) => d.code === "W404" || d.code === "W409" || d.code === "W412")
    .map((d) => String(d.path[0]));
}

const same = (a: Vec2 | undefined, b: Vec2 | undefined): boolean => a?.x === b?.x && a?.y === b?.y;

/** Distance from a rectangle to the nearest point of an orthogonal path. */
function distance(r: Rect, points: readonly Vec2[]): number {
  let min = Infinity;
  for (let k = 1; k < points.length; k++) {
    const [a, b] = [points[k - 1]!, points[k]!];
    const dx = Math.max(0, r.x - Math.max(a.x, b.x), Math.min(a.x, b.x) - r.x - r.w);
    const dy = Math.max(0, r.y - Math.max(a.y, b.y), Math.min(a.y, b.y) - r.y - r.h);
    min = Math.min(min, Math.hypot(dx, dy));
  }
  return min;
}

/** Whether the last `len` px at the target end are covered: the arrowhead, for these documents. */
function coversHead(r: Rect, e: SceneEdge, len: number): boolean {
  const n = e.points.length;
  const [a, b] = [e.points[n - 2]!, e.points[n - 1]!];
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  for (let s = 1; s < len; s++) {
    const p = { x: b.x + ((a.x - b.x) * s) / d, y: b.y + ((a.y - b.y) * s) / d };
    if (p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h) return true;
  }
  return false;
}

describe("edge labels of real documents", () => {
  it("lie on no box, title or other label, and belong to one line", async () => {
    let before = 0;
    for (const d of await loaded) {
      before += defects(unplaced(d), d).length;
      const left = defects(sceneOf(d), d).map((id) => `${d.name} ${id}`);
      expect(left.filter((at) => !UNCLEAR.includes(at)), d.name).toEqual([]);
    }
    // Guards the premise: without placement these documents do have such labels.
    expect(before).toBeGreaterThan(10);
  });

  it("stay near their own line and leave its arrowhead visible", async () => {
    let off = 0;
    for (const d of await loaded) {
      for (const e of sceneOf(d).edges) {
        const r = edgeLabelRect(e, d.model.fontSize);
        if (!r) continue;
        const at = `${d.name} ${e.id}`;
        const away = distance(r, e.points);
        if (away > 0) off++;
        expect(away, at).toBeLessThan(55);
        expect(coversHead(r, e, EDGE_ARROW.length), at).toBe(false);
      }
    }
    // On the line is the rule.
    expect(off).toBeLessThan(10);
  });

  it("keep the router's place where nothing is wrong with it", async () => {
    let kept = 0;
    for (const d of await loaded) {
      const old = unplaced(d);
      const wrong = new Set(defects(old, d));
      for (const [i, e] of sceneOf(d).edges.entries()) {
        const before = old.edges[i]!;
        if (!e.label || wrong.has(e.id)) continue;
        // In these documents no label has one of the defects that are not reported.
        expect(same(e.labelAnchor, before.labelAnchor), `${d.name} ${e.id}`).toBe(true);
        kept++;
      }
    }
    expect(kept).toBeGreaterThan(30);
  });

  it("are the same on every compile", async () => {
    for (const d of await loaded) expect(sceneOf(d).edges, d.name).toEqual(sceneOf(d).edges);
  });

  it("stay where they are when the last line of the document goes, unless their own line moves", async () => {
    for (const d of await loaded) {
      const now = new Map(sceneOf(d).edges.map((e) => [e.id, e]));
      for (const e of sceneOf(d, d.model.edges.slice(0, -1)).edges) {
        const was = now.get(e.id)!;
        if (was.svgPath === e.svgPath) expect(same(was.labelAnchor, e.labelAnchor), `${d.name} ${e.id}`).toBe(true);
      }
    }
  });

  it("are inside the picture", async () => {
    for (const d of await loaded) {
      const { edges, bounds } = sceneOf(d);
      for (const e of edges) {
        const r = edgeLabelRect(e, d.model.fontSize);
        if (!r) continue;
        const inside = r.x >= bounds.x && r.y >= bounds.y &&
          r.x + r.w <= bounds.x + bounds.w && r.y + r.h <= bounds.y + bounds.h;
        expect(inside, `${d.name} ${e.id}`).toBe(true);
      }
    }
  });
});
