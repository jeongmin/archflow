import { type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactElement, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ACCENT, ELEVATION, INK, LINE, STATE, SURFACE, darkLine } from "@archflow/core";
import type { SelectionTarget } from "../selectionVisibility.js";
import { AlignGrid } from "./AlignGrid.js";
import type { AlignOp } from "./alignment.js";
import { groupScope } from "./grouping.js";
import { LayoutModeMenu } from "./LayoutModeMenu.js";
import { SpacingMenu } from "./SpacingMenu.js";
import type { SpacingAxis } from "./alignment.js";
import type { LayoutTarget } from "./layoutMode.js";

import {
  Background,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  ViewportPortal,
  useKeyPress,
  useStore,
  useStoreApi,
  useUpdateNodeInternals,
  type Node as RFNode,
  type Edge as RFEdge,
  SelectionMode,
  type NodeChange,
} from "@xyflow/react";
import type { DocPatchOp, Rect, ResolvedModel, Scene, SceneNode, Vec2 } from "@archflow/core";
import { Breadcrumb } from "./Breadcrumb.js";
import { NodeLabelEditor } from "./NodeLabelEditor.js";
import { MOVE_EASING, MOVE_MS, planLayoutAnimation, takeArmedPlacements, type AnimationPlan } from "./layoutAnimation.js";
import { directChildren, rovingTabIndex, type ContextId } from "./selectionContext.js";
import { legendNode, nodeTypes } from "@archflow/react";
import { endShape } from "@archflow/scene";
import { planCommit, sizeAsAbsent } from "./inspectorEdits.js";
import { childBoundsOf, clampSize, minSizeOf } from "./nodeSizeBounds.js";
import { setCursor, setZoom } from "../canvasReadout.js";
import { EdgeEditContext, studioEdgeTypes } from "./InteractiveEdge.js";
import { PALETTE_DND_MIME } from "./nodeCreation.js";
import { dropPreviewAt, dropTargetAt, insertionAt, isOutside, subtreeOf, type DropPreview, type InsertionLine } from "./insertionIndex.js";
import { ghostPath, planEdgeCreation, type ConnectMode } from "./edgeCreation.js";
import { dragTarget, passedThreshold, PORT_DOT, PORT_HIT, portPoints, wheelKindStep } from "./connectDrag.js";
import { isAutoParent, planReparent } from "./reparent.js";
import { gridStep } from "../settings.js";
import { GUIDE_THRESHOLD, guideSiblings, planResizeGuides, planSmartGuides, type GuidePlan } from "./smartGuides.js";
import { anchoredViewport, zoomFactor, zoomModeOf } from "./zoom.js";
import { effectiveTheme, getTheme, subscribeTheme } from "../theme.js";
import { canvasFloor } from "../canvasFloor.js";
import type { CanvasApiRef } from "../canvasApi.js";
import type { EditorSnapshot, EditorStore } from "../store/editorStore.js";

/** Exclusive node/edge selection: takes App's single state as is. */
/** @deprecated Alias from the single-selection days; the source of truth is `SelectionTarget` (selectionVisibility.ts). */
export type CanvasSelection = SelectionTarget | null;

/** The legend is on the canvas as a node for the camera; the minimap shows nodes of the document only. */
const minimapNodeClass = (n: RFNode): string => (n.type === "legend" ? "af-minimap-legend" : "");

/** Only the modifier keys we look at on the event RF passes to the drag handler. */
type DragModifiers = { altKey?: boolean; metaKey?: boolean; ctrlKey?: boolean };

/**
 * **Holding `Mod` = "do not help"**: snap off (§4.1) + keep parent (§1). This implements R25 "Alt key
 * reassignment".
 *
 * ## Why not `Alt`
 *
 * §4.1 described holding `Alt` as turning snap off, and keep parent was also implemented with `Alt`.
 * But **R25 had already separated the three**: `Alt+drag = duplicate` · `Ctrl (while dragging) = snap
 * off` · reparent suppression without a modifier. Keeping `Alt` would collide head-on with duplicate on
 * the same gesture the moment it is implemented.
 *
 * ## Why `Mod` and not literally `Ctrl`
 *
 * On macOS, **`Ctrl`+click is a right click**, so the drag start leaks into the context menu. All
 * shortcuts in this repo are written as `Mod` (⌘/Ctrl) (P5), and `Mod` is free while dragging: we
 * closed RF's `selectionKeyCode` and `multiSelectionKeyCode` with `null` (props below) and
 * `zoomActivationKeyCode` is not set, so unused. Canvas selection does not look at `Mod` either (only
 * `shiftKey` and `altKey`).
 *
 * ## Why two policies share one key
 *
 * Turning snap off and keeping the parent **say the same thing**: "turn off auto-correction and leave
 * it where I put it". Two keys would mean two rules to memorize, and usually both are wanted at once.
 * (R25 wanted to replace keep parent with "drop candidate highlight + Esc", but then there would be no
 * way to express *passing over another container while keeping the parent*, a capability already
 * implemented and tested. Only that clause was refined.)
 *
 * `Alt` is left empty during drag and reserved for duplicate (R25). `Alt+click` (deep select §3.1) and
 * `Alt+double-click` (collapse toggle R24) stay as they are since **they are different gestures**.
 */
function noAssistFrom(evt: DragModifiers): boolean {
  return evt.metaKey === true || evt.ctrlKey === true;
}

/**
 * Camera motion staging (§9.1 · #79). The padding is the same as the initial fitView, so `Shift+1`
 * returns to **the screen the document first opened with**: if the two diverge, the same command gives
 * different results.
 */
/** Zoom limits: RF props and the wheel handler must see **the same values** (or it jumps near limits). */
export const ZOOM_MIN = 0.1;
export const ZOOM_MAX = 2;

/** How long port dots remain after leaving a node: a window to cross to the outer half of a dot. */
const PORTS_LINGER_MS = 160;

/** Connection rejection indicator (§8.1). */
interface Reject {
  nodeId: string;
  message: string;
  seq: number;
  /** A rejection from releasing a drag: the session has already ended, so it stands alone. */
  afterDrag?: boolean;
}

const CAMERA_PADDING = 0.15;
const CAMERA_MS = 240;

/**
 * Minimum canvas width to draw the minimap (200×150). 200/560 ≈ 36%; below that it is more obstruction
 * than guide. The pane width is kept by RF with a ResizeObserver, so the DOM is not read again.
 */
const MINIMAP_MIN_PANE = 560;

/**
 * With `prefers-reduced-motion: reduce`, **move instantly** (duration 0). The camera moves the whole
 * screen, the most bothersome axis under reduced motion; the node animation of #73 already reads the
 * same signal. It is queried on every call because users can change the OS setting mid-session (cheap).
 */
function cameraMs(): number {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ? 0
    : CAMERA_MS;
}

/**
 * RF node DOM: we have no ref, so it is found by `data-id` (the same access surface #78 used to inject
 * tabIndex via `domAttributes`). Node ids are R3 (`^[a-z][a-z0-9_-]{0,63}$`), so they are **CSS
 * identifiers as is** and need no escaping; edges differ (derived ids are `a->b~0`, R26).
 */
