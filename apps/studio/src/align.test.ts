/**
 * Alignment shortcut table: §6:723. Blocks the same three traps as the table lookup in `panels.ts`.
 */
import { describe, expect, it } from "vitest";
import { alignForShortcut } from "./align.js";

describe("alignForShortcut", () => {
  it("six alignments + two distributions", () => {
    expect(alignForShortcut("a", false)).toBe("left");
    expect(alignForShortcut("h", false)).toBe("hcenter");
    expect(alignForShortcut("d", false)).toBe("right");
    expect(alignForShortcut("w", false)).toBe("top");
    expect(alignForShortcut("v", false)).toBe("vcenter");
    expect(alignForShortcut("s", false)).toBe("bottom");
    expect(alignForShortcut("h", true)).toBe("distributeH");
    expect(alignForShortcut("v", true)).toBe("distributeV");
  });

  it("maps **macOS Alt special characters** back to physical keys: Alt+A arrives as `å`", () => {
    expect(alignForShortcut("å", false, "KeyA")).toBe("left");
    expect(alignForShortcut("˙", false, "KeyH")).toBe("hcenter");
    expect(alignForShortcut("˙", true, "KeyH")).toBe("distributeH");
    expect(alignForShortcut("∑", false, "KeyW")).toBe("top");
  });

  it("works when a Hangul jamo arrives under Korean input", () => {
    expect(alignForShortcut("ㅁ", false, "KeyA")).toBe("left");
  });

  it("Shift **splits** the combination: written as branches, this is where it would go wrong", () => {
    // shift+h is distributeH, not hcenter.
    expect(alignForShortcut("h", true)).not.toBe("hcenter");
  });

  it("a key not in the table gives null", () => {
    expect(alignForShortcut("q", false)).toBeNull();
    expect(alignForShortcut("a", true)).toBeNull(); // There is no shift+a
  });

  it("**does not resolve inherited members**: the hole `panels.ts` closed", () => {
    expect(alignForShortcut("constructor", false)).toBeNull();
    expect(alignForShortcut("toString", false)).toBeNull();
  });
});
