/**
 * @archflow/core: contract types (Single Source of Truth)
 *
 * This file is the WP0 deliverable: the naming conflicts between the 6 design documents, reconciled
 * through the decision table of 00-DESIGN.md (R1~R40). Where the documents and this file differ, this
 * file + 00-DESIGN win. The relevant decision is traced on each type with [R#].
 */

// ══════════════════════════════════════════════════════════════════
// 0. Identifiers and scalars
// ══════════════════════════════════════════════════════════════════

/** Node id. [R3] pattern ^[a-z][a-z0-9_-]*$ (at most 64 chars, unique per document, kebab-case) */
export type NodeId = string;
/** Edge id. [R26] derived as `${from}->${to}~${n}` unless explicit */
export type EdgeId = string;

export interface Vec2 { x: number; y: number }
export interface Size { w: number; h: number }
/** [R10] Child coordinates are relative to the parent's content-box (excluding header and padding) */
export interface Rect { x: number; y: number; w: number; h: number }

export type Color = string;
/** named or SVG dasharray. Normalized: solid→"", dashed→"6 5", dotted→"2 4" */
export type Dash = "solid" | "dashed" | "dotted" | string;
/**
 * Document notation: a single number (all 4 sides) or an object per side. **Partial values are
 * allowed** (01-schema §2).
 *
 * The keys are `top/right/bottom/left` (matching the schema's `$defs.padding`). `normalizePadding`
 * folds it into the internal `{t,r,b,l}` used for calculation (the content-box offsets of
 * 02-boxmodel): the two notations are **different layers**.
 */
export type Padding = number | { top?: number; right?: number; bottom?: number; left?: number };
export type Side = "top" | "right" | "bottom" | "left";
export type SideHint = "auto" | Side;
export type ArrowMarker = "none" | "arrow" | "triangle" | "diamond" | "circle";
export type RoutingMode = "orthogonal" | "straight" | "bezier";

// ══════════════════════════════════════════════════════════════════
// 1. Document (1:1 with YAML, source of truth)
// ══════════════════════════════════════════════════════════════════

export interface ArchDoc {
  version: 1; // [R2]
  meta?: DocMeta;
  defaults?: Defaults;
  kinds?: Record<string, KindDef>;
  variants?: Record<string, VariantDef>;
  icons?: IconConfig;
  theme?: ThemeDef;
  /** The legend of line kinds under the picture: `false` never, `true` even for one kind. Absent = when the lines drawn differ */
  legend?: boolean;
  nodes: NodeDef[]; // required (empty array allowed). Array order = hint for auto layout order
  edges?: EdgeDef[];
  views?: ViewDef[];
}

/** meta is freely extensible (the only section with additionalProperties:true in the schema) */
export interface DocMeta {
  title?: string;
  description?: string;
  author?: string;
  created?: string;
  updated?: string;
  [k: string]: unknown;
}

export interface NodeDef {
  id: NodeId;
  label?: string; // id if omitted
  sublabel?: string; // [R6] (not sub)
  variant?: string; // a key of variants. Undefined → E204
  icon?: string; // icon reference. autoById if omitted
  badges?: (string | { text: string; color?: Color })[];
  endpoint?: string;
  tags?: string[]; // TagsVal is always an array after normalization
  href?: string;
  notes?: string;
  /** Relative to the parent content-box. Ignored + W303 if the parent is row/column/grid [R11] */
  position?: Vec2;
  /** "auto" or {w,h}. Omitted = "auto" */
  size?: "auto" | Size;
  /** [R13] Only breaks ties between siblings in free mode. The global zIndex belongs to the adapter */
  z?: number;
  header?: HeaderDef; // containers only. W304 on a leaf
  layout?: LayoutDef; // valid only when there are children
  children?: NodeDef[];
  collapsed?: boolean; // [R20] document default. The session overrides it
  style?: StyleOverride;
  meta?: Record<string, unknown>;
}

export interface HeaderDef {
  show?: boolean; // default true
  place?: "inside" | "outside"; // [R14] (top/bottom/overlay removed)
  align?: "start" | "center" | "end"; // default start
}

