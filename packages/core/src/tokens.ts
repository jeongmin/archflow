/**
 * App chrome design tokens: **a different layer from the document theme.**
 *
 * ## The line between the two layers
 *
 * This repo originally had two kinds of visual constants, and only one had a source of truth.
 *
 * | Layer | Owner | Can the user change it | Where it shows |
 * |---|---|:---:|---|
 * | **Document theme** | `DEFAULT_THEME`·`BUILTIN_VARIANTS` ([[constants]]) | ✅ YAML `theme:` | Diagram content: both canvas and export |
 * | **App chrome** (this file) | The app | ❌ | Toolbar, panels, inspector, status bar, overlays |
 *
 * They must not be mixed: the toolbar color must not change because the user changed
 * `theme.background`. Conversely, chrome tokens must not leak into export SVG (an export has no
 * toolbar).
 *
 * ## Why core
 *
 * Chrome tokens are used by `apps/studio` (mostly) and `packages/react` (selection ring, resize
 * handles). A package cannot depend on the app, so a shared place is needed, and core **already owns
 * visual constants** (`DEFAULT_THEME`·`BUILTIN_VARIANTS`). This does not contradict 04-architecture,
 * which defines core as "pure TS, no DOM": this file is only string constants and knows nothing of
 * the DOM.
 *
 * ## Names follow the **role**, not the value
 *
 * Measured before the migration: **176 hardcoded hex values, 26 distinct**, in studio. Most were the
 * Tailwind slate ramp typed by hand, so the values themselves were fine. The problem was where
 * **one meaning had two values**:
 *
 * - Accent background: `#eff6ff` (blue-50, drop target) and `#eef2ff` (indigo-50, active toggle)
 * - Caution ramp: amber (`#fef3c7`/`#f59e0b`) and orange (`#fff7ed`/`#f97316`), both "caution"
 * - Caution border: `#fcd34d` as a third on top
 *
 * With role names there is no room for such drift. There is only one `surface.raised`.
 *
 * ## Exported twice: literals and `var()`
 *
 * | Export | Value | Used by |
 * |---|---|---|
 * | `LIGHT` · `DARK` | literal hex | export SVG (cannot resolve CSS variables) · CSS variable generation |
 * | `SURFACE`·`INK`·`LINE`·`ACCENT`·`STATE`·`FONT` | `var(--af-…)` strings | **all DOM chrome** |
 *
 * The key is that the DOM side uses `var()`. Importing literals directly **freezes** the value into
 * the component so the theme cannot change: the first migration ended up that way, and the moment a
 * dark theme was added, 176 places turned out to be stuck on light. Now swapping the variables on
 * `:root` is all it takes.
 *
 * Only `RADIUS` stays numeric: some places require a number, as in `borderRadius: 6`, so a `var()`
 * string cannot be used. Themes do not change corners either.
 */

/** Shape of the chrome tokens. Forces light and dark to have the same structure. */
export interface ChromeTokens {
  surface: { canvas: string; panel: string; raised: string; sunken: string; overlay: string; scrim: string };
  ink: { strong: string; body: string; muted: string; faint: string; inverse: string };
  line: { hairline: string; border: string; onAccent: string };
  /** Hierarchy expressed as **depth**, not color. Measured: 8 shadow values expressed 3 levels. */
  elevation: { low: string; mid: string; high: string };
  accent: { base: string; soft: string; wash: string; edge: string };
  state: {
    danger: { bg: string; line: string; text: string; strong: string };
    warn: { bg: string; line: string; text: string };
    ok: { text: string };
  };
  font: { ui: string; mono: string };
}


/** Corners: controls and panels share one vocabulary. Themes do not change them, so plain numbers. */
export const RADIUS = { sm: 3, md: 6, lg: 8 } as const;

/**
 * Light ramp: **literals**. The input for generating CSS variables, and used directly by export SVG.
 *
 * Measured before the migration: **176 hardcoded hex values, 26 distinct**, in studio. Most were the
 * Tailwind slate ramp typed by hand, so the values themselves were fine. The problem was where
 * **one meaning had two values**, and folding them into role names removed these 9:
 *
 * - Accent background: `#eff6ff` (blue-50) · `#eef2ff` (indigo-50) → `accent.soft`
 * - Caution ramp: amber (`#fef3c7`/`#f59e0b`) · orange (`#fff7ed`/`#f97316`) · `#fcd34d` → `state.warn`
 * - Caution text: `#92400e` · `#9a3412` → `state.warn.text`
 * - Medium text: `#334155` · `#475569` → `ink.body`/`ink.muted`
 * - Green: `#15803d` · `#16a34a` → `state.ok.text`
 * - Danger text: `#b91c1c` · `#991b1b` → `state.danger.text`
 */
