/**
 * The floor of the canvas is that of the diagram (`theme.background`), as in an export. Everything drawn
 * on it (grid dots, selection, handles, guides, the panels floating over it) follows how light that floor
 * is and not the app theme: a dark workbench can hold a light diagram, and the reverse.
 *
 * So the canvas swaps the chrome tokens on its own element: the ramp of [[tokens]] whose pairs were
 * designed to be told apart on a floor of that tone.
 */
import { chromeFor, parseColorAlpha, type ThemeName } from "@archflow/core";
import { cssVarPairs } from "./cssVars.js";

export type Tone = Exclude<ThemeName, "system">;

/**
 * Grid dots on a dark floor: a faint share of the muted ink, which `floor.style` has made the dark one.
 * The default of React Flow is a mid gray, too loud on it.
 */
export const DARK_DOTS = "color-mix(in srgb, var(--af-ink-muted) 30%, transparent)";

/**
 * How light a floor is. One that cannot be read, or that mostly shows the app behind it, has the tone of
 * the app.
 */
export function floorTone(background: string | undefined, appTone: Tone): Tone {
  const c = background === undefined ? undefined : parseColorAlpha(background);
  if (!c || c.alpha < 0.5) return appTone;
  const [r, g, b] = c.rgb;
  // Rec. 601 luma: where black and white text are about equally far from the floor.
  return 0.299 * r + 0.587 * g + 0.114 * b < 128 ? "dark" : "light";
}

export interface CanvasFloor {
  /** `colorMode` of React Flow, for its own controls, minimap and selection rectangle. */
  tone: Tone;
  /** Style of the React Flow element: the floor, and the tokens of everything on it. */
  style: Record<string, string>;
}

export function canvasFloor(background: string | undefined, appTone: Tone): CanvasFloor {
  const tone = floorTone(background, appTone);
  const style: Record<string, string> = Object.fromEntries(cssVarPairs(chromeFor(tone)));
  style.colorScheme = tone;
  // Inherited text color is resolved on `body`, with its tokens: resolve it again here.
  style.color = "var(--af-ink-strong)";
  if (background !== undefined) style["--xy-background-color"] = background;
  if (tone === "dark") style["--xy-background-pattern-color"] = DARK_DOTS;
  return { tone, style };
}
