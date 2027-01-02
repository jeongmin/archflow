import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { INK, LINE, STATE, SURFACE, plural } from "@archflow/core";
import "@xyflow/react/dist/style.css";
import { watchFile, type FilePort, type WatchHandle } from "@archflow/io";
import { toSvg, toStandaloneHtml } from "@archflow/export";
import fixtureYaml from "../../../examples/shop.en.arch.yaml?raw";
import { createEditorStore, type EditorStore } from "./store/editorStore.js";
import { useEditorStore } from "./useEditorStore.js";
import { DraftFilePort } from "./draftFilePort.js";
import { FsaFilePort } from "./fsaFilePort.js";
import { Toolbar } from "./components/Toolbar.js";
import { DiagnosticsPanel } from "./components/DiagnosticsPanel.js";
import { ChromiumBanner } from "./components/ChromiumBanner.js";
import { ConflictBanner } from "./components/ConflictBanner.js";
import { Canvas } from "./components/Canvas.js";
import { EdgeInspector } from "./components/EdgeInspector.js";
import { NodeInspector } from "./components/NodeInspector.js";
import { MultiInspector } from "./components/MultiInspector.js";
import { InspectorDock } from "./components/InspectorDock.js";
import { StatusBar } from "./components/StatusBar.js";
import { SourcePanel } from "./components/SourcePanel.js";
import {
  applyClick,
  edgeIdsOf,
  nodeIdsOf,
  pruneSelection,
  visibleTarget,
  type SelectionTarget,
} from "./selectionVisibility.js";
import type { NodeId, ResolvedEdge, Vec2 } from "@archflow/core";
import { contentOffset, resolveOptions, toLayoutOptions } from "@archflow/layout";
import { getPanels, MIN_SUPPORTED_WIDTH, panelForShortcut, setPanelOpen, setViewportNarrow, subscribePanels, togglePanel } from "./panels.js";
import { modKeyBelongsToEditor, normalizeKey } from "./keys.js";
import { closeTopOverlay, escapeStep, overlayCount, yieldsToEditor } from "./escape.js";
import { Palette } from "./components/Palette.js";
import { planNodeCreation, resolvePaletteItem } from "./components/nodeCreation.js";
import { describeDeletion, planDeletion } from "./components/deletion.js";
import { describeAlign, describeSpacing, planAlign, planEvenSpacing, type AlignOp, type SpacingAxis } from "./components/alignment.js";
import { describeGroup, describeUngroup, describeUngroupLabel, groupScope, planGroup, planUngroup } from "./components/grouping.js";
import { countSiblingOverlaps, describeBake, describeNewOverlap, type BakePlan } from "./components/bake.js";
import { planCreationBake, planFreeMove, planResizeCommit } from "./components/freeMove.js";
import { describeDuplicate, planDuplicate } from "./components/duplicate.js";
import { describeNudge, planNudge } from "./components/nudgeMove.js";
import { nudgeForShortcut } from "./nudge.js";
import { createEditQueue, createNudgeCoalescer, type EditQueue, type NudgeJob } from "./editQueue.js";
import { planReparent } from "./components/reparent.js";
import { describeUnbake, planUnbake } from "./components/unbake.js";
import { armLayoutAnimation, capturePlacements } from "./components/layoutAnimation.js";
import { describeLayoutMode, planLayoutMode, type LayoutTarget } from "./components/layoutMode.js";
import { describeEdgeKind, planEdgeKind, planEdgeReverse } from "./components/edgeEdits.js";
import { describeWaypointCommit, planWaypointCommit } from "./components/waypointEdits.js";
import { describeLabelCommit, labelEditScope, planLabelCommit, type LabelEditEntry } from "./components/labelEditing.js";
import {
  cycleSibling,
  describeContext,
  exitContext,
  filterToContext,
  isInContext,
  planContextEntry,
  pruneContext,
  resolveClick,
  selectAllInContext,
  type ContextId,
} from "./components/selectionContext.js";
import { alignForShortcut } from "./align.js";
import { cameraForShortcut, nodeRect, selectionBounds, type CameraCommand } from "./camera.js";
import { documentTitle } from "./unsaved.js";
import { createAutoSaver } from "./autoSave.js";
import { getSettings, setSettings, subscribeSettings } from "./settings.js";
import { ShortcutSheet } from "./components/ShortcutSheet.js";
import { CommandPalette } from "./components/CommandPalette.js";
import { buildCommands, type CommandActions } from "./commands.js";
import { loadRecent, pushRecent, saveRecent, type PaletteCommand } from "./commandPalette.js";
import { getTheme, setTheme, subscribeTheme, watchSystemTheme } from "./theme.js";
import { describeRename, planRename } from "./components/renameNode.js";
import { connectEscapeState } from "./components/connectDrag.js";
import { cycleKind, kindOptions, normalizeKind, DEFAULT_KIND, type ConnectMode } from "./components/edgeCreation.js";
import type { CanvasApiRef } from "./canvasApi.js";

const FIXTURE_NAME = "shop.en.arch.yaml";

/**
 * Minimum width the canvas keeps even when the source panel is widened (#87). From the canvas cell
 * lower bound (320), set to **the canvas width the default 40% leaves** (320 × 0.6 = 192): so the
 * layout at default width is the same as before at any window size, and this bound only makes a
 * user-widened source panel give way in narrow windows.
 */
const CANVAS_MIN_WIDTH = 192;
const supportsFsAccess = typeof window !== "undefined" && typeof window.showOpenFilePicker === "function";

/**
 * Whether focus is currently on a **canvas node**: the condition for intercepting `Tab` and for the
 * `Esc` blur (#78).
 *
 * A module-scope function (not a hook): the event handler must ask the DOM at that moment, and if it
 * were held in React state, focus and state would be off by one frame.
 */
function activeIsCanvasNode(): boolean {
  const el = document.activeElement as HTMLElement | null;
  return el !== null && el.classList?.contains("react-flow__node") === true;
}

function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const YAML_FILES = [{ description: "archflow YAML", accept: { "text/yaml": [".yaml", ".yml"] as string[] } }];

/** Where the starting document goes on its first save ([[draftFilePort]]). */
async function createFile(name: string, content: string): Promise<FilePort | null> {
  if (window.showSaveFilePicker) {
    return new FsaFilePort(await window.showSaveFilePicker({ suggestedName: name, types: YAML_FILES }));
  }
  downloadText(name, content, "text/yaml");
  return null;
}

/**
 * Creates the entry point of an imperative edit: takes arguments and queues the body (`once`) in
 * [[editQueue]]. The body must plan **against the state at run time**, after the previous edit is
 * applied, and `await` the dispatch (without waiting, the next task starts before layout and the
 * queue is meaningless).
 */
function useQueued<A extends unknown[]>(queue: EditQueue, once: (...args: A) => Promise<unknown>): (...args: A) => void {
  return useCallback((...args: A) => void queue.enqueue(() => once(...args)), [queue, once]);
}

