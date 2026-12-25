/**
 * EOL detection and round trip (#32). The CodeMirror equivalence check is not here: the only
 * dependencies of `@archflow/io` are `@archflow/core` and `yaml`, and there is no reason to pull
 * codemirror into io. That check is in `apps/studio/src/store/sourceEol.test.ts`.
 */
import { describe, expect, it } from "vitest";
import { detectEol, restoreEol, toLf } from "./eol.js";

describe("detectEol", () => {
  it("a pure file gives its own EOL", () => {
    expect(detectEol("a\nb\nc")).toBe("\n");
    expect(detectEol("a\r\nb\r\nc")).toBe("\r\n");
    expect(detectEol("a\rb\rc")).toBe("\r");
  });

  it("LF (the default) when there is no terminator", () => {
    expect(detectEol("")).toBe("\n");
    expect(detectEol("only one line")).toBe("\n");
  });

  it("non-LF requires a **majority**: a tie gives LF", () => {
    // CRLF 1 vs LF 1 → no majority → LF
    expect(detectEol("a\r\nb\nc")).toBe("\n");
    // CRLF 2 vs LF 1 → majority → CRLF
    expect(detectEol("a\r\nb\r\nc\nd")).toBe("\r\n");
    // CRLF 2 vs LF 1 + CR 1 → not 2 > 2 → LF
    expect(detectEol("a\r\nb\r\nc\nd\re")).toBe("\n");
  });

  it("matches the VS Code rule (crlf > lf ? CRLF : LF) when cr is 0", () => {
    expect(detectEol("a\r\nb\nc\nd")).toBe("\n"); // 1 vs 2
    expect(detectEol("a\r\nb\r\nc\nd")).toBe("\r\n"); // 2 vs 1
  });

  it("counts the trailing terminator too", () => {
    expect(detectEol("a\r\n")).toBe("\r\n");
  });
});

describe("toLf", () => {
  it("folds all terminators into LF", () => {
    expect(toLf("a\r\nb\rc\nd")).toBe("a\nb\nc\nd");
  });

  it("is idempotent", () => {
    const once = toLf("a\r\nb\r\nc");
    expect(toLf(once)).toBe(once);
  });

  it("returns the same reference when there is no CR (no cost on the common path)", () => {
    const s = "a\nb\nc";
    expect(toLf(s)).toBe(s);
  });
});

describe("restoreEol: P6 byte preservation", () => {
  // This table is all of P6: opening and saving a pure file must give the same bytes.
  const PURE = [
    ["LF", "version: 1\nnodes:\n  - id: a\n"],
    ["CRLF", "version: 1\r\nnodes:\r\n  - id: a\r\n"],
    ["CR-only", "version: 1\rnodes:\r  - id: a\r"],
    ["no trailing newline (CRLF)", "version: 1\r\nnodes:\r\n  - id: a"],
    ["single line", "version: 1"],
    ["empty string", ""],
  ] as const;

  for (const [name, raw] of PURE) {
    it(`round trip is byte-identical: ${name}`, () => {
      expect(restoreEol(toLf(raw), detectEol(raw))).toBe(raw);
    });
  }

  it("a BOM does not affect offsets or the round trip (it is just one leading character)", () => {
    const raw = "﻿version: 1\r\nnodes:\r\n";
    expect(restoreEol(toLf(raw), detectEol(raw))).toBe(raw);
  });

  it("leaves the source as is when eol is LF", () => {
    const s = "a\nb";
    expect(restoreEol(s, "\n")).toBe(s);
  });

  // The only intended P6 exception: a mixed file is **healed** to the dominant EOL.
  it("heals a mixed file to the dominant EOL (intended exception)", () => {
    const mixed = "a\r\nb\r\nc\nd\r\n"; // CRLF 3 vs LF 1 → dominant CRLF
    expect(detectEol(mixed)).toBe("\r\n");
    const healed = restoreEol(toLf(mixed), "\r\n");
    expect(healed).not.toBe(mixed);
    expect(healed).toBe("a\r\nb\r\nc\r\nd\r\n");
    // Healing is idempotent: saving twice changes nothing further
    expect(restoreEol(toLf(healed), detectEol(healed))).toBe(healed);
  });
});
