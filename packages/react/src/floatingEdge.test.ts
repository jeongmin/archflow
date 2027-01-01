/**
 * The flow overlay of FloatingEdge, rendered to a string: no DOM is needed, and `createElement` keeps
 * this a `.ts` file, which is what the vitest include pattern collects.
 */
import { describe, expect, it } from "vitest";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_THEME, EDGE_FLOW, drawnTheme, edgeLabelColors, paletteFor, themeDefaults } from "@archflow/core";
import type { ResolvedTheme } from "@archflow/core";
import { FloatingEdge } from "./components/FloatingEdge.js";
import { toReactFlow } from "./toReactFlow.js";
import { makeEdge, makeScene, KIND_STYLE } from "./testFixtures.js";

type Over = Parameters<typeof makeEdge>[0];

function render(over: Partial<Over> = {}, selected = false, theme: ResolvedTheme = DEFAULT_THEME): string {
  const scene = { ...makeScene([], [makeEdge({ id: "e1", from: "a", to: "b", ...over })]), theme };
  const { data } = toReactFlow(scene).edges[0]!;
  const props = { id: "e1", data, selected } as unknown as ComponentProps<typeof FloatingEdge>;
  return renderToStaticMarkup(createElement("svg", null, createElement(FloatingEdge, props)));
}

const overlayOf = (svg: string): string | undefined =>
  svg.match(new RegExp(`<path class="${EDGE_FLOW.name}"[^>]*>`))?.[0];

describe("FloatingEdge: flow overlay", () => {
  it("draws nothing extra when the edge does not flow, even if its style says animated", () => {
    expect(overlayOf(render({ style: { ...KIND_STYLE, animated: true } }))).toBeUndefined();
  });

  it("follows the line's path and colour, hidden by attribute and transparent to the pointer", () => {
    const overlay = overlayOf(render({ flows: true }))!;
    expect(overlay).toContain('d="M0 0 L10 10"');
    expect(overlay).toContain('fill="none"');
    expect(overlay).toContain(`stroke="${KIND_STYLE.color}"`);
    expect(overlay).toContain('opacity="0"');
    expect(overlay).toContain(`stroke-width="${KIND_STYLE.width + EDGE_FLOW.grow}"`);
    expect(overlay).toContain('stroke-linecap="round"');
    expect(overlay).toContain(`stroke-dasharray="0 ${EDGE_FLOW.gap}"`);
    // The inline style holds only pointer-events: an inline opacity would not be the spec's attribute.
    expect(overlay).toContain('style="pointer-events:none"');
  });

  it("grows with the drawn width of a highlighted or selected edge", () => {
    const thick = `stroke-width="${KIND_STYLE.width + 1 + EDGE_FLOW.grow}"`;
    expect(overlayOf(render({ flows: true, highlighted: true }))).toContain(thick);
    expect(overlayOf(render({ flows: true }, true))).toContain(thick);
  });

  it("sits above the line and below the label", () => {
    const svg = render({ flows: true, label: "calls" });
    const overlay = svg.indexOf(`class="${EDGE_FLOW.name}"`);
    expect(svg.indexOf("react-flow__edge-path")).toBeLessThan(overlay);
    expect(svg.indexOf("react-flow__edge-textwrapper")).toBeGreaterThan(overlay);
  });
});

describe("FloatingEdge: arrowheads", () => {
  const arrowStyle = { ...KIND_STYLE, arrowStart: "arrow" as const };

  it("draws the filled head at a fixed size, whatever the line width", () => {
    const svg = render({ style: { ...KIND_STYLE, width: 3 } });
    expect(svg).toContain('markerUnits="userSpaceOnUse"');
    expect(svg).toContain('d="M-10.5,-4.8 L0,0 L-10.5,4.8 Z"');
    expect(svg).toContain(`stroke="${KIND_STYLE.color}" stroke-width="1" stroke-linejoin="round"`);
  });

  it("puts a head on both ends of a two-way line, from one def", () => {
    const svg = render({ style: arrowStyle });
    expect(svg).toContain('marker-start="url(#af-arrow-arrow-e1)"');
    expect(svg).toContain('marker-end="url(#af-arrow-arrow-e1)"');
    expect(svg.match(/<marker /g)).toHaveLength(1);
  });

  it("keeps two defs when the ends differ", () => {
    const svg = render({ style: { ...KIND_STYLE, arrowStart: "diamond" } });
    expect(svg.match(/<marker /g)).toHaveLength(2);
    expect(svg).toContain('marker-start="url(#af-arrow-diamond-e1)"');
  });

  it("draws a start head on a line that has none at its end", () => {
    const svg = render({ style: { ...arrowStyle, arrowEnd: "none" } });
    expect(svg).toContain("marker-start=");
    expect(svg).not.toContain("marker-end=");
  });
});

describe("FloatingEdge: label tag", () => {
  it("takes its colors from the line, with fully rounded ends", () => {
    const svg = render({ label: "calls", style: { ...KIND_STYLE, color: "#ff0000" } });
    expect(svg).toContain("fill:#ffffff;stroke:#ffb3b3;stroke-width:1");
    expect(svg).toContain("fill:#bc060c;font-weight:500");
    expect(svg).toContain('rx="9.5"');
  });

  it("dims with its line, by as much as the document says", () => {
    expect(render({ label: "calls", dimmed: true })).toContain(`<g opacity="${DEFAULT_THEME.dimOpacity}">`);
    expect(render({ dimmed: true }, false, { ...DEFAULT_THEME, dimOpacity: 0.5 })).toContain('<g opacity="0.5">');
  });

  it("is drawn in the size and the font of the document", () => {
    const svg = render({ label: "calls" }, false, { ...DEFAULT_THEME, fontSize: 17, font: "monospace" });
    expect(svg).toContain("font-size:17px;font-family:monospace");
    expect(svg).toContain('rx="11.5"');
  });

  it("is a dark tag in a dark document", () => {
    const palette = paletteFor("dark").edgeLabel;
    const tag = edgeLabelColors(KIND_STYLE.color, palette);
    const svg = render({ label: "calls" }, false, drawnTheme(themeDefaults("dark")));
    expect(svg).toContain(`fill:${palette.fill};stroke:${tag.border}`);
    expect(svg).toContain(`fill:${tag.text}`);
  });
});

describe("FloatingEdge: the line under the heads", () => {
  const line = (svg: string): string => svg.match(/<path class="af-edge-line"[^>]*>/)![0];
  const points = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
  const over = { points, svgPath: "M0 0L100 0" };

  it("is shortened, while the heads and the hit area keep the full path", () => {
    const svg = render({ ...over, style: { ...KIND_STYLE, width: 6 } });
    expect(line(svg)).toContain('d="M0 0L93.987 0"');
    expect(svg.match(/<path[^>]*react-flow__edge-path[^>]*>/)![0]).toContain('d="M0 0L100 0"');
    expect(svg.match(/<path[^>]*react-flow__edge-interaction[^>]*>/)![0]).toContain('d="M0 0L100 0"');
  });

  it("is shortened further when selected", () => {
    expect(line(render({ ...over, style: { ...KIND_STYLE, width: 6 } }, true))).toContain('d="M0 0L92.784 0"');
  });

  it("keeps the dashes where they were when the start is shortened", () => {
    const svg = render({ ...over, style: { ...KIND_STYLE, width: 3, dash: "dashed", arrowStart: "arrow" } });
    expect(line(svg)).toContain("stroke-dashoffset:2.405");
  });
});
