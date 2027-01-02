/** What LeafContent and HighlightRing add to a Scene, rendered to a string like the edge tests. */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_THEME, diamondPath, drawnTheme, paletteFor, themeDefaults } from "@archflow/core";
import type { SceneNode, ResolvedTheme } from "@archflow/core";
import { getIconDataUri } from "@archflow/icons";
import { LeafContent, leafContentOf } from "./components/LeafContent.js";
import { HighlightRing } from "./components/HighlightRing.js";
import type { ArchNodeData } from "./toReactFlow.js";
import { makeNode, makeStyle } from "./testFixtures.js";

const dark = drawnTheme(themeDefaults("dark"));

const data = (over: Partial<SceneNode> = {}, theme: ResolvedTheme = DEFAULT_THEME): ArchNodeData => ({
  ...makeNode({ id: "n", ...over }),
  theme,
});

const content = (d: ArchNodeData): string =>
  renderToStaticMarkup(createElement(LeafContent, { data: d, content: leafContentOf(d) }));

describe("LeafContent", () => {
  it("sets the lines in the label size of the document", () => {
    expect(content(data({}, { ...DEFAULT_THEME, fontSize: 18 }))).toContain('font-size="18"');
  });

  it("takes the icon of the mode the box is drawn in", () => {
    const style = makeStyle({ icon: "user" });
    expect(getIconDataUri("user", "dark")).not.toBe(getIconDataUri("user", "light"));
    expect(content(data({ style }, dark))).toContain(getIconDataUri("user", "dark")!);
    expect(content(data({ style }))).toContain(getIconDataUri("user", "light")!);
  });

  it("draws the placeholder of the palette, and the light one on a box that stayed light", () => {
    const missing = (fill: string) => content(data({ style: makeStyle({ icon: "none/missing", fill }) }, dark));
    expect(missing("#202632")).toContain(`fill="${paletteFor("dark").iconPlaceholder.fill}"`);
    expect(missing("rebeccapurple")).toContain(`fill="${paletteFor("light").iconPlaceholder.fill}"`);
  });
});

describe("HighlightRing", () => {
  const ring = (d: ArchNodeData): string => renderToStaticMarkup(createElement(HighlightRing, { data: d }));

  it("draws nothing around a box the view does not highlight", () => {
    expect(ring(data())).toBe("");
  });

  it("runs 3 outside the box in the selection color, over a halo in dark mode", () => {
    const light = ring(data({ highlighted: true }));
    expect(light).toContain(`stroke="${DEFAULT_THEME.selectionColor}" stroke-width="2"`);
    expect(light).toContain('x="-3" y="-3" rx="9"');
    expect(light.match(/<rect /g)).toHaveLength(1);
    expect(ring(data({ highlighted: true }, dark)).match(/<rect /g)).toHaveLength(2);
  });

  it("follows the outline of a cylinder", () => {
    expect(ring(data({ highlighted: true, style: makeStyle({ shape: "cylinder" }) }))).toContain("<path ");
  });

  it("follows the outline of a diamond", () => {
    const d = data({ highlighted: true, style: makeStyle({ shape: "diamond" }) });
    expect(ring(d)).toContain(`d="${diamondPath({ x: 0, y: 0, w: d.rect.w, h: d.rect.h }, 3)}"`);
  });
});
