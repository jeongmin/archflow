/**
 * Shared export utilities: deterministic string serialization helpers. No DOM, random number or
 * timestamp dependency.
 */
import type { ResolvedTheme, Scene, ThemeDef } from "@archflow/core";
import { normalizeDash } from "@archflow/core";

// core owns the width estimate, padding and icon size: automatic width (resolve) and lint share them.
export { estimateTextWidth, NODE_PAD, ICON_SIZE } from "@archflow/core";

/** Default outer padding of the scene (06-export §3 CompileOptions.padding, default 24) */
export const DEFAULT_PADDING = 24;
/**
 * Height of a container's inside header strip: for the strip rect, icon center and text baseline.
 *
 * > [!warning] **Do not share** with `contentOffset` of `@archflow/layout`: same value, other thing.
 * > The coordinate system uses `headerHeight + padding.t` (default 44), while this is the **render
 * > dimension** (28) alone, unrelated to padding and without the sublabel addition. Switching to
 * > `contentOffset` would grow the strip by the padding (= behavior change). Besides, this package
 * > does not depend on layout, and adding it would pull in elkjs, clashing with the "no ELK at all"
 * > budget of 06-export. #35 unified only the 2 coordinate-system places.
 */
export const HEADER_H = 28;

/** Escape XML text content */
export function escText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Escape an XML attribute value (double quotes) */
export function escAttr(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Deterministic number serialization: round to 2 decimals, strip -0 */
export function num(x: number): string {
  if (!Number.isFinite(x)) return "0";
  const r = Math.round(x * 100) / 100;
  return String(Object.is(r, -0) ? 0 : r);
}

/**
 * Theme of the picture on top of what the document says. The values are drawn as they are, never
 * converted, and the mode is not among them: the nodes and edges of a Scene are already in its mode, so
 * another one would leave half of the picture behind (`withThemeMode` in core switches the document).
 */
export type ThemeOverride = Omit<ThemeDef, "mode">;

/** The theme of the scene, with the overrides of the caller on top */
export function mergeTheme(scene: Scene, override?: ThemeOverride): ResolvedTheme {
  return { ...scene.theme, ...override, mode: scene.theme.mode };
}

/** SVG stroke-dasharray string ("" means solid) */
export function dashArray(dash: string | undefined): string {
  return normalizeDash(dash);
}

/**
 * Makes JSON safe to put inside `<script type="application/json">`: every `<` becomes a unicode
 * escape. This rules out `</script>` and `<!--` breakout, and JSON.parse restores the original.
 */
export function jsonForScript(json: string): string {
  return json.replace(/</g, "\\u003c");
}

/** Minimal breakout defense for source text (YAML etc.) inside `<script type="text/plain">` */
export function textForScript(text: string): string {
  return text.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
}
