/**
 * Which corner of a diamond each of its lines meets.
 *
 * A diamond fills its rect only at the middles of the four sides, so a line that attaches anywhere else
 * ends in the air. Attaching to the middle of a given side is what a side hint already does in the
 * router, for every kind of line. So all a diamond needs is a hint for each of its ends, settled here
 * before the lines are drawn. It has to be one decision for all lines of a diamond, which neither the
 * router (one line at a time) nor ELK (which places boxes and draws no lines, and never sees the ones a
 * person placed) can make.
 *
 * Every corner is tried by asking the router for the line, and the combination that costs least over all
 * lines of the diamond wins. Two lines leaving by one corner cost more than a detour of some size, and an
 * incoming and an outgoing one even more, so each answer of a decision gets a corner of its own while
 * there are any, and incoming lines are the first to share.
 */
import type { NodeId, Rect, RouteFn, RouteInput, SceneNode, Side, SideHint, Vec2 } from "@archflow/core";
import { isDiamond } from "@archflow/core";
import { sideMidpoint } from "./bundle.js";
import { countCrossings, segmentEntersRect, segments } from "./geometry.js";

type End = "source" | "target";

/** What an end of a line is attached to: only boxes take a line at the middle of any side. */
export type EndShape = "diamond" | "box" | "container";

export function endShape(n: Pick<SceneNode, "isContainer" | "style">): EndShape {
  return n.isContainer ? "container" : isDiamond(n) ? "diamond" : "box";
}

export interface CornerLine {
  from: NodeId;
  to: NodeId;
  input: RouteInput;
  source: EndShape;
  target: EndShape;
  /** The same value for lines that look the same. Only those can share a trunk. */
  look: string;
}

/** Costs in px of line length, as in `separate.ts`. A bend is dearer than in the router: two answers
 * that leave by the top and the bottom with one bend each read better than one of them going straight. */
const COST_BEND = 100;
const COST_CROSSING = 300;
const COST_BOX = 1e5;
/** Two lines at one corner. Two incoming ones that look the same are drawn as one trunk (`bundle.ts`). */
const COST_SHARED = { out: 500, in: 150, trunk: 60, both: 1200 };
/** The line written first counts this much more, the next one half of it and so on: of a request and its
 * retry, the request keeps the straight way. */
const FIRST = 0.25;
/** Lines of one diamond whose corners are chosen together. The ones after them take what is left. */
const TOGETHER = 6;

const SIDES: readonly Side[] = ["right", "bottom", "left", "top"];
const HINT = { source: "sourceSideHint", target: "targetSideHint" } as const;

/** One way to draw a line: the corner here, the hint at the other end, and what comes of it. */
interface Option {
  side: Side;
  other: SideHint;
  points: readonly Vec2[];
  cost: number;
}

/** A corner a line can take. Drawing it can mean a search around all boxes, so that waits until asked. */
interface Corner {
  side: Side;
  /** No line by this corner costs less. */
  least: number;
  draw(): Option;
}

/** An end of a line on the diamond at hand. `look` is that of the line. */
interface Place {
  end: End;
  look: string;
}

interface Taken extends Place {
  option: Option;
}

/**
 * The inputs of all lines, in the same order, with a side hint at every end on a diamond. At the other end
 * of an orthogonal line a box gets one too: the middle of the side the line was measured with.
 */
export function assignCorners(lines: readonly CornerLine[], router: RouteFn): RouteInput[] {
  const inputs = lines.map((l) => l.input);
  const ends = new Map<NodeId, { line: number; end: End }[]>();
  lines.forEach((l, line) => {
    for (const end of ["source", "target"] as const) {
      if (l[end] !== "diamond") continue;
      const id = end === "source" ? l.from : l.to;
      const list = ends.get(id);
      if (list) list.push({ line, end });
      else ends.set(id, [{ line, end }]);
    }
  });

  for (const mine of ends.values()) {
    const taken: Taken[] = [];
    for (let i = 0; i < mine.length; i += TOGETHER) {
      const now = mine.slice(i, i + TOGETHER);
      const places = now.map(({ line, end }): Place => ({ end, look: lines[line]!.look }));
      const corners = now.map(({ line, end }, k) =>
        cornersOf(inputs[line]!, lines[line]!, end, router, 1 + FIRST / (i + k + 1)),
      );
      cheapest(places, corners, taken).forEach((option, k) => {
        const { line, end } = now[k]!;
        const input = { ...inputs[line]!, [HINT[end]]: option.side };
        // The other end, if it is a diamond too, is settled with its own lines.
        const far = end === "source" ? "target" : "source";
        if (lines[line]![far] === "box") input[HINT[far]] = option.other;
        inputs[line] = input;
        taken.push({ ...places[k]!, option });
      });
    }
  }
  return inputs;
}

