/**
 * Settings gear: 03-ux §1.2. Theme, grid snap, autosave, camera sync, view shortcuts.
 *
 * The values live in the [[settings]] and [[theme]] stores; this only draws them. The status bar's snap
 * toggle and theme segments read the same stores, so the two places cannot diverge.
 */
import { useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { ACCENT, ELEVATION, INK, LINE, RADIUS, SURFACE } from "@archflow/core";
import { getSettings, setSettings, SNAP_STEPS, subscribeSettings } from "../settings.js";
import { seg, segRadius } from "./inspectorShell.js";
import { ThemeSegments } from "./ThemeSegments.js";
import { useDismissable } from "./useDismissable.js";

const row: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 16,
  padding: "8px 10px",
  fontSize: 12,
  color: INK.strong,
};

function Label({ text, hint }: { text: string; hint?: string }) {
  return (
    <span>
      {text}
      {hint !== undefined && <span style={{ display: "block", fontSize: 11, color: INK.muted }}>{hint}</span>}
    </span>
  );
}

function Toggle(props: { text: string; hint: string; checked: boolean; onChange(on: boolean): void }) {
  return (
    <label style={{ ...row, cursor: "pointer" }}>
      <Label text={props.text} hint={props.hint} />
      <input
        type="checkbox"
        role="switch"
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
        style={{ accentColor: ACCENT.base, margin: 0 }}
      />
    </label>
  );
}

export function SettingsMenu({ buttonStyle, onShowShortcuts }: { buttonStyle: CSSProperties; onShowShortcuts(): void }) {
  const s = useSyncExternalStore(subscribeSettings, getSettings);
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  const close = (): void => setAt(null);
  useDismissable(at !== null, box, close);

  const open = (): void => {
    const r = box.current!.getBoundingClientRect();
    setAt({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
  };
  const steps: { key: string; label: ReactNode; active: boolean; pick(): void }[] = [
    { key: "off", label: "Off", active: !s.snap, pick: () => setSettings({ snap: false }) },
    ...SNAP_STEPS.map((step) => ({
      key: String(step),
      label: `${step}px`,
      active: s.snap && s.snapStep === step,
      pick: () => setSettings({ snap: true, snapStep: step }),
    })),
  ];

  return (
    <span
      ref={box}
      style={{
        // The toolbar scrolls horizontally when narrow. The gear at the far end would be pushed out unnoticed,
        // so it is stuck to the right. `sticky` creates a stacking context: z must be set here so that the menu
        // opening downward floats above the canvas banner.
        position: "sticky",
        // Covers the toolbar's right padding (12px) too, or the button below shows through the gap.
        right: -12,
        margin: "0 -12px 0 0",
        padding: "0 12px 0 0",
        zIndex: 30,
        flex: "0 0 auto",
        background: SURFACE.raised,
      }}
    >
      <button
        type="button"
        style={{ ...buttonStyle, background: at !== null ? ACCENT.soft : SURFACE.panel }}
        onClick={() => (at === null ? open() : close())}
        title="Settings"
        aria-label="Settings"
        aria-haspopup="dialog"
        aria-expanded={at !== null}
      >
        ⚙
      </button>
      {at !== null && (
        <div
          role="dialog"
          aria-label="Settings"
          style={{
            // Must be `fixed`: the toolbar is `overflow-x: auto`, so `absolute` would be clipped within 48px.
            position: "fixed",
            ...at,
            width: 300,
            background: SURFACE.panel,
            border: `1px solid ${LINE.border}`,
            borderRadius: RADIUS.md,
            boxShadow: ELEVATION.high,
            padding: 4,
          }}
        >
          <div style={row}>
            <Label text="Theme" />
            <ThemeSegments />
          </div>
          <div style={row}>
            <Label text="Grid snap" />
            <span role="group" aria-label="Grid snap" style={{ display: "inline-flex" }}>
              {steps.map((item, i) => (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={item.active}
                  onClick={item.pick}
                  style={{ ...seg(item.active, true), ...segRadius(i, steps.length) }}
                >
                  {item.label}
                </button>
              ))}
            </span>
          </div>
          <Toggle
            text="Autosave"
            hint="Saves 2 seconds after you stop editing"
            checked={s.autoSave}
            onChange={(autoSave) => setSettings({ autoSave })}
          />
          <Toggle
            text="Camera follows source"
            hint="The canvas follows when you move the cursor in the source"
            checked={s.cameraSync}
            onChange={(cameraSync) => setSettings({ cameraSync })}
          />
          <button
            type="button"
            onClick={() => {
              close();
              onShowShortcuts();
            }}
            style={{
              ...row,
              width: "100%",
              border: "none",
              borderTop: `1px solid ${LINE.hairline}`,
              background: "none",
              fontFamily: "inherit",
              cursor: "pointer",
            }}
          >
            <Label text="Keyboard shortcuts" />
            <span style={{ color: INK.faint }}>?</span>
          </button>
        </div>
      )}
    </span>
  );
}
