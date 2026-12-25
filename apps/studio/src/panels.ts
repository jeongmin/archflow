/**
 * Tiny store dedicated to panel collapse state: what 04-architecture §3.1 assigns to `uiStore`.
 *
 * Before, it was scattered across 3 App local states (`usePersistentToggle` × palette/inspector/source),
 * 6 Toolbar props and 3 key branches. The scattering actually cost something: App's key handler needed
 * a comment like *"Alt must be checked first: swap the order and Mod+Alt+B hits the Mod+B branch first
 * and cannot toggle the inspector."* When key→panel is **data**, the trap does not exist
 * (`PANEL_SHORTCUTS` below).
 *
 * Same pattern as `canvasReadout.ts` (module-scope state + `useSyncExternalStore`). That file solves
 * "reading RF internals outside the provider", this one solves "several components reading and writing
 * the same UI state". Putting it in editorStore would rebake the document snapshot on every collapse.
 *
 * **Why it has to be a store**: §1.1 "auto-collapse the palette below 1280" requires **someone other
 * than the user to set the value**. `usePersistentToggle` exposed only `toggle()`, so nothing outside
 * could say "collapse" (and not knowing the current value, it could not get there by toggling). Now the
 * constraint is a separate layer and the visible value is **derived** (`setViewportNarrow`).
 *
 * The source panel **width** (§1.1 "drag resize 28~60%, kept in localStorage") lives here too (#87).
 * Unlike collapsing it has no constraint to derive, so it is kept apart: see the "source panel width"
 * section at the bottom.
 */

import { normalizeKey } from "./keys.js";

/**
 * The four columns that take width. The diagnostics panel is here too: structurally it is a panel (a
 * sibling column of the inspector, fixed 320px), and the §1.1 narrow-width warning names "inspector
 * (304) + diagnostics (320)" as accomplices of the squeeze. Left outside, one of the four
 * width-takers would remain somewhere that does not know how to collapse.
 */
export type PanelName = "palette" | "inspector" | "source" | "diagnostics";

export type PanelState = Readonly<Record<PanelName, boolean>>;

/**
 * localStorage keys: the existing keys are reused so saved settings carry over.
 *
 * **Opt-in per panel** (not a total Record). It was first a Record covering everything, but then adding
 * the diagnostics panel would force along persistence that §1.6 does not ask for. The 03-ux appendix
 * treats persistence as a **property per item** (selection = session, panel width = localStorage).
 * A panel without a key is session only.
 */
const STORAGE_KEYS: Partial<Readonly<Record<PanelName, string>>> = {
  palette: "af.paletteOpen",
  inspector: "af.inspectorOpen",
  source: "af.sourceOpen",
  // diagnostics: session only. Diagnostics are the problems you are looking at now, not a preference (§1.6).
};

/** §1.1: the palette and inspector start open, the source panel and diagnostics closed. */
const DEFAULTS: PanelState = { palette: true, inspector: true, source: false, diagnostics: false };

/**
 * `Mod+<key>` → panel. An **exact-match lookup**, so there is no branch order trap (§1.1, §2.1).
 * The `alt+` prefix makes the combination a different key: `b` and `alt+b` cannot shadow each other.
 */
const PANEL_SHORTCUTS: Readonly<Record<string, PanelName>> = {
  b: "palette",
  "alt+b": "inspector",
  "\\": "source",
};

/**
 * Is the pressed key a panel toggle? Checking `Mod` is the caller's job (same gate as other global
 * shortcuts). `code` is the layout-independent fallback (`normalizeKey` in [[keys]]).
 */
export function panelForShortcut(key: string, alt: boolean, code = ""): PanelName | null {
  const combo = `${alt ? "alt+" : ""}${normalizeKey(key, code)}`;
  // `hasOwn` is needed: a plain object literal lookup resolves inherited members too, so
  // `panelForShortcut("constructor")` returns `Object` (a hole opened by switching to a table lookup).
  return Object.hasOwn(PANEL_SHORTCUTS, combo) ? PANEL_SHORTCUTS[combo]! : null;
}