/** The corners this end can take, the most promising first. Costs are multiplied by `weight`. */
function cornersOf(input: RouteInput, line: CornerLine, end: End, router: RouteFn, weight: number): Corner[] {
  const far = end === "source" ? "target" : "source";
  const [own, others] = [input[HINT[end]], input[HINT[far]]];
  const plain = input.routing === "orthogonal" && !input.waypoints?.length;
  const free = others === "auto" && (line[far] === "diamond" || (line[far] === "box" && plain));
  const walls = [...(input.obstacles ?? []), input.source, input.target];

  const drawn = (side: Side, other: SideHint): Option => {
    const { points } = router({ ...input, [HINT[end]]: side, [HINT[far]]: other });
    let cost = COST_BEND * Math.max(0, points.length - 2);
    for (const [a, b] of segments(points)) {
      cost += Math.hypot(b.x - a.x, b.y - a.y);
      for (const w of walls) if (segmentEntersRect(a, b, w)) cost += COST_BOX;
    }
    return { side, other, points, cost: cost * weight };
  };

  return (own === "auto" ? SIDES : [own])
    .map((side): Corner => {
      const tries = (free ? SIDES : [others])
        .map((other) => ({
          other,
          least: plain && other !== "auto" ? weight * leastCost(input[end], side, input[far], other) : 0,
        }))
        .sort((a, b) => a.least - b.least);
      let best: Option | undefined;
      const draw = (): Option => {
        if (best) return best;
        for (const { other, least } of tries) {
          if (best && least >= best.cost) break;
          const o = drawn(side, other);
          if (!best || o.cost < best.cost) best = o;
        }
        return best!;
      };
      return { side, least: tries[0]!.least, draw };
    })
    .sort((a, b) => a.least - b.least);
}

/** Room a line needs in front of a side before it can turn. */
const STUB = 12;

/** What an orthogonal line between two sides costs when nothing but the two boxes is in its way. */
function leastCost(a: Rect, aSide: Side, b: Rect, bSide: Side): number {
  const [p, q] = [sideMidpoint(a, aSide), sideMidpoint(b, bSide)];
  const [dx, dy] = [q.x - p.x, q.y - p.y];
  /** How far the other end lies in front of a side. */
  const ahead = { left: -dx, right: dx, top: -dy, bottom: dy }[aSide];
  const aheadOfB = { left: dx, right: -dx, top: dy, bottom: -dy }[bSide];
  const upright = (s: Side): boolean => s === "top" || s === "bottom";
  let bends = 2;
  if (upright(aSide) !== upright(bSide)) bends = ahead >= STUB && aheadOfB >= STUB ? 1 : 3;
  else if (aSide !== bSide) bends = ahead <= 0 ? 4 : (upright(aSide) ? dx : dy) === 0 ? 0 : 2;
  return Math.abs(dx) + Math.abs(dy) + bends * COST_BEND;
}

function shared(a: Place, b: Place): number {
  if (a.end !== b.end) return COST_SHARED.both;
  if (a.end === "source") return COST_SHARED.out;
  return a.look === b.look ? COST_SHARED.trunk : COST_SHARED.in;
}

/** One corner per line, the cheapest together and beside the lines in `taken`. The first of equals wins. */
function cheapest(places: readonly Place[], corners: readonly Corner[][], taken: readonly Taken[]): Option[] {
  let best: Option[] = [];
  let bestCost = Infinity;
  /** What the lines from `k` on cost at least. */
  const rest = corners.map((_, k) => corners.slice(k).reduce((sum, c) => sum + c[0]!.least, 0));
  const search = (placed: readonly Taken[], k: number, cost: number): void => {
    if (k === corners.length) {
      best = placed.slice(taken.length).map((t) => t.option);
      bestCost = cost;
      return;
    }
    const place = places[k]!;
    for (const corner of corners[k]!) {
      let c = cost;
      for (const t of placed) if (t.option.side === corner.side) c += shared(place, t);
      if (c + corner.least + (rest[k + 1] ?? 0) >= bestCost) continue;
      const option = corner.draw();
      c += option.cost;
      for (const t of placed) c += COST_CROSSING * countCrossings(option.points, t.option.points);
      if (c + (rest[k + 1] ?? 0) < bestCost) search([...placed, { ...place, option }], k + 1, c);
    }
  };
  search(taken, 0, 0);
  return best;
}
