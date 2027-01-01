/**
 * Dark mode of real documents: everything can be read, and only the colors differ from light. Checked
 * with the real layout and router, which is why it lives here: `@archflow/scene` depends on neither.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { parse } from "yaml";
import {
  compositeOver, contrast, edgeLabelColors, isInvisible, paletteFor, resolve, validate, withThemeMode,
} from "@archflow/core";
import type { ArchDoc, LayoutResult, NodeId, ResolvedModel, Scene, SceneNode, ThemeMode, ViewState } from "@archflow/core";
import { layout, toLayoutOptions } from "@archflow/layout";
import { route } from "@archflow/routing";
import { compile, lintScene } from "@archflow/scene";

interface Loaded {
  name: string;
  light: { model: ResolvedModel; lay: LayoutResult };
  dark: { model: ResolvedModel; lay: LayoutResult };
}

async function load(name: string, source: string): Promise<Loaded> {
  const { doc, diagnostics } = validate(parse(source));
  if (!doc || diagnostics.some((d) => d.severity === "error")) throw new Error(JSON.stringify(diagnostics));
  const inMode = async (d: ArchDoc, mode: ThemeMode) => {
    const model = resolve(withThemeMode(d, mode));
    return { model, lay: await layout(model, toLayoutOptions(d.defaults?.layout)) };
  };
  return { name, light: await inMode(doc, "light"), dark: await inMode(doc, "dark") };
}

const documents = ["fixtures", "examples", "evals/compare/scenario"].flatMap((dir) => {
  const base = new URL(`../../../${dir}/`, import.meta.url);
  return readdirSync(base)
    .filter((f) => f.endsWith(".arch.yaml"))
    .map((f) => ({ name: `${dir}/${f}`, source: readFileSync(new URL(f, base), "utf8") }));
});

// None of those has light text on a solid fill, which dark mode treats differently.
documents.push({
  name: "solid boxes",
  source: `version: 1
variants:
  blue: {fill: "#2563eb", textColor: "#ffffff"}
  slate: {fill: "#475569", textColor: "#ffffff", subColor: "#e2e8f0"}
  red: {fill: "#dc2626", textColor: "#ffffff", stroke: "#991b1b"}
nodes:
  - {id: web, label: Web, sublabel: Browser, variant: blue}
  - id: core
    sublabel: Private network
    # The fill too: collapsed, the box has no band, and white on the default fill cannot be read in light either.
    style: {fill: "#334155", headerFill: "#1e3a8a", textColor: "#ffffff"}
    children:
      - {id: api, label: API, sublabel: REST, endpoint: /v1, variant: slate}
      - {id: jobs, label: Jobs, sublabel: Queue, variant: red}
  - {id: vault, sublabel: Keys, style: {fill: "#0f172a", textColor: "#ffffff"}, children: [{id: store, variant: storage}]}
edges: ["web -> api | call", "api -> jobs | enqueue", "jobs -> store | read"]
`,
});

const loaded = Promise.all(documents.map((d) => load(d.name, d.source)));

/** Every picture of a document: each view, and each container collapsed. */
function pictures({ light }: Loaded): { at: string; view: ViewState }[] {
  const containers = [...light.model.nodes.values()].filter((n) => n.isContainer);
  return [
    ...[null, ...light.model.views.map((v) => v.id)].map((activeViewId) => ({
      at: `view=${activeViewId}`,
      view: { activeViewId, sessionCollapsed: new Map<NodeId, boolean>() },
    })),
    ...containers.map((n) => ({
      at: `collapsed=${n.id}`,
      view: { activeViewId: null, sessionCollapsed: new Map([[n.id, true]]) },
    })),
  ];
}

const sceneOf = ({ model, lay }: Loaded["dark"], view: ViewState): Scene => compile(model, lay, view, { router: route });

const isGroup = (n: SceneNode): boolean => n.isContainer && !n.collapsed;

