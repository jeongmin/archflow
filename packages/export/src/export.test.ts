import { describe, it, expect, vi } from "vitest";
import {
  DARK_FLOOR, DEFAULT_THEME, LIGHT, cylinderCapRadius, cylinderOutlinePath, cylinderPath, diamondPath, edgeLabelColors, paletteFor,
} from "@archflow/core";
import { getIconDataUri } from "@archflow/icons";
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
    shape: "rect",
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
    flows: false,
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
    theme: DEFAULT_THEME,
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
    theme: DEFAULT_THEME,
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

  return { nodes, edges, bounds: { x: 0, y: 0, w: 720, h: 224 }, revision: 1, theme: DEFAULT_THEME };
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

  it("the theme comes from the scene, and the caller can override it", () => {
    const scene: Scene = { ...buildScene(), theme: { ...DEFAULT_THEME, background: "#123456", dimOpacity: 0.4 } };
    expect(toSvg(scene)).toContain('fill="#123456"/><g class="af-viewport">');
    expect(toStandaloneHtml(scene)).toContain("background:#123456;");
    const svg = toSvg(scene, { theme: { background: "#654321" } });
    expect(svg).toContain('fill="#654321"/><g class="af-viewport">');
    expect(svg).toContain('opacity="0.4"');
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

// ── Edge flow overlay ────────────────────────────────────────────

/** `buildScene` with the given edges flowing */
function flowing(...ids: string[]): Scene {
  const scene = buildScene();
  return { ...scene, edges: scene.edges.map((e) => ({ ...e, flows: ids.includes(e.id) })) };
}

const overlays = (s: string): string[] => s.match(/<path class="af-flow"[^>]*>/g) ?? [];
const lines = (s: string): string[] => s.match(/<path class="af-path"[^>]*>/g) ?? [];
const styles = (s: string): number => (s.match(/<style>/g) ?? []).length;

/** `grp->leaf~0` is dashed, `leaf->hot~0` has a diamond end and a ×3 badge */
const FLOW_IDS = ["grp->leaf~0", "leaf->hot~0"];

describe("toSvg edge flow", () => {
  it("draws one overlay per flowing edge and one <style>", () => {
    const svg = toSvg(flowing(...FLOW_IDS), { motion: true });
    expect(overlays(svg)).toHaveLength(2);
    expect(styles(svg)).toBe(1);
    expect(svg).toContain(
      "<style>@keyframes af-flow{from{stroke-dashoffset:30;opacity:1}to{stroke-dashoffset:0;opacity:1}}\n" +
        ".af-flow{animation:af-flow 0.938s linear infinite}\n" +
        "@media print,(prefers-reduced-motion:reduce){.af-flow{animation:none}}</style>",
    );
  });

  it("with nothing flowing the output is byte-identical with motion on and off", () => {
    const svg = toSvg(buildScene(), { motion: true });
    expect(svg).toBe(toSvg(buildScene()));
    expect(styles(svg)).toBe(0);
  });

  it("a flowing edge that is not rendered adds no <style>", () => {
    const scene = flowing("hidden->x~0");
    expect(toSvg(scene, { motion: true })).toBe(toSvg(scene));
  });

  it("is opt-in: default options draw no overlay", () => {
    expect(toSvg(flowing(...FLOW_IDS))).toBe(toSvg(buildScene()));
  });

  it("leaves every af-path element as it was", () => {
    const svg = toSvg(flowing(...FLOW_IDS), { motion: true });
    expect(lines(svg)).toEqual(lines(toSvg(buildScene())));
    expect(lines(svg)[0]).toContain('stroke-dasharray="6 5"');
  });

  it("sits after the line and before the marker", () => {
    const svg = toSvg(flowing("grp->leaf~0"), { motion: true });
    const group = svg.match(/<g class="af-edge" data-id="grp-&gt;leaf~0".*?<\/g>/)![0];
    expect(group).toMatch(/<path class="af-path"[^>]*\/><path class="af-flow"[^>]*\/><path class="af-marker"/);
  });

  it("follows the line path and colour, with a dot diameter of the drawn width + 3", () => {
    const svg = toSvg(flowing("grp->leaf~0"), { motion: true });
    expect(overlays(svg)).toEqual([
      '<path class="af-flow" d="M300 60 L360 60" fill="none" stroke="#2563eb" opacity="0" ' +
        'stroke-width="4.5" stroke-linecap="round" stroke-dasharray="0 30"/>',
    ]);
  });

  it("a highlighted edge grows its dots with the line", () => {
    const scene = flowing("grp->leaf~0");
    const lit = { ...scene, edges: scene.edges.map((e) => ({ ...e, highlighted: e.flows })) };
    expect(overlays(toSvg(lit, { motion: true }))[0]).toContain('stroke-width="6"');
  });

  it("works together with fontEmbed", () => {
    const svg = toSvg(flowing(...FLOW_IDS), { motion: true, fontEmbed: true });
    expect(svg).toContain("<style>text{font-family:");
    expect(svg).toContain("<style>@keyframes af-flow{");
    expect(styles(svg)).toBe(2);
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

  it("passes motion through to the inlined SVG", () => {
    const scene = flowing(...FLOW_IDS);
    expect(overlays(toStandaloneHtml(scene, { motion: true }))).toHaveLength(2);
    expect(overlays(toStandaloneHtml(scene))).toHaveLength(0);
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

  it("rasterises a static SVG even when the caller asks for motion", async () => {
    // Just enough of a canvas to reach the rasteriser; what is checked is the SVG handed to it.
    let rasterised: Blob | undefined;
    const createUrl = vi.spyOn(URL, "createObjectURL").mockImplementation((b) => {
      rasterised = b as Blob;
      return "blob:test";
    });
    const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.stubGlobal(
      "Image",
      class {
        src = "";
        async decode() {}
      },
    );
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext = () => ({ drawImage() {} });
        convertToBlob = async () => new Blob([]);
      },
    );
    try {
      await toPng(flowing(...FLOW_IDS), { motion: true });
      const svg = await rasterised!.text();
      expect(svg).toContain('class="af-path"');
      expect(svg).not.toContain("af-flow");
    } finally {
      vi.unstubAllGlobals();
      createUrl.mockRestore();
      revokeUrl.mockRestore();
    }
  });
});

describe("toSvg: shadows and invisible paint", () => {
  const rect = { x: 0, y: 0, w: 160, h: 84 };
  const at = (id: string, over: Partial<SceneNode["style"]>, rest: Partial<SceneNode> = {}): SceneNode =>
    node({ id, rect, style: { ...mkStyle(), ...over }, ...rest });
  const svgOf = (...nodes: SceneNode[]): string => toSvg({ nodes, edges: [], bounds: rect, revision: 0, theme: DEFAULT_THEME });
  const count = (s: string, part: string): number => s.split(part).length - 1;

  it("defines one filter per level, however many boxes use it", () => {
    const svg = svgOf(
      at("a", { shadow: "resting" }), at("b", { shadow: "resting" }),
      at("c", { shadow: "resting", shape: "cylinder" }), at("d", { shadow: true }),
    );
    expect(count(svg, "<filter ")).toBe(2);
    expect(count(svg, 'filter="url(#af-shadow-resting)"')).toBe(3);
    expect(count(svg, 'filter="url(#af-shadow-raised)"')).toBe(1);
    expect(svg).toMatch(/<path class="af-box"[^>]* filter="url\(#af-shadow-resting\)"\/>/);
  });

  it("only what is drawn counts: no filter for containers, hidden boxes and `shadow: false`", () => {
    const svg = svgOf(
      at("a", { shadow: false }), at("b", { shadow: true }, { isContainer: true }), at("c", { shadow: true }, { hidden: true }),
    );
    expect(svg).not.toContain("<defs>");
    expect(svg).not.toContain("filter");
  });

  it("writes `transparent` as `none`, and leaves out an invisible header strip", () => {
    const group = { isContainer: true, header: mkHeader() };
    const svg = svgOf(at("a", { stroke: "transparent", headerFill: "transparent" }, group));
    expect(svg).toMatch(/class="af-box"[^>]* stroke="none"/);
    expect(svg).not.toContain("transparent");
    expect(svg).not.toContain("af-header");
    expect(svgOf(at("a", { headerFill: "#fef3c7" }, group))).toMatch(/class="af-header"[^>]* fill="#fef3c7"/);
  });
});

describe("toSvg: cylinder", () => {
  const rect = { x: 0, y: 0, w: 160, h: 84 };
  const svgOf = (over: Partial<SceneNode> = {}, style: Partial<Required<StyleOverride>> = {}): string =>
    toSvg({
      nodes: [node({ id: "db", rect, style: mkStyle({ shape: "cylinder", ...style }), ...over })],
      edges: [],
      bounds: rect,
      revision: 0,
      theme: DEFAULT_THEME,
    });
  const textY = (svg: string, s: string): number => Number(svg.match(new RegExp(`y="([-\\d.]+)"[^>]*>${s}<`))![1]);

  it("draws the body as the shared cylinder path, with the style of the node", () => {
    const svg = svgOf({}, { fill: "#e8f0f7", stroke: "#336791", strokeWidth: 2.5 });
    expect(svg).toContain(`<path class="af-box" d="${cylinderPath(rect)}" fill="#e8f0f7" stroke="#336791" stroke-width="2.5"/>`);
    expect(svg).not.toContain('<rect class="af-box"');
  });

  it("keeps the dash", () => {
    expect(svgOf({}, { strokeDash: "dashed" })).toMatch(/<path class="af-box"[^>]* stroke-dasharray="6 5"\/>/);
  });

  it("highlighted: a thicker border and a ring that follows the silhouette", () => {
    const svg = svgOf({ highlighted: true });
    expect(svg).toContain(`<path class="af-ring" d="${cylinderOutlinePath(rect, 3)}" fill="none" stroke="${DEFAULT_THEME.selectionColor}"`);
    expect(svg).toMatch(/<path class="af-box"[^>]* stroke-width="2\.5"/);
  });

  it("puts the icon and the label below the cap, and keeps the rows in order", () => {
    const cap = cylinderCapRadius(rect.w, rect.h);
    const svg = svgOf({ label: "Orders", sublabel: "sub", endpoint: "host", icon: "simple/nginx" });
    const iconY = Number(svg.match(/class="af-icon"[^]*? y="([\d.]+)"/)![1]);
    expect(iconY).toBeGreaterThan(cap * 2);
    // Baseline minus the height of a capital is the top of the label.
    expect(textY(svg, "Orders") - DEFAULT_THEME.fontSize * 0.75).toBeGreaterThan(cap * 2);
    expect(textY(svg, "sub")).toBeGreaterThan(textY(svg, "Orders"));
    expect(textY(svg, "host") - 10).toBeGreaterThan(textY(svg, "sub"));
    expect(textY(svg, "host")).toBeLessThan(rect.h - cap / 2);
    // Without an endpoint the block is centered in the body.
    expect(textY(svgOf(), "db")).toBeCloseTo(rect.h / 2 + cap + DEFAULT_THEME.fontSize * 0.35, 1);
  });

  it("still compresses a label that overflows", () => {
    expect(svgOf({ label: "A label that is much longer than the box that holds it" })).toContain('textLength="140"');
  });

  it("a container stays a rectangle, expanded or collapsed", () => {
    for (const collapsed of [false, true]) {
      const svg = svgOf({ isContainer: true, collapsed });
      expect(svg).toContain('<rect class="af-box"');
      expect(svg).not.toContain('<path class="af-box"');
    }
  });
});

describe("toSvg: diamond", () => {
  const rect = { x: 0, y: 0, w: 196, h: 112 };
  const svgOf = (over: Partial<SceneNode> = {}): string =>
    toSvg({
      nodes: [node({ id: "q", rect, style: mkStyle({ shape: "diamond" }), ...over })],
      edges: [],
      bounds: rect,
      revision: 0,
      theme: DEFAULT_THEME,
    });

  it("draws the body and the highlight ring as the shared paths", () => {
    const svg = svgOf({ highlighted: true });
    expect(svg).toContain(`<path class="af-box" d="${diamondPath(rect)}"`);
    expect(svg).toContain(`<path class="af-ring" d="${diamondPath(rect, 3)}"`);
    expect(svg).not.toContain('<rect class="af-box"');
  });

  it("draws a long label on two lines at the same size", () => {
    const svg = svgOf({ label: "Did the item arrive damaged?" });
    expect(svg).toContain(">Did the item</text>");
    expect(svg).toContain(">arrive damaged?</text>");
    expect(svg).not.toContain("textLength");
  });

  it("a container stays a rectangle", () => {
    expect(svgOf({ isContainer: true, collapsed: true })).toContain('<rect class="af-box"');
  });
});

describe("edge arrowheads and label tags", () => {
  const scene = (style: Partial<Required<KindDef>>): Scene => {
    const base = buildScene();
    const e = edge({
      id: "e",
      from: "a",
      to: "b",
      points: [{ x: 0, y: 0 }, { x: 100, y: 0 }],
      label: "calls",
      style: mkKind(style),
    });
    return { ...base, edges: [e] };
  };

  it("draws a filled head of the same color, at both ends of a two-way line", () => {
    const heads = toSvg(scene({ color: "#123456", arrowStart: "arrow", width: 3 })).match(/<path class="af-marker"[^>]*>/g);
    expect(heads).toEqual([
      '<path class="af-marker" d="M89.5,4.8 L100,0 L89.5,-4.8 Z" fill="#123456" stroke="#123456" stroke-width="1" stroke-linejoin="round"/>',
      '<path class="af-marker" d="M10.5,-4.8 L0,0 L10.5,4.8 Z" fill="#123456" stroke="#123456" stroke-width="1" stroke-linejoin="round"/>',
    ]);
  });

  it("writes literal tag colors mixed from the line color", () => {
    const svg = toSvg(scene({ color: "rgb(255, 0, 0)" }));
    expect(svg).toContain('rx="9.5" fill="#ffffff" stroke="#ffb3b3" stroke-width="1"');
    expect(svg).toContain('fill="#bc060c" font-size="13" font-weight="500">calls</text>');
    expect(svg).not.toContain("color-mix");
  });

  it("gives a line whose color it cannot read the default tag, and keeps the line's own color", () => {
    const svg = toSvg(scene({ color: "rebeccapurple" }));
    expect(svg).toContain('stroke="rebeccapurple"');
    expect(svg).toContain(`stroke="${edgeLabelColors("#566275").border}"`);
    expect(svg).toContain(`fill="${edgeLabelColors("#566275").text}"`);
  });
});

describe("the line stops inside its arrowheads", () => {
  const svgOf = (over: Partial<SceneEdge>, style: Partial<Required<KindDef>>, motion = false): string => {
    const e = edge({
      id: "e",
      from: "a",
      to: "b",
      points: [{ x: 0, y: 0 }, { x: 100, y: 0 }],
      style: mkKind(style),
      ...over,
    });
    return toSvg({ ...buildScene(), edges: [e] }, { motion });
  };
  const line = (svg: string): string => svg.match(/<path class="af-path"[^>]*>/)![0];

  it("shortens further for a highlighted line, and leaves the head on the endpoint", () => {
    const plain = svgOf({}, { width: 6 });
    const wide = svgOf({ highlighted: true }, { width: 6 });
    expect(line(plain)).toContain('d="M0 0L93.987 0"');
    expect(line(wide)).toContain('d="M0 0L92.183 0"');
    expect(wide).toContain('L100,0 L89.5,-4.8 Z"');
  });

  it("offsets the dashes by what the start lost, and keeps the full path for the flow dots", () => {
    const svg = svgOf({ flows: true }, { width: 3, dash: "dashed", arrowStart: "arrow" }, true);
    expect(line(svg)).toContain('d="M2.405 0L97.595 0"');
    expect(line(svg)).toContain('stroke-dashoffset="2.4"');
    expect(svg).toContain('<path class="af-flow" d="M0 0 L100 0"');
  });

  it("leaves a line without markers as the router drew it", () => {
    expect(line(svgOf({}, { arrowEnd: "none", dash: "dashed" }))).toContain('d="M0 0 L100 0"');
    expect(line(svgOf({}, { arrowEnd: "none", dash: "dashed" }))).not.toContain("dashoffset");
  });
});

describe("toSvg: what a dark drawing adds", () => {
  const palette = paletteFor("dark");
  const dark: Scene["theme"] = { ...DEFAULT_THEME, mode: "dark", background: DARK_FLOOR, selectionColor: "#6cb0ff" };
  const rect = { x: 0, y: 0, w: 160, h: 84 };
  const style = (over: Partial<Required<StyleOverride>> = {}): Required<StyleOverride> =>
    mkStyle({ fill: "#272d36", stroke: "#687280", headerFill: "#353d49", textColor: "#dee5ee", subColor: "#9ea4ad", ...over });
  const at = (id: string, over: Partial<SceneNode> = {}): SceneNode => node({ id, rect, style: style(), ...over });
  const draw = (nodes: SceneNode[], edges: SceneEdge[] = [], theme = dark): string =>
    toSvg({ nodes, edges, bounds: rect, revision: 0, theme });
  const group = (svg: string, id: string): string =>
    svg.match(new RegExp(`<g class="af-node" data-id="${id}"[^>]*>.*?(?=<g class="af-node"|</g><g class="af-edges")`))![0];

  it("puts a sheen on opaque leaf boxes and collapsed containers only", () => {
    const svg = draw([
      at("leaf"),
      at("card", { isContainer: true, collapsed: true }),
      at("open", { isContainer: true }),
      at("glass", { style: style({ fill: "rgba(25,30,39,0.66)" }) }),
      at("hole", { style: style({ fill: DARK_FLOOR }) }),
    ]);
    expect(svg).toContain(`<linearGradient id="af-sheen" x1="0" y1="0" x2="0" y2="1">`);
    expect(svg).toContain('stop-opacity="0.085"');
    expect(svg.split('class="af-sheen"')).toHaveLength(3);
    for (const id of ["leaf", "card"]) {
      // Right above the box, in its shape, and under the text.
      expect(group(svg, id)).toMatch(
        /class="af-box"[^>]*\/><rect class="af-sheen" x="0" y="0" width="160" height="84" rx="8" fill="url\(#af-sheen\)"\/>.*<text /,
      );
    }
    for (const id of ["open", "glass", "hole"]) expect(group(svg, id)).not.toContain("af-sheen");
  });

  it("follows the silhouette of a cylinder", () => {
    const svg = draw([at("db", { style: style({ shape: "cylinder" }) })]);
    expect(svg).toContain(`<path class="af-sheen" d="${cylinderPath(rect)}" fill="url(#af-sheen)"/>`);
  });

  it("draws a halo under the highlight ring", () => {
    const svg = draw([at("hot", { highlighted: true })]);
    expect(svg).toMatch(/<rect class="af-ring-halo"[^>]* stroke="#6cb0ff" stroke-width="7" stroke-opacity="0.2"\/><rect class="af-ring"[^>]* stroke="#6cb0ff" stroke-width="2"\/>/);
  });

  it("takes shadows, label tags and badge text from the dark palette", () => {
    const line = edge({ id: "e", from: "a", to: "b", points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], label: "calls", mergedCount: 2 });
    const card = { isContainer: true, collapsed: true, childCount: 3 };
    const svg = draw([at("a", card), at("b", { style: style({ shadow: true }) })], [line]);
    const tag = edgeLabelColors(line.style.color, palette.edgeLabel);
    expect(svg).toContain(`flood-color="rgb(${palette.nodeShadow.raised.rgb})"`);
    expect(svg).toContain(`fill="${palette.edgeLabel.fill}" stroke="${tag.border}"`);
    expect(svg).toContain(`fill="${tag.text}"`);
    expect(svg).toContain(`fill="${palette.badgeText}" font-size="10" font-weight="600">+3<`);
    expect(svg).toContain(`fill="${palette.badgeText}" font-size="10" font-weight="600">×2<`);
  });

  it("gives a node that stayed light its light icons and placeholder", () => {
    const light = style({ fill: "red" });
    const svg = draw([
      at("dark", { icon: "user" }),
      at("light", { icon: "user", style: light }),
      at("unknown", { icon: "nope" }),
      at("left", { icon: "nope", style: light }),
    ]);
    expect(group(svg, "dark")).toContain(getIconDataUri("user", "dark")!);
    expect(group(svg, "light")).toContain(getIconDataUri("user", "light")!);
    expect(group(svg, "unknown")).toContain(`fill="${palette.iconPlaceholder.fill}"`);
    expect(group(svg, "left")).toContain(`fill="${paletteFor("light").iconPlaceholder.fill}"`);
    expect(group(svg, "light")).not.toContain("af-sheen");
  });

  it("adds none of it to a light drawing", () => {
    const svg = draw([at("hot", { highlighted: true })], [], DEFAULT_THEME);
    expect(svg).not.toMatch(/af-sheen|af-ring-halo|linearGradient/);
  });

  it("the HTML viewer takes the colors of the mode", () => {
    const html = toStandaloneHtml({ ...buildScene(), theme: dark });
    const { viewer } = palette;
    expect(html).toContain(`html,body{margin:0;height:100%;background:${DARK_FLOOR};}`);
    expect(html).toContain(`color:${viewer.text};background:${viewer.background};`);
    expect(html).toContain(`box-shadow:${viewer.shadow};`);
  });
});
