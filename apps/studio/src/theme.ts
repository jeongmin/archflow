/**
 * App theme state: 03-ux §1.2 `settings gear | theme (light/dark/system)`.
 *
 * ## Follows the same convention as `panels.ts`
 *
 * Module-scope store + `useSyncExternalStore`. It has to be read from anywhere in the React tree
 * (status bar, settings gear), and those two have no common ancestor context. `getSnapshot` must return
 * the **same reference** if the value did not change (contract), so it is rebaked only on change.
 *
 * ## Kept in localStorage
 *
 * Theme is personal preference and users must not have to choose it again every session. It is **user**
 * state, not document state, so it does not make dirty (same approach §10.1 takes for view state).
 */
import { installCssVars, resolveTheme } from "./cssVars.js";
import type { ThemeName } from "@archflow/core";

const KEY = "af.theme";
const NAMES: readonly ThemeName[] = ["light", "dark", "system"];

let current: ThemeName = "system";
const listeners = new Set<() => void>();

/** Reads the stored value. `system` if missing or broken: following the OS is least surprising. */
export function loadTheme(): ThemeName {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw !== null && (NAMES as readonly string[]).includes(raw)) current = raw as ThemeName;
  } catch {
    // throws in private browsing mode or with blocking settings. Fall back to the default.
  }
  return current;
}

export function getTheme(): ThemeName {
  return current;
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Applies, saves and notifies the chosen theme. */
export function setTheme(name: ThemeName): void {
  if (name === current) return;
  current = name;
  installCssVars(name);
  try {
    localStorage.setItem(KEY, name);
  } catch {
    // If saving fails it applies to this session only: no reason to block the feature.
  }
  for (const l of listeners) l();
}

/**
 * When the OS setting changes, follow only when on `system`.
 *
 * The listener is **always** attached: since one can switch to `system` later, branching inside is one
 * less piece of state than re-registering then. A single listener that lives as long as the app.
 */
export function watchSystemTheme(): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  const onChange = (): void => {
    if (current !== "system") return;
    installCssVars("system");
    for (const l of listeners) l();
  };
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/** What is actually being drawn now: `system` resolved. Used by the status bar display. */
export function effectiveTheme(): Exclude<ThemeName, "system"> {
  return resolveTheme(current);
}
