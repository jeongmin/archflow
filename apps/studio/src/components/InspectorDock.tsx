/**
 * The docked inspector column: a fixed-width area **beside** the canvas on the right (03-ux §1.1,
 * w=304px, collapsible).
 *
 * It is not a floating overlay on the canvas. An overlay covered the resize handles and edges of nodes
 * beneath it, so a node at the far right could not use its own handles the moment it was selected
 * (confirmed by measurement): that is why §1.1 drew it as a side column from the start.
 *
 * **The column stays** even with no selection. Adding and removing it by selection would change the
 * canvas width on every selection and shake the diagram left and right: selecting is not an action that
 * moves the view.
 */
import type { ReactNode } from "react";
import { INK, LINE, SURFACE } from "@archflow/core";

/** The width specified by §1.1. */
export const INSPECTOR_WIDTH = 304;

export interface InspectorDockProps {
  /** The inspector for the selection. `null` if nothing is selected: a hint is shown instead. */
  children: ReactNode;
  /** When collapsed, the column is not rendered at all (§1.1: "0px, no icon strip"). */
  open: boolean;
}

export function InspectorDock({ children, open }: InspectorDockProps) {
  if (!open) return null;
  return (
    <aside
      style={{
        flex: `0 0 ${INSPECTOR_WIDTH}px`,
        width: INSPECTOR_WIDTH,
        minHeight: 0,
        borderLeft: `1px solid ${LINE.border}`,
        background: SURFACE.panel,
        // Scrolling belongs to the inner panel: doubling it here would push the header along too.
        overflow: "hidden",
      }}
    >
      {children ?? <EmptySelection />}
    </aside>
  );
}

function EmptySelection() {
  return (
    <div style={{ padding: "12px", fontSize: 12, color: INK.muted, lineHeight: 1.6 }}>
      <div style={{ fontWeight: 600, color: INK.strong, marginBottom: 4 }}>Nothing selected</div>
      Click a node or edge to see its properties here.
      <div style={{ marginTop: 8 }}>
        With nothing selected, <strong>document editing</strong> (title, view list, tag dictionary, default variant) is not implemented yet; see
03-ux §1.5.
      </div>
    </div>
  );
}
