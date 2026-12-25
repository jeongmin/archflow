/**
 * Design token drift guard.
 *
 * The same device as `schema.sync.test.ts` enforcing core SCHEMA ↔ root JSON. This repo has
 * repeatedly seen values written in two places get fixed in only one (#83, #84, the diagnostic
 * catalog, the Alt reassignment). Tokens are by definition values referenced from many places, so
 * without a guard the same would happen again.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { chromeFor, DARK, LIGHT } from "@archflow/core";
import { cssVarPairs, resolveTheme } from "./cssVars.js";

const here = dirname(fileURLToPath(import.meta.url));

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

describe("the light and dark ramps have the same structure", () => {
  it("the key sets match exactly: a token added to only one side leaves that spot empty in a theme", () => {
    const keys = (o: unknown, p = ""): string[] =>
      typeof o === "object" && o !== null
        ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}.${k}`))
        : [p];
    expect(keys(DARK).sort()).toEqual(keys(LIGHT).sort());
  });

  it("every value is a non-empty string", () => {
    for (const [name, pairs] of [
      ["light", cssVarPairs(LIGHT)],
      ["dark", cssVarPairs(DARK)],
    ] as const) {
      for (const [k, v] of pairs) expect(v.trim(), `${name} ${k}`).not.toBe("");
    }
  });

  it("**dark is not a copy of light**: all colors differ, fonts are shared", () => {
    const color = (pairs: [string, string][]) => pairs.filter(([k]) => !k.startsWith("--af-font"));
    const l = new Map(color(cssVarPairs(LIGHT)));
    for (const [k, v] of color(cssVarPairs(DARK))) expect(v, k).not.toBe(l.get(k));
    // Fonts do not depend on the theme: the two ramps must share the same values.
    expect(DARK.font).toEqual(LIGHT.font);
  });

  it("chromeFor maps a name to its ramp", () => {
    expect(chromeFor("light")).toBe(LIGHT);
    expect(chromeFor("dark")).toBe(DARK);
  });
});

describe("CSS variable names", () => {
  it("all start with `--af-`, with nesting flattened by hyphens", () => {
    const names = cssVarPairs(LIGHT).map(([k]) => k);
    for (const n of names) expect(n).toMatch(/^--af(-[a-z]+)+$/);
    expect(names).toContain("--af-surface-canvas");
    expect(names).toContain("--af-state-danger-bg");
    expect(names).toContain("--af-font-ui");
  });

  it("names are not duplicated", () => {
    const names = cssVarPairs(LIGHT).map(([k]) => k);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("resolveTheme", () => {
  it("light and dark pass through", () => {
    expect(resolveTheme("light")).toBe("light");
    expect(resolveTheme("dark")).toBe("dark");
  });

  it("without matchMedia, system resolves to light: defense for old and non-browser environments", () => {
    // This test environment (vitest node) has no window. Exercise that path as is.
    expect(resolveTheme("system")).toBe("light");
  });
});

/**
 * **Stops hardcoded hex from creeping back.**
 *
 * The 176 measured before the migration (26 distinct values) were brought to 0. The only exceptions
 * are the three FOUC fallbacks in `styles.css`, locked separately in the section below.
 */
