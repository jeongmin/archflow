/**
 * Pure normalization helpers: expand shorthand notations. No DOM or React dependency. Covered by the
 * WP0 unit tests.
 */
import type { Dash, Padding, Vec2, EdgeId, NodeId } from "./types.js";
import { ID_RE } from "./constants.js";

export function isValidId(id: string): boolean {
  return ID_RE.test(id);
}

/** [R26] Edge id derivation: `${from}->${to}~${n}` */
/**
 * Whether the parent's layout **ignores** a child's `position` (that is, whether it is auto layout).
 *
 * This is the test behind W303 ("position is ignored on children of a row layout"), and four places
 * needed the same predicate: diagnostics (validate), resize commit (studio Canvas), the inspector's
 * placement display and palette creation. The four were split across **two notations**: enumeration
 * (`=== "row" || "column" || "grid"`) and complement (`!== "free"`). It is a document format
 * contract, so it lives here.
 *
 * The complement is the right notation: the engine branches with
 * `mode === "free" ? placeFree : placeManual` (`packages/layout` ), so the real rule is
 * **"anything but free is auto layout"**. The enumeration treated a mistyped mode (`"rows"`) as
 * "not auto", so the engine ignored positions while diagnostics stayed silent.
 *
 * Why `mode` is taken as a `string`: `validate` makes this test on raw values **before validation**.
 */
export function ignoresChildPosition(mode: string | undefined): boolean {
  return mode !== undefined && mode !== "free";
}

/**
 * Is this node's place **decided by layout** (auto) or by the document (pinned)? (backlog #65 · W308)
 *
 * It is auto in two cases:
 * 1. The parent uses auto layout (`row`/`column`/`grid`): a child `position` is ignored (W303).
 * 2. There is no `position`: ELK places it even under a free parent (`placeFree`).
 *
 * **Why this predicate must live in core**: two layers make the same decision. `validate` raises
 * the W308 warning, and `scene` **actually ignores** that edge's waypoints (the
 * `"waypoints ignored"` of 01-schema §450). With two copies the warning and the behavior drift
 * apart and the warning text becomes false, which is the state this item started from (the spec
 * defined the two as a pair, the implementation had neither, and ADR 0002 recorded that the ignoring
 * **was happening**).
 *
 * `mode` is taken as a `string` for the same reason as in `ignoresChildPosition`: `validate` makes
 * this decision on raw values before validation.
 */
export function isLayoutPlaced(hasOwnPosition: boolean, parentLayoutMode: string | undefined): boolean {
  return ignoresChildPosition(parentLayoutMode) || !hasOwnPosition;
}

export function deriveEdgeId(from: NodeId, to: NodeId, n: number): EdgeId {
  return `${from}->${to}~${n}`;
}

/** named → SVG dasharray. solid→"", dashed→"6 5", dotted→"2 4". Anything else is kept as is */
export function normalizeDash(dash: Dash | undefined): string {
  switch (dash) {
    case undefined:
    case "solid":
      return "";
    case "dashed":
      return "6 5";
    case "dotted":
      return "2 4";
    default:
      return dash;
  }
}

/** TagsVal(string|string[]|undefined) → string[] */
export function normalizeTags(v: string | string[] | undefined): string[] {
  if (v == null) return [];
  return Array.isArray(v) ? v.slice() : [v];
}

/** Padding (number|{t,r,b,l}|partial) → all 4 sides resolved */
/**
 * Document notation padding → internal `{t,r,b,l}`.
 *
 * The document keys are `top/right/bottom/left` (01-schema §2 + schema `$defs.padding`), internal
 * calculations use `{t,r,b,l}` (02-boxmodel content-box). **Unspecified sides are filled from
 * `fallback`**: the spec states that "partial values are allowed". `fallback` can itself be an
 * object (the document's `defaults.layout.padding`), so it is folded recursively.
 */
export function normalizePadding(
  p: Padding | undefined,
  fallback: Padding = 16,
): { t: number; r: number; b: number; l: number } {
  const fb =
    typeof fallback === "number"
      ? { t: fallback, r: fallback, b: fallback, l: fallback }
      : normalizePadding(fallback, 16);
  if (p == null) return fb;
  if (typeof p === "number") return { t: p, r: p, b: p, l: p };
  return { t: p.top ?? fb.t, r: p.right ?? fb.r, b: p.bottom ?? fb.b, l: p.left ?? fb.l };
}

/** Vec2 tuple/object → object */
export function normalizeVec2(v: Vec2 | [number, number] | undefined): Vec2 | undefined {
  if (v == null) return undefined;
  return Array.isArray(v) ? { x: v[0], y: v[1] } : v;
}

/** Size "auto"|{w,h}|[w,h] → {w,h}|undefined(=auto) */
export function normalizeSize(
  v: "auto" | { w: number; h: number } | [number, number] | undefined,
): { w: number; h: number } | undefined {
  if (v == null || v === "auto") return undefined;
  return Array.isArray(v) ? { w: v[0], h: v[1] } : v;
}

/** Levenshtein distance (for did-you-mean) */
export function levenshtein(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  let cur = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n]!;
}

/** Candidates within distance maxDist, nearest first (suggestions for E102/E201) */
export function suggest(target: string, candidates: string[], maxDist = 2): string[] {
  return candidates
    .map((c) => ({ c, d: levenshtein(target, c) }))
    .filter((x) => x.d <= maxDist)
    .sort((a, b) => a.d - b.d)
    .map((x) => x.c);
}
