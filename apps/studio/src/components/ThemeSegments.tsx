import { useSyncExternalStore } from "react";
import type { ThemeName } from "@archflow/core";
import { effectiveTheme, getTheme, setTheme, subscribeTheme } from "../theme.js";
import { seg, segRadius } from "./inspectorShell.js";

/** §1.2 theme items. Labels are short words, in the same style as the toolbar's `Dim` and `Collapse/expand`. */
const THEME_SEGMENTS: readonly { name: ThemeName; label: string; hint: string }[] = [
  { name: "light", label: "Light", hint: "Light theme" },
  { name: "dark", label: "Dark", hint: "Dark theme" },
  { name: "system", label: "System", hint: "Follow the OS setting" },
];

/**
 * Theme switch (§1.2), shared by the status bar and the settings gear.
 *
 * **It stays in the status bar even with the gear.** It started as a dropdown, then became a segment
 * control after user feedback that toggling took two clicks. Moving it into the gear only would
 * bring those two clicks back.
 *
 * Cutting it to two cells (`light mode`/`dark mode`) keeps the clicks the same but loses `System`,
 * which §1.2 requires: following the OS is the default, so that slot cannot be removed.
 *
 * `aria-pressed` reads out the current state. The segment only shows the active item visually, and a
 * screen reader cannot see the color.
 */
export function ThemeSegments() {
  const name = useSyncExternalStore(subscribeTheme, getTheme);
  return (
    <span
      role="group"
      aria-label="Theme"
      title={`Theme (drawing in ${effectiveTheme()} now)`}
      style={{ display: "inline-flex" }}
    >
      {THEME_SEGMENTS.map((item, i) => (
        <button
          key={item.name}
          type="button"
          aria-pressed={item.name === name}
          title={item.hint}
          onClick={() => setTheme(item.name)}
          style={{ ...seg(item.name === name, true), ...segRadius(i, THEME_SEGMENTS.length) }}
        >
          {item.label}
        </button>
      ))}
    </span>
  );
}