export type LayoutMode = "free" | "row" | "column" | "grid";
export interface LayoutDef {
  mode?: LayoutMode; // default free
  gap?: number | { x: number; y: number };
  padding?: Padding;
  align?: "start" | "center" | "end" | "stretch"; // cross axis (row/column)
  justify?: "start" | "center" | "end" | "space-between";
  cols?: number; // required for grid (E101)
}

export interface EdgeDef {
  id?: EdgeId;
  from: NodeId; // container ids allowed (§4.4)
  to: NodeId; // from==to → E206
  kind?: string; // omitted = defaults.edge.kind ("default") [R5]
  tags?: string[];
  label?: string;
  fromSide?: SideHint; // [R26] default auto
  toSide?: SideHint;
  /** [R23] Reserved in v1: parsed and kept, not computed. W308 when auto layout moves an endpoint */
  waypoints?: Vec2[];
  routing?: RoutingMode; // kind override
  style?: EdgeStyleOverride;
  meta?: Record<string, unknown>;
}

export interface ViewDef {
  id: string; // "all" is reserved [R21]
  label?: string;
  default?: boolean; // at most 1 (E208)
  match?: Matcher; // [R18] focus selector
  others?: "dim" | "hide"; // default dim
  /**
   * [R19] Whether the elements selected by `match` are emphasized (thicker edges + node ring). This is
   * the canonical name of §5.1.
   *
   * R19 originally named this field `highlight` (to tell it apart in writing from the session's N-hop
   * focus), but §5.1, the JSON Schema and the fixtures used `focus` from the start and **only the
   * reading side used `highlight`**, so the emphasis the fixtures promised did nothing (backlog #83).
   * Unified as `focus`. The substance of R19 (session N-hop is not stored in the doc) stands: this
   * field is only how the `match` set is rendered.
   */
  focus?: "normal" | "highlight";
  /** @deprecated Use `focus: "highlight"`. Still read, but reported with W305 (§8.4 deprecation). */
  highlight?: boolean;
  dimOpacity?: number; // 0–1
  /** The focused edges flow while this view is selected. Default false */
  flow?: boolean;
  collapse?: NodeId[]; // containers to collapse in this view
  expand?: NodeId[]; // expands collapsed:true ones in this view
  notes?: string;
}

export interface Matcher {
  kinds?: string[];
  tags?: string[]; // shared by nodes and edges
  nodes?: string[]; // globs allowed ("svc-*")
  variants?: string[];
  mode?: "any" | "all"; // default any
}

// ── Style presets ────────────────────────────────────────────────

/**
 * How a leaf box is drawn. The node rect does not depend on it. Lines meet a diamond only at its corners,
 * the middles of the sides of its rect.
 */
export type NodeShape = "rect" | "cylinder" | "diamond";

export interface StyleOverride {
  shape?: NodeShape; // leaves only. W304 on a container
  fill?: Color;
  stroke?: Color;
  strokeWidth?: number;
  strokeDash?: Dash;
  radius?: number;
  textColor?: Color;
  subColor?: Color;
  headerFill?: Color;
  opacity?: number;
  shadow?: boolean;
  icon?: string;
  defaultSize?: Size; // [R15] leaf auto / collapsed size. Default {w:160,h:84}
}
/**
 * A style with every default filled in. `shadow` keeps apart what the document leaves open: `"resting"`
 * is the default shadow of a leaf, while `true` and `false` come from the document (or a variant).
 */
export type ResolvedStyle = Required<Omit<StyleOverride, "shadow">> & { shadow: boolean | "resting" };
/** A variants value = StyleOverride + extends */
export interface VariantDef extends StyleOverride {
  extends?: string; // single inheritance. Cycle → E210
}

export interface KindDef {
  label?: string;
  color?: Color;
  dash?: Dash;
  width?: number;
  arrowStart?: ArrowMarker;
  arrowEnd?: ArrowMarker;
  routing?: RoutingMode;
  animated?: boolean;
}
export interface EdgeStyleOverride {
  color?: Color;
  dash?: Dash;
  width?: number;
  arrowStart?: ArrowMarker;
  arrowEnd?: ArrowMarker;
  /** Overrides the `animated` of the kind, in both directions */
  animated?: boolean;
}

