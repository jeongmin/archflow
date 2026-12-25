/**
 * Chrome tokens → CSS custom properties.
 *
 * The source of truth is the literal ramps in [[tokens]] (`LIGHT`, `DARK`). The DOM chrome uses
 * `var(--af-…)` strings (`INK.strong` and so on are those strings), so **swapping `:root` here changes
 * the theme** without touching a single component line. The first migration imported the literals
 * directly, found 176 places frozen to light, and changed to this structure.
 *
 * Why CSS is not the source of truth: `packages/export` builds SVG strings and cannot resolve custom
 * properties. If some consumer needs literals, TS has to be the source of truth.
 */
import { chromeFor, cssVarName, type ChromeTokens, type ThemeName } from "@archflow/core";

/**
 * Flattens into names like `--af-surface-canvas`, since CSS has no nesting.
 *
 * The name is built by `cssVarName` in [[tokens]]: the name components reference and the name planted
 * here must come from **the same function**. Colors once vanished entirely because only one side
 * folded camel case.
 */
function flatten(obj: Record<string, unknown>, prefix: string, out: [string, string][]): void {
  for (const [k, v] of Object.entries(obj)) {
    const name = cssVarName(prefix, k);
    if (typeof v === "object" && v !== null) flatten(v as Record<string, unknown>, name, out);
    else out.push([name, String(v)]);
  }
}

/** A ramp as `--af-*` pairs. The guard test checks the set of names with this list. */
export function cssVarPairs(theme: ChromeTokens): [string, string][] {
  const out: [string, string][] = [];
  flatten(theme as unknown as Record<string, unknown>, "--af", out);
  return out;
}

/** Resolves `system` to an actual value. Environments without `matchMedia` (old, non-browser) get light. */
export function resolveTheme(name: ThemeName): Exclude<ThemeName, "system"> {
  if (name !== "system") return name;
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/**
 * Injects into `:root`. Called once at app boot and again whenever the theme changes.
 *
 * Also sets `color-scheme`: without it, scrollbars and native form controls stay light and white bars
 * show on a dark screen.
 */
export function installCssVars(name: ThemeName = "light", root: HTMLElement = document.documentElement): void {
  const resolved = resolveTheme(name);
  for (const [k, v] of cssVarPairs(chromeFor(resolved))) root.style.setProperty(k, v);
  root.style.colorScheme = resolved;
}
