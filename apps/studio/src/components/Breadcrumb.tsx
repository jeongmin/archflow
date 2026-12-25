/**
 * Context breadcrumb: 03-ux §1.4 *"top-left overlay (inside the canvas, Panel): **context
 * breadcrumb**. On entering a container, shows `Root > App server (EC2) > Services`; clicking each
 * segment returns to that scope (3.3)"*.
 *
 * **It is a `Panel`** (not a `ViewportPortal`). The spec used that word, and it keeps it fixed in
 * screen coordinates at the top left regardless of pan and zoom. `ViewportPortal` is in flow
 * coordinates, so it would drift when the canvas is dragged, and with `z-index: auto` it sits under
 * every node (in #63 the align toolbar fell into that trap and needed `zIndex: 5000`).
 * `.react-flow__panel` is z-index 5, above `.react-flow__renderer` (4), so there is no such problem.
 *
 * `nopan` and `nodrag` are added: if a drag over it panned the canvas, the screen would move while
 * trying to press a segment.
 *
 * **02-boxmodel §5-4 said to put this in the inspector.** It was an undecided conflict, so **R43**
 * adopted §1.4: context is independent of selection and must be **visible even with no selection**,
 * when the inspector is empty.
 *
 * It is **not drawn** when only the root: a lone `Root` segment always floating would be noise in the
 * empty state, and the spec also conditions it *"on entering a container"*.
 */
import type { CSSProperties } from "react";
import { ELEVATION, INK, LINE, SURFACE } from "@archflow/core";
import type { Scene } from "@archflow/core";
import { contextChain, type ContextId } from "./selectionContext.js";

export interface BreadcrumbProps {
  scene: Scene | null;
  contextId: ContextId;
  /** Segment click: `null` = return to root. */
  onJump(next: ContextId): void;
}

const seg = (current: boolean): CSSProperties => ({
  border: "none",
  background: "none",
  padding: "1px 4px",
  borderRadius: 4,
  cursor: current ? "default" : "pointer",
  fontFamily: "inherit",
  fontSize: 11,
  color: current ? INK.strong : INK.muted,
  fontWeight: current ? 600 : 400,
  maxWidth: 140,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export function Breadcrumb({ scene, contextId, onJump }: BreadcrumbProps) {
  const chain = contextChain(scene, contextId);
  if (chain.length === 0) return null;

  // The label is read from the scene, falling back to id: the same fallback the outline (`outlineRows`) uses.
  const labelOf = (id: string): string => scene?.nodes.find((n) => n.id === id)?.label ?? id;

  return (
    <div
      className="nopan nodrag"
      data-testid="breadcrumb"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 2,
        padding: "3px 6px",
        borderRadius: 6,
        border: `1px solid ${LINE.hairline}`,
        background: SURFACE.overlay,
        boxShadow: ELEVATION.low,
        maxWidth: "min(70vw, 520px)",
      }}
    >
      <button type="button" style={seg(false)} title="Back to the root scope" onClick={() => onJump(null)}>
        Root
      </button>
      {chain.map((id, i) => {
        const current = i === chain.length - 1;
        return (
          <span key={id} style={{ display: "inline-flex", alignItems: "center", gap: 2, minWidth: 0 }}>
            <span style={{ color: INK.faint, fontSize: 10 }}>›</span>
            <button
              type="button"
              style={seg(current)}
              title={current ? `Current scope: ${labelOf(id)}` : `Back to the "${labelOf(id)}" scope`}
              onClick={() => {
                if (!current) onJump(id);
              }}
            >
              {labelOf(id)}
            </button>
          </span>
        );
      })}
    </div>
  );
}
