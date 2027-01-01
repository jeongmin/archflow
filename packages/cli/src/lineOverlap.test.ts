/**
 * No two lines of a real picture lie on top of each other, except where a fan-in bundle shares its
 * trunk. Checked with the real layout and router, which is why it lives here: `@archflow/scene` depends
 * on neither.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { parse } from "yaml";
import { resolve, validate } from "@archflow/core";
import type { LayoutResult, NodeId, ResolvedModel, RouteFn, SceneEdge, Vec2 } from "@archflow/core";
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
// The same scenario with its groups in a fixed row: other long shared stretches than in auto layout.
const trade = documents.find((d) => d.name.endsWith("/trade.arch.yaml"))!;
documents.push({ name: "trade in a row", source: trade.source.replace("layout: {gap: 64}", "layout: {mode: row, gap: 64}") });

/** Separation works only on lines that say how to redraw them: without the radius it is switched off. */
const unseparated: RouteFn = (input) => {
  const { cornerRadius: _, ...rest } = route(input);
  return rest;
};

function edgesOf({ model, lay }: Loaded, router: RouteFn, collapsed: readonly NodeId[] = []): readonly SceneEdge[] {
  const sessionCollapsed = new Map(collapsed.map((id): [NodeId, boolean] => [id, true]));
  return compile(model, lay, { activeViewId: null, sessionCollapsed }, { router }).edges;
}

/** As is, and with each container collapsed: the same document gives several different pictures. */
function pictures(d: Loaded): NodeId[][] {
  return [[], ...[...d.model.nodes.values()].filter((n) => n.isContainer).map((n) => [n.id])];
}

const same = (a: Vec2 | undefined, b: Vec2 | undefined): boolean =>
  a !== undefined && b !== undefined && Math.hypot(a.x - b.x, a.y - b.y) < 1e-6;

/** Cuts both paths into single px steps from the end and drops the part they have in common (the trunk). */
function withoutTrunk(a: SceneEdge, b: SceneEdge): [Vec2[], Vec2[]] {
  const pa = steps(a.points);
  const pb = steps(b.points);
  if (a.to !== b.to || JSON.stringify(a.style) !== JSON.stringify(b.style)) return [pa, pb];
  while (pa.length > 1 && pb.length > 1 && same(pa[pa.length - 1], pb[pb.length - 1])) {
    pa.pop();
    pb.pop();
  }
  return [pa, pb];
}

function steps(points: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = [points[points.length - 1]!];
  for (let k = points.length - 1; k > 0; k--) {
    const a = points[k]!;
    const b = points[k - 1]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    for (let d = 1; d < len; d++) out.push({ x: a.x + ((b.x - a.x) * d) / len, y: a.y + ((b.y - a.y) * d) / len });
    out.push(b);
  }
  return out.reverse();
}

/** Length of the stretch where two lines run on top of each other (nearer than 3px), trunk excluded. */
function overlap(a: SceneEdge, b: SceneEdge): number {
  const [pa, pb] = withoutTrunk(a, b);
  let total = 0;
  for (let i = 1; i < pa.length; i++) {
    const h = pa[i]!.y === pa[i - 1]!.y;
    for (let j = 1; j < pb.length; j++) {
      const near = h
        ? Math.abs(pa[i]!.y - pb[j]!.y) < 3 && Math.abs(pa[i]!.x - pb[j]!.x) <= 0.5
        : Math.abs(pa[i]!.x - pb[j]!.x) < 3 && Math.abs(pa[i]!.y - pb[j]!.y) <= 0.5;
      if (near && h === (pb[j]!.y === pb[j - 1]!.y)) {
        total++;
        break;
      }
    }
  }
  return total;
}

function overlaps(edges: readonly SceneEdge[]): string[] {
  const out: string[] = [];
  for (let i = 1; i < edges.length; i++) {
    for (let j = 0; j < i; j++) {
      const len = overlap(edges[i]!, edges[j]!);
      if (len > 2) out.push(`${edges[j]!.id} / ${edges[i]!.id}: ${len}px`);
    }
  }
  return out;
}

