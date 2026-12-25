import { describe, it, expect } from "vitest";
import type { Rect } from "@archflow/core";
import {
  rectCenter,
  borderIntersection,
  sideOfPoint,
  sideMidpoint,
  autoSide,
} from "./geometry.js";

const R = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

describe("rectCenter", () => {
  it("returns geometric center", () => {
    expect(rectCenter(R(10, 20, 100, 40))).toEqual({ x: 60, y: 40 });
  });
});

describe("borderIntersection", () => {
  it("horizontal layout → right border midpoint", () => {
    // a left of b, vertically aligned → the intersection is the middle of a's right side
    const p = borderIntersection(R(0, 0, 100, 50), R(200, 0, 100, 50));
    expect(p).toEqual({ x: 100, y: 25 });
  });
  it("reverse horizontal → left border midpoint", () => {
    const p = borderIntersection(R(200, 0, 100, 50), R(0, 0, 100, 50));
    expect(p).toEqual({ x: 200, y: 25 });
  });
  it("vertical layout → bottom border midpoint", () => {
    const p = borderIntersection(R(0, 0, 100, 50), R(0, 200, 100, 50));
    expect(p).toEqual({ x: 50, y: 50 });
  });
  it("reverse vertical → top border midpoint", () => {
    const p = borderIntersection(R(0, 200, 100, 50), R(0, 0, 100, 50));
    expect(p).toEqual({ x: 50, y: 200 });
  });
  it("degenerate rect (zero size) falls back to center (no NaN)", () => {
    const p = borderIntersection(R(10, 10, 0, 0), R(100, 100, 50, 50));
    expect(p).toEqual({ x: 10, y: 10 });
    expect(Number.isNaN(p.x)).toBe(false);
    expect(Number.isNaN(p.y)).toBe(false);
  });
});

describe("sideOfPoint", () => {
  const r = R(0, 0, 100, 50);
  it("detects each side", () => {
    expect(sideOfPoint(r, { x: 0, y: 25 })).toBe("left");
    expect(sideOfPoint(r, { x: 100, y: 25 })).toBe("right");
    expect(sideOfPoint(r, { x: 50, y: 0 })).toBe("top");
    expect(sideOfPoint(r, { x: 50, y: 50 })).toBe("bottom");
  });
});

describe("sideMidpoint", () => {
  const r = R(10, 20, 100, 40);
  it("returns center of each side", () => {
    expect(sideMidpoint(r, "top")).toEqual({ x: 60, y: 20 });
    expect(sideMidpoint(r, "bottom")).toEqual({ x: 60, y: 60 });
    expect(sideMidpoint(r, "left")).toEqual({ x: 10, y: 40 });
    expect(sideMidpoint(r, "right")).toEqual({ x: 110, y: 40 });
  });
});

describe("autoSide (dx/dy)", () => {
  it("left-right dominant", () => {
    expect(autoSide(R(0, 0, 100, 50), R(300, 10, 100, 50))).toBe("right");
    expect(autoSide(R(300, 0, 100, 50), R(0, 10, 100, 50))).toBe("left");
  });
  it("up-down dominant", () => {
    expect(autoSide(R(0, 0, 100, 50), R(10, 300, 100, 50))).toBe("bottom");
    expect(autoSide(R(0, 300, 100, 50), R(10, 0, 100, 50))).toBe("top");
  });
});
