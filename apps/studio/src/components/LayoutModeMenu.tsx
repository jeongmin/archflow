/**
 * The `Layout ▾` dropdown: the `[To row ▾]` slot of the 03-ux §4.2 toolbar (backlog #63).
 *
 * The enabled state is not decided again here: `layoutModeScope` from [[layoutMode]] alone handles
 * **all** of toolbar enabling, rejection messages and the actual commit guard (the same rule as
 * `AlignGrid` using `alignScope`). Two copies would produce items that "can be pressed but do
 * nothing".
 *
 * ## The first dropdown in this repo
 *
 * None of the four overlay precedents (alignment toolbar, connection hint chip, drop preview,
 * multi-frame) has a menu. We do not use `<select>` because **each item must explain its own
 * rejection reason in a tooltip** (browsers usually ignore the `title` of an `<option>`). So it is a
 * button plus an absolutely positioned panel, small enough not to bring in a library.
 *
 * It closes in three ways: selecting an item, `Escape`, or a pointerdown outside. The last is
 * required: the menu sits inside the canvas overlay, so if left open it would intercept canvas
 * interaction beneath it.
 */
import { useRef, useState, type CSSProperties } from "react";
import { ACCENT, ELEVATION, INK, LINE, SURFACE } from "@archflow/core";
import type { ResolvedModel, Scene } from "@archflow/core";
import type { SelectionTarget } from "../selectionVisibility.js";
import { layoutModeScope, type LayoutTarget } from "./layoutMode.js";
import { useDismissable } from "./useDismissable.js";

interface Item {
  target: LayoutTarget;
  label: string;
  hint: string;
}

/** The §4.3 order: the three forward conversions first, the reverse last. */
const ITEMS: readonly Item[] = [
  { target: "row", label: "To row", hint: "One horizontal line, keeping the current x order" },
  { target: "column", label: "To column", hint: "One vertical line, keeping the current y order" },
  { target: "grid", label: "To grid", hint: "Row-first grid; the current number of columns is detected" },
  { target: "free", label: "To free layout", hint: "Freezes the positions currently on screen" },
];

const trigger = (open: boolean): CSSProperties => ({
  height: 24,
  padding: "0 8px",
  fontSize: 11,
  border: `1px solid ${LINE.border}`,
  borderRadius: 6,
  background: open ? ACCENT.soft : SURFACE.panel,
  color: INK.strong,
  cursor: "pointer",
  flex: "none",
  whiteSpace: "nowrap",
});

const itemStyle = (enabled: boolean): CSSProperties => ({
  display: "block",
  width: "100%",
  textAlign: "left",
  padding: "5px 10px",
  fontSize: 11,
  lineHeight: 1.3,
  border: "none",
  background: "none",
  color: enabled ? INK.strong : INK.faint,
  cursor: enabled ? "pointer" : "not-allowed",
  whiteSpace: "nowrap",
});

export interface LayoutModeMenuProps {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  onPick(target: LayoutTarget): void;
}

export function LayoutModeMenu({ model, scene, targets, onPick }: LayoutModeMenuProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  // A shared hook owns the outside click + `Esc` chain (#77); this used to add window listeners here.
  useDismissable(open, root, () => setOpen(false));

  // Enable the trigger only if at least one item is possible; otherwise this slot is a dead button.
  const scopes = ITEMS.map((it) => ({ it, scope: layoutModeScope({ model, scene, targets, target: it.target }) }));
  const anyEnabled = scopes.some(({ scope }) => scope.ok);

  return (
    <div ref={root} style={{ position: "relative", flex: "none" }}>
      <button
        type="button"
        data-testid="layout-mode-trigger"
        disabled={!anyEnabled}
        title={anyEnabled ? "Change layout (§4.3)" : "The layout of this selection cannot be changed"}
        style={{ ...trigger(open), ...(anyEnabled ? null : { color: INK.faint, cursor: "not-allowed" }) }}
        onClick={() => setOpen((v) => !v)}
      >
        Layout ▾
      </button>
      {open && (
        <div
          data-testid="layout-mode-menu"
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            zIndex: 20,
            padding: 3,
            borderRadius: 8,
            background: SURFACE.panel,
            border: `1px solid ${LINE.border}`,
            boxShadow: ELEVATION.high,
          }}
        >
          {scopes.map(({ it, scope }) => (
            <button
              key={it.target}
              type="button"
              disabled={!scope.ok}
              // **The tooltip says** why it is disabled: this app has no modals (same convention as `AlignGrid`).
              title={scope.ok ? it.hint : scope.message}
              style={itemStyle(scope.ok)}
              onClick={() => {
                setOpen(false);
                onPick(it.target);
              }}
            >
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
