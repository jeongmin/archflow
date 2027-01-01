/**
 * `minimalChange` contract: applying it yields exactly `b`, and a single edit points only at that
 * spot.
 *
 * This function must be accurate for CodeMirror to map the caret by itself. Going back to full
 * replacement rewinds the caret to position 0, and the code that restored it by absolute offset
 * crashed the app on CRLF documents.
 */
import { describe, expect, it } from "vitest";
import { minimalChange } from "./minimalChange.js";

/** The result of applying the change to the string. */
const apply = (a: string, c: ReturnType<typeof minimalChange>) =>
  c === null ? a : a.slice(0, c.from) + c.insert + a.slice(c.to);

describe("minimalChange", () => {
  it("returns null when identical", () => {
    expect(minimalChange("abc", "abc")).toBeNull();
    expect(minimalChange("", "")).toBeNull();
  });

  it("a single substitution points only at that spot", () => {
    const a = "version: 1\nlabel: encoder\nvariant: service\n";
    const b = "version: 1\nlabel: FFMPEG\nvariant: service\n";
    const c = minimalChange(a, b)!;
    expect(a.slice(c.from, c.to)).toBe("encoder");
    expect(c.insert).toBe("FFMPEG");
    expect(apply(a, c)).toBe(b);
  });

  it("insertions and deletions also yield the minimal range", () => {
    const ins = minimalChange("ab", "aXb")!;
    expect(ins).toEqual({ from: 1, to: 1, insert: "X" });
    const del = minimalChange("aXb", "ab")!;
    expect(del).toEqual({ from: 1, to: 2, insert: "" });
  });

  it("degrades to full replacement when both ends differ, which is the right answer", () => {
    const c = minimalChange("abc", "xyz")!;
    expect(c).toEqual({ from: 0, to: 3, insert: "xyz" });
  });

  it("matches b even with repeated characters (input where boundary search easily goes wrong)", () => {
    const pairs: ReadonlyArray<readonly [string, string]> = [
      ["aaaa", "aaa"],
      ["aaa", "aaaa"],
      ["abab", "abb"],
      ["", "abc"],
      ["abc", ""],
      ["\n\n\n", "\n\n"],
    ];
    for (const [a, b] of pairs) {
      const c = minimalChange(a, b);
      expect(apply(a, c), `${JSON.stringify(a)} → ${JSON.stringify(b)}`).toBe(b);
    }
  });

  it("matches b even when every line differs, as with CRLF ↔ LF", () => {
    const lf = "a\nb\nc\n";
    const crlf = "a\r\nb\r\nc\r\n";
    expect(apply(lf, minimalChange(lf, crlf))).toBe(crlf);
    expect(apply(crlf, minimalChange(crlf, lf))).toBe(lf);
  });

  it("300 random inputs: applying always yields b and the range is valid", () => {
    let seed = 12345;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n);
    const gen = () => Array.from({ length: rnd(12) }, () => "ab\n".charAt(rnd(3))).join("");
    for (let i = 0; i < 300; i++) {
      const a = gen();
      const b = gen();
      const c = minimalChange(a, b);
      if (c !== null) {
        expect(c.from).toBeGreaterThanOrEqual(0);
        expect(c.to).toBeGreaterThanOrEqual(c.from);
        expect(c.to).toBeLessThanOrEqual(a.length);
      }
      expect(apply(a, c), `${JSON.stringify(a)} → ${JSON.stringify(b)}`).toBe(b);
    }
  });
});
