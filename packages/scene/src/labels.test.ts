import { describe, it, expect } from "vitest";
import { EDGE_ARROW } from "@archflow/core";
import type { KindDef, Rect, Vec2 } from "@archflow/core";
import { inset, overlapArea, segmentEntersRect, segments } from "./geometry.js";
import { BESIDE_GAP, MAX_DETACH, hasOwnPlace, placeLabels, type LabelLine, type LabelScene, type Title } from "./labels.js";

const R = (x: number, y: number, w = 100, h = 60): Rect => ({ x, y, w, h });
const P = (...xy: number[]): Vec2[] => {
  const out: Vec2[] = [];
  for (let i = 0; i < xy.length; i += 2) out.push({ x: xy[i]!, y: xy[i + 1]! });
  return out;
};

const style = (over: Partial<KindDef> = {}): Required<KindDef> => ({
  label: "", color: "#000", dash: "solid", width: 2, arrowStart: "none", arrowEnd: "arrow",
  routing: "orthogonal", animated: false, ...over,
});

/** A line with a label of the given width, 20 high, in the middle of its longest segment unless given. */
function line(points: Vec2[], w: number | null, over: Partial<LabelLine> = {}): LabelLine {
  const [a, b] = segments(points).sort((p, q) => length(q) - length(p))[0]!;
  return {
    points,
    to: "t",
    dimmed: false,
    highlighted: false,
    style: style(),
    anchor: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    label: w === null ? null : { w, h: 20 },
    text: w === null ? null : `label ${w}`,
    fixed: false,
    ...over,
  };
}
const length = ([a, b]: readonly [Vec2, Vec2]): number => Math.hypot(b.x - a.x, b.y - a.y);

const scene = (over: Partial<LabelScene> = {}): LabelScene => ({
  boxes: [], titles: [], frames: [], extent: R(-2000, -2000, 4000, 4000), ...over,
});

const title = (rect: Rect, core = rect): Title => ({ rect, core });

const box = (l: LabelLine, c: Vec2): Rect => ({ x: c.x - l.label!.w / 2, y: c.y - 10, w: l.label!.w, h: 20 });
/** Label rectangles after placement. */
function rects(lines: readonly LabelLine[], s: LabelScene): (Rect | null)[] {
  const moved = placeLabels(lines, s);
  return lines.map((l, i) => (l.label && l.anchor ? box(l, moved.get(i) ?? l.anchor) : null));
}
const struck = (r: Rect, points: readonly Vec2[]): boolean =>
  segments(points).some(([a, b]) => segmentEntersRect(a, b, inset(r, 2)!));

describe("placeLabels: labels that stay", () => {
  it("keeps every label that is in nobody's way", () => {
    const lines = [line(P(0, 0, 400, 0), 60), line(P(0, 50, 400, 50), 60), line(P(0, 100, 400, 100), null)];
    expect(placeLabels(lines, scene({ boxes: [R(-100, -30), R(400, -30)] })).size).toBe(0);
  });

  it("a label that has to move does not push away one that is fine, even a later one", () => {
    // The first label is on a box. The nearest free place would be where the second one is.
    const first = line(P(0, 0, 600, 0), 60);
    const second = line(P(380, -200, 380, 200), 40, { anchor: { x: 380, y: 30 } });
    const s = scene({ boxes: [R(250, -30, 90, 60)] });
    const moved = placeLabels([first, second], s);
    expect([...moved.keys()]).toEqual([0]);
  });

  it("of two labels that only overlap each other, the earlier one stays", () => {
    const lines = [line(P(0, 0, 400, 0), 60), line(P(0, 12, 400, 12), 60)];
    expect([...placeLabels(lines, scene()).keys()]).toEqual([1]);
    const [a, b] = rects(lines, scene());
    expect(overlapArea(a!, b!)).toBe(0);
  });

  it("does not move merge badges and curves, but keeps others off them", () => {
    const badge = line(P(0, 0, 400, 0), 30, { fixed: true });
    const other = line(P(0, 12, 400, 12), 60);
    for (const lines of [[badge, other], [other, badge]]) {
      const moved = placeLabels(lines, scene());
      expect([...moved.keys()]).toEqual([lines.indexOf(other)]);
    }
  });
});

