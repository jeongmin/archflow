/**
 * The `Layout` section of the node inspector: containers only (03-ux §1.5).
 *
 * `node.set field:"layout"` **replaces the whole top-level key**. If each control sent only its own
 * key, sibling keys would vanish (measured: `{mode:"row"}` wipes gap and padding), so everything is
 * merged into the existing object with `mergeInto` before it is passed on.
 *
 * What is not exposed, and why:
 * - `justify`: the engine reads it (#22). But it **only means something when `size` is fixed** (there
 *   must be leftover space to distribute), so under auto size it is also marked "ignored": a value
 *   that has no effect is not accepted silently.
 * - `align`: ignored in grid, so shown only for row/column.
 * - Per-side object form of `padding`: only a single number is exposed. There is no reason to build a
 *   partial object in the UI, and if the document already wrote an object it is only shown, not
 *   touched (overwriting would lose the side values).
 */
import type { LayoutDef, LayoutMode, NodeDef, NodeField } from "@archflow/core";
import { CommitInput, SegmentGroup, chipButton, muted, rowLabel, type SegmentOption } from "./inspectorShell.js";
import { useCommitDraft } from "./inspectorDraft.js";
import { asWritten, falseAsAbsent, mergeInto, planCommit, type FieldCommitter } from "./inspectorEdits.js";

const MODES: readonly SegmentOption<LayoutMode>[] = [
  { value: "free", label: "Free", title: "Child positions, or ELK auto layout (default; removes the field)" },
  { value: "row", label: "Row", title: "Side by side" },
  { value: "column", label: "Column", title: "Stacked vertically" },
  { value: "grid", label: "Grid", title: "Row-first grid; cols is required" },
];

type Justify = NonNullable<LayoutDef["justify"]>;
const JUSTIFYS: readonly SegmentOption<Justify>[] = [
  { value: "start", label: "Start", title: "Align to the start of the main axis (default)" },
  { value: "center", label: "Center" },
  { value: "end", label: "End" },
  { value: "space-between", label: "Between", title: "Splits the free space between children; the outer ones touch the edges" },
];

type Align = NonNullable<LayoutDef["align"]>;
const ALIGNS: readonly SegmentOption<Align>[] = [
  { value: "start", label: "Start", title: "Align to the start of the cross axis (default)" },
  { value: "center", label: "Center" },
  { value: "end", label: "End" },
  { value: "stretch", label: "Stretch", title: "Matches the cross axis to the largest sibling" },
];

type NumField = "gap" | "padding" | "cols";

/** Displayed gap. An object form (`{x,y}`) cannot be a number input: left blank and noted below. */
function scalarOf(v: number | object | undefined): string {
  return typeof v === "number" ? String(v) : "";
}

type CollapseChoice = "open" | "closed";
const COLLAPSE_CHOICES: readonly SegmentOption<CollapseChoice>[] = [
  { value: "open", label: "Expanded", title: "Default; removes the field" },
  { value: "closed", label: "Collapsed", title: "Starts collapsed when this file is opened" },
];

const ORIGIN_LABEL: Record<"view" | "session", string> = { view: "view", session: "session" };

export interface NodeLayoutSectionProps {
  def: NodeDef;
  /**
   * Hands the mode switch **to the planner** (#63, §4.3). **Required.**
   *
   * Why this section does not build the op itself: a mode switch is not one `layout` field but **four
   * things together** (reorder children, estimate gap, remove dead positions, freeze positions on the
   * reverse conversion). That policy is in [[layoutMode]] and the toolbar dropdown (§4.2) uses the same
   * one: two copies would give different results per entry point (the same reason `AlignGrid` does not
   * re-decide `alignScope`).
   *
   * It was once optional with the old path left as a fallback, then removed. That path **measured as
   * wrong behavior** (it did not remove child positions, and on the reverse conversion it deleted all of
   * `layout` and moved children), so keeping it would silently give that defect to any caller that
   * forgot this prop.
   */
  onPickMode: (next: LayoutMode) => void;
  /** Whether it is collapsed on screen now (effective value of document, view and session combined). */
  collapsed: boolean;
  /** Which layer the effective value came from: told to the user when it differs from the document. */
  collapseOrigin: "doc" | "view" | "session";
  /** Discard the session override: an explicit action, not a side effect of editing the document. */
  onClearSessionCollapse(): void;
  setField: FieldCommitter<NodeField>;
}

