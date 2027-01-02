import { describe, expect, it } from "vitest";
import type { Scene } from "@archflow/core";
import { DEFAULT_THEME } from "@archflow/core";
import { legendNode } from "./legendNode.js";

const scene: Scene = {
  nodes: [],
  edges: [],
  bounds: { x: 0, y: 0, w: 200, h: 135 },
  revision: 0,
  theme: DEFAULT_THEME,
};

describe("legendNode", () => {
  it("stands at the rectangle of the legend and takes no input", () => {
    const legend = { rect: { x: 0, y: 121, w: 90, h: 14 }, fontSize: 12, entries: [] };
    const node = legendNode({ ...scene, legend })!;
    expect(node).toMatchObject({
      type: "legend",
      position: { x: 0, y: 121 },
      width: 90,
      height: 14,
      selectable: false,
      draggable: false,
      connectable: false,
      focusable: false,
    });
  });

  it("is absent for a scene without a legend", () => {
    expect(legendNode(scene)).toBeNull();
    expect(legendNode(null)).toBeNull();
  });
});