describe("studio has no hardcoded colors", () => {
  const files = walk(here).filter((f) => !/\.test\.tsx?$/.test(f) && !f.endsWith("tokens.ts"));

  it("no hex literal anywhere in the source", () => {
    const offenders: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, "utf-8");
      for (const line of src.split("\n")) {
        // Comments are excluded: some places quote old values (needed to record why they changed).
        const code = line.replace(/\/\/.*$/, "").replace(/^\s*\*.*$/, "");
        const hit = /#[0-9a-fA-F]{3,8}\b/.exec(code);
        if (hit !== null) offenders.push(`${f.slice(here.length + 1)}: ${hit[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("no `rgba(` literals either: translucency is a token too", () => {
    const offenders: string[] = [];
    for (const f of files) {
      for (const line of readFileSync(f, "utf-8").split("\n")) {
        const code = line.replace(/\/\/.*$/, "").replace(/^\s*\*.*$/, "");
        // Shadows are an exception: they express depth, not color, and are not in the token vocabulary (see below).
        if (/rgba\(/.test(code) && !/boxShadow|box-shadow|shadow/.test(line)) offenders.push(`${f.slice(here.length + 1)}: ${code.trim()}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

/**
 * **Contrast floor.** Without this test, editing the ramps silently produces unreadable text.
 * Measured: when `ink.faint` in light was slate-400, contrast on a white panel was **2.56** (below
 * the UI floor of 3.0).
 *
 * The standard is WCAG 2.1: 4.5 for body text, 3.0 for large text and UI elements. Hints (`faint`)
 * are small text, so 4.5 would be desirable, but they must be lighter than `muted` (4.76), so light
 * only requires the 3.0 floor.
 */
describe("contrast floor (WCAG 2.1)", () => {
  const lin = (c: number): number => {
    const x = c / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  const lum = (hex: string): number => {
    const h = hex.replace("#", "");
    const n = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16));
    return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
  };
  const ratio = (a: string, b: string): number => {
    const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (hi! + 0.05) / (lo! + 0.05);
  };

  for (const [name, T] of [["light", LIGHT], ["dark", DARK]] as const) {
    describe(name, () => {
      it("body, medium and muted text is AA (4.5) or better on both surfaces", () => {
        for (const surface of [T.surface.panel, T.surface.canvas]) {
          for (const ink of [T.ink.strong, T.ink.body, T.ink.muted]) {
            expect(ratio(ink, surface), `${ink} on ${surface}`).toBeGreaterThanOrEqual(4.5);
          }
        }
      });

      it("hint text meets the UI floor (3.0) and is **lighter** than muted (hierarchy)", () => {
        for (const surface of [T.surface.panel, T.surface.canvas]) {
          expect(ratio(T.ink.faint, surface), `faint on ${surface}`).toBeGreaterThanOrEqual(3);
          expect(ratio(T.ink.faint, surface)).toBeLessThan(ratio(T.ink.muted, surface));
        }
      });

      it("text on the accent and the accent color itself are AA or better", () => {
        expect(ratio(T.ink.inverse, T.accent.base)).toBeGreaterThanOrEqual(4.5);
        expect(ratio(T.accent.base, T.surface.panel)).toBeGreaterThanOrEqual(4.5);
      });

      it("status ramp text is AA or better on its own background", () => {
        expect(ratio(T.state.danger.text, T.state.danger.bg)).toBeGreaterThanOrEqual(4.5);
        expect(ratio(T.state.warn.text, T.state.warn.bg)).toBeGreaterThanOrEqual(4.5);
        expect(ratio(T.state.ok.text, T.surface.panel)).toBeGreaterThanOrEqual(4.5);
      });
    });
  }
});

describe("the FOUC fallbacks in styles.css match the tokens", () => {
  const css = readFileSync(resolvePath(here, "styles.css"), "utf-8");

  /**
   * Module scripts are deferred, so CSS applies first and at that moment there is no `--af-*`. Only
   * three values of `body` write a fallback alongside, and writing a value twice seeds drift, so it is
   * enforced here.
   */
  it("body text and canvas background fallbacks match the light ramp", () => {
    expect(css).toContain(`var(--af-ink-strong, ${LIGHT.ink.strong})`);
    expect(css).toContain(`var(--af-surface-canvas, ${LIGHT.surface.canvas})`);
  });

  it("font fallbacks match the light ramp", () => {
    // CSS mixes line breaks and indentation, so collapse whitespace before comparing.
    const flat = css.replace(/\s+/g, " ");
    expect(flat).toContain(`var( --af-font-ui, ${LIGHT.font.ui} )`.replace(/\s+/g, " "));
  });

  it("no hex in css apart from those three", () => {
    const hexes = css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(hexes.sort()).toEqual([LIGHT.ink.strong, LIGHT.surface.canvas].sort());
  });
});
