import { describe, it, expect } from "vitest";
import { pointerEventsFor, hitTestContainer } from "./hitModel.js";

describe("pointerEventsFor: the option adopted in spike-rf-hit.md", () => {
  it("fill => none (the inner fill passes through)", () => {
    expect(pointerEventsFor("fill")).toBe("none");
  });
  it("border => auto (the border frame is a grip)", () => {
    expect(pointerEventsFor("border")).toBe("auto");
  });
  it("header => auto (the header strip is a grip)", () => {
    expect(pointerEventsFor("header")).toBe("auto");
  });
});

describe("hitTestContainer", () => {
  const rect = { x: 0, y: 0, w: 200, h: 120 };

  it("a point inside the header strip => header", () => {
    expect(hitTestContainer({ rect, point: { x: 100, y: 5 }, borderWidth: 8, headerHeight: 28 })).toBe(
      "header",
    );
  });

  it("a point inside the border ring (below the header) => border", () => {
    expect(hitTestContainer({ rect, point: { x: 2, y: 80 }, borderWidth: 8, headerHeight: 28 })).toBe(
      "border",
    );
    // Right border
    expect(hitTestContainer({ rect, point: { x: 198, y: 80 }, borderWidth: 8, headerHeight: 28 })).toBe(
      "border",
    );
    // Bottom border
    expect(hitTestContainer({ rect, point: { x: 100, y: 118 }, borderWidth: 8, headerHeight: 28 })).toBe(
      "border",
    );
  });

  it("a point in the empty inner area => fill (passes through)", () => {
    expect(hitTestContainer({ rect, point: { x: 100, y: 80 }, borderWidth: 8, headerHeight: 28 })).toBe(
      "fill",
    );
  });

  it("a point outside the rectangle => outside", () => {
    expect(hitTestContainer({ rect, point: { x: -5, y: 50 }, borderWidth: 8, headerHeight: 28 })).toBe(
      "outside",
    );
    expect(hitTestContainer({ rect, point: { x: 100, y: 200 }, borderWidth: 8, headerHeight: 28 })).toBe(
      "outside",
    );
  });

  it("with headerHeight omitted (0), as in headerless collapsed cards, the top counts as border too", () => {
    expect(hitTestContainer({ rect, point: { x: 100, y: 2 }, borderWidth: 8 })).toBe("border");
  });
});
