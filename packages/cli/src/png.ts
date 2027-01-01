/** Headless SVG → PNG (resvg). Lets an AI look at the render result without a browser. */
import { existsSync } from "node:fs";
import { Resvg, type ResvgRenderOptions } from "@resvg/resvg-js";
import { DARK_FLOOR, DEFAULT_THEME, parseColorAlpha } from "@archflow/core";
import type { ResolvedTheme } from "@archflow/core";

/** Same as the default of export PNG (`packages/export/src/png.ts`). */
const PNG_SCALE = 2;

/**
 * A single **lightweight** font file with Hangul glyphs. resvg reads fonts again on every
 * `new Resvg`: `loadSystemFonts` takes about 3s on macOS, and even `AppleSDGothicNeo.ttc` alone
 * (55MB) takes 1.5s. AppleGothic (15MB, a single face) takes 0.3s. The AI loops through edit and
 * render many times, so the difference matters. There is no bold face, so weight 600 labels come
 * out regular, which does not get in the way of a PNG used to check for defects.
 */
const FAST_FONT = { file: "/System/Library/Fonts/Supplemental/AppleGothic.ttf", family: "AppleGothic" };

/**
 * The font setting is chosen only once per process (the MCP server stays up for a long time). This
 * resvg-js does not accept a buffer, so the font file itself is still read on every render. Without
 * the fast font it falls back to all system fonts (slow, but Hangul does not come out as tofu (□)).
 */
let fontChoice: ResvgRenderOptions["font"] | undefined;
function fontOptions(): ResvgRenderOptions["font"] {
  fontChoice ??= existsSync(FAST_FONT.file)
    ? { loadSystemFonts: false, fontFiles: [FAST_FONT.file], defaultFontFamily: FAST_FONT.family }
    : {
        loadSystemFonts: true,
        defaultFontFamily: process.platform === "darwin" ? "Apple SD Gothic Neo" : "Noto Sans CJK KR",
      };
  return fontChoice;
}

/**
 * What goes under the SVG of a Scene: its theme background. One that is not opaque (`transparent`, or a
 * color that cannot be read) gives the default floor of the mode, on which the ink of the drawing reads.
 */
export function pngBackground(theme: Pick<ResolvedTheme, "mode" | "background">): string {
  if (parseColorAlpha(theme.background)?.alpha === 1) return theme.background;
  return theme.mode === "dark" ? DARK_FLOOR : DEFAULT_THEME.background;
}

/** A transparent PNG is hard for an AI to read, so fill the background with the theme background. */
export async function svgToPng(
  svg: string,
  opts: { scale?: number; background?: string } = {},
): Promise<Uint8Array> {
  const resvg = new Resvg(svg, {
    background: opts.background ?? DEFAULT_THEME.background,
    fitTo: { mode: "zoom", value: opts.scale ?? PNG_SCALE },
    font: fontOptions(),
  });
  return resvg.render().asPng();
}
