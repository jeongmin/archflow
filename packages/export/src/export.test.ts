import { describe, it, expect } from "vitest";
import { DEFAULT_THEME, LIGHT } from "@archflow/core";
import type {
  Scene,
  SceneNode,
  SceneEdge,
  StyleOverride,
  KindDef,
  HeaderDef,
} from "@archflow/core";
import { toSvg, toStandaloneHtml, toPng, extractSceneJson } from "./index.js";

// ── Scene fixture builders (conforming to the frozen types) ───────

function mkStyle(over: Partial<Required<StyleOverride>> = {}): Required<StyleOverride> {
  return {
    fill: "#ffffff",
    stroke: "#b9c6da",
    strokeWidth: 1.5,
    strokeDash: "solid",
    radius: 8,
    textColor: "#1e293b",
    subColor: "#64748b",
    headerFill: "#eef2ff",
    opacity: 1,
    shadow: false,
    icon: "",
    defaultSize: { w: 160, h: 84 },
    ...over,
  };
}

function mkKind(over: Partial<Required<KindDef>> = {}): Required<KindDef> {
  return {
    label: "default",
    color: "#6b7280",
    dash: "solid",
    width: 1.5,
    arrowStart: "none",
    arrowEnd: "arrow",
    routing: "orthogonal",
    animated: false,
    ...over,
  };
}

function mkHeader(over: Partial<Required<HeaderDef>> = {}): Required<HeaderDef> {
  return { show: true, place: "inside", align: "start", ...over };
}

function node(over: Partial<SceneNode> & Pick<SceneNode, "id" | "rect">): SceneNode {
  return {
    parentId: null,
    isContainer: false,
    collapsed: false,
    style: mkStyle(),
    label: over.id,
    dimmed: false,
    hidden: false,
    highlighted: false,
    ...over,
  };
}

function edge(over: Partial<SceneEdge> & Pick<SceneEdge, "id" | "from" | "to" | "points">): SceneEdge {
  const pts = over.points;
  const path =
    over.svgPath ??
    "M" + pts.map((p) => `${p.x} ${p.y}`).join(" L");
  return {
    kind: "default",
    style: mkKind(),
    svgPath: path,
    sourceSide: "right",
    targetSide: "left",
    mergedCount: 1,
    sources: [over.id],
    waypoints: [],
    dimmed: false,
    hidden: false,
    highlighted: false,
    ...over,
  };
}

/** Container (inside header, collapsed +2), leaf (icon+sublabel), highlight, dim, 2 hidden children */
/**
 * Container sublabel (backlog #40): layout reserved `28 + 16 = 44` while the render drew only 28 and
 * left out the sublabel text altogether. With 0 diagnostics it disappeared silently.
 */
/**
 * The **corners** of the header band.
 *
 * User report: *"the title part and the body part each have rounding at the top, which looks bad"*.
 * The causes were separate in the two renderers:
 *
 * - Canvas: the border frame and the header are siblings, but both used the outer radius, so the
 *   curvatures did not match.
 * - export: `<rect rx>` applies to **all four corners**, so the bottom of the header was rounded too,
 *   which looks like one more curve at the top of the body.
 *
 * This locks down the latter. Going back to `rect` fails this section.
 */
describe("the header band rounds only its top two corners", () => {
  const boxed = (): Scene => ({
    nodes: [
      node({
        id: "box",
        rect: { x: 0, y: 0, w: 300, h: 200 },
        isContainer: true,
        header: mkHeader({ align: "start" }),
        label: "Box",
      }),
    ],
    edges: [],
    bounds: { x: 0, y: 0, w: 300, h: 200 },
    revision: 1,
  });

  it("is drawn with `path`, not `rect`: rx applies to all four corners", () => {
    const svg = toSvg(boxed());
    expect(svg).toMatch(/<path class="af-header"/);
    expect(svg).not.toMatch(/<rect class="af-header"/);
  });

  it("the bottom two corners are square: the path closes with straight lines", () => {
    const d = toSvg(boxed()).match(/class="af-header" d="([^"]+)"/)![1]!;
    // After going down to the bottom edge it must close with a horizontal line (H), without an arc (A).
    expect(d).toMatch(/V[\d.]+H[\d.]+Z$/);
    // Only the two top arcs exist.
    expect(d.match(/A/g)).toHaveLength(2);
  });

  it("sits **inside the border**: it does not stick out", () => {
    const d = toSvg(boxed()).match(/class="af-header" d="([^"]+)"/)![1]!;
    const nums = [...d.matchAll(/(?:M|H|V)([\d.]+)/g)].map((m) => Number(m[1]));
    // The box spans x 0..300. Inset by half of stroke 1.5, so no coordinate is left of 0.75.
    expect(Math.min(...nums)).toBeGreaterThanOrEqual(0.75);
  });
});

