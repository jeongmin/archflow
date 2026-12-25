/**
 * Header band height: the single implementation of `headerH` in 02-boxmodel §8 (backlog #40).
 *
 * ```
 * border-box
 *  ├─ header band   : headerHeight(node)   ← this file
 *  └─ content-box   : border-box − padding − headerH
 * ```
 *
 * **Why it lives in core**: three groups use this value and they cannot depend on one another: the
 * coordinate system (`contentOffset` in `@archflow/layout`), canvas rendering (the header div in
 * `@archflow/react`) and export rendering (the SVG strip in `@archflow/export`). The latter two do
 * not depend on layout (otherwise elkjs would enter the elk-free bundle), and all three depend on
 * core. So this is the only possible shared place.
 *
 * > [!note] #35 said "the 28 used for rendering and the 44 used for coordinates are different
 * > quantities, do not merge them". That was right at the time
 * > It rested on the fact that the renderer drew 28, **ignoring** the sublabel addition. Once #40
 * > fixed that noncompliance so the render band draws the whole header, all three places came to use
 * > the **same quantity**. The only remaining difference is that the coordinate system adds
 * > `padding.t` to it, and layout owns that.
 */

/** Height of a 1-line header. */
export const HEADER_LINE_H = 28;
/** Extra height when there is a `sublabel`: "when the header grows to 2 lines" (02-boxmodel §8). */
export const SUBLABEL_EXTRA_H = 16;

/**
 * Header band height. 0 when `header.show === false`, two lines when there is a `sublabel`.
 *
 * `NodeDef`, `SceneNode` and RF node data all satisfy this shape, so all three use the same function.
 * `header.place` is **not looked at**: `outside` only moves the header above the box, and the height
 * of the band itself is the same. Deciding that it takes no inner space is up to the coordinate
 * system (`contentOffset`).
 */
export function headerHeight(node: { sublabel?: string; header?: { show?: boolean } }): number {
  if (node.header?.show === false) return 0;
  return HEADER_LINE_H + (node.sublabel ? SUBLABEL_EXTRA_H : 0);
}
