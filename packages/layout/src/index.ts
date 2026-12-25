/**
 * @archflow/layout (WP3): ResolvedModel → LayoutResult.
 * ELK scoped auto layout + partial pins + row/column/grid manual placement.
 */
export type { LayoutOptions, Direction } from "./options.js";
export { resolveOptions, layoutFingerprint, elkGraphOptions, toLayoutOptions } from "./options.js";
export { layout } from "./layout.js";
// The coordinate system contract (02-boxmodel §8 · §40). `paddingOf`, `headerHeight`, `Sides` and
// the header constants are **deliberately not exported**: consumers only need the content-box
// origin and its inverse, and exposing the header height alone would invite mixing it up with the
// render band height (the 28 in export and react). See the boxmodel.ts header for the full warning.
export { contentOffset, toParentRelative } from "./boxmodel.js";
export type { ParentBox } from "./boxmodel.js";
export { setElk } from "./elk.js";
