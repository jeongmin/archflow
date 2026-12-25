/**
 * NodeInspector: the floating panel that edits the properties of the selected node (03-ux §1.5).
 *
 * This file is the shell. It holds only node lookup, guards and **the single commit point every edit
 * goes through**; section components draw the actual fields (`NodeIdentitySection` /
 * `NodeAppearanceSection` / `NodeLayoutSection` (containers only) / `NodePlacementSection` /
 * `NodeMetaSection`).
 * Sections pass not values but the **plan** built by `planCommit` (see [[inspectorEdits]]: the "same
 * value → no commit" decision lives there, with tests).
 *
 * **Value validation is 100% the inspector's responsibility.** `dispatch` does not rerun `validate`
 * (`validate` is for load and reload only). Committing a bad value gives no diagnostic at that moment
 * and the canvas updates normally, so **the user has no way to know they made a broken file**. The
 * value is saved to the file, **on the next load** an error fires and the scene is null, and after
 * that reverting the value does not recompute diagnostics, so it never recovers in that session
 * (measured: reload a source that produced E204 → scene=null → stays null after restoring the value).
 *
 * So free input is limited to **fields that cannot produce a diagnostic whatever value is entered**,
 * and fields with a closed set of values are exposed only as dropdowns or segments.
 *
 * Changing the id is `node.rename` (a separate op) and needs ID_RE and global duplicate pre-checks,
 * so it is excluded: display only.
 */
import { useState } from "react";
import { ignoresChildPosition } from "@archflow/core";
import type { DocPatchOp, LayoutMode, NodeField, NodeId, ResolvedModel } from "@archflow/core";
import type { EditorSnapshot } from "../store/editorStore.js";
import type { FieldCommitter } from "./inspectorEdits.js";
import { childBoundsOf } from "./nodeSizeBounds.js";
import { anchorBadge } from "./anchorBadge.js";
import { scopeSummaryOf, sharedFieldsOf } from "./anchorScope.js";
import { chipButton, InspectorPanel, muted, rowLabel, SegmentGroup } from "./inspectorShell.js";
import { NodeIdentitySection } from "./NodeIdentitySection.js";
import { NodeAppearanceSection } from "./NodeAppearanceSection.js";
import { NodePlacementSection } from "./NodePlacementSection.js";
import { NodeMetaSection } from "./NodeMetaSection.js";
import { NodeLayoutSection } from "./NodeLayoutSection.js";

export interface NodeInspectorProps {
  snapshot: EditorSnapshot;
  nodeId: NodeId;
  onDispatch(ops: DocPatchOp[]): void;
  onSelectNode(id: NodeId): void;
  /** Source of the collapse shown now: the shell passes the session and view layers only the store knows. */
  collapseOrigin: "doc" | "view" | "session";
  onClearSessionCollapse(): void;
  /** Deselect (✕): different from collapsing the column. */
  onDeselect(): void;
  /** Delete (#54): App computes the cascade with the planner (and builds the label too). */
  onDelete?: () => void;
  deleteLabel?: string;
  deleteTitle?: string;
  /** Ungroup (#59): given only to containers with children. */
  onUngroup?: () => void;
  ungroupLabel?: string;
  /** Layout conversion (#63, §4.3): [[layoutMode]] holds the policy and App applies it. */
  onPickLayoutMode: (next: LayoutMode) => void;
  /** Back to auto layout (#81-D): [[unbake]] holds the policy. */
  onUnbake: (scope: "self" | "children") => void;
  /** Change the id (§1.5): [[renameNode]] holds the check and text, App applies it. */
  onRename: (newId: string) => void;
}

/**
 * `ResolvedNode` → **document path** (`["nodes", 0, "children", 1]`). It must share the coordinate
 * system with anchor site paths to tell whether "this node has that anchor". The model has no
 * document path, so it is rebuilt from `orderIndex` by walking up the parent chain.
 */
function docPathOf(model: ResolvedModel | null, id: NodeId): (string | number)[] {
  if (model === null) return [];
  const parts: (string | number)[] = [];
  for (let cur = model.nodes.get(id); cur !== undefined; cur = cur.parentId === null ? undefined : model.nodes.get(cur.parentId)) {
    parts.unshift(cur.orderIndex);
    if (cur.parentId === null) break;
    parts.unshift("children");
  }
  return ["nodes", ...parts];
}

