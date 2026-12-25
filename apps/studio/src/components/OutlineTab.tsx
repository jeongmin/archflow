/**
 * Palette tab B: outline (03-ux §1.3). Document hierarchy tree + reparenting DnD + edge list.
 *
 * It exists as **an alternative path for operations that are hard on the canvas** (wording from the
 * spec). Moving a node between containers in a deep hierarchy requires hitting narrow gaps and header
 * bands precisely on the canvas (#37 documented that limit), while in the tree you just drop between
 * rows.
 *
 * All calculation is in `outline.ts` (pure) and `reparent.ts` (policy); this file only does
 * **drawing and events**. Tree collapse is local state of this component: §5.2 nails it down as
 * *"independent of collapse in the outline tree"*. Mixing it with the store's `sessionCollapsed`
 * would collapse the diagram just because the tree was collapsed.
 *
 * DnD uses HTML5 (the same means as palette tiles). There is no reason to implement it with pointer
 * events: no coordinate conversion is needed as on the canvas, and the insertion line between rows is
 * drawn with CSS.
 */
import { memo, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from "react";
import { ACCENT, INK, LINE, STATE, SURFACE } from "@archflow/core";
import { getIconDataUri } from "@archflow/icons";
import type { NodeId, Rect } from "@archflow/core";
import { muted, rowLabel } from "./inspectorShell.js";
import {
  allContainers,
  edgeRows,
  outlineRows,
  resolveDrop,
  withAncestorsExpanded,
  zoneAt,
  type DropZone,
  type EdgeRow,
  type OutlineRow,
} from "./outline.js";
import { planReparent } from "./reparent.js";
import { isOutside } from "./insertionIndex.js";
import type { CanvasApiRef } from "../canvasApi.js";
import { nodeRect, selectionBounds } from "../camera.js";
import type { EditorSnapshot, EditorStore } from "../store/editorStore.js";
import type { SelectionTarget } from "../selectionVisibility.js";
import { visibleTarget } from "../selectionVisibility.js";

/** Row height: indentation, insertion line and scroll calculations are all based on this value. */
const ROW_H = 24;
const INDENT = 12;

/** If this MIME is present it is an outline row drag, distinguished from a palette tile drag. */
const OUTLINE_DND_MIME = "application/x-archflow-outline-node";

export interface OutlineTabProps {
  store: EditorStore;
  snapshot: EditorSnapshot;
  selection: readonly SelectionTarget[];
  /** `additive` = `Mod/Shift` click (toggle, §1.3, §3.1). */
  onSelect(next: SelectionTarget, additive?: boolean): void;
  canvasApiRef: CanvasApiRef;
}

export function OutlineTab({ store, snapshot, selection, onSelect, canvasApiRef }: OutlineTabProps) {
  const model = snapshot.model;
  const scene = snapshot.scene;
  /** Tree expansion state: local (not put in the store, §5.2). */
  const [expanded, setExpanded] = useState<ReadonlySet<NodeId>>(() => new Set());
  /**
   * The row being dragged, kept **as both state and ref**. State is for drawing (dimming the dragged
   * row, opening the top-level zone) and **the ref decides**: `dragover` cannot read
   * `dataTransfer.getData` (the browser empties it), and **the state update made by dragstart may not
   * have been applied yet**. What actually broke when deciding by state: not knowing what was dragged,
   * it asked with the target row itself, so **droppable rows showed as red rejection** (measured). A ref
   * does not wait for render, so that window does not exist.
   */
  const [drag, setDrag] = useState<{ id: NodeId } | null>(null);
  const dragIdRef = useRef<NodeId | null>(null);
  const [over, setOver] = useState<{ rowId: NodeId | null; zone: DropZone; ok: boolean } | null>(null);

  /**
   * **A container seen for the first time starts expanded.** "Expand all on first load" was not enough:
   * opening a file replaces the store but this component does not unmount, so the new document's
   * containers all came out collapsed, and a container just made from the palette came out closed too.
   * Conversely, re-expanding on every document change would revive what the user collapsed after one
   * keystroke. Basing it on "have I seen it" makes all three right at once.
   */
  const seen = useRef<Set<NodeId>>(new Set());
  useEffect(() => {
    const fresh: NodeId[] = [];
    for (const id of allContainers(model)) if (!seen.current.has(id)) fresh.push(id);
    if (fresh.length === 0) return;
    for (const id of fresh) seen.current.add(id);
    setExpanded((cur) => {
      const next = new Set(cur);
      for (const id of fresh) next.add(id);
      return next;
    });
  }, [model]);

  // Multi-selection: row highlight uses the set, ancestor auto-expand runs for **all** of them.
  const selectedNodeIds = useMemo(
    () => new Set(selection.filter((t) => t.kind === "node").map((t) => t.id)),
    [selection],
  );
  const selectedEdgeIds = useMemo(
    () => new Set(selection.filter((t) => t.kind === "edge").map((t) => t.id)),
    [selection],
  );
  const selectedNodeId = selectedNodeIds.size === 1 ? [...selectedNodeIds][0]! : null;
  /**
   * When a selection comes from the canvas, its row must be visible: with a collapsed ancestor the row
   * does not exist.
   *
   * `model` is **not** in deps. `resolve` returns a new object every time (no memo), so this effect
   * would rerun on every document change, and then **ancestors the user collapsed would reopen on every
   * edit** (the 👁 toggle also goes through `recompute`, so same path). The model is read through a ref
   * to get the latest value while staying out of the rerun triggers: the only thing this effect must
   * react to is **selection change**.
   */
  const modelRef = useRef(model);
  modelRef.current = model;
  // Expand ancestors of **all** selected: expanding only one in a multi-selection hides other rows.
  const expandKey = [...selectedNodeIds].join(",");
  useEffect(() => {
    if (expandKey === "") return;
    setExpanded((cur) => {
      let next = cur;
      for (const id of expandKey.split(",")) next = withAncestorsExpanded(modelRef.current, next, id);
      return next;
    });
  }, [expandKey]);

  const rows = useMemo(
    () =>
      outlineRows({
        model,
        scene,
        expanded,
        ...(snapshot.viewState.hidden === undefined ? {} : { manualHidden: snapshot.viewState.hidden }),
      }),
    [model, scene, expanded, snapshot.viewState.hidden],
  );
  const edges = useMemo(() => edgeRows(model, scene), [model, scene]);

  function focusNode(id: NodeId): void {
    const r = nodeRect(scene, id);
    if (r !== null) canvasApiRef.current?.focusRect(r);
  }

  /**
   * `dragId` comes **from `DataTransfer`**, not React state (`drag`). Read from state, drop works only
   * after the update made by dragstart is applied, and only the speed of a human hand guarantees that
   * order (reproduced in one tick with synthetic events, `drag` is still `null` and the drop silently
   * vanishes: caught by measurement). Palette drop also treats `getData` as the source of truth for the
   * same reason. In `dragover` the browser empties `getData`, so only there is state used (it is a
   * preview, so being wrong does not affect the commit).
   */
  function commitDrop(dragId: NodeId, rowId: NodeId | null, zone: DropZone): void {
    dragIdRef.current = null;
    setDrag(null);
    setOver(null);
    if (dragId === "") return;
    const target = resolveDrop({ model, dragId, rowId, zone });
    if (target === null) return;
    const cur = nodeRect(scene, dragId);
    const plan = planReparent({
      model,
      // bake (#81): outline DnD also writes positions under a free parent, so same contract as the canvas.
      scene: snapshot.scene,
      writable: snapshot.writableNodes,
      nodeId: dragId,
      parentId: target.parentId,
      index: target.index,
      // The position to keep is **where it is now**: the canvas gives the mouse drop point, but the tree has
      // no coordinates. Just a different anchor under the same contract, so the on-screen position is kept
      // even when moving under a free parent.
      anchor: cur === null ? null : { x: cur.x, y: cur.y },
      toRelativeIn: (parentId, absolute) => store.toRelativePositionIn(parentId, absolute),
    });
    if (!plan.ok) return; // Cycle and domain: `resolveDrop` already filtered these, so this is hard to reach
    void store.dispatch(plan.ops);
  }

  if (model === null) return <div style={{ ...muted, lineHeight: 1.6 }}>Loading the document…</div>;

  return (
    <div>
      <div style={{ ...rowLabel, marginTop: 0 }}>Hierarchy {rows.length > 0 && <span style={muted}>({rows.length})</span>}</div>
      <div
        aria-label="Document hierarchy"
        /**
         * Clear the preview on leaving the tree. Without this the last insertion line stays, so releasing
         * where there is no drop handler does nothing while the screen still says "it goes here".
         * `dragleave` also fires **when entering child elements**, so relatedTarget is not trusted and it
         * checks whether the pointer really left this rectangle: the guard the canvas palette drop uses.
         */
        onDragLeave={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          if (isOutside({ x: r.left, y: r.top, w: r.width, h: r.height }, { x: e.clientX, y: e.clientY })) setOver(null);
        }}
      >
        {rows.map((row) => (
          <Row
            key={row.id}
            row={row}
            selected={selectedNodeIds.has(row.id)}
            dragging={drag?.id === row.id}
            over={over?.rowId === row.id ? over : null}
            onSelect={(additive) => {
              // Use **the same narrowing** as edge rows. Sending a raw id for an invisible node (collapsed
              // descendant, hidden) gives a ghost selection: only the status bar says "1 node selected", the
              // inspector is blank and there is no canvas ring (App filters it with `pruneSelection`). Narrowing
              // selects the visible ancestor instead.
              const narrowed = visibleTarget(snapshot.doc, scene, { kind: "node", id: row.id });
              if (narrowed !== null) onSelect(narrowed, additive);
            }}
            onToggleExpand={() =>
              setExpanded((cur) => {
                const next = new Set(cur);
                if (!next.delete(row.id)) next.add(row.id);
                return next;
              })
            }
            onToggleHidden={() => void store.toggleHidden(row.id)}
            onFocus={() => focusNode(row.id)}
            onDragStart={() => {
              dragIdRef.current = row.id;
              setDrag({ id: row.id });
            }}
            onDragEnd={() => {
              dragIdRef.current = null;
              setDrag(null);
              setOver(null);
            }}
            onDragOverRow={(zone) => {
              const dragId = dragIdRef.current;
              // If it is not known what is being dragged, **show no preview**: asking with the target row itself
              // always judges a cycle, so droppable rows look rejected.
              if (dragId === null) return;
              setOver({ rowId: row.id, zone, ok: resolveDrop({ model, dragId, rowId: row.id, zone }) !== null });
            }}
            onDropRow={(zone, dragId) => commitDrop(dragId, row.id, zone)}
            active={drag !== null}
          />
        ))}
      </div>

      {/* Empty area below the tree = top-level end. Without it there is no place to take a node out. */}
      <div
        data-testid="outline-root-dropzone"
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(OUTLINE_DND_MIME)) return;
          e.preventDefault();
          setOver({ rowId: null, zone: "into", ok: true });
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes(OUTLINE_DND_MIME)) return;
          e.preventDefault();
          commitDrop(e.dataTransfer.getData(OUTLINE_DND_MIME), null, "into");
        }}
        style={{
          height: drag === null ? 8 : 28,
          margin: "2px 0 0",
          borderRadius: 4,
          border: drag === null ? undefined : `1px dashed ${over?.rowId === null ? ACCENT.base : LINE.border}`,
          background: drag !== null && over?.rowId === null ? ACCENT.soft : undefined,
          fontSize: 10,
          color: INK.muted,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {drag !== null && "Move to the top level"}
      </div>

      <div style={rowLabel}>
        Edges <span style={muted}>({edges.length})</span>
      </div>
      {edges.length === 0 ? (
        <div style={{ ...muted, lineHeight: 1.6 }}>No edges.</div>
      ) : (
        <div>
          {edges.map((e) => (
            <EdgeRowView
              key={e.id}
              row={e}
              selected={selectedEdgeIds.has(e.id)}
              onPick={(additive) => {
                // Selecting the document id as is gives a **ghost selection** on merged or lifted edges (only the
                // status bar says "1 edge", inspector blank). Narrow to the scene id space: the function SourcePanel
                // uses.
                const narrowed = visibleTarget(snapshot.doc, scene, { kind: "edge", id: e.id });
                if (narrowed === null) return;
                onSelect(narrowed, additive);
                const r = selectionBounds(scene, [narrowed]);
                if (r !== null) {
                  canvasApiRef.current?.focusRect(r);
                }
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

interface RowProps {
  row: OutlineRow;
  selected: boolean;
  dragging: boolean;
  over: { zone: DropZone; ok: boolean } | null;
  active: boolean;
  /** `additive` = `Mod/Shift` click: toggle selection (§1.3:124). */
  onSelect(additive: boolean): void;
  onToggleExpand(): void;
  onToggleHidden(): void;
  onFocus(): void;
  onDragStart(): void;
  onDragEnd(): void;
  onDragOverRow(zone: DropZone): void;
  onDropRow(zone: DropZone, dragId: NodeId): void;
}

function RowImpl({
  row,
  selected,
  dragging,
  over,
  active,
  onSelect,
  onToggleExpand,
  onToggleHidden,
  onFocus,
  onDragStart,
  onDragEnd,
  onDragOverRow,
  onDropRow,
}: RowProps) {
  /** Pointer location in the row → zone. An expanded container absorbs the bottom band into `into`. */
  const zoneOf = (e: ReactDragEvent): DropZone => {
    const r = e.currentTarget.getBoundingClientRect();
    const ratio = r.height === 0 ? 0.5 : (e.clientY - r.top) / r.height;
    return zoneAt(ratio, {
      canAcceptInto: row.container,
      suppressAfter: row.container && row.expanded && row.childCount > 0,
    });
  };

  const lineColor = over?.ok === false ? STATE.danger.strong : ACCENT.base;
  return (
    <div
      className="af-outline-row"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(OUTLINE_DND_MIME, row.id);
        e.dataTransfer.setData("text/plain", row.id); // Some browsers do not start a drag with only a custom MIME
        e.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(OUTLINE_DND_MIME)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        onDragOverRow(zoneOf(e));
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes(OUTLINE_DND_MIME)) return;
        e.preventDefault();
        onDropRow(zoneOf(e), e.dataTransfer.getData(OUTLINE_DND_MIME));
      }}
      style={{
        position: "relative",
        display: "flex",
        alignItems: "center",
        gap: 4,
        height: ROW_H,
        paddingLeft: 2 + row.depth * INDENT,
        paddingRight: 2,
        borderRadius: 4,
        cursor: active ? "grabbing" : "grab",
        opacity: dragging ? 0.4 : row.hidden ? 0.45 : 1,
        // The selection mark is in **the same language** as the source panel's selection block (8% tint + 2px
        // left bar).
        background: selected ? ACCENT.wash : over?.zone === "into" ? ACCENT.soft : undefined,
        boxShadow: selected
          ? `inset 2px 0 0 0 ${ACCENT.base}`
          : over?.zone === "into"
            ? `inset 0 0 0 1px ${lineColor}`
            : undefined,
      }}
    >
      {/* Insertion line: placed on the top or bottom edge of the row. Absolute, so no layout jump. */}
      {(over?.zone === "before" || over?.zone === "after") && (
        <div
          data-testid="outline-insert-line"
          style={{
            position: "absolute",
            left: 2 + row.depth * INDENT,
            right: 2,
            [over.zone === "before" ? "top" : "bottom"]: -1,
            height: 2,
            background: lineColor,
            pointerEvents: "none",
          }}
        />
      )}

      {/* Collapse triangle: containers only. Leaves keep the space too, so labels stay aligned. */}
      {row.container ? (
        <button
          type="button"
          aria-label={`${row.label} ${row.expanded ? "Collapse" : "Expand"}`}
          aria-expanded={row.expanded}
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpand();
          }}
          style={{
            flex: "0 0 auto",
            width: 14,
            height: 14,
            padding: 0,
            border: "none",
            background: "none",
            cursor: "pointer",
            color: INK.muted,
            fontSize: 9,
            lineHeight: "14px",
          }}
        >
          {row.expanded ? "▼" : "▶"}
        </button>
      ) : (
        <span style={{ flex: "0 0 auto", width: 14 }} />
      )}

      <NodeIcon icon={row.icon} container={row.container} />

      <button
        type="button"
        onClick={(e) => onSelect(e.shiftKey || e.metaKey || e.ctrlKey)}
        aria-current={selected}
        title={`${row.label} (${row.id})`}
        style={{
          flex: 1,
          minWidth: 0,
          display: "flex",
          alignItems: "baseline",
          gap: 4,
          border: "none",
          background: "none",
          padding: 0,
          cursor: "pointer",
          fontFamily: "inherit",
          fontSize: 12,
          textAlign: "left",
          color: INK.strong,
        }}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.label}</span>
        {row.label !== row.id && (
          <span style={{ flex: "0 0 auto", fontSize: 10, color: INK.muted }}>({row.id})</span>
        )}
      </button>

      {/* Actions shown only on hover: `:hover` cannot be expressed inline, so styles.css handles it.
          While manually hidden they are always visible (otherwise there is no way to find the undo). */}
      <span className={row.manuallyHidden ? "af-outline-actions af-outline-actions-pinned" : "af-outline-actions"}>
        <IconButton
          label={row.manuallyHidden ? "Unhide" : "Hide"}
          onClick={onToggleHidden}
          active={row.manuallyHidden}
        >
          {row.manuallyHidden ? "🚫" : "👁"}
        </IconButton>
        <IconButton label="Show on canvas" onClick={onFocus}>
          ◎
        </IconButton>
      </span>
    </div>
  );
}

const Row = memo(RowImpl);

/** 12px icon (§1.3). Unregistered keys and no icon get a grey glyph: a blank misaligns labels. */
function NodeIcon({ icon, container }: { icon?: string; container: boolean }) {
  const uri = icon === undefined ? "" : getIconDataUri(icon);
  if (uri !== "") {
    return <img src={uri} alt="" width={12} height={12} style={{ flex: "0 0 auto", objectFit: "contain" }} />;
  }
  return (
    <span
      aria-hidden
      style={{
        flex: "0 0 auto",
        width: 12,
        height: 12,
        borderRadius: 2,
        border: `1px solid ${container ? INK.faint : LINE.border}`,
        background: container ? "transparent" : SURFACE.sunken,
      }}
    />
  );
}

function IconButton({
  label,
  onClick,
  active,
  children,
}: {
  label: string;
  onClick(): void;
  active?: boolean;
  children: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      style={{
        width: 18,
        height: 18,
        padding: 0,
        border: "none",
        borderRadius: 3,
        background: active === true ? ACCENT.soft : "none",
        cursor: "pointer",
        fontSize: 10,
        lineHeight: "18px",
        color: INK.muted,
      }}
    >
      {children}
    </button>
  );
}

/** Edge row: §1.3 "flat list: `from → to · kind`". */
function EdgeRowView({ row, selected, onPick }: { row: EdgeRow; selected: boolean; onPick(additive: boolean): void }) {
  return (
    <button
      type="button"
      aria-current={selected}
      onClick={(e) => onPick(e.shiftKey || e.metaKey || e.ctrlKey)}
      title={row.visible ? `${row.from} → ${row.to} · ${row.kind}` : "This edge is not on screen right now (merged, promoted, or hidden)"}
      style={{
        width: "100%",
        display: "flex",
        alignItems: "center",
        gap: 6,
        height: ROW_H,
        padding: "0 2px",
        border: "none",
        borderRadius: 4,
        background: selected ? ACCENT.wash : "none",
        boxShadow: selected ? `inset 2px 0 0 0 ${ACCENT.base}` : undefined,
        cursor: "pointer",
        fontFamily: "inherit",
        fontSize: 11,
        textAlign: "left",
        color: INK.strong,
        opacity: row.visible ? 1 : 0.45,
      }}
      className="af-outline-row"
    >
      <span style={{ flex: "0 0 auto", width: 14, height: 3, borderRadius: 2, background: row.color }} />
      <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {row.from} → {row.to}
      </span>
      <span style={{ flex: "0 0 auto", fontSize: 10, color: INK.muted }}>{row.kind}</span>
    </button>
  );
}
