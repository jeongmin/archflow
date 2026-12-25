/**
 * Keyboard shortcut cheat sheet: 03-ux §9.1 (`?`, `Keyboard shortcuts` in the settings gear).
 *
 * It lists **only what works now**. The spec table includes unimplemented ones (`Mod+K`, `F`,
 * `Alt+1…9` …), and showing those would have the app advertise keys that do nothing. When adding a new
 * shortcut, add a line here too.
 */
import { useRef } from "react";
import { ELEVATION, INK, LINE, RADIUS, SURFACE } from "@archflow/core";
import { useDismissable } from "./useDismissable.js";

const GROUPS: readonly { title: string; keys: readonly (readonly [keys: string, what: string])[] }[] = [
  {
    title: "File · History",
    keys: [
      ["Mod+S", "Save"],
      ["Mod+Z", "Undo"],
      ["Mod+Shift+Z", "Redo"],
    ],
  },
  {
    title: "Select",
    keys: [
      ["Shift+Click", "Add to or remove from the selection"],
      ["Shift+Drag", "Select an area"],
      ["Alt+Click", "Select the inner node directly"],
      ["Mod+A", "Select everything in the current scope"],
      ["Tab / Shift+Tab", "Next or previous sibling"],
      ["Enter", "Enter the container"],
      ["Shift+Enter", "Select parent"],
      ["Esc", "Cancel · clear selection · go out"],
    ],
  },
  {
    title: "Edit",
    keys: [
      ["F2 / Enter", "Edit label"],
      ["Mod+D / Alt+Drag", "Duplicate"],
      ["Delete", "Delete"],
      ["Arrows / Shift+Arrows", "Move by 1px / 10px"],
      ["Mod+Drag", "Move without snapping"],
      ["E", "Connect tool"],
      ["Tab / Wheel", "Change the edge kind (while connecting)"],
    ],
  },
  {
    title: "Align · Group",
    keys: [
      ["Alt+A / H / D", "Align left, center, right"],
      ["Alt+W / V / S", "Align top, middle, bottom"],
      ["Alt+Shift+H / V", "Distribute horizontally or vertically"],
      ["Mod+G / Mod+Shift+G", "Group or ungroup"],
    ],
  },
  {
    title: "View",
    keys: [
      ["Wheel / Mod+Wheel", "Zoom / slowly"],
      ["Space+Drag", "Pan"],
      ["Shift+1", "Zoom to fit"],
      ["Shift+2", "Zoom to selection"],
      ["Shift+0", "100%"],
      ["Mod+.", "Collapse or expand"],
      ["H / Shift+H", "Hide / show all again"],
    ],
  },
  {
    title: "Panels",
    keys: [
      ["Mod+\\", "Source panel"],
      ["Mod+B", "Palette"],
      ["Mod+Alt+B", "Inspector"],
      ["?", "This sheet"],
    ],
  },
];

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
/** The table writes `Mod`; on screen the key name of that computer is shown. */
const shown = (keys: string): string => (IS_MAC ? keys.replaceAll("Mod", "⌘").replaceAll("Alt", "⌥") : keys.replaceAll("Mod", "Ctrl"));

export function ShortcutSheet({ onClose }: { onClose(): void }) {
  const box = useRef<HTMLDivElement>(null);
  useDismissable(true, box, onClose);
  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 40,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label="Shortcuts"
        tabIndex={-1}
        // A key pressed while reading the table must not edit the canvas behind (`Delete` removes the
        // selection). App's capture-phase arbiter receives `Esc` first, so stopping here still closes. `Tab`
        // has nowhere to go but the close button.
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Tab") e.preventDefault();
        }}
        style={{
          background: SURFACE.panel,
          color: INK.strong,
          border: `1px solid ${LINE.border}`,
          borderRadius: RADIUS.lg,
          boxShadow: ELEVATION.high,
          padding: "16px 20px 20px",
          width: "min(860px, calc(100vw - 48px))",
          maxHeight: "calc(100vh - 48px)",
          boxSizing: "border-box",
          overflowY: "auto",
          fontSize: 12,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <strong style={{ fontSize: 14 }}>Shortcuts</strong>
          <button
            type="button"
            autoFocus
            onClick={onClose}
            aria-label="Close"
            style={{ border: "none", background: "none", color: INK.muted, cursor: "pointer", fontSize: 14 }}
          >
            ✕
          </button>
        </div>
        <div style={{ columns: "240px", columnGap: 28 }}>
          {GROUPS.map((g) => (
            <section key={g.title} style={{ breakInside: "avoid", marginBottom: 16 }}>
              <div style={{ color: INK.muted, fontSize: 11, marginBottom: 4 }}>{g.title}</div>
              {g.keys.map(([keys, what]) => (
                <div
                  key={keys}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 12,
                    padding: "3px 0",
                    borderBottom: `1px solid ${LINE.hairline}`,
                  }}
                >
                  <span>{what}</span>
                  <kbd style={{ fontFamily: "inherit", color: INK.muted, whiteSpace: "nowrap" }}>{shown(keys)}</kbd>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
