/**
 * Multi-selection inspector: the `multi (N items)` row of 03-ux §1.5.
 *
 * It does **all** four things the spec lists in that cell: count display, alignment button grid,
 * bulk editing of common properties, and grouping.
 *
 * The alignment grid is [[AlignGrid]], the **same component** as the §4.2 floating toolbar
 * (§1.5:181 requires "the same icons as 4.2"). The grouping op comes from [[grouping]] (a single
 * `node.wrap`, #67).
 *
 * ## Bulk editing **judges each target separately**
 *
 * `EdgeInspector` runs `planCommit` on one representative when spreading a value over a merge group,
 * so in a group with differing values the whole commit vanishes if the representative already has the
 * value (backlog #60). Instead of copying that precedent, this uses the pure functions of
 * [[multiEdits]]: only targets already at the value are skipped and the rest go out.
 */
import { plural } from "@archflow/core";
import { useState } from "react";
import type { DocPatchOp, NodeDef } from "@archflow/core";
import type { EditorSnapshot } from "../store/editorStore.js";
import type { SelectionTarget } from "../selectionVisibility.js";
import { nodeIdsOf, edgeIdsOf } from "../selectionVisibility.js";
import { commonEdgeValue, edgeTargets } from "./edgeEdits.js";
import { KindPicker } from "./KindPicker.js";
import { kindOptions } from "./edgeCreation.js";
import { variantSelectOptions } from "./inspectorOptions.js";
import { commonValue, planAddTag, planFieldForAll, planRemoveTag, tagBuckets } from "./multiEdits.js";
import { chipButton, InspectorPanel, muted, rowLabel, textInput } from "./inspectorShell.js";
import { AlignGrid } from "./AlignGrid.js";
import { LayoutModeMenu } from "./LayoutModeMenu.js";
import { SpacingMenu } from "./SpacingMenu.js";
import type { SpacingAxis } from "./alignment.js";
import type { LayoutTarget } from "./layoutMode.js";
import type { AlignOp } from "./alignment.js";

/** Select sentinel meaning the values differ. It never goes into the document. */
const MIXED = " mixed";

export interface MultiInspectorProps {
  snapshot: EditorSnapshot;
  targets: readonly SelectionTarget[];
  onDispatch(ops: DocPatchOp[]): void;
  /** Click one in the list to narrow to a single selection. */
  onSelectOne(target: SelectionTarget): void;
  onDeselect(): void;
  onDelete(): void;
  deleteLabel: string;
  onAlign(op: AlignOp): void;
  onGroup(): void;
  /** Layout conversion (§4.3, #63): uses the **same planner** as the toolbar dropdown. */
  onPickLayoutMode(target: LayoutTarget): void;
  /** Equal spacing (§4.2, #62): the remedy when distribute degenerates. */
  onEvenSpacing(axis: SpacingAxis, gap: number): void;
  /** Bulk edge kind change (§8.2, #60): [[edgeEdits]] holds the policy and App applies it. */
  onPickEdgeKind(kind: string): void;
  /** The reason if grouping is not possible: disabled button + tooltip. */
  groupRefusal: string | null;
}

