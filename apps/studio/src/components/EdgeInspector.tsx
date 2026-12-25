/**
 * EdgeInspector: a floating panel that adjusts the selected edge's kind, label, tags, attachment sides
 * (fromSide/toSide, R26) and routing mode (03-ux §8.2). Changes are committed as edge.set patch ops, so
 * they go through undo and the YAML round trip.
 * A merged edge (mergedCount>1) applies the same value to all sources (one history entry).
 *
 * **Each target is judged separately** ([[edgeEdits]]): judging by one representative makes the commit
 * silently vanish in a merged group with differing values (backlog #60, see the `commitField` comment
 * below).
 */
import type { DocPatchOp, EdgeField, EdgeId, ResolvedEdge, RoutingMode, SideHint } from "@archflow/core";
import type { EditorSnapshot } from "../store/editorStore.js";
import {
  CommitInput,
  InspectorPanel,
  SegmentGroup,
  chipButton,
  muted,
  rowLabel,
  type SegmentOption,
} from "./inspectorShell.js";
import { autoAsAbsent, blankAsAbsent, inheritAsAbsent, type Projection } from "./inspectorEdits.js";
import {
  commonEdgeValue,
  defaultKindAsAbsent,
  edgeTagBuckets,
  planAddEdgeTag,
  planEdgeFieldForAll,
  planRemoveEdgeTag,
} from "./edgeEdits.js";
import { useCommitDraft } from "./inspectorDraft.js";
import { documentTags } from "./inspectorOptions.js";
import { TagEditor } from "./TagEditor.js";
import { KindPicker } from "./KindPicker.js";
import { kindOptions } from "./edgeCreation.js";

export interface EdgeInspectorProps {
  snapshot: EditorSnapshot;
  edgeId: EdgeId;
  onDispatch(ops: DocPatchOp[]): void;
  /** Deselect (✕): different from collapsing the column. */
  onDeselect(): void;
  /** Reverse direction (§8.2): the id changes, so the caller also handles moving the selection. */
  onReverse?: () => void;
  /** Delete (#54): a merged edge targets all `sources`, so the label states that count. */
  onDelete?: () => void;
  deleteLabel?: string;
  deleteTitle?: string;
}

const EDGE_TAG_LIST_ID = "af-edge-tag-suggestions";

const SIDES: readonly SegmentOption<SideHint>[] = [
  { value: "auto", label: "Auto" },
  { value: "top", label: "Top" },
  { value: "right", label: "Right" },
  { value: "bottom", label: "Bottom" },
  { value: "left", label: "Left" },
];

/**
 * `Default` is a sentinel that exists only in the segmented control: in the document it goes out as
 * **deleting** the `routing` field.
 *
 * Contrast with `auto` for attachment sides: `auto` is a real value in the schema, so writing it in the
 * document is valid, but routing has no value meaning "leave it to the kind", so **only absence** means
 * that (01-schema §4.1: the `routing` default is `the routing of the kind`).
 */
const ROUTINGS: readonly SegmentOption<RoutingMode | "inherit">[] = [
  { value: "inherit", label: "Default", title: "Leave it to the routing of the kind (removes the field)" },
  { value: "orthogonal", label: "Orthogonal" },
  { value: "straight", label: "Straight" },
  { value: "bezier", label: "Bezier" },
];

