/**
 * `normalizeKey`: do bare-key shortcuts **survive the input source**?
 *
 * `panels.test.ts` already exercises this function through `panelForShortcut`, but there are now two
 * callers: panel toggles (`Mod+B`, `Mod+\`) and the connect tool (`E`, §8.1). The latter lives inside
 * a component and has no unit test, so **its key is pinned directly here**: with a Korean source,
 * `E` arrives as `ㄷ`.
 */
import { describe, expect, it } from "vitest";
import { modKeyBelongsToEditor, normalizeKey } from "./keys.js";

describe("normalizeKey", () => {
  it("Latin letters and backslash pass through (lowercased)", () => {
    expect(normalizeKey("E", "KeyE")).toBe("e");
    expect(normalizeKey("b", "KeyB")).toBe("b");
    expect(normalizeKey("\\", "Backslash")).toBe("\\");
  });

  it("Korean input source: jamo are mapped back to the physical key", () => {
    expect(normalizeKey("ㄷ", "KeyE")).toBe("e"); // connect tool (§8.1)
    expect(normalizeKey("ㅂ", "KeyB")).toBe("b");
    expect(normalizeKey("₩", "Backslash")).toBe("\\");
  });

  it("works from key even without code (synthetic events)", () => {
    expect(normalizeKey("e", "")).toBe("e");
    expect(normalizeKey("ㄷ", "")).toBe("ㄷ"); // with nothing to map back from, leave it as is: it matches no shortcut
  });

  it("does not invent codes that are not letter or digit", () => {
    expect(normalizeKey("Escape", "Escape")).toBe("escape");
    expect(normalizeKey("Tab", "Tab")).toBe("tab");
    expect(normalizeKey("Dead", "Quote")).toBe("dead");
  });

  /**
   * **Digits are mapped back from code** (widened in #79), because the three camera keys
   * (`Shift+1`/`2`/`0`) arrive as `!`/`@`/`)` on US layouts. The old contract mapped back letters
   * only, and this section is where that changed.
   *
   * One known cost: on layouts with a **dead key in a digit position**, such as `Dead`+`Digit1`, it is
   * also read as `1`. It is kept because (a) dead keys are usually AltGr combinations and the caller
   * already returns early on `altKey`, and (b) the camera is a session action that does not change the
   * document, so a misread costs one screen move.
   */
  it("digits map to that digit on any layout, even when `Shift+1` arrives as `!`", () => {
    expect(normalizeKey("!", "Digit1")).toBe("1"); // US
    expect(normalizeKey("&", "Digit1")).toBe("1"); // AZERTY (`&` even without modifiers)
    expect(normalizeKey("0", "Digit0")).toBe("0");
    expect(normalizeKey("1", "")).toBe("1"); // synthetic event without code
  });

  it("does **not look at** code if `e.key` is already Latin: key wins even if the physical key differs", () => {
    // Remapped layouts such as Dvorak: if physical KeyD produces `e`, the user saw `e`
    expect(normalizeKey("e", "KeyD")).toBe("e");
  });

  it("the `.` of `Mod+.` (collapse toggle, §5.2, #71) passes through as is", () => {
    // This function does not touch non-letter keys: App's `key === "."` branch relies on that.
    expect(normalizeKey(".", "Period")).toBe(".");
    // Even with a Korean source, `.` arrives as is, not as jamo (it is not a vowel or consonant slot).
    expect(normalizeKey(".", "")).toBe(".");
    // `Mod+Shift+.` is `>`, so it does not hit that branch: the unshifted-only contract.
    expect(normalizeKey(">", "Period")).toBe(">");
  });
});

describe("modKeyBelongsToEditor: yields by **key**, not by surface (#66)", () => {
  const el = (tag: string, opts: { editable?: boolean; locked?: boolean } = {}): EventTarget =>
    ({
      tagName: tag,
      isContentEditable: opts.editable === true,
      closest: (sel: string) => (opts.locked === true && sel === "[data-af-locked]" ? {} : null),
    }) as unknown as EventTarget;

  it("passes only undo, select all and group to input fields", () => {
    const input = el("INPUT");
    for (const k of ["z", "a", "g"]) expect(modKeyBelongsToEditor(input, k)).toBe(true);
  });

  it("**does not pass save through**: this is the defect #66 fixed", () => {
    // Measured: in the inspector label field, Mod+S did not reach the app and the browser's save page
    // dialog opened.
    expect(modKeyBelongsToEditor(el("INPUT"), "s")).toBe(false);
    expect(modKeyBelongsToEditor(el("DIV", { editable: true }), "s")).toBe(false);
  });

  it("panel toggles and collapse are global too", () => {
    for (const k of ["b", "\\", "."]) expect(modKeyBelongsToEditor(el("INPUT"), k)).toBe(false);
  });

  it("passes nothing when not on an editing surface", () => {
    for (const k of ["z", "a", "g", "s"]) expect(modKeyBelongsToEditor(el("DIV"), k)).toBe(false);
    for (const k of ["z", "a", "g", "s"]) expect(modKeyBelongsToEditor(el("BUTTON"), k)).toBe(false);
  });

  it("TEXTAREA and contenteditable behave like input fields", () => {
    expect(modKeyBelongsToEditor(el("TEXTAREA"), "z")).toBe(true);
    expect(modKeyBelongsToEditor(el("DIV", { editable: true }), "z")).toBe(true);
  });

  it("**does not pass z to a locked source panel**: CM is readOnly, so it would be a dead key", () => {
    expect(modKeyBelongsToEditor(el("DIV", { editable: true, locked: true }), "z")).toBe(false);
    // The lock exception applies to `z` only: text must still be selectable and copyable when read-only.
    expect(modKeyBelongsToEditor(el("DIV", { editable: true, locked: true }), "a")).toBe(true);
  });

  it("the lock is **irrelevant to input fields**: inspector inputs are never locked", () => {
    expect(modKeyBelongsToEditor(el("INPUT", { locked: true }), "z")).toBe(true);
  });

  it("does not throw on null or odd targets", () => {
    expect(modKeyBelongsToEditor(null, "z")).toBe(false);
    expect(modKeyBelongsToEditor({} as EventTarget, "z")).toBe(false);
  });
});
