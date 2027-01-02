import { describe, expect, it } from "vitest";
import type { KindDef, Rect, Side, Vec2 } from "@archflow/core";
import { countCrossings, overlapArea, segments } from "./geometry.js";
import type { LabelScene } from "./labels.js";
import { distanceTo } from "./ownership.js";
import { makeRoom, type RoomLine } from "./room.js";

const R = (x: number, y: number, w = 160, h = 60): Rect => ({ x, y, w, h });
const P = (...xy: number[]): Vec2[] => {
  const out: Vec2[] = [];
  for (let i = 0; i < xy.length; i += 2) out.push({ x: xy[i]!, y: xy[i + 1]! });
  return out;
};
const style: Required<KindDef> = {
  label: "", color: "#000", dash: "solid", width: 2, arrowStart: "none", arrowEnd: "arrow",
  routing: "orthogonal", animated: false,
};

/** A line from the bottom of `source` to the top of `target`, with its label at `at`. */
function down(to: string, source: Rect, target: Rect, points: Vec2[], text: string | null, at?: Vec2): RoomLine {
  const [sourceSide, targetSide]: [Side, Side] = ["bottom", "top"];
  return {
    to, points, text, at, anchor: at, style, dimmed: false, highlighted: false, fixed: false,
    label: text === null ? null : { w: 90, h: 20 },
    limits: { source, target, sourceSide, targetSide, obstacles: [], frames: [] },
  };
}

const [A, B, C] = [R(0, 0), R(0, 200), R(0, 400)];
/** Walls on both sides of the gap between A and B keep the label on its line. */
const scene: LabelScene = { boxes: [A, B, R(-300, 70, 325, 120), C], titles: [], frames: [], extent: R(-500, -100, 1000, 800) };
const rectOf = (l: RoomLine): Rect => ({ x: l.at!.x - 45, y: l.at!.y - 10, w: 90, h: 20 });

const labelled = down("b", A, B, P(75, 60, 75, 200), "reads", { x: 75, y: 130 });
/** Runs down beside B and through the label on its way. */
const through = (x = 110): RoomLine => down("c", A, C, P(x, 60, x, 190, 200, 190, 200, 380, 80, 380, 80, 400), null);

describe("makeRoom", () => {
  it("slides a line off a label that has nowhere else to go", () => {
    const moved = makeRoom([labelled, through()], scene);
    expect([...moved.keys()]).toEqual([1]);
    const { points } = moved.get(1)!;
    expect(distanceTo(segments(points), rectOf(labelled))).toBeGreaterThan(2);
    // Same sides, no new crossing.
    expect([points[0]!.y, points[points.length - 1]!.y]).toEqual([60, 400]);
    expect(countCrossings(points, labelled.points)).toBe(0);
  });

  it("leaves a picture alone in which every label is fine", () => {
    expect(makeRoom([labelled, through(140)], scene).size).toBe(0);
  });

  it("does not move a line that has to stay, and does not trade one struck label for another", () => {
    expect(makeRoom([labelled, { ...through(), limits: null }], scene).size).toBe(0);
    // Everything to the right of the label is taken by another one.
    const neighbor = down("d", A, B, P(190, 60, 190, 200), "writes", { x: 166, y: 130 });
    const lines = [labelled, through(), { ...neighbor, limits: null }];
    const after = lines.map((l, i) => makeRoom(lines, scene).get(i) ?? l);
    expect(distanceTo(segments(after[1]!.points), rectOf(neighbor))).toBeGreaterThan(0);
  });

  it("takes the label of the moved line along", () => {
    const own = { ...through(), text: "asks", label: { w: 40, h: 20 }, at: { x: 200, y: 285 }, anchor: { x: 200, y: 285 } };
    const line = makeRoom([labelled, own], scene).get(1)!;
    const r = { x: line.at!.x - 20, y: line.at!.y - 10, w: 40, h: 20 };
    expect(distanceTo(segments(line.points), r)).toBe(0);
    expect(overlapArea(r, rectOf(labelled))).toBe(0);
  });
});
