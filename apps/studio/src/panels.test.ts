/**
 * Panel store contract: 04-architecture §3.1.
 *
 * What it nails down in particular: (a) shortcuts are an **exact-match lookup**, so `Mod+B` and
 * `Mod+Alt+B` cannot shadow each other (before, it depended on branch order, and the trap was left in
 * a comment), (b) a panel can be collapsed from outside with `set` (required by §1.1 auto-collapse;
 * impossible with `toggle()` alone), (c) the same-reference contract of `useSyncExternalStore`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clampSourceFraction,
  getPanels,
  getSourceFraction,
  panelForShortcut,
  setPanel,
  setSourceFraction,
  setViewportNarrow,
  SOURCE_FRACTION,
  sourceFractionFromDrag,
  subscribePanels,
  togglePanel,
} from "./panels.js";

/** Isolation between tests: reset module state to the defaults. */
beforeEach(() => {
  setPanel("palette", true);
  setPanel("inspector", true);
  setPanel("source", false);
  setPanel("diagnostics", false);
  setViewportNarrow(false);
});

describe("panelForShortcut", () => {
  it("Mod+B and Mod+Alt+B do not shadow each other", () => {
    expect(panelForShortcut("b", false)).toBe("palette");
    expect(panelForShortcut("b", true)).toBe("inspector");
  });

  it("uppercase input (Shift, CapsLock) gives the same panel", () => {
    expect(panelForShortcut("B", false)).toBe("palette");
    expect(panelForShortcut("B", true)).toBe("inspector");
  });

  it("Mod+\\ is the source panel: lowercasing leaves the backslash as is", () => {
    expect(panelForShortcut("\\", false)).toBe("source");
  });

  // With a Korean input source on, the physical backslash key arrives as `₩` (macOS 2-set); left as is,
  // `Mod+\` dies silently. `e.code` is the physical key, independent of layout and input source.
  it("works with a Korean input source too: e.code fallback", () => {
    expect(panelForShortcut("₩", false, "Backslash")).toBe("source");
    expect(panelForShortcut("ㅂ", false, "KeyB")).toBe("palette");
    expect(panelForShortcut("ㅂ", true, "KeyB")).toBe("inspector");
  });

  it("works from key alone without code (synthetic events)", () => {
    expect(panelForShortcut("b", false)).toBe("palette");
    expect(panelForShortcut("\\", false)).toBe("source");
  });

  it("the code fallback does not turn other keys into panels", () => {
    expect(panelForShortcut("ㅅ", false, "KeyT")).toBeNull();
    expect(panelForShortcut("Dead", false, "KeyQ")).toBeNull();
  });

  // A hole opened by switching to a table lookup: a plain object literal resolves **inherited members** too.
  it("does not interpret Object.prototype members as panels", () => {
    for (const key of ["constructor", "__proto__", "toString", "valueOf", "hasOwnProperty"]) {
      expect(panelForShortcut(key, false), key).toBeNull();
      expect(panelForShortcut(key, true), key).toBeNull();
    }
  });

  it("null when not a panel shortcut, so other global shortcuts are not swallowed", () => {
    for (const key of ["s", "z", "k", "f", "d"]) {
      expect(panelForShortcut(key, false), key).toBeNull();
      expect(panelForShortcut(key, true), key).toBeNull();
    }
    // `Mod+Alt+\` is no longer a panel shortcut: an **intended behavior change**. The previous version
    // checked `e.key === "\\"` without looking at altKey, so Mod+Alt+\ toggled the source panel too. But
    // AltGr on Windows sets ctrlKey+altKey together, so on layouts where backslash is AltGr (German,
    // Nordic, Polish, Czech, Turkish, Brazilian ABNT2), **just typing a backslash toggled the source
    // panel**.
    expect(panelForShortcut("\\", true)).toBeNull();
  });
});

