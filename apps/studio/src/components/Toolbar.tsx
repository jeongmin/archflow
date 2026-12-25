import { useSyncExternalStore, type CSSProperties } from "react";
import { ACCENT, INK, LINE, STATE, SURFACE } from "@archflow/core";
import type { EditorSnapshot } from "../store/editorStore.js";
import { getPanels, subscribePanels, togglePanel, type PanelName } from "../panels.js";
import { SettingsMenu } from "./SettingsMenu.js";

export interface ToolbarProps {
  snapshot: EditorSnapshot;
  selectedNodeId: string | null;
  onSelectView(id: string | null): void;
  /**
   * Delete view (#54): ✕ appears **only on the active chip**.
   *
   * §5.1 defines a chip context menu (`Edit`/`Duplicate`/`Delete`), but this app has no context menu
   * primitive. Like the ✕ in the source panel, it keeps a single **visible affordance**: an ✕ on
   * every chip would make the toolbar noisy, and looking at a view before deleting it is natural.
   */
  onDeleteView(id: string): void;
  onToggleOthers(): void;
  onToggleCollapseSelected(): void;
  onUndo(): void;
  onRedo(): void;
  onSave(): void;
  onExportSvg(): void;
  onExportHtml(): void;
  onOpenFile(): void;
  onShowShortcuts(): void;
  canOpenFile: boolean;
}

const btn: CSSProperties = {
  border: `1px solid ${LINE.border}`,
  background: SURFACE.panel,
  borderRadius: 6,
  padding: "4px 10px",
  fontSize: 13,
  cursor: "pointer",
  // The toolbar is designed to **scroll horizontally** with `overflowX: auto`, but without these two
  // lines the buttons get squeezed and their text wraps instead. A button then grows taller than the
  // header (48px) and overlaps its neighbor, so **clicks land on the wrong button** (measured below
  // the spec minimum width of 1280: the auth chip at y=-5, h=58 was covered by the hide button).
  whiteSpace: "nowrap",
  flex: "0 0 auto",
};

const chip = (active: boolean): CSSProperties => ({
  ...btn,
  background: active ? ACCENT.base : SURFACE.panel,
  color: active ? SURFACE.panel : INK.strong,
  borderColor: active ? ACCENT.base : LINE.border,
});

export function Toolbar(props: ToolbarProps) {
  const panels = useSyncExternalStore(subscribePanels, getPanels);
  const { snapshot } = props;
  const views = snapshot.doc?.views ?? [];
  const othersMode = snapshot.viewState.othersOverride ?? "dim";

  return (
    <header
      style={{
        height: 48,
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "0 12px",
        borderBottom: `1px solid ${LINE.hairline}`,
        background: SURFACE.raised,
        overflowX: "auto",
      }}
    >
      <strong style={{ whiteSpace: "nowrap" }}>archflow</strong>
      <span style={{ color: INK.muted, whiteSpace: "nowrap" }}>
        {snapshot.dirty ? "● " : ""}
        {snapshot.fileName}
      </span>

      <button style={btn} onClick={props.onOpenFile} disabled={!props.canOpenFile} title="Open file (Chromium)">
        Open file
      </button>
      <button style={btn} onClick={props.onSave} title="Mod+S">
        Save
      </button>

      <span style={{ width: 1, height: 24, background: LINE.hairline }} />

      <button style={btn} onClick={props.onUndo} disabled={!snapshot.canUndo} title="Mod+Z">
        Undo
      </button>
      <button style={btn} onClick={props.onRedo} disabled={!snapshot.canRedo} title="Mod+Shift+Z">
        Redo
      </button>

      <span style={{ width: 1, height: 24, background: LINE.hairline }} />

      {/* No scroller of its own: the header already scrolls horizontally, and nesting would make this
          container clip its own children, leaving pushed-out chips **unclickable** (measured). There must
          be a single scroller. */}
      <div style={{ display: "flex", gap: 6, flex: "0 0 auto" }}>
        <button style={chip(snapshot.viewState.activeViewId === null)} onClick={() => props.onSelectView(null)}>
          All
        </button>
        {views.map((v) => {
          const active = snapshot.viewState.activeViewId === v.id;
          return (
            <span key={v.id} style={{ display: "inline-flex", alignItems: "center" }}>
              <button style={chip(active)} onClick={() => props.onSelectView(v.id)}>
                {v.label ?? v.id}
              </button>
              {active && (
                <button
                  type="button"
                  title={`Delete view: ${v.label ?? v.id}`}
                  onClick={() => props.onDeleteView(v.id)}
                  style={{
                    border: "none",
                    background: "none",
                    cursor: "pointer",
                    color: STATE.danger.text,
                    fontSize: 12,
                    padding: "0 2px 0 4px",
                  }}
                >
                  ✕
                </button>
              )}
            </span>
          );
        })}
      </div>

      <span style={{ width: 1, height: 24, background: LINE.hairline }} />

      <button style={btn} onClick={props.onToggleOthers} title="Global dim/hide mode">
        {othersMode === "hide" ? "Hide" : "Dim"}
      </button>
      <button
        style={btn}
        onClick={props.onToggleCollapseSelected}
        disabled={!props.selectedNodeId}
        title="Mod+."
      >
        Collapse/expand
      </button>

      <span style={{ flex: 1 }} />

      <button style={btn} onClick={props.onExportSvg}>
        SVG
      </button>
      <button style={btn} onClick={props.onExportHtml}>
        HTML
      </button>

      {/* Panel toggles read and write uiStore **directly** (04 §3.1). Passing 6 props down through App
          would make the command palette (§6) ask for the same bundle again. A collapsed column is 0px
          (§1.1, no icon strip), so this is the only way to restore it, hence all three buttons are needed. */}
      <PanelButton open={panels.source} name="source" label="Source" title="Source panel (Mod+\\)" />
      <PanelButton open={panels.palette} name="palette" label="Palette" title="Collapse or expand the palette (Mod+B)" />
      <PanelButton open={panels.inspector} name="inspector" label="Inspector" title="Collapse or expand the inspector (Mod+Alt+B)" />
      <SettingsMenu buttonStyle={btn} onShowShortcuts={props.onShowShortcuts} />
    </header>
  );
}

/**
 * The Toolbar subscribes **once**. Subscribing per button gains no isolation (all three read the
 * whole `PanelState`, so changing any panel rerenders all three, and the Toolbar rerenders on every
 * snapshot anyway because of the `snapshot` prop).
 */
function PanelButton({ open, name, label, title }: { open: boolean; name: PanelName; label: string; title: string }) {
  return (
    <button
      style={{ ...btn, background: open ? ACCENT.soft : SURFACE.panel }}
      onClick={() => togglePanel(name)}
      title={title}
    >
      {label}
    </button>
  );
}
