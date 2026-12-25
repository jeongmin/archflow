/**
 * `Spacing ▾` dropdown: the `[Even spacing ▾]` slot in the 03-ux §4.2 toolbar
 * (backlog #62).
 *
 * Enablement is not decided again here: the single `spacingScope` in [[alignment]] owns the enabled
 * state, the refusal message and the actual commit guard (the same rule as `AlignGrid` and
 * `LayoutModeMenu`).
 *
 * ## Why each axis has its own input
 *
 * §4.2 says *"even out to the current average spacing + type a spacing value in the dropdown"*.
 * That "current spacing" **differs per axis** (measured: the four children of `cloud` are H 20 and
 * V 20, but the 3 roots of platform are H 10 and V 48). With a single input, one axis would get
 * the wrong default. So there are two rows, each holding its own `suggestGap` value, which can also
 * be edited in place.
 *
 * The dropdown skeleton (outside click, Escape, capture-phase listener) is the same as
 * `LayoutModeMenu`. There are two copies, but they are not shared: one is a list of items and the
 * other a numeric input form, so the only common body is open and close, and abstracting that leaks
 * each one's focus handling out of the abstraction (the inputs need Enter to commit).
 */
import { useRef, useState, type CSSProperties } from "react";
import { ACCENT, ELEVATION, INK, LINE, SURFACE } from "@archflow/core";
import type { ResolvedModel, Scene } from "@archflow/core";
import type { SelectionTarget } from "../selectionVisibility.js";
import { spacingScope, suggestGap, type SpacingAxis } from "./alignment.js";
import { useDismissable } from "./useDismissable.js";

const AXES: readonly { axis: SpacingAxis; label: string }[] = [
  { axis: "h", label: "Horizontal" },
  { axis: "v", label: "Vertical" },
];

const trigger = (open: boolean, enabled: boolean): CSSProperties => ({
  height: 24,
  padding: "0 8px",
  fontSize: 11,
  border: `1px solid ${LINE.border}`,
  borderRadius: 6,
  background: open ? ACCENT.soft : SURFACE.panel,
  color: enabled ? INK.strong : INK.faint,
  cursor: enabled ? "pointer" : "not-allowed",
  flex: "none",
  whiteSpace: "nowrap",
});

export interface SpacingMenuProps {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  onApply(axis: SpacingAxis, gap: number): void;
}

export function SpacingMenu({ model, scene, targets, onApply }: SpacingMenuProps) {
  const [open, setOpen] = useState(false);
  /** Holds only values the user edited. Empty shows `suggestGap` (same convention as inspector drafts). */
  const [draft, setDraft] = useState<Partial<Record<SpacingAxis, string>>>({});
  const root = useRef<HTMLDivElement>(null);

  // Outside click and `Esc` chain registration belong to the shared hook (#77).
  useDismissable(open, root, () => setOpen(false));

  // Drop the drafts when the selection changes: otherwise another selection shows someone else's number.
  const key = targets.map((t) => `${t.kind}:${t.id}`).join(",");
  const lastKey = useRef(key);
  if (lastKey.current !== key) {
    lastKey.current = key;
    if (Object.keys(draft).length > 0) setDraft({});
  }

  const scope = spacingScope({ model, scene, targets });

  function apply(axis: SpacingAxis): void {
    const raw = draft[axis];
    const n = raw === undefined || raw === "" ? suggestGap({ scene, targets, axis }) : Number(raw);
    // Invalid input is discarded: the next render falls back to the suggestion (same as Esc in `CommitInput`).
    if (!Number.isFinite(n) || n < 0) return;
    setOpen(false);
    onApply(axis, n);
  }

  return (
    <div ref={root} style={{ position: "relative", flex: "none" }}>
      <button
        type="button"
        data-testid="spacing-trigger"
        disabled={!scope.ok}
        // The **tooltip says** why it is disabled: this app has no modals.
        title={scope.ok ? "Even spacing (§4.2): the first item stays and the rest move" : scope.message}
        style={trigger(open, scope.ok)}
        onClick={() => setOpen((v) => !v)}
      >
        Spacing ▾
      </button>
      {open && (
        <div
          data-testid="spacing-menu"
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            zIndex: 20,
            padding: 6,
            borderRadius: 8,
            background: SURFACE.panel,
            border: `1px solid ${LINE.border}`,
            boxShadow: ELEVATION.high,
          }}
        >
          {AXES.map(({ axis, label }) => (
            <div key={axis} style={{ display: "flex", alignItems: "center", gap: 4, marginTop: axis === "v" ? 4 : 0 }}>
              <span style={{ fontSize: 11, color: INK.muted, width: 26, flex: "none" }}>{label}</span>
              <input
                data-testid={`spacing-input-${axis}`}
                type="number"
                min={0}
                step={4}
                // With an empty value, show the **suggestion** (§4.2 "current average spacing"); differs per axis.
                value={draft[axis] ?? String(suggestGap({ scene, targets, axis }))}
                style={{ width: 56, height: 22, fontSize: 11, padding: "0 4px", border: `1px solid ${LINE.border}`, borderRadius: 4 }}
                // A wheel over a focused number input changes the value: same defense as `CommitInput`.
                onWheel={(e) => e.currentTarget.blur()}
                onChange={(e) => setDraft((d) => ({ ...d, [axis]: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Enter") {
                    e.preventDefault();
                    apply(axis);
                    return;
                  }
                  /**
                   * **The input owns its own `Esc`** (#77). The `Esc` chain yields to editing surfaces
                   * (`yieldsToEditor`), so if it is not handled here, `Esc` **does nothing** while focus is in a
                   * number field. Previously the menu's own window listener caught it and closed the menu.
                   * The draft is not reverted separately: when the menu closes, the draft is dropped on the next
                   * selection change, and reopening shows the suggestion (that convention already exists).
                   */
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setOpen(false);
                  }
                }}
              />
              <button
                type="button"
                data-testid={`spacing-apply-${axis}`}
                title={`Set the ${label.toLowerCase()} spacing to this value`}
                style={{
                  height: 22,
                  padding: "0 8px",
                  fontSize: 11,
                  border: `1px solid ${LINE.border}`,
                  borderRadius: 4,
                  background: SURFACE.panel,
                  cursor: "pointer",
                  flex: "none",
                }}
                onClick={() => apply(axis)}
              >
                Apply
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
