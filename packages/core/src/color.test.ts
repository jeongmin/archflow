import { describe, expect, it } from "vitest";
import { edgeLabelColors, parseColor } from "./color.js";
import { DEFAULT_THEME } from "./constants.js";

describe("parseColor", () => {
  it.each([
    ["#fa0", [255, 170, 0]],
    ["#FFAA00", [255, 170, 0]],
    ["#fa08", [255, 170, 0]],
    ["#ffaa0080", [255, 170, 0]],
    ["rgb(255, 170, 0)", [255, 170, 0]],
    ["rgba(255,170,0,0.2)", [255, 170, 0]],
    ["rgb(100% 0% 0% / 50%)", [255, 0, 0]],
  ])("reads %s", (input, expected) => {
    expect(parseColor(input)).toEqual(expected);
  });

  it.each(["red", "hsl(0 100% 50%)", "var(--x)", "#12", "#12345", "rgb(1,2)", "rgb(a,b,c)", ""])(
    "rejects %j",
    (input) => {
      expect(parseColor(input)).toBeUndefined();
    },
  );
});

describe("edgeLabelColors", () => {
  it("mixes the outline 30% into white and the text 72% with #0f172a", () => {
    expect(edgeLabelColors("#ff0000")).toEqual({ border: "#ffb3b3", text: "#bc060c" });
  });

  it("gives the same tag for every spelling of one color", () => {
    expect(edgeLabelColors("rgb(255, 0, 0)")).toEqual(edgeLabelColors("#f00"));
  });

  it("falls back to the default line's tag for a color it cannot read", () => {
    expect(edgeLabelColors("yellow")).toEqual(edgeLabelColors(DEFAULT_THEME.edgeColor));
  });
});
