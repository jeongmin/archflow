/**
 * The legend under the picture: which kinds of line it lists and where each entry goes. Both renderers
 * draw it from these numbers.
 */
import type { KindDef, Rect, ResolvedModel, SceneEdge, SceneLegend, SceneLegendEntry } from "@archflow/core";
import { darkLine, estimateTextWidth, normalizeDash } from "@archflow/core";

/** Length of the sample line, arrowheads included. */
const LINE = 36;
const TEXT_GAP = 9;
const ENTRY_GAP = 22;
/** Room kept for a label beyond its estimated width: capitals run wider, and a label must not be cut. */
const TEXT_SLACK = 1.2;
const ROW_H = 14;
const ROW_GAP = 8;
/** From the bottom of the picture to the sample lines of the first row. */
const TOP = 28;

/** What tells lines of two kinds apart. Colors as written: light and dark must agree on whether to draw. */
const look = (k: Required<KindDef>): string =>
  JSON.stringify([k.color.toLowerCase(), normalizeDash(k.dash), k.width, k.arrowStart, k.arrowEnd]);

/**
 * The legend of the lines drawn, placed under `picture` and aligned with its left edge, or undefined
 * for a picture without one.
 */
export function buildLegend(
  model: ResolvedModel,
  edges: readonly SceneEdge[],
  picture: Rect,
): SceneLegend | undefined {
  const { show, kinds } = model.legend;
  if (show === false) return undefined;
  const used = new Set(edges.filter((e) => !e.hidden).map((e) => (model.kinds.has(e.kind) ? e.kind : "default")));
  if (show !== true && new Set([...used].map((name) => look(model.kinds.get(name)!))).size < 2) return undefined;
  const listed = kinds.filter((name) => used.has(name));
  if (listed.length === 0) return undefined;

  const fontSize = model.fontSize - 1;
  const rowHeight = Math.max(ROW_H, fontSize + 2);
  const entries: SceneLegendEntry[] = [];
  let x = 0;
  let row = 0;
  let width = 0;
  for (const name of listed) {
    const kind = model.kinds.get(name)!;
    const label = kind.label || name;
    const w = Math.ceil(LINE + TEXT_GAP + estimateTextWidth(label, fontSize) * TEXT_SLACK);
    if (x > 0 && x + w > picture.w) {
      x = 0;
      row++;
    }
    const x1 = picture.x + x;
    const y = picture.y + picture.h + TOP + row * (rowHeight + ROW_GAP);
    const { color, dash, width: stroke, arrowStart, arrowEnd } = kind;
    entries.push({
      kind: name,
      label,
      style: {
        color: model.theme.mode === "dark" ? darkLine(color) : color,
        dash,
        width: stroke,
        arrowStart,
        arrowEnd,
      },
      x1,
      x2: x1 + LINE,
      y,
      textX: x1 + LINE + TEXT_GAP,
      textY: y + fontSize * 0.35,
    });
    width = Math.max(width, x + w);
    x += w + ENTRY_GAP;
  }

  return {
    rect: {
      x: picture.x,
      y: picture.y + picture.h + TOP - rowHeight / 2,
      w: width,
      h: rowHeight + row * (rowHeight + ROW_GAP),
    },
    fontSize,
    entries,
  };
}