/** Lowest contrast of each kind of element, over what lies behind it in the picture. */
function audit(scene: Scene): { what: string; ratio: number; min: number }[] {
  const byId = new Map(scene.nodes.map((n) => [n.id, n]));
  const behind = (n: SceneNode): string => {
    const parent = n.parentId === null ? undefined : byId.get(n.parentId);
    return parent ? compositeOver(parent.style.fill, behind(parent)) : scene.theme.background;
  };
  const out: { what: string; ratio: number; min: number }[] = [];
  const check = (what: string, color: string, on: string, min: number): void => {
    out.push({ what, ratio: contrast(compositeOver(color, on), on), min });
  };
  for (const n of scene.nodes) {
    if (n.hidden || n.dimmed) continue;
    const { style: s } = n;
    const under = behind(n);
    const own = compositeOver(s.fill, under);
    // Above its box, in it, or in the header band on top of it.
    const outside = n.header?.show && n.header.place === "outside";
    const ground = outside ? under : n.header?.show ? compositeOver(s.headerFill, own) : own;
    check(`label of ${n.id}`, s.textColor, ground, 4.5);
    if (n.sublabel && !outside) check(`sublabel of ${n.id}`, s.subColor, ground, 4.5);
    if (n.endpoint && !isGroup(n)) check(`endpoint of ${n.id}`, s.subColor, own, 4.5);
    if (!n.isContainer && !isInvisible(s.stroke)) check(`outline of ${n.id}`, s.stroke, under, 3);
    if (n.collapsed && !isInvisible(s.stroke)) check(`card ${n.id}`, s.stroke, under, 0);
  }
  const { edgeLabel } = paletteFor(scene.theme.mode);
  for (const e of scene.edges) {
    if (e.hidden || e.dimmed) continue;
    check(`line ${e.id}`, e.style.color, scene.theme.background, 3);
    if (e.label) check(`label of ${e.id}`, edgeLabelColors(e.style.color, edgeLabel).text, edgeLabel.fill, 4.5);
  }
  return out;
}

describe("dark mode of real documents", () => {
  it("texts, lines and outlines have the contrast of WCAG AA", async () => {
    let checked = 0;
    for (const d of await loaded) {
      for (const { at, view } of pictures(d)) {
        const found = audit(sceneOf(d.dark, view));
        checked += found.length;
        const low = found.filter((f) => !(f.ratio >= f.min)).map((f) => `${f.what}: ${f.ratio.toFixed(2)} < ${f.min}`);
        expect(low, `${d.name} ${at}`).toEqual([]);
      }
    }
    expect(checked).toBeGreaterThan(500);
  });

  // A collapsed container keeps the pale outline of a group, in light mode too, so its card is told apart by
  // its fill: 1.28 in light and 1.84 in dark at the lowest. Dark mode must not make that worse.
  it("the outline of a collapsed container is no fainter than in light", async () => {
    let cards = 0;
    for (const d of await loaded) {
      for (const { at, view } of pictures(d)) {
        const of = (scene: Scene) => audit(scene).filter((f) => f.what.startsWith("card "));
        const light = of(sceneOf(d.light, view));
        for (const [i, card] of of(sceneOf(d.dark, view)).entries()) {
          cards++;
          expect(card.ratio, `${d.name} ${at} ${card.what}`).toBeGreaterThanOrEqual(Math.min(3, light[i]!.ratio));
        }
      }
    }
    expect(cards).toBeGreaterThan(10);
  });

  it("differs from light in colors only, and has the same diagnostics", async () => {
    const colorless = ({ nodes, edges, bounds, revision }: Scene) => ({
      nodes: nodes.map(({ style: { fill: _f, stroke: _s, textColor: _t, subColor: _u, headerFill: _h, ...style }, ...n }) => ({ ...n, style })),
      edges: edges.map(({ style: { color: _, ...style }, ...e }) => ({ ...e, style })),
      bounds,
      revision,
    });
    for (const d of await loaded) {
      for (const { at, view } of pictures(d)) {
        const [light, dark] = [sceneOf(d.light, view), sceneOf(d.dark, view)];
        expect(colorless(dark), `${d.name} ${at}`).toEqual(colorless(light));
        expect(dark.nodes.map((n) => n.style.textColor)).not.toEqual(light.nodes.map((n) => n.style.textColor));
        const lint = (scene: Scene, model: ResolvedModel) =>
          lintScene(scene, { nodePath: (id) => [id], edgePath: (id) => [id], fontSize: model.fontSize, model });
        expect(lint(dark, d.dark.model), `${d.name} ${at}`).toEqual(lint(light, d.light.model));
      }
    }
  });
});
