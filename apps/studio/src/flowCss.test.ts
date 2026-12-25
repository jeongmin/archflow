/**
 * The same drift guard as the font fallback in `cssVars.test.ts`: `styles.css` cannot read `EDGE_FLOW`,
 * so its flow rules repeat the values as literals and are pinned here.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { EDGE_FLOW } from "@archflow/core";

const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "styles.css"), "utf-8");
// Line breaks and indentation are formatting, not content.
const flat = css.replace(/\s+/g, " ");

describe("the flow rules in styles.css match EDGE_FLOW", () => {
  const { name, gap, duration } = EDGE_FLOW;

  it("keyframes travel one gap and are what make the dots visible", () => {
    expect(flat).toContain(
      `@keyframes ${name} { from { stroke-dashoffset: ${gap}; opacity: 1; } to { stroke-dashoffset: 0; opacity: 1; } }`,
    );
  });

  it("the overlay class runs them for one period, endlessly", () => {
    expect(flat).toContain(`.${name} { animation: ${name} ${duration} linear infinite; }`);
  });

  it("print and reduced motion turn the animation off, after the rule they override", () => {
    const off = `@media print, (prefers-reduced-motion: reduce) { .${name} { animation: none; } }`;
    expect(flat).toContain(off);
    expect(flat.indexOf(off)).toBeGreaterThan(flat.indexOf(`animation: ${name} ${duration}`));
  });
});