export interface Defaults {
  node?: { variant?: string };
  edge?: {
    kind?: string;
    routing?: RoutingMode;
    /**
     * Merges lines of the same kind entering the same side of the same target into one trunk
     * (default true). The merged lines meet at a junction before the box and enter with a single
     * arrowhead: scene `bundleFanIn`.
     */
    bundle?: boolean;
  };
  layout?: {
    direction?: "RIGHT" | "DOWN" | "LEFT" | "UP"; // [R6] (meta.direction removed)
    nodeSpacing?: number;
    layerSpacing?: number;
    gap?: number;
    padding?: Padding;
  };
}

/** [R7] v1 = pack registry key (aws/rds) + inline. A document-relative path base is Phase 2 */
export interface IconConfig {
  aliases?: Record<string, string>; // name → pack key or inline reference
  inline?: Record<string, string>; // name → SVG source
  autoById?: boolean; // default true
}

/** Color mode of the drawing: a choice of the document, not of the app that shows it. */
export type ThemeMode = "light" | "dark";

export interface ThemeDef {
  /**
   * Default `light`. The colors in a document are always light-theme colors: `dark` converts each one
   * by the role it plays ([[scheme]]).
   */
  mode?: ThemeMode;
  background?: Color;
  font?: string;
  fontSize?: number;
  edgeColor?: Color;
  dimOpacity?: number;
  selectionColor?: Color;
}
/** A theme with every default filled in. */
export type ResolvedTheme = Required<ThemeDef>;

// ══════════════════════════════════════════════════════════════════
// 2. Resolved model (derived, immutable): [R27] IR stage 1
// ══════════════════════════════════════════════════════════════════

export interface ResolvedModel {
  docHash: string; // sha-256 of the normalized JSON: cache key
  nodes: ReadonlyMap<NodeId, ResolvedNode>; // insertion order = document DFS
  rootIds: readonly NodeId[];
  edges: readonly ResolvedEdge[];
  views: readonly ViewDef[];
  kinds: ReadonlyMap<string, Required<KindDef>>;
  /** What the legend is made from: the `legend` key, and the kinds it may list in document order. */
  legend: { show?: boolean; kinds: readonly string[] };
  /** Whether to merge incoming edges (`defaults.edge.bundle`, default true). */
  edgeBundle: boolean;
  /** `theme.fontSize`, the room an edge label takes. Kept apart because layout passes need only this. */
  fontSize: number;
  /** The theme with its defaults, its colors **as written** in the document, also in dark mode. */
  theme: ResolvedTheme;
}
export interface ResolvedNode {
  id: NodeId;
  parentId: NodeId | null;
  depth: number;
  orderIndex: number; // document order among siblings
  childIds: readonly NodeId[];
  isContainer: boolean;
  def: Readonly<NodeDef>;
  effectiveStyle: ResolvedStyle; // extends chain + defaults merged
  /**
   * Leaves whose label needs more than the variant width: the size auto layout gives them. Set even when
   * `size` or `position` switches the widening off, so an editor can keep the width when it pins the node.
   */
  autoSize?: Size;
}
export interface ResolvedEdge {
  id: EdgeId;
  from: NodeId;
  to: NodeId;
  kind: string;
  tags: readonly string[];
  label?: string;
  style: Required<KindDef>;
  /** [R26] Attachment side hint. Default auto (decided automatically, floating). */
  fromSide: SideHint;
  toSide: SideHint;
  /** [R23] Manual waypoints (absolute canvas coordinates). Empty array = automatic routing. */
  waypoints: readonly Vec2[];
  /**
   * The routing override **written in the document**. Absent = follow the routing of the kind.
   *
   * It is a different value from `style.routing`: that is the **effective value**, the kind default
   * overlaid with this, so it is always filled in and cannot tell you "does the document have this
   * field". The inspector needs that distinction to offer a `Default` option (= delete the field)
   * (backlog #15). It is an optional field, so existing consumers are unaffected (R9).
   */
  routing?: RoutingMode;
}

// ══════════════════════════════════════════════════════════════════
// 3. Diagnostics: [R34] single catalog, path = JSON Pointer array
// ══════════════════════════════════════════════════════════════════

export type Severity = "error" | "warning";
export interface Diagnostic {
  code: string; // E000/E1xx/E2xx/W3xx (schema §8.3)
  severity: Severity;
  message: string;
  path: (string | number)[]; // JSON Pointer segments. io.locate converts them to source positions
  line?: number;
  col?: number;
  hint?: string;
  suggestions?: string[]; // did-you-mean
  view?: string; // About the picture of this view: a defect the whole document does not have
}