describe("container sublabel: the band matches what layout reserves and the text appears (#40)", () => {
  const withSub = (sublabel?: string): Scene => ({
    nodes: [
      node({
        id: "box",
        rect: { x: 0, y: 0, w: 300, h: 200 },
        isContainer: true,
        header: mkHeader({ align: "start" }),
        label: "Box label",
        ...(sublabel === undefined ? {} : { sublabel }),
      }),
    ],
    edges: [],
    bounds: { x: 0, y: 0, w: 300, h: 200 },
    revision: 1,
  });

  /**
   * Measures the **bottom edge** of the band.
   *
   * It used to check the `height` attribute of `<rect class="af-header" … height="28">` with a regex.
   * When the header became a path (rounding only the top two corners) that attribute disappeared, and
   * this guard nearly became silently useless, so the **property** is restated rather than the way of
   * checking it. The property #40 protects is "the band is exactly the height layout reserved", and it
   * can be read from the bottom y of the path.
   *
   * The node starts at `y: 0`, so bottom edge = band height. The last `V` of the path is that value.
   */
  const bandBottom = (svg: string): number => {
    const d = svg.match(/class="af-header" d="([^"]+)"/)![1]!;
    return Number(d.match(/V([\d.]+)H/)![1]!);
  };

  it("without a sublabel the band is 28 (same as before)", () => {
    const svg = toSvg(withSub());
    expect(svg).toContain('class="af-header"');
    expect(bandBottom(svg)).toBe(28);
  });

  it("with a sublabel the band is 44, matching what layout reserves", () => {
    expect(bandBottom(toSvg(withSub("Sub text")))).toBe(44);
  });

  it("the sublabel text is actually output: this was the core of the defect", () => {
    const svg = toSvg(withSub("Sub text"));
    expect(svg).toContain("Sub text");
    expect(svg).toContain("Box label");
  });

  it("the label baseline does not depend on the sublabel: the first line must not move", () => {
    const y = (svg: string): string => svg.match(/<text[^>]*y="([\d.]+)"/)![1]!;
    expect(y(toSvg(withSub()))).toBe(y(toSvg(withSub("Sub text"))));
  });

  it("an empty-string sublabel does not grow the band", () => {
    expect(bandBottom(toSvg(withSub("")))).toBe(28);
  });
});

