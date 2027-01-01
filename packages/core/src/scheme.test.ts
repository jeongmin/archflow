import { describe, expect, it } from "vitest";
import { compositeOver, contrast, edgeLabelColors, parseColor } from "./color.js";
import { DEFAULT_THEME, EDGE_LABEL_TAG, NODE_SHADOW } from "./constants.js";
import { resolve } from "./resolve.js";
import {
  DARK_FLOOR, darkFloor, darkLine, darkText, drawnStyle, drawnTheme, nodeMode, nodeSheen, paletteFor,
  themeDefaults, unreadableColors, withThemeMode,
} from "./scheme.js";
import type { ArchDoc, ResolvedStyle } from "./types.js";

const DARK = themeDefaults("dark");
const base = resolve({ version: 1, nodes: [{ id: "a" }] }).nodes.get("a")!.effectiveStyle;
const style = (over: Partial<ResolvedStyle>): ResolvedStyle => ({ ...base, ...over });
const leaf = (over: Partial<ResolvedStyle>) => drawnStyle(style(over), false, DARK);
const group = (over: Partial<ResolvedStyle>) => drawnStyle(style(over), true, DARK);
const GRAY = "#7a8699";

/** The pairs of the approved design. One step per channel is rounding. */
function expectColor(actual: string, expected: string): void {
  const [a, b] = [parseColor(actual)!, parseColor(expected)!];
  a.forEach((v, i) => expect(Math.abs(v - b[i]!), `${actual} for ${expected}`).toBeLessThanOrEqual(1));
  expect(actual.startsWith("rgba")).toBe(expected.startsWith("rgba"));
  if (expected.startsWith("rgba")) expect(actual.split(",")[3]).toBe(expected.split(",")[3]);
}