const loaded = Promise.all(documents.map((d) => load(d.name, d.source)));

describe("lines keep apart", () => {
  it("no two lines overlap outside a bundle trunk, also with collapsed containers", async () => {
    let before = 0;
    for (const d of await loaded) {
      for (const collapsed of pictures(d)) {
        before += overlaps(edgesOf(d, unseparated, collapsed)).length;
        expect(overlaps(edgesOf(d, route, collapsed)), `${d.name} collapsed=[${collapsed}]`).toEqual([]);
      }
    }
    // Guards the premise: without separation these documents do have overlapping lines.
    expect(before).toBeGreaterThan(10);
  }, 60_000);

  it("separating adds no run-through (W402) and no crossing (W403)", async () => {
    for (const d of await loaded) {
      const count = (router: RouteFn) => {
        const scene = compile(d.model, d.lay, { activeViewId: null, sessionCollapsed: new Map() }, { router });
        const found = lintScene(scene, { nodePath: () => [], edgePath: () => [], fontSize: 13, model: d.model });
        const crossings = found.find((x) => x.code === "W403")?.message ?? "0";
        return { pierced: found.filter((x) => x.code === "W402").length, crossings: Number.parseInt(crossings, 10) };
      };
      const then = count(unseparated);
      const now = count(route);
      expect(now.pierced, d.name).toBe(0);
      expect(now.crossings, d.name).toBeLessThanOrEqual(then.crossings);
    }
  });

  // Where the labels go depends on all lines, so it is checked on its own: `labelPlacement.test.ts`.
  const withoutLabelAnchor = ({ labelAnchor: _, ...e }: SceneEdge) => e;

  it("moved lines stay valid: orthogonal, attached to their boxes", async () => {
    let moved = 0;
    for (const d of await loaded) {
      const old = edgesOf(d, unseparated);
      for (const [i, e] of edgesOf(d, route).entries()) {
        if (e.svgPath === old[i]!.svgPath) {
          expect(withoutLabelAnchor(e), `${d.name} ${e.id}`).toEqual(withoutLabelAnchor(old[i]!));
          continue;
        }
        moved++;
        const at = `${d.name} ${e.id}`;
        expect([e.sourceSide, e.targetSide], at).toEqual([old[i]!.sourceSide, old[i]!.targetSide]);
        for (let k = 1; k < e.points.length; k++) {
          const [a, b] = [e.points[k - 1]!, e.points[k]!];
          expect((a.x === b.x) !== (a.y === b.y), at).toBe(true);
        }
        const ends = [[e.from, e.sourceSide, e.points[0]!], [e.to, e.targetSide, e.points[e.points.length - 1]!]] as const;
        for (const [id, side, p] of ends) {
          const r = d.lay.rects.get(id)!;
          const onSide = {
            top: p.y === r.y && p.x > r.x && p.x < r.x + r.w,
            bottom: p.y === r.y + r.h && p.x > r.x && p.x < r.x + r.w,
            left: p.x === r.x && p.y > r.y && p.y < r.y + r.h,
            right: p.x === r.x + r.w && p.y > r.y && p.y < r.y + r.h,
          }[side];
          expect(onSide, at).toBe(true);
        }
      }
    }
    expect(moved).toBeGreaterThan(5);
  });

  it("removing the last line of the document leaves the others where they are, apart from ones it ran on", async () => {
    for (const d of await loaded) {
      const shorter = { ...d, model: { ...d.model, edges: d.model.edges.slice(0, -1) } };
      const changed = (router: RouteFn): string[] => {
        const now = new Map(edgesOf(d, router).map((e) => [e.id, e.svgPath]));
        return edgesOf(shorter, router).filter((e) => now.get(e.id) !== e.svgPath).map((e) => e.id);
      };
      // What bundling changes on its own (the last line joins or completes a bundle) does not count.
      const byBundling = new Set(changed(unseparated));
      const bySeparation = changed(route).filter((id) => !byBundling.has(id));
      expect(bySeparation.length, `${d.name}: ${bySeparation}`).toBeLessThanOrEqual(1);
    }
  });
});
