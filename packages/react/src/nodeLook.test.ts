import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, drawnTheme, nodeSheen, paletteFor, themeDefaults } from "@archflow/core";
import { borderWidth, boxBackground, boxShadow, dropShadow, ringStrokes } from "./nodeLook.js";
import { makeNode, makeStyle } from "./testFixtures.js";

const box = (style: Parameters<typeof makeStyle>[0], over: { highlighted?: boolean; isContainer?: boolean } = {}) =>
  makeNode({ id: "n", style: makeStyle(style), ...over });
const dark = drawnTheme(themeDefaults("dark"));

describe("node look", () => {
  it("shadow: resting by default, raised on `true`, none on `false`", () => {
    expect(boxShadow(box({ shadow: "resting" }), "light")).toBe("0 1px 3px rgba(15,23,42,0.1)");
    expect(boxShadow(box({ shadow: true }), "light")).toBe("0 2px 6px rgba(15,23,42,0.2)");
    expect(boxShadow(box({ shadow: false }), "light")).toBeUndefined();
  });

  it("drop-shadow takes the deviation, which is half the blur radius of box-shadow", () => {
    expect(dropShadow(box({ shadow: "resting" }), "light")).toBe("drop-shadow(0 1px 1.5px rgba(15,23,42,0.1))");
    expect(dropShadow(box({ shadow: false }), "light")).toBeUndefined();
  });

  it("dark mode takes the shadow of its palette", () => {
    const s = paletteFor("dark").nodeShadow.resting;
    expect(boxShadow(box({ shadow: "resting" }), "dark")).toBe(`0 ${s.dy}px ${s.blur * 2}px rgba(0,0,0,${s.opacity})`);
    expect(dropShadow(box({ shadow: "resting" }), "dark")).toBe(`drop-shadow(0 ${s.dy}px ${s.blur}px rgba(0,0,0,${s.opacity}))`);
  });

  it("a container casts no shadow, whatever its style says", () => {
    expect(boxShadow(box({ shadow: true }, { isContainer: true }), "light")).toBeUndefined();
  });

  it("highlight: a thicker border, and the ring is not a shadow", () => {
    const n = box({ shadow: "resting", strokeWidth: 1.25 }, { highlighted: true });
    expect(borderWidth(n)).toBe(2.75);
    expect(boxShadow(n, "light")).toBe("0 1px 3px rgba(15,23,42,0.1)");
  });

  it("the ring is in the selection color of the document, with a halo underneath in dark mode", () => {
    expect(ringStrokes({ ...DEFAULT_THEME, selectionColor: "orange" })).toEqual([
      { color: "orange", width: 2, opacity: 1 },
    ]);
    expect(ringStrokes(dark)).toEqual([
      { color: dark.selectionColor, width: 7, opacity: 0.2 },
      { color: dark.selectionColor, width: 2, opacity: 1 },
    ]);
  });

  it("the sheen lies over the fill, on the border box", () => {
    expect(boxBackground("#202632", null)).toBe("#202632");
    expect(boxBackground("#202632", nodeSheen(box({ fill: "#202632" }), dark))).toBe(
      "linear-gradient(to bottom, color-mix(in srgb, #ffffff 8.5%, transparent), transparent 65%) border-box, #202632",
    );
  });
});
