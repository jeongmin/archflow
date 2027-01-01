/**
 * createEditorStore: framework-agnostic editor store (WP8).
 *
 * Three layers (03-ux/04): Source (YAML string) → Domain (ArchDoc, via core.validate) → View (Scene).
 * P1 (03-ux §0): the source is the source of truth, so every edit ends up as a source text change.
 * dispatch() changes doc with core.applyOps and also updates the source minimally invasively with
 * io.applyOpsToSource, so the two representations are always in sync.
 *
 * Pure TS, no React dependency. The React binding is ../useEditorStore.ts.
 */
import type {
  ArchDoc,
  Diagnostic,
  DocPatchOp,
  EdgeId,
  NodeDef,
  NodeId,
  LayoutResult,
  Rect,
  ResolvedModel,
  Scene,
  ThemeMode,
  Vec2,
  ViewDef,
  ViewState,
} from "@archflow/core";
import { applyOps, hashValue, resolve, validate } from "@archflow/core";
import {
  applyOpsToSourceReported,
  buildSourceMap,
  checkSource,
  emptyAnchorGraph,
  extractAnchorGraph,
  type AnchorGraph,
  detectEol,
  parseDocument,
  readEolInfo,
  restoreEol,
  toLf,
  type Eol,
  type EolInfo,
  type FilePort,
  type SourceCheck,
} from "@archflow/io";
import {
  layout,
  resolveOptions,
  toLayoutOptions,
  toParentRelative,
  type LayoutOptions,
} from "@archflow/layout";
import { compile } from "@archflow/scene";
import { route } from "@archflow/routing";
import { toReactFlow, type ToReactFlowResult } from "@archflow/react";
import * as YAML from "yaml";
import { isPinnedAutoSize, withPinnedSizes } from "./pinnedSize.js";
import { withThemeModeInSource } from "../themeMode.js";

export type ConflictResolution = "disk" | "mine" | "coords";

export interface ConflictInfo {
  /** Full disk source at the time of conflict, **normalized to LF** (#32 invariant A). */
  diskSource: string;
  /** EOL traits of those disk bytes: adopting disk on resolution adopts them as a whole. */
  diskEol: EolInfo;
}

/** Immutable snapshot exposed to React (or other subscribers). */
export interface EditorSnapshot {
  fileName: string;
  source: string;
  doc: ArchDoc | null;
  diagnostics: readonly Diagnostic[];
  /** Anchor/alias graph (ADR 0006): read by the inspector's share badge and scope toggle. */
  anchors: AnchorGraph;
  /**
   * The last edit **broke anchor sharing** (expansion of ADR 0006 Phase 2). `seq` avoids reporting the
   * same event twice.
   *
   * Why the store holds it: expansion is not only the inspector's business. Canvas drag, resize,
   * reparenting and waypoint edits can also hit anchored values, and **those have no UI to report it**.
   * The result is not visible on screen (another node freezes at the old value), so it must not pass
   * silently.
   */
  sharingBreak: { count: number; seq: number } | null;
  /**
   * Number of positions the last `resolveConflict("coords")` **could not apply because the parent
   * differs**. The `seq` rule is as above.
   *
   * This too is an invisible result: the user believes "I kept my positions" but some are discarded. Why
   * discarding is right is in the `applyPositions` comment.
   */
  coordsDropped: { count: number; seq: number } | null;
  /**
   * **Node ids whose definition can be found in the source**, i.e. nodes whose bytes `node.set` can fix.
   *
   * Some notations the spec allows cannot be fixed in the source: nodes whose whole item is an alias
   * (`nodes: [*tpl, ...]`). Since #57 the source map finds those too (the span is the alias site) but
   * marks them separately in `aliasedNodes`, and this set excludes them. Writing a position to such a
   * node makes `applyOpsToSource` throw, and dispatch **cancels the whole array**: a gesture dies
   * entirely because of a sibling the user never touched. Plans that **also write nodes the user did not
   * point at**, such as baking, must filter by this set.
   *
   * Updated at the same places as `anchors` (the two points where the source changes): deriving it in
   * `buildSnapshot` would parse on every frame during a drag.
   */
  writableNodes: ReadonlySet<NodeId>;
  model: ResolvedModel | null;
  scene: Scene | null;
  rf: ToReactFlowResult | null;
  viewState: ViewState;
  /** true if the docHash differs from the one at the last save (or load). */
  dirty: boolean;
  conflict: ConflictInfo | null;
  /** Line terminator of the disk file: the app is always LF inside, so the status bar shows this (03-ux §1.6). */
  eol: Eol;
  /**
   * Whether that file's line endings are **mixed**. If so, save unifies them to the dominant EOL; that is
   * the only intended exception to P6, so the status bar says so **before** saving (backlog #44 merged
   * into #46).
   */
  eolMixed: boolean;
  /** R32: autosave paused after reload-then-undo; resolving the conflict or saving by hand releases it. */
  autoSaveSuspended: boolean;
  /**
   * Is it OK to autosave now (§7.2)? Dirty, with no conflict or pause (R32), and no uncommitted
   * candidate in the source panel: the candidate is not in the source `save()` writes, so saving would
   * not clear dirty.
   */
  autoSaveReady: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

type HistoryEntry =
  /**
   * Op editing (§9, R35: one array = one undo entry).
   *
   * **Undo uses the source text from just before the edit, not inverse ops** (backlog #74). Inverse ops
   * carry only values and **do not know notation, quoting or key position**. Three measured losses:
   * - deleting and undoing `position: [280, 20]` gave `{x: 280, y: 20}` (collection notation)
   * - deleting and undoing `sublabel: Reverse proxy` gave `"Reverse proxy"` (plain → quoted)
   * - deleting and undoing `layout` put it not in its original place (after `variant`) but in the
   *   **canonical order place** (§10.2)
   *
   * All three are "same meaning, 0 diagnostics", so they are silent **losses that undo does not bring
   * back**. The three options noted in the backlog (notation side table, op type extension, sibling
   * notation heuristics) each fix only the first line.
   *
   * A source snapshot closes all three at once and **fits P1 (source is the source of truth) better**:
   * even if doc and source diverge, rederiving doc from text is the right restore. `source` and `reload`
   * entries already restore the same way (`ingestSource`): the third kind joins the path two of the
   * three were using.
   *
   * Inverse ops are **not stored** (they used to be held as `backward`). The inverse contract of
   * `applyOps` still stands, covered by the equivalence property in `patch.test.ts` and
   * `document.test.ts`, although the undo path no longer exercises it at runtime.
   */
  | { kind: "patch"; forward: DocPatchOp[]; backwardSource: string }
  // EOL must be carried too: reload is the transition that adopts disk bytes, and undoing it must revert
  // EOL as well so saving restores the original bytes (#32 invariant C).
  // `diskSource` is what was on disk then: merge-positions-only differs from `forwardSource`
  // (`applyReloadTransition`).
  | {
      kind: "reload";
      forwardSource: string;
      backwardSource: string;
      forwardEol: EolInfo;
      backwardEol: EolInfo;
      diskSource: string;
    }
  /**
   * The user's source text edit (§2.1). The same source snapshot as `reload` but with a **different
   * meaning**: undoing a reload is "revert a disk (agent) change" and triggers the R32 conflict banner
   * and autosave pause, and undoing what I just typed must not raise a conflict banner.
   */
  | { kind: "source"; forwardSource: string; backwardSource: string };

export type AutoSaveResult = "saved" | "refused" | "external" | "skipped";

export interface EditorStore {
  getState(): EditorSnapshot;
  subscribe(listener: () => void): () => void;