export function MultiInspector({
  snapshot,
  targets,
  onDispatch,
  onSelectOne,
  onDeselect,
  onDelete,
  deleteLabel,
  onAlign,
  onGroup,
  onPickLayoutMode,
  onEvenSpacing,
  onPickEdgeKind,
  groupRefusal,
}: MultiInspectorProps) {
  const [tagDraft, setTagDraft] = useState("");

  const nodeIds = nodeIdsOf(targets);
  const edgeIds = edgeIdsOf(targets);
  const defs = nodeIds
    .map((id) => snapshot.model?.nodes.get(id)?.def)
    .filter((d): d is NodeDef => d !== undefined);

  const variant = commonValue(defs, (d) => d.variant, (v) => v);
  const variantValue = variant.kind === "mixed" ? MIXED : (variant.value ?? "");
  const variantList = variantSelectOptions(snapshot.doc, variant.kind === "mixed" ? undefined : variant.value);
  const tags = tagBuckets(defs);

  /**
   * Targets of bulk edge editing: **document edges** (§4.4 merging means the count may differ from the
   * selection). [[edgeEdits]] holds the policy: expand the scene edges' `sources` and judge each target
   * separately.
   */
  const edges = edgeTargets({ model: snapshot.model, scene: snapshot.scene, targets });
  const edgeKind = commonEdgeValue(edges, (e) => e.kind, (v) => v);

  const commit = (ops: DocPatchOp[]): void => {
    // Do not send an empty op list: `dispatch` returns false and records no history, but if the caller
    // assumes success, a false notification is attached (learned in #54).
    if (ops.length > 0) onDispatch(ops);
  };

  const addTag = (): void => {
    const t = tagDraft.trim();
    if (t === "") return;
    setTagDraft("");
    commit(planAddTag(defs, t));
  };

  const summary = [nodeIds.length > 0 ? `${plural(nodeIds.length, "node")}` : null, edgeIds.length > 0 ? `${plural(edgeIds.length, "edge")}` : null]
    .filter((x): x is string => x !== null)
    .join(" · ");

  return (
    <InspectorPanel
      title={`${targets.length} selected`}
      subtitle={summary}
      onDeselect={onDeselect}
      onDelete={onDelete}
      deleteLabel={deleteLabel}
      deleteTitle="Delete · removes the whole selection with its descendants and connected edges"
    >
      {/* What you selected: with multiple items, canvas rings alone are confusing. Click to narrow to one. */}
      <div style={rowLabel}>Selected items</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 8 }}>
        {targets.map((t) => (
          <button
            key={`${t.kind}:${t.id}`}
            type="button"
            style={{ ...chipButton, fontSize: 11 }}
            title={`${t.kind === "node" ? "Node" : "Edge"} ${t.id}: click to select only this`}
            onClick={() => onSelectOne(t)}
          >
            {t.id}
          </button>
        ))}
      </div>

      <div style={rowLabel}>Align & distribute</div>
      <AlignGrid model={snapshot.model} scene={snapshot.scene} targets={targets} onAlign={onAlign} />

      {/* The two §4.2 dropdowns, using the toolbar's planner (§1.5 puts the same tools in the inspector). */}
      <div style={{ ...rowLabel, marginTop: 6 }}>Spacing · Layout</div>
      <div style={{ display: "flex", gap: 6 }}>
        <SpacingMenu
          model={snapshot.model}
          scene={snapshot.scene}
          targets={targets}
          onApply={onEvenSpacing}
        />
        <LayoutModeMenu
          model={snapshot.model}
          scene={snapshot.scene}
          targets={targets}
          onPick={onPickLayoutMode}
        />
      </div>

      <button
        type="button"
        style={{ ...chipButton, width: "100%", marginTop: 6, ...(groupRefusal !== null ? { opacity: 0.5, cursor: "not-allowed" } : null) }}
        disabled={groupRefusal !== null}
        title={groupRefusal ?? "Creates a free container around the selection (Mod+G)"}
        onClick={onGroup}
      >
        Group (Mod+G)
      </button>

      {/*
        Bulk edge kind change (§8.2 *"with multiple edges selected, kind can be changed in bulk in the
        inspector"*). For a mixed node and edge selection, show **both**: §3.1 allows that combination, so
        hiding one side would leave half of the selection uneditable.
      */}
      {edges.length > 0 && (
        <>
          <div style={rowLabel}>
            Edge kind
            {edges.length !== edgeIds.length && <span style={muted}> ( {edges.length} in the document, including merged)</span>}
          </div>
          <KindPicker
            kinds={kindOptions(snapshot.model)}
            active={edgeKind.kind === "mixed" ? "mixed" : edgeKind.value}
            onPick={(k) => onPickEdgeKind(k)}
            titlePrefix={`${plural(edges.length, "edge")}: `}
          />
          {edgeKind.kind === "mixed" && <div style={muted}>The kinds are mixed; picking one applies it to all of them</div>}
        </>
      )}

      {defs.length === 0 ? (
        <div style={muted}>Only edges are selected. Apart from the kind above, bulk editing supports node properties only.</div>
      ) : (
        <>
          <div style={rowLabel}>variant{nodeIds.length !== defs.length ? " (nodes only)" : ""}</div>
          <select
            style={textInput}
            value={variantValue}
            onChange={(e) => {
              if (e.target.value === MIXED) return; // The sentinel cannot be chosen back
              commit(planFieldForAll(defs, "variant", (d) => d.variant, (v) => v, e.target.value || undefined));
            }}
          >
            {variant.kind === "mixed" && (
              <option value={MIXED} disabled>
                Mixed
              </option>
            )}
            <option value="">(default)</option>
            {variantList.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>

          <div style={rowLabel}>tags</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
            {tags.all.map((t) => (
              <button
                key={t}
                type="button"
                style={{ ...chipButton, fontSize: 11 }}
                title={`On every selected node: click to remove it from all ${defs.length}`}
                onClick={() => commit(planRemoveTag(defs, t))}
              >
                {t} ✕
              </button>
            ))}
            {tags.some.map((t) => (
              // For tags held by only some, **adding to all is the default**: removing is the harder direction to
              // undo, so it is not put on a single click.
              <button
                key={t}
                type="button"
                style={{ ...chipButton, fontSize: 11, opacity: 0.55 }}
                title={`On some nodes only: click to add it to all ${defs.length}`}
                onClick={() => commit(planAddTag(defs, t))}
              >
                {t} +
              </button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 4, marginTop: 4 }}>
            <input
              style={{ ...textInput, flex: 1, minWidth: 0 }}
              value={tagDraft}
              placeholder="Add a tag to all"
              onChange={(e) => setTagDraft(e.target.value)}
              onKeyDown={(e) => {
                // Enter during IME composition confirms the composition, it is not a commit (same guard as the
                // single inspector).
                if (e.key === "Enter" && !e.nativeEvent.isComposing) addTag();
              }}
            />
            <button type="button" style={chipButton} onClick={addTag}>
              Add
            </button>
          </div>
        </>
      )}

    </InspectorPanel>
  );
}