export type Result<T, E = Diagnostic[]> =
  | { ok: true; value: T }
  | { ok: false; error: E };

// ══════════════════════════════════════════════════════════════════
// 4. Patch operations: the only path for all edits. [R35] adds rename/wrap/unwrap
// ══════════════════════════════════════════════════════════════════

export type NodeField =
  | "label" | "sublabel" | "variant" | "icon" | "endpoint" | "tags"
  | "position" | "size" | "z" | "header" | "layout" | "collapsed" | "style" | "badges";
export type EdgeField =
  | "kind" | "tags" | "label" | "fromSide" | "toSide" | "routing" | "style" | "waypoints";

export type DocPatchOp =
  | { op: "node.add"; parentId: NodeId | null; index?: number; node: NodeDef }
  | { op: "node.remove"; id: NodeId }
  | { op: "node.move"; id: NodeId; parentId: NodeId | null; index?: number }
  | { op: "node.set"; id: NodeId; field: NodeField; value: unknown }
  /** [R35] Changes the id + rewrites edge and view references (inverse is automatic) */
  | { op: "node.rename"; id: NodeId; newId: NodeId }
  /**
   * [R35] Wraps several nodes in a new container.
   *
   * **Caution: it does not re-base coordinates.** An old comment said "including re-basing child
   * coordinates", but this branch of `patch.ts` has **0 lines** of coordinate arithmetic: core does
   * not know header heights or padding (no dependency on layout), so it could not. The caller must put
   * the coordinates in the same batch with `node.set`.
   *
   * io applies it by lifting and moving the source text (#67, `wrapNode`). A comment above a wrapped
   * item follows it into the container. The studio's grouping (`grouping.ts`) uses this single op.
   *
   * The order inside the container is `ids` order. The inverse is `node.unwrap` followed by a
   * `node.move` list that restores the original sibling order, so non-contiguous siblings and `ids`
   * that differ from document order come back exactly (#68).
   */
  | { op: "node.wrap"; ids: NodeId[]; container: NodeDef }
  /** [R35] Dissolves a container (promotes its children to the grandparent) */
  | { op: "node.unwrap"; id: NodeId }
  | { op: "edge.add"; edge: EdgeDef; index?: number }
  | { op: "edge.remove"; id: EdgeId }
  | { op: "edge.set"; id: EdgeId; field: EdgeField; value: unknown }
  /**
   * Direction reversal (03-ux §8.2): swaps `from`↔`to` and `fromSide`↔`toSide`, and reverses the
   * order of `waypoints`.
   *
   * Why it is not composed from `edge.set`: `from`/`to` feed the derived id (R26), so changing them
   * one at a time changes the id twice in the middle of a batch, and the in-between state can contend
   * for an id with another edge. As one op, the inverse is also one of the same op (`edge.reverse`
   * again on the new id). `style` (arrowhead shapes) is defined relative to from/to and left alone,
   * which is what moves the arrowhead to the other end.
   */
  | { op: "edge.reverse"; id: EdgeId }
  | { op: "view.upsert"; view: ViewDef }
  | { op: "view.remove"; id: string };

export interface PatchOutcome {
  doc: ArchDoc;
  inverse: DocPatchOp[]; // undo
}

// ══════════════════════════════════════════════════════════════════
// 5. Layout result: [R27] IR stage 2
// ══════════════════════════════════════════════════════════════════

export interface LayoutResult {
  rects: ReadonlyMap<NodeId, Rect>; // Absolute (world) coordinates. collapsed uses the reduced size, contents excluded
  contentBounds: Rect;
  autoPositioned: readonly NodeId[]; // placed by ELK: bake candidates
}

// ══════════════════════════════════════════════════════════════════
// 6. Scene: [R27] IR stage 3. Consumed by both editor (RF) and export. Final geometry.
// ══════════════════════════════════════════════════════════════════