  load(source: string): Promise<void>;
  /**
   * An array is bundled into one history entry (one undo restores it).
   *
   * **Returns whether it was applied**: failure does not throw but is marked as `opError`, so a caller
   * that assumes success and does follow-up UI (deselect, done notice) **ends up lying** (measured: a
   * delete refused by the anchor guard showed a "Deleted" banner).
   */
  dispatch(op: DocPatchOp | DocPatchOp[]): Promise<boolean>;
  undo(): Promise<void>;
  redo(): Promise<void>;

  setActiveView(id: string | null): Promise<void>;
  toggleSessionCollapse(nodeId: NodeId): Promise<void>;
  /** Discards the session override so the document or view value shows again (no history entry). */
  clearSessionCollapse(nodeId: NodeId): Promise<void>;
  /**
   * Collapses or expands all containers (§5.2 `Collapse all / Expand all` commands). A session override,
   * so no dirty and no history. Returns the number of containers whose **state actually changed** (0
   * means no recompute either).
   */
  setAllSessionCollapsed(collapsed: boolean): Promise<number>;
  /** Which layer the currently visible collapse comes from: for the inspector's origin label. */
  collapseOrigin(nodeId: NodeId): "doc" | "view" | "session";
  setOthersOverride(mode: "dim" | "hide" | null): Promise<void>;
  /**
   * Manual per-item hide toggle (§5.6): session state independent of views and collapse. Does not touch
   * the document, so not dirty and no history entry (same as session collapse, §10.1).
   */
  toggleHidden(nodeId: NodeId): Promise<void>;
  /** Clears all manual hides (`Shift+H`). Does not recompute if already empty. */
  clearHidden(): Promise<void>;

  /**
   * Attempts to commit a source text edit (the store half of the §2.1 pipeline).
   *
   * **Broken source does not enter the store**: it commits only if it passes the check (`checkSource`),
   * and on failure leaves the store as is and only returns the check result (the candidate exists only
   * in the editor). The store's `source` must always be valid so save (Mod+S) does not write a file that
   * cannot be opened.
   */
  applySourceEdit(source: string): Promise<SourceCheck>;
  /**
   * Sets `theme.mode: dark` in the document, or removes the key for light: one undo entry, comments
   * kept. There is no patch op for the theme, so it is an edit of the source ([[themeMode]]). Returns
   * false and marks `opError` when the source cannot be edited that way.
   */
  setThemeMode(mode: ThemeMode): Promise<boolean>;
  /**
   * Reports whether the source panel has an uncommitted candidate (editor ≠ store). It is added into the
   * dirty check so an external file change does **not overwrite typing with a silent auto reload** (§2.3:
   * dirty means a conflict banner). The candidate exists only outside the store (in the editor), so the
   * store cannot know it by itself.
   */
  setEditingCandidate(active: boolean): void;

  save(): Promise<void>;
  /**
   * One autosave (§7.2). Unlike `save()`, it **reads the disk just before** writing, and if the content
   * has never been seen it does not overwrite but treats it as an external change: it is not a save a
   * person pressed, so it has no right to erase the agent's edits.
   *
   * `refused` means nothing was written because the document has new errors (#55). A failure of the write
   * itself rejects.
   */
  autoSave(): Promise<AutoSaveResult>;
  externalChange(newSource: string): Promise<void>;
  resolveConflict(mode: ConflictResolution): Promise<void>;

  /** Absolute (world) position from a drag → position relative to the parent content box (R10), rounded to integers. */
  toRelativePosition(nodeId: NodeId, absolute: Vec2): Vec2;
  /**
   * The same conversion **with the parent given directly**, needed for nodes not yet in the document
   * (palette creation). `parentId: null` is top level, so absolute as is.
   */
  toRelativePositionIn(parentId: NodeId | null, absolute: Vec2): Vec2;

  /**
   * Live preview during drag: moves only the subtree by the delta from the cached layout rects and reruns
   * just compile (including rerouting). ELK, source, doc and undo history unchanged. The commit is, as
   * before, one dispatch(node.set position) at drag end.
   */
  previewNodeDrag(nodeId: NodeId, absolute: Vec2): void;
  /**
   * Live preview during resize: makes edges follow the new boundary (RF already grows the box). ELK,
   * source, doc and history unchanged. Parent auto size and sibling re-placement are settled by ELK after
   * commit.
   */
  previewNodeResize(nodeId: NodeId, rect: Rect): void;

