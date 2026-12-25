/**
 * Bottom status bar: 03-ux §1.6 (§1.1: fixed h=26px).
 *
 * Left: cursor position, selection, zoom │ Center: validation state (click → diagnostics panel) │
 * Right: file watch, save, current view.
 *
 * **The spec's focus mode indicator is left out on purpose**: `viewState.focus` is only initialized
 * and nothing reads it (N-hop focus is not implemented).
 *
 * The cursor position and zoom are RF internals, so they come through a tiny dedicated store
 * ([[canvasReadout]]). Lifting them into App state would rerender the canvas on every mouse move.
 */
import { useRef, useState, useSyncExternalStore } from "react";
import { ELEVATION, INK, LINE, RADIUS, STATE, SURFACE, plural } from "@archflow/core";
import type { Eol } from "@archflow/io";
import type { EditorSnapshot } from "../store/editorStore.js";
import { getCanvasReadout, subscribeCanvasReadout } from "../canvasReadout.js";
import { getPanels, subscribePanels, togglePanel } from "../panels.js";
import type { SelectionTarget } from "../selectionVisibility.js";
import type { CameraCommand } from "../camera.js";
import { useDismissable } from "./useDismissable.js";
import { ThemeSegments } from "./ThemeSegments.js";
import { getSettings, setSettings, subscribeSettings } from "../settings.js";

const bar: React.CSSProperties = {
  height: 26,
  flex: "0 0 26px",
  display: "flex",
  alignItems: "center",
  gap: 12,
  padding: "0 10px",
  borderTop: `1px solid ${LINE.border}`,
  background: SURFACE.panel,
  fontSize: 11,
  color: INK.muted,
  // Fixed-width digits, so the neighbors don't shift as the position changes.
  fontVariantNumeric: "tabular-nums",
};

/** A status bar button that looks like text. */
const plainButton: React.CSSProperties = {
  border: "none",
  background: "none",
  padding: 0,
  cursor: "pointer",
  fontSize: 11,
  fontFamily: "inherit",
  color: "inherit",
  fontVariantNumeric: "tabular-nums",
};

/** Line terminator → human-readable name. Follows convention (VS Code and editors in general). */
const EOL_LABEL: Record<Eol, string> = { "\n": "LF", "\r\n": "CRLF", "\r": "CR" };

export interface StatusBarProps {
  snapshot: EditorSnapshot;
  /**
   * The whole selection, **after the guard** (App's `pruneSelection`).
   *
   * Previously only this component received the **unguarded original**, so when a selected node was
   * collapsed the status bar said "1 node selected" while the inspector said "nothing selected"
   * (measured). Now every consumer sees the same value.
   */
  selection: readonly SelectionTarget[];
  /** Number of errors in the source panel's unapplied candidate (§2.1). null if none. */
  sourceErrors: number | null;
  /** Whether external file watching is actually running (fixtures use a memory port, so no watch). */
  watching: boolean;
  /**
   * Camera commands (§1.6 `Zoom %` menu, #79): App's `runCamera` as is. It uses the **same path** as
   * the shortcuts, so the two entry points cannot diverge.
   */
  onCamera: (cmd: CameraCommand) => void;
}

/**
 * Shared shell for menus that open **upward** from the status bar. The bar is fixed at 26px, so
 * there is no room below.
 */
const menuBox: React.CSSProperties = {
  position: "absolute",
  bottom: "100%",
  left: 0,
  marginBottom: 4,
  background: SURFACE.panel,
  border: `1px solid ${LINE.border}`,
  borderRadius: RADIUS.sm + 1,
  boxShadow: ELEVATION.high,
  padding: 4,
  display: "flex",
  flexDirection: "column",
  minWidth: 148,
  zIndex: 20,
};

const menuItem: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  gap: 12,
  border: "none",
  background: "none",
  padding: "4px 8px",
  cursor: "pointer",
  fontSize: 11,
  fontFamily: "inherit",
  color: INK.strong,
  textAlign: "left",
  borderRadius: RADIUS.sm,
};

