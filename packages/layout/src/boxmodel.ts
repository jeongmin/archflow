/**
 * boxmodel: the **only implementation** of 02-boxmodel §8 (box anatomy) and §40 (reparent math).
 *
 * ```
 * border-box
 *  ├─ header band   : headerHeight(def)   ※ if place === "outside", takes no inner space → 0
 *  └─ content-box   : border-box − padding − headerH
 * ```
 *
 * A child's `position` is **always** relative to the content-box (R10), so overlap between header
 * and child is not a matter of convention but **impossible in the coordinate system** (I15). Any
 * 28/16 used for coordinates outside this file is a bug.
 *
 * The header height is owned by **`headerHeight` in `@archflow/core`** (#40), because canvas
 * rendering and export rendering must use the same value and neither of them can depend on this
 * package (elkjs would come along). All this file adds is **`padding.t`**, the coordinate
 * system's share.
 *
 * > [!note] #35 said "the 28 for rendering and the 44 for coordinates are different quantities, so
 * > do not merge them", and that was right at the time, because the renderer ignored the sublabel
 * > addition and drew 28. #40 fixed that noncompliance, so all three now use the same quantity.
 * > The only leftover is `headerHeight?` in `packages/react/src/hitModel.ts` (0 production
 * > callers), and the right answer now is to fill that with the core function too.
 *
 * This module imports nothing beyond `@archflow/core` and `./options.js` (**types only**). It does
 * not touch elkjs, so moving it to `@archflow/core` later only takes moving the file and swapping
 * the arguments.
 */
import type { NodeDef, Vec2 } from "@archflow/core";
import { headerHeight, normalizePadding } from "@archflow/core";
import type { LayoutOptions } from "./options.js";

/** Resolved padding on all four sides. `autoSize` uses r/b. Package-internal (not in `index.ts`). */
export interface Sides {
  t: number;
  r: number;
  b: number;
  l: number;
}

/** Per-node `layout.padding` overrides `opts.padding` (partial values allowed, `0` is valid). */
export function paddingOf(def: Readonly<NodeDef>, opts: LayoutOptions): Sides {
  return normalizePadding(def.layout?.padding, opts.padding);
}

/**
 * The content-box origin (offset from the border-box top-left). An outside header takes no inner
 * space.
 *
 * `opts` must be **exactly the options of the layout call that produced those coordinates**
 * (`resolveOptions(toLayoutOptions(doc.defaults?.layout))`). Assembling a literal separately
 * silently drops the document's `defaults.layout.padding`, and coordinates end up off by
 * `padding − default`. **That was the substance of the #35 defect** (studio hardcoded the default
 * padding of 16 in its mirror). So a default is **deliberately not provided**: with one, that
 * failure mode would remain inside this API.
 *
 * It takes a `NodeDef`, not a `ResolvedNode`, because it must also work on a def that has not been
 * through resolve yet, such as the `children: []` container the palette has just created. The
 * return value is **not rounded** (layout does the R17 rounding when assigning absolute
 * coordinates).
 */
export function contentOffset(def: Readonly<NodeDef>, opts: LayoutOptions): Vec2 {
  const pad = paddingOf(def, opts);
  const place = def.header?.place ?? "inside";
  const hH = place === "outside" ? 0 : headerHeight(def);
  return { x: pad.l, y: hH + pad.t };
}

/**
 * The parent box: only `def` and the **absolute position of the border-box top-left**.
 *
 * `origin` is intentionally a `Vec2`, not a `Rect`: this calculation must not read the parent's
 * w/h, and `Mod+G` (group) has to deal with a parent that has no rect yet (only a computed origin).
 * A `Rect` is structurally assignable, so `{ def, origin: parentScene.rect }` passes as is.
 */
export interface ParentBox {
  readonly def: Readonly<NodeDef>;
  readonly origin: Vec2;
}

/**
 * Absolute position → position relative to the parent content-box (02-boxmodel §40,
 * `newRel = childAbs − newParentAbs − contentOffset`).
 *
 * `parent === null` is the top level = the absolute position as is (only rounded). Values are
 * rounded to integers per R17; since they are written to the document, settling them here keeps
 * source diffs stable. **Negatives are not clamped**: a child outside the parent content-box is a
 * valid state (the parent's auto size absorbs it), and cutting it to 0 here would silently commit
 * a drag somewhere else.
 */
export function toParentRelative(parent: ParentBox | null, absolute: Vec2, opts: LayoutOptions): Vec2 {
  if (parent === null) return { x: Math.round(absolute.x), y: Math.round(absolute.y) };
  const off = contentOffset(parent.def, opts);
  return {
    x: Math.round(absolute.x - parent.origin.x - off.x),
    y: Math.round(absolute.y - parent.origin.y - off.y),
  };
}