export function NodeLayoutSection({
  def,
  collapsed,
  collapseOrigin,
  onClearSessionCollapse,
  onPickMode,
  setField,
}: NodeLayoutSectionProps) {
  const { draft, write, take } = useCommitDraft<NumField>();
  const layout = def.layout;
  const mode: LayoutMode = layout?.mode ?? "free";
  const manual = mode === "row" || mode === "column" || mode === "grid";

  /** Commit after merging: planCommit filters out structurally equal values. */
  const patch = (p: Partial<LayoutDef>) =>
    setField("layout", planCommit(asWritten<LayoutDef>, layout, mergeInto(layout, p)));

  function commitNum(field: NumField): void {
    const raw = take(field);
    if (raw === undefined) return;
    const n = Number(raw);
    // Invalid input is dropped: the next render restores the document value (same outcome as Esc).
    if (!Number.isFinite(n) || n < 0) return;
    // cols is an integer ≥ 1 (schema). Decimals and 0 create E104 and kill the canvas on the next load.
    if (field === "cols" && !Number.isInteger(n)) return;
    if (field === "cols" && n < 1) return;
    patch({ [field]: n } as Partial<LayoutDef>);
  }

  const objectGap = layout?.gap !== undefined && typeof layout.gap !== "number";
  const objectPadding = layout?.padding !== undefined && typeof layout.padding !== "number";

  return (
    <>
      <div style={rowLabel}>Layout</div>
      <SegmentGroup options={MODES} active={mode} onPick={onPickMode} />

      {manual && (
        <>
          <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
            {(["gap", "padding"] as const).map((field) => (
              <label key={field} style={{ ...muted, flex: 1, display: "flex", alignItems: "center", gap: 4 }}>
                {field === "gap" ? "Gap" : "Padding"}
                <CommitInput
                  value={draft[field] ?? scalarOf(layout?.[field] as number | object | undefined)}
                  numeric={{ min: 0, step: 4 }}
                  placeholder={field === "gap" ? "24" : "16"}
                  onInput={(v) => write(field, v)}
                  onCommit={() => commitNum(field)}
                  onDiscard={() => write(field, undefined)}
                />
              </label>
            ))}
          </div>
          {(objectGap || objectPadding) && (
            <div style={{ ...muted, marginTop: 2 }}>
              The document sets {[objectGap && "Gap", objectPadding && "Padding"].filter(Boolean).join("·")} per direction
as an object; entering a number replaces those values
            </div>
          )}

          {mode === "grid" ? (
            <>
              <div style={rowLabel}>Columns (cols)</div>
              <CommitInput
                value={draft.cols ?? String(layout?.cols ?? "")}
                numeric={{ min: 1, step: 1 }}
                onInput={(v) => write("cols", v)}
                onCommit={() => commitNum("cols")}
                onDiscard={() => write("cols", undefined)}
              />
              <div style={{ ...muted, marginTop: 2 }}>A grid needs cols; without it the file can no longer be opened</div>
            </>
          ) : (
            <>
              {/* grid ignores align (01-schema §3.3): do not draw a control that has no effect. */}
              <div style={rowLabel}>Cross-axis alignment (align)</div>
              <SegmentGroup
                options={ALIGNS}
                active={layout?.align ?? "start"}
                onPick={(v) => patch({ align: v === "start" ? undefined : v })}
              />
              {/*
                Main axis distribution (#22). grid is not covered: the same boundary as `align` (the engine applies
                it only to row/column). With auto size the leftover space is 0 by definition, so a value does
                nothing; that fact is written out the same way as the "auto layout: ignored" note on positions.
              */}
              <div style={rowLabel}>Main-axis distribution (justify)</div>
              <SegmentGroup
                options={JUSTIFYS}
                active={layout?.justify ?? "start"}
                onPick={(v) => patch({ justify: v === "start" ? undefined : v })}
              />
              {def.size === undefined && (
                <div style={{ ...muted, marginTop: 2 }}>
                  Auto size leaves no free space, so this is ignored. It applies only with a fixed size (`Size` above)
                </div>
              )}
            </>
          )}
        </>
      )}

      {mode === "free" && (
        <div style={{ ...muted, marginTop: 4 }}>
          Children with a `position` stay there; ELK places the rest
        </div>
      )}

      {/* Collapse: edits the **document default** (§1.5). The canvas toolbar collapse is session state and
          does not touch the document (§10.1): a different feature with the same name. */}
      <div style={rowLabel}>Collapse (default)</div>
      <SegmentGroup
        options={COLLAPSE_CHOICES}
        active={def.collapsed === true ? "closed" : "open"}
        // `false` folds into field deletion, so a hand-written `collapsed: false` is not removed.
        onPick={(c) => setField("collapsed", planCommit(falseAsAbsent, def.collapsed, c === "closed"))}
      />
      {collapseOrigin !== "doc" && (
        <div style={{ ...muted, marginTop: 4, display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ flex: 1 }}>
            Now {collapsed ? "Collapsed" : "Expanded"} ← {ORIGIN_LABEL[collapseOrigin]}
          </span>
          {/* Only the session value can be discarded by the user; the view value belongs to view editing. */}
          {collapseOrigin === "session" && (
            <button type="button" style={chipButton} onClick={onClearSessionCollapse} title="Discard the session override">
              Clear session value
            </button>
          )}
        </div>
      )}
      {collapseOrigin === "session" && (
        <div style={{ ...muted, marginTop: 2 }}>
          The session value hides the document value, so changing the default does not change the screen now (intended)
        </div>
      )}
    </>
  );
}
