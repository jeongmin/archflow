/**
 * The shared inspector shell: panel frame, header, row label, segmented button style.
 * The node and edge inspectors occupy the same spot (the right docked column) and share the same shape.
 *
 * The column itself (width 304px, collapsing, border) is owned by App: only the frame filling it is drawn
 * here. It is **not an overlay** on the canvas: an overlay covered the resize handles and edges of nodes
 * beneath, so a node at the far right could not use its own handles the moment it was selected
 * (measured). The layout §1.1 asks for is a docked column to begin with.
 */
import type { CSSProperties, ReactNode } from "react";
import { ACCENT, INK, LINE, STATE, SURFACE } from "@archflow/core";

const panel: CSSProperties = {
  // Fills the column and scrolls only inside on overflow: more sections do not affect the canvas height.
  height: "100%",
  overflowY: "auto",
  boxSizing: "border-box",
  padding: "10px 12px",
  fontSize: 12,
  color: INK.strong,
};

/** Caption above a section or field. */
export const rowLabel: CSSProperties = { color: INK.muted, margin: "8px 0 4px" };

/** Secondary text (read-only values, hints). */
export const muted: CSSProperties = { color: INK.muted };

/** One cell of a segmented button. */
/**
 * One cell of a segmented button.
 *
 * **Also used outside the inspector**: the theme switch in the status bar uses the same vocabulary
 * (`compact`). In this app the segmented shape means "exclusive choice", so redrawing it in each place
 * would give one meaning two shapes.
 *
 * Note that the text colour is `SURFACE.panel` when `active`, not `INK.inverse`. Text on the accent must
 * equal the panel colour to have contrast in both light and dark (dark's `ink.inverse` is the canvas
 * colour).
 */
export const seg = (active: boolean, compact = false): CSSProperties => ({
  flex: compact ? "0 0 auto" : 1,
  border: "1px solid",
  borderColor: active ? ACCENT.base : LINE.border,
  background: active ? ACCENT.base : SURFACE.panel,
  color: active ? SURFACE.panel : INK.strong,
  fontSize: compact ? 10 : 12,
  padding: compact ? "1px 6px" : "3px 0",
  fontFamily: "inherit",
  lineHeight: compact ? 1.5 : undefined,
  cursor: "pointer",
});

/** Corner and overlap correction for the i-th cell of a segmented group. */
export function segRadius(i: number, n: number): CSSProperties {
  return {
    borderTopLeftRadius: i === 0 ? 6 : 0,
    borderBottomLeftRadius: i === 0 ? 6 : 0,
    borderTopRightRadius: i === n - 1 ? 6 : 0,
    borderBottomRightRadius: i === n - 1 ? 6 : 0,
    marginLeft: i === 0 ? 0 : -1,
  };
}

/** Single-line text input. */
export const textInput: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  border: `1px solid ${LINE.border}`,
  borderRadius: 6,
  padding: "3px 6px",
  fontSize: 12,
  color: INK.strong,
  background: SURFACE.panel,
};

/** Single-line secondary button (not segmented): a one-off action beside a list. */
export const chipButton: CSSProperties = {
  ...seg(false),
  flex: "none",
  padding: "3px 8px",
  borderRadius: 6,
};

/** Destructive action (#54 delete): the same skeleton as `chipButton`, with only the colour in danger. */
export const dangerButton: CSSProperties = {
  ...chipButton,
  color: STATE.danger.text,
  borderColor: STATE.danger.line,
  width: "100%",
  textAlign: "center",
};

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  /** Hover tooltip: the place to explain how the value is recorded in the document. */
  title?: string;
  /**
   * **Only this cell** cannot be picked: different from `disabled`, which turns off the whole group.
   *
   * Turning off the group when the other cells are fine looks like "nothing can be picked" (measured in a
   * real browser: in the anchor scope toggle, even the always possible `This place only` went grey). Fewer
   * choices and a **dead** control are different states.
   */
  disabled?: boolean;
}

export interface SegmentGroupProps<T extends string> {
  options: readonly SegmentOption<T>[];
  /**
   * The active cell. The value set a segmented group shows is **closed and has a default**, so one cell is
   * always active: allowing `undefined` would let the types not block a wrong render with "no cell pressed".
   * A document without the field is shown as the default cell (`auto`/`Auto`).
   */
  active: T;
  /** When changing this value is meaningless in the current state: the call site shows the reason beside. */
  disabled?: boolean;
  onPick(value: T): void;
}