describe("panel state", () => {
  it("toggle flips the value", () => {
    expect(getPanels().palette).toBe(true);
    togglePanel("palette");
    expect(getPanels().palette).toBe(false);
    togglePanel("palette");
    expect(getPanels().palette).toBe(true);
  });

  // §1.1 "auto-collapse the palette below 1280" requires someone other than the user to set the value.
  // With only `toggle()`, a caller that did not know the current value could not say "collapse".
  it("a value can be **set** from outside, idempotently", () => {
    setPanel("palette", false);
    expect(getPanels().palette).toBe(false);
    setPanel("palette", false); // set the same value again
    expect(getPanels().palette).toBe(false);
    setPanel("palette", true);
    expect(getPanels().palette).toBe(true);
  });

  it("changing one panel leaves the others alone", () => {
    setPanel("source", true);
    expect(getPanels()).toEqual({ palette: true, inspector: true, source: true, diagnostics: false });
  });

  it("useSyncExternalStore contract: **same reference** when nothing changed", () => {
    const before = getPanels();
    setPanel("palette", true); // already true: must be a no-op
    expect(getPanels()).toBe(before);
    togglePanel("palette");
    expect(getPanels()).not.toBe(before);
  });

  it("notifies subscribers only on change", () => {
    const listener = vi.fn();
    const unsubscribe = subscribePanels(listener);
    setPanel("source", true);
    expect(listener).toHaveBeenCalledTimes(1);
    setPanel("source", true); // same value → no notification
    expect(listener).toHaveBeenCalledTimes(1);
    togglePanel("source");
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    togglePanel("source");
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

/**
 * The persistence layer is verified **only with an injected fake storage**.
 *
 * At first this asserted `globalThis.localStorage?.getItem(k) ?? "1"`, but the studio test environment
 * is `environment: "node"`, with no `localStorage` at all: the optional chain yields undefined and
 * `?? "1"` covers it, so **both assertions collapsed to `"1" === "1"`**. The test passed even with the
 * whole `persist` branch deleted (the review proved it with 3 mutants). The core contract of #36 had
 * no coverage.
 *
 * `panels.ts` reads stored values at module load, so the stub has to be set up first and then
 * **imported dynamically** to cover the initialization path too.
 */
/**
 * §1.1 auto-collapse: all four transitions are pinned down. This is why the derived model is used:
 * the earlier version (`setPanel(..., {persist:false})`) also behaved correctly **if the caller fired
 * only on the entry edge**, but (a) it did not come back when the window widened and (b) correctness
 * hung on the caller's edge guard.
 */
describe("auto-collapse at narrow width (§1.1)", () => {
  it("the palette collapses when narrowing and comes back when widening", () => {
    expect(getPanels().palette).toBe(true);
    setViewportNarrow(true);
    expect(getPanels().palette).toBe(false);
    setViewportNarrow(false);
    expect(getPanels().palette, "returns to what the user chose once the constraint is gone").toBe(true);
  });

  it("only the palette auto-collapses: the spec prescribes nothing else", () => {
    setPanel("source", true);
    setViewportNarrow(true);
    expect(getPanels().inspector).toBe(true);
    expect(getPanels().source).toBe(true);
  });

  it("opens when the user opens it at narrow width: the user outranks the constraint", () => {
    setViewportNarrow(true);
    expect(getPanels().palette).toBe(false);
    togglePanel("palette");
    expect(getPanels().palette).toBe(true);
  });

  // This is where the earlier version depended on caller discipline: the store now enforces it.
  it("once the user opens it, no number of resizes collapses it again", () => {
    setViewportNarrow(true);
    togglePanel("palette");
    for (let i = 0; i < 5; i++) setViewportNarrow(true); // mimics an ordinary resize listener
    expect(getPanels().palette).toBe(true);
  });

  it("also respects a close by the user at narrow width", () => {
    setViewportNarrow(true);
    togglePanel("palette"); // open
    togglePanel("palette"); // close again
    expect(getPanels().palette).toBe(false);
    setViewportNarrow(false);
    expect(getPanels().palette, "stays closed when widened because the user closed it").toBe(false);
  });

  it("entering narrow width **again** reapplies the constraint", () => {
    setViewportNarrow(true);
    togglePanel("palette"); // overridden this time
    setViewportNarrow(false); // widened
    expect(getPanels().palette).toBe(true);
    setViewportNarrow(true); // narrowed again → last time's exemption expired
    expect(getPanels().palette).toBe(false);
  });

  it("setting the same value makes no notification: repeated resizes add no rerenders", () => {
    const listener = vi.fn();
    const un = subscribePanels(listener);
    setViewportNarrow(true);
    expect(listener).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 10; i++) setViewportNarrow(true);
    expect(listener).toHaveBeenCalledTimes(1);
    un();
  });
});

describe("localStorage persistence (injected fake storage)", () => {
  interface Fake {
    store: Map<string, string>;
    getItem(k: string): string | null;
    setItem(k: string, v: string): void;
    throwOnGet?: boolean;
    throwOnSet?: boolean;
  }

  function makeFake(initial: Record<string, string> = {}): Fake {
    const store = new Map(Object.entries(initial));
    return {
      store,
      getItem(k) {
        if (this.throwOnGet === true) throw new Error("SecurityError");
        return store.get(k) ?? null;
      },
      setItem(k, v) {
        if (this.throwOnSet === true) throw new Error("QuotaExceededError");
        store.set(k, v);
      },
    };
  }

  /** Set up the stub, then load the module afresh, to cover the initial read too. */
  async function freshPanels(fake: Fake) {
    vi.resetModules();
    vi.stubGlobal("localStorage", fake);
    return await import("./panels.js");
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("reads stored values to build the initial state", async () => {
    const fake = makeFake({ "af.paletteOpen": "0", "af.sourceOpen": "1" });
    const m = await freshPanels(fake);
    // the stored value if present, else the default (inspector has none → true)
    expect(m.getPanels()).toEqual({ palette: false, inspector: true, source: true, diagnostics: false });
  });

  it("toggling saves the value", async () => {
    const fake = makeFake();
    const m = await freshPanels(fake);
    m.togglePanel("source"); // false → true
    expect(fake.store.get("af.sourceOpen")).toBe("1");
    m.togglePanel("source");
    expect(fake.store.get("af.sourceOpen")).toBe("0");
  });

  // §1.1 auto-collapse is a **layout constraint**, so it does not write the stored user preference.
  it("narrow-width auto-collapse does not touch the stored value", async () => {
    const fake = makeFake({ "af.paletteOpen": "1" }); // user intent = open
    const m = await freshPanels(fake);
    expect(m.getPanels().palette).toBe(true);

    m.setViewportNarrow(true);
    expect(m.getPanels().palette).toBe(false); // the screen collapsed it
    expect(fake.store.get("af.paletteOpen")).toBe("1"); // **the stored value is unchanged**

    // so the next session (wide screen) starts open, as the user intended
    const m2 = await freshPanels(fake);
    expect(m2.getPanels().palette).toBe(true);
  });

  it("user actions are saved", async () => {
    const fake = makeFake({ "af.paletteOpen": "1" });
    const m = await freshPanels(fake);
    m.setPanel("palette", false); // the user closed it
    expect(fake.store.get("af.paletteOpen")).toBe("0");
  });

  it("what the user opens at narrow width is saved too and remains next session", async () => {
    const fake = makeFake({ "af.paletteOpen": "0" });
    const m = await freshPanels(fake);
    m.setViewportNarrow(true);
    m.togglePanel("palette"); // opened directly at narrow width
    expect(m.getPanels().palette).toBe(true);
    expect(fake.store.get("af.paletteOpen")).toBe("1");
  });

  it("works with defaults even when reading throws (Safari private mode)", async () => {
    const fake = makeFake();
    fake.throwOnGet = true;
    const m = await freshPanels(fake);
    expect(m.getPanels()).toEqual({ palette: true, inspector: true, source: false, diagnostics: false });
  });

  // The contract that persistence is **per-panel opt-in**: with a total Record, adding the diagnostics
  // panel would force along localStorage persistence that §1.6 does not ask for.
  it("the diagnostics panel is session only and is not saved", async () => {
    const fake = makeFake();
    const m = await freshPanels(fake);
    m.togglePanel("diagnostics");
    expect(m.getPanels().diagnostics).toBe(true);
    expect([...fake.store.keys()], "diagnostics uses no key").toEqual([]);

    // next session it starts closed again
    const m2 = await freshPanels(fake);
    expect(m2.getPanels().diagnostics).toBe(false);
  });

  // Using only `raw === "1"` makes every unrecognized value "closed", so a panel whose default is open
  // closes silently (old format, corrupted value). Only `"1"`/`"0"` are accepted; anything else is the
  // default.
  it("unrecognized stored values fall back to the default", async () => {
    const fake = makeFake({ "af.paletteOpen": "true", "af.sourceOpen": "yes", "af.inspectorOpen": "" });
    const m = await freshPanels(fake);
    // defaults: palette=true, inspector=true, source=false
    expect(m.getPanels()).toEqual({ palette: true, inspector: true, source: false, diagnostics: false });
  });

  it("keeps working for this session even when writing throws", async () => {
    const fake = makeFake();
    fake.throwOnSet = true;
    const m = await freshPanels(fake);
    expect(() => m.togglePanel("source")).not.toThrow();
    expect(m.getPanels().source).toBe(true); // the screen changes
  });
});

describe("source panel width (§1.1, #87)", () => {
  afterEach(() => setSourceFraction(SOURCE_FRACTION.default));

  it("clamps to 28~60%", () => {
    expect(clampSourceFraction(0.1)).toBe(0.28);
    expect(clampSourceFraction(0.9)).toBe(0.6);
    expect(clampSourceFraction(0.45)).toBe(0.45);
  });

  it("non-numbers give the default, not a range end: a corrupted value must not open the panel at 60%", () => {
    expect(clampSourceFraction(Number.NaN)).toBe(0.4);
    expect(clampSourceFraction(Number.POSITIVE_INFINITY)).toBe(0.4);
    expect(clampSourceFraction(Number("abc"))).toBe(0.4);
  });

  it("rounds to the third decimal place", () => {
    expect(clampSourceFraction(0.123456 + 0.3)).toBe(0.423);
  });

  it("dragging the splitter left widens it by the distance relative to the cell width", () => {
    expect(sourceFractionFromDrag({ startFraction: 0.4, startX: 600, x: 500, cellWidth: 1000 })).toBe(0.5);
    expect(sourceFractionFromDrag({ startFraction: 0.4, startX: 600, x: 700, cellWidth: 1000 })).toBe(0.3);
  });

  it("measured from the start point, so dragging past the range and back meets the pointer again", () => {
    const at = (x: number) => sourceFractionFromDrag({ startFraction: 0.4, startX: 600, x, cellWidth: 1000 });
    expect(at(100)).toBe(0.6); // sticks at the end of the range
    expect(at(550)).toBe(0.45); // coming back lands on the pointer position with no accumulated loss
  });

  it("keeps the starting value when the cell width is 0", () => {
    expect(sourceFractionFromDrag({ startFraction: 0.5, startX: 0, x: -100, cellWidth: 0 })).toBe(0.5);
  });

  it("set clamps to the range and notifies only when the value changes", () => {
    const fn = vi.fn();
    const off = subscribePanels(fn);
    setSourceFraction(0.9);
    expect(getSourceFraction()).toBe(0.6);
    expect(fn).toHaveBeenCalledTimes(1);
    setSourceFraction(0.7); // same value once clamped
    expect(fn).toHaveBeenCalledTimes(1);
    off();
  });
});