  /**
   * Live preview while dragging a waypoint handle: reruns just compile (rerouting) with a model that
   * overrides the waypoints of that edge only. ELK, source, doc and undo history unchanged. The commit is
   * one dispatch(edge.set waypoints) at drag end.
   */
  previewEdgeWaypoints(edgeId: EdgeId, waypoints: readonly Vec2[]): void;
}

const initialViewState: ViewState = {
  activeViewId: null,
  sessionCollapsed: new Map<NodeId, boolean>(),
  focus: null,
  othersOverride: null,
  hidden: new Set<NodeId>(),
};

/**
 * **Removes ids not in the document** from the manual hidden set. Returns the same reference if nothing
 * changed: making a new `ViewState` on every recompute would make consumers that use it in deps spin.
 */
function pruneHidden(view: ViewState, model: ResolvedModel): ViewState {
  const hidden = view.hidden;
  const collapsed = view.sessionCollapsed;
  const keptHidden = hidden === undefined ? undefined : [...hidden].filter((id) => model.nodes.has(id));
  // `sessionCollapsed` is cleared too (#54). Left in place, a dead override **comes back to life**:
  // deleting a node and undoing brings back the same id and the old session value covers the document
  // value again. Same class of leak as why `hidden` is pruned (§5.6 "no way to undo it").
  const keptCollapsed = [...collapsed].filter(([id]) => model.nodes.has(id));
  const hiddenSame = keptHidden === undefined || keptHidden.length === hidden!.size;
  const collapsedSame = keptCollapsed.length === collapsed.size;
  if (hiddenSame && collapsedSame) return view; // keep reference identity: no needless rerenders
  return {
    ...view,
    ...(hiddenSame ? {} : { hidden: new Set(keptHidden) }),
    ...(collapsedSame ? {} : { sessionCollapsed: new Map(keptCollapsed) }),
  };
}

/**
 * The **initial view** the document declares: `default: true` in 01-schema §218 (*"initial view when
 * opening a document. At most 1 true (E208)"*). Backlog #75.
 *
 * The field was parsed and preserved, and E208 even checks uniqueness, but **nothing read it**: the
 * store started at `activeViewId: null` and nobody filled it, so even with `auth-view … default: true`
 * in a fixture the studio always opened in `All`. The only consumer the spec defines was missing.
 *
 * **Applied only in `load` = the boundary of "when opening a document".** A reload
 * (`applyReloadTransition`: adopting external changes, resolving conflicts, reload undo/redo) is an
 * **update of the same document**, so the user's chosen view is kept. View switching is session state
 * that does not make dirty (§9), and having the view you are looking at bounce every time the agent
 * edits the file is more surprising. Opening a file makes App create a **new store** and `load` (the
 * file open path in `App.tsx`), so there is nowhere for the previous document's session state to leak
 * in.
 *
 * With E208 (two or more) the first is taken, but that document has an error diagnostic, so `recompute`
 * skips the pipeline and it is never rendered: the arbitrary choice does not reach the screen.
 */
/** Nodes whose definition can be fixed in the source: source map nodes minus alias items (and their descendants) (#57). */
function writableNodeIds(source: string): Set<NodeId> {
  const map = buildSourceMap(source);
  return new Set([...map.nodes.keys()].filter((id) => !map.aliasedNodes.has(id)));
}

function initialActiveViewId(doc: ArchDoc | null): string | null {
  return doc?.views?.find((v) => v.default === true)?.id ?? null;
}

/**
 * If the active view **disappeared from the document, go back to `All`** (null). Same class of leak as
 * `pruneHidden` (session state vs changed model).
 *
 * `activeViewId` was effectively `null` until now, so the hole was hard to see. #75 made it **non-null
 * as soon as a file opens**, turning it into a common path: editing the active view's `id` or deleting
 * that entry in the source panel leaves a dead id, so **no toolbar chip looks active and the status bar
 * shows the name of a view that does not exist** (a symptom already measured for `view.remove`, see the
 * `deleteView` comment in `App.tsx`).
 *
 * **The fallback is `null`, not "the new default".** An edited id (rename) cannot be told from a delete,
 * so trying to follow a rename risks dragging the user to the wrong view on a delete. `All` is always a
 * true state and takes one chip click to leave, the precedent `deleteView` already set.
 */
function pruneActiveView(view: ViewState, model: ResolvedModel): ViewState {
  const id = view.activeViewId;
  if (id === null || id === "all") return view; // R21: `all` is the reserved implicit view of everything
  if (model.views.some((v) => v.id === id)) return view;
  return { ...view, activeViewId: null };
}

// ── R32 "merge positions only": disk structure + reapplied local positions ──────────────

/** Positions are **relative to the parent content box** (01-schema §4.1), so which parent they were measured under is part of the value. */
interface LocalPlacement {
  position: Vec2;
  parentId: NodeId | null;
  /** The width written along with the position (`pinnedSize.ts`): without it the box narrows after the merge. */
  size?: NodeDef["size"];
}

function collectPositions(
  nodes: readonly NodeDef[] | undefined,
  parentId: NodeId | null,
  out: Map<NodeId, LocalPlacement>,
  model: ResolvedModel | null,
): void {
  for (const n of nodes ?? []) {
    if (n.position) {
      const size = isPinnedAutoSize(model?.nodes.get(n.id)) ? n.size : undefined;
      out.set(n.id, { position: n.position, parentId, ...(size === undefined ? {} : { size }) });
    }
    collectPositions(n.children, n.id, out, model);
  }
}

/**
 * Lays local positions over the disk structure, **only on nodes with the same parent**.
 *
 * Laying them on without looking at the parent stamps **values from the old parent's frame** onto nodes
 * the agent moved. A relative position means a different place in the new parent, so the node goes
 * somewhere wrong with **0 diagnostics** (repro: if the agent moves a node that was `{x:40,y:40}` under
 * `zone-a` locally to `zone-b`, the value is reinterpreted relative to `zone-b`). Canvas reparenting
 * knows this risk and `planReparent` **clears or remeasures** positions (the 916px measured comment in
 * `reparent.ts`); only the merge was bypassing that precedent.
 *
 * Nodes whose parent changed **follow the disk placement**: this R32 mode is *"adopt the disk
 * structure"*, so whoever made the structure should decide where a restructured node goes. This also
 * covers moves into an auto parent (applying them would leave a dead W303 field).
 *
 * The number discarded is counted and reported: the user chose "keep positions", so if some were
 * dropped it has to be said.
 */
function applyPositions(
  nodes: NodeDef[] | undefined,
  parentId: NodeId | null,
  placements: ReadonlyMap<NodeId, LocalPlacement>,
  dropped: NodeId[],
): void {
  for (const n of nodes ?? []) {
    const p = placements.get(n.id);
    if (p !== undefined) {
      if (p.parentId === parentId) {
        n.position = p.position;
        if (p.size !== undefined && n.size === undefined) n.size = p.size;
      } else dropped.push(n.id);
    }
    applyPositions(n.children, n.id, placements, dropped);
  }
}

function mergeCoordsOntoDisk(
  diskSource: string,
  localDoc: ArchDoc | null,
  localModel: ResolvedModel | null,
): { doc: ArchDoc; dropped: NodeId[] } {
  const { data } = parseDocument(diskSource);
  const { doc } = validate(data);
  const diskDoc: ArchDoc = doc ? structuredClone(doc) : { version: 1, nodes: [] };
  const dropped: NodeId[] = [];
  if (localDoc) {
    const placements = new Map<NodeId, LocalPlacement>();
    collectPositions(localDoc.nodes, null, placements, localModel);
    applyPositions(diskDoc.nodes, null, placements, dropped);
  }
  return { doc: diskDoc, dropped };
}

function resolveActiveViewDef(model: ResolvedModel | null, activeViewId: string | null): ViewDef | null {
  if (!model || !activeViewId || activeViewId === "all") return null; // R21
  return model.views.find((v) => v.id === activeViewId) ?? null;
}

class EditorStoreImpl implements EditorStore {
  private source = "";
  private doc: ArchDoc | null = null;
  /** **Document** diagnostics: the output of `validate`. Written only by `ingestSource`. */
  private diagnostics: Diagnostic[] = [];
  /**
   * Anchor/alias graph (ADR 0006). Carried in the snapshot **read-only** so the inspector can show "this
   * value is shared by N places". Updated only at the two points where the source changes
   * (`ingestSource`, `applyOpsAtomically`): deriving it inside `buildSnapshot` would parse on every frame
   * during a drag.
   */
  private anchors: AnchorGraph = emptyAnchorGraph();
  /** Anchor sharing broken by the last edit (ADR 0006 Phase 2). See the comment on the same-named snapshot field. */
  private sharingBreak: { count: number; seq: number } | null = null;
  /** Number of positions the last `resolveConflict("coords")` discarded because the parent changed. See the snapshot comment. */
  private coordsDropped: { count: number; seq: number } | null = null;
  /** Node ids the source map can find: see the comment on the same-named snapshot field. */
  private writableNodes: ReadonlySet<NodeId> = new Set();
  private editSeq = 0;
  /**
   * **Operation** diagnostic (E999): not the document but the action just attempted failed. Cleared on
   * each attempt.
   *
   * It used to **accumulate** in `this.diagnostics` too. But `recompute` returns early if there is any
   * error severity (§2.1 "on failure the canvas keeps the last valid state"), so once a patch failed the
   * E999 stayed forever and **no later successful edit reached the canvas**: document and source changed
   * correctly while the screen was frozen, an "editor where edits don't take". The only escape was
   * `ingestSource` (source panel typing, reload, opening a file) (measured while investigating #11).
   *
   * The category differs: a failed patch returns **without touching** doc or source, so the document is
   * as valid as before. Counting it as a document error was a category error. It is still shown on screen
   * (merged in the snapshot); only its "blocking" power goes away.
   *
   * `kind` sets when it is cleared. `patch` is cleared by the **next patch attempt**: if the `recompute`
   * right after the failure cleared it, the user could not see the message (the document is valid even if
   * the patch failed, so that recompute succeeds). `compute` is the recompute's own failure, so a
   * **successful recompute** clears it (even switching views recovers). `save` is cleared by the next
   * save attempt (#55).
   */
  private opError: { kind: "patch" | "compute" | "save"; diag: Diagnostic } | null = null;
  private model: ResolvedModel | null = null;
  private scene: Scene | null = null;
  private rf: ToReactFlowResult | null = null;
  /** ELK layout cache: a recompute where doc did not change (view/session change) skips ELK (≈120ms) (R37). */
  // Keep `opts` **paired** with `result`: the inverse position conversion (`toParentRelative`) must use
  // the **same** options as whatever built those rects. Assembling them separately silently drops the
  // document's `defaults.layout.padding` and positions drift (the core of defect #35).
  private layoutCache: { hash: string; result: LayoutResult; opts: LayoutOptions } | null = null;
  private viewState: ViewState = initialViewState;
  private savedHash: string | null = null;
  private savedSource: string | null = null;
  /**
   * The EOL that would be written if `save()` ran now (#32). **Updated only at disk entry points**:
   * `load`, `externalChange`, conflict resolution, reload undo/redo. Redetecting it in `ingestSource`
   * (the funnel shared by source edit, patch and undo) would let the user's first source edit rewrite the
   * file EOL to LF.
   */
  private eolInfo: EolInfo = { eol: "\n", mixed: false };
  /** Whether the source panel has an uncommitted candidate: added into dirty (leads to a conflict banner on external change). */
  private editingCandidate = false;
  /** §7.1 merging: time of the last source edit commit; consecutive commits within 2 seconds merge into one history entry. */
  private lastSourceEditAt = 0;
  private conflict: ConflictInfo | null = null;
  private autoSaveSuspended = false;
  /**
   * The disk's **original bytes** as we know them: the last read, written, or being written. The
   * criterion for telling file watch echoes apart (§2.3). `savedSource` cannot do it: that one has EOL
   * folded, and during a conflict it points at my baseline, not the disk.
   */
  private diskRaw: string | null = null;
  /** Queues saves: if overlapping writes reorder, old content stays on disk. */
  private saveQueue: Promise<unknown> = Promise.resolve();
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private listeners = new Set<() => void>();
  /**
   * React 18/19 useSyncExternalStore contract: getSnapshot() must return the same reference if the state
   * did not change (otherwise a "getSnapshot should be cached" warning plus a potential infinite loop from
   * resubscribing every render). A new snapshot is baked only at notify() time, and getState() returns
   * that cache.
   */
  private cachedSnapshot: EditorSnapshot;