/**
 * Picks from a closed value set with a row of joined buttons: giving no free input is the inspector's
 * validation strategy (there is no `validate` on the `dispatch` path), so this pattern repeats in both
 * inspectors.
 */
export function SegmentGroup<T extends string>({ options, active, disabled, onPick }: SegmentGroupProps<T>) {
  return (
    <div style={{ display: "flex" }}>
      {options.map((o, i) => {
        const off = disabled === true || o.disabled === true;
        return (
          <button
            key={o.value}
            // A shared component may be placed anywhere later: inside a `<form>` the default type is submit.
            type="button"
            title={o.title}
            disabled={off}
            style={{
              ...seg(active === o.value),
              ...segRadius(i, options.length),
              ...(off ? { opacity: 0.5, cursor: "not-allowed" } : null),
            }}
            onClick={() => onPick(o.value)}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export interface CommitInputProps {
  value: string;
  placeholder?: string;
  /** For numeric input, adds `type="number"` plus min/step. */
  numeric?: { min: number; step: number };
  /** `<datalist>` id: attaches suggestions to free input (without closing the value set). */
  listId?: string;
  onInput(value: string): void;
  /** blur or Enter. */
  onCommit(): void;
  /** Esc: discard the draft. The commit of the following onBlur must be a no-op. */
  onDiscard(): void;
}

/**
 * A single-line input that follows the blur|Enter commit, Esc discard convention (03-ux §1.5).
 *
 * Having Enter and Esc call `blur()` is the core of the convention: with focus left in place, the next
 * blur would commit an already committed value again. Re-entry protection is on the draft side
 * ([[inspectorDraft]]).
 */
export function CommitInput({ value, placeholder, numeric, listId, onInput, onCommit, onDiscard }: CommitInputProps) {
  return (
    <input
      style={textInput}
      placeholder={placeholder}
      value={value}
      type={numeric ? "number" : undefined}
      min={numeric?.min}
      step={numeric?.step}
      list={listId}
      // Turning the wheel over a focused number input makes the browser step the value. The inspector is not
      // a scroll container and the user expects nothing from the wheel, yet the value commits on next blur.
      onWheel={numeric ? (e) => e.currentTarget.blur() : undefined}
      onChange={(e) => onInput(e.target.value)}
      onBlur={onCommit}
      onKeyDown={(e) => {
        // Enter during IME composition (Korean, Japanese etc.) means "confirm composition", not commit.
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          onCommit();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          onDiscard();
          e.currentTarget.blur();
        }
      }}
    />
  );
}

export interface InspectorPanelProps {
  /** Header title (identifies the selection). */
  title: ReactNode;
  /** Secondary mark right of the title (e.g. merge count). */
  badge?: ReactNode;
  /** One-line description under the title. */
  subtitle?: ReactNode;
  /** Deselect: keeps the column and empties it (collapsing is the job of the toolbar and Mod+Alt+B). */
  onDeselect(): void;
  /**
   * Delete (#54). Owned by the shell so the node and edge inspectors use the same spot.
   *
   * `label` announces the cascade **before the click** (e.g. `Delete (also 5 edges)`): this app has no
   * modal or dialog primitive at all (the warning modal of §4.2 exists only in the spec), and rather than
   * building one for a single delete, showing the result in the label and summarising it in a banner
   * afterwards fits the grain of this repo better.
   */
  onDelete?: () => void;
  deleteLabel?: string;
  deleteTitle?: string;
  children: ReactNode;
}

export function InspectorPanel({
  title,
  badge,
  subtitle,
  onDeselect,
  onDelete,
  deleteLabel,
  deleteTitle,
  children,
}: InspectorPanelProps) {
  return (
    <div style={panel}>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <strong style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {title}
        </strong>
        {badge}
        {/* In the docked column, ✕ means **deselect**, to be distinguished from closing the column (the column
            collapses, via the toolbar button or Mod+Alt+B). Same as clicking the empty canvas. */}
        <button
          type="button"
          onClick={onDeselect}
          title="Clear selection"
          style={{ border: "none", background: "none", cursor: "pointer", fontSize: 14, color: INK.muted, padding: 0 }}
        >
          ✕
        </button>
      </div>
      {subtitle != null && <div style={{ ...muted, marginTop: 2 }}>{subtitle}</div>}
      {children}
      {onDelete !== undefined && (
        <div style={{ marginTop: 12, paddingTop: 10, borderTop: `1px solid ${LINE.hairline}` }}>
          <button type="button" onClick={onDelete} title={deleteTitle} style={dangerButton}>
            {deleteLabel ?? "Delete"}
          </button>
        </div>
      )}
    </div>
  );
}