export function EdgeInspector({
  snapshot,
  edgeId,
  onDispatch,
  onDeselect,
  onReverse,
  onDelete,
  deleteLabel,
  deleteTitle,
}: EdgeInspectorProps) {
  // Hooks come before the early return below. When the selection changes, App remounts via `key` to
  // clear the draft.
  const { draft, write, take } = useCommitDraft<"label">();
  const sceneEdge = snapshot.scene?.edges.find((e) => e.id === edgeId);
  const def = snapshot.model?.edges.find((e) => e.id === edgeId);
  if (!sceneEdge || !def) return null;
  /** **All document edges** this scene edge points to (N if merged). The real edit targets. */
  const sources = sceneEdge.sources
    .map((id) => snapshot.model?.edges.find((e) => e.id === id))
    .filter((e): e is ResolvedEdge => e !== undefined);

  /**
   * A merged edge applies the same value to all `sources`, as one history entry.
   *
   * **`planCommit` is not used** (backlog #60). It compares one value with one, so for a merged group it
   * judges by **the representative only**, and in a split group where the representative already had
   * the value it returned `null`, so **no commit was emitted at all**: the others did not change and the
   * user did not know they were ignored (measured: with sources `[a(top), b(auto)]`, choosing `top` gave
   * 0 ops). The other side was wrong too: choosing `auto` emitted ops even for targets already `auto`
   * (there should be 1, not 2).
   *
   * So `planEdgeFieldForAll` of [[edgeEdits]] **judges each target separately**: the same rule node
   * multi-selection uses (`multiEdits`). For an unmerged edge (1 source) the result is the same as
   * before.
   */
  const commitField = <In, Out>(
    field: EdgeField,
    read: (e: ResolvedEdge) => In | undefined,
    project: Projection<In, Out>,
    next: In | undefined,
  ): void => {
    const ops = planEdgeFieldForAll(sources, field, read, project, next);
    if (ops.length === 0) return; // Everyone already has that value: no phantom history
    onDispatch(ops);
  };

  const merged = sources.length > 1;
  const scope = merged ? `All ${sources.length} merged edges: ` : "";
  /** If merged sources differ in label, the representative's value is not shown: editing it changes all. */
  const label = commonEdgeValue(sources, (e) => e.label, blankAsAbsent);
  const tags = edgeTagBuckets(sources);
  const dispatchIfAny = (ops: DocPatchOp[]): void => {
    if (ops.length > 0) onDispatch(ops);
  };

  function commitLabel(): void {
    const raw = take("label");
    if (raw === undefined) return; // Untouched, or a blur right after Esc
    // Empty string = field deletion (`blankAsAbsent`). No trimming: the same rule as node labels.
    commitField("label", (e) => e.label, blankAsAbsent, raw);
  }

  return (
    <InspectorPanel
      title={`${sceneEdge.from} → ${sceneEdge.to}`}
      badge={sceneEdge.mergedCount > 1 ? <span style={muted}>×{sceneEdge.mergedCount}</span> : undefined}
      subtitle={`kind: ${def.kind}${sceneEdge.label ? ` · ${sceneEdge.label}` : ""}`}
      onDeselect={onDeselect}
      onDelete={onDelete}
      deleteLabel={deleteLabel}
      deleteTitle={deleteTitle}
    >
      {/*
        kind (§8.2): **only those the document defines** can be picked. Writing a missing kind is `E203`
        (error), so the document cannot be read on the next load (measured). Hence the list is only what
        `kindOptions(model)` gives, and `planEdgeFieldForAll` filters out targets that already have the
        value to prevent phantom history.

        `default` goes out as **field deletion** (`defaultKindAsAbsent`): written as a string, io removes
        that notation from the source while core keeps it, so **doc↔source silently diverge** (measured, 0
        diagnostics). That projection also works around the #15 trap of `kind` (only the effective value is
        visible, so "the document did not write it" is unknown).
      */}
      {onReverse !== undefined && (
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 4 }}>
          <button
            type="button"
            style={chipButton}
            title={`Swaps source and target and their sides, and reverses the waypoint order${merged ? ` (all ${sources.length} merged edges)` : ""}`}
            onClick={onReverse}
          >
            ⇄ Reverse direction
          </button>
        </div>
      )}

      <div style={rowLabel}>kind</div>
      <KindPicker
        kinds={kindOptions(snapshot.model)}
        active={def.kind}
        onPick={(k) => commitField("kind", (e) => e.kind, defaultKindAsAbsent, k)}
        titlePrefix={sceneEdge.mergedCount > 1 ? `All ${sceneEdge.mergedCount} merged edges: ` : ""}
      />

      {/*
        label and tags (§8.2): io keeps the EdgeString notation (`a -> b : kind #tag | label`) and changes
        only the relevant span (`inPlaceEdgeFieldEdit`). Neither is part of the derived id, so the selection
        survives the commit (R26).
      */}
      <div style={rowLabel}>label</div>
      <CommitInput
        value={draft.label ?? (label.kind === "same" ? (label.value ?? "") : "")}
        placeholder={label.kind === "mixed" ? `Mixed; typing applies to all ${sources.length}` : "(none)"}
        onInput={(v) => write("label", v)}
        onCommit={commitLabel}
        onDiscard={() => write("label", undefined)}
      />

      <div style={rowLabel}>tags</div>
      <TagEditor
        all={tags.all}
        some={tags.some}
        onAdd={(tag) => dispatchIfAny(planAddEdgeTag(sources, tag))}
        onRemove={(tag) => dispatchIfAny(planRemoveEdgeTag(sources, tag))}
        suggestions={documentTags(snapshot.doc)}
        listId={EDGE_TAG_LIST_ID}
        scopeLabel={scope}
      />

      {/* "auto" is expressed in YAML as field deletion (default = minimal file). resolve fills it with
          `fromSide ?? "auto"`, so the document value comes up as "auto", and for picking it again to be a
          no-op, **both sides must be compared through the same projection** ([[inspectorEdits]]). */}
      <div style={rowLabel}>Source side (fromSide)</div>
      <SegmentGroup
        options={SIDES}
        active={def.fromSide}
        onPick={(v) => commitField("fromSide", (e) => e.fromSide, autoAsAbsent, v)}
      />

      <div style={rowLabel}>Target side (toSide)</div>
      <SegmentGroup
        options={SIDES}
        active={def.toSide}
        onPick={(v) => commitField("toSide", (e) => e.toSide, autoAsAbsent, v)}
      />

      {/* `active` is the **document value** (`def.routing`): `def.style.routing` is the effective value with
          the kind default applied, so it is always filled and cannot express "the document did not write it"
          (that was the cause of #15). */}
      <div style={rowLabel}>
        Routing{" "}
        {def.routing === undefined && <span style={muted}>· kind default: {def.style.routing}</span>}
      </div>
      <SegmentGroup
        options={ROUTINGS}
        active={def.routing ?? "inherit"}
        onPick={(v) => commitField("routing", (e) => e.routing ?? "inherit", inheritAsAbsent<RoutingMode>, v)}
      />

      <div style={rowLabel}>Waypoints</div>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ flex: 1 }}>
          {def.waypoints.length > 0 ? `${def.waypoints.length}` : "None; drag the edge to add one"}
        </span>
        {def.waypoints.length > 0 && (
          <button
            style={chipButton}
            // Routing consumes only the representative edge's waypoints, so only it is updated (no propagation to
            // merged sources). The button shows only when `length > 0`, so no same-value check is needed.
            onClick={() => onDispatch([{ op: "edge.set", id: sceneEdge.id, field: "waypoints", value: undefined }])}
          >
            Remove all
          </button>
        )}
      </div>
    </InspectorPanel>
  );
}