  constructor(private readonly filePort: FilePort) {
    this.cachedSnapshot = this.buildSnapshot();
  }

  /**
   * Dirty if the doc hash **or the source string** differs from the last save. Without the source
   * comparison, an edit of only comments or whitespace looks "Saved", and the dirty check of external
   * change detection silently overwrites it.
   */
  private isDirty(): boolean {
    if (this.editingCandidate) return true;
    if (this.doc !== null && hashValue(this.doc) !== this.savedHash) return true;
    return this.savedSource !== null && this.source !== this.savedSource;
  }

  private canAutoSave(dirty = this.isDirty()): boolean {
    return dirty && this.conflict === null && !this.autoSaveSuspended && !this.editingCandidate;
  }

  private buildSnapshot(): EditorSnapshot {
    const dirty = this.isDirty();
    return {
      fileName: this.filePort.name,
      source: this.source,
      doc: this.doc,
      // Show document diagnostics plus the last operation failure: the panel and status bar don't distinguish.
      diagnostics: this.opError === null ? this.diagnostics : [...this.diagnostics, this.opError.diag],
      anchors: this.anchors,
      sharingBreak: this.sharingBreak,
      coordsDropped: this.coordsDropped,
      writableNodes: this.writableNodes,
      model: this.model,
      scene: this.scene,
      rf: this.rf,
      viewState: this.viewState,
      dirty,
      conflict: this.conflict,
      // The snapshot exposes it **flat**: the consumer (StatusBar) has no reason to know the grouping, and
      // existing assertions stay as they are.
      eol: this.eolInfo.eol,
      eolMixed: this.eolInfo.mixed,
      autoSaveSuspended: this.autoSaveSuspended,
      autoSaveReady: this.canAutoSave(dirty),
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
    };
  }

  // ── public: snapshot/subscribe ──────────────────────────────────────────
  getState = (): EditorSnapshot => this.cachedSnapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private notify(): void {
    this.cachedSnapshot = this.buildSnapshot();
    for (const l of this.listeners) l();
  }