export function App() {
  const [draft] = useState(() => new DraftFilePort(FIXTURE_NAME, fixtureYaml, createFile));
  const [store, setStore] = useState<EditorStore>(() => createEditorStore(draft));
  const snapshot = useEditorStore(store);
  // Panel collapsing belongs to uiStore (04 §3.1): palette 248 / inspector 304 / source panel (§2.1),
  // kept in localStorage. The toolbar also reads the same store directly, not through props.
  const panels = useSyncExternalStore(subscribePanels, getPanels);
  const settings = useSyncExternalStore(subscribeSettings, getSettings);
  const theme = useSyncExternalStore(subscribeTheme, getTheme);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  /**
   * Command palette (§6 · `Mod+K`): `null` = closed. `seq` creates a new component on reopening: when a
   * command switches to `@` or `:` mode (`Go to node…`), the input has to start afresh with that
   * prefix.
   */
  const [palette, setPalette] = useState<{ input: string; seq: number } | null>(null);
  const paletteRef = useRef(palette);
  paletteRef.current = palette;
  /** Focus before the palette opened: restored on close (keeps keyboard flow from a canvas node). */
  const paletteReturnFocus = useRef<HTMLElement | null>(null);
  /** Recently used commands (§6 *"recent use weighting"*): kept in localStorage. */
  const [recentCommands, setRecentCommands] = useState(loadRecent);
  const openPalette = useCallback((input = "") => {
    if (paletteRef.current === null) {
      const el = document.activeElement;
      paletteReturnFocus.current = el instanceof HTMLElement && el !== document.body ? el : null;
    }
    setPalette((cur) => ({ input, seq: (cur?.seq ?? 0) + 1 }));
  }, []);
  /**
   * Closes and returns focus, **synchronously**, because a chosen command may take focus right away
   * (`Edit label` opens an input). Deferring the return to the next tick would steal focus back from
   * the input that just opened.
   */
  const closePalette = useCallback(() => {
    const el = paletteReturnFocus.current;
    paletteReturnFocus.current = null;
    setPalette(null);
    if (el?.isConnected === true) el.focus({ preventScroll: true });
  }, []);
  // Unapplied candidate error count in the source panel (§2.1): null = no candidate/no errors. Used by
  // the banner and status bar.
  const [sourceErrors, setSourceErrors] = useState<number | null>(null);
  // The node and edge inspectors share one overlay slot, so exclusivity is fixed in the state type.
  // The §2.2 loop cut (spec `origin: 'sync'`) is handled with a **one-shot flag inside the source
  // panel**: putting a marker on this state would freeze that selection as "no scroll" forever.
  const [rawSelection, setRawSelection] = useState<readonly SelectionTarget[]>([]);
  /**
   * The **selection context** (§3.3 · #61): `null` = root. **Independent** of selection: clearing the
   * selection keeps the scope (§3.1 *"click empty canvas → deselect (keep the context)"*), and moving
   * the context leaves the selection as is.
   *
   * It lives **here**, not in the store (`ViewState`). The context is pure UI state that is in neither
   * the document nor the scene contract, and putting it in `ViewState` would make it a compile input,
   * rebuilding the scene on every context move: the opposite direction of the cache that lets view
   * switching skip ELK (R37). The **cleanup duty is the same** instead: the `contextId` below is the
   * value after `pruneContext` (the same class as `pruneActiveView` in #75).
   */
  const [rawContextId, setRawContextId] = useState<ContextId>(null);
  /**
   * The **node being label-edited in place** (§3.1 · #66): `null` = not editing. There are four entry
   * points (double click · `Enter` · `F2` · right after `Mod+G`), so App holds the state and the canvas
   * draws it.
   */
  const [editingLabelId, setEditingLabelId] = useState<NodeId | null>(null);
  /** Latest rename state: a queued `Mod+G` checks whether renaming opened after the key press. */
  const editingLabelRef = useRef<NodeId | null>(null);
  editingLabelRef.current = editingLabelId;

  /**
   * **The single source of truth for selection.** What is not on screen is not selected: it is removed
   * when a node disappears (undo, external change) or is hidden by view projection or collapse (scene
   * keeps hidden nodes, only flagged).
   *
   * This derivation used to have **three branches** that differed: only nodes had a guard, edges had
   * none, and the status bar received the **unguarded original**. So when a selected node collapsed,
   * the status bar said "1 node selected" while the inspector said "Nothing selected" (measured).
   * Multi-selection multiplies that mismatch by N, so it is computed once here and **every consumer
   * gets the same thing**.
   */
  const selection = useMemo(
    () => pruneSelection(snapshot.scene, rawSelection),
    [snapshot.scene, rawSelection],
  );
  const selectedNodeIds = useMemo(() => nodeIdsOf(selection), [selection]);
  const selectedEdgeIds = useMemo(() => edgeIdsOf(selection), [selection]);
  /**
   * The live context. When the document changes (delete, undo, external reload, collapse) a dead id may
   * remain, so it is lowered to the nearest valid ancestor every time: same place and reason as
   * `pruneSelection`.
   *
   * `doc` is passed too: a **deleted** node is not in the scene, so its ancestors cannot be asked from
   * the scene. But the `doc` seen here already reflects the deletion, so that case falls to the root: a
   * safe fallback, and "you are outside now" is more honest than keeping the context one level up
   * (`selectionContext.test.ts` pins both orders).
   */
  const contextId = useMemo(
    () => pruneContext(snapshot.doc, snapshot.scene, rawContextId),
    [snapshot.doc, snapshot.scene, rawContextId],
  );
  const setContextId = setRawContextId;
  /** Latest context, so callbacks stay stable references (same reason as `selectionRef`). */
  const contextRef = useRef<ContextId>(contextId);
  contextRef.current = contextId;

  /** The single inspector and resize handles appear only when there is exactly one. */
  const soleNodeId = selection.length === 1 && selectedNodeIds.length === 1 ? selectedNodeIds[0]! : null;
  const soleEdgeId = selection.length === 1 && selectedEdgeIds.length === 1 ? selectedEdgeIds[0]! : null;

  const setSelection = useCallback(
    (t: SelectionTarget | null) => setRawSelection(t === null ? [] : [t]),
    [],
  );
  /**
   * The result of one click (§3.1). `null` = click on empty canvas → deselect.
   *
   * **Accepting `null` is part of the contract**: Canvas's `onPaneClick` and the rubber band absorber
   * send it. When that branch was first left out, clicking the empty canvas made `applyClick` read
   * `null.kind` and **the whole app went blank** (measured in a real browser; unit tests look only at
   * pure functions and missed it).
   *
   * **Since #61 what is hit is not necessarily the target.** `resolveClick` lifts it to §3.1's *"the
   * topmost among the direct children of the current selection context"*, and outside the context moves
   * the context to that element's parent per §3.3. Only `deep` (`Alt+click`, R42) skips that rule. It
   * is resolved **here**, not in the canvas, because other selection paths such as the outline and
   * source sync must not follow the same rule: they point at a definition directly, so lifting to the
   * scope would select something other than what the user picked.
   */
  const clickSelect = useCallback(
    (t: SelectionTarget | null, additive = false, deep = false) => {
      if (t === null) {
        setRawSelection([]); // Click on empty canvas: §3.1 "deselect (keep the context)"
        return;
      }
      const r = resolveClick({ scene: store.getState().scene, contextId: contextRef.current, hit: t, deep });
      if (r.contextChanged) setContextId(r.contextId);
      setRawSelection((cur) => applyClick(cur, r.target, additive));
    },
    [store],
  );
  /**
   * Rubber band result: replaces everything at once (calling toggle N times runs setState N times).
   *
   * §3.1 defines the band as *"intersecting direct children of the current context"*. RF returns them
   * regardless of depth (measured), so they are **filtered** here, not lifted (`filterToContext`
   * comment: lifting collapses N→1).
   */
  const selectMany = useCallback(
    (ids: readonly string[]) => {
      const raw = ids.map((id) => ({ kind: "node", id }) as SelectionTarget);
      setRawSelection(filterToContext(store.getState().scene, contextRef.current, raw));
    },
    [store],
  );
  const selectNode = useCallback((id: string | null) => setSelection(id ? { kind: "node", id } : null), [setSelection]);
  /**
   * Latest selection: a ref to fix callbacks to `[store]`. Same reason `createFromPalette` reads
   * `store.getState()` (children wrapped in `memo` avoid rerendering during drag only if references are
   * stable).
   */
  const selectionRef = useRef<readonly SelectionTarget[]>(selection);
  selectionRef.current = selection;

  /**
   * **The queue for imperative edits** ([[editQueue]]). Commands where one input is one edit
   * (duplicate, nudge, palette create, delete, group, align) must plan against the state **after** the
   * previous edit is applied. The model and scene a plan reads update only after the async `recompute`
   * following `dispatch`, so if a second rapid input plans against the old state, moves are lost (3
   * arrow presses → 1px), the same id is used twice (E202: `Mod+D`, `Mod+G`, palette) and something
   * already deleted is deleted again (E999: `Delete`, `Mod+Shift+G`). All measured (2026-09-30).
   *
   * There is one rule: **a queued task behaves exactly as if its input had arrived after the previous
   * edit finished.** So targets are rechecked at run time (drop the gone ones, end quietly if none
   * remain), and tasks that change the selection update the ref at once with `selectNow`.
   *
   * Gesture ends (drag, resize, waypoint) and typing commits (inspector, label, source panel) are not
   * queued: they happen once per action, so the rapid-fire condition does not arise.
   */
  const [editQueue] = useState(createEditQueue);
  /**
   * Changes the selection **now**, both state and ref. The ref is updated on render, but the next queued
   * task can run before the render, so changing only the state makes it read the old selection (rapid
   * `Mod+D` duplicated the original again and stacked it on the first copy).
   */
  const selectNow = useCallback((next: readonly SelectionTarget[]) => {
    setRawSelection(next);
    selectionRef.current = next;
  }, []);

  /**
   * Palette item → add a node to the document (§1.3). The policy lives in `planNodeCreation`; here only
   * **apply and select**. Four unimplemented features need the same policy (canvas reparent, outline
   * reparenting, duplicate, group), so assembling it in the UI layer would mean copy and paste then.
   *
   * It reads `store.getState()` instead of closing over `snapshot`: deps stay `[store]`, so this
   * callback is a stable reference, and the palette, being `memo`, avoids rerendering during node drag
   * (60 frames per second) (harmless with 5 items, but pure waste per frame once a 200-icon catalog is
   * attached).
   */
  const createFromPaletteOnce = useCallback(
    async (item: NonNullable<ReturnType<typeof resolvePaletteItem>>, at: Vec2 | null) => {
      const { model, scene } = store.getState();
      const plan = planNodeCreation({
        model,
        scene,
        item,
        at,
        toRelative: (parentId, absolute) => store.toRelativePositionIn(parentId, absolute),
      });
      /**
       * **Creation freezes siblings too** (#81). Just adding the new node to the ELK input relays out the
       * existing siblings, even if the parent is auto (that container's auto size spreads upward and shakes
       * the free ancestor level, measured +112px). `bakeScan` skips auto levels themselves, so no dead
       * coordinates appear. What is frozen is **the existing siblings**, not the new node.
       */
      const bake = planCreationBake({
        model,
        scene,
        writable: store.getState().writableNodes,
        parentId: plan.parentId,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      if (!(await store.dispatch([...bake.ops, ...plan.ops]))) return;
      const msg = describeBake(bake);
      if (msg !== null) announceRef.current(msg);
      selectNow([{ kind: "node", id: plan.id }]);
    },
    [store, selectNow],
  );
  const createFromPalette = useCallback(
    (key: string, dropAt: Vec2 | null) => {
      const item = resolvePaletteItem(key);
      if (item === null) return;
      // A click creates at the **viewport center** per §1.3: without a position ELK puts it somewhere and
      // you get "where did the node I just made go" (between 18 existing nodes it may be off screen).
      // The spot is decided **at press time**: moving the view while queued keeps that screen's center.
      const at = dropAt ?? canvasApiRef.current?.viewportCenter() ?? null;
      void editQueue.enqueue(() => createFromPaletteOnce(item, at));
    },
    [editQueue, createFromPaletteOnce],
  );
  /**
   * Delete (#54): the policy lives in `planNodeDeletion`/`planEdgeDeletion`; here only **apply,
   * deselect and notify**. The three triggers (key, inspector button, a future outline menu) use the
   * same function.
   *
   * The result is reported by an **after-the-fact banner**. This app has no modal or dialog primitive
   * (the warning modal of §4.2 exists only in the spec), and rather than building one for deletion
   * alone, **saying what happened after doing it** fits this repo's standard of atomic undo ("the side
   * you can revert") better. One exception: rewriting a view does not bring back that view's comments
   * even on undo, so the banner says so.
   */
  const [notice, setNotice] = useState<{ text: string; seq: number } | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const announce = useCallback((text: string) => {
    setNotice((cur) => ({ text, seq: (cur?.seq ?? 0) + 1 }));
    if (noticeTimer.current !== null) clearTimeout(noticeTimer.current);
    // Time is needed to read the undo notice: longer than the connection refusal toast (2.2s).
    noticeTimer.current = setTimeout(() => setNotice(null), 7000);
  }, []);
  useEffect(() => () => { if (noticeTimer.current !== null) clearTimeout(noticeTimer.current); }, []);
  /**
   * A channel for **callbacks declared above** to use `announce`, as palette creation does. Changing the
   * order would break other dependencies above, so a ref detour that leaves hook order alone is used.
   */
  const announceRef = useRef(announce);
  announceRef.current = announce;

  /**
   * **Anchor sharing was broken** (ADR 0006 Phase 2). It may come from choosing [This place only] in the
   * inspector, or from paths **with no UI to choose** (canvas drag, resize, reparent) applying the
   * default policy. Either way the change is not visible on screen (another node is frozen at the old
   * value), so it must be reported.
   *
   * The opposite ([All N shared places]) is not reported: the user just clicked it and the result is all visible.
   */
  const announcedBreak = useRef(0);
  const sharingBreak = snapshot.sharingBreak;
  useEffect(() => {
    if (sharingBreak === null || sharingBreak.seq === announcedBreak.current) return;
    announcedBreak.current = sharingBreak.seq;
    announce(`YAML anchor sharing was broken; ${plural(sharingBreak.count, "other place keeps", "other places keep")} the old value · Mod+Z to undo`);
  }, [sharingBreak, announce]);

  /**
   * **A position-keeping merge dropped something** (R32 `coords`). Reported for the same reason: the
   * user believes "my positions were kept", but positions of nodes whose parent changed in the file are
   * values of another frame and are dropped.
   */
  const announcedDropped = useRef(0);
  const coordsDropped = snapshot.coordsDropped;
  useEffect(() => {
    if (coordsDropped === null || coordsDropped.seq === announcedDropped.current) return;
    announcedDropped.current = coordsDropped.seq;
    announce(`Dropped ${plural(coordsDropped.count, "position")} because the parent changed in the file; those nodes follow the file's layout`);
  }, [coordsDropped, announce]);

  const deleteSelectionOnce = useCallback(
    async (targets: readonly SelectionTarget[]) => {
      const { model, scene } = store.getState();
      // What an earlier edit (rapid `Delete`) already removed is not selected: pressed with a gap, the
      // selection would have been empty and nothing would happen, so end quietly if none remain.
      const live = pruneSelection(scene, targets);
      if (live.length === 0) return;
      // Plan the **union at once**: calling per target and concatenating makes two view ops overwrite each
      // other and produces an E205 document with a successful face (see the table in `planDeletion`).
      const plan = planDeletion({
        model,
        scene,
        nodeIds: nodeIdsOf(live),
        edgeIds: edgeIdsOf(live),
      });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      // Report **only when applied**: io refusals such as the anchor guard do not throw and show up as
      // `opError`, so assuming success makes the "Deleted" banner lie (measured in a real browser).
      await store.dispatch(plan.ops).then((applied) => {
        if (!applied) return; // The E999 in the diagnostics panel states the reason
        selectNow([]);
        announce(describeDeletion(plan));
      });
    },
    [store, announce, selectNow],
  );
  const deleteSelection = useQueued(editQueue, deleteSelectionOnce);

  /**
   * Align and distribute (§4.2 · #58): **the same shape** as `deleteSelection`: the policy lives in
   * `planAlign`; here only apply and notify.
   *
   * The banner **reports the bake**. Alignment fixes not only the selection but also the coordinates of
   * the ancestor chain in the document, a change that is invisible on screen and hard to revert (the
   * group is pinned forever and loses the overlap avoidance of auto layout). Overlapping pairs are
   * counted too: alignment matches only one axis, so overlap is a normal result.
   */
  const alignSelectionOnce = useCallback(
    async (op: AlignOp) => {
      const { model, scene, writableNodes } = store.getState();
      const plan = planAlign({
        model,
        scene,
        writable: writableNodes,
        targets: pruneSelection(scene, selectionRef.current),
        op,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      if (plan.ops.length === 0) return; // Already aligned: do not show an empty banner
      await store.dispatch(plan.ops).then((applied) => {
        if (!applied) return; // The E999 in the diagnostics panel states the reason
        announce(describeAlign(plan));
      });
    },
    [store, announce],
  );
  const alignSelection = useQueued(editQueue, alignSelectionOnce);

  /**
   * Starts in-place label editing (#66): all four entry points call this one. Eligibility differs per
   * path, so `entry` is passed too (see the table in [[labelEditing]]).
   *
   * Refusals are **told by banner**: if double-clicking a container does nothing, the user cannot tell
   * whether it is forbidden or broken. But the container refusal on the `dblclick` path is **passed over
   * silently**: context entry already handled that gesture (R24), so a banner would show a refusal
   * message for an action that succeeded.
   */
  const beginLabelEdit = useCallback(
    (nodeId: NodeId, entry: LabelEditEntry) => {
      const { model, scene } = store.getState();
      const r = labelEditScope({ model, scene, nodeId, entry });
      if (!r.ok) {
        if (!(entry === "dblclick" && r.reason === "container")) announce(r.message);
        return;
      }
      setEditingLabelId(r.nodeId);
      editingLabelRef.current = r.nodeId; // So that the next queued task, which runs before render, sees it
    },
    [store, announce],
  );

  /** Cancel: discards the value and closes (`Esc`). */
  const cancelLabelEdit = useCallback(() => setEditingLabelId(null), []);

  /** Commit: no op if the value is unchanged (`planLabelCommit`). The input closes either way. */
  const commitLabel = useCallback(
    (nodeId: NodeId, next: string) => {
      setEditingLabelId(null);
      const ops = planLabelCommit({ model: store.getState().model, nodeId, next });
      if (ops.length === 0) return;
      void store.dispatch(ops).then((applied) => {
        if (applied) announce(describeLabelCommit(nodeId, next));
      });
    },
    [store, announce],
  );

  /**
   * §3.3 context entry: shared by double click (canvas) and `Enter` (keyboard). Refusals are told by
   * banner.
   *
   * **Entering clears the selection.** The direct children of the entered scope are the new selection
   * targets, and what was just selected (= the container entered) is now **outside**. Left in place, the
   * inspector would edit an element outside the scope, and the `Tab` reference point would also point
   * outside the context, starting the first cycle in the wrong place.
   */
  const enterContextAt = useCallback(
    (nodeId: string) => {
      const { scene } = store.getState();
      const plan = planContextEntry({ scene, contextId: contextRef.current, hitId: nodeId });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      setContextId(plan.contextId);
      // §3.1 *"after entering, select the child under the cursor inside it"*: else deselect (the entered
      // container itself was clicked).
      setRawSelection(plan.select === null ? [] : [plan.select]);
      announce(describeContext(scene, plan.contextId));
    },
    [store, announce],
  );

  /** §1.4 breadcrumb segment click = return to that scope. `null` = root. Selection is cleared. */
  const jumpToContext = useCallback(
    (next: ContextId) => {
      setContextId(next);
      setRawSelection([]);
      announce(describeContext(store.getState().scene, next));
    },
    [store, announce],
  );

  /**
   * Waypoint commit (§8.3 · #65): if needed, **pins the endpoint positions too**.
   *
   * `waypoints` are absolute coordinates, so with auto-placed endpoints they go off on every relayout
   * (the spec ignores them then + W308). Ignoring alone would make the shipped editing feature nearly
   * unusable (measured: 1 valid out of 14 fixtures), so the commit creates the precondition: the same
   * reason and the same function as #58's alignment baking before writing coordinates.
   */
  const commitWaypoints = useCallback(
    (edgeId: string, waypoints: readonly Vec2[] | undefined) => {
      const { model, scene, writableNodes } = store.getState();
      const plan = planWaypointCommit({
        model,
        scene,
        writable: writableNodes,
        edgeId,
        waypoints,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      void store.dispatch(plan.ops).then((applied) => {
        if (!applied) return;
        const msg = describeWaypointCommit(plan);
        if (msg !== null) announce(msg);
      });
    },
    [store, announce],
  );

  /**
   * Bulk edge kind change (§8.2 · #60): the same shape as `alignSelection`.
   *
   * The targets are the union of `sources` of the selected scene edges (§4.4 merging): "2 lines
   * selected" can be 5 document edges. The judgment is made **per target**, so no op is emitted for
   * those already of that kind ([[edgeEdits]]).
   */
  const pickEdgeKindOnce = useCallback(
    async (kind: string) => {
      const { model, scene } = store.getState();
      const plan = planEdgeKind({ model, scene, targets: pruneSelection(scene, selectionRef.current), kind });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      await store.dispatch(plan.ops).then((applied) => {
        if (!applied) return;
        announce(describeEdgeKind(plan));
      });
    },
    [store, announce],
  );
  const pickEdgeKind = useQueued(editQueue, pickEdgeKindOnce);

  /**
   * Even spacing (§4.2 · #62): the same shape as `alignSelection`. The only remedy for groups where
   * distribution degenerates (sum of widths larger than the range), so the spec keeps it next to
   * distribute; measured, every free group in the fixtures is that case.
   */
  const evenSpacingOnce = useCallback(
    async (axis: SpacingAxis, gap: number) => {
      const { model, scene, writableNodes } = store.getState();
      const plan = planEvenSpacing({
        model,
        scene,
        writable: writableNodes,
        targets: pruneSelection(scene, selectionRef.current),
        axis,
        gap,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      if (plan.ops.length === 0) return; // Already at that spacing and nothing to freeze: do not show an empty banner
      await store.dispatch(plan.ops).then((applied) => {
        if (!applied) return;
        announce(describeSpacing(plan));
      });
    },
    [store, announce],
  );
  const evenSpacing = useQueued(editQueue, evenSpacingOnce);


  /**
   * **Position gesture commit** (#81): drag, reparent, resize. All three share one contract: freeze
   * (bake) the siblings that would shake before writing positions, send them in one array so they revert
   * together in one undo, and show the banner **only after it is applied**. The canvas gives only
   * geometry; the policy is here (the same shape as `commitWaypoints`).
   *
   * Banner priority: **sharing break comes first** (anchor expansion is an invisible result, so it is
   * more surprising). The store reports it separately as `sharingBreak`, so here only the bake sentence
   * is shown. So that they do not fight over the same 7-second slot, the property that the last
   * `announce` wins is used as is (the sharing break effect runs later).
   */
  const bakeAnnouncer = useCallback(
    (bake: BakePlan, level: string | null, extra: string | null = null) => {
      // Record the overlap count **before** the commit: report only if it grew (overlaps that were already
      // there are not this gesture's fault).
      const { model, scene } = store.getState();
      const before = countSiblingOverlaps(model, scene, level);
      return (applied: boolean) => {
        if (!applied) return false;
        const next = store.getState();
        // `announce` has **one** slot: calling it twice drops the first sentence. So the caller's text
        // (`extra`) is also merged into one line here (the first wiring called twice and lost the bake text).
        const parts = [extra, describeBake(bake), describeNewOverlap(before, countSiblingOverlaps(next.model, next.scene, level))];
        const msg = parts.filter((x): x is string => x !== null).join("  ");
        if (msg !== "") announce(msg);
        return true;
      };
    },
    [store, announce],
  );

  /** The level this node belongs to: the unit for measuring overlap (only siblings are compared). */
  const levelOf = useCallback(
    (nodeId: string) => store.getState().model?.nodes.get(nodeId)?.parentId ?? null,
    [store],
  );

  /**
   * Duplicate (§9.1 `Mod+D` · R25 `Alt+drag`): the policy lives in `planDuplicate`; here only **apply,
   * move the selection and notify**. Both triggers use the same function.
   *
   * **Follows the same contract as creation**: adding the copy to the ELK input relays out existing
   * siblings, so that level is frozen (`planCreationBake`), and growth in overlaps is forecast (#64).
   * Moving the selection to the copy is the same as palette creation: what was just made should be
   * movable or editable right away.
   *
   * The level is **returned by the planner** (`plan.level`). Calling `levelOf` with the copy's id always
   * gives the root because that node is not yet in the document: the first wiring fell into that trap.
   *
   * **Not called directly**: `duplicateSelection` below queues it in [[editQueue]].
   */
  const duplicateOnce = useCallback(
    async (targets: readonly SelectionTarget[], opts: { at?: Vec2 | null; parentId?: NodeId | null }) => {
      const { model, scene, writableNodes } = store.getState();
      const plan = planDuplicate({
        model,
        scene,
        targets,
        ...(opts.at === undefined ? {} : { at: opts.at }),
        ...(opts.parentId === undefined ? {} : { parentId: opts.parentId }),
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      const note = describeDuplicate(plan);
      if (plan.ops.length === 0) {
        if (note !== null) announce(note);
        return;
      }
      const bake = planCreationBake({
        model,
        scene,
        writable: writableNodes,
        parentId: plan.level,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      const report = bakeAnnouncer(bake, plan.level, note);
      if (!report(await store.dispatch([...bake.ops, ...plan.ops]))) return;
      // Rapid `Mod+D`: the next queued task duplicates **the copy** (draw.io/Figma staircase duplication).
      selectNow(plan.ids.map((id) => ({ kind: "node", id }) as SelectionTarget));
    },
    [store, announce, bakeAnnouncer, selectNow],
  );

  /** Duplicate entry point. `targets` `null` uses the selection **at run time** (rapid `Mod+D`). */
  const duplicateSelection = useCallback(
    (targets: readonly SelectionTarget[] | null, opts: { at?: Vec2 | null; parentId?: NodeId | null } = {}) => {
      void editQueue.enqueue(() => duplicateOnce(targets ?? selectionRef.current, opts));
    },
    [editQueue, duplicateOnce],
  );

  /**
   * Keyboard nudge (§4.4): coordinates under a free parent, order under an auto parent. `planNudge`
   * decides the branch.
   *
   * Bake is added only when coordinates are written: reordering does not touch coordinates, so there is
   * no reason to freeze siblings (freezing would leave N coordinates in the document for one reorder).
   *
   * **Not called directly**: `nudgeSelection` below merges rapid presses and queues it in [[editQueue]].
   */
  const nudgeOnce = useCallback(
    async (job: Readonly<NudgeJob>) => {
      const { model, scene, writableNodes } = store.getState();
      const targets = job.targets;
      const plan = planNudge({
        model,
        scene,
        targets,
        dir: job.dir,
        step: job.step,
        times: job.times,
        writable: writableNodes,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      const note = describeNudge(plan);
      if (plan.ops.length === 0) {
        if (note !== null) announce(note);
        return;
      }
      const level = targets[0]?.kind === "node" ? levelOf(targets[0].id) : null;
      const bake = plan.wrotePosition
        ? planCreationBake({
            model,
            scene,
            writable: writableNodes,
            parentId: level,
            toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
          })
        : ({ ops: [], bakedCount: 0, skipped: [] } satisfies BakePlan);
      const report = bakeAnnouncer(bake, level, note);
      report(await store.dispatch([...bake.ops, ...plan.ops]));
    },
    [store, announce, bakeAnnouncer, levelOf],
  );

  /**
   * Nudge input handler: receives one key input. **Created only once**: recreating it loses the pending
   * merged task, so the latest `nudgeOnce` is passed through a ref.
   */
  const nudgeOnceRef = useRef(nudgeOnce);
  nudgeOnceRef.current = nudgeOnce;
  const [nudgeSelection] = useState(() => createNudgeCoalescer(editQueue, (job) => nudgeOnceRef.current(job)));

  const commitMove = useCallback(
    async (nodeId: string, absolute: Vec2): Promise<boolean> => {
      const { model, scene, writableNodes } = store.getState();
      const plan = planFreeMove({
        model,
        scene,
        writable: writableNodes,
        nodeId,
        absolute,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      // `noop` (stays put) is passed over silently: a banner for a 0px drag is noise.
      if (!plan.ok) return false;
      return store.dispatch(plan.ops).then(bakeAnnouncer(plan.bake, levelOf(nodeId)));
    },
    [store, bakeAnnouncer, levelOf],
  );

  const commitReparent = useCallback(
    async (nodeId: string, parentId: string | null, index: number | undefined, anchor: Vec2): Promise<boolean> => {
      const { model, scene, writableNodes } = store.getState();
      const plan = planReparent({
        model,
        scene,
        writable: writableNodes,
        nodeId,
        parentId,
        ...(index === undefined ? {} : { index }),
        anchor,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      if (!plan.ok) {
        // Staying put (`noop`) is a normal result: no refusal message.
        if (plan.reason !== "noop") announce(plan.message);
        return false;
      }
      return store.dispatch(plan.ops).then(bakeAnnouncer(plan.bake, parentId));
    },
    [store, announce, bakeAnnouncer],
  );

  const commitResize = useCallback(
    async (nodeId: string, size: { w: number; h: number } | null, origin: Vec2 | null): Promise<boolean> => {
      const { model, scene, writableNodes } = store.getState();
      const plan = planResizeCommit({
        model,
        scene,
        writable: writableNodes,
        nodeId,
        sizeOp: size === null ? null : { op: "node.set", id: nodeId, field: "size", value: size },
        origin,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      if (!plan.ok) return false;
      return store.dispatch(plan.ops).then(bakeAnnouncer(plan.bake, levelOf(nodeId)));
    },
    [store, bakeAnnouncer, levelOf],
  );

  /**
   * Return to auto layout (#81-D): the opposite of bake. Without this, bake is a one-way ticket.
   */
  const unbakeOnce = useCallback(
    async (nodeId: string, scope: "self" | "children") => {
      if (!store.getState().model?.nodes.has(nodeId)) return; // An earlier edit removed the node
      const plan = planUnbake({ model: store.getState().model, nodeId, scope });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      await store.dispatch(plan.ops).then((applied) => {
        if (applied) announce(describeUnbake(plan));
      });
    },
    [store, announce],
  );
  const unbake = useQueued(editQueue, unbakeOnce);

  const announceStaleDrag = useCallback(() => {
    announce("The move was canceled because the file changed while you were dragging. Drag again");
  }, [announce]);

  /**
   * Layout conversion (§4.3 · #63): the same shape as `alignSelection`. The policy lives in
   * `planLayoutMode`, and **four entry points share it**: toolbar `Layout ▾` (§4.2), inspector `Layout`
   * mode segment (§1.5), the multi-selection inspector and the command palette (`Convert to row` etc.,
   * [[commands]]).
   *
   * The multi-selection path creates a new container (§4.3:570), so it finishes like grouping: selects
   * it and opens the inspector so the label can be fixed (same reason as the comment in
   * `groupSelection`; no focus given).
   */
  const pickLayoutModeOnce = useCallback(
    async (target: LayoutTarget) => {
      const { model, scene, doc, writableNodes } = store.getState();
      const plan = planLayoutMode({
        model,
        scene,
        writable: writableNodes,
        targets: pruneSelection(scene, selectionRef.current),
        target,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
        contentOffsetOf: (def) => contentOffset(def, resolveOptions(toLayoutOptions(doc?.defaults?.layout))),
      });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      // Conversion animation (§4.3 · #73): captures **the current on-screen positions**. Canvas plays 200ms
      // from them on the next snapshot. A refused conversion never gets here, so nothing is armed.
      armLayoutAnimation(capturePlacements(scene));
      await store.dispatch(plan.ops).then((applied) => {
        if (!applied) return;
        if (plan.created) {
          selectNow([{ kind: "node", id: plan.containerId }]);
          setPanelOpen("inspector", true);
        }
        announce(describeLayoutMode(plan));
      });
    },
    [store, announce, selectNow],
  );
  const pickLayoutMode = useQueued(editQueue, pickLayoutModeOnce);

  /**
   * Group / Ungroup (§4.2 · #59): same shape as `alignSelection`.
   *
   * Grouping is a single `node.wrap` (#67; before that, io threw on the op, so it was composed from
   * existing ops). Ungrouping needs cascades over edges and views, so it is a move + `planDeletion`
   * rather than `node.unwrap` ([[grouping]] `planUngroup`).
   *
   * After grouping, the new container is **selected and the inspector opened**. The spec (§4.2) asks
   * to *"enter inline label editing immediately"*, but this repo has **no inline editing primitive at
   * all** (#66). 03-ux §1.3 already records the same idea as a convention: *"select it right after
   * creating it, so the label can be fixed in the inspector straight away"*.
   *
   * **Focus is not moved into the label input.** If it were, an immediate `Mod+Z` would go to the
   * browser's **input undo** instead of the store (the Mod handler in this file returns early for
   * `INPUT`), so the group just created could not be undone, and the banner saying `Mod+Z to undo`
   * right there would be false. Undo is the safety net of this repo, so it outranks focus convenience.
   */
  const groupSelectionOnce = useCallback(async (editingAtPress: NodeId | null) => {
    // Yield if name editing opened after the press: had the user paused between presses, the second
    // `Mod+G` would have gone to the name input just opened ([[keys]] `modKeyBelongsToEditor`).
    // The second of two rapid presses keeps that meaning behind the queue.
    if (editingLabelRef.current !== editingAtPress) return;
    const { model, scene, doc, writableNodes } = store.getState();
    const plan = planGroup({
      model,
      scene,
      writable: writableNodes,
      targets: pruneSelection(scene, selectionRef.current),
      toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      contentOffsetOf: (def) => contentOffset(def, resolveOptions(toLayoutOptions(doc?.defaults?.layout))),
    });
    if (!plan.ok) {
      announce(plan.message);
      return;
    }
    await store.dispatch(plan.ops).then((applied) => {
      if (!applied) return;
      selectNow([{ kind: "node", id: plan.containerId }]);
      setPanelOpen("inspector", true);
      announce(describeGroup(plan));
      // §4.2:587 *"enter inline label editing immediately"*: the new container has a default name, so let
      // the user fix it right away. #59 only got as far as "select + open the inspector"; #66 does the rest.
      beginLabelEdit(plan.containerId, "group");
    });
  }, [store, announce, selectNow, beginLabelEdit]);
  const groupSelection = useCallback(() => {
    const editingAtPress = editingLabelRef.current;
    void editQueue.enqueue(() => groupSelectionOnce(editingAtPress));
  }, [editQueue, groupSelectionOnce]);

  const ungroupSelectionOnce = useCallback(
    async (containerId: string) => {
      const { model, scene, doc } = store.getState();
      if (!model?.nodes.has(containerId)) return; // An earlier edit (a rapidly repeated `Mod+Shift+G`) already ungrouped it
      const plan = planUngroup({
        model,
        scene,
        doc,
        containerId,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      await store.dispatch(plan.ops).then((applied) => {
        if (!applied) return;
        selectNow([]);
        announce(describeUngroup(plan));
      });
    },
    [store, announce, selectNow],
  );
  const ungroupSelection = useQueued(editQueue, ungroupSelectionOnce);

  /** Ungroup button label: states the cascade before the press (the #54 convention, no modal). */
  const ungroupLabelFor = (containerId: string): string => {
    const { model, scene, doc } = store.getState();
    return describeUngroupLabel(
      planUngroup({
        model,
        scene,
        doc,
        containerId,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      }),
    );
  };

  /**
   * View deletion (#54): there is no cascade (nothing refers to a view). Instead, **if it was the
   * active view, we must go back to `All`**: `view.remove` is a document op and leaves
   * `viewState.activeViewId` alone, and if a dead id stays there, no chip in the toolbar looks active
   * and the status bar shows the name of a view that does not exist (measured).
   *
   * **The store now does the same cleanup** (`pruneActiveView` from #75, needed because views can be
   * deleted through the source panel). The one reason to keep it here is that the store's version sits
   * **inside** `recompute`, so when the document has a blocking error the pipeline bails out and skips
   * the cleanup too. An explicit reset holds in that case as well.
   *
   * View state is not put in the history (§9 "switching views is not dirty"), so **undo does not bring
   * the active view back**: the view definition in the document returns, and the user clicks the chip.
   */
  const deleteViewOnce = useCallback(
    async (id: string) => {
      if (!(store.getState().doc?.views ?? []).some((v) => v.id === id)) return; // An earlier edit already deleted it
      const wasActive = store.getState().viewState.activeViewId === id;
      await store.dispatch({ op: "view.remove", id });
      if (wasActive) await store.setActiveView(null);
      setNotice((cur) => ({ text: `Deleted view "${id}" · Mod+Z to undo`, seq: (cur?.seq ?? 0) + 1 }));
    },
    [store],
  );
  const deleteView = useQueued(editQueue, deleteViewOnce);

  /**
   * The button label announces the cascade **before the press**: there is no modal, so the fact is
   * written here. It reads the snapshot, so it is computed on every render, but the planner is pure
   * and O(number of edges).
   */
  const deleteLabelFor = (targets: readonly SelectionTarget[]): string => {
    const { model, scene } = store.getState();
    const plan = planDeletion({
      model,
      scene,
      nodeIds: nodeIdsOf(targets),
      edgeIds: edgeIdsOf(targets),
    });
    if (!plan.ok) return "Delete";
    const extra: string[] = [];
    // Subtract the **number of targeted nodes**: 1 for a single selection, N for a multi-selection.
    const cascadeNodes = plan.removedNodes.length - nodeIdsOf(targets).length;
    if (cascadeNodes > 0) extra.push(`${plural(cascadeNodes, "descendant")}`);
    /**
     * **A targeted edge is not an "also".** `removedEdges` used to be counted as a whole, so selecting
     * one edge and deleting it read `Delete (also 1 edge)`: a sentence that calls the very edge being
     * deleted a side effect.
     *
     * When more edges are removed than were targeted, say so: one line on screen can be N document edges
     * because of a **collapse merge** (`SceneEdge.sources`), and then the fact that one delete removes N
     * lines has to be visible before the press.
     */
    const cascadeEdges = plan.removedEdges.length - plan.explicitEdges.length;
    if (cascadeEdges > 0) extra.push(`${plural(cascadeEdges, "edge")}`);
    if (plan.explicitEdges.length > 1) extra.push(`${plural(plan.explicitEdges.length, "edge line")} in the document`);
    if (plan.rewrittenViews.length > 0) extra.push(`${plural(plan.rewrittenViews.length, "view")} rewritten`);
    return extra.length === 0 ? "Delete" : `Delete (also ${extra.join(" · ")})`;
  };

  /**
   * Connect tool (§8.1): the mode state lives here. The palette button (pinned at the bottom) and
   * canvas clicks must see the **same** state, and the canvas does the hit decision and commit
   * (drag and resize commits already live there).
   */
  const [connect, setConnect] = useState<ConnectMode | null>(null);
  /** Remember the last kind across tool toggles: drawing several edges of one kind is the norm. */
  const lastKind = useRef(DEFAULT_KIND);
  // A new array only when `snapshot.model` changes: the palette is `memo`, so a new array on every
  // render would defeat it.
  const kinds = useMemo(() => kindOptions(snapshot.model), [snapshot.model]);
  const kindNames = useMemo(() => kinds.map((k) => k.name), [kinds]);
  /**
   * If switching files removed the kind, fall back to a safe value. Left as is, creation is rejected
   * with E203 while no swatch is selected in the palette, so the reason is invisible.
   */
  const connectMode = useMemo<ConnectMode | null>(
    () => (connect === null ? null : { ...connect, kind: normalizeKind(kindNames, connect.kind) }),
    [connect, kindNames],
  );

  const toggleConnect = useCallback(() => {
    setConnect((cur) => (cur === null ? { source: null, kind: lastKind.current } : null));
  }, []);
  const setConnectSource = useCallback((nodeId: string | null) => {
    setConnect((cur) => (cur === null ? cur : { ...cur, source: nodeId }));
  }, []);
  /** Port dot drag (#49): the session goes away on drop or cancel. A connect tool left on is untouched. */
  const startConnectDrag = useCallback((nodeId: string) => {
    setConnect({ source: nodeId, kind: lastKind.current, drag: true });
  }, []);
  const endConnectDrag = useCallback(() => {
    setConnect((cur) => (cur?.drag === true ? null : cur));
  }, []);
  const selectKind = useCallback((kind: string) => {
    lastKind.current = kind;
    setConnect((cur) => (cur === null ? cur : { ...cur, kind }));
  }, []);
  /** `Tab` (App) and the wheel during a drag (canvas) use the same cycle. */
  const cycleConnectKind = useCallback(
    (dir: 1 | -1) => {
      if (connectMode !== null) selectKind(cycleKind(kindNames, connectMode.kind, dir));
    },
    [connectMode, kindNames, selectKind],
  );

  // Points only at the store instance of the first render (useRef takes only the first argument).
  // When opening a file later replaces the store, handleOpenFile has already finished load(), so it is
  // not overwritten here again.
  const initialStoreRef = useRef(store);
  const seededRef = useRef(false);
  const watchRef = useRef<WatchHandle | null>(null);
  /** The shortcut handler is registered above the save itself, and always runs the latest one. */
  const saveRef = useRef<() => void>(() => {});
  /**
   * Command channel filled in by the canvas: the only way to touch RF from outside the provider.
   * Palette click creation uses it for the "viewport center" (§1.3), and outline targets and the edge
   * list use it to move the camera.
   */
  const canvasApiRef: CanvasApiRef = useRef(null);
  // This must be state for the status bar to say "Watching file" truthfully: the starting document has no
  // watcher until it is saved to a file.
  const [watching, setWatching] = useState(false);

  /**
   * Runs a camera command (§9.1 · #79): **the only path shared by the shortcuts and the status bar
   * `Zoom %` menu**.
   *
   * `Zoom to selection` with no selection **falls back to zoom to fit**. That beats doing nothing:
   * the user's intent ("show me") degrades naturally, and draw.io does the same for that command.
   * No rejection banner is shown because this is a session action that does not change the document (P2).
   */
  const runCamera = useCallback(
    (cmd: CameraCommand): void => {
      const api = canvasApiRef.current;
      if (api === null) return;
      if (cmd === "reset") return api.resetZoom();
      const rect = cmd === "zoomSelection" ? selectionBounds(store.getState().scene, selectionRef.current) : null;
      if (rect === null) return api.fitAll();
      api.focusRect(rect, "zoom");
    },
    [store],
  );

  /**
   * Source cursor → canvas selection (§2.2). The camera follows only when the setting is on and, like
   * an outline target, **keeps the zoom level**: if the zoom jumped on every line move, nothing could
   * be read.
   */
  const selectFromSource = useCallback(
    (t: SelectionTarget | null): void => {
      setSelection(t);
      if (t === null || !getSettings().cameraSync) return;
      const rect = selectionBounds(store.getState().scene, [t]);
      if (rect !== null) canvasApiRef.current?.focusRect(rect);
    },
    [setSelection, store],
  );

  /**
   * Rename id (§1.5): the commit of the inspector's `id` field.
   *
   * **The selection moves to the new id.** Without that, the inspector points at a missing node right
   * after the rename and goes blank (`pruneSelection` filters it out). The user expects to keep
   * looking at the node that was renamed.
   */
  const renameSelectedNode = useCallback(
    (nodeId: NodeId, newId: string) => {
      const plan = planRename({ model: store.getState().model, id: nodeId, newId });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      if (plan.ops.length === 0) return;
      void store.dispatch(plan.ops).then((applied) => {
        if (!applied) return;
        setRawSelection([{ kind: "node", id: plan.to }]);
        announce(describeRename(plan));
      });
    },
    [store, announce],
  );

  /**
   * Reverse direction (§8.2, #85): the derived id changes to `{to}->{from}~n`, so the selection has to
   * follow the new id. A merged edge flips all of its sources (precedent: #60). The plan is
   * [[edgeEdits]] `planEdgeReverse`.
   *
   * It is queued on [[editQueue]]. The target is read from the **selection at execution time**, not at
   * press time: if the second of two rapid presses held the old id captured at press time, that edge
   * would be gone after the first flip and it would fail. Read at execution time, the second one
   * restores the original direction, just like a press made after a pause.
   */
  const reverseEdgeOnce = useCallback(async () => {
    const { model, scene } = store.getState();
    const ids = edgeIdsOf(pruneSelection(scene, selectionRef.current));
    const se = ids.length === 1 ? scene?.edges.find((e) => e.id === ids[0]) : undefined;
    if (!model || !se) return;
    const sources = se.sources
      .map((id) => model.edges.find((e) => e.id === id))
      .filter((e): e is ResolvedEdge => e !== undefined);
    const plan = planEdgeReverse(model, sources);
    if (plan === null) return;
    await store.dispatch(plan.ops).then((applied) => {
      if (!applied) return;
      selectNow([{ kind: "edge", id: plan.selectId }]);
      announce(
        sources.length > 1
          ? `Reversed the direction of ${sources.length} merged edges`
          : `Reversed the direction: ${se.to} → ${se.from}`,
      );
    });
  }, [store, announce, selectNow]);
  const reverseEdge = useQueued(editQueue, reverseEdgeOnce);

  const hasFile = store !== initialStoreRef.current || draft.hasFile;
  // §7.2 autosave: [[autoSave]] owns the clock; the store owns the disk comparison and conflict check.
  const [autoSaver] = useState(() =>
    createAutoSaver(() =>
      announceRef.current("Autosave failed. Press Mod+S to save; the browser will ask for write permission again"),
    ),
  );
  useEffect(() => {
    autoSaver.update({
      enabled: settings.autoSave,
      // Autosave cannot ask for a file, so the starting document waits for a save by the person.
      ready: snapshot.autoSaveReady && hasFile,
      source: snapshot.source,
      target: store,
    });
  }, [autoSaver, settings.autoSave, snapshot.autoSaveReady, hasFile, snapshot.source, store]);
  useEffect(() => () => autoSaver.stop(), [autoSaver]);

  // When the OS theme changes, follow it only in `system` mode ([[theme]]).
  useEffect(() => watchSystemTheme(), []);

  /**
   * §7.2 save safety net: the **tab title** and the **leave guard**. Both look only at
   * `snapshot.dirty` (that field already sums up the uncommitted source candidate, the doc hash and
   * the source string).
   *
   * Why the guard is needed: autosave is off by default and crash snapshots are not implemented (§7.2),
   * so **an unsaved document disappears without any warning the moment the tab closes**. Measured:
   * there were 0 uses of `beforeunload` in the repo.
   *
   * The listener is attached only while dirty. Attaching it always and branching inside would leave
   * the page permanently marked by the browser as "may block leaving", which prevents back-forward
   * restoration (bfcache).
   */
  useEffect(() => {
    document.title = documentTitle(snapshot.fileName, snapshot.dirty);
  }, [snapshot.fileName, snapshot.dirty]);
  useEffect(() => {
    if (!snapshot.dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent): void => {
      // Modern browsers ignore the message and show their own dialog: `preventDefault` is the contract.
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [snapshot.dirty]);

  /**
   * §1.1: the palette auto-collapses below the minimum supported resolution of 1280×800.
   *
   * Uses `matchMedia`: it fires **only when the threshold is crossed**, so it arrives once even while
   * resize keeps firing during a window drag (a `resize` listener would run every frame). The store
   * does treat re-setting the same value as a no-op, but not calling at all is cheaper.
   *
   * The collapsing itself is done by a derived rule in the store: here we only report "narrow/wide".
   * So this effect has no way to override a palette the user opened by hand at a narrow width.
   */
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return; // Old or non-browser environments
    const mq = window.matchMedia(`(max-width: ${MIN_SUPPORTED_WIDTH - 1}px)`);
    setViewportNarrow(mq.matches);
    const onChange = (e: MediaQueryListEvent): void => setViewportNarrow(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Load the seed (fixture): only once, even with the StrictMode double invocation.
  useEffect(() => {
    if (store !== initialStoreRef.current || seededRef.current) return;
    seededRef.current = true;
    void store.load(fixtureYaml);
  }, [store]);

  // Mod+S / Mod+Z / Mod+Shift+Z
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      const target = e.target as HTMLElement | null;
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      // With Hangul input, letter keys arrive as jamo: map them back to the physical key ([[keys]]).
      const key = normalizeKey(e.key, e.code);
      /**
       * Whether to yield to an editing surface is decided **per key** (#66). It used to return here
       * wholesale for `INPUT`/`TEXTAREA`, so `Mod+S` in an inspector input never reached the app and
       * **the browser's save-page dialog** opened (measured). Details and rationale:
       * [[keys]] `modKeyBelongsToEditor`.
       */
      if (modKeyBelongsToEditor(target, key)) return;
      // §1.1·§2.1 panel toggles are a **table lookup** (Mod+B / Mod+Alt+B / Mod+\): written as branches,
      // the Alt combination gets shadowed by ordering. That trap really existed and was patched by comment.
      const panel = panelForShortcut(key, e.altKey, e.code);
      if (panel !== null) {
        e.preventDefault();
        togglePanel(panel);
      } else if (key === "d") {
        /**
         * §9.1 `Mod+D` duplicate. The browser default is **add bookmark**, so `preventDefault` is required.
         *
         * **When an editing surface has focus, the key is only swallowed.** Duplicating changes the document
         * **structure**, and the reason this same handler yields `g` (group) to the editor is precisely
         * *"the document structure must not change while typing"* ([[keys]] `modKeyBelongsToEditor`). But
         * yielding (returning early) would open the browser's bookmark dialog, and `Mod+S` has already
         * fallen into that trap in this file. So we choose to **block it and do nothing**.
         *
         * `Mod+Shift+D` is not checked separately: the spec assigns nothing to it. If it gets a meaning
         * later, split it with one line here (precedent: `key === "s"` ignored shift, so `Mod+Shift+S`
         * leaked into save).
         */
        e.preventDefault();
        if (!yieldsToEditor(target)) duplicateSelection(null);
      } else if (key === "g" && e.shiftKey) {
        /**
         * **Check `Mod+Shift+G` before `Mod+G`.** The precedent is right here in this file: `key === "s"`
         * ignores shift, so `Mod+Shift+S` just leaks into save. Ordering prevents that.
         *
         * The browser default is find previous/next, so `preventDefault` is required (`Mod+F` of §9.1 is not
         * implemented, so having the browser find bar open is a normal scenario).
         */
        e.preventDefault();
        if (soleNodeId !== null) ungroupSelection(soleNodeId);
      } else if (key === "g") {
        e.preventDefault();
        groupSelection();
      } else if (key === "a") {
        /**
         * **Select all** (§3.1): *"all direct children of the current context"*. #61 introduced contexts, so
         * this now follows the spec exactly (it used to be narrowed to the root, with the reason noted here).
         *
         * Leaving out descendants keeps to the spec's "direct children". Picking a container moves its whole
         * subtree with it (delete, hide), so listing descendants separately would also be redundant.
         */
        e.preventDefault();
        setRawSelection(selectAllInContext(snapshot.scene, contextId));
      } else if (key === ".") {
        /**
         * **Collapse toggle** (§5.2 trigger ② · §9.1). It does **the same thing** as the toolbar
         * `Collapse/Expand` button, whose tooltip advertises `Mod+.` although nothing was bound to it
         * (backlog #71).
         *
         * It does **not** yield to the source panel (contenteditable). The `z`, `a` and `g` yields above
         * exist because of CM's own history, text selection and document structure changes respectively,
         * but session collapse is **view state that does not touch the document** (§10.1, not dirty), so it
         * belongs with the panel toggles. CM does not use `Mod+.` either.
         *
         * `normalizeKey` passes non-letter keys through as they are, so `.` arrives unchanged ([[keys]]).
         * `Mod+Shift+.` has `key` `>` and does not match here: unshifted only, as intended.
         */
        e.preventDefault();
        if (soleNodeId !== null) void store.toggleSessionCollapse(soleNodeId);
      } else if (key === "k") {
        /**
         * §6 command palette. The browser default is **address bar search** (Chrome/Edge `Ctrl+K`), so
         * `preventDefault` is required. It also opens from inside input fields: like save, it means the same
         * wherever it is pressed (`modKeyBelongsToEditor` yields only `z`, `a` and `g`), and closing returns
         * focus to that field. While open, the palette receives `Mod+K` first and closes (its box stops the
         * key); the closing branch here is for when focus is outside the box.
         */
        e.preventDefault();
        if (paletteRef.current === null) openPalette();
        else closePalette();
      } else if (key === "s") {
        e.preventDefault();
        saveRef.current();
      } else if (key === "z" && e.shiftKey) {
        e.preventDefault();
        void store.redo();
      } else if (key === "z") {
        e.preventDefault();
        void store.undo();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [store, snapshot.scene, soleNodeId, contextId, groupSelection, ungroupSelection, duplicateSelection, openPalette, closePalette]);

  /**
   * **`Esc` arbiter** (§3.3 priority · #77): the **only place** in this app that consumes `Esc`.
   *
   * There used to be four consumers and **zero keyboard `stopPropagation` calls in the whole repo**,
   * so one press was eaten by two or more at once (repro: select 2 nodes → `E` → `Layout ▾` → `Esc` =
   * menu closed **+** tool turned off). Now overlays attach no listener and only register with
   * `pushOverlay`; the order is decided by the pure function [[escape]] `escapeStep`.
   *
   * It must be in the **capture phase**: in the bubble phase it would compete with other window
   * listeners by registration order (which changes whenever an effect re-registers; pressing `E`
   * really does flip it), and we must receive it first and stop it for "only one" to hold. Call
   * `stopPropagation` only when it was consumed; on `none`, others' default behavior is not blocked.
   *
   * ② Cancelling inline editing is **owned by the editing surface**, so it yields via
   * `yieldsToEditor` (see the comment there).
   */
  useEffect(() => {
    function onEscape(e: KeyboardEvent): void {
      if (e.key !== "Escape" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (yieldsToEditor(e.target)) return; // ②: the element's own handler deals with it
      const action = escapeStep({
        overlays: overlayCount(),
        connect: connectEscapeState(connect),
        selection: selectionRef.current.length,
        inContext: contextRef.current !== null,
        // ⑤ has no owner: no code sets `viewState.focus` yet (the `F` key and focus badge are unimplemented).
        focusMode: false,
      });
      if (action === "none") return;
      e.preventDefault();
      e.stopPropagation();
      switch (action) {
        case "overlay":
          closeTopOverlay();
          return;
        case "connect-source":
          setConnect((cur) => (cur === null ? cur : { ...cur, source: null }));
          return;
        case "connect-off":
          setConnect(null);
          return;
        case "deselect":
          setRawSelection([]);
          // Release focus too (#78): this is the **only keyboard way out** of the canvas. `Tab` is
          // intercepted for sibling cycling while a node has focus (§3.1), so without it the user is trapped.
          if (activeIsCanvasNode()) (document.activeElement as HTMLElement).blur();
          return;
        case "exit-context": {
          const next = exitContext(store.getState().scene, contextRef.current);
          setContextId(next);
          announce(describeContext(store.getState().scene, next));
          return;
        }
        case "exit-focus":
          // Unreachable (`focusMode: false` above): when an owner appears, put the release here.
          return;
      }
    }
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, [connect, store, announce]);

  /**
   * Connect tool keys (§8.1 · §9.1): `E` toggles, `Tab` cycles the kind. (`Esc` belongs to the
   * arbiter above.)
   *
   * Kept separate from the shortcut effect above: that one is for `Mod` combinations only (returns
   * immediately on `!mod`) and this one is for **bare keys**. Mixing them in one handler would mean
   * lifting that early return, which puts every existing branch at risk.
   *
   * `Tab` is intercepted only while the tool is on; otherwise browser focus movement is left alone.
   * The tool can always be left with `Esc`, so there is no trap.
   */
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable === true) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // This handler does not deal with `Esc`: the dedicated **capture-phase arbiter** owns it (#77,
      // effect below).
      /**
       * §3.3 `Enter` = enter the context of the selected container · `Shift+Enter` = select the parent.
       *
       * The editing row of §9.1 also assigns `Enter` to **label editing** (along with F2). The branch is
       * decided by **target type**: a container is entered (§3.3), a leaf gets label editing (same rule as
       * the leaf branch of the double-click row in §3.1). Label editing is unimplemented (#66), so for now
       * a leaf shows that reason in a banner. `F2` can simply be used for label editing when #66 arrives,
       * so it is not caught here.
       */
      if (e.key === "Enter") {
        e.preventDefault();
        if (e.shiftKey) {
          // Select parent: moves the selection up. The context is not touched (§3.3 only mentions selection).
          const sole = selectionRef.current.length === 1 ? selectionRef.current[0] : undefined;
          if (sole === undefined || sole.kind !== "node") return;
          const parent = store.getState().scene?.nodes.find((n) => n.id === sole.id)?.parentId ?? null;
          if (parent === null) announce("Already at the top level; there is no parent to go up to");
          else setRawSelection([{ kind: "node", id: parent }]);
          return;
        }
        const sole = selectionRef.current.length === 1 ? selectionRef.current[0] : undefined;
        if (sole === undefined || sole.kind !== "node") return;
        /**
         * A container enters its context (§3.3); a leaf gets **label editing** (editing row of §9.1 · #66).
         * `labelEditScope` decides the branch, so the type is not asked again here: two copies would diverge.
         */
        const scene = store.getState().scene;
        const isContainer = scene?.nodes.find((n) => n.id === sole.id)?.isContainer === true;
        if (isContainer) enterContextAt(sole.id);
        else beginLabelEdit(sole.id, "enter");
        return;
      }
      /**
       * §9.1 `F2` = edit label, **unconditionally**. It is the only key that edits a container label
       * (double-click and `Enter` are taken by context entry). So unlike `Enter`, it does not ask the type.
       */
      if (e.key === "F2") {
        e.preventDefault();
        const sole = selectionRef.current.length === 1 ? selectionRef.current[0] : undefined;
        if (sole !== undefined && sole.kind === "node") beginLabelEdit(sole.id, "f2");
        return;
      }
      /**
       * §3.1 `Tab` / `Shift+Tab` = cycle through siblings in the current context.
       *
       * **The connect tool takes it first**: the split is not at the `connect !== null` branch above but
       * in the `Tab` handling below (kind cycling, the edge row of §9.1). Sibling cycling happens only
       * while the tool is off.
       *
       * `preventDefault` is required: RF puts `tabIndex=0` on every node (measured), so without blocking,
       * browser focus movement happens **as well**. The price is that Tab cannot reach the UI chrome while
       * the canvas has focus; the ways out are `Esc` (clears the selection, focus goes to body) and the
       * mouse. A roving tabindex is the right answer, but it is filed separately as an accessibility item
       * (#78).
       */
      /**
       * **Intercept only when a canvas node has focus** (#78). Elsewhere it is the browser's default tab
       * navigation; otherwise the toolbar and inspector cannot be reached by keyboard (which would defeat
       * the point of adding a roving tabindex).
       *
       * The way **out** of the canvas: `Esc` (clear selection) releases focus, so the next `Tab` behaves
       * by default.
       */
      if (e.key === "Tab" && connect === null && activeIsCanvasNode()) {
        e.preventDefault();
        const next = cycleSibling(
          store.getState().scene,
          contextRef.current,
          selectionRef.current,
          e.shiftKey ? -1 : 1,
        );
        if (next !== null) setRawSelection([{ kind: "node", id: next }]);
        return;
      }
      /**
       * The three §9.1 cameras (`Shift+1`/`2`/`0`, #79). Checked **before** `E` and `H`: those two are
       * single-letter lookups and do not collide with digits, but the camera is an unconditional action
       * that ignores the selection, so putting it first reads better. It is a table lookup for the same
       * reason as [[align]] and [[panels]]: written as branches, the Shift combination gets shadowed by
       * ordering, and that trap has already bitten once for real in this repo.
       */
      // §9.1 cheat sheet. The physical key of `?` differs by layout, so it is matched by character.
      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      const camera = cameraForShortcut(e.key, e.shiftKey, e.code);
      if (camera !== null) {
        e.preventDefault();
        runCamera(camera);
        return;
      }
      // With a Hangul input source, letter keys arrive as **jamo** (`ㄷ`): looking only at `e.key` fails
      // silently. Map back to the physical key (`e.code`) ([[keys]]): `Mod+\` once hit the same trap.
      if (normalizeKey(e.key, e.code) === "e") {
        e.preventDefault();
        toggleConnect();
        return;
      }
      // §5.6 hide individually: select, then `H`; `Shift+H` shows all. Session state, so not dirty.
      if (normalizeKey(e.key, e.code) === "h") {
        e.preventDefault();
        if (e.shiftKey) void store.clearHidden();
        // Toggle the whole selection: hiding only one of a multi-selection leaves the user wondering why the
        // rest stay.
        else for (const id of selectedNodeIds) void store.toggleHidden(id);
        return;
      }
      /**
       * **Keyboard nudge** (§4.4). It is a table lookup for the same reason as [[align]] and [[camera]].
       *
       * The guard at the top of this handler already filters out `Mod` and `Alt`
       * (`if (e.ctrlKey || e.metaKey || e.altKey) return`), so only bare arrows and `Shift+arrows` get
       * here. RF's own arrow movement is turned off (`disableKeyboardA11y` · `nodesFocusable={false}`), so
       * there are not two paths.
       *
       * `preventDefault` is called **only when there is a selection**. Without one, arrows should be the
       * browser's default scroll: swallowing keys on an empty canvas makes the page look frozen.
       */
      const nudge = nudgeForShortcut(e.key, e.shiftKey, e.code);
      if (nudge !== null) {
        if (selection.length === 0) return;
        e.preventDefault();
        nudgeSelection(nudge.dir, nudge.step, selectionRef.current);
        return;
      }
      /**
       * **Delete** (#54). 03-ux §9.1 binds only `Delete`, but Mac keyboards lack that key (Fn+Delete), so
       * `Backspace` is accepted too: a spec extension. It is also React Flow's default delete key, so
       * Canvas turns RF's side off with `deleteKeyCode={null}` (to avoid two paths).
       *
       * No IME concern (it is not a letter key that arrives as jamo). The input guard is already at the
       * top of this handler.
       */
      if (e.key === "Delete" || e.key === "Backspace") {
        if (selection.length === 0) return;
        e.preventDefault();
        deleteSelection(selection);
        return;
      }
      if (e.key === "Tab" && connect !== null) {
        e.preventDefault();
        cycleConnectKind(e.shiftKey ? -1 : 1);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleConnect, cycleConnectKind, connect, store, selectedNodeIds, selection, deleteSelection, enterContextAt, announce, runCamera, nudgeSelection]);

  /**
   * **Align shortcuts** (§6:723): a third, `Alt`-only handler.
   *
   * It leaves the gates of the other two **alone**: the Mod handler has `if (!mod) return`, the bare
   * key handler has `if (e.ctrlKey || e.metaKey || e.altKey) return`. The latter's early `altKey`
   * return is the **only thing** preventing collisions between `Alt+H`↔`H` (hide individually) and
   * `Alt+Shift+H`↔`Shift+H` (show all hidden), so adding an Alt branch there would make the two
   * features swallow each other.
   *
   * `preventDefault` must be called: on macOS, Alt+letter types special characters and, depending on
   * the browser, opens menus.
   */
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable === true) return;
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const op = alignForShortcut(e.key, e.shiftKey, e.code);
      if (op === null) return;
      e.preventDefault();
      alignSelection(op);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [alignSelection]);

  useEffect(() => {
    return () => {
      watchRef.current?.stop();
    };
  }, []);

  const watch = useCallback((port: FilePort, target: EditorStore) => {
    watchRef.current?.stop();
    setWatching(true);
    watchRef.current = watchFile(port, (_version) => {
      void (async () => {
        const latest = await port.read();
        await target.externalChange(latest.content);
      })();
    });
  }, []);

  const handleSave = useCallback(async () => {
    const isNewFile = store === initialStoreRef.current && !draft.hasFile;
    try {
      await store.save();
    } catch (e) {
      // Cancelling the file dialog is a choice, and the document still says "Unsaved".
      if (e instanceof DOMException && e.name === "AbortError") return;
      announceRef.current(`Not saved: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    if (isNewFile && draft.hasFile) watch(draft, store);
  }, [store, draft, watch]);
  saveRef.current = () => void handleSave();

  const handleOpenFile = useCallback(async () => {
    if (!window.showOpenFilePicker) return;
    try {
      const [handle] = await window.showOpenFilePicker({
        types: YAML_FILES,
      });
      if (!handle) return;
      const port = new FsaFilePort(handle);
      const { content } = await port.read();
      const nextStore = createEditorStore(port);
      await nextStore.load(content);
      watch(port, nextStore);
      setSelection(null);
      // Turn the connect tool off too: holding a node of the previous document as the source would get the
      // first click rejected as a "missing node".
      setConnect(null);
      setStore(nextStore);
    } catch {
      // E.g. the user cancelled the picker: ignore.
    }
  }, []);

  const exportSvg = useCallback(() => {
    if (!snapshot.scene) return;
    downloadText(`${snapshot.fileName.replace(/\.arch\.ya?ml$/, "")}.svg`, toSvg(snapshot.scene, { motion: true }), "image/svg+xml");
  }, [snapshot.scene, snapshot.fileName]);

  const exportHtml = useCallback(() => {
    if (!snapshot.scene) return;
    const html = toStandaloneHtml(snapshot.scene, {
      title: snapshot.fileName,
      sourceYaml: snapshot.source,
      motion: true,
    });
    downloadText(`${snapshot.fileName.replace(/\.arch\.ya?ml$/, "")}.html`, html, "text/html");
  }, [snapshot.scene, snapshot.fileName, snapshot.source]);

  /**
   * Executor of palette commands: every line calls **the same function as the shortcuts and toolbar**.
   * A separate execution path for the palette would make the same command behave differently per entry
   * point (only one side would do the banner, queueing or bake).
   */
  const paletteActions: CommandActions = {
    openFile: () => void handleOpenFile(),
    save: () => void handleSave(),
    exportSvg,
    exportHtml,
    undo: () => void store.undo(),
    redo: () => void store.redo(),
    duplicate: () => duplicateSelection(null),
    deleteSelection: () => deleteSelection(selectionRef.current),
    editLabel: (id) => beginLabelEdit(id, "f2"),
    toggleConnect,
    selectAll: () => setRawSelection(selectAllInContext(store.getState().scene, contextRef.current)),
    deselect: () => setRawSelection([]),
    selectParent: (id) => setRawSelection([{ kind: "node", id }]),
    /**
     * Expanded selection (same variant, tag, neighbors) can spill outside the current context. If all of
     * it is inside, keep the context; if even one is outside, go out to the root: staying in a scope with
     * an out-of-scope element selected means the next click picks something unrelated to that selection.
     */
    selectTargets: (targets) => {
      const scene = store.getState().scene;
      const ctx = contextRef.current;
      if (ctx !== null && !targets.every((t) => t.kind !== "node" || isInContext(scene, ctx, t.id))) {
        setContextId(null);
      }
      selectNow(targets);
      announce(`Selected ${plural(targets.length, "item")}`);
    },
    align: alignSelection,
    evenSpacing,
    group: groupSelection,
    ungroup: ungroupSelection,
    layoutMode: pickLayoutMode,
    toggleOthers: () =>
      void store.setOthersOverride((store.getState().viewState.othersOverride ?? "dim") === "hide" ? "dim" : "hide"),
    toggleCollapse: (id) => void store.toggleSessionCollapse(id),
    setAllCollapsed: (collapsed) =>
      void store.setAllSessionCollapsed(collapsed).then((n) =>
        announce(
          n === 0
            ? collapsed ? "Everything is already collapsed" : "Everything is already expanded"
            : `${collapsed ? "Collapsed" : "Expanded"} ${plural(n, "container")} on screen only; the file is unchanged`,
        ),
      ),
    hideSelection: () => {
      for (const id of nodeIdsOf(selectionRef.current)) void store.toggleHidden(id);
    },
    clearHidden: () => void store.clearHidden(),
    camera: runCamera,
    togglePanel,
    // The source panel scrolls to the selected block when it opens (§2.2): opening it is enough.
    revealSource: () => setPanelOpen("source", true),
    setSettings,
    setTheme,
    setDiagramMode: (mode) =>
      void store.setThemeMode(mode).then((applied) => {
        if (applied) announce(`Diagram colors: ${mode}`);
      }),
    showShortcuts: () => setShortcutsOpen(true),
    switchMode: (prefix) => openPalette(prefix),
  };

  /** Run a command: close, bump to recent, execute. In this order `Go to node…` can reopen the palette. */
  const runPaletteCommand = (cmd: PaletteCommand, arg?: number): void => {
    closePalette();
    setRecentCommands((cur) => {
      const next = pushRecent(cur, cmd.id);
      saveRecent(next);
      return next;
    });
    cmd.run(arg);
  };

  /**
   * `@` go to node: selects it and moves the camera (zoom level kept, as with outline targets).
   *
   * If the chosen node is **not on screen**, e.g. inside a collapsed container, the nearest visible
   * ancestor is selected and we say so. The node is not expanded to reveal it: collapse is screen state
   * the user chose, and one search must not change it.
   *
   * The context moves to the node's **parent**. Staying with a node outside the context selected would
   * make the next `Tab` cycle unrelated siblings (the same result as §3.3 *"clicking switches the
   * context to that element's parent automatically"*).
   */
  const pickPaletteNode = (id: NodeId): void => {
    closePalette();
    const { doc, scene } = store.getState();
    const target = visibleTarget(doc, scene, { kind: "node", id });
    if (target === null) {
      announce(`${id} is not on screen right now (hidden, or filtered out by the view)`);
      return;
    }
    setContextId(scene?.nodes.find((n) => n.id === target.id)?.parentId ?? null);
    selectNow([target]);
    if (target.id !== id) announce(`${id} is not on screen, so its container ${target.id} was selected`);
    const rect = nodeRect(scene, target.id);
    if (rect !== null) canvasApiRef.current?.focusRect(rect);
  };

  const pickPaletteView = (id: string | null): void => {
    closePalette();
    void store.setActiveView(id);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", fontFamily: "Inter, Pretendard, sans-serif" }}>
      {!supportsFsAccess && <ChromiumBanner />}
      <Toolbar
        snapshot={snapshot}
        selectedNodeId={soleNodeId}
        canOpenFile={supportsFsAccess}
        onSelectView={(id) => void store.setActiveView(id)}
        onDeleteView={(id) => void deleteView(id)}
        onToggleOthers={() =>
          void store.setOthersOverride((snapshot.viewState.othersOverride ?? "dim") === "hide" ? "dim" : "hide")
        }
        onToggleCollapseSelected={() => {
          if (soleNodeId) void store.toggleSessionCollapse(soleNodeId);
        }}
        onUndo={() => void store.undo()}
        onRedo={() => void store.redo()}
        onSave={() => void handleSave()}
        onExportSvg={exportSvg}
        onExportHtml={exportHtml}
        onOpenFile={() => void handleOpenFile()}
        onShowShortcuts={() => setShortcutsOpen(true)}
      />
      {shortcutsOpen && <ShortcutSheet onClose={() => setShortcutsOpen(false)} />}
      {palette !== null && (
        <CommandPalette
          key={palette.seq}
          initialInput={palette.input}
          commands={buildCommands({
            model: snapshot.model,
            scene: snapshot.scene,
            selection,
            canUndo: snapshot.canUndo,
            canRedo: snapshot.canRedo,
            canOpenFile: supportsFsAccess,
            othersMode: snapshot.viewState.othersOverride ?? "dim",
            hiddenCount: snapshot.viewState.hidden?.size ?? 0,
            panels,
            settings,
            theme,
            act: paletteActions,
          })}
          recent={recentCommands}
          model={snapshot.model}
          scene={snapshot.scene}
          activeViewId={snapshot.viewState.activeViewId}
          onRunCommand={runPaletteCommand}
          onPickNode={pickPaletteNode}
          onPickView={pickPaletteView}
          onClose={closePalette}
        />
      )}
      <div style={{ position: "relative", flex: 1, display: "flex", minHeight: 0 }}>
        {/* Give the canvas a floor: with both the inspector (304) and diagnostics (320) open, `minWidth: 0`
            lets the canvas converge to 0 so no node can even be clicked (measured 107px below the spec's
            minimum width of 1280). §1.1 defines collapsing the chrome on narrow widths only for the palette,
            so only the floor is enforced here. */}
        {panels.palette && (
          <Palette
            onCreate={createFromPalette}
            connect={connectMode?.drag === true ? null : connectMode}
            onToggleConnect={toggleConnect}
            onSelectKind={selectKind}
            kinds={kinds}
            outline={{ store, snapshot, selection, onSelect: clickSelect, canvasApiRef }}
          />
        )}
        <div style={{ flex: 1, minWidth: 320, minHeight: 0, display: "flex" }}>
          <div style={{ flex: 1, position: "relative", minWidth: CANVAS_MIN_WIDTH, minHeight: 0 }}>
            <Canvas
              canvasApiRef={canvasApiRef}
              onPaletteDrop={createFromPalette}
              store={store}
              snapshot={snapshot}
              selection={selection}
              onSelect={clickSelect}
              onSelectMany={selectMany}
              contextId={contextId}
              onEnterContext={enterContextAt}
              onJumpContext={jumpToContext}
              editingLabelId={editingLabelId}
              onBeginLabelEdit={(id) => beginLabelEdit(id, "dblclick")}
              onCommitLabel={commitLabel}
              onCommitWaypoints={commitWaypoints}
              onCommitMove={commitMove}
              onCommitReparent={commitReparent}
              onCommitResize={commitResize}
              onStaleDrag={announceStaleDrag}
              onDuplicateDrag={(nodeId, at, parentId) =>
                duplicateSelection([{ kind: "node", id: nodeId }], { at, parentId })
              }
              onCancelLabel={cancelLabelEdit}
              onAlign={alignSelection}
              onGroup={groupSelection}
              onPickLayoutMode={pickLayoutMode}
              onEvenSpacing={evenSpacing}
              connect={connectMode}
              onConnectSource={setConnectSource}
              onConnectDragStart={startConnectDrag}
              onConnectDragEnd={endConnectDrag}
              onCycleKind={cycleConnectKind}
            />
            {sourceErrors !== null && (
              <div
                style={{
                  // §2.1: "a yellow banner at the top right of the canvas". Centered, it would land on the same spot as
                  // the R32 conflict banner (top:8, centered) and cover its choice buttons (raised in review).
                  position: "absolute",
                  top: 8,
                  right: 12,
                  zIndex: 15,
                  background: STATE.warn.bg,
                  border: `1px solid ${STATE.warn.line}`,
                  color: STATE.warn.text,
                  borderRadius: 8,
                  padding: "4px 12px",
                  fontSize: 12,
                }}
              >
                Source has errors; the canvas shows the previous state
              </div>
            )}
            {/* Deletion result notice (#54): an after-the-fact banner instead of a modal. It is remounted via
                `key` so consecutive deletions stand out too. */}
            {notice !== null && (
              <div
                key={notice.seq}
                role="status"
                style={{
                  position: "absolute",
                  top: 8,
                  left: "50%",
                  transform: "translateX(-50%)",
                  zIndex: 16,
                  background: SURFACE.sunken,
                  border: `1px solid ${LINE.border}`,
                  color: INK.body,
                  borderRadius: 8,
                  padding: "4px 12px",
                  fontSize: 12,
                  maxWidth: "min(90%, 560px)",
                }}
              >
                {notice.text}
              </div>
            )}
            {snapshot.conflict && (
              <ConflictBanner
                onDisk={() => void store.resolveConflict("disk")}
                onMine={() => void store.resolveConflict("mine")}
                onCoords={() => void store.resolveConflict("coords")}
              />
            )}
          </div>
          {/* The source panel is on the right **inside the canvas area** (§1.1); the inspector is a separate
              column outside it. */}
          {panels.source && (
            <SourcePanel
              source={snapshot.source}
              fileName={snapshot.fileName}
              dirty={snapshot.dirty}
              selection={selection}
              onApply={(text) => store.applySourceEdit(text)}
              onIssueCount={setSourceErrors}
              onCandidate={(active) => store.setEditingCandidate(active)}
              // Narrow to what the canvas can show: selecting collapsed descendants or hidden nodes as they are
              // leaves a ghost state where only the status bar says "1 node selected", with no ring or inspector.
              narrowTarget={(target) => visibleTarget(snapshot.doc, snapshot.scene, target)}
              onSelectFromSource={selectFromSource}
              onClose={() => togglePanel("source")}
            />
          )}
        </div>
        {/* The inspector is a column **next to** the canvas: floating it on top would cover the resize handles
            and edges underneath (§1.1). */}
        <InspectorDock open={panels.inspector}>
          {selection.length > 1 ? (
            <MultiInspector
              // Remount when the selection composition changes: same reason as the single inspector's `key`
              // convention (input drafts).
              key={selection.map((t) => `${t.kind}:${t.id}`).join(",")}
              snapshot={snapshot}
              targets={selection}
              onDispatch={(ops) => void store.dispatch(ops)}
              onSelectOne={(t) => setSelection(t)}
              onDeselect={() => setSelection(null)}
              onDelete={() => deleteSelection(selection)}
              deleteLabel={deleteLabelFor(selection)}
              onAlign={alignSelection}
              onGroup={groupSelection}
              onPickLayoutMode={pickLayoutMode}
              onEvenSpacing={evenSpacing}
              onPickEdgeKind={pickEdgeKind}
              groupRefusal={(() => {
                const r = groupScope({ model: snapshot.model, scene: snapshot.scene, targets: selection });
                return r.ok ? null : r.message;
              })()}
            />
          ) : soleNodeId ? (
            <NodeInspector
              // Remount when the selection changes so the previous node's edit draft does not leak.
              key={soleNodeId}
              snapshot={snapshot}
              nodeId={soleNodeId}
              onRename={(newId) => renameSelectedNode(soleNodeId, newId)}
              onUnbake={(scope) => unbake(soleNodeId, scope)}
              onDispatch={(ops) => void store.dispatch(ops)}
              onSelectNode={selectNode}
              collapseOrigin={store.collapseOrigin(soleNodeId)}
              onClearSessionCollapse={() => void store.clearSessionCollapse(soleNodeId)}
              onDeselect={() => setSelection(null)}
              onDelete={() => deleteSelection(selection)}
              deleteLabel={deleteLabelFor(selection)}
              deleteTitle="Delete · also removes descendants and connected edges"
              onPickLayoutMode={pickLayoutMode}
              {...((snapshot.model?.nodes.get(soleNodeId)?.childIds.length ?? 0) > 0
                ? { onUngroup: () => ungroupSelection(soleNodeId), ungroupLabel: ungroupLabelFor(soleNodeId) }
                : {})}
            />
          ) : soleEdgeId ? (
            <EdgeInspector
              // Remount when the selection changes so the previous edge's label draft does not leak.
              key={soleEdgeId}
              snapshot={snapshot}
              edgeId={soleEdgeId}
              onReverse={reverseEdge}
              onDispatch={(ops) => void store.dispatch(ops)}
              onDeselect={() => setSelection(null)}
              onDelete={() => deleteSelection(selection)}
              deleteLabel={deleteLabelFor(selection)}
              deleteTitle="Delete"
            />
          ) : null}
        </InspectorDock>
        {panels.diagnostics && <DiagnosticsPanel diagnostics={snapshot.diagnostics} />}
      </div>
      <StatusBar
        snapshot={snapshot}
        selection={selection}
        sourceErrors={sourceErrors}
        watching={watching}
        onCamera={runCamera}
      />
    </div>
  );
}