/** `Zoom %` menu items: the two listed in §1.6. Shortcuts use the same notation as §9.1. */
const ZOOM_MENU: readonly { cmd: CameraCommand; label: string; hint: string }[] = [
  { cmd: "reset", label: "100%", hint: "Shift+0" },
  { cmd: "fit", label: "Zoom to fit", hint: "Shift+1" },
  { cmd: "zoomSelection", label: "Zoom to selection", hint: "Shift+2" },
];

/**
 * `Zoom %` click menu (§1.6, #79).
 *
 * The status bar is fixed at 26px, so the menu opens **upward** (`bottom: 100%`).
 *
 * Closing is left to `useDismissable`. Adding an `Esc` listener here would recreate the bug #77
 * removed (a `window` listener per dropdown, nobody stopping the event, so one `Esc` consumed both
 * the menu and the connect tool). The overlay only registers itself; App's arbiter consumes the key
 * exactly once.
 */
function ZoomMenu({ zoom, onCamera }: { zoom: number; onCamera: (cmd: CameraCommand) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useDismissable(open, box, () => setOpen(false));

  return (
    <span ref={box} style={{ position: "relative" }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Camera: 100% · zoom to fit · zoom to selection"
        aria-haspopup="menu"
        aria-expanded={open}
        style={plainButton}
      >
        Zoom {Math.round(zoom * 100)}%
      </button>
      {open && (
        <span role="menu" style={menuBox}>
          {ZOOM_MENU.map((item) => (
            <button
              key={item.cmd}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onCamera(item.cmd);
              }}
              style={menuItem}
              onMouseEnter={(e) => (e.currentTarget.style.background = SURFACE.sunken)}
              onMouseLeave={(e) => (e.currentTarget.style.background = "none")}
            >
              <span>{item.label}</span>
              <span style={{ color: INK.faint }}>{item.hint}</span>
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

/**
 * `Snap 8px`: click to toggle (§1.6). The spacing is chosen in the settings gear, not here.
 */
function SnapToggle() {
  const s = useSyncExternalStore(subscribeSettings, getSettings);
  return (
    <button
      type="button"
      aria-pressed={s.snap}
      onClick={() => setSettings({ snap: !s.snap })}
      title={s.snap ? "Turn grid snap off" : `Turn grid snap on (${s.snapStep}px)`}
      style={{ ...plainButton, color: s.snap ? "inherit" : INK.faint }}
    >
      Snap {s.snap ? `${s.snapStep}px` : "Off"}
    </button>
  );
}

/**
 * Save state. The case where autosave is **on but paused** (R32, conflict) is reported separately:
 * someone who turned it on reads "Unsaved" as "about to be saved" and closes the tab.
 */
function SaveState({ snapshot }: { snapshot: EditorSnapshot }) {
  const { autoSave } = useSyncExternalStore(subscribeSettings, getSettings);
  const halted = autoSave && snapshot.dirty && (snapshot.conflict !== null || snapshot.autoSaveSuspended);
  return (
    <span
      style={{ color: snapshot.dirty ? STATE.warn.text : INK.muted }}
      title={halted ? "Autosave is paused because of a conflict with the file on disk; choose an option in the banner to resume" : undefined}
    >
      {halted ? "Autosave paused" : snapshot.dirty ? "Unsaved" : "Saved"}
      {autoSave && !halted ? " · auto" : ""}
    </span>
  );
}

/** `3 nodes · 1 edge selected`: with only one kind, only that one is listed. */
function selectionLabel(selection: readonly SelectionTarget[]): string {
  const nodes = selection.filter((t) => t.kind === "node").length;
  const edges = selection.length - nodes;
  if (selection.length === 0) return "No selection";
  const parts: string[] = [];
  if (nodes > 0) parts.push(`${plural(nodes, "node")}`);
  if (edges > 0) parts.push(`${plural(edges, "edge")}`);
  return `${parts.join(" · ")} selected`;
}

export function StatusBar({ snapshot, selection, sourceErrors, watching, onCamera }: StatusBarProps) {
  const readout = useSyncExternalStore(subscribeCanvasReadout, getCanvasReadout);
  // The diagnostics panel is also a column that takes width, so uiStore owns it (04 §3.1): toggle it
  // directly here.
  const panels = useSyncExternalStore(subscribePanels, getPanels);
  const errors = snapshot.diagnostics.filter((d) => d.severity === "error").length;
  const warnings = snapshot.diagnostics.filter((d) => d.severity === "warning").length;
  // The **number of targeted nodes** (descendants not included). It is the count of items the user
  // would have to restore, so that is the right one.
  const hiddenCount = snapshot.viewState.hidden?.size ?? 0;
  const viewName =
    snapshot.viewState.activeViewId === null
      ? "All"
      : (snapshot.doc?.views?.find((v) => v.id === snapshot.viewState.activeViewId)?.label ??
        snapshot.viewState.activeViewId);

  return (
    <footer style={bar}>
      <span style={{ minWidth: 96 }}>
        {readout.cursor ? `${readout.cursor.x}, ${readout.cursor.y}` : "— , —"}
      </span>
      <span>{selectionLabel(selection)}</span>
      <ZoomMenu zoom={readout.zoom} onCamera={onCamera} />
      <SnapToggle />

      <span style={{ flex: 1 }} />

      <button
        type="button"
        onClick={() => togglePanel("diagnostics")}
        title={panels.diagnostics ? "Close the diagnostics panel" : "Open the diagnostics panel"}
        style={{
          border: "none",
          background: "none",
          padding: 0,
          cursor: "pointer",
          fontSize: 11,
          fontFamily: "inherit",
          color: errors > 0 ? STATE.danger.text : warnings > 0 ? STATE.warn.text : STATE.ok.text,
        }}
      >
        {errors === 0 && warnings === 0
          ? "✓ Schema valid"
          : [warnings > 0 && `${plural(warnings, "warning")}`, errors > 0 && `${plural(errors, "error")}`].filter(Boolean).join(" · ")}
      </button>
      {/* §2.1: errors in the unapplied source candidate, separate from store diagnostics (the candidate is
         not in the store). */}
      {sourceErrors !== null && <span style={{ color: STATE.danger.text }} title="Unapplied change in the source panel, separate from the committed document (shown on the left)">Unapplied source errors: {sourceErrors}</span>}
      {/* §5.6 manual hide counter. It is session state, so not dirty. It is the only indication that keeps
          a forgotten hide from reading as "the node disappeared". Restoring one at a time is done with the
          eye icon in the outline (it has more context than the list popup in the spec). */}
      {hiddenCount > 0 && (
        <span title="Nodes you hid; bring them back with the eye icon in the outline (Shift+H = show all)">
          Hidden: {hiddenCount}
        </span>
      )}

      <span style={{ flex: 1 }} />

      {watching && (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }} title="Watching the file for outside changes">
          <span
            className="af-watch-dot"
            style={{ width: 6, height: 6, borderRadius: 3, background: STATE.ok.text, display: "inline-block" }}
          />
          Watching file
        </span>
      )}
      {/*
        Line ending indicator (03-ux §1.6). **Inside the app it is always LF** (#32), so without this the
        app has no answer to "my file is CRLF, why does it look like LF here?"

        A mixed file shows a warning color plus `(mixed)`, telling the user **before saving that saving will
        unify it**. That is the only intended exception to P6 (byte preservation). Why it is not a
        diagnostic: it is a problem with the file's bytes, not the document's content, and the W3xx range is
        for schema validation (01-schema §8.3), so putting it there would misclassify it. This merges
        backlog #44 (mixed notice) into #46 (EOL indicator).
      */}
      <span
        style={{ color: snapshot.eolMixed ? STATE.warn.text : INK.muted }}
        title={
          snapshot.eolMixed
            ? `This file has mixed line endings; saving converts them all to ${EOL_LABEL[snapshot.eol]}`
            : `File line endings: ${EOL_LABEL[snapshot.eol]}`
        }
      >
        {EOL_LABEL[snapshot.eol]}
        {snapshot.eolMixed ? " (mixed)" : ""}
      </span>
      <SaveState snapshot={snapshot} />
      <ThemeSegments />
      <span title="Current view">View: {viewName}</span>
    </footer>
  );
}