  // ── common source intake path (shared by load/reload) ─────────────────────
  private ingestSource(source: string): void {
    // Invariant A: the store source has no `\r`. That is what makes "editor doc == store source" true and
    // keeps SourcePanel's four identity comparisons and span↔caret offsets aligned (#32).
    // Folded here too as a defense: a future disk path that does not strip EOL still keeps the invariant.
    // The cost: that path **silently turns the file into LF**. The only safety net is the per-entry-point
    // byte round-trip matrix test (`sourceEol.test.ts`), so add a row to that matrix when adding an entry
    // point.
    // **EOL is not redetected here**: user edits pass through this funnel too.
    this.source = toLf(source);
    /**
     * **Parses `this.source` (LF)**, not the original. The anchor graph's offsets must be in the same
     * coordinate system as the source snapshot consumers see, and parsing the original for a CRLF file
     * **drifts by the number of lines** (investigation for #56). `data` does not depend on EOL, so existing
     * behavior is unchanged.
     */
    const { data, doc: ydoc } = parseDocument(this.source);
    const { doc, diagnostics } = validate(data);
    this.diagnostics = diagnostics;
    this.anchors = extractAnchorGraph(ydoc, this.source);
    this.writableNodes = writableNodeIds(this.source);
    this.opError = null; // new document = new world. Past operation failures have nothing to do with this document.
    if (doc) this.doc = doc; // if the structure collapsed (doc undefined), keep the last valid doc: recompute skips the pipeline on
    // the blocking error
  }

  /** Sets the baseline of the dirty check to this source. If it differs from the current source, dirty at once. */
  private markSaved(source: string): void {
    this.savedSource = source;
    const doc = source === this.source ? this.doc : (validate(parseDocument(source).data).doc ?? null);
    this.savedHash = doc ? hashValue(doc) : null;
  }

  /**
   * `eol` is **taken as a parameter, not inferred** (#32). The merged source passed by
   * `resolveConflict("coords")` comes out of `YAML.stringify` and is always LF, so redetecting here would
   * silently turn a CRLF file into LF with one conflict resolution.
   */
  private async applyReloadTransition(
    newSource: string,
    recordHistory: boolean,
    eol: EolInfo,
    /**
     * The source **on disk now**. Usually it is `newSource` itself, but merge-positions-only (R32) makes a
     * document that is not on disk: taking it as the baseline would show a merge result nobody wrote as
     * "Saved".
     */
    diskSource: string = newSource,
  ): Promise<void> {
    const prevSource = this.source;
    const prevEol = this.eolInfo;
    this.ingestSource(newSource);
    this.eolInfo = eol;
    if (recordHistory) {
      this.undoStack.push({
        kind: "reload",
        forwardSource: newSource,
        backwardSource: prevSource,
        forwardEol: eol,
        backwardEol: prevEol,
        diskSource,
      });
      this.redoStack = [];
    }
    this.markSaved(diskSource); // usually in sync with disk (clean)
    this.conflict = null;
    await this.recompute();
  }

  // ── load ────────────────────────────────────────────────────────
  async load(raw: string): Promise<void> {
    this.undoStack = [];
    this.redoStack = [];
    this.autoSaveSuspended = false;
    // Disk entry point: EOL is split off as a document property here (#32). The signature is kept so callers
    // (App's fixture seeding and file open) are untouched.
    this.diskRaw = raw;
    this.eolInfo = readEolInfo(raw);
    const source = toLf(raw);
    this.ingestSource(source);
    // 01-schema §218: the `default: true` view is the initial view (#75). Applied **only here** (see the
    // `initialActiveViewId` comment).
    this.viewState = { ...this.viewState, activeViewId: initialActiveViewId(this.doc) };
    this.savedHash = this.doc ? hashValue(this.doc) : null;
    this.savedSource = source;
    this.conflict = null;
    await this.recompute();
  }

  // ── recompute: resolve → layout → compile ──────────────────────
  private async recompute(): Promise<void> {
    if (!this.doc) {
      this.notify();
      return;
    }
    // only **document** diagnostics have blocking power (see the `opError` comment above).
    const hasBlockingErrors = this.diagnostics.some((d) => d.severity === "error");
    if (hasBlockingErrors) {
      // 03-ux §2.1: on failure the canvas keeps the last valid state: model, scene and rf are not touched.
      this.notify();
      return;
    }
    try {
      const model = resolve(this.doc);
      // Layout cache (R37): same doc hash skips rerunning ELK → view/session changes go from 116ms → ~1ms.
      let layoutResult: LayoutResult;
      if (this.layoutCache && this.layoutCache.hash === model.docHash) {
        layoutResult = this.layoutCache.result;
      } else {
        const opts = resolveOptions(toLayoutOptions(this.doc.defaults?.layout));
        layoutResult = await layout(model, opts);
        this.layoutCache = { hash: model.docHash, result: layoutResult, opts };
      }
      // **Check manual hides against the model.** `viewState.hidden` is session state, so it passes through
      // document changes (edit, undo, external reload, file open) untouched; when a hidden node disappears,
      // its id stays in the set, the status bar's "N hidden" stays on forever, and since the outline has no
      // such row there is **no way to undo it** (only the clear-all `Shift+H` remains). Filtering before
      // compile keeps the counter and the screen saying the same thing.
      this.viewState = pruneHidden(this.viewState, model);
      this.viewState = pruneActiveView(this.viewState, model); // #75: clean up a dead active view id
      const scene = compile(model, layoutResult, this.viewState, { router: route });
      this.model = model;
      this.scene = scene;
      this.rf = toReactFlow(scene);
      // The recompute succeeded, so clear **the recompute's own** past failure (patch failures stay: see above).
      if (this.opError?.kind === "compute") this.opError = null;
    } catch (err) {
      this.opError = {
        kind: "compute",
        diag: {
          code: "E999",
          severity: "error",
          message: `Internal error: ${err instanceof Error ? err.message : String(err)}`,
          path: [],
        },
      };
    }
    this.notify();
  }

  // ── dispatch (the only route for edits) ─────────────────────────────────
  async dispatch(op: DocPatchOp | DocPatchOp[]): Promise<boolean> {
    if (!this.doc) return false;
    const requested = Array.isArray(op) ? op : [op];
    if (requested.length === 0) return false;
    // With blocking errors the model is an older generation than the doc, so no width is read from it.
    const inSync = !this.diagnostics.some((d) => d.severity === "error");
    const ops = withPinnedSizes(this.doc, inSync ? this.model : null, requested);
    // **Capture the source from before applying** (#74): the only source of truth holding notation,
    // quoting and key position.
    const backwardSource = this.source;
    const inverse = this.applyOpsAtomically(ops);
    if (inverse) {
      this.undoStack.push({ kind: "patch", forward: ops, backwardSource });
      this.redoStack = [];
    }
    await this.recompute();
    return inverse !== null;
  }