function nodeEl(root: ParentNode, id: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`);
}

/**
 * Node id under the screen coordinates. It follows `pointer-events`, so it is **the same decision as
 * the connect tool click**. It finds the node even if an edge covers it, but chrome such as the minimap
 * and controls does not count as canvas.
 */
function nodeIdAtPoint(at: Vec2): string | null {
  const hits = document.elementsFromPoint(at.x, at.y);
  if (hits[0]?.closest(".react-flow__panel") != null) return null;
  for (const el of hits) {
    const id = el.closest<HTMLElement>(".react-flow__node")?.dataset["id"];
    if (id !== undefined) return id;
  }
  return null;
}

/**
 * Writes the transition animation onto the DOM (§4.3 · #73); **`layoutAnimation.ts` owns the
 * policy**.
 *
 * Keyframes are given **in absolute coordinates**: the current DOM transform is not read, so start and
 * end are exact even if RF has not yet updated the node style (it goes through its own store once
 * more).
 *
 * The `updateNodeInternals` effect above runs twice within these 200ms (immediately + 120ms). The sizes
 * it measures are mid-animation values, but **edge paths are already computed by our router**, so the
 * screen is unaffected, and a ResizeObserver corrects to the final size when the animation ends. Even
 * if RF rewrites the inline style, the animation wins (the animation origin outranks inline).
 */
function runLayoutAnimation(root: HTMLElement, plan: AnimationPlan): void {
  const timing: KeyframeAnimationOptions = { duration: MOVE_MS, easing: MOVE_EASING };
  for (const m of plan.moves) {
    const el = nodeEl(root, m.id);
    if (el === null) continue;
    if (m.moved) {
      el.animate(
        [{ transform: `translate(${m.from.x}px, ${m.from.y}px)` }, { transform: `translate(${m.to.x}px, ${m.to.y}px)` }],
        timing,
      );
    }
    // Container boxes change in size, not place (measured: `cloud` 1036x776 → 1640x400).
    if (m.resized) {
      el.animate(
        [
          { width: `${m.from.w}px`, height: `${m.from.h}px` },
          { width: `${m.to.w}px`, height: `${m.to.h}px` },
        ],
        timing,
      );
    }
  }
  // Lines that are off fade in from transparent: `ease-in` keeps them faint until nodes almost arrive.
  for (const id of plan.fadeEdgeIds) {
    const el = root.querySelector<SVGGElement>(`.react-flow__edge[data-id="${CSS.escape(id)}"]`);
    el?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE_MS, easing: "ease-in" });
  }
}

interface CanvasProps {
  store: EditorStore;
  snapshot: EditorSnapshot;
  /** The selection **that passed the guard** (App computes it once with `pruneSelection`). */
  selection: readonly SelectionTarget[];
  /**
   * `additive` = Shift click (toggle, §3.1). A click on empty canvas is `null`.
   *
   * **`next` is "what was hit", not the final target**: App resolves the §3.1 click rule (lift up to a
   * direct child of the context) with `resolveClick`. `deep` = `Alt+click` (R42) skips that rule.
   */
  onSelect(next: SelectionTarget | null, additive?: boolean, deep?: boolean): void;
  /** Rubber band result: **replaces** with the node id list (§3.1 "drag on empty canvas"). */
  onSelectMany(ids: readonly string[]): void;
  /** Align toolbar (§4.2): `planAlign` owns the policy, App applies it. */
  onAlign(op: AlignOp): void;
  /** Group (§4.2 · #59). */
  onGroup(): void;
  /** Layout conversion (§4.3 · #63): a multi-selection is grouped first, then the mode applied. */
  onPickLayoutMode(target: LayoutTarget): void;
  /** Even spacing (§4.2 · #62): the remedy for groups where distribution degenerates. */
  onEvenSpacing(axis: SpacingAxis, gap: number): void;
  /**
   * An item dragged from the palette was dropped: `key` is `PaletteItem.key`, `at` is **flow (world)
   * coordinates**. Screen → flow conversion needs `useReactFlow`, so it is possible only inside the
   * provider (here).
   */
  onPaletteDrop(key: string, at: Vec2): void;
  /**
   * Plug the canvas command channel here: outside the provider (palette, outline, status bar) cannot
   * touch RF directly. Palette click creation uses the "viewport center" (§1.3), outline targets and the
   * edge list use camera moves.
   */
  canvasApiRef: CanvasApiRef;
  /** Selection context (§3.3 · #61): `null` = root. Used by the breadcrumb and entry gestures. */
  contextId: ContextId;
  /** Double-click entry (§3.3 · R24): App decides rejection and shows the banner. */
  onEnterContext(nodeId: string): void;
  /** Breadcrumb segment click = return to that scope (§1.4). */
  onJumpContext(next: ContextId): void;
  /** Waypoint commit (§8.3 · #65): also pins endpoint positions if needed. App owns the policy. */
  onCommitWaypoints(edgeId: string, waypoints: readonly Vec2[] | undefined): void;
  /**
   * Position gesture commit (#81): App owns the policy (incl. bake) and banner; here only **geometry**
   * is given. Returning `false` means nothing was committed, so the preview is reverted.
   */
  onCommitMove(nodeId: string, absolute: Vec2): Promise<boolean>;
  onCommitReparent(nodeId: string, parentId: string | null, index: number | undefined, anchor: Vec2): Promise<boolean>;
  onCommitResize(nodeId: string, size: { w: number; h: number } | null, origin: Vec2 | null): Promise<boolean>;
  /** The document was swapped during the drag and the commit dropped: worth telling the user. */
  onStaleDrag(): void;
  /** `Alt+drag` duplicate (R25): the original stays, a copy at the drop point. App owns policy/banner. */
  onDuplicateDrag(nodeId: string, at: Vec2, parentId: string | null): void;
  /** Node whose label is being edited in place (§3.1 · #66); `null` = not editing. */
  editingLabelId: string | null;
  /** Double-click on a leaf = enter label editing (§3.1). App decides eligibility and shows the banner. */
  onBeginLabelEdit(nodeId: string): void;
  onCommitLabel(nodeId: string, next: string): void;
  onCancelLabel(): void;
  /** Connect tool (§8.1): `null` = off. App owns the mode state since it is shared with the palette button. */
  connect: ConnectMode | null;
  /** Set or clear the source. Successful creation, empty-space click and Esc reset it to `null` (chaining). */
  onConnectSource(nodeId: string | null): void;
  /** Port dot drag (§8.1 · #49): a session opens when the threshold is crossed, closes on drop or cancel. */
  onConnectDragStart(nodeId: string): void;
  onConnectDragEnd(): void;
  /** Wheel during drag = kind cycle (§8.1). */
  onCycleKind(dir: 1 | -1): void;
}

function CanvasInner({ store, snapshot, selection, onSelect, onSelectMany, onAlign, onGroup, onPickLayoutMode, onEvenSpacing, onPaletteDrop, canvasApiRef, connect, onConnectSource, onConnectDragStart, onConnectDragEnd, onCycleKind, contextId, onEnterContext, onJumpContext, onCommitMove, onCommitReparent, onCommitResize, onStaleDrag, onDuplicateDrag, editingLabelId, onBeginLabelEdit, onCommitLabel, onCancelLabel }: CanvasProps) {
  const rf = useReactFlow();
  // The canvas follows the diagram and not the app theme ([[canvasFloor]]). The app theme counts only
  // while the document gives no floor of its own, so its changes still have to re-render.
  useSyncExternalStore(subscribeTheme, getTheme);
  const floor = canvasFloor(snapshot.scene?.theme.background, effectiveTheme());
  const flowStore = useStoreApi();
  // Pane width, for the minimap collapse decision (`MINIMAP_MIN_PANE` below). RF keeps the value, so a
  // re-render comes only when actually needed.
  const paneWidth = useStore((st) => st.width);
  /**
   * Derived values of the connect tool (§8.1): **the declaration must be above**. The `nodes` useMemo
   * below runs callbacks during render, so declaring after it blows up with a TDZ error. The rest of the
   * connect state and handlers are in the block below.
   */
  const pendingSource = connect?.source ?? null;
  const connectOff = connect === null;
  const connectDragging = connect?.drag === true;
  /** Latest values read by native listeners (wheel, window pointer): `Tab` or file watch can change them mid-drag. */
  const live = useRef({ connect, onCycleKind });
  live.current = { connect, onCycleKind };
  const wheelAcc = useRef(0);
  /**
   * **Space = temporary pan (hand tool), anywhere.** RF's `panActivationKeyCode` (default Space) turns
   * only *empty canvas* drags into pans, and **a drag on a node still grabs the node**: the per-node
   * `useDrag` (d3-drag) looks only at `nodesDraggable` and knows nothing of the space state (measured in
   * RF source, `disabled: node.hidden || !isDraggable` in `NodeWrapper`). So `nodesDraggable` itself is
   * turned off with space to cut that path: if the node's d3-drag is never attached, the mousedown goes
   * straight to the pane's pan logic (with space pressed, RF internally promotes `panOnDrag` to `true`
   * so left click pans too). Click handling is killed as well: even with `nodesDraggable=false`,
   * `onClick` is alive (RF turns `hasPointerEvents` on from the mere presence of `onClick`), so
   * space+click could leak into selection.
   */
  const spacePressed = useKeyPress("Space");
  /**
   * **Shift+drag = rubber band** (§3.1 update; the default drag is changed to pan below). RF's
   * `selectionOnDrag` prop reacts only when `eventTargetIsContainer` (a real empty canvas click)
   * (measured in RF source `Pane.onPointerDownCapture`), so gating this value on the Shift state does not
   * touch clicks or drags on nodes at all. With `selectionKeyCode="Shift"` it would have intercepted
   * Shift+click on nodes too and killed the existing Shift+click toggle (§3.1, `onNodeClick`).
   */
  const shiftPressed = useKeyPress("Shift");
  /**
   * Hands the conversion that is only possible inside the provider out to App: used by palette click
   * creation (§1.3).
   *
   * Registered **only once** in an effect. It was first assigned in the render body, but this component
   * re-renders every preview frame (60 per second during drag), so a value that changes at most once was
   * rebuilt every frame. The DOM is not read either: RF keeps `width/height/transform` in the store via
   * a ResizeObserver, so the forced-layout round trip of `getBoundingClientRect()` +
   * `screenToFlowPosition` is not needed.
   */
  useEffect(() => {
    canvasApiRef.current = {
      viewportCenter: () => {
        const { domNode, transform, width, height } = flowStore.getState();
        if (domNode === null) return null;
        const [tx, ty, zoom] = transform;
        return { x: (width / 2 - tx) / zoom, y: (height / 2 - ty) / zoom };
      },
      focusRect: (rect, mode = "pan") =>
        mode === "zoom"
          ? // With width and height 0 (an edge collapsed to a point) RF drives the zoom to infinity and sticks at
          // `maxZoom`.
            // Give it a minimum size so it becomes "around that point".
            rf.fitBounds(
              { x: rect.x, y: rect.y, width: Math.max(rect.w, 1), height: Math.max(rect.h, 1) },
              { padding: CAMERA_PADDING, duration: cameraMs() },
            )
          : // Keep the zoom and **only pan**: changing the zoom by fit would jump on every outline row scanned.
            rf.setCenter(rect.x + rect.w / 2, rect.y + rect.h / 2, { zoom: rf.getZoom(), duration: cameraMs() }),
      fitAll: () => rf.fitView({ padding: CAMERA_PADDING, duration: cameraMs() }),
      resetZoom: () => rf.zoomTo(1, { duration: cameraMs() }),
    };
    return () => {
      canvasApiRef.current = null;
    };
  }, [flowStore, rf, canvasApiRef]);
  /**
   * Executor of wheel zoom. [[zoom]] owns the policy.
   *
   * It must be a **native listener**: React's `onWheel` may attach as passive, so `preventDefault` has
   * no effect (the page would scroll along). `{ passive: false }` is specified explicitly.
   *
   * The container is the RF store's `domNode`: adding our own ref could give a different element from
   * what RF sees (pan and zoom are handled by d3-zoom on that node).
   */
  useEffect(() => {
    const dom = flowStore.getState().domNode;
    if (dom === null) return;
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      // The wheel during a port dot drag cycles the kind, not zoom (§8.1).
      if (live.current.connect?.drag === true) {
        const r = wheelKindStep(wheelAcc.current, e.deltaY);
        wheelAcc.current = r.acc;
        if (r.step !== 0) live.current.onCycleKind(r.step);
        return;
      }
      const rect = dom.getBoundingClientRect();
      const next = anchoredViewport(
        rf.getViewport(),
        zoomFactor(e.deltaY, zoomModeOf(e)),
        { x: e.clientX - rect.left, y: e.clientY - rect.top },
        ZOOM_MIN,
        ZOOM_MAX,
      );
      rf.setViewport(next);
    };
    dom.addEventListener("wheel", onWheel, { passive: false });
    return () => dom.removeEventListener("wheel", onWheel);
  }, [flowStore, rf]);

  const updateNodeInternals = useUpdateNodeInternals();
  const didFitOnce = useRef(false);

  // fitView on load: once, at the moment nodes are first filled.
  useEffect(() => {
    if (!didFitOnce.current && snapshot.rf && snapshot.rf.nodes.length > 0) {
      didFitOnce.current = true;
      requestAnimationFrame(() => {
        rf.fitView({ padding: CAMERA_PADDING, duration: 0 });
        // Seed the status bar zoom display: onMove may depend only on user input, so set the initial value.
        setZoom(rf.getZoom());
      });
    }
  }, [snapshot.rf, rf]);

  // Force re-measuring node internals (handle bounds) when the Scene changes. RF normally measures with a
  // ResizeObserver, but in background/headless (document.hidden) tabs the RO is throttled and edges do
  // not mount. updateNodeInternals measures immediately with getBoundingClientRect, so edges render
  // regardless of visibility. In the foreground it is idempotent (harmless).
  useEffect(() => {
    if (!snapshot.rf || snapshot.rf.nodes.length === 0) return;
    const ids = snapshot.rf.nodes.map((n) => n.id);
    updateNodeInternals(ids);
    const t = setTimeout(() => updateNodeInternals(ids), 120);
    return () => clearTimeout(t);
  }, [snapshot.rf, updateNodeInternals]);

  /**
   * Layout conversion animation (§4.3 · #73): runs **only when armed** (the entry point arms it right
   * before the conversion).
   *
   * It is `useLayoutEffect`: the animation must be applied right after the DOM update and before paint so
   * the new place does not leak for even one frame. When not armed it reads one slot and ends, so it is
   * cheap on drag preview frames too.
   */
  useLayoutEffect(() => {
    const before = takeArmedPlacements();
    if (before === null) return;
    const root = flowStore.getState().domNode;
    if (root === null) return;
    const plan = planLayoutAnimation({
      before,
      after: snapshot.scene,
      // Same defense as `App`'s narrow screen detection: old or non-browser environments lack `matchMedia`.
      reducedMotion:
        typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    });
    if (plan.moves.length === 0) return;
    runLayoutAnimation(root, plan);
  }, [snapshot, flowStore]);

  // Drag preview is throttled by rAF: compile+route runs once per frame, not on every pointermove
  // (120Hz+ on high refresh rates). Cancel on dragStop/unmount so the last scheduled frame does not run
  // after the dragStop commit and overwrite the settled state.
  const dragRaf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(dragRaf.current), []);

  /**
   * Children of an auto-layout parent are in **reorder mode** (03-ux §3.4). `null` = coordinate drag.
   *
   * Siblings are not pushed during drag: `previewNodeDrag` only delta-moves the cached layout rects, so
   * siblings stay put and only the dragged node follows the cursor. The live reflow forbidden by §132
   * structurally cannot happen (so there is also no S6-B, where index decision oscillates under its own
   * reflow).
   */
  const [dragHint, setDragHint] = useState<{
    line: InsertionLine | null;
    /** Drop candidate container: §1 "highlight the drop candidate container under the cursor in real time". */
    targetId: string | null;
    /** Escape forecast (§3.4 "the original container gets a red dashed line"): the **current** parent when it changes. */
    escapingFrom: string | null;
  } | null>(null);
  /** One frame of smart guides (§4.1): same lifetime as `dragHint` (drag start to end). */
  const [guides, setGuides] = useState<GuidePlan | null>(null);

  /** Binds `isAutoParent` with the model: the same predicate is used inside `planReparent`. */
  const isAuto = (parentId: string | null): parentId is string => isAutoParent(snapshot.model, parentId);

  /** Is this node a child of an auto parent? Then order, not position, is recorded in the document. */
  function reorderParentOf(nodeId: string): string | null {
    const parentId = snapshot.model?.nodes.get(nodeId)?.parentId ?? null;
    return isAuto(parentId) ? parentId : null;
  }

  /** Center of the dragged node (flow absolute): §1 defines the center point as the drop criterion. */
  function centerOf(nodeId: string, at: Vec2): Vec2 {
    const r = snapshot.scene?.nodes.find((n) => n.id === nodeId)?.rect;
    return { x: at.x + (r?.w ?? 0) / 2, y: at.y + (r?.h ?? 0) / 2 };
  }

  /**
   * Settled rects at drag start, used to revert the preview when it ends without change.
   *
   * `docHash` is captured too (#81). While a drag takes several seconds, file watching (700ms polling) or
   * a debounced source panel commit can swap the document, and then the geometry we hold is **of the old
   * generation**. It used to be one stale coordinate, but bake freezes N siblings with those old rects,
   * so compare before committing.
   */
  const dragOrigin = useRef<{ id: string; at: Vec2; docHash: string | null } | null>(null);
  /** Values stuck to siblings in the previous frame: the next frame carries them so boundaries do not jitter. */
  const snapHeld = useRef<GuidePlan["held"] | null>(null);

  function handleNodeDragStart(_evt: unknown, node: RFNode): void {
    snapHeld.current = null;
    const r = snapshot.scene?.nodes.find((n) => n.id === node.id)?.rect;
    dragOrigin.current = r
      ? { id: node.id, at: { x: r.x, y: r.y }, docHash: store.getState().model?.docHash ?? null }
      : null;
  }

  /** Is the document seen at drag start still the same? If not, drop the commit (comment above). */
  function documentUnchanged(nodeId: string): boolean {
    const o = dragOrigin.current;
    if (o === null || o.id !== nodeId) return true; // No marker means nothing to judge by: let it through
    return o.docHash === (store.getState().model?.docHash ?? null);
  }

  /** Reverts the preview to the drag start position, when there is no commit or it was dropped. */
  function revertPreview(nodeId: string): void {
    const o = dragOrigin.current;
    if (o?.id === nodeId) store.previewNodeDrag(nodeId, o.at);
  }

  /**
   * One smart guide computation (§4.1 · the pure layer is [[smartGuides]]).
   *
   * **Drag frames and the commit share this function.** If only frames snapped and the commit used RF's
   * raw `node.position`, the on-screen position and the one written to the file would differ. The values
   * stuck in the previous frame (`snapHeld`) carry into the commit too, or a node that looked stuck would
   * come loose on release.
   *
   * **Only the grid is an exception that applies when `dropping`.** If it jumped per cell while dragging,
   * the screen would look shaky ([[smartGuides]]).
   *
   * **`noAssist` is the `Mod` hold** (R25 reassignment). This argument takes a *policy*, not a key:
   * bundling snap off and keep parent into one meaning ("the app does not help") is the core of that
   * reassignment, and passing the key name down here would shake the policy code next time the key
   * changes.
   *
   * **When moving to another parent, do not align with siblings.** A line drawn against the old parent's
   * siblings is false guidance. The grid stays on: the new parent's content box is the origin, so values
   * are still written as multiples of the step after moving.
   *
   * The caller decides `target` from the **pre-snap** position first and passes it in. Snap must not push
   * the center and **change the drop target itself**.
   */
  function guidesFor(nodeId: string, at: Vec2, noAssist: boolean, target: string | null, dropping = false): GuidePlan {
    const r = snapshot.scene?.nodes.find((n) => n.id === nodeId)?.rect;
    const moving = { x: at.x, y: at.y, w: r?.w ?? 0, h: r?.h ?? 0 };
    // An auto parent (row/column/grid) ignores positions, so a guide would be a false promise: reorder
    // instead (§3.4).
    if (r === undefined || isAuto(target)) return { at: { x: at.x, y: at.y }, guides: [], spacings: [] };
    const staying = target === (snapshot.model?.nodes.get(nodeId)?.parentId ?? null);
    // Absolute origin of the parent content box: rather than recompute the conversion, get it by feeding
    // (0,0) to the store's inverse conversion.
    const zero = store.toRelativePositionIn(target, { x: 0, y: 0 });
    const from = dragOrigin.current;
    return planSmartGuides({
      moving,
      siblings: staying
        ? guideSiblings(snapshot.model, snapshot.scene, nodeId, subtreeOf(snapshot.model, nodeId))
        : [],
      held: staying ? snapHeld.current : null,
      ...(dropping
        ? {
            grid: {
              step: gridStep(),
              origin: { x: 0 - zero.x, y: 0 - zero.y },
              ...(staying && from?.id === nodeId ? { start: from.at } : {}),
            },
          }
        : {}),
      // threshold is in **screen** px: fixed in flow units, it cannot be hit by hand at 37% zoom.
      threshold: GUIDE_THRESHOLD / Math.max(flowStore.getState().transform[2], 0.01),
      disabled: noAssist,
    });
  }

  function handleNodeDrag(evt: DragModifiers, node: RFNode): void {
    const pos = { x: node.position.x, y: node.position.y };
    const noAssist = noAssistFrom(evt);
    cancelAnimationFrame(dragRaf.current);
    dragRaf.current = requestAnimationFrame(() => {
      // **Decide the drop target from the pre-snap position**: snap must not push the center and change it.
      const cur = snapshot.model?.nodes.get(node.id)?.parentId ?? null;
      const target = dropTargetAt({
        model: snapshot.model,
        scene: snapshot.scene,
        nodeId: node.id,
        center: centerOf(node.id, pos),
        lockParent: noAssist,
      });
      const g = guidesFor(node.id, pos, noAssist, target);
      snapHeld.current = g.held ?? null;
      setGuides(g.guides.length > 0 || g.spacings.length > 0 ? g : null);
      store.previewNodeDrag(node.id, g.at);
      const center = centerOf(node.id, g.at);
      // Draw the insert line only when entering (or staying in) an auto parent. `exclude` matters only
      // **when staying in the same parent**: moving to another parent, it is not in that sibling list.
      const line = isAuto(target)
        ? (insertionAt({
            model: snapshot.model,
            scene: snapshot.scene,
            parentId: target,
            point: center,
            ...(target === cur ? { exclude: node.id } : {}),
          })?.line ?? null)
        : null;
      setDragHint({ line, targetId: target, escapingFrom: target === cur ? null : cur });
    });
  }

  function handleNodeDragStop(evt: DragModifiers, node: RFNode): void {
    cancelAnimationFrame(dragRaf.current);
    setDragHint(null);
    setGuides(null);
    const raw = { x: node.position.x, y: node.position.y };
    const cur = snapshot.model?.nodes.get(node.id)?.parentId ?? null;
    // **Same order** as the frames: decide the drop target from the pre-snap position, then snap.
    const target = dropTargetAt({
      model: snapshot.model,
      scene: snapshot.scene,
      nodeId: node.id,
      center: centerOf(node.id, raw),
      lockParent: noAssistFrom(evt),
    });
    // **The commit goes through snap too**: snapping only in frames makes the screen and file positions
    // differ.
    const at = guidesFor(node.id, raw, noAssistFrom(evt), target, true).at;
    const center = centerOf(node.id, at);

    // Do not commit if the document was swapped during the drag (#81): the geometry we hold is of the old
    // generation, so baking it as is would freeze N siblings at **stale places**.
    if (!documentUnchanged(node.id)) {
      revertPreview(node.id);
      onStaleDrag();
      return;
    }

    /**
     * **`Alt+drag` = duplicate** (R25). The original returns to its place and **a copy is made at the drop
     * point**.
     *
     * In draw.io and Figma the copy follows the cursor **during** the drag and the original remains. We
     * split at drop time and get only the same result: during the drag the original follows as preview (the
     * end state is identical). Creating the copy at the start would require swapping the drag target RF
     * holds for a new node, making the wiring much more complex.
     */
    if (evt.altKey === true) {
      revertPreview(node.id);
      onDuplicateDrag(node.id, at, target);
      return;
    }

    // ── Keep parent ──────────────────────────────────────────────────
    if (target === cur) {
      // **No positions are written for auto-layout parents** (#42). The resize commit had this check but the
      // drag commit did not, so dragging a row child left an ignorable `position` in the file and it bounced
      // back on the next compile: S6-A "rubber band node". The right handling is to **reorder** (§3.4).
      if (isAuto(cur)) {
        const r = insertionAt({ model: snapshot.model, scene: snapshot.scene, parentId: cur, point: center, exclude: node.id });
        const current = snapshot.model?.nodes.get(cur)?.childIds.indexOf(node.id) ?? -1;
        // Emit no op if it is in the same place: only revert the preview so the undo stack is not polluted.
        if (r === null || r.index === current) {
          revertPreview(node.id);
          return;
        }
        void store.dispatch({ op: "node.move", id: node.id, parentId: cur, index: r.index });
        return;
      }
      // If snap put it back in place, it is not a move. Committing would pin an unpositioned node with no
      // visible change.
      const from = dragOrigin.current;
      if (from?.id === node.id && Math.round(from.at.x) === at.x && Math.round(from.at.y) === at.y) {
        revertPreview(node.id);
        return;
      }
      store.previewNodeDrag(node.id, at); // Show it settling onto the grid before the commit (re-placement) finishes
      // free parent: App owns policy and banner (same shape as `onCommitWaypoints`). The result is received
      // because the preview must be reverted if there is no commit or it fails.
      void onCommitMove(node.id, at).then((applied) => {
        if (!applied) revertPreview(node.id);
      });
      return;
    }

    // ── reparent (02-boxmodel §1 · §40) ─────────────────────────────
    // `planReparent` owns the policy: outline row DnD (§1.3 tab B) appeared as a second consumer that must
    // make the same decision **without coordinates**, and inlining it here would make two copies of the
    // policy. This path provides only two pieces of geometry: the insert index of an auto parent, and the
    // position to preserve (= where the mouse is). The outline puts the row order and the current rect
    // origin in the same places.
    const index = isAuto(target)
      ? (insertionAt({ model: snapshot.model, scene: snapshot.scene, parentId: target, point: center })?.index ?? undefined)
      : undefined;
    void onCommitReparent(node.id, target, index, at).then((applied) => {
      // Rejection (cycle, domain) is unreachable on the geometry path: `containerAt` excludes its own subtree
      // from candidates and the index comes from counting. Still, do not swallow it silently; revert the preview.
      if (!applied) revertPreview(node.id);
    });
  }

  // ── Status bar readouts (§1.6) ──────────────────────────────────
  // Cursor position and zoom exist only inside RF, so they cannot be read outside the provider (status
  // bar). Push them into a dedicated tiny store so **only the status bar** re-renders
  // ([[canvasReadout]]): in App state, the canvas would re-render on every mouse move. Coordinate
  // conversion happens once per rAF.
  const cursorRaf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(cursorRaf.current), []);
  useEffect(() => () => setCursor(null), []); // Leave no stale coordinates on unmount

  function handlePaneMouseMove(evt: ReactMouseEvent): void {
    const { clientX, clientY } = evt;
    cancelAnimationFrame(cursorRaf.current);
    cursorRaf.current = requestAnimationFrame(() => {
      const flow = rf.screenToFlowPosition({ x: clientX, y: clientY });
      setCursor(flow);
      // The ghost uses the same conversion, only while the connect tool is on (§8.1).
      if (pendingSource !== null) setGhost(flow);
    });
  }

  // ── Resize (§3.2) ───────────────────────────────────────────────
  // RF's NodeResizer sends results as dimensions/position changes in onNodesChange (`resizing: true` =
  // dragging, `false` = end). So node components know nothing of the store and this is the only wiring
  // point, the same structure as receiving drags via onNodeDrag/onNodeDragStop.
  const resizeRaf = useRef(0);
  /** Selection accumulated while the rubber band runs; `null` = no band. */
  const banding = useRef<Set<string> | null>(null);
  /**
   * Whether the size actually moved in this drag + the last preview rect (after snap) + the start rect.
   *
   * `start` is held separately because the preview swaps `snapshot.scene`, so mid-frame scene rects are
   * already "now" values. Which edge moves (#86 snap), whether the origin changed (commit) and where to
   * revert on cancel must all be compared against the **starting point**.
   */
  const resizing = useRef<{
    id: string;
    rect: Rect;
    start: Rect;
    moved: boolean;
    /** The pre-snap rect and stuck values: recomputed with the grid added on release. */
    raw: Rect;
    held: ReturnType<typeof planResizeGuides>["held"];
  } | null>(null);
  useEffect(() => () => cancelAnimationFrame(resizeRaf.current), []);

  /**
   * **Holding `Mod` during resize = snap off** (same rule as drag's `noAssistFrom`).
   *
   * A drag handler gets the event, but RF reports resize only as dimensions changes in `onNodesChange`,
   * so there is no way to know modifier keys. So the last state is taken from pointer and key events:
   * pressing or releasing the key while holding the handle takes effect on the next frame.
   */
  const modHeld = useRef(false);
  useEffect(() => {
    const track = (e: PointerEvent | KeyboardEvent): void => {
      modHeld.current = noAssistFrom(e);
    };
    window.addEventListener("pointermove", track, true);
    window.addEventListener("keydown", track, true);
    window.addEventListener("keyup", track, true);
    return () => {
      window.removeEventListener("pointermove", track, true);
      window.removeEventListener("keydown", track, true);
      window.removeEventListener("keyup", track, true);
    };
  }, []);

  /**
   * Same width/height snap for one resize frame (§3.2 · #86). **Shared by frames and the commit**: the
   * snapped rect goes to the preview and that rect is stored in `resizing.current` as is and committed,
   * so the on-screen size equals the size written to the file.
   *
   * It is on inside auto parents (row/column/grid) too: what such a parent ignores is **position**, not
   * size (`size` is honored as is). The reason drag guides are off in auto parents does not apply here.
   */
  function resizeGuidesFor(nodeId: string, rect: Rect, start: Rect, dropping = false) {
    const sceneNode = snapshot.scene?.nodes.find((n) => n.id === nodeId);
    const min = sceneNode ? minSizeOf(childBoundsOf(snapshot.scene?.nodes, nodeId, sceneNode)) : undefined;
    return planResizeGuides({
      rect,
      start,
      siblings: guideSiblings(snapshot.model, snapshot.scene, nodeId, subtreeOf(snapshot.model, nodeId)),
      threshold: GUIDE_THRESHOLD / Math.max(flowStore.getState().transform[2], 0.01),
      disabled: modHeld.current,
      held: resizing.current?.id === nodeId ? (resizing.current.held ?? null) : null,
      ...(dropping ? { step: gridStep() } : {}),
      ...(min ? { min } : {}),
    });
  }

  function handleNodesChange(changes: NodeChange<RFNode>[]): void {
    /**
     * **Absorbs the rubber band result into the app selection** (§3.1 "drag on empty canvas").
     *
     * When the band ends RF sends a batch of `type:"select"` changes at once. We inject `selected` from
     * store state, so those changes **must be received here and moved into the app set**, or only RF's
     * internal ledger changes and the ring flashes briefly and disappears on the next render.
     *
     * RF calls `resetSelectedElements()` at band start, so this batch is **the whole result** (not
     * incremental). So it is used as a replacement (`selectMany`, App.tsx): Shift is now **the trigger of
     * the band itself** (`selectionOnDrag` below), leaving nothing to mean "add to the existing selection".
     */
    /**
     * Collects `select` changes **only while the rubber band runs** (§3.1 "drag on empty canvas").
     *
     * Two things were learned by measurement:
     * 1. RF sends `select` changes **for a plain node click too**. Absorbing unconditionally overwrites the
     *    result of the Shift toggle in `onNodeClick` right away (picking three left only the last).
     * 2. RF is **controlled**, so it does not apply those changes to its own store. So reading
     *    `getNodes()` at `onSelectionEnd` gives no band result: we have to collect the changes ourselves.
     */
    if (banding.current !== null) {
      for (const c of changes) {
        if (c.type !== "select") continue;
        if (c.selected) banding.current.add(c.id);
        else banding.current.delete(c.id);
      }
    }
    for (const ch of changes) {
      if (ch.type === "dimensions" && ch.dimensions) {
        const node = snapshot.rf?.nodes.find((n) => n.id === ch.id);
        if (!node) continue;
        const prev = resizing.current?.id === ch.id ? resizing.current : null;
        // A position change (top/left handle) comes in the same batch; if absent, keep the origin.
        const posChange = changes.find((c) => c.type === "position" && c.id === ch.id);
        const origin =
          posChange?.type === "position" && posChange.position
            ? posChange.position
            : (prev?.raw ?? { x: node.position.x, y: node.position.y });
        const rect: Rect = {
          x: origin.x,
          y: origin.y,
          w: ch.dimensions.width,
          h: ch.dimensions.height,
        };
        if (ch.resizing === true) {
          // The scene rect of the first frame is the starting point: no preview has run yet.
          const start = prev?.start ?? snapshot.scene?.nodes.find((n) => n.id === ch.id)?.rect ?? rect;
          const g = resizeGuidesFor(ch.id, rect, start);
          resizing.current = { id: ch.id, rect: g.rect, start, moved: true, raw: rect, held: g.held };
          cancelAnimationFrame(resizeRaf.current);
          resizeRaf.current = requestAnimationFrame(() => {
            setGuides(g.sizes.length > 0 ? { at: { x: g.rect.x, y: g.rect.y }, guides: [], spacings: [], sizes: g.sizes } : null);
            store.previewNodeResize(ch.id, g.rect);
          });
        } else {
          cancelAnimationFrame(resizeRaf.current);
          setGuides(null);
          // Just pressing and releasing a handle also sends an end change: commit only drags that actually moved.
          if (prev?.moved) {
            const dropped = resizeGuidesFor(ch.id, prev.raw, prev.start, true).rect;
            store.previewNodeResize(ch.id, dropped);
            commitResize(ch.id, dropped, prev.start);
          }
          resizing.current = null;
        }
      }
    }
  }

  function commitResize(nodeId: string, rect: Rect, start: Rect): void {
    const sceneNode = snapshot.scene?.nodes.find((n) => n.id === nodeId);
    const resolved = snapshot.model?.nodes.get(nodeId);
    if (!sceneNode || !resolved) return;
    const min = minSizeOf(childBoundsOf(snapshot.scene?.nodes, nodeId, sceneNode));
    // Drag values are rounded: unlike typing, precision is not intended, and the source stays tidy.
    const size = clampSize({ w: Math.round(rect.w), h: Math.round(rect.h) }, min);
    const sizePlan = planCommit(sizeAsAbsent, resolved.def.size, size);

    // Write position only when the origin moved (top/left handle) **and the parent honors positions**. A
    // row/column/grid parent ignores child positions (W303), so writing leaves a dead value in the file.
    const managed = isAuto(resolved.parentId);
    const moved =
      !managed &&
      (Math.round(rect.x) !== Math.round(start.x) || Math.round(rect.y) !== Math.round(start.y));

    // App owns the policy (bake) and banner. With no commit, revert the preview.
    void onCommitResize(nodeId, sizePlan === null ? null : size, moved ? { x: rect.x, y: rect.y } : null).then(
      (applied) => {
        if (!applied) store.previewNodeResize(nodeId, start);
      },
    );
  }

  // Selection display: only set RF's selected flag; node/edge components handle the style.
  const selectedNodes = useMemo(() => new Set(selection.filter((t) => t.kind === "node").map((t) => t.id)), [selection]);
  const selectedEdges = useMemo(() => new Set(selection.filter((t) => t.kind === "edge").map((t) => t.id)), [selection]);
  /**
   * **Resize handles only when exactly one is selected.** Passing them to a multi-selection shows N
   * resizers, and since each RF `NodeResizer` changes only its own node, that is not "resize several
   * together" but just a heap of overlapping handles (a job for the §4.2 align tools, not the resizer).
   */
  const soleNodeId = selection.length === 1 && selectedNodes.size === 1 ? [...selectedNodes][0]! : null;
  /** Rect to place the edit field: it closes automatically when the target leaves the screen (collapse, delete). */
  const editingRect = useMemo(
    () => snapshot.scene?.nodes.find((n) => n.id === editingLabelId && !n.hidden)?.rect ?? null,
    [snapshot.scene, editingLabelId],
  );

  /**
   * **The one roving tabindex** (#78): the single tab stop the canvas has.
   *
   * When #61 turned off RF's `nodesFocusable`, tab stops went from 18 to 0. Zero is wrong too: there
   * would be no way to **enter** the canvas by keyboard. So we give one back (`rovingTabIndex`).
   */
  const rovingId = useMemo(
    () => rovingTabIndex(snapshot.scene, contextId, selection),
    [snapshot.scene, contextId, selection],
  );

  /**
   * **Focus follows selection**: for `Tab` sibling cycling (§3.1) to leave a focus ring, DOM focus must
   * move too (changing `tabIndex` alone does not make the browser move focus).
   *
   * The **no-stealing condition** is the key: move only when focus is on a canvas node or nowhere. Without
   * that guard, if the selection changes (e.g. by click) while typing a label in the inspector, focus
   * jumps from the input to the node and **typing breaks off**.
   */
  useEffect(() => {
    if (rovingId === null) return;
    const active = document.activeElement as HTMLElement | null;
    const activeIsNode = active !== null && active.classList?.contains("react-flow__node") === true;
    const activeIsNowhere = active === null || active === document.body;
    if (!activeIsNode && !activeIsNowhere) return;
    if (activeIsNowhere) return; // Has not entered the canvas yet: do not steal focus at boot
    if (active?.getAttribute("data-id") === rovingId) return;
    nodeEl(document, rovingId)?.focus();
  }, [rovingId]);

  const nodes = useMemo<RFNode[]>(() => {
    const base = snapshot.rf?.nodes ?? [];
    /**
     * Injects the roving tabindex (#78). RF spreads `domAttributes` onto the node wrapper as is (checked:
     * `...node.domAttributes` in `index.js`). Only siblings inside the scope are tab targets, and only one
     * of them is `0`; the rest are `-1` (focusable programmatically but not in tab order), and nodes
     * outside the scope get none.
     */
    const sibling = new Set(directChildren(snapshot.scene, contextId).map((n) => n.id));
    const withTab = (n: RFNode): RFNode =>
      sibling.has(n.id)
        ? { ...n, domAttributes: { ...(n.domAttributes ?? {}), tabIndex: n.id === rovingId ? 0 : -1 } }
        : n;
    const drawn = base.map(withTab).map((n) => {
      /**
       * **Set unselected explicitly too.** Returning the same reference lets RF keep its internal `selected`
       * (it is merging, not controlled), so the ring stays: Cmd+click and rubber band leftovers really
       * appeared this way (measured).
       *
       * The condition used to be `n.selected === true`, and **that branch never ran once**: `toReactFlow`
       * does not add a `selected` key at all (checked), so the value is always `undefined`. The intent was
       * right and only the implementation was dead, and while the clicked node was the selected node, RF's
       * internal value happened to match ours and hid the symptom. Once the click rule of #61 separated the
       * two (click = `channels`, selection = `cloud`), **two rings** showed (measured in a real browser).
       * Changed to `!== false` to cover `undefined` too.
       */
      if (!selectedNodes.has(n.id)) return n.selected === false ? n : { ...n, selected: false };
      if (n.id !== soleNodeId) {
        // The multi ring is **thin** (§3.3): node components branch the thickness on `data.multi`.
        return { ...n, selected: true, data: { ...n.data, multi: true } };
      }
      const selectedNodeId = n.id;
      const sceneNode = snapshot.scene?.nodes.find((s) => s.id === selectedNodeId);
      const def = snapshot.model?.nodes.get(selectedNodeId)?.def;
      // When to give handles (§3.2): a leaf always (resize materializes size), a container **only with an
      // explicit size**, since an auto container's size derives from its children and the next layout would
      // overwrite a drag. In that case the guidance the spec requires is given as a tooltip.
      if (!sceneNode) return { ...n, selected: true };
      // No resize handles during the connect tool: selection persists, so left as is **a click aimed at the
      // border becomes a resize instead of a connection** (same reason as turning drag off, §8.1).
      //
      // **Removed during Space for the same reason.** RF's resizer is d3-drag and takes over the drag with
      // `preventDefault`, so a Space+drag starting on a handle resizes instead of panning, which is not what
      // the hand cursor promised (edge waypoint handles are hidden for the same reason, `InteractiveEdge`).
      if (!connectOff || spacePressed) return { ...n, selected: true };
      const autoContainer = sceneNode.isContainer && def?.size == null;
      if (sceneNode.collapsed || autoContainer) {
        const resizeHint = autoContainer
          ? "Auto size: switch to a fixed size in the inspector"
          : "Collapsed: expand it to resize";
        return { ...n, selected: true, data: { ...n.data, resizeHint } };
      }
      const min = minSizeOf(childBoundsOf(snapshot.scene?.nodes, selectedNodeId, sceneNode));
      return { ...n, selected: true, data: { ...n.data, resize: { minW: min.w, minH: min.h } } };
    });
    // A node for the camera (fit view) and nothing else: it takes no input. Not in `snapshot.rf`, whose
    // nodes are all nodes of the document.
    const legend = legendNode(snapshot.scene);
    return legend ? [...drawn, legend] : drawn;
  }, [snapshot.rf, snapshot.scene, snapshot.model, selectedNodes, soleNodeId, connectOff, spacePressed, contextId, rovingId]);
  const edges = useMemo<RFEdge[]>(() => {
    const base = snapshot.rf?.edges ?? [];
    return base.map((e) => {
      const want = selectedEdges.has(e.id);
      return e.selected === want ? e : { ...e, selected: want };
    });
  }, [snapshot.rf, selectedEdges]);

  /**
   * Drop preview (§1.3 inset highlight + §132 insert line). `null` = not dragging.
   *
   * Drawn **without knowing** the item key, because the browser empties `getData` during dragover.
   * Fortunately the highlight and line positions do not depend on which item it is, only coordinates.
   */
  const [preview, setPreview] = useState<DropPreview | null>(null);
  const previewRaf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(previewRaf.current), []);

  /**
   * Clears the preview when the drag session ends.
   *
   * `dragend` fires on the drag **source** (palette tile) and does not reach the drop target, so on ESC
   * cancel or a drop outside the window `onDrop`/`onDragLeave` never arrive. `dragend` bubbles, so
   * receiving it on window clears it reliably wherever it ends.
   */
  useEffect(() => {
    const clear = (): void => {
      cancelAnimationFrame(previewRaf.current);
      setPreview(null);
    };
    window.addEventListener("dragend", clear);
    window.addEventListener("drop", clear);
    return () => {
      window.removeEventListener("dragend", clear);
      window.removeEventListener("drop", clear);
    };
  }, []);

  /**
   * Palette drop (§1.3). Without `preventDefault` in `dragOver`, the browser refuses the drop itself.
   * The two phases using different means is not duplication: the browser empties `getData` during
   * dragover, so only `types` is visible then.
   *
   * dragover keeps firing while the mouse moves, so preview computation is throttled by rAF (same pattern
   * as `onPaneMouseMove`). The **live reflow** forbidden by §132 is not done: siblings are not pushed,
   * only the line is drawn.
   */
  function handlePaletteDragOver(e: ReactDragEvent): void {
    if (!e.dataTransfer.types.includes(PALETTE_DND_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    const { clientX, clientY } = e;
    cancelAnimationFrame(previewRaf.current);
    previewRaf.current = requestAnimationFrame(() => {
      const point = rf.screenToFlowPosition({ x: clientX, y: clientY });
      setPreview(dropPreviewAt({ model: snapshot.model, scene: snapshot.scene, point }));
    });
  }

  /**
   * `dragleave` also fires **when moving into child elements** (every time you enter a node card). So
   * relatedTarget is not trusted; we check whether the pointer actually left the canvas rectangle,
   * otherwise the line would flicker every time it passes over a node.
   */
  function handlePaletteDragLeave(e: ReactDragEvent): void {
    const r = e.currentTarget.getBoundingClientRect();
    if (isOutside({ x: r.left, y: r.top, w: r.width, h: r.height }, { x: e.clientX, y: e.clientY })) {
      cancelAnimationFrame(previewRaf.current);
      setPreview(null);
    }
  }

  function handlePaletteDrop(e: ReactDragEvent): void {
    cancelAnimationFrame(previewRaf.current);
    setPreview(null);
    const key = e.dataTransfer.getData(PALETTE_DND_MIME);
    if (key === "") return;
    e.preventDefault();
    onPaletteDrop(key, rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
  }

  // ── Connect tool (§8.1) ─────────────────────────────────────────
  // App owns the mode state (shared with the palette button); **the decision and commit happen here**:
  // drag and resize commits already live here, and rejection feedback (shake, message) is also a canvas
  // overlay, so it belongs in the same place.
  /** Cursor (flow): the end of the ghost line. Replaced by the target node's rect when over one. */
  const [ghost, setGhost] = useState<Vec2 | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  /** Rejection indicator (§8.1 "shake + toast"). A change of `seq` replays the animation. */
  const [reject, setReject] = useState<Reject | null>(null);
  const rejectSeq = useRef(0);
  const ghostRaf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(ghostRaf.current), []);

  // Leave no trace when the tool is turned off: the previous session's ghost/highlight must not show on
  // the next turn-on.
  useEffect(() => {
    if (connectOff) {
      setGhost(null);
      setHoverId(null);
      // A drag session ends the moment it is released, so the rejection message must outlive it to be read
      // (a timer clears it).
      setReject((r) => (r?.afterDrag === true ? r : null));
    }
  }, [connectOff]);

  // The rejection message is brief: it must not block the next attempt.
  useEffect(() => {
    if (reject === null) return;
    const t = setTimeout(() => setReject(null), 2200);
    return () => clearTimeout(t);
  }, [reject]);

  // ── Port dot drag (§8.1 default path · #49) ───────────────────────
  /** Node to show port dots on. Dots stick half outside the border, so they linger briefly after leaving. */
  const [portsId, setPortsId] = useState<string | null>(null);
  const portsTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const showPorts = (id: string | null): void => {
    clearTimeout(portsTimer.current);
    setPortsId(id);
  };
  const hidePortsSoon = (): void => {
    clearTimeout(portsTimer.current);
    portsTimer.current = setTimeout(() => setPortsId(null), PORTS_LINGER_MS);
  };
  /** Detaches the listeners of the port drag in progress; also called on unmount. */
  const stopPortDrag = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      clearTimeout(portsTimer.current);
      stopPortDrag.current?.();
    },
    [],
  );
  const portsRect =
    connectOff && !spacePressed && editingLabelId === null && portsId !== null
      ? (snapshot.scene?.nodes.find((n) => n.id === portsId && !n.hidden)?.rect ?? null)
      : null;

  /**
   * Pressing on a dot listens on window: once the drag starts the dot disappears (connect session), so
   * there is no element to set pointer capture on. Releasing without crossing the threshold falls through
   * to what that spot originally meant, a **node click**.
   */
  function handlePortDown(evt: ReactPointerEvent, nodeId: string): void {
    if (evt.button !== 0) return;
    evt.preventDefault(); // Block panning (d3 mousedown) and text selection
    evt.stopPropagation();
    stopPortDrag.current?.();
    const { pointerId, shiftKey, altKey } = evt;
    const from = { x: evt.clientX, y: evt.clientY };
    let dragging = false;

    const onMove = (e: PointerEvent): void => {
      if (e.pointerId !== pointerId) return;
      const at = { x: e.clientX, y: e.clientY };
      if (!dragging) {
        if (!passedThreshold(from, at)) return;
        dragging = true;
        wheelAcc.current = 0;
        setReject(null);
        onConnectDragStart(nodeId);
      }
      cancelAnimationFrame(ghostRaf.current);
      ghostRaf.current = requestAnimationFrame(() => {
        setGhost(rf.screenToFlowPosition(at));
        setHoverId(dragTarget(store.getState().model, nodeId, nodeIdAtPoint(at)));
      });
    };
    const stop = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      cancelAnimationFrame(ghostRaf.current);
      stopPortDrag.current = null;
    };
    const onCancel = (e: PointerEvent): void => {
      if (e.pointerId !== pointerId) return;
      stop();
      onConnectDragEnd();
    };
    const onUp = (e: PointerEvent): void => {
      if (e.pointerId !== pointerId) return;
      stop();
      if (!dragging) {
        onSelect({ kind: "node", id: nodeId }, shiftKey, altKey);
        return;
      }
      const session = live.current.connect;
      if (session?.drag !== true) return; // Esc, `E` or opening a file already ended it
      const { model } = store.getState();
      const to = dragTarget(model, nodeId, nodeIdAtPoint({ x: e.clientX, y: e.clientY }));
      onConnectDragEnd();
      if (to === null) return; // §8.1 "drop on empty space = cancel"
      const plan = planEdgeCreation({ model, from: nodeId, to, kind: session.kind });
      if (plan.ok) {
        void store.dispatch(plan.ops);
        return;
      }
      rejectSeq.current += 1;
      setReject({ nodeId: to, message: plan.message, seq: rejectSeq.current, afterDrag: true });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    stopPortDrag.current = stop;
  }

  function handleNodeClick(evt: ReactMouseEvent, node: RFNode): void {
    // Do not touch selection while the hand tool (space) is active: the leftover click of a pan gesture must
    // not disturb it.
    if (spacePressed) return;
    if (connect === null) {
      // §3.1 `Shift+click` = toggle selection (add/remove). Elements of different parents may be mixed.
      // §3.1 `Alt+click` = deep select (R42): ignores the context and picks the element under the cursor.
      onSelect({ kind: "node", id: node.id }, evt.shiftKey, evt.altKey);
      return;
    }
    // First click = source. Selection is **not changed**: the inspector opening and closing would disrupt
    // routing.
    if (connect.source === null) {
      setReject(null);
      onConnectSource(node.id);
      return;
    }
    const plan = planEdgeCreation({ model: snapshot.model, from: connect.source, to: node.id, kind: connect.kind });
    if (!plan.ok) {
      // Keep the source: one misclicked target should not force starting over.
      rejectSeq.current += 1;
      setReject({ nodeId: node.id, message: plan.message, seq: rejectSeq.current });
      return;
    }
    setReject(null);
    void store.dispatch(plan.ops);
    // §8.1 "repeated creation (chaining)": clear the source so the next pair can be picked right away. The
    // new edge is not selected (the inspector opening every time breaks chaining).
    onConnectSource(null);
  }

  function handleNodeMouseMove(evt: ReactMouseEvent, node: RFNode): void {
    // A pressed button means moving or resizing: remove the dots. They return on the next move after it.
    if (connectOff) showPorts(evt.buttons === 0 ? node.id : null);
    if (pendingSource === null || connectDragging) return;
    const { clientX, clientY } = evt;
    cancelAnimationFrame(ghostRaf.current);
    ghostRaf.current = requestAnimationFrame(() => setGhost(rf.screenToFlowPosition({ x: clientX, y: clientY })));
  }

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={studioEdgeTypes}
      /**
       * Cursor mode classes: both override RF's own cursor (grab, pointer) with CSS (`styles.css`).
       *
       * **`af-pan` (Space) beats `af-connect` (§8.1 crosshair).** Both can be on at once (Space pans even
       * with the connect tool), and showing a crosshair then would be **a lie**: `handleNodeClick` returns
       * immediately on `spacePressed`, so that click picks neither source nor target. The priority is stated
       * here rather than left to CSS source order.
       */
      className={spacePressed ? "af-pan" : connectOff ? undefined : "af-connect"}
      // During the connect tool nodes cannot be dragged (it swallows clicks); during space it yields to pan
      // (comment above).
      nodesDraggable={connectOff && !spacePressed}
      onPaneMouseMove={handlePaneMouseMove}
      onPaneMouseLeave={() => {
        cancelAnimationFrame(cursorRaf.current);
        setCursor(null);
      }}
      onMove={(_evt, viewport) => setZoom(viewport.zoom)}
      onNodesChange={handleNodesChange}
      onNodeDragStart={handleNodeDragStart}
      onNodeDrag={handleNodeDrag}
      onNodeDragStop={handleNodeDragStop}
      onNodeClick={handleNodeClick}
      /**
       * §3.3 context entry · R24 (*"double-click = **context entry**"*, revising boxmodel §5-3).
       *
       * `Alt+double-click` was assigned to the collapse toggle by R24, so it is split off here; without that
       * assignment only `Mod+.` and the chevron remain and there is no mouse-only way to collapse.
       *
       * No-op during the hand tool (space) and the connect tool: clicks in those modes mean selection or
       * routing, so moving the scope would make one gesture do two things.
       */
      onNodeDoubleClick={(evt, node) => {
        if (spacePressed || !connectOff) return;
        if (evt.altKey) {
          void store.toggleSessionCollapse(node.id);
          return;
        }
        /**
         * The §3.1 double-click row has **two branches**: a container enters its context (R24), a leaf gets
         * inline label editing (#66). RF gives the deepest node under the cursor, so branch on its type. The
         * container decision is made here because entry separately computes going down one scope level
         * (`planContextEntry`); leaves do not need that computation.
         */
        const isContainer = snapshot.scene?.nodes.find((n) => n.id === node.id)?.isContainer === true;
        if (isContainer) onEnterContext(node.id);
        else onBeginLabelEdit(node.id);
      }}
      onNodeMouseEnter={(_evt, node) => {
        if (!connectOff && !connectDragging) setHoverId(node.id);
      }}
      onNodeMouseMove={handleNodeMouseMove}
      onNodeMouseLeave={() => {
        if (connectOff) hidePortsSoon();
        else if (!connectDragging) setHoverId(null);
      }}
      onEdgeClick={(evt, edge) => {
        if (spacePressed) return; // Do not touch selection during the hand tool
        // Do not change selection during the connect tool: clicking past an edge must not break chaining.
        // §3.1 (line 467) allows a mixed multi-selection of nodes and edges.
        if (connectOff) onSelect({ kind: "edge", id: edge.id }, evt.shiftKey);
      }}
      onPaneClick={() => {
        if (spacePressed) return; // Do not touch selection during the hand tool
        // Apply §8.1 "drop on empty space = cancel" to clicks too: keep the tool on, clear only the source.
        if (!connectOff) onConnectSource(null);
        else onSelect(null);
      }}
      onDragOver={handlePaletteDragOver}
      onDragLeave={handlePaletteDragLeave}
      onDrop={handlePaletteDrop}
      // Turns off RF's default delete key (Backspace): store dispatch is the only path for deletion (#54,
      // R35). In the current structure RF is controlled and `handleNodesChange` ignores `remove`, so it is
      // effectively a no-op, but once `selected` is injected into RF, a **second path** bypassing the store
      // appears. And RF's `useKeyPress` calls `preventDefault()` on a match.
      deleteKeyCode={null}
      /**
       * **Turns off double-click zoom**: 02-boxmodel §5-3 requires it, and R24 assigned that gesture to
       * context entry. Measured, the zoom does not move even today (a real `dblclick` reaches
       * pane→renderer and the d3 transform changes by 0; the reason is not confirmed). So it is made
       * **explicit**: relying on an unknown cause is a contract that breaks on the next RF upgrade.
       */
      zoomOnDoubleClick={false}
      /**
       * **Closes RF's node keyboard path**: the keyboard version of the same policy as
       * `selectionKeyCode={null}` and `deleteKeyCode={null}` (the store is the only path).
       *
       * RF attaches its own `onKeyDown` to a focused node and **changes its internal selection directly** on
       * `Enter`/`Space`/`Escape` (`index.js:2283`, `:2349`). We inject `selected`, so the only chance to
       * revert that change is when our state changes, but when **our state is already empty**, as when
       * leaving a context, no reverting render happens at all. Measured: after Alt+clicking `channels` inside
       * a context and pressing `Esc` twice, the status bar says "No selection" while **the ring stayed** on
       * `channels`.
       *
       * `nodesFocusable={false}` also removes `tabIndex=0` (same line). All 18 fixture nodes were tab stops,
       * so the fight between §3.1 `Tab` (sibling cycling) and browser focus movement disappears too.
       *
       * **The cost is accessibility.** RF's built-in keyboard handling is replaced by ours, and ours has no
       * focus model like a roving tabindex yet: the canvas is operated only by mouse and our shortcuts. That
       * is the right answer, so it was filed as backlog #78 (not debt created by this commit but debt it
       * exposed: before it, Tab only cycled 18 nodes and could not change the selection).
       */
      disableKeyboardA11y
      nodesFocusable={false}
      edgesFocusable={false}
      /**
       * **Closes RF's own selection path.** RF 12 defaults to `selectionKeyCode="Shift"` (rubber band) and
       * `multiSelectionKeyCode=Meta`, but we **inject** `selected` from store state and
       * `handleNodesChange` drops `select` changes. So Cmd+click changes only RF's internal ledger and **a
       * blue ring stays and cannot be cleared** (today's bug: returning the same reference for unselected
       * nodes gives RF no chance to revert). Same policy as `deleteKeyCode={null}`.
       *
       * We read Shift ourselves in `onNodeClick`/`onEdgeClick` (§3.1 toggle).
       */
      selectionKeyCode={null}
      multiSelectionKeyCode={null}
      /**
       * **Left drag on empty canvas = pan (default)** (§3.1 updated 2026-08-03; user feedback: with rubber
       * band as the default, the most common gesture of looking around the canvas created a selection every
       * time). The rubber band moved to **Shift+drag** (`shiftPressed`, comment above); middle and right drag
       * and `Space+drag` (including over nodes, `spacePressed` above) still pan.
       *
       * `Partial` is required: the default `Full` (fully contained) differs from the spec's *"elements that
       * **intersect** the rectangle"*. The intent of that wording is that you should not have to wrap the
       * whole screen to pick a large container.
       */
      selectionOnDrag={connectOff && shiftPressed}
      onSelectionStart={() => {
        banding.current = new Set();
      }}
      onSelectionEnd={() => {
        const picked = banding.current;
        banding.current = null;
        // An empty band (a slight drag on empty space) reads as deselect: the same as clicking empty canvas.
        if (picked !== null) onSelectMany([...picked]);
      }}
      selectionMode={SelectionMode.Partial}
      /**
       * Left click is in the default pan targets too (paired with selectionOnDrag above); middle (1) and
       * right (2) as before.
       *
       * **Left click is excluded during Shift.** RF internally passes
       * `panOnDrag: !selectionKeyPressed && panOnDrag` to `ZoomPane`, making its `selectionKeyCode` and pan
       * mutually exclusive, but we have
       * `selectionKeyCode={null}`, so that wiring is not used: with only `selectionOnDrag` on, `Pane` starts
       * the rubber band **without stopPropagation** (it starts on empty canvas, see the RF source above), so
       * `ZoomPane`'s pan is applied **to the same drag at once** (measured: the viewport pans by the drag
       * amount while one node it brushed stays `selected` by accident). So we imitate the same exclusivity in
       * `panOnDrag` itself: during Shift, left click is removed from the pan candidates and the spot is
       * handed entirely to `selectionOnDrag`.
       */
      panOnDrag={shiftPressed ? [1, 2] : [0, 1, 2]}
      /**
       * Selection does not raise z: RF lifts to `SELECTED_NODE_Z=1000`, but our leaves are already in the
       * `1000+depth` band (`zIndexFor` in `toReactFlow`), so a container entering that band **would hide
       * leaves with its opaque background**. Multi-selection often includes containers, so this becomes real.
       */
      elevateNodesOnSelect={false}
      /**
       * **We receive wheel zoom ourselves** (§9.1 · [[zoom]]). RF v12 has no zoom speed prop and uses
       * d3-zoom's default sensitivity, but the measured 15%/tick is too strong to hit the wanted zoom (user
       * report). `Mod+wheel = precise zoom` (§9.1) cannot be expressed through that path either: d3 does not
       * branch on modifiers.
       */
      zoomOnScroll={false}
      minZoom={ZOOM_MIN}
      maxZoom={ZOOM_MAX}
      /**
       * RF's **own chrome** (Controls, MiniMap, Background, selection rectangle) colors itself with its
       * internal variables (`--xy-*`), which `colorMode` swaps. It gets the tone of the floor, like our
       * tokens in `floor.style`.
       */
      colorMode={floor.tone}
      style={floor.style}
      proOptions={{ hideAttribution: true }}
    >
      <Background gap={22} />
      <MultiSelectFrame
        selection={selection}
        scene={snapshot.scene}
        model={snapshot.model}
        onAlign={onAlign}
        onGroup={onGroup}
        onPickLayoutMode={onPickLayoutMode}
        onEvenSpacing={onEvenSpacing}
      />
      <DropPreviewOverlay preview={preview} scene={snapshot.scene} />
      <DragHintOverlay hint={dragHint} scene={snapshot.scene} />
      <SmartGuideOverlay plan={guides} />
      {portsRect !== null && portsId !== null && (
        <PortDots
          rect={portsRect}
          onEnter={() => showPorts(portsId)}
          onLeave={hidePortsSoon}
          onDown={(e) => handlePortDown(e, portsId)}
        />
      )}
      <ConnectOverlay
        connect={connect}
        model={snapshot.model}
        scene={snapshot.scene}
        hoverId={hoverId}
        cursor={ghost}
        reject={reject}
      />
      {/*
        **Collapse when narrow.** The minimap is fixed at 200×150, and with the source panel open the canvas
        pane shrinks to 435px, so the minimap covers **46% of the width** (measured). Then it is an
        obstruction, not a guide. The criterion is the pane width because what matters is **the space left for
        the canvas**, not the window width: even in a 1920px window the same happens with palette, source and
        inspector all open.
      */}
      {paneWidth >= MINIMAP_MIN_PANE && (
        // On a dark floor the panel of the minimap has about the color of the floor: give it an edge.
        <MiniMap pannable nodeClassName={minimapNodeClass} style={floor.tone === "dark" ? { border: `1px solid ${LINE.border}` } : undefined} />
      )}
      <Controls />
      {/* §1.4 top-left overlay: context breadcrumb (#61). A `Panel`, so fixed regardless of pan and zoom. */}
      <Panel position="top-left">
        <Breadcrumb scene={snapshot.scene} contextId={contextId} onJump={onJumpContext} />
      </Panel>
      {editingRect !== null && editingLabelId !== null && (
        <NodeLabelEditor
          rect={editingRect}
          initial={snapshot.model?.nodes.get(editingLabelId)?.def.label ?? ""}
          idHint={editingLabelId}
          onCommit={(next) => onCommitLabel(editingLabelId, next)}
          onCancel={onCancelLabel}
        />
      )}
    </ReactFlow>
  );
}

/**
 * **Dashed frame of the whole bbox** of a multi-selection (§3.3). Each element gets a thin ring and
 * this single frame on top shows the selection as one group; the §4.2 align toolbar floats relative to
 * this rectangle.
 *
 * Only nodes are counted. An edge is a polyline whose bbox often covers half the screen, and the
 * spec's reason for the frame ("align toolbar anchor") applies only to nodes.
 */
function MultiSelectFrame({
  selection,
  scene,
  model,
  onAlign,
  onGroup,
  onPickLayoutMode,
  onEvenSpacing,
}: {
  selection: readonly SelectionTarget[];
  scene: Scene | null;
  model: ResolvedModel | null;
  onAlign(op: AlignOp): void;
  onGroup(): void;
  onPickLayoutMode(target: LayoutTarget): void;
  onEvenSpacing(axis: SpacingAxis, gap: number): void;
}): ReactElement | null {
  const zoom = useStore((st) => st.transform[2]);
  const ids = selection.filter((t) => t.kind === "node").map((t) => t.id);
  if (ids.length < 2 || scene === null) return null;
  const rects = scene.nodes.filter((n) => !n.hidden && ids.includes(n.id)).map((n) => n.rect);
  if (rects.length < 2) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.w));
  const bottom = Math.max(...rects.map((r) => r.y + r.h));
  // Thinner than the individual ring (2px): the frame marks a group, not the star. Thickness correction
  // is as in the drop preview.
  const thick = Math.max(1, 1 / zoom);
  return (
    <ViewportPortal>
      <Frame
        rect={{ x: x - 6, y: y - 6, w: right - x + 12, h: bottom - y + 12 }}
        thick={thick}
        color={ACCENT.base}
        dashed
        testid="multi-select-frame"
      />
      {/*
        Align toolbar (§4.2): **top center** of the bbox. 03-ux disagrees with itself on the position (§1.1
        ASCII: a fixed band at the top of the canvas; §4.2: follows the selection), and §4.2 is taken as
        the source of truth: the top band is already contested by the conflict and source error banners, and
        if the selection is low on screen the toolbar is far and awkward.

        **Inverse zoom correction is required.** Other overlays are all lines and rectangles, so only
        thickness needed correcting (`Math.max(2, 2/zoom)`), but the toolbar is a lump of text: unreadable
        at 40% zoom and covering the canvas at 200%. `scale(1/zoom)` fixes **its screen pixel size**.

        And **pointer events are on**: all other overlays are `pointerEvents: none` (without it, drops do not
        reach the canvas). The toolbar must be pressable, so it is the opposite, at the cost that rubber band
        and pan die over this rectangle. Tying the size to screen pixels minimizes that cost.

        **z-index is required** (caught in a real browser in #63). `ViewportPortal` has `z-index: auto`, while
        nodes get `zIndexFor`: container `depth`, leaf `1000+depth`. Positive values beat auto, so portal
        content is painted **under all nodes**. The toolbar happened not to be covered only because it floats
        in empty space above the selection bbox, and it showed the moment the `Layout ▾` dropdown expanded
        over nodes: clicking where `getBoundingClientRect` pointed **was eaten by the node behind** (measured:
        `live-captions` was selected instead of the menu item). Raise it above the leaf band (1000+).
      */}
      <div
        data-testid="align-toolbar"
        className="nokey nopan nodrag"
        style={{
          position: "absolute",
          zIndex: 5000,
          transform: `translate(${(x + right) / 2}px, ${y - 6}px) scale(${1 / zoom}) translate(-50%, -100%)`,
          transformOrigin: "top left",
          display: "flex",
          gap: 2,
          padding: 3,
          borderRadius: 8,
          background: SURFACE.panel,
          border: `1px solid ${LINE.border}`,
          boxShadow: ELEVATION.mid,
          pointerEvents: "auto",
          whiteSpace: "nowrap",
        }}
        // If a drag starting on the toolbar became a rubber band, the selection would be lost on press.
        onPointerDown={(e) => e.stopPropagation()}
      >
        <AlignGrid model={model} scene={scene} targets={selection} onAlign={onAlign} />
        {/* Exactly the §4.2 layout: `[…Distribute] | [Spacing ▾] | [Layout ▾] | [Group Mod+G]`. */}
        <span style={{ width: 6, flex: "none" }} />
        <SpacingMenu model={model} scene={scene} targets={selection} onApply={onEvenSpacing} />
        <span style={{ width: 6, flex: "none" }} />
        <LayoutModeMenu model={model} scene={scene} targets={selection} onPick={onPickLayoutMode} />
        <span style={{ width: 6, flex: "none" }} />
        {(() => {
          const scope = groupScope({ model, scene, targets: selection });
          return (
            <button
              type="button"
              disabled={!scope.ok}
              title={scope.ok ? "Group (Mod+G)" : `Group: ${scope.message}`}
              style={{
                height: 24,
                padding: "0 8px",
                fontSize: 11,
                border: `1px solid ${LINE.border}`,
                borderRadius: 6,
                background: SURFACE.panel,
                color: scope.ok ? INK.strong : INK.faint,
                cursor: scope.ok ? "pointer" : "not-allowed",
                flex: "none",
              }}
              onClick={onGroup}
            >
              Group
            </button>
          );
        })()}
      </div>
    </ViewportPortal>
  );
}

/**
 * Drop preview overlay: 03-ux §1.3 (blue inset highlight on the drop target container) + 02-boxmodel
 * §132 (2px insert bar). `ViewportPortal` puts children in **flow coordinates**, so there is no
 * conversion.
 *
 * `pointerEvents: "none"` is required: if the overlay intercepts the drop, `onDrop` does not reach the
 * canvas. The container hit model (inner fill is transparent) is kept for the same reason.
 *
 * Thickness is corrected by `2 / zoom`: drawing 2 in flow units is 1.24px at 62% zoom, practically
 * invisible. The "2px" of §3.4 is read as **screen pixels**, with a floor of 2 flow units so it does not
 * thicken on zoom in (the same visual weight as the 2px selection ring).
 */
/**
 * Forecast during node drag: insert line (§3.4) + drop candidate highlight (§1 "border glow") + escape
 * forecast (§3.4 "the original container gets a red dashed line").
 *
 * Highlights are drawn **only when the parent changes**. A reorder within the same parent has nothing
 * to announce, and if the own parent glowed every time you could not tell what changes.
 */
function DragHintOverlay({
  hint,
  scene,
}: {
  hint: { line: InsertionLine | null; targetId: string | null; escapingFrom: string | null } | null;
  scene: Scene | null;
}): ReactElement | null {
  const zoom = useStore((st) => st.transform[2]);
  if (hint === null) return null;
  const t = Math.max(2, 2 / zoom);
  const rectOf = (id: string | null): Rect | null =>
    id === null ? null : (scene?.nodes.find((n) => n.id === id)?.rect ?? null);
  const target = hint.escapingFrom === null ? null : rectOf(hint.targetId);
  const leaving = rectOf(hint.escapingFrom);
  return (
    <ViewportPortal>
      {leaving !== null && <Frame rect={leaving} thick={t} color={STATE.danger.strong} dashed testid="drag-escape-frame" />}
      {target !== null && <Frame rect={target} thick={t} color={ACCENT.base} testid="drag-target-frame" />}
      {hint.line !== null && <InsertionBar line={hint.line} zoom={zoom} />}
    </ViewportPortal>
  );
}

/**
 * Smart guide rendering (§4.1): red alignment lines + equal spacing labels.
 *
 * Follows the same precedent as `DragHintOverlay`: drawn in flow coordinates inside `ViewportPortal`,
 * with only thickness and text divided by `zoom` to look **constant on screen** (the spec says "1px").
 *
 * Lines are drawn as `<div>`: zero-width boxes. No new SVG is added because this overlay updates every
 * drag frame, and several siblings mean several lines, so the DOM grows with the node count (for the
 * same reason `InsertionBar` is also a div).
 */
function SmartGuideOverlay({ plan }: { plan: GuidePlan | null }): ReactElement | null {
  const zoom = useStore((st) => st.transform[2]);
  if (plan === null) return null;
  const px = (n: number): number => n / zoom; // n px on screen
  return (
    <ViewportPortal>
      {plan.guides.map((g) => (
        <div
          key={`${g.axis}${g.kind}${Math.round(g.at)}`}
          data-testid="smart-guide"
          data-axis={g.axis}
          data-kind={g.kind}
          style={{
            position: "absolute",
            background: STATE.danger.strong,
            pointerEvents: "none",
            ...(g.axis === "x"
              ? { left: g.at, top: g.from, width: px(1), height: g.to - g.from }
              : { left: g.from, top: g.at, width: g.to - g.from, height: px(1) }),
          }}
        />
      ))}
      {plan.spacings.map((sp, i) => (
        <div
          key={`sp${sp.axis}${i}`}
          data-testid="smart-spacing"
          data-gap={sp.gap}
          style={{
            position: "absolute",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "none",
            // A thin band across the gap + the value in the middle.
            ...(sp.axis === "x"
              ? { left: sp.from, top: sp.at - px(7), width: sp.to - sp.from, height: px(14) }
              : { left: sp.at - px(7), top: sp.from, width: px(14), height: sp.to - sp.from }),
          }}
        >
          <span
            style={{
              background: STATE.danger.strong,
              color: SURFACE.panel,
              fontSize: px(9),
              lineHeight: 1,
              padding: `${px(2)}px ${px(3)}px`,
              borderRadius: px(2),
              whiteSpace: "nowrap",
            }}
          >
            {sp.gap}
          </span>
        </div>
      ))}
      {/*
       * Same width/height (§3.2 · #86): a dimension line is drawn outside each matched rectangle. Equal size
       * is a property of separate rectangles, so one line cannot show it. A value label on all of them makes
       * "equal" readable as a number too.
       */}
      {(plan.sizes ?? []).flatMap((sz) =>
        sz.rects.map((r, i) => (
          <div
            key={`sz${sz.dim}${i}`}
            data-testid="smart-size"
            data-dim={sz.dim}
            data-value={sz.value}
            style={{
              position: "absolute",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              pointerEvents: "none",
              ...(sz.dim === "w"
                ? { left: r.x, top: r.y - px(14), width: r.w, height: px(10) }
                : { left: r.x - px(14), top: r.y, width: px(10), height: r.h }),
            }}
          >
            {/* Dimension line body: the end ticks are drawn with border. */}
            <div
              style={{
                position: "absolute",
                inset: 0,
                ...(sz.dim === "w"
                  ? {
                      borderLeft: `${px(1)}px solid ${STATE.danger.strong}`,
                      borderRight: `${px(1)}px solid ${STATE.danger.strong}`,
                      background: `linear-gradient(${STATE.danger.strong}, ${STATE.danger.strong}) center / 100% ${px(1)}px no-repeat`,
                    }
                  : {
                      borderTop: `${px(1)}px solid ${STATE.danger.strong}`,
                      borderBottom: `${px(1)}px solid ${STATE.danger.strong}`,
                      background: `linear-gradient(${STATE.danger.strong}, ${STATE.danger.strong}) center / ${px(1)}px 100% no-repeat`,
                    }),
              }}
            />
            <span
              style={{
                position: "relative",
                background: STATE.danger.strong,
                color: SURFACE.panel,
                fontSize: px(9),
                lineHeight: 1,
                padding: `${px(2)}px ${px(3)}px`,
                borderRadius: px(2),
                whiteSpace: "nowrap",
              }}
            >
              {sz.dim === "w" ? `W ${sz.value}` : `H ${sz.value}`}
            </span>
          </div>
        )),
      )}
    </ViewportPortal>
  );
}

/** Container border forecast: drawn inset (so it does not look overlapped with the ring on the border). */
function Frame({
  rect,
  thick,
  color,
  dashed,
  testid,
  className,
}: {
  rect: Rect;
  thick: number;
  color: string;
  dashed?: boolean;
  testid: string;
  /** Keyframes such as shake cannot be written inline: taken as a class (§8.1 rejection feedback). */
  className?: string;
}): ReactElement {
  const INSET = 3;
  return (
    <div
      data-testid={testid}
      className={className}
      style={{
        position: "absolute",
        transform: `translate(${rect.x + INSET}px, ${rect.y + INSET}px)`,
        width: Math.max(0, rect.w - INSET * 2),
        height: Math.max(0, rect.h - INSET * 2),
        border: `${thick}px ${dashed === true ? "dashed" : "solid"} ${color}`,
        borderRadius: 6,
        // Above the leaf band (1000+): `ViewportPortal` has z auto, so without it the outline pointing at a
        // leaf is hidden by that leaf's opaque background and the valid/invalid verdict is invisible (confirmed
        // in a real browser in #49).
        zIndex: 3000,
        background: dashed === true ? undefined : `${color}14`,
        pointerEvents: "none",
      }}
    />
  );
}

function DropPreviewOverlay({ preview, scene }: { preview: DropPreview | null; scene: Scene | null }): ReactElement | null {
  const zoom = useStore((st) => st.transform[2]);
  if (preview === null) return null;
  const target = preview.parentId === null ? null : (scene?.nodes.find((n) => n.id === preview.parentId) ?? null);
  if (target === null && preview.line === null) return null;

  const thick = Math.max(2, 2 / zoom);
  const INSET = 3; // Pulled inside the border so it does not look overlapped with the selection ring (2px on the border)
  return (
    <ViewportPortal>
      {target !== null && (
        <div
          data-testid="drop-target-highlight"
          style={{
            position: "absolute",
            transform: `translate(${target.rect.x + INSET}px, ${target.rect.y + INSET}px)`,
            width: Math.max(0, target.rect.w - INSET * 2),
            height: Math.max(0, target.rect.h - INSET * 2),
            border: `${thick}px solid ${ACCENT.base}`,
            borderRadius: 6,
            background: ACCENT.wash,
            pointerEvents: "none",
          }}
        />
      )}
      {preview.line !== null && <InsertionBar line={preview.line} zoom={zoom} />}
    </ViewportPortal>
  );
}

/**
 * Connect tool overlay (§8.1): source marker · ghost line · target verdict · rejection feedback · mode
 * hint.
 *
 * The ghost uses **the same router as real edges** (`ghostPath`). Over a valid target node it routes to
 * that node's rect instead of the cursor, so **the path to be committed is previewed as is**: the path
 * never changes after dropping.
 *
 * Valid/invalid are split by color: a valid target is green (§8.1 "border glow"), invalid red. Blue is
 * already used for the drop target container (§1.3) and the source marker, so a third meaning on it
 * would be indistinguishable.
 *
 * The mode hint chip is in **screen coordinates**, so outside `ViewportPortal`. It sits at bottom
 * center: the top is taken by the conflict banner (center) and source error banner (right), and the
 * bottom corners by Controls and MiniMap.
 */
function ConnectOverlay({
  connect,
  model,
  scene,
  hoverId,
  cursor,
  reject,
}: {
  connect: ConnectMode | null;
  model: EditorSnapshot["model"];
  scene: Scene | null;
  hoverId: string | null;
  cursor: Vec2 | null;
  reject: Reject | null;
}): ReactElement | null {
  const zoom = useStore((st) => st.transform[2]);
  if (connect === null && reject === null) return null;
  const nodeOf = (id: string | null): SceneNode | null =>
    id === null ? null : (scene?.nodes.find((n) => n.id === id && !n.hidden) ?? null);
  const rectOf = (id: string | null): Rect | null => nodeOf(id)?.rect ?? null;

  const sourceNode = nodeOf(connect?.source ?? null);
  const source = sourceNode?.rect ?? null;
  // Hovering over the source itself gives no verdict: no reason to draw a red outline over the blue
  // source marker.
  const target = connect === null || hoverId === connect.source ? null : hoverId;
  const attempt =
    connect !== null && connect.source !== null && target !== null
      ? planEdgeCreation({ model, from: connect.source, to: target, kind: connect.kind })
      : null;
  const targetNode = nodeOf(target);
  const targetRect = targetNode?.rect ?? null;
  const t = Math.max(2, 2 / zoom);
  // `model.kinds` holds the colors as written; those of the Scene are already converted.
  const written = connect === null ? undefined : model?.kinds.get(connect.kind)?.color;
  const kindColor = written === undefined ? ACCENT.base : scene?.theme.mode === "dark" ? darkLine(written) : written;
  // Over a valid target, route to its rect so the ghost matches the committed path.
  const endpoint: Rect | Vec2 | null = attempt?.ok === true && targetRect !== null ? targetRect : cursor;
  const d =
    sourceNode !== null && endpoint !== null
      ? ghostPath(sourceNode.rect, endpoint, {
          source: endShape(sourceNode),
          ...(targetNode === null ? {} : { target: endShape(targetNode) }),
        })
      : null;
  const rejectRect = rectOf(reject?.nodeId ?? null);

  return (
    <>
      <ViewportPortal>
        {source !== null && <Frame rect={source} thick={t} color={ACCENT.base} testid="connect-source-frame" />}
        {d !== null && (
          <svg
            data-testid="connect-ghost"
            style={{ position: "absolute", left: 0, top: 0, width: 1, height: 1, overflow: "visible", pointerEvents: "none" }}
          >
            <path d={d} fill="none" stroke={kindColor} strokeWidth={Math.max(1.5, 1.5 / zoom)} strokeDasharray="7 5" strokeLinecap="round" />
          </svg>
        )}
        {targetRect !== null && attempt !== null && (
          <Frame
            rect={targetRect}
            thick={t}
            color={attempt.ok ? STATE.ok.text : STATE.danger.strong}
            dashed={!attempt.ok}
            testid={attempt.ok ? "connect-target-valid" : "connect-target-invalid"}
          />
        )}
        {rejectRect !== null && reject !== null && (
          <Frame
            key={reject.seq}
            rect={rejectRect}
            thick={t}
            color={STATE.danger.strong}
            testid="connect-reject-frame"
            className="af-shake"
          />
        )}
        {/* kind chip next to the cursor (§8.1): during a drag there is no palette swatch, so this is the only
            indicator. */}
        {connect?.drag === true && cursor !== null && (
          <KindChip at={cursor} zoom={zoom} color={kindColor} name={connect.kind} />
        )}
      </ViewportPortal>
      <ConnectHint connect={connect} reject={reject} kindColor={kindColor} />
    </>
  );
}

/** kind name and color next to the cursor during drag. Fixed screen px size, above nodes (leaf 1000+). */
function KindChip({ at, zoom, color, name }: { at: Vec2; zoom: number; color: string; name: string }): ReactElement {
  return (
    <div
      data-testid="connect-kind-chip"
      style={{
        position: "absolute",
        zIndex: 5000,
        transform: `translate(${at.x}px, ${at.y}px) scale(${1 / zoom}) translate(14px, 14px)`,
        transformOrigin: "top left",
        display: "flex",
        alignItems: "center",
        gap: 6,
        padding: "3px 8px",
        borderRadius: 999,
        border: `1px solid ${LINE.border}`,
        background: SURFACE.overlay,
        color: INK.body,
        fontSize: 11,
        whiteSpace: "nowrap",
        boxShadow: ELEVATION.low,
        pointerEvents: "none",
      }}
    >
      <span style={{ width: 14, height: 3, borderRadius: 2, background: color }} />
      {name}
    </div>
  );
}

/**
 * Port dots (§8.1 · #49): the middle of the four sides of the hovered node. A connection starts only
 * when dragged from here ([[connectDrag]]).
 *
 * `z-index` is below the align toolbar (5000) and above the leaf band (1000+). Without `nopan` and
 * `nodrag`, RF takes a drag starting on a dot as a pan.
 */
function PortDots({
  rect,
  onEnter,
  onLeave,
  onDown,
}: {
  rect: Rect;
  onEnter(): void;
  onLeave(): void;
  onDown(e: ReactPointerEvent): void;
}): ReactElement {
  const zoom = useStore((st) => st.transform[2]);
  return (
    <ViewportPortal>
      {portPoints(rect, zoom).map(({ side, at }) => (
        <div
          key={side}
          data-testid={`port-${side}`}
          className="af-port nopan nodrag"
          title="Drag to connect"
          onPointerEnter={onEnter}
          onPointerLeave={onLeave}
          onPointerDown={onDown}
          style={{
            width: PORT_HIT,
            height: PORT_HIT,
            transform: `translate(${at.x}px, ${at.y}px) scale(${1 / zoom}) translate(-50%, -50%)`,
          }}
        >
          <span style={{ width: PORT_DOT, height: PORT_DOT, background: ACCENT.base, borderColor: SURFACE.panel }} />
        </div>
      ))}
    </ViewportPortal>
  );
}

/** Mode hint + rejection message (§8.1 toast). One chip plays both roles, so the eye looks in one place. */
function ConnectHint({
  connect,
  reject,
  kindColor,
}: {
  connect: ConnectMode | null;
  reject: { message: string } | null;
  kindColor: string;
}): ReactElement {
  const refused = reject !== null;
  return (
    <div
      data-testid="connect-hint"
      style={{
        position: "absolute",
        bottom: 14,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 12,
        display: "flex",
        alignItems: "center",
        gap: 8,
        maxWidth: "min(92%, 620px)",
        padding: "5px 12px",
        borderRadius: 999,
        border: `1px solid ${refused ? STATE.danger.strong : LINE.border}`,
        background: refused ? STATE.danger.bg : SURFACE.overlay,
        color: refused ? STATE.danger.text : INK.body,
        fontSize: 12,
        boxShadow: ELEVATION.low,
        pointerEvents: "none",
      }}
    >
      {!refused && <span style={{ width: 18, height: 3, borderRadius: 2, background: kindColor, flex: "0 0 auto" }} />}
      <span>
        {refused
          ? reject.message
          : connect === null
            ? null
            : connect.drag === true
            ? `"${connect.source}" → drop on a target node (Tab/wheel: kind, Esc: cancel)`
            : connect.source === null
            ? `Connect tool · ${connect.kind}: click a source node (Tab: kind, Esc: exit)`
            : `"${connect.source}" → click a target node (Esc: cancel)`}
      </span>
    </div>
  );
}

/**
 * 2px insert bar: palette drop (#37) and reorder (#42) use **the same bar**.
 *
 * Thickness is corrected by `2 / zoom`: drawing 2 in flow units is 1.24px at 62% zoom, practically
 * invisible. The "2px" of §3.4 is read as **screen pixels**, with a floor of 2 flow units so it does not
 * thicken on zoom in.
 */
function InsertionBar({ line, zoom }: { line: InsertionLine; zoom: number }): ReactElement {
  const t = Math.max(2, 2 / zoom);
  const box =
    line.axis === "x"
      ? { transform: `translate(${line.pos - t / 2}px, ${line.from}px)`, width: t, height: line.to - line.from }
      : { transform: `translate(${line.from}px, ${line.pos - t / 2}px)`, width: line.to - line.from, height: t };
  return (
    <div
      data-testid="drop-insertion-line"
      style={{ position: "absolute", background: ACCENT.base, pointerEvents: "none", ...box }}
    />
  );
}

export function Canvas(props: CanvasProps) {
  // Memoize the context value: passing a new object every render re-renders all edges (14 in the fixture).
  const edgeEditApi = useMemo(
    () => ({ store: props.store, commitWaypoints: props.onCommitWaypoints }),
    [props.store, props.onCommitWaypoints],
  );
  return (
    <ReactFlowProvider>
      <EdgeEditContext.Provider value={edgeEditApi}>
        <CanvasInner {...props} />
      </EdgeEditContext.Provider>
    </ReactFlowProvider>
  );
}