export interface SceneNode {
  id: NodeId;
  parentId: NodeId | null;
  rect: Rect; // absolute coordinates
  isContainer: boolean;
  collapsed: boolean;
  /**
   * Number of direct children of the container (per the document). The `+N` badge of a collapsed card
   * uses this value: the children of a container collapsed in the document have no coordinates and do
   * not enter the Scene, so counting Scene nodes would give 0. Absent when there are no children
   * (leaf).
   */
  childCount?: number;
  style: ResolvedStyle;
  label: string;
  sublabel?: string;
  endpoint?: string;
  icon?: string;
  header?: Required<HeaderDef>;
  /** View projection result: the render layer looks only at these flags */
  dimmed: boolean;
  hidden: boolean;
  highlighted: boolean;
}
export interface SceneEdge {
  id: EdgeId;
  from: NodeId; // visible endpoints after lifting
  to: NodeId;
  kind: string;
  style: Required<KindDef>;
  points: readonly Vec2[]; // orthogonal polyline
  svgPath: string; // rounded d
  sourceSide: Side;
  targetSide: Side;
  labelAnchor?: Vec2;
  label?: string;
  /** [R8] §4.4 lift and merge result */
  mergedCount: number; // 1 means single, >1 means a ×N badge
  sources: readonly EdgeId[];
  /** [R23] Manual waypoints routing actually used (empty if ignored after a lift). For handle UI. */
  waypoints: readonly Vec2[];
  /** Draws the flow overlay. Settled by the compiler; renderers only read it. */
  flows: boolean;
  dimmed: boolean;
  hidden: boolean;
  highlighted: boolean;
}
/** One kind in the legend: a short line from `x1` to `x2` in the look of the kind, then its label. */
export interface SceneLegendEntry {
  kind: string;
  label: string;
  style: Pick<Required<KindDef>, "color" | "dash" | "width" | "arrowStart" | "arrowEnd">;
  x1: number;
  x2: number;
  /** Height of the line */
  y: number;
  /** Start and baseline of the label */
  textX: number;
  textY: number;
}
/** The legend under the picture, absolute coordinates like the rest of the Scene. */
export interface SceneLegend {
  rect: Rect;
  fontSize: number;
  entries: readonly SceneLegendEntry[];
}

export interface Scene {
  nodes: readonly SceneNode[]; // topological order with parents first [I10]
  edges: readonly SceneEdge[];
  /** Absent when the picture has none. `bounds` contains it. */
  legend?: SceneLegend;
  bounds: Rect;
  revision: number;
  /**
   * The theme to draw with. Like the colors of the nodes and edges it is final: in dark mode everything
   * here is already converted, so a renderer needs nothing but the scene, and must not convert again.
   * What the selected view sets (`dimOpacity`) is in it too.
   */
  theme: ResolvedTheme;
}

// ══════════════════════════════════════════════════════════════════
// 7. View state (session): not the doc [R19/R20/R22]
// ══════════════════════════════════════════════════════════════════

export interface ViewState {
  activeViewId: string | null;
  /**
   * **Selection is not here.** There used to be `selection: ReadonlySet<NodeId | EdgeId>`, but it was
   * read in **0 places** (measured: `compile` with an empty Set and with a Set of 5 gave
   * byte-identical result JSON). scene and toReactFlow have no concept of selection at all, and the
   * selection display is made 100% by the studio layer injecting `selected`.
   *
   * It was removed not because it was dead but because it **caused misjudgment**: when multi-selection
   * work began, it led to the false premise that "core already has set selection, so reviving it will
   * make scene draw the rings". Selection is session UI state, and the app owns it.
   */
  /** Session collapse override (applied on top of doc.collapsed + view.collapse) */
  sessionCollapsed: ReadonlyMap<NodeId, boolean>;
  /** Session N-hop focus (not saved in the doc) */
  focus?: { root: NodeId; hops: number } | null;
  /** Global dim/hide override from the top bar (does not mark dirty) */
  othersOverride?: "dim" | "hide" | null;
  /**
   * **Manual** individual hide (03-ux §5.6): the nodes the user pointed at directly, independent of
   * views and collapse. Session state (does not mark dirty). All other hide paths are derived
   * (descendants of a collapse · dropped by view projection + others=hide); only this one holds node
   * ids directly.
   *
   * Optional, so the two existing places that build a `ViewState` literal (cli render · scene test
   * fixture) compile unchanged (R9 non-breaking addition).
   */
  hidden?: ReadonlySet<NodeId>;
}