function buildScene(): Scene {
  const nodes: SceneNode[] = [
    node({
      id: "grp",
      rect: { x: 0, y: 0, w: 300, h: 200 },
      isContainer: true,
      collapsed: true,
      childCount: 2,
      header: mkHeader({ align: "start" }),
      icon: "aws/vpc",
      label: "VPC group",
      style: mkStyle({ fill: "rgba(255,255,255,0.55)", headerFill: "#eef2ff" }),
    }),
    // Hidden children left in the Scene (as by session collapse): not rendered (grp.childCount counts)
    node({ id: "child-a", rect: { x: 20, y: 40, w: 100, h: 60 }, parentId: "grp", hidden: true }),
    node({ id: "child-b", rect: { x: 140, y: 40, w: 100, h: 60 }, parentId: "grp", hidden: true }),
    node({
      id: "leaf",
      rect: { x: 360, y: 20, w: 160, h: 84 },
      icon: "simple/nginx",
      label: "Web server",
      sublabel: "nginx",
      endpoint: ":443",
    }),
    node({
      id: "hot",
      rect: { x: 360, y: 140, w: 160, h: 84 },
      label: "Focused node",
      highlighted: true,
    }),
    node({
      id: "dim",
      rect: { x: 560, y: 20, w: 160, h: 84 },
      label: "Dimmed node",
      dimmed: true,
    }),
  ];

  const edges: SceneEdge[] = [
    edge({
      id: "grp->leaf~0",
      from: "grp",
      to: "leaf",
      points: [{ x: 300, y: 60 }, { x: 360, y: 60 }],
      label: "HTTPS",
      style: mkKind({ color: "#2563eb", dash: "dashed", arrowEnd: "arrow" }),
    }),
    edge({
      id: "leaf->hot~0",
      from: "leaf",
      to: "hot",
      points: [{ x: 440, y: 104 }, { x: 440, y: 140 }],
      mergedCount: 3,
      style: mkKind({ arrowEnd: "diamond" }),
    }),
    edge({
      id: "leaf->dim~0",
      from: "leaf",
      to: "dim",
      points: [{ x: 520, y: 60 }, { x: 560, y: 60 }],
      dimmed: true,
      style: mkKind({ arrowEnd: "triangle" }),
    }),
    edge({
      id: "hidden->x~0",
      from: "hot",
      to: "dim",
      points: [{ x: 500, y: 180 }, { x: 560, y: 100 }],
      hidden: true,
    }),
  ];

  return { nodes, edges, bounds: { x: 0, y: 0, w: 720, h: 224 }, revision: 1 };
}

