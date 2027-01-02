/** The card of a collapsed container on the canvas, rendered to a string like the leaf tests. */
import { describe, expect, it } from "vitest";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider } from "@xyflow/react";
import { DEFAULT_THEME, leafContent } from "@archflow/core";
import type { SceneNode } from "@archflow/core";
import { getIconDataUri } from "@archflow/icons";
import { ContainerNode } from "./components/ContainerNode.js";
import type { ArchNodeData } from "./toReactFlow.js";
import { makeNode } from "./testFixtures.js";

const render = (over: Partial<SceneNode & ArchNodeData> = {}): string => {
  const data: ArchNodeData = {
    ...makeNode({
      id: "g",
      isContainer: true,
      collapsed: true,
      childCount: 4,
      rect: { x: 40, y: 20, w: 160, h: 84 },
      label: "Services",
      sublabel: "signed-in session",
    }),
    theme: DEFAULT_THEME,
    ...over,
  };
  const props = { data, selected: false } as unknown as ComponentProps<typeof ContainerNode>;
  return renderToStaticMarkup(createElement(ReactFlowProvider, null, createElement(ContainerNode, props)));
};

describe("ContainerNode, collapsed", () => {
  it("has the name of the group where the exporter puts it, under the badge", () => {
    const svg = render();
    const { lines } = leafContent(
      makeNode({ id: "g", isContainer: true, rect: { x: 0, y: 0, w: 160, h: 84 }, label: "Services", sublabel: "signed-in session" }),
      DEFAULT_THEME.fontSize,
    );
    for (const l of lines) expect(svg).toMatch(new RegExp(`<text x="${l.x}" y="${l.y}"[^>]*>${l.text}</text>`));
    expect(svg).toContain(">+4</div>");
  });

  it("has the icon of the group, as the exported card does", () => {
    expect(render({ icon: "user" })).toContain(`href="${getIconDataUri("user", "light")}"`);
  });

  it("takes no pointer events with its text, so the card is gripped through it", () => {
    expect(render()).toMatch(/<svg class="af-leaf-content"[^>]*pointer-events:none/);
  });

  it("shows a squeezed name in the tooltip of the frame, above the resize notice", () => {
    const label = "A group with a name far wider than its card";
    expect(render({ label, resizeHint: "Collapsed: expand it to resize" })).toContain(
      `title="${label}\nCollapsed: expand it to resize"`,
    );
    expect(render({ resizeHint: "Collapsed: expand it to resize" })).toContain('title="Collapsed: expand it to resize"');
    expect(render()).not.toContain("title=");
  });

  it("leaves an expanded container to its header", () => {
    const open = render({ collapsed: false, header: { show: true, place: "inside", align: "start" } });
    expect(open).not.toContain("af-leaf-content");
    expect(open).toContain("af-container-header");
  });
});
