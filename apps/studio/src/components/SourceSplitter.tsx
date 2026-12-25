/**
 * Source panel splitter: §1.1 *"drag resize 28~60%, width kept in localStorage"* (#87).
 *
 * A 6px handle laid over the left edge of the panel. All the math is done by the pure functions in
 * [[panels]] (`sourceFractionFromDrag`, `clampSourceFraction`); this only connects the pointer to
 * them.
 *
 * - Uses **pointer capture**. The handle is 6px, so a fast drag leaves it quickly, and without
 *   capture the drag breaks at that moment. Events keep coming here while over the canvas or
 *   CodeMirror.
 * - **Saves once, on release** (`persist`). Writing every frame means synchronous I/O that makes the
 *   drag stutter.
 * - **Double-click = reset to the default 40%.** Not in the spec, but a common splitter convention
 *   (VS Code and others), and it saves hunting for the "original width" by hand after dragging to
 *   the end of the range.
 * - **Keyboard**: when focused, ←/→ moves by 2% (the `role="separator"` convention). The width must
 *   be changeable without a mouse for the §1.1 feature to be accessible.
 */
import { useRef, useState, useSyncExternalStore } from "react";
import { ACCENT } from "@archflow/core";
import { getSourceFraction, setSourceFraction, SOURCE_FRACTION, sourceFractionFromDrag, subscribePanels } from "../panels.js";

const KEY_STEP = 0.02;

export function SourceSplitter() {
  const fraction = useSyncExternalStore(subscribePanels, getSourceFraction);
  const drag = useRef<{ startX: number; startFraction: number; cellWidth: number } | null>(null);
  const [active, setActive] = useState(false);

  function cellWidthOf(el: HTMLElement): number {
    // handle → source panel → canvas cell. The ratio's denominator is the cell width (the panel's
    // flex-basis is that %).
    return el.parentElement?.parentElement?.getBoundingClientRect().width ?? 0;
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Source panel width"
      aria-valuemin={Math.round(SOURCE_FRACTION.min * 100)}
      aria-valuemax={Math.round(SOURCE_FRACTION.max * 100)}
      aria-valuenow={Math.round(fraction * 100)}
      tabIndex={0}
      title="Drag to resize · double-click to restore 40%"
      data-testid="source-splitter"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault(); // keep text selection from being dragged along
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Throws if the pointer is not active (synthetic events etc.). Works over the handle without capture.
        }
        drag.current = { startX: e.clientX, startFraction: fraction, cellWidth: cellWidthOf(e.currentTarget) };
        setActive(true);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d === null) return;
        setSourceFraction(sourceFractionFromDrag({ ...d, x: e.clientX }));
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        if (d === null) return;
        drag.current = null;
        setActive(false);
        setSourceFraction(sourceFractionFromDrag({ ...d, x: e.clientX }), { persist: true });
      }}
      onPointerCancel={() => {
        // Capture was lost (window switch etc.): keep the width that is visible now.
        drag.current = null;
        setActive(false);
        setSourceFraction(getSourceFraction(), { persist: true });
      }}
      onDoubleClick={() => setSourceFraction(SOURCE_FRACTION.default, { persist: true })}
      onKeyDown={(e) => {
        // The splitter is the panel's left edge: ← widens and → narrows (the direction the handle moves).
        const step = e.key === "ArrowLeft" ? KEY_STEP : e.key === "ArrowRight" ? -KEY_STEP : 0;
        if (step === 0) return;
        e.preventDefault();
        // The global shortcuts (App's window listener) only filter out input fields. Without stopping here,
        // the same arrow would also **nudge** the selected node (§4.4), changing the width and the document
        // together.
        e.stopPropagation();
        setSourceFraction(fraction + step, { persist: true });
      }}
      style={{
        position: "absolute",
        left: -3,
        top: 0,
        bottom: 0,
        width: 6,
        cursor: "col-resize",
        zIndex: 5,
        touchAction: "none",
        // Darken the line only while grabbed: normally the panel border (1px) already shows the boundary.
        background: active ? ACCENT.edge : "transparent",
      }}
    />
  );
}
