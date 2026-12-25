/**
 * Multi-highlight line calculation: pins down two traps.
 *
 * (1) without sorting CodeMirror throws, (2) a container span wraps descendants, stacking the same line
 * twice. In the editor both are either quiet (2) or a runtime throw (1), so a unit test is the only way
 * to block them: this repo has no React render test infrastructure (`environment: "node"`).
 */
import { describe, expect, it } from "vitest";
import { highlightLines, scrollAnchor, type LineIndex } from "./sourceHighlight.js";

/** Fake document with every line 10 long (newline included): offset n is line `floor(n/10)+1`. */
const doc = (lines: number): LineIndex => ({
  length: lines * 10,
  lineAt: (o) => Math.min(lines, Math.floor(Math.max(0, o) / 10) + 1),
});

describe("highlightLines", () => {
  it("merges lines of several spans and returns them **ascending**, even for reversed input", () => {
    // Selection order is the order the user picked, unrelated to source order.
    expect(highlightLines([{ start: 40, end: 50 }, { start: 0, end: 10 }], doc(10))).toEqual([1, 5]);
  });

  it("gives **one per line** even when a container wraps descendants: decorations do not stack", () => {
    const container = { start: 0, end: 40 }; // Lines 1~4
    const child = { start: 10, end: 30 }; // Lines 2~3
    expect(highlightLines([container, child], doc(10))).toEqual([1, 2, 3, 4]);
  });

  it("`end` is exclusive, so steps back one character and does not bleed into the next sibling", () => {
    // 0~19 are lines 1 and 2. Without stepping back, line 3 would be painted too.
    expect(highlightLines([{ start: 0, end: 20 }], doc(10))).toEqual([1, 2]);
  });

  it("clamps offsets outside the document", () => {
    expect(highlightLines([{ start: -5, end: 9999 }], doc(3))).toEqual([1, 2, 3]);
  });

  it("paints the one line even for a zero-width span", () => {
    expect(highlightLines([{ start: 25, end: 25 }], doc(10))).toEqual([3]);
  });

  it("empty input gives an empty array", () => {
    expect(highlightLines([], doc(10))).toEqual([]);
  });
});

describe("scrollAnchor: §2.2 'scroll to the first item only'", () => {
  it("is **the earliest span in the source**, not in selection order", () => {
    expect(scrollAnchor([{ start: 90, end: 95 }, { start: 10, end: 15 }])).toEqual({ start: 10, end: 15 });
  });

  it("empty selection is null", () => {
    expect(scrollAnchor([])).toBeNull();
  });
});