  /**
   * Commits doc and source **only after both succeed**. Returns the inverse op (for undo) on success and
   * null on failure.
   *
   * `applyOpsToSource` throws if the patch would break the source. Updating doc first would leave
   * doc↔source mismatched at that point, and later edits and saves would all run against the wrong source.
   */
  private applyOpsAtomically(ops: DocPatchOp[]): DocPatchOp[] | null {
    if (!this.doc) return null;
    // a new attempt begins: the result of the last one is cleared here.
    this.opError = null;
    try {
      const { doc, inverse } = applyOps(this.doc, ops);
      const { source: nextSource, report } = applyOpsToSourceReported(this.source, ops);
      this.doc = doc;
      this.source = nextSource;
      // The anchor graph is rederived whenever the source changes: a stale graph has shifted offsets and is
      // dangerous.
      this.anchors = extractAnchorGraph(parseDocument(nextSource).doc, nextSource);
      this.writableNodes = writableNodeIds(nextSource);
      // Report it if expansion happened: the user cannot see this result on screen (another node freezes at
      // the old value).
      if (report.expandedAliases > 0) {
        this.sharingBreak = { count: report.expandedAliases, seq: ++this.editSeq };
      }
      /**
       * **Revalidates the document after a patch** (a hole revealed by the investigation for #54).
       *
       * Only `ingestSource` used to write `this.diagnostics`. So even if an op made the document invalid
       * (e.g. deleting a node without deleting the edges pointing at it), there were **0 diagnostics**,
       * `compile` silently dropped the dangling edge so the screen looked fine, and `save()` wrote the invalid
       * document to disk and cleared dirty. The error appeared only at the next open, then with
       * `scene: null`.
       *
       * Revalidation removes that silence: a bad op list shows up in the diagnostics panel at once and
       * `recompute` keeps the last valid state. Undo is one `Mod+Z` (op list = 1 undo entry).
       *
       * **No rollback.** Sometimes a document that already has errors is opened and edited (the load path
       * allows it), and rolling back would leave such a document unfixable. The baseline demotion in the
       * source panel (`checkSource`) exists for the same reason.
       */
      this.diagnostics = validate(doc).diagnostics;
      return inverse;
    } catch (err) {
      this.opError = {
        kind: "patch",
        diag: {
          code: "E999",
          severity: "error",
          message: `Could not apply the patch: ${err instanceof Error ? err.message : String(err)}`,
          path: [],
        },
      };
      return null;
    }
  }

  async undo(): Promise<void> {
    const entry = this.undoStack.pop();
    if (!entry) return;
    if (entry.kind === "patch") {
      // Restore the bytes from just before the edit (#74): no failure branch, it is source we already had.
      this.ingestSource(entry.backwardSource);
    } else if (entry.kind === "source") {
      // Undo of my own source edit: a plain undo. Unlike reload, there is no conflict meaning.
      this.ingestSource(entry.backwardSource);
    } else {
      this.ingestSource(entry.backwardSource);
      this.eolInfo = entry.backwardEol; // To restore the bytes, restore **all the EOL traits** (#32, #46)
      // R32: reload-then-undo → move to conflict + pause autosave (prevents silent loss of agent changes).
      this.conflict = { diskSource: entry.forwardSource, diskEol: entry.forwardEol };
      this.autoSaveSuspended = true;
    }
    this.redoStack.push(entry);
    await this.recompute();
  }

  async redo(): Promise<void> {
    const entry = this.redoStack.pop();
    if (!entry) return;
    if (entry.kind === "patch") {
      if (!this.applyOpsAtomically(entry.forward)) {
        this.redoStack.push(entry); // failed: restore the stack
        await this.recompute();
        return;
      }
    } else if (entry.kind === "source") {
      this.ingestSource(entry.forwardSource);
    } else {
      this.ingestSource(entry.forwardSource);
      this.eolInfo = entry.forwardEol; // #32·#46
      this.markSaved(entry.diskSource); // reapplying a reload = resync with disk
      this.conflict = null;
      this.autoSaveSuspended = false;
    }
    this.undoStack.push(entry);
    await this.recompute();
  }

  async applySourceEdit(source: string): Promise<SourceCheck> {
    // Baseline = the currently committed source: existing syntax errors (duplicate keys etc.) do not block
    // editing.
    const check = checkSource(source, this.source);
    if (!check.ok) return check; // store unchanged: the candidate exists only in the editor
    if (source === this.source) return check; // same value: no history and no recompute
    const prevSource = this.source;
    this.ingestSource(source);
    // §7.1 merge rule: a typing burst is **1** "source edit" entry in model history. Commits arrive every
    // 400ms (for a live canvas), but if the last entry is a source edit within 2 seconds, only forward is
    // updated and merged, so undo outside the editor rewinds per burst, not per 400ms fragment.
    const top = this.undoStack[this.undoStack.length - 1];
    const now = Date.now();
    if (top?.kind === "source" && now - this.lastSourceEditAt < 2000) {
      top.forwardSource = source;
    } else {
      this.undoStack.push({ kind: "source", forwardSource: source, backwardSource: prevSource });
    }
    this.lastSourceEditAt = now;
    this.redoStack = [];
    await this.recompute();
    return check;
  }

  async setThemeMode(mode: ThemeMode): Promise<boolean> {
    this.opError = null;
    const edit = withThemeModeInSource(this.source, mode);
    if (!edit.ok) {
      this.opError = { kind: "patch", diag: { code: "E999", severity: "error", message: edit.message, path: ["theme"] } };
      this.notify();
      return false;
    }
    if (edit.source === this.source) return true;
    this.undoStack.push({ kind: "source", forwardSource: edit.source, backwardSource: this.source });
    // A command is its own undo step: typing that follows does not merge into it.
    this.lastSourceEditAt = 0;
    this.redoStack = [];
    this.ingestSource(edit.source);
    await this.recompute();
    return true;
  }

  setEditingCandidate(active: boolean): void {
    if (this.editingCandidate === active) return;
    this.editingCandidate = active;
    this.notify(); // dirty changes: the status bar "Unsaved" reflects the candidate at once
  }

  // ── session view state (not recorded in the document, R19/R20/R22) ─────────────────────
  async setActiveView(id: string | null): Promise<void> {
    this.viewState = { ...this.viewState, activeViewId: id };
    await this.recompute();
  }

  async setOthersOverride(mode: "dim" | "hide" | null): Promise<void> {
    this.viewState = { ...this.viewState, othersOverride: mode };
    await this.recompute();
  }

  async toggleHidden(nodeId: NodeId): Promise<void> {
    const next = new Set(this.viewState.hidden ?? []);
    if (!next.delete(nodeId)) next.add(nodeId);
    this.viewState = { ...this.viewState, hidden: next };
    await this.recompute();
  }

  async clearHidden(): Promise<void> {
    if ((this.viewState.hidden?.size ?? 0) === 0) return;
    this.viewState = { ...this.viewState, hidden: new Set<NodeId>() };
    await this.recompute();
  }

