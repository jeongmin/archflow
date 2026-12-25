/**
 * The `Placement` section of the node inspector (03-ux §1.5).
 *
 * Why x and y are not editable: if the parent layout is row/column/grid, child positions are ignored
 * and only a W303 warning results (R11). Allowing edits would look like input not taking effect, so
 * only the fact is shown.
 *
 * **It is not read-only** (#81-D): the way to remove positions and return to auto layout is here.
 * Bake plants positions on every gesture, so without a way to remove them it is a one-way ticket, and
 * past the undo horizon only manual editing in the source panel remains. Same rule as the
 * `Auto/Custom` choice in the `Size` row: "Auto" means **deleting** the field.
 */
import type { LayoutMode, NodeDef, NodeId } from "@archflow/core";
import { ACCENT, STATE, ignoresChildPosition } from "@archflow/core";
import { muted, rowLabel } from "./inspectorShell.js";

const linkButton = {
  border: "none",
  background: "none",
  padding: 0,
  color: ACCENT.base,
  cursor: "pointer",
  fontSize: 12,
} as const;

export interface NodePlacementSectionProps {
  def: NodeDef;
  /** `null` means root: takes `ResolvedNode.parentId` as is. */
  parentId: NodeId | null;
  /** The parent's layout mode: if not `free`, this node's position is ignored. */
  parentLayout: LayoutMode | undefined;
  onSelectNode(id: NodeId): void;
  /** Back to auto layout (#81-D). `scope` is this node only / all direct children. */
  onUnbake(scope: "self" | "children"): void;
  /** Number of direct children with a pinned position; 0 hides the children button. */
  pinnedChildren: number;
}

export function NodePlacementSection({
  def,
  parentId,
  parentLayout,
  onSelectNode,
  onUnbake,
  pinnedChildren,
}: NodePlacementSectionProps) {
  const managed = ignoresChildPosition(parentLayout);

  return (
    <>
      <div style={rowLabel}>Placement</div>
      <div style={muted}>
        <div>
          Parent:{" "}
          {parentId ? (
            <button onClick={() => onSelectNode(parentId)} style={linkButton}>
              {parentId}
            </button>
          ) : (
            "Root"
          )}
        </div>
        {/* Size is shown with editing in the `Appearance` section (§1.5 puts size there); showing it here too
            would put the same value in two places. */}
        <div>
          Position: {def.position ? `${def.position.x}, ${def.position.y}` : "Auto layout"}
          {managed && <span style={{ color: STATE.warn.text }}> — {parentLayout} layout controls this (ignored)</span>}
          {/* If already auto there is nothing to remove: a button would be "a button that does nothing". */}
          {def.position != null && !managed && (
            <>
              {" · "}
              <button onClick={() => onUnbake("self")} style={linkButton} title="Clears this node's position and leaves it to auto layout">
                Back to auto layout
              </button>
            </>
          )}
        </div>
        {pinnedChildren > 0 && (
          <div>
            Children with a fixed position: {pinnedChildren}{" · "}
            <button
              onClick={() => onUnbake("children")}
              style={linkButton}
              title="Clears the positions of all direct children so this container is laid out automatically again"
            >
              Clear all
            </button>
          </div>
        )}
      </div>
    </>
  );
}