describe("placeLabels: where a label goes", () => {
  it("slides along its line away from a foreign line, as little as needed", () => {
    const own = line(P(0, 0, 400, 0), 60);
    const foreign = line(P(190, -100, 190, 100), null, { to: "u" });
    const [r] = rects([own, foreign], scene());
    expect(r!.y).toBe(-10);
    expect(struck(r!, foreign.points)).toBe(false);
    expect(Math.abs(r!.x + 30 - 200)).toBeLessThan(40);
  });

  it("slides off a box and off a container title", () => {
    for (const s of [scene({ boxes: [R(160, -5, 60, 60)] }), scene({ titles: [title(R(170, -6, 60, 13))] })]) {
      const [r] = rects([line(P(0, 0, 600, 0), 60, { anchor: { x: 200, y: 0 } })], s);
      expect(r!.y).toBe(-10);
      for (const o of [...s.boxes, ...s.titles.map((t) => t.rect)]) expect(overlapArea(r!, o)).toBe(0);
    }
  });

  it("goes beside a line that is shorter than the label, so that the whole line is visible", () => {
    // 60px between two low boxes, and a label of 90.
    const own = line(P(0, 0, 60, 0), 90, { style: style({ arrowStart: "arrow" }) });
    const s = scene({ boxes: [R(-100, -4, 100, 8), R(60, -4, 100, 8)] });
    const [r] = rects([own], s);
    expect(r!.x + 45).toBe(30);
    expect(Math.min(Math.abs(r!.y), Math.abs(r!.y + 20))).toBe(BESIDE_GAP + 1);
  });

  it("goes over the boxes if the gap between them is too narrow for the label", () => {
    const own = line(P(0, 0, 60, 0), 90);
    const s = scene({ boxes: [R(-100, -30), R(60, -30)] });
    const [r] = rects([own], s);
    for (const b of s.boxes) expect(overlapArea(r!, b)).toBe(0);
    const away = Math.max(r!.y, -(r!.y + 20));
    expect(away).toBeGreaterThanOrEqual(30);
    expect(away).toBeLessThanOrEqual(BESIDE_GAP + 1 + MAX_DETACH);
  });

  it("never puts a foreign line between a label and its own line", () => {
    const own = line(P(0, 0, 60, 0), 90);
    const above = line(P(-200, -33, 300, -33), null, { to: "u" });
    const s = scene({ boxes: [R(-100, -30), R(60, -30)] });
    const [r] = rects([own, above], s);
    expect(r!.y).toBeGreaterThanOrEqual(30);
  });

  it("keeps nearer to its own line than to a foreign one, upright or slanted", () => {
    // Boxes at both ends push the label off its line, and the foreign line passes above them.
    const own = line(P(0, 0, 60, 0), 90);
    const s = scene({ boxes: [R(-100, -30), R(60, -30)], extent: R(-100, -60, 260, 92) });
    for (const points of [P(-200, -52, 300, -52), P(-200, -50, 300, -54)]) {
      // Inside the picture there is only room above, so without the foreign line it goes there.
      expect(rects([own], s)[0]!.y).toBeLessThan(0);
      expect(rects([own, line(points, null, { to: "u" })], s)[0]!.y).toBeGreaterThanOrEqual(30);
    }
  });

  it("does not cover an arrowhead", () => {
    const own = line(P(0, 0, 90, 0), 70, { anchor: { x: 50, y: 0 } });
    const [r] = rects([own], scene());
    expect(r!.x + r!.w).toBeLessThanOrEqual(90 - EDGE_ARROW.length);
  });

  it("does not cover a bend of its own line if there is room beside it", () => {
    const own = line(P(0, 0, 50, 0, 50, 100), 70, { anchor: { x: 25, y: 0 } });
    const foreign = line(P(-50, 40, 200, 40), null, { to: "u" });
    const [r] = rects([own, foreign], scene({ boxes: [R(-100, -30)] }));
    expect(segmentEntersRect({ x: 0, y: 0 }, { x: 50, y: 0 }, r!) && struck(r!, P(50, 0, 50, 100))).toBe(false);
  });

  it("sits on its own branch, not on the trunk shared with a bundled line", () => {
    const a = line(P(0, 0, 200, 0, 200, 50, 500, 50), 60, { anchor: { x: 400, y: 50 } });
    const b = line(P(0, 100, 200, 100, 200, 50, 500, 50), 60);
    const trunk = P(200, 50, 500, 50);
    for (const r of rects([a, b], scene())) expect(struck(r!, trunk)).toBe(false);
  });
});