describe("the dark counterpart of a color depends on its role", () => {
  it.each([
    ["#2563eb", "#81abff"], ["#7c3aed", "#af9bf6"], ["#0d9488", "#65d4c6"], ["#9aa3af", "#78818e"],
    ["#64748b", "#808995"], ["#c0392b", "#f38a7a"], ["#059669", "#63d6a5"],
  ])("line %s", (light, dark) => expectColor(darkLine(light), dark));

  it.each([
    ["#7a8699", "#687280"], ["#ff9900", "#fba953"], ["#94a3b8", "#56606d"], ["#f59e0b", "#faab3f"],
    ["#cfd7e3", "#3a4350"],
  ])("outline %s", (light, dark) => expectColor(leaf({ stroke: light }).stroke, dark));

  it.each([
    ["#0f172a", "#dee5ee"], ["#5b6577", "#9ea4ad"], ["#27344a", "#c5cbd4"], ["#55617a", "#a1a7af"],
  ])("text %s", (light, dark) => {
    expectColor(darkText(light), dark);
    expectColor(leaf({ textColor: light }).textColor, dark);
  });

  it("surface: a box is lighter than a group, and alpha is kept", () => {
    expectColor(leaf({ fill: "#ffffff", stroke: GRAY }).fill, "#272d36");
    expectColor(group({ fill: "rgba(255,255,255,0.66)", stroke: GRAY }).fill, "rgba(25,30,39,0.66)");
    expectColor(group({ fill: "rgba(226,232,244,0.42)", stroke: "transparent" }).fill, "rgba(19,25,33,0.42)");
  });

  it("a colored outline tints the whole group: fill, header band, title, sublabel", () => {
    const g = group({ stroke: "#f59e0b", headerFill: "#fef3c7", textColor: "#27344a" });
    expectColor(g.headerFill, "#513103");
    expectColor(g.textColor, "#f9d3a9");
    const neutral = group({ stroke: GRAY, headerFill: "#fef3c7", textColor: "#27344a" });
    expect(g.fill).not.toBe(neutral.fill);
    expect(g.subColor).not.toBe(neutral.subColor);
    expectColor(neutral.textColor, "#c5cbd4");
  });

  it("the title of a box with a colored outline stays neutral: the tint is that of a group", () => {
    expectColor(leaf({ stroke: "#f59e0b", textColor: "#0f172a" }).textColor, "#dee5ee");
  });

  it("a color reads the same in every notation", () => {
    expect(darkLine("rgb(37, 99, 235)")).toBe(darkLine("#2563eb"));
    expect(leaf({ fill: "#ffffffa8" }).fill).toBe("rgba(39,45,54,0.659)");
  });

  it("black has a counterpart: a group of it does not fall below black", () => {
    expect(group({ fill: "#000000" }).fill).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("text that is lighter than its fill stays light", () => {
  const INK = "#e2e8f1";
  const SUB = "#c8ced7";

  it.each(["#2563eb", "#475569", "#dc2626"])("white on %s", (fill) => {
    const s = leaf({ fill, textColor: "#ffffff" });
    expect([s.textColor, s.subColor]).toEqual([INK, SUB]);
    expect(contrast(s.textColor, s.fill)).toBeGreaterThanOrEqual(4.5);
    // Its color is the dark default of the document: light all the same, next to a light label.
    expect(contrast(s.subColor, s.fill)).toBeGreaterThanOrEqual(4.5);
  });

  it("on any fill, of a box, a group and a header band", () => {
    const steps = [0, 51, 102, 153, 204, 255];
    const hex = (...c: number[]) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
    const colors = steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => hex(r, g, b)))).filter((c) => c !== "#ffffff");
    for (const c of colors) {
      const drawn = [
        [leaf({ fill: c, textColor: "#ffffff" }), "fill"],
        [group({ fill: c, textColor: "#ffffff" }), "fill"],
        [group({ headerFill: c, textColor: "#ffffff" }), "headerFill"],
      ] as const;
      for (const [s, on] of drawn) {
        expect(contrast(s.textColor, s[on]), `label, ${on} ${c}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(s.subColor, s[on]), `sublabel, ${on} ${c}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("the sublabel alone can be the light one", () => {
    const s = leaf({ fill: "#475569", textColor: "#0f172a", subColor: "#ffffff" });
    expectColor(s.textColor, "#dee5ee");
    expect(s.subColor).toBe(SUB);
  });

  it("a translucent or absent fill counts with the canvas behind it", () => {
    expect(leaf({ fill: "transparent", textColor: "#ffffff" }).textColor).toBe(INK);
    expectColor(leaf({ fill: "rgba(0,0,0,0.05)", textColor: "#0f172a" }).textColor, "#dee5ee");
    expect(leaf({ fill: "rgba(0,0,0,0.6)", textColor: "#ffffff" }).textColor).toBe(INK);
  });

  it("the title of a colored group keeps its tint", () => {
    const g = group({ stroke: "#f59e0b", headerFill: "#92400e", textColor: "#ffffff" });
    expectColor(g.textColor, "#f9d3a9");
  });
});

describe("the floor", () => {
  it.each(["#f7f8fa", "#ffffff", "#f8fafc", "#eeeeee", "#000000"])("neutral %s is the default dark floor", (bg) => {
    expect(darkFloor(bg)).toBe(DARK_FLOOR);
  });

  it.each(["#fff8e7", "#eff6ff", "#fce7f3", "#2563eb"])("%s keeps a little of its hue at the same darkness", (bg) => {
    const dark = darkFloor(bg);
    expect(dark).not.toBe(DARK_FLOOR);
    expect(Math.abs(contrast(dark, "#ffffff") - contrast(DARK_FLOOR, "#ffffff"))).toBeLessThan(0.6);
  });

  it("stays transparent, keeps its alpha, and is dark even when it cannot be read", () => {
    expect(darkFloor("transparent")).toBe("transparent");
    expect(darkFloor("rgba(255,255,255,0.5)")).toBe("rgba(13,17,23,0.5)");
    expect(darkFloor("white")).toBe(DARK_FLOOR);
  });

  it("a box in the color of the canvas takes that of the dark one", () => {
    const on = (background: string, fill: string) => drawnStyle(style({ fill }), false, { ...DARK, background }).fill;
    expect(on(DEFAULT_THEME.background, DEFAULT_THEME.background)).toBe(DARK_FLOOR);
    expect(on("#fff8e7", "rgb(255, 248, 231)")).toBe(darkFloor("#fff8e7"));
    expect(on("white", "white")).toBe(DARK_FLOOR);
    // On a white canvas that would be every box.
    expectColor(on("#ffffff", "#ffffff"), "#272d36");
  });
});

describe("a node with a color that cannot be read", () => {
  it.each(["red", "hsl(0 100% 50%)", "var(--x)", ""])("%j leaves the whole style as written", (color) => {
    const written = style({ textColor: color });
    expect(drawnStyle(written, false, DARK)).toBe(written);
    expect(unreadableColors(written)).toEqual(["textColor"]);
    expect(nodeMode({ style: written }, DARK)).toBe("light");
  });

  it("transparent and none are no failure", () => {
    const s = leaf({ fill: "transparent", stroke: "none", headerFill: "rgba(0,0,0,0)" });
    expect([s.fill, s.stroke, s.headerFill]).toEqual(["transparent", "none", "rgba(0,0,0,0)"]);
    expectColor(s.textColor, "#dee5ee");
    expect(nodeMode({ style: s }, DARK)).toBe("dark");
  });
});

describe("the theme", () => {
  it("light mode converts nothing", () => {
    expect(drawnTheme(DEFAULT_THEME)).toBe(DEFAULT_THEME);
    expect(drawnStyle(base, false, DEFAULT_THEME)).toBe(base);
    expect(nodeMode({ style: base }, DEFAULT_THEME)).toBe("light");
  });

  it("dark defaults, which the document can set", () => {
    const themeOf = (theme: ArchDoc["theme"]) => drawnTheme(resolve({ version: 1, nodes: [], theme }).theme);
    expect(themeOf({ mode: "dark" })).toEqual({
      ...DEFAULT_THEME, mode: "dark", background: DARK_FLOOR, dimOpacity: 0.3, selectionColor: "#6cb0ff",
      edgeColor: darkLine(DEFAULT_THEME.edgeColor),
    });
    const own = themeOf({ mode: "dark", dimOpacity: 0.15, selectionColor: "#c0392b", edgeColor: "#059669", fontSize: 15 });
    expect([own.dimOpacity, own.fontSize]).toEqual([0.15, 15]);
    expectColor(own.selectionColor, "#f38a7a");
    expectColor(own.edgeColor, "#63d6a5");
  });

  it("withThemeMode changes the mode and nothing else", () => {
    const doc: ArchDoc = { version: 1, nodes: [{ id: "a" }], theme: { background: "#fff8e7", mode: "light" } };
    expect(withThemeMode(doc, "dark")).toEqual({ ...doc, theme: { background: "#fff8e7", mode: "dark" } });
    expect(doc.theme!.mode).toBe("light");
    expect(withThemeMode({ version: 1, nodes: [] }, "dark").theme).toEqual({ mode: "dark" });
  });
});

describe("what renderers add", () => {
  it("light is what it was", () => {
    const p = paletteFor("light");
    expect(p.edgeLabel).toMatchObject({ fill: EDGE_LABEL_TAG.fill, ink: EDGE_LABEL_TAG.ink, borderShare: 0.3, textShare: 0.72 });
    expect(p.nodeShadow).toEqual(NODE_SHADOW);
    expect([p.sheen, p.ringHalo]).toEqual([null, null]);
    expect(edgeLabelColors("#2563eb", p.edgeLabel)).toEqual(edgeLabelColors("#2563eb"));
  });

  it("dark: the label tag is mixed from the line over a dark fill", () => {
    const { edgeLabel: tag } = paletteFor("dark");
    const line = darkLine("#2563eb");
    const mixed = (over: string, share: number) => compositeOver(`rgba(${parseColor(line)!.join(",")},${share})`, over);
    expect(edgeLabelColors(line, tag)).toEqual({ border: mixed(tag.fill, 0.42), text: mixed("#e6edf3", 0.78) });
    expect(contrast(edgeLabelColors("navy", tag).text, tag.fill)).toBeGreaterThan(4.5);
  });

  it("dark: shadows are black, wider and stronger", () => {
    const { resting, raised } = paletteFor("dark").nodeShadow;
    expect(resting).toEqual({ dy: 2, blur: expect.closeTo(2.7), rgb: "0,0,0", opacity: expect.closeTo(0.45) });
    expect(raised).toEqual({ dy: 4, blur: expect.closeTo(5.4), rgb: "0,0,0", opacity: 0.55 });
  });

  it("text on badges, placeholders and the viewer toolbar can be read in both modes", () => {
    for (const mode of ["light", "dark"] as const) {
      const p = paletteFor(mode);
      const theme = drawnTheme(themeDefaults(mode));
      const over = (c: string) => compositeOver(c, theme.background);
      expect(contrast(p.badgeText, theme.selectionColor)).toBeGreaterThan(4.5);
      expect(contrast(p.iconPlaceholder.text, p.iconPlaceholder.fill)).toBeGreaterThan(4.5);
      expect(contrast(p.viewer.text, over(p.viewer.background))).toBeGreaterThan(4.5);
    }
    const { canvasBadge } = paletteFor("dark");
    expect(contrast(canvasBadge.text, compositeOver(canvasBadge.fill, DARK_FLOOR))).toBeGreaterThan(4.5);
  });

  it("the sheen is for opaque boxes in dark mode", () => {
    const theme = drawnTheme(DARK);
    const sheen = (over: Partial<ResolvedStyle>, n = { isContainer: false, collapsed: false }) =>
      nodeSheen({ ...n, style: drawnStyle(style(over), n.isContainer && !n.collapsed, DARK) }, theme);
    expect(sheen({})).toEqual({ color: "#ffffff", opacity: 0.085, end: 0.65 });
    expect(sheen({}, { isContainer: true, collapsed: true })).not.toBeNull();
    expect(sheen({}, { isContainer: true, collapsed: false })).toBeNull();
    expect(sheen({ fill: DEFAULT_THEME.background })).toBeNull();
    expect(sheen({ fill: "rgba(255,255,255,0.66)" })).toBeNull();
    expect(sheen({ fill: "red" })).toBeNull();
    expect(nodeSheen({ isContainer: false, collapsed: false, style: base }, DEFAULT_THEME)).toBeNull();
  });
});