// assert no external references (self-contained): xmlns namespaces excluded
function assertSelfContained(s: string): void {
  const stripped = s.replace(/xmlns(:\w+)?="[^"]*"/g, "");
  expect(stripped).not.toMatch(/https?:\/\//);
  expect(s).not.toMatch(/<link\b/i);
  expect(s).not.toMatch(/\bsrc\s*=\s*["']https?:/i);
  expect(s).not.toMatch(/url\(\s*['"]?https?:/i);
}

// ── SVG ──────────────────────────────────────────────────────────

describe("toSvg", () => {
  it("root svg + viewBox = bounds + padding", () => {
    const svg = toSvg(buildScene(), { padding: 24 });
    expect(svg.startsWith("<svg")).toBe(true);
    // bounds {0,0,720,224} + padding 24 → viewBox "-24 -24 768 272"
    expect(svg).toContain('viewBox="-24 -24 768 272"');
    expect(svg).toContain('width="768" height="272"');
  });

  it("there are as many elements as visible nodes/edges", () => {
    const scene = buildScene();
    const svg = toSvg(scene);
    const visNodes = scene.nodes.filter((n) => !n.hidden).length;
    const visEdges = scene.edges.filter((e) => !e.hidden).length;
    expect((svg.match(/class="af-node"/g) ?? []).length).toBe(visNodes);
    expect((svg.match(/class="af-edge"/g) ?? []).length).toBe(visEdges);
  });

  it("hidden nodes/edges are not rendered", () => {
    const svg = toSvg(buildScene());
    expect(svg).not.toContain('data-id="child-a"');
    expect(svg).not.toContain('data-id="child-b"');
    expect(svg).not.toContain('data-id="hidden->x~0"');
  });

  it("a collapsed container gets a +N child count badge", () => {
    const svg = toSvg(buildScene());
    expect(svg).toContain(">+2<");
  });

  it("mergedCount>1 adds a ×N badge", () => {
    const svg = toSvg(buildScene());
    expect(svg).toContain(">×3<");
  });

  it("dimmed elements are faded with opacity", () => {
    const svg = toSvg(buildScene());
    // opacity attribute on dimmed node groups ('>' in edge ids is escaped as &gt; in attribute values)
    expect(svg).toMatch(/<g class="af-node" data-id="dim" opacity="0\.15"/);
    expect(svg).toMatch(/<g class="af-edge" data-id="leaf-&gt;dim~0" opacity="0\.15"/);
  });

  /**
   * The highlight ring color **must equal the accent color of the chrome tokens**: the value fixed by
   * 03-ux §3.2 and §10. It used to be `#3b82f6` while the canvas used `#2563eb` (unified in the design
   * system cleanup).
   *
   * It compares against the token, not a literal: writing the value by hand twice is the seed of drift.
   */
  it("highlighted nodes draw a ring (accent color) with the same value as the canvas", () => {
    const svg = toSvg(buildScene());
    expect(svg).toContain('class="af-ring"');
    expect(svg).toContain(`stroke="${LIGHT.accent.base}"`);
    expect(svg).toContain(`stroke="${DEFAULT_THEME.selectionColor}"`); // the document theme has the same value
  });

  it("an icon draws its icon slot", () => {
    const svg = toSvg(buildScene());
    expect(svg).toContain('data-icon="simple/nginx"');
    expect(svg).toContain('data-icon="aws/vpc"');
  });

  it("the marker type (arrow/triangle/diamond) is reflected", () => {
    const svg = toSvg(buildScene());
    // arrow=open path, triangle/diamond=polygon
    expect(svg).toContain('class="af-marker"');
    expect((svg.match(/<polygon class="af-marker"/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it("dash styles are normalized to stroke-dasharray", () => {
    const svg = toSvg(buildScene());
    // dashed → "6 5"
    expect(svg).toContain('stroke-dasharray="6 5"');
  });

  it("self-contained (no external URL/link/src)", () => {
    assertSelfContained(toSvg(buildScene(), { fontEmbed: true }));
  });

  it("deterministic: identical input gives identical output", () => {
    expect(toSvg(buildScene())).toBe(toSvg(buildScene()));
  });

  it("SVG golden snapshot", () => {
    expect(toSvg(buildScene())).toMatchSnapshot();
  });
});

// ── standalone HTML ──────────────────────────────────────────────

describe("toStandaloneHtml", () => {
  it("a single HTML file + embedded Scene JSON + a pan/zoom script", () => {
    const html = toStandaloneHtml(buildScene(), { title: "Test diagram" });
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain('<script type="application/json" id="af-scene">');
    expect(html).toContain("<svg");
    // pan/zoom JS
    expect(html).toContain("wheel");
    expect(html).toContain("pointerdown");
    expect(html).toContain(".af-viewport");
    expect(html).toContain("<title>Test diagram</title>");
  });

  it("the embedded Scene JSON round-trips with the original", () => {
    const scene = buildScene();
    const html = toStandaloneHtml(scene);
    const json = extractSceneJson(html);
    expect(json).not.toBeNull();
    const parsed = JSON.parse(json!) as Scene;
    expect(parsed.nodes.length).toBe(scene.nodes.length);
    expect(parsed.edges.length).toBe(scene.edges.length);
    expect(parsed.bounds).toEqual(scene.bounds);
  });

  it("includes sourceYaml alongside as text/plain", () => {
    const html = toStandaloneHtml(buildScene(), { sourceYaml: "version: 1\nnodes: []\n" });
    expect(html).toContain('<script type="text/plain" id="af-source-yaml">');
    expect(html).toContain("version: 1");
  });

  it("defends against </script> breakout", () => {
    const scene = buildScene();
    // inject a malicious string into a label
    const poisoned: Scene = {
      ...scene,
      nodes: scene.nodes.map((n) =>
        n.id === "leaf" ? { ...n, label: '</script><script>alert(1)</script>' } : n,
      ),
    };
    const html = toStandaloneHtml(poisoned);
    const scriptOpen = (html.match(/<script/gi) ?? []).length;
    // 1 pan/zoom + 1 application/json = 2 (3+ if the injected <script> materializes)
    expect(scriptOpen).toBe(2);
  });

  it("self-contained (0 external requests)", () => {
    assertSelfContained(
      toStandaloneHtml(buildScene(), { sourceYaml: "version: 1", fontEmbed: true }),
    );
  });
});

// ── PNG ──────────────────────────────────────────────────────────

describe("toPng", () => {
  it("throws clearly under Node (no canvas)", async () => {
    await expect(toPng(buildScene())).rejects.toThrow("PNG export is supported only in the browser/studio");
  });
});
