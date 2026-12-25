import { describe, expect, it } from "vitest";
import { resolve, validate } from "@archflow/core";
import { escapeStep } from "../escape.js";
import { connectEscapeState, dragTarget, passedThreshold, PORT_MIN_SIDE, portPoints, wheelKindStep } from "./connectDrag.js";

const rect = { x: 100, y: 50, w: 200, h: 80 };

describe("portPoints: middle of the four sides (§8.1 · #49)", () => {
  it("sits at the midpoints of the top, right, bottom and left sides", () => {
    expect(portPoints(rect, 1)).toEqual([
      { side: "top", at: { x: 200, y: 50 } },
      { side: "right", at: { x: 300, y: 90 } },
      { side: "bottom", at: { x: 200, y: 130 } },
      { side: "left", at: { x: 100, y: 90 } },
    ]);
  });

  it("is absent when the short side on screen is below the floor, since dots would cover the node", () => {
    expect(portPoints(rect, PORT_MIN_SIDE / 80)).toHaveLength(4);
    expect(portPoints(rect, PORT_MIN_SIDE / 80 - 0.01)).toEqual([]);
  });
});

describe("passedThreshold", () => {
  it("treats 3px as a click and 4px or more as a drag", () => {
    expect(passedThreshold({ x: 0, y: 0 }, { x: 3, y: 0 })).toBe(false);
    expect(passedThreshold({ x: 0, y: 0 }, { x: 0, y: -4 })).toBe(true);
  });
});

describe("wheelKindStep: wheel cycling during drag", () => {
  it("advances once per mouse wheel notch", () => {
    expect(wheelKindStep(0, 100)).toEqual({ acc: 0, step: 1 });
    expect(wheelKindStep(0, -100)).toEqual({ acc: 0, step: -1 });
  });

  it("advances only one step even for a large delta", () => {
    expect(wheelKindStep(0, 900).step).toBe(1);
  });

  it("accumulates small trackpad deltas into one step", () => {
    let acc = 0;
    const steps: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = wheelKindStep(acc, 20);
      acc = r.acc;
      steps.push(r.step);
    }
    expect(steps).toEqual([0, 0, 1, 0, 0, 1]);
  });

  it("discards the accumulation on a direction change", () => {
    expect(wheelKindStep(50, -20)).toEqual({ acc: -20, step: 0 });
  });
});

describe("connectEscapeState: Esc during drag", () => {
  const esc = (connect: Parameters<typeof connectEscapeState>[0]) =>
    escapeStep({ overlays: 0, connect: connectEscapeState(connect), selection: 1, inContext: false, focusMode: false });

  it("ends a drag in one press, leaving no tool on", () => {
    expect(esc({ source: "a", kind: "default", drag: true })).toBe("connect-off");
  });

  it("keeps the two steps for the connect tool (cancel source → exit)", () => {
    expect(esc({ source: "a", kind: "default" })).toBe("connect-source");
    expect(esc({ source: null, kind: "default" })).toBe("connect-off");
    expect(esc(null)).toBe("deselect");
  });
});

describe("dragTarget: is the node droppable", () => {
  const { doc } = validate({
    version: 1,
    nodes: [{ id: "box", children: [{ id: "inner", children: [{ id: "a" }, { id: "b" }] }] }, { id: "c" }],
  });
  const model = resolve(doc!);

  it("treats itself and containers wrapping it as empty space", () => {
    expect(dragTarget(model, "a", "a")).toBeNull();
    expect(dragTarget(model, "a", "inner")).toBeNull();
    expect(dragTarget(model, "a", "box")).toBeNull();
    expect(dragTarget(model, "a", null)).toBeNull();
  });

  it("treats siblings and other nodes as targets", () => {
    expect(dragTarget(model, "a", "b")).toBe("b");
    expect(dragTarget(model, "a", "c")).toBe("c");
  });

  it("keeps the child as a target when dragging from a container, to show the rejection reason", () => {
    expect(dragTarget(model, "box", "a")).toBe("a");
  });
});
