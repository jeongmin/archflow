/**
 * Size lower bound regression guard.
 *
 * These values are shared by **two input paths** (inspector w and h input, resize handle drag). If
 * they diverge, a value entering through one bypasses the rules of the other. This matters all the
 * more because size has no diagnostic, so the UI is the only line of defense.
 */
import { describe, expect, it } from "vitest";
import type { SceneNode } from "@archflow/core";
import { MIN_SIDE, childBoundsOf, clampSize, minSizeOf } from "./nodeSizeBounds.js";

function node(over: Partial<SceneNode> & Pick<SceneNode, "id">): SceneNode {
  return {
    parentId: null,
    rect: { x: 0, y: 0, w: 100, h: 100 },
    isContainer: false,
    collapsed: false,
    style: {} as SceneNode["style"],
    label: over.id,
    dimmed: false,
    hidden: false,
    highlighted: false,
    ...over,
  };
}

describe("childBoundsOf", () => {
  const box = node({ id: "box", isContainer: true, rect: { x: 100, y: 200, w: 500, h: 300 } });

  it("gives the space the direct children take, relative to the container origin", () => {
    const kids = [
      node({ id: "a", parentId: "box", rect: { x: 120, y: 220, w: 160, h: 84 } }),
      node({ id: "b", parentId: "box", rect: { x: 300, y: 220, w: 160, h: 84 } }),
    ];
    // Right edge = 300+160-100 = 360, bottom edge = 220+84-200 = 104
    expect(childBoundsOf([box, ...kids], "box", box)).toEqual({ w: 360, h: 104 });
  });

  it("does not count grandchildren: direct children only (grandchildren are inside children)", () => {
    const kids = [
      node({ id: "a", parentId: "box", rect: { x: 120, y: 220, w: 160, h: 84 } }),
      node({ id: "deep", parentId: "a", rect: { x: 130, y: 230, w: 4000, h: 4000 } }),
    ];
    expect(childBoundsOf([box, ...kids], "box", box)).toEqual({ w: 180, h: 104 });
  });

  it("has no lower bound for leaves, collapsed nodes and childless nodes", () => {
    const leaf = node({ id: "leaf" });
    expect(childBoundsOf([leaf], "leaf", leaf)).toBeUndefined();
    // Collapsed container: child rects hold expanded positions while the container rect is a shrunken
    // card, so the coordinate systems do not match
    const shut = node({ id: "shut", isContainer: true, collapsed: true });
    expect(childBoundsOf([shut, node({ id: "k", parentId: "shut" })], "shut", shut)).toBeUndefined();
    expect(childBoundsOf([box], "box", box)).toBeUndefined();
  });

  it("rounds fractional rects up: a lower bound smaller than the children would break R16", () => {
    const kid = node({ id: "a", parentId: "box", rect: { x: 100.2, y: 200, w: 160.6, h: 84.4 } });
    expect(childBoundsOf([box, kid], "box", box)).toEqual({ w: 161, h: 85 });
  });
});

describe("minSizeOf / clampSize", () => {
  it("uses the child bbox as the lower bound if there is one, otherwise MIN_SIDE", () => {
    expect(minSizeOf({ w: 360, h: 104 })).toEqual({ w: 360, h: 104 });
    expect(minSizeOf(undefined)).toEqual({ w: MIN_SIDE, h: MIN_SIDE });
  });

  it("applies the lower bound to **both axes**: checking one axis lets the other pass through", () => {
    expect(clampSize({ w: 4, h: 4 }, { w: 8, h: 8 })).toEqual({ w: 8, h: 8 });
    expect(clampSize({ w: 500, h: 4 }, { w: 8, h: 8 })).toEqual({ w: 500, h: 8 });
    expect(clampSize({ w: 4, h: 500 }, { w: 8, h: 8 })).toEqual({ w: 8, h: 500 });
  });

  it("blocks 0 and negatives: the schema has no minimum, so they would go straight out as a rect", () => {
    expect(clampSize({ w: 0, h: -10 }, { w: 8, h: 8 })).toEqual({ w: 8, h: 8 });
  });

  it("passes values at or above the lower bound unchanged", () => {
    expect(clampSize({ w: 200, h: 120 }, { w: 8, h: 8 })).toEqual({ w: 200, h: 120 });
  });
});
