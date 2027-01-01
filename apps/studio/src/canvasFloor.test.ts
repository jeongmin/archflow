import { describe, expect, it } from "vitest";
import { DARK_FLOOR, DEFAULT_THEME, chromeFor } from "@archflow/core";
import { DARK_DOTS, canvasFloor, floorTone } from "./canvasFloor.js";

describe("canvas floor", () => {
  it("takes its tone from the diagram, whatever the app theme is", () => {
    for (const app of ["light", "dark"] as const) {
      expect(floorTone(DEFAULT_THEME.background, app)).toBe("light");
      expect(floorTone(DARK_FLOOR, app)).toBe("dark");
      expect(floorTone("#fdf6e3", app)).toBe("light");
    }
  });

  it("takes the tone of the app when the floor shows it or cannot be read", () => {
    for (const background of [undefined, "transparent", "rgba(0,0,0,0.1)", "rebeccapurple"]) {
      expect(floorTone(background, "dark")).toBe("dark");
      expect(floorTone(background, "light")).toBe("light");
    }
  });

  it("paints the background of the document and swaps the tokens to its tone", () => {
    const light = canvasFloor(DEFAULT_THEME.background, "dark");
    expect(light.tone).toBe("light");
    expect(light.style["--xy-background-color"]).toBe(DEFAULT_THEME.background);
    expect(light.style["--af-accent-base"]).toBe(chromeFor("light").accent.base);
    expect(light.style["--xy-background-pattern-color"]).toBeUndefined();

    const dark = canvasFloor(DARK_FLOOR, "light");
    expect(dark.style["--af-accent-base"]).toBe(chromeFor("dark").accent.base);
    expect(dark.style["--xy-background-pattern-color"]).toBe(DARK_DOTS);
    expect(dark.style.colorScheme).toBe("dark");
  });

  it("leaves the background to the app while there is no document", () => {
    expect(canvasFloor(undefined, "light").style["--xy-background-color"]).toBeUndefined();
  });
});
