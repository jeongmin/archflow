import { describe, expect, it } from "vitest";
import { leafContent, nodeIcon, textOverflows } from "./leafContent.js";
import { cylinderCapRadius } from "./shape.js";
import { NODE_PAD } from "./text.js";
import type { ResolvedStyle, SceneNode } from "./types.js";

const style = (over: Partial<ResolvedStyle> = {}): ResolvedStyle =>
  ({ textColor: "#111111", subColor: "#555555", icon: "", shape: "rect", ...over }) as ResolvedStyle;

const leaf = (over: Partial<SceneNode> = {}): Pick<SceneNode, "rect" | "isContainer" | "style" | "label" | "sublabel" | "endpoint" | "icon"> => ({
  rect: { x: 100, y: 200, w: 160, h: 84 },
  isContainer: false,
  style: style(),
  label: "api",
  ...over,
});

describe("leafContent", () => {
  it("centers a lone label in the box", () => {
    const { lines, icon } = leafContent(leaf(), 13);
    expect(icon).toBeUndefined();
    expect(lines).toEqual([
      { text: "api", x: 180, y: 242 + 13 * 0.35, color: "#111111", size: 13, weight: 600, maxWidth: 160 - NODE_PAD * 2 },
    ]);
  });

  it("stacks the sublabel under the label and puts the endpoint at the bottom", () => {
    const { lines } = leafContent(leaf({ sublabel: "service", endpoint: "/v1" }), 13);
    expect(lines.map((l) => [l.text, l.size, l.weight, l.color])).toEqual([
      ["api", 13, 600, "#111111"],
      ["service", 11, 400, "#555555"],
      ["/v1", 10, 400, "#555555"],
    ]);
    expect(lines[0]!.y).toBeLessThan(lines[1]!.y);
    expect(lines[2]!.y).toBe(200 + 84 - 6);
    expect(lines.every((l) => l.x === 180)).toBe(true);
  });

  it("puts the icon in the top left corner, from the node or from its style", () => {
    expect(leafContent(leaf({ icon: "aws/rds" }), 13).icon).toEqual({ x: 108, y: 208 });
    expect(leafContent(leaf({ style: style({ icon: "aws/s3" }) }), 13).icon).toEqual({ x: 108, y: 208 });
    expect(nodeIcon(leaf({ icon: "aws/rds", style: style({ icon: "aws/s3" }) }))).toBe("aws/rds");
  });

  it("moves the content of a cylinder below its cap", () => {
    const cap = cylinderCapRadius(160, 84);
    const plain = leafContent(leaf(), 13);
    const cyl = leafContent(leaf({ style: style({ shape: "cylinder" }), icon: "aws/rds" }), 13);
    expect(cyl.lines[0]!.y).toBeCloseTo(plain.lines[0]!.y + cap, 6);
    expect(cyl.icon).toEqual({ x: 108, y: 200 + cap * 2 + 2 });
  });

  it("does not depend on where the box is", () => {
    const at = leafContent(leaf({ sublabel: "s", endpoint: "e", icon: "aws/rds" }), 13);
    const origin = leafContent(leaf({ rect: { x: 0, y: 0, w: 160, h: 84 }, sublabel: "s", endpoint: "e", icon: "aws/rds" }), 13);
    at.lines.forEach((l, i) => {
      expect(l.x - 100).toBeCloseTo(origin.lines[i]!.x, 6);
      expect(l.y - 200).toBeCloseTo(origin.lines[i]!.y, 6);
    });
    expect(at.icon).toEqual({ x: origin.icon!.x + 100, y: origin.icon!.y + 200 });
  });
});

describe("textOverflows", () => {
  it("is true only for text wider than its room", () => {
    expect(textOverflows("api", 13, 140)).toBe(false);
    expect(textOverflows("A label that is much longer than the box that holds it", 13, 140)).toBe(true);
    expect(textOverflows("anything", 13, 0)).toBe(false);
  });
});