export const LIGHT: ChromeTokens = {
  surface: {
    /** Canvas floor. The value fixed by 03-ux §10. */
    canvas: "#f7f8fa",
    /** Panels, cards, input fields. */
    panel: "#ffffff",
    /** Hover, subtle lift. */
    raised: "#f8fafc",
    /** Sunken surface: shortcut chips, disabled tracks. */
    sunken: "#f1f5f9",
    /**
     * Translucent panel **floating over** the canvas: breadcrumb pill, mode hint chip.
     *
     * It has to be translucent for the diagram below to show through, so the overlay reads as "floating".
     * Opaque, the nodes there would look gone. In dark mode it is the **panel color** that is made
     * translucent, not white: before, `rgba(255,255,255,0.92)` was hardcoded there, which would have
     * given a white pill in dark mode.
     */
    overlay: "rgba(255, 255, 255, 0.92)",
    /**
     * Veil that pushes down what is behind a modal: the command palette (03-ux §10 mockup D
     * *"translucent scrim (black 32%)"*).
     *
     * It works the opposite way from `overlay`: that one lets a floating panel **show** what is below,
     * this one makes what is below **recede**. The multi-selection behind must show through (mockup D),
     * so it is not opaque.
     */
    scrim: "rgba(0, 0, 0, 0.32)",
  },
  ink: {
    strong: "#0f172a",
    body: "#334155",
    /**
     * Captions and read-only helper text.
     *
     * It was slate-500 (`#64748b`), which passed AA at 4.76 on the white panel but **barely failed at
     * 4.478 on the slightly gray canvas** (measured; the contrast test caught it). With two surfaces it
     * must pass on both. One step darker gives 5.10 on the panel and 4.80 on the canvas, still lighter
     * than `body` (10.35).
     */
    muted: "#616f85",
    /**
     * Hints and placeholders.
     *
     * It was slate-400 (`#94a3b8`), whose contrast on the white panel was **2.56**, below even the UI
     * floor (3.0) (measured). Hints are text people read too. It was raised to 3.71 on the panel and
     * 3.49 on the canvas while staying lighter than `muted` (4.76) to keep the hierarchy. The window was
     * narrow, so the value was found by hand.
     */
    faint: "#788697",
    inverse: "#ffffff",
  },
  line: {
    /** Section divider: barely noticeable. */
    hairline: "#e2e8f0",
    /** Control border: the outline of something you can touch. */
    border: "#cbd5e1",
    /** Solid line on an accent-filled surface, such as the border of an active palette tile. */
    onAccent: "rgba(255, 255, 255, 0.5)",
  },
  elevation: {
    /** Resting card: barely noticeable. */
    low: "0 1px 2px rgba(15, 23, 42, 0.06)",
    /** Lifted: dragging a palette tile, hovering a toolbar button. */
    mid: "0 2px 8px rgba(15, 23, 42, 0.12)",
    /** Floating: dropdowns, menus. */
    high: "0 4px 12px rgba(15, 23, 42, 0.16)",
  },
  accent: {
    /** Same value as the "active view chip color" of 03-ux §10 and the selection ring of §3.2. */
    base: "#2563eb",
    soft: "#eff6ff",
    /** Selected row background: 8% of `base`. Translucent, so the surface below shows through. */
    wash: "rgba(37, 99, 235, 0.08)",
    edge: "#c7d2fe",
  },
  state: {
    danger: { bg: "#fef2f2", line: "#fca5a5", text: "#b91c1c", strong: "#dc2626" },
    warn: { bg: "#fef3c7", line: "#f59e0b", text: "#92400e" },
    ok: { text: "#15803d" },
  },
  font: {
    /**
     * Three places gave three answers: app CSS said `Inter, Pretendard` (neither present, so it silently
     * fell back), export SVG said `"Segoe UI", system-ui`, and the spec (§10 mockup instructions) said
     * Inter/Pretendard. The screen and the output really did use different typefaces.
     *
     * **No web fonts are shipped.** 04-architecture mandates "deployment by copying a folder on an
     * internal network", and a CDN fails silently there, recreating the problem being fixed. Bundling
     * adds megabytes because of Hangul coverage (Inter has no Hangul).
     *
     * So the **stack is spelled out down to Hangul**. Inter and Pretendard are used if installed locally,
     * otherwise the OS UI typeface. The point is not leaving the Hangul fallback to the browser default:
     * the UI text is Korean, so that slot is the body text.
     */
    ui: 'Inter, Pretendard, -apple-system, BlinkMacSystemFont, "Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif',
    /** For places where **character width matters**, such as ids, coordinates and edge strings. */
    mono: 'ui-monospace, SFMono-Regular, "Cascadia Mono", Menlo, Consolas, monospace',
  },
};

