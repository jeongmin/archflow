/**
 * User settings: 03-ux §1.2 settings gear. Grid snap, autosave, camera sync.
 *
 * Same shape as `theme.ts`: module-scope store + `useSyncExternalStore` + localStorage. The gear,
 * status bar, canvas and waypoint handles all read it with no common ancestor context, and it is state
 * of the **person**, not the document, so it does not make anything dirty. Theme is not merged here
 * because it alone has to lay down CSS variables before the first render.
 */

/** The spacings listed in §4.1 are 1/4/8/16. 1px equals "off" since positions are always integers, so on/off replaces it. */
export const SNAP_STEPS = [4, 8, 16] as const;
export type SnapStep = (typeof SNAP_STEPS)[number];

export interface Settings {
  /** Grid snap (§4.1). Turning it off does not forget the spacing: turning it back on from the status bar must restore it. */
  snap: boolean;
  snapStep: SnapStep;
  /** Autosave (§7.2, R31): off by default. */
  autoSave: boolean;
  /** Moves the camera to follow the source cursor (§2.2): off by default. The canvas churns while you skim the text. */
  cameraSync: boolean;
}

export const DEFAULT_SETTINGS: Settings = { snap: true, snapStep: 8, autoSave: false, cameraSync: false };

const KEY = "af.settings";

/** Stored value → settings. Each item is checked separately: one corrupted item does not discard the other preferences. */
export function parseSettings(raw: string | null): Settings {
  let v: unknown;
  try {
    v = raw === null ? null : JSON.parse(raw);
  } catch {
    v = null;
  }
  const o = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>;
  const bool = (key: "snap" | "autoSave" | "cameraSync"): boolean => {
    const x = o[key];
    return typeof x === "boolean" ? x : DEFAULT_SETTINGS[key];
  };
  return {
    snap: bool("snap"),
    snapStep: SNAP_STEPS.find((s) => s === o["snapStep"]) ?? DEFAULT_SETTINGS.snapStep,
    autoSave: bool("autoSave"),
    cameraSync: bool("cameraSync"),
  };
}

function read(): Settings {
  try {
    return parseSettings(globalThis.localStorage?.getItem(KEY) ?? null);
  } catch {
    return DEFAULT_SETTINGS; // throws in private browsing mode or with blocking settings
  }
}

let current: Settings = read();
const listeners = new Set<() => void>();

export function getSettings(): Settings {
  return current;
}

export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setSettings(patch: Partial<Settings>): void {
  const next = { ...current, ...patch };
  if ((Object.keys(next) as (keyof Settings)[]).every((k) => next[k] === current[k])) return;
  current = next;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(next));
  } catch {
    // If saving fails, it applies to this session only.
  }
  for (const l of listeners) l();
}

/** Grid spacing to use now (flow px). 1 when off: only integer rounding remains (§10.2). */
export function gridStep(s: Settings = current): number {
  return s.snap ? s.snapStep : 1;
}