export function NodeInspector({
  snapshot,
  nodeId,
  onDispatch,
  onSelectNode,
  onUnbake,
  onRename,
  collapseOrigin,
  onClearSessionCollapse,
  onDeselect,
  onDelete,
  deleteLabel,
  deleteTitle,
  onUngroup,
  ungroupLabel,
  onPickLayoutMode,
}: NodeInspectorProps) {
  /**
   * **Edit scope** of an anchor-shared value (ADR 0006 Phase 2). The default is `self`: 01-schema §7.3
   * records as a v1 convention *"the moment an aliased value is edited it is expanded inline"*, and
   * keeping it shared is the exception.
   *
   * When the selection changes, App's `key={selectedNodeId}` remounts, so it does not leak to other
   * nodes.
   */
  const [scope, setScope] = useState<"self" | "all">("self");

  const resolved = snapshot.model?.nodes.get(nodeId);
  const sceneNode = snapshot.scene?.nodes.find((n) => n.id === nodeId);
  if (!resolved || !sceneNode) return null;
  const def = resolved.def;

  const shared = sharedFieldsOf(snapshot.anchors, snapshot.doc, docPathOf(snapshot.model, nodeId));
  const summary = scopeSummaryOf(shared);
  // If an anchor that cannot fan out is mixed in, `all` cannot be chosen. The toggle may be disabled
  // while an earlier choice remains, so the **effective scope** is computed separately.
  const effectiveScope = summary?.canFanOut === true ? scope : "self";

  const setField: FieldCommitter<NodeField> = (field, plan) => {
    if (plan === null) return;
    const self: DocPatchOp = { op: "node.set", id: nodeId, field, value: plan.value };
    const fanout = effectiveScope === "all" ? shared.get(field) : undefined;
    // Send the same value for every alias site: io sees the batch, writes only the one definition and
    // skips the alias ops (`anchorwrite.ts`). So `*alias` stays in the text and core updates them all.
    onDispatch(
      fanout === undefined
        ? [self]
        : [self, ...fanout.targets.map((t): DocPatchOp => ({ op: "node.set", id: t.id, field: t.field, value: plan.value }))],
    );
  };

  // Only two scalars are needed from the parent layout: whether child positions are ignored (W303,
  // mode) and whether the cross axis size is tied to siblings (align: stretch).
  const parentId = resolved.parentId;
  const parentDef = parentId ? snapshot.model?.nodes.get(parentId)?.def : undefined;
  const parentLayout = parentDef?.layout?.mode;
  const parentAlign = parentDef?.layout?.align;

  /**
   * Number of direct children with fixed positions (#81-D): "Clear all" in the `Placement` section
   * hides itself by this value. Child positions under an auto parent are ignored anyway, so they are
   * not counted (removing them changes nothing on screen).
   */
  const ownLayout = def.layout?.mode;
  const pinnedChildren = ignoresChildPosition(ownLayout)
    ? 0
    : resolved.childIds.filter((id) => snapshot.model?.nodes.get(id)?.def.position != null).length;

  // Lower bound of container size = the space its children take (R16); same function as resize handles.
  const childBounds = childBoundsOf(snapshot.scene?.nodes, nodeId, sceneNode);

  return (
    <InspectorPanel
      title={def.label ?? nodeId}
      badge={
        <>
          {sceneNode.isContainer ? <span style={muted}>Container</span> : undefined}
          {anchorBadge(snapshot.anchors, docPathOf(snapshot.model, nodeId))}
        </>
      }
      subtitle={`id: ${nodeId}`}
      onDeselect={onDeselect}
      onDelete={onDelete}
      deleteLabel={deleteLabel}
      deleteTitle={deleteTitle}
    >
      {summary !== null && (
        <>
          <div style={rowLabel}>Scope for shared values</div>
          <SegmentGroup<"self" | "all">
            options={[
              { value: "self", label: "This place only", title: "Stops sharing; the other places keep the old value as a literal" },
              {
                value: "all",
                label: `All ${summary.maxAliases} shared places`,
                title: summary.canFanOut
                  ? "Keeps the anchor and changes every place that refers to it"
                  : "Some of the shared places cannot be edited here, so they cannot all be changed",
                // Disable **only this option**: disabling the group makes the always-possible `This place only` look
                // dead too.
                disabled: !summary.canFanOut,
              },
            ]}
            active={effectiveScope}
            onPick={setScope}
          />
          {!summary.canFanOut && (
            <div style={muted}>
              Some aliases are in places that cannot be edited here (kinds, meta, edges, and so on); only this place changes and sharing stops
            </div>
          )}
        </>
      )}
      <NodeIdentitySection def={def} setField={setField} nodeId={nodeId} onRename={onRename} />
      <NodeAppearanceSection
        doc={snapshot.doc}
        def={def}
        sceneNode={sceneNode}
        childBounds={childBounds}
        parentLayout={parentLayout}
        parentAlign={parentAlign}
        setField={setField}
      />
      {/* Containers only: writing layout on a leaf is W304 (no effect). */}
      {sceneNode.isContainer && (
        <NodeLayoutSection
          def={def}
          collapsed={sceneNode.collapsed}
          collapseOrigin={collapseOrigin}
          onClearSessionCollapse={onClearSessionCollapse}
          onPickMode={onPickLayoutMode}
          setField={setField}
        />
      )}
      <NodePlacementSection
        def={def}
        parentId={parentId}
        parentLayout={parentLayout}
        onSelectNode={onSelectNode}
        onUnbake={onUnbake}
        pinnedChildren={pinnedChildren}
      />
      <NodeMetaSection doc={snapshot.doc} def={def} setField={setField} />
      {onUngroup !== undefined && (
        <button
          type="button"
          style={{ ...chipButton, width: "100%", marginTop: 8 }}
          // The label states the cascade **before pressing**: there are no modals (the §4.2 warning modal
          // exists only in the spec).
          title="Mod+Shift+G · children move up one level and edges pointing to this container are deleted"
          onClick={onUngroup}
        >
          {ungroupLabel ?? "Ungroup (Mod+Shift+G)"}
        </button>
      )}
    </InspectorPanel>
  );
}