describe("placeLabels: whose label it is", () => {
  it("moves along its line, off a foreign line that touches it", () => {
    const own = line(P(0, 0, 400, 0), 60, { anchor: { x: 200, y: 0 } });
    // The line ends right at the edge of the label, without running through it.
    const foreign = line(P(200, 11, 200, 300), null, { to: "u" });
    const [r] = rects([own, foreign], scene());
    expect(r!.y).toBe(-10);
    expect(r!.x > 200 || r!.x + 60 < 200).toBe(true);
  });

  it("keeps its distance from a label that says something else, not from one that says the same", () => {
    const at = (y: number, text: string) => line(P(0, y, 400, y), 60, { text, anchor: { x: 200, y } });
    expect(placeLabels([at(0, "yes"), at(22, "no")], scene()).size).toBe(1);
    expect(placeLabels([at(0, "yes"), at(22, "yes")], scene()).size).toBe(0);
  });

  it("stays on its line between two lanes rather than far away from it", () => {
    const own = line(P(0, 0, 60, 0), 40, { anchor: { x: 24, y: 0 } });
    const lanes = [-11, 11].map((y) => line(P(-300, y, 300, y), null, { to: "u" }));
    const [r] = rects([own, ...lanes], scene());
    expect(r!.y).toBe(-10);
  });

  it("leaves a gap to a container title, whose glyphs reach below the line", () => {
    const own = line(P(0, 0, 400, 0), 60, { anchor: { x: 200, y: 0 } });
    const [r] = rects([own], scene({ titles: [title(R(180, -24, 60, 13))] }));
    expect(r!.x > 240 || r!.x + 60 < 180).toBe(true);
  });

  it("hasOwnPlace: on or right beside the part of the line that is its own", () => {
    const a = line(P(0, 0, 200, 0, 200, 50, 500, 50), 60);
    const b = line(P(0, 100, 200, 100, 200, 50, 500, 50), 60);
    expect(hasOwnPlace([a, b], 0, scene())).toBe(true);
    // Only the trunk is left.
    expect(hasOwnPlace([a, b], 0, scene({ boxes: [R(-100, -100, 340, 145)] }))).toBe(false);
  });
});

describe("placeLabels: no room", () => {
  it("in a gap lower than the label, grazes the boxes instead of lying on one", () => {
    // Stacked boxes 16px apart, and far too wide to go around.
    const own = line(P(0, 0, 0, 16), 60);
    const boxes = [R(-400, -60, 800, 60), R(-400, 16, 800, 60)];
    const [r] = rects([own], scene({ boxes }));
    expect(boxes.reduce((sum, b) => sum + overlapArea(r!, b), 0)).toBeLessThanOrEqual(60 * 6);
  });

  it("leaves the label where it is if no place is better", () => {
    const own = line(P(0, 0, 200, 0), 60);
    expect(placeLabels([own], scene({ boxes: [R(-500, -500, 1000, 1000)] })).size).toBe(0);
  });

  it("stays inside the picture where it can", () => {
    const own = line(P(0, 0, 60, 0), 90);
    const s = scene({ boxes: [R(-100, -30), R(60, -30)], extent: R(-100, -60, 260, 92) });
    const [r] = rects([own], s);
    expect(r!.y).toBeGreaterThanOrEqual(-60);
    expect(r!.y).toBeLessThan(0);
  });
});
