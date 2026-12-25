/**
 * The flow overlay of FloatingEdge, rendered to a string: no DOM is needed, and `createElement` keeps
 * this a `.ts` file, which is what the vitest include pattern collects.
 */
import { describe, expect, it } from "vitest";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EDGE_FLOW } from "@archflow/core";
import { FloatingEdge } from "./components/FloatingEdge.js";
import { toReactFlow } from "./toReactFlow.js";
import { makeEdge, makeScene, KIND_STYLE } from "./testFixtures.js";

type Over = Parameters<typeof makeEdge>[0];

function render(over: Partial<Over> = {}, selected = false): string {
  const scene = makeScene([], [makeEdge({ id: "e1", from: "a", to: "b", ...over })]);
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