  async toggleSessionCollapse(nodeId: NodeId): Promise<void> {
    const current = this.effectiveCollapsed(nodeId);
    const next = new Map(this.viewState.sessionCollapsed);
    next.set(nodeId, !current);
    this.viewState = { ...this.viewState, sessionCollapsed: next };
    await this.recompute();
  }

  /**
   * Collapse all / Expand all. The targets are **all nodes with children**, nested ones included.
   * Collapsing only the outer ones would reveal the inner ones in their previous state on expanding,
   * making "collapsed all" a promise one layer deep.
   *
   * Overrides are **written** even on containers already in that state. Even when equal to the document or
   * view value, they must be fixed as session values so the meaning of the command ("be all collapsed
   * now") survives view switches. But if there is no visible change at all, the recompute is skipped (no
   * ELK run for an empty command).
   */
  async setAllSessionCollapsed(collapsed: boolean): Promise<number> {
    if (this.model === null) return 0;
    const next = new Map(this.viewState.sessionCollapsed);
    let changed = 0;
    for (const node of this.model.nodes.values()) {
      if (node.childIds.length === 0) continue;
      if (this.effectiveCollapsed(node.id) !== collapsed) changed++;
      next.set(node.id, collapsed);
    }
    if (changed === 0) return 0;
    this.viewState = { ...this.viewState, sessionCollapsed: next };
    await this.recompute();
    return changed;
  }

  /**
   * Discards this node's session override so the document or view value shows again.
   *
   * The session override has top priority, so editing the document `collapsed` of a node toggled once
   * does not change the screen (there was a way to set it but none to clear it). The inspector states
   * this and offers this action. **It is not cleared as a side effect of editing the document**: setting
   * a default must not close what you are looking at now (e.g. setting "collapsed by default" on a
   * container you are working on while expanded).
   *
   * The document is not touched, so no history entry either (same as a canvas toggle, §10.1).
   */
  async clearSessionCollapse(nodeId: NodeId): Promise<void> {
    if (!this.viewState.sessionCollapsed.has(nodeId)) return;
    const next = new Map(this.viewState.sessionCollapsed);
    next.delete(nodeId);
    this.viewState = { ...this.viewState, sessionCollapsed: next };
    await this.recompute();
  }

  /** Whether the collapse state comes from session or view rather than the document: for the inspector's origin label. */
  collapseOrigin(nodeId: NodeId): "doc" | "view" | "session" {
    if (this.viewState.sessionCollapsed.has(nodeId)) return "session";
    const viewDef = resolveActiveViewDef(this.model, this.viewState.activeViewId);
    if (viewDef?.collapse?.includes(nodeId) || viewDef?.expand?.includes(nodeId)) return "view";
    return "doc";
  }

  private effectiveCollapsed(nodeId: NodeId): boolean {
    const node = this.model?.nodes.get(nodeId);
    if (!node) return false;
    let state = node.def.collapsed === true;
    const viewDef = resolveActiveViewDef(this.model, this.viewState.activeViewId);
    if (viewDef) {
      if (viewDef.collapse?.includes(nodeId)) state = true;
      if (viewDef.expand?.includes(nodeId)) state = false;
    }
    const session = this.viewState.sessionCollapsed.get(nodeId);
    if (session !== undefined) state = session;
    return state;
  }

  // ── save / external change / conflict ──────────────────────────────────────
  save(): Promise<void> {
    return this.enqueueSave(() => this.writeNow().then(() => undefined));
  }

  autoSave(): Promise<AutoSaveResult> {
    return this.enqueueSave(async () => {
      if (!this.canAutoSave()) return "skipped";
      const { content } = await this.filePort.read();
      if (content !== this.diskRaw) {
        // An external change the watch (700ms polling) has not seen yet. Writing here would lose that edit
        // without warning.
        await this.externalChange(content);
        return "external";
      }
      if (!this.canAutoSave()) return "skipped"; // a conflict or save slipped in during the read
      return (await this.writeNow()) ? "saved" : "refused";
    });
  }

  private enqueueSave<T>(job: () => Promise<T>): Promise<T> {
    const run = this.saveQueue.then(job);
    this.saveQueue = run.catch(() => {}); // a failed save must not block the next one
    return run;
  }

  /** Writes to disk. `false` if nothing was written because the document has new errors. */
  private async writeNow(): Promise<boolean> {
    this.opError = null; // new save attempt
    /**
     * **Never write an invalid document to disk** (#55).
     *
     * There used to be no guard, so pressing `Mod+S` after an edit made the document invalid saved the
     * broken file as is and even cleared `dirty`: opening it next gave `scene: null`. The dispatch
     * revalidation of `#54` made that state **visible**, so now the exit door is closed.
     *
     * The rule is the **same** as the source panel: only errors **newly introduced** relative to the
     * baseline (the source that last matched disk) block. Blocking all would stop a user who opened a file
     * already containing errors from saving midway while fixing it, a failure mode already learned once
     * with syntax errors.
     */
    const check = checkSource(this.source, this.savedSource ?? undefined);
    if (!check.ok) {
      const first = check.issues.find((i) => i.diagnostic.severity === "error")?.diagnostic;
      this.opError = {
        kind: "save",
        diag: {
          code: "E999",
          severity: "error",
          message: `Not saved: the document has a new error${first ? `: ${first.code} ${first.message}` : ""}`,
          path: [],
        },
      };
      this.notify();
      return false;
    }
    // **The only point where disk bytes ≠ this.source**, and the whole of P6 (byte preservation) (#32).
    // For a pure file `restoreEol(toLf(raw), detectEol(raw)) === raw`, so open then save gives the same bytes.
    // Only mixed line ending files are healed to the dominant EOL: the only intended exception.
    const source = this.source;
    const hash = this.doc ? hashValue(this.doc) : null;
    const raw = restoreEol(source, this.eolInfo.eol);
    // Recorded **before writing**: the watch can read the new content before `write` completes (§2.3 echo).
    const prevRaw = this.diskRaw;
    this.diskRaw = raw;
    try {
      await this.filePort.write(raw);
    } catch (e) {
      this.diskRaw = prevRaw;
      throw e;
    }
    // The bytes just written are EOL pure: if they were mixed they are now unified (the #46 indicator goes
    // back to the normal color). Placed **after `await`**: if the write fails the file is still mixed, so
    // the notice must remain.
    this.eolInfo = { ...this.eolInfo, mixed: false };
    // Take **what was written** as the baseline: if the user edited more during the `await`, that edit is
    // not saved yet.
    this.savedHash = hash;
    this.savedSource = source;
    this.conflict = null;
    this.autoSaveSuspended = false; // Chose to overwrite disk with mine: the reason for the R32 pause goes away
    this.notify();
    return true;
  }

