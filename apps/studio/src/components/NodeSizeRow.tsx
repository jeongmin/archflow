/**
 * The size row of the node inspector `Appearance` section: `Auto` / `Custom` (w, h) (03-ux §1.5).
 *
 * `normalizeSize` turns both `size: "auto"` and a missing field into `undefined`, so **both spellings
 * of `Auto` mean the same**, unlike the icon's three states where an empty string has meaning. The UI
 * has only two states and the projection (`sizeAsAbsent`) absorbs the spelling difference.
 *
 * size has **no diagnostic** (the schema w and h have no minimum): 0 or negatives break rendering
 * without any warning. So the inspector enforces the lower bound. For containers R16 defines it as the
 * **child bbox** (overflow itself is allowed, but the UI does not create it).
 */
import type { LayoutDef, LayoutMode, NodeDef, NodeField, SceneNode, Size } from "@archflow/core";
import { STATE, normalizeSize } from "@archflow/core";
import { CommitInput, SegmentGroup, muted, rowLabel, type SegmentOption } from "./inspectorShell.js";
import { useCommitDraft } from "./inspectorDraft.js";
import { planCommit, sizeAsAbsent, type FieldCommitter } from "./inspectorEdits.js";
import { clampSize, minSizeOf } from "./nodeSizeBounds.js";

type SizeChoice = "auto" | "fixed";
type Axis = "w" | "h";

const SIZE_CHOICES: readonly SegmentOption<SizeChoice>[] = [
  { value: "auto", label: "Auto", title: "Decided by the layout (removes the field)" },
  { value: "fixed", label: "Custom", title: "Fixes w and h in the document" },
];

export interface NodeSizeRowProps {
  def: NodeDef;
  sceneNode: SceneNode;
  /**
   * Minimum size the children take: the container lower bound (R16). `undefined` for leaves.
   * The shell computes it from the scene and passes it in (this component need not see the scene).
   */
  childBounds: Size | undefined;
  /** Parent layout mode: with row/column + align:stretch, cross axis size is tied to siblings. */
  parentLayout: LayoutMode | undefined;
  parentAlign: LayoutDef["align"];
  setField: FieldCommitter<NodeField>;
}

export function NodeSizeRow({
  def,
  sceneNode,
  childBounds,
  parentLayout,
  parentAlign,
  setField,
}: NodeSizeRowProps) {
  const { draft, write, take } = useCommitDraft<Axis>();
  const explicit = normalizeSize(def.size);
  const choice: SizeChoice = explicit ? "fixed" : "auto";
  // The rect of a collapsed container **is not a layout result**: the scene swaps in a 160×84 shrunken
  // card (R15/§5.2). So when collapsed, the rect cannot be used as evidence of size.
  const collapsed = sceneNode.collapsed;
  const rendered = { w: Math.round(sceneNode.rect.w), h: Math.round(sceneNode.rect.h) };

  // The lower bound is shared with resize handles ([[nodeSizeBounds]]): if they diverged, one path
  // would bypass the rules.
  const min: Size = minSizeOf(childBounds);
  const clamp = (s: Size): Size => clampSize(s, min);

  // row+stretch **ties the children's h to the sibling maximum**, column+stretch ties w (layout.ts).
  // A larger custom value becomes the maximum and takes effect; a smaller one is stretched by the
  // siblings. Either way this axis cannot be set alone. Same kind as W303 for position, but here there
  // is not even a diagnostic.
  const tied =
    parentAlign === "stretch" && (parentLayout === "row" || parentLayout === "column")
      ? parentLayout === "row"
        ? "h"
        : "w"
      : undefined;

  function commit(axis: Axis): void {
    const raw = take(axis);
    if (raw === undefined) return;
    const n = Number(raw);
    // Invalid input is dropped: the next render restores the document value (same outcome as Esc). No
    // rounding, because retyping the shown value when the document has a decimal size would commit.
    if (!Number.isFinite(n)) return;
    // Checking only the edited axis leaks the defense: the other axis goes out as base, unchecked.
    const next = clamp({ ...(explicit ?? rendered), [axis]: n });
    setField("size", planCommit(sizeAsAbsent, def.size, next));
  }

  function pick(c: SizeChoice): void {
    if (c === "auto") {
      // Discard the draft left in the input too, or switching back to `Custom` revives the old value.
      write("w", undefined);
      write("h", undefined);
      setField("size", planCommit(sizeAsAbsent, def.size, "auto"));
      return;
    }
    // If already `Custom`, pass the document value through so it is **idempotent**. Seeding from
    // rendered would let a second click overwrite the user's value in states where the rect does not
    // reflect def.size (collapsed, stretch, decimals).
    setField("size", planCommit(sizeAsAbsent, def.size, explicit ?? clamp(rendered)));
  }

  // **Block** editing while collapsed. With only a warning, one click would nail the shrunken card
  // size into the document (the `Auto`→`Custom` seed is the rect): on expand, the container freezes
  // smaller than its children with no diagnostic or warning. The display also switches from the rect
  // to the **document value**: the collapsed rect is a preset (R15), not a layout result, so saying
  // "decided by the layout" would be false.
  return (
    <>
      <div style={rowLabel}>Size</div>
      <SegmentGroup options={SIZE_CHOICES} active={choice} disabled={collapsed} onPick={pick} />
      {collapsed ? (
        <>
          <div style={{ ...muted, marginTop: 4 }}>
            {explicit ? `${explicit.w} × ${explicit.h} (document value)` : "Auto; expand to see it"}
          </div>
          <div style={{ ...muted, marginTop: 2, color: STATE.warn.text }}>
            Collapsed, so it cannot be edited; a collapsed card has a preset size and resizing would not show
          </div>
        </>
      ) : /* Branch on `explicit`, not `choice`: same condition, but only this one narrows w and h access. */
      explicit ? (
        <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
          {(["w", "h"] as const).map((axis) => (
            <label key={axis} style={{ ...muted, flex: 1, display: "flex", alignItems: "center", gap: 4 }}>
              {axis}
              <CommitInput
                value={draft[axis] ?? String(explicit[axis])}
                numeric={{ min: min[axis], step: 4 }}
                onInput={(v) => write(axis, v)}
                onCommit={() => commit(axis)}
                onDiscard={() => write(axis, undefined)}
              />
            </label>
          ))}
        </div>
      ) : (
        <div style={{ ...muted, marginTop: 4 }}>
          {rendered.w} × {rendered.h} (decided by the layout)
        </div>
      )}
      {tied && (
        <div style={{ ...muted, marginTop: 2, color: STATE.warn.text }}>
          The parent is {parentLayout} + align:stretch — {tied} follows the largest sibling
        </div>
      )}
      {childBounds && (
        <div style={{ ...muted, marginTop: 2 }}>
          Minimum {childBounds.w} × {childBounds.h} (space taken by the children, R16)
        </div>
      )}
    </>
  );
}