/**
 * Dark ramp: half of the `Theme (light/dark/system)` promised by the settings gear of §1.2.
 *
 * ## Not an inversion
 *
 * The light values must not be inverted. On a dark background the same contrast ratio reads stronger,
 * and pure white text, the straight inversion of black text on white, is glaring.
 *
 * - The surface is not pure black: with a `#000` floor, cards do not look raised and hierarchy would
 *   have to come from color alone. Four steps were chosen in the slate-950–900 band.
 * - The brightest text is `#e8eef6`, one step below white.
 * - The accent goes **one step brighter** (`#2563eb` → `#60a5fa`). On a dark background blue-600
 *   sinks and the ring is invisible.
 * - In the state ramps the `bg`/`text` relationship flips: backgrounds are desaturated and dark, text
 *   is bright.
 *
 * ## The document theme is independent
 *
 * This ramp never reaches the diagram content. A diagram is an output the user exports into documents
 * and presentations, so whether it is dark is the document's own choice (YAML `theme.mode`), and its
 * dark colors are derived from its light ones ([[scheme]]), not taken from here. Only the app chrome
 * follows the app theme: Figma and draw.io do not change canvas content with the app theme either.
 */
export const DARK: ChromeTokens = {
  surface: {
    canvas: "#0b1120",
    panel: "#111a2b",
    raised: "#1a2537",
    sunken: "#0e1626",
    overlay: "rgba(17, 26, 43, 0.92)",
    // The floor is already dark, so the same 32% does not read as receding: press harder to set it apart.
    scrim: "rgba(0, 0, 0, 0.5)",
  },
  // `faint` was raised for the same reason as in light (panel 3.56 → 4.58). Dark had room to reach AA.
  ink: { strong: "#e8eef6", body: "#c3cedd", muted: "#8b9bb0", faint: "#75849b", inverse: "#0b1120" },
  line: { hairline: "#1e2b3f", border: "#33415a", onAccent: "rgba(11, 17, 32, 0.45)" },
  /**
   * Shadows are **stronger** in dark mode. 12% black is invisible on a dark floor, and without the
   * hierarchy panels look glued to the canvas (the same reason the dark ramp is not pure black).
   */
  elevation: {
    low: "0 1px 2px rgba(0, 0, 0, 0.35)",
    mid: "0 2px 8px rgba(0, 0, 0, 0.45)",
    high: "0 6px 18px rgba(0, 0, 0, 0.55)",
  },
  accent: { base: "#60a5fa", soft: "#152740", wash: "rgba(96, 165, 250, 0.14)", edge: "#2d4a73" },
  state: {
    danger: { bg: "#2a1416", line: "#7f2226", text: "#fca5a5", strong: "#f87171" },
    warn: { bg: "#2a2110", line: "#7a5a12", text: "#fcd34d" },
    ok: { text: "#5ec98a" },
  },
  font: LIGHT.font,
};

/** App theme name: `system` follows the OS setting (§1.2 settings gear). */
export type ThemeName = "light" | "dark" | "system";

/** Name → literal ramp. For `system` the caller resolves `prefers-color-scheme` first. */
export function chromeFor(name: Exclude<ThemeName, "system">): ChromeTokens {
  return name === "dark" ? DARK : LIGHT;
}

/**
 * The same structure as `var(--af-…)` strings: **what DOM chrome uses**.
 *
 * Names are derived mechanically from the light ramp. Written by hand, adding a token would grow only
 * one side.
 */
/**
 * camelCase key → kebab CSS variable name. `onAccent` → `on-accent`.
 *
 * Generation (here) and injection ([[cssVars]]) **must use the same function**: if only one side is
 * kebab, the name components refer to and the name planted on `:root` differ and the color disappears
 * altogether (the guard test caught this mistake).
 */
export function cssVarName(prefix: string, key: string): string {
  return `${prefix}-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
}

function varsLike(shape: ChromeTokens, prefix = "--af"): ChromeTokens {
  const walk = (obj: Record<string, unknown>, path: string): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      const name = cssVarName(path, k);
      out[k] = typeof v === "object" && v !== null ? walk(v as Record<string, unknown>, name) : `var(${name})`;
    }
    return out;
  };
  return walk(shape as unknown as Record<string, unknown>, prefix) as unknown as ChromeTokens;
}

const V = varsLike(LIGHT);

/** App surfaces, bottom to top. Values are `var()`, so a theme swap ends at `:root`. */
export const SURFACE = V.surface;
/** Text, darkest first. */
export const INK = V.ink;
/** Borders, told apart by **strength**, not width. */
export const LINE = V.line;
/** Accent: selection, active, focus. */
export const ACCENT = V.accent;
/** State: danger, warn, ok. Each has `bg`/`line`/`text`, one vocabulary for banners, chips, inline. */
export const STATE = V.state;
/** Hierarchy as depth, not color. Goes straight into `boxShadow`. */
export const ELEVATION = V.elevation;
/** Typefaces. */
export const FONT = V.font;

/** All chrome tokens (literals): CSS variable generation and the guard test iterate over this. */
export const CHROME = LIGHT;