function read(name: PanelName): boolean {
  const key = STORAGE_KEYS[name];
  if (key === undefined) return DEFAULTS[name]; // session-only panel
  try {
    const raw = globalThis.localStorage?.getItem(key);
    // Only `"1"`/`"0"` are accepted: an unrecognized value (old format, corrupted) must fall back to the
    // **default**. Using only `raw === "1"` makes such values all "closed", silently closing a panel whose
    // default is open.
    if (raw === "1") return true;
    if (raw === "0") return false;
    return DEFAULTS[name];
  } catch {
    // Safari private mode and the like throw on access itself: carry on quietly with the defaults.
    return DEFAULTS[name];
  }
}

/**
 * When HMR swaps this module, module-scope state is reinitialized, and **session-only** values not in
 * localStorage (the diagnostics panel) silently reset (an open diagnostics panel closes every time
 * `panels.ts` is saved). It happens only in development, but this repo has a history of misdiagnosis
 * from HMR traps (the CodeMirror extension set), so the state is carried over explicitly. The
 * production bundle does not have this branch.
 */
const hot = (import.meta as { hot?: { data: Record<string, unknown> } }).hot;

/**
 * §1.1: **minimum supported resolution 1280×800. Below that the palette auto-collapses.**
 *
 * This is not a user preference but a **layout constraint**, so it does not overwrite the stored value
 * (user intent) and lives in a separate layer. The visible value is **derived** from the two:
 *
 *   visible = user intent && !(narrow && auto-collapse target && user has not overridden)
 *
 * Why derived: the earlier version collapsed only the screen with `setPanel(name, false, {persist: false})`.
 * That also behaves correctly **if the caller fires only on the threshold entry edge** (the review
 * measured it). But (a) it does not come back when widening (narrow the window briefly and widen it,
 * and a palette the user never closed stays gone), and (b) correctness hangs on an implementation
 * detail, **the caller's edge guard**. It breaks silently if someone later writes an ordinary resize
 * listener. Deriving makes the store **enforce** the property.
 */
const AUTO_COLLAPSE: ReadonlySet<PanelName> = new Set(["palette"]);

/** The minimum supported width in §1.1. **Below** this is "narrow". */
export const MIN_SUPPORTED_WIDTH = 1280;

interface Internal {
  /** User intent: the side that stays in localStorage (only panels with a key). */
  intent: PanelState;
  /** Whether the viewport is now below the minimum supported width. Session only. */
  narrow: boolean;
  /** Panels the user opened or closed at narrow width: the user outranks the constraint. Session only. */
  override: Readonly<Record<PanelName, boolean>>;
}

const NO_OVERRIDE: Internal["override"] = {
  palette: false,
  inspector: false,
  source: false,
  diagnostics: false,
};

let internal: Internal = (hot?.data.panels as Internal | undefined) ?? {
  intent: {
    palette: read("palette"),
    inspector: read("inspector"),
    source: read("source"),
    diagnostics: read("diagnostics"),
  },
  narrow: false,
  override: NO_OVERRIDE,
};

function derive(st: Internal): PanelState {
  const of = (name: PanelName): boolean =>
    st.intent[name] && !(st.narrow && AUTO_COLLAPSE.has(name) && !st.override[name]);
  return {
    palette: of("palette"),
    inspector: of("inspector"),
    source: of("source"),
    diagnostics: of("diagnostics"),
  };
}

let effective: PanelState = derive(internal);

const listeners = new Set<() => void>();