  async externalChange(raw: string): Promise<void> {
    // §2.3 ignore echoes: what I just wrote comes back through the watch. Accepting it would stack a reload
    // in history on every save, wiping redo, and raise a conflict banner against myself if I had edited
    // since.
    if (raw === this.diskRaw) return;
    this.diskRaw = raw;
    // Disk entry point: same handling as load (#32).
    const eol = readEolInfo(raw);
    const newSource = toLf(raw);
    const dirtyNow = this.isDirty();
    if (!dirtyNow) {
      await this.applyReloadTransition(newSource, true, eol);
      return;
    }
    // During a conflict disk is not adopted yet, so keep my file's mixed flag.
    this.conflict = { diskSource: newSource, diskEol: eol };
    this.notify();
  }

  async resolveConflict(mode: ConflictResolution): Promise<void> {
    if (!this.conflict) return;
    const diskSource = this.conflict.diskSource;
    const diskEol = this.conflict.diskEol;
    if (mode === "disk") {
      this.autoSaveSuspended = false;
      await this.applyReloadTransition(diskSource, true, diskEol);
      return;
    }
    if (mode === "mine") {
      this.conflict = null;
      this.autoSaveSuspended = false; // The user decided: the next save overwrites disk (§2.3)
      this.notify();
      return;
    }
    // coords: disk structure + reapplied local positions (R32).
    const { doc: merged, dropped } = mergeCoordsOntoDisk(diskSource, this.doc, this.model);
    if (dropped.length > 0) this.coordsDropped = { count: dropped.length, seq: ++this.editSeq };
    const mergedSource = YAML.stringify(merged);
    this.autoSaveSuspended = false;
    // Take the disk EOL: this mode adopts the disk **structure**, so when overwriting that file it is better
    // to keep the diff for the agent minimal. (`YAML.stringify` emits LF, so redetecting here would
    // silently turn a CRLF file into LF, hence it is passed as a parameter.)
    await this.applyReloadTransition(mergedSource, true, diskEol, diskSource);
  }

  // ── live drag preview ───────────────────────────────────────
  previewNodeDrag(nodeId: NodeId, absolute: Vec2): void {
    if (!this.model || !this.layoutCache) return;
    const base = this.layoutCache.result;
    const baseRect = base.rects.get(nodeId);
    if (!baseRect) return;
    const dx = absolute.x - baseRect.x;
    const dy = absolute.y - baseRect.y;

    // Move nodeId and all descendants by the delta: model.nodes is parent-first (topological) order [I10],
    // so one pass completes the descendant set.
    const moved = new Set<NodeId>([nodeId]);
    for (const rn of this.model.nodes.values()) {
      if (rn.parentId !== null && moved.has(rn.parentId)) moved.add(rn.id);
    }
    const rects = new Map<NodeId, Rect>();
    for (const [id, r] of base.rects) {
      rects.set(id, moved.has(id) ? { ...r, x: r.x + dx, y: r.y + dy } : r);
    }

    const scene = compile(this.model, { ...base, rects }, this.viewState, { router: route });
    this.scene = scene;
    this.rf = toReactFlow(scene);
    this.notify();
  }

  /**
   * Live preview during resize: swaps the target node's rect, moves descendants by the origin shift and
   * reruns just compile (including rerouting). ELK, source, doc and undo history unchanged.
   *
   * The box itself is already grown at once by RF's `NodeResizer` from its own store. What this function
   * adds is **edges sticking to the new boundary** (otherwise they stay on the old rect until release).
   *
   * Parent auto size and sibling re-placement are not reflected here (cached ELK rects are used); ELK
   * reruns at commit and settles them. Same fidelity as `previewNodeDrag`, for the same reason.
   */
  previewNodeResize(nodeId: NodeId, rect: Rect): void {
    if (!this.model || !this.layoutCache) return;
    const base = this.layoutCache.result;
    const baseRect = base.rects.get(nodeId);
    if (!baseRect) return;
    const dx = rect.x - baseRect.x;
    const dy = rect.y - baseRect.y;

    // Descendants follow only the origin shift: distributing a size change to them is layout's job (after commit).
    const moved = new Set<NodeId>();
    for (const rn of this.model.nodes.values()) {
      if (rn.parentId !== null && (rn.parentId === nodeId || moved.has(rn.parentId))) moved.add(rn.id);
    }
    const rects = new Map<NodeId, Rect>();
    for (const [id, r] of base.rects) {
      if (id === nodeId) rects.set(id, { ...rect });
      else if (moved.has(id)) rects.set(id, { ...r, x: r.x + dx, y: r.y + dy });
      else rects.set(id, r);
    }

    const scene = compile(this.model, { ...base, rects }, this.viewState, { router: route });
    this.scene = scene;
    this.rf = toReactFlow(scene);
    this.notify();
  }

  previewEdgeWaypoints(edgeId: EdgeId, waypoints: readonly Vec2[]): void {
    if (!this.model || !this.layoutCache) return;
    const edges = this.model.edges.map((e) => (e.id === edgeId ? { ...e, waypoints } : e));
    const model: ResolvedModel = { ...this.model, edges };
    const scene = compile(model, this.layoutCache.result, this.viewState, { router: route });
    this.scene = scene;
    this.rf = toReactFlow(scene);
    this.notify();
  }

  // ── drag position commit ─────────────────────────────────────────────
  toRelativePosition(nodeId: NodeId, absolute: Vec2): Vec2 {
    return this.toRelativePositionIn(this.model?.nodes.get(nodeId)?.parentId ?? null, absolute);
  }

  /**
   * Absolute position → relative to the parent content box (R10, 02-boxmodel §40). The conversion is
   * owned by `toParentRelative` in `@archflow/layout`: recomputing it here would make two copies of the
   * header height and padding defaults, and **those two copies diverging was defect #35** (the mirror
   * hardcoded the padding default 16 and ignored the document's `defaults.layout.padding`).
   *
   * `opts` must be the one **from the layout call that made those rects** (`layoutCache.opts`). Without a
   * cache there is no basis for comparing positions, so the absolute position is returned as is. When
   * `scene` exists the cache does too (both filled in the same branch), so this fallback is never
   * actually reached.
   */
  toRelativePositionIn(parentId: NodeId | null, absolute: Vec2): Vec2 {
    const round = (v: Vec2): Vec2 => ({ x: Math.round(v.x), y: Math.round(v.y) });
    if (parentId === null) return round(absolute);
    const parentScene = this.scene?.nodes.find((n) => n.id === parentId);
    const parentDef = this.model?.nodes.get(parentId)?.def;
    const opts = this.layoutCache?.opts;
    if (!parentScene || !parentDef || !opts) return round(absolute);
    return toParentRelative({ def: parentDef, origin: parentScene.rect }, absolute, opts);
  }
}

export function createEditorStore(filePort: FilePort): EditorStore {
  return new EditorStoreImpl(filePort);
}