export function subscribePanels(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * `useSyncExternalStore` contract: if the value did not change, return the **same reference**
 * (otherwise it resubscribes on every render and warns). So `commit` below produces a new object only
 * when the derived value actually changed.
 */
export function getPanels(): PanelState {
  return effective;
}

/** Changes internal state; new reference + notification **only when the visible value differs**. */
function commit(next: Internal): void {
  internal = next;
  if (hot !== undefined) hot.data.panels = internal;
  const nextEffective = derive(next);
  const same = (Object.keys(nextEffective) as PanelName[]).every((k) => nextEffective[k] === effective[k]);
  if (same) return;
  effective = nextEffective;
  for (const l of listeners) l();
}

/**
 * User action. Flips based on the **visible value**, and at narrow width records that the constraint
 * was overridden: otherwise the toolbar button seems to do nothing at narrow width (the derived value
 * gets pushed down by the constraint again).
 */
export function setPanel(name: PanelName, open: boolean): void {
  if (effective[name] === open && internal.intent[name] === open) return;
  const key = STORAGE_KEYS[name];
  if (key !== undefined) {
    try {
      globalThis.localStorage?.setItem(key, open ? "1" : "0");
    } catch {
      // Ignore save failures: it works for this session and reverts to the default next session.
    }
  }
  commit({
    ...internal,
    intent: { ...internal.intent, [name]: open },
    override: internal.narrow ? { ...internal.override, [name]: true } : internal.override,
  });
}

/**
 * Reports whether the viewport is below the minimum supported width (§1.1). **Does not write user
 * settings**: briefly narrowing the window must not erase the stored preference.
 *
 * Narrowing clears the override: the constraint must apply again on each entry (if a previous override
 * became a permanent exemption, it would never be pushed down again at that window size). Setting the
 * same value is a no-op, so a burst of resizes adds no rerenders.
 */
export function setViewportNarrow(narrow: boolean): void {
  if (internal.narrow === narrow) return;
  commit({ ...internal, narrow, override: narrow ? NO_OVERRIDE : internal.override });
}

export function togglePanel(name: PanelName): void {
  setPanel(name, !effective[name]);
}

/**
 * Opens or closes a panel **explicitly** (not a toggle).
 *
 * Used to open the inspector right after grouping so the label can be edited immediately (#59), a
 * substitute for the spec's "enter inline label editing at once". It does nothing if already open, so
 * a toggle cannot replace it.
 */
export function setPanelOpen(name: PanelName, open: boolean): void {
  if (effective[name] === open) return;
  setPanel(name, open);
}

// ── source panel width (§1.1, #87) ─────────────────────────────────────

/**
 * §1.1: the source panel is **40% of the canvas area by default, 28~60% by dragging**. The value is a
 * ratio of the canvas cell (canvas + source panel) width: stored in pixels, resizing the window would
 * take it outside the spec range.
 */
export const SOURCE_FRACTION = { min: 0.28, max: 0.6, default: 0.4 } as const;

const SOURCE_FRACTION_KEY = "af.sourceFraction";

/**
 * Clamps to the range. Non-numbers (corrupted stored value, `NaN`) give the **default**: clamping to a
 * range end would let one corrupted value open the panel at 60%. Rounded at the third decimal place so
 * the stored value does not carry pixel noise.
 */
export function clampSourceFraction(f: number): number {
  if (!Number.isFinite(f)) return SOURCE_FRACTION.default;
  const clamped = Math.min(SOURCE_FRACTION.max, Math.max(SOURCE_FRACTION.min, f));
  return Math.round(clamped * 1000) / 1000;
}

/**
 * Splitter drag → new ratio. The splitter is the **left edge** of the source panel, so dragging left
 * widens it.
 *
 * Computed from the start point (not accumulated per frame). Accumulating would throw away the
 * distance dragged past the end of the range, so on the way back the splitter would move before the
 * pointer.
 */
export function sourceFractionFromDrag(args: {
  startFraction: number;
  startX: number;
  x: number;
  /** Canvas cell width (px). At 0 or less no ratio can be determined, so the starting value is kept. */
  cellWidth: number;
}): number {
  const { startFraction, startX, x, cellWidth } = args;
  if (!(cellWidth > 0)) return clampSourceFraction(startFraction);
  return clampSourceFraction(startFraction + (startX - x) / cellWidth);
}

function readSourceFraction(): number {
  try {
    const raw = globalThis.localStorage?.getItem(SOURCE_FRACTION_KEY);
    return raw == null ? SOURCE_FRACTION.default : clampSourceFraction(Number(raw));
  } catch {
    return SOURCE_FRACTION.default;
  }
}

let sourceFraction: number = (hot?.data.sourceFraction as number | undefined) ?? readSourceFraction();

/** Read with `useSyncExternalStore(subscribePanels, getSourceFraction)`: a primitive, so the same-reference contract is automatic. */
export function getSourceFraction(): number {
  return sourceFraction;
}

/**
 * Changes the width. **Turn `persist` on only when the drag ends**: writing localStorage every frame
 * means synchronous I/O that makes the drag stutter, and nobody reads the intermediate values again.
 */
export function setSourceFraction(f: number, opts: { persist?: boolean } = {}): void {
  const next = clampSourceFraction(f);
  if (opts.persist) {
    try {
      globalThis.localStorage?.setItem(SOURCE_FRACTION_KEY, String(next));
    } catch {
      // Ignore save failures: it works for this session.
    }
  }
  if (next === sourceFraction) return;
  sourceFraction = next;
  if (hot !== undefined) hot.data.sourceFraction = next;
  for (const l of listeners) l();
}
