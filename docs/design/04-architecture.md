# archflow code architecture: detailed design (v1)

> Audience: multiple coding agents implementing in parallel. This document is an implementation brief, and the interfaces specified here are the contract.
> Basis: written after reading the prototype's `Services/archflow/src/data.ts` (flat Comp/Group/Edge/View model) and `src/FloatingEdge.tsx` (center line and border intersection + smoothstep), and reflecting them.

---

## 0. Summary of design premises

| Item | Decision | Rationale |
|------|------|------|
| Source-of-truth format | YAML (`*.af.yaml`), JSON superset compatible | Comments are a hard requirement. Internal validation uses JSON Schema |
| Runtime form | Static SPA + File System Access API | No installation, easy to deploy on an internal network |
| AI integration | File editing workflow (agent edits YAML → file watch reload) | No LLM key in the app. MCP is Phase 2 |
| Node model | Recursive boxes (a leaf is a card, a node with children is a container), edges in a separate list | Unifies the prototype's two-part Comp/Group model into a single recursive model |
| Layout | free + row/column/grid + ELK layered for nodes without coordinates | Auto layout is essential for the "quality from text alone" goal |
| Rendering | React 19 + @xyflow/react v12, `parentId` + `extent:'parent'` | Verified in the prototype |

---

## 1. Monorepo package structure (pnpm workspaces)

```
archflow/
├─ pnpm-workspace.yaml
├─ packages/
│  ├─ core/      @archflow/core      schema, domain model, validation, patch ops + design tokens (pure TS, no DOM)
│  ├─ io/        @archflow/io        YAML parse/serialize/migration/roundtrip preservation
│  ├─ layout/    @archflow/layout    row·column·grid·free bbox + ELK adapter (pure functions)
│  ├─ routing/   @archflow/routing   floating orthogonal routing + incremental cache (pure functions)
│  ├─ icons/     @archflow/icons     icon pack manifest, resolver + SVG assets
│  ├─ react/     @archflow/react     RF adapter, node/edge components, RenderFrame → RF mapping
│  ├─ export/    @archflow/export    SVG (pure string)/PNG/standalone HTML
│  └─ testkit/   @archflow/testkit   (dev only) fixtures, fast-check arbitraries, golden helpers
└─ apps/
   ├─ studio/    editor SPA (zustand stores, FSAA, watching, undo, alignment UI)
   └─ viewer/    read-only viewer single bundle (export embeds and reuses it)
```

Core principle: **only `apps/*`, `@archflow/react` and `@archflow/export` (the PNG part) touch browser APIs**. core/io/layout/routing are pure code that can be tested with vitest in a Node environment.

### 1.1 @archflow/core: schema, model, validation, patch

```ts
// ── Identifiers ──────────────────────────────────────────────
export type NodeId = string;      // /^[a-z][a-z0-9_-]*$/  (not a path, globally unique)
export type EdgeId = string;      // derived as `${from}--${kind ?? 'edge'}--${to}#${n}` when not specified
export type Point = { x: number; y: number };
export type Size  = { w: number; h: number };

// ── Document (maps 1:1 to YAML, source of truth) ───────────────
export interface ArchDoc {
  version: 1;
  meta?: { title?: string; description?: string };
  variants?: Record<string, VariantStyle>;   // node style presets (inherits the prototype's Variant)
  kinds?: Record<string, KindStyle>;         // edge kind presets (color, dash, arrow, label)
  nodes: NodeDef[];                          // recursive tree: document order is the ordering criterion
  edges: EdgeDef[];
  views?: ViewDef[];
}

export interface NodeDef {
  id: NodeId;
  variant?: string;                 // refers to a variants key
  label?: string;
  sublabel?: string;
  icon?: string;                    // icon reference string: "aws/rds" | "si/nginx" | "file:./x.svg"
  badges?: string[];
  endpoint?: string;
  header?: { placement?: 'top' | 'bottom' | 'overlay'; align?: 'start' | 'center' | 'end' };
  size?: Size;                      // omitted = auto (leaf: measured, container: children bbox)
  position?: Point;                 // parent-relative. Omitted = auto placement (ELK or parent layout)
  layout?: LayoutSpec;              // valid only when children exist (default free)
  children?: NodeDef[];
  collapsed?: boolean;              // document default. Can be overridden per session
  tags?: string[];
}

export type LayoutSpec =
  | { mode: 'free' }
  | { mode: 'row' | 'column';
      gap?: number; padding?: Padding;
      align?: 'start' | 'center' | 'end' | 'stretch';
      justify?: 'start' | 'center' | 'end' | 'space-between' }
  | { mode: 'grid'; cols: number; gap?: number | { x: number; y: number }; padding?: Padding };

export type Padding = number | { t: number; r: number; b: number; l: number };

export interface EdgeDef {
  id?: EdgeId;
  from: NodeId;                     // container ids allowed (formalizes the prototype's group endpoint)
  to: NodeId;
  kind?: string;                    // refers to a kinds key. Omitted = 'default'
  tags?: string[];
  label?: string;
  route?: { waypoints?: Point[] };  // manual routing override (v1: stored and passed through only)
}

export interface ViewDef {
  id: string; label: string;
  include?: { kinds?: string[]; tags?: string[]; nodes?: NodeId[] };  // OR matching
  mode?: 'dim' | 'hide';            // how non-matching elements are treated. Default dim
  focus?: NodeId[];                 // highlight ring
  collapse?: NodeId[];              // containers collapsed in this view
}

export interface VariantStyle {
  fill?: string; stroke?: string; strokeDash?: string; radius?: number;
  labelColor?: string; headerFill?: string; opacity?: number;
  extends?: string;                 // single inheritance (no cycles, checked by validation)
}
export interface KindStyle { color: string; dash?: string; width?: number; label?: string; arrow?: 'end'|'both'|'none' }
```

```ts
// ── Resolved model (derived, immutable) ──────────────────────────────
export interface ResolvedModel {
  docHash: string;                            // sha-256 of the normalized JSON, used as cache key
  nodes: ReadonlyMap<NodeId, ResolvedNode>;   // insertion order = document DFS order
  rootIds: readonly NodeId[];
  edges: readonly ResolvedEdge[];             // ids fixed, kind styles merged
  views: readonly ViewDef[];
  kinds: ReadonlyMap<string, Required<KindStyle>>;
}
export interface ResolvedNode {
  id: NodeId; parentId: NodeId | null;
  depth: number; orderIndex: number;          // order among siblings (document order)
  childIds: readonly NodeId[];
  isContainer: boolean;
  def: Readonly<NodeDef>;
  effectiveStyle: Required<VariantStyle>;     // result of merging the extends chain and defaults
}
export interface ResolvedEdge {
  id: EdgeId; from: NodeId; to: NodeId;
  kind: string; tags: readonly string[]; label?: string;
  style: Required<KindStyle>;
}

// ── Public API ────────────────────────────────────────────
export interface Diagnostic {
  code: string;                    // 'AF001' format, see the code table in Appendix A
  severity: 'error' | 'warning';
  message: string;
  path: (string | number)[];       // JSON Pointer segments, mapped to a source position by io.locate
}
export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

export function validate(input: unknown): { doc?: ArchDoc; diagnostics: Diagnostic[] };
export function resolve(doc: ArchDoc): Result<ResolvedModel, Diagnostic[]>;
export const ARCHDOC_SCHEMA: object;          // JSON Schema draft 2020-12 (shared by io and external agents)

// ── Patch ops (the only route for every edit) ────────────────
export type DocPatchOp =
  | { op: 'node.add';    parentId: NodeId | null; index?: number; node: NodeDef }
  | { op: 'node.remove'; id: NodeId }                          // also removes connected edges (included in inverse)
  | { op: 'node.move';   id: NodeId; parentId: NodeId | null; index?: number }
  | { op: 'node.set';    id: NodeId; field: NodeField; value: unknown }  // position, size, label, layout, etc.
  | { op: 'edge.add';    edge: EdgeDef; index?: number }
  | { op: 'edge.remove'; id: EdgeId }
  | { op: 'edge.set';    id: EdgeId; field: EdgeField; value: unknown }
  | { op: 'view.upsert'; view: ViewDef }
  | { op: 'view.remove'; id: string };

export interface PatchOutcome { doc: ArchDoc; inverse: DocPatchOp[] }   // inverse ops for undo
export function applyOps(doc: ArchDoc, ops: DocPatchOp[]): Result<PatchOutcome, Diagnostic>;
```

**Design rationale**
- Unifying edits into `DocPatchOp` means (a) undo inverses come for free, (b) `@archflow/io` can translate the same ops into minimal edits of the YAML AST and **preserve comments**, and (c) the Phase 2 MCP server can expose the same ops as remote commands as they are.
- Why `ResolvedModel` is a separate layer: it keeps layout/routing/react from repeating tree traversal and variant merging, and `docHash` invalidates the derived caches.
- Alternative (mutating the doc directly + immer): easy to implement, but AST-preserving edits, undo and MCP reuse would each need a separate implementation → rejected.

### 1.2 @archflow/io: YAML round-trip preservation

```ts
export interface SourceHandle { readonly text: string; /* opaque: yaml.Document + line index */ }
export interface SourceRange { start: { line: number; col: number }; end: { line: number; col: number } }

export function parse(text: string): {
  handle: SourceHandle;
  json: unknown;                    // raw value before validation, passed to core.validate
  errors: Diagnostic[];             // YAML syntax errors (code 'AFY**')
};
export function applyToSource(handle: SourceHandle, ops: DocPatchOp[]): SourceHandle;
export function toText(handle: SourceHandle): string;
export function createSource(doc: ArchDoc): SourceHandle;          // new document (canonical key order)
export function migrate(json: unknown): { json: unknown; fromVersion: number; applied: string[] };
export function locate(handle: SourceHandle, path: (string|number)[]): SourceRange | null;
```

**Round-trip preservation strategy (key decision)**: keep the `Document` (CST-preserving mode) of the `eemeli/yaml` package and translate `DocPatchOp` into **minimal edits at the AST node level**. Never reserialize the whole model. This structurally prevents the problem of the comments, key order and anchors people wrote being wiped out by a single drag.
- `node.set position` → replaces only the `position` scalar of that mapping.
- `node.add` → inserts a new mapping at the index position of the parent's `children` sequence (only the new node uses canonical key order).
- Trade-off: harder to implement than reserialization. In return, the set of op kinds is finite (9 kinds), so it stays controllable with a translator per op + roundtrip property tests.

### 1.3 @archflow/layout: pure layout

```ts
export interface Rect { x: number; y: number; w: number; h: number }   // absolute (world) coordinates
export interface LayoutResult {
  rects: ReadonlyMap<NodeId, Rect>;          // collapsed containers shrink to header size, inner nodes excluded
  contentBounds: Rect;
  autoPositioned: readonly NodeId[];         // nodes placed by ELK, candidates for "bake coordinates"
}
export interface MeasureContext {            // the cut point for DOM dependencies, injected
  measureLabel(text: string, style: TextStyle): Size;
}
export interface ElkAdapter { layout(g: ElkGraphInput): Promise<ElkGraphOutput> }

export interface LayoutOptions {
  measure: MeasureContext;
  elk?: ElkAdapter;                          // required when a root node without coordinates exists
  collapsed?: ReadonlySet<NodeId>;           // result of merging session overrides
}
export function computeLayout(model: ResolvedModel, opts: LayoutOptions): Promise<LayoutResult>;
export function computeLayoutSync(model: ResolvedModel, opts: Omit<LayoutOptions,'elk'>): LayoutResult;
  // fast path when every node has a position (called on every frame during a drag)

// Alignment tools: they only compute coordinates and return DocPatchOp (studio executes them)
export function alignNodes(rects, ids: NodeId[], mode: 'left'|'right'|'top'|'bottom'|'center-x'|'center-y'): DocPatchOp[];
export function distributeNodes(rects, ids: NodeId[], axis: 'x'|'y'): DocPatchOp[];

// Deterministic text measurement, based on a bundled font metrics table (§4)
export function createMetricMeasure(metrics: FontMetricsTable): MeasureContext;
```

**Pass structure (implementation instructions)**
1. **Pass A, intrinsic size (bottom-up)**: a leaf with `size` uses it as is; otherwise `measureLabel` computes the card size. A container places its children by the rules of its layout mode, then takes bbox + padding.
2. **Pass B, ELK (when needed)**: only the siblings without `position` are collected and fed into ELK layered. Nodes with coordinates are pinned with `elk.fixed`. Applied recursively inside containers too (ELK hierarchical).
   - **As implemented, a container whose boxes connect outside it is not one ELK run.** Each connected part of it gets its own run, with 1px ghosts standing for the outside partners, and `packages/layout/src/pack.ts` stacks the parts: in the order of their partners across the flow, `siblingSpacing` (32) apart, on the leading edge (or the trailing edge when all partners are behind and the part is at least a layer shorter), beside an earlier part where that fits. Left to ELK, the bounding boxes of the parts include the ghosts, so the gaps in one column depended on who shared a partner (20, 20, 64) and boxes with partners on opposite sides were staggered by a layer spacing.
   - Partner positions come from the previous pass, so passes repeat until nothing moves (at most 6). If they never settle, the pass with the lowest `readingCost` (line length plus crossings, `cost.ts`) is used.
3. **Pass C, fix absolute coordinates (top-down)**: accumulate parent-relative → world coordinates, round to 0.01 units (§4).

Collapsed container: Pass A does not compute its children and treats it as a leaf of header size (measured). Inner nodes are excluded from `rects` → routing reattaches their edges to the container through `collapsedProxy`.

### 1.4 @archflow/routing: floating orthogonal routing

```ts
export type Side = 'top' | 'right' | 'bottom' | 'left';
export interface EdgePath {
  points: readonly Point[];        // orthogonal polyline (corner rounding happens in svgPath)
  sourceSide: Side; targetSide: Side;
  svgPath: string;                 // the d string with borderRadius applied
  labelAnchor: Point;
}
export interface RoutingInput {
  rects: ReadonlyMap<NodeId, Rect>;
  edges: readonly ResolvedEdge[];
  collapsedProxy: ReadonlyMap<NodeId, NodeId>;   // hidden node → visible ancestor container
}
export function routeAll(input: RoutingInput, opts?: RoutingOptions): ReadonlyMap<EdgeId, EdgePath>;
export function routeOne(edge: ResolvedEdge, source: Rect, target: Rect, opts?): EdgePath;

// Incremental cache: recompute only the edges attached to nodes whose rect changed (§7)
export function createRoutingCache(): {
  update(input: RoutingInput): ReadonlyMap<EdgeId, EdgePath>;
};
// parallel offsets for multiple edges between the same (from,to) pair
export function fanOffsets(edges: readonly ResolvedEdge[]): ReadonlyMap<EdgeId, number>;
```

The intersection and sideOf algorithms of the prototype's `FloatingEdge.tsx` are **separated from the React hooks and ported into pure functions**. The React component only receives `EdgePath` as a prop instead of calling `useInternalNode` (since measurement no longer depends on RF internal state, this also narrows the impact of the React19+RF12 ResizeObserver issue).

> [!note] Implementation status (2026-09-29): obstacle avoidance is in
> Instead of the `routeAll`/`createRoutingCache` shape in the sketch above, it is implemented as **injection of a single RouteFn function**
> (core `route-contract.ts`), and `obstacles?: readonly Rect[]` was added to it as an option
> (R9 non-breaking: when omitted, the behavior is literally identical to before).
>
> - **scene collects, routing does the geometry**: scene takes the rects of every node the structure does not hide (those a view's `others: hide` removes included, so that `hide` cannot move a line), removes the two endpoints, their ancestors and their descendants, and passes the rest.
>   Keeping ancestors would block the way from inside to outside, keeping descendants would block the exit path from a container's attachment point,
>   and removing other containers would bring back edges running through bands.
> - **Algorithm** (`routing/avoid.ts`): inflate the obstacles by 12px, build a sparse grid from their boundary coordinates and run
>   A\* (Manhattan + a 40px penalty per bend). Three layers of conservatism: if the existing smoothstep path is clean it is kept as is,
>   if avoidance fails (the edge is surrounded) it falls back to the existing path that runs through (a disappearing edge is the worst case), and waypoints are a manual
>   route, so avoidance does not intervene.
> - **Relation to R29**: the "allowance" for depending on smoothstep is unchanged. Clean paths and fallbacks are still its output,
>   and only avoidance paths are our own polyline + `roundedOrthogonalPath`. Canvas and export draw the svgPath fixed by scene
>   as it is, so D2 (identical character for character) holds structurally.
> - **Delegating to ELK was rejected by a spike**: `fixed` does not compute routing (sections 0 error),
>   `INTERACTIVE` uses coordinates only as hints and rearranges (violates R37), and `INCLUDE_CHILDREN` requires ELK to lay out
>   the whole hierarchy again, so it is incompatible with scoped execution. As long as canvas dragging (coordinates) is the core UX,
>   a router separate from placement was needed.
> - **Measured**: on the AWS development environment document (39 nodes, 17 edges) run-throughs went 25→0, platform 8→0. compile takes 2.4ms on average
>   (including avoidance), within the frame budget for drag previews. The incremental cache in the sketch above is still not implemented,
>   and this figure supports the "full recompute == incremental" guarantee (DoD) for the time being.

> [!note] Implementation status (2027-01-01): lines keep apart
> The router still sees one edge at a time, so unrelated edges used to end up on top of each other. `scene/separate.ts` runs after
> routing and bundling, in place of the `fanOffsets` sketched above (which covers only edges between the same pair).
>
> - Edges are placed in document order, after those that may not move (waypoints, `straight`, `bezier`, bundles). An edge within 12px
>   of a placed one slides its segments sideways, one lane or half a lane beside it. The best combination is found by dynamic
>   programming with a fixed order of costs: through a box ≫ on top of an edge ≫ on top of a border ≫ crossing ≫ distance moved.
> - An edge that is not in the way of another keeps the router's path unchanged, character for character. An edge added at the end
>   of the document goes around the existing ones. An existing one moves only if the new one ran on top of it and would cross it.
> - The sides stay as chosen (`fromSide`/`toSide` included), but the point on the side may leave the middle.
> - **Contract**: `RouteOutput.cornerRadius` marks a path the caller may move, and says how to redraw it. The redrawn path is our own
>   polyline + `roundedOrthogonalPath` (now in core, since scene depends on core only), like the avoidance paths.
> - Last, an edge that runs through the title of a container slides beside the text, if no more edges cross afterwards. A bundled edge
>   may slide its own branch; the trunk stays.
> - **Limit**: it never adds a bend or picks another way around a box. An overlap remains when both edges may not move, or when a
>   side or a corridor is full. So does an edge through a title (W409) where the title is as wide as the way in.

> [!note] Implementation status (2027-01-02): lines on a diamond
> A diamond fills its rect only at the middles of the four sides, and that is where a side hint attaches a line. So
> `scene/corners.ts` runs **before** routing and gives every end on a diamond a side.
>
> - **Why in the scene**: it is one decision for all lines of a diamond. The router sees one line at a time. ELK could choose ports,
>   but its routes are not used, it does not see nodes placed by hand, and a person drags nodes without running it again.
> - Each corner is tried by asking the router for the line. The combination with the lowest cost wins: through a box ≫ an outgoing line
>   on the corner of an incoming one ≫ two outgoing lines on one corner ≫ crossing ≫ two incoming lines on one corner ≫ bend ≫ length.
>   The line written first counts a little more, so a request stays straight and its retry goes around.
> - ELK gets one port in the middle of the side that faces the flow and one opposite, for diamonds only. It lines up the next box with
>   the corner, so that one answer goes straight on.
> - `RouteInput.aroundEnds` makes the router keep out of the two boxes at the ends too: a corner can point away from the other box.
>   `separate.ts` leaves an end on a corner where it is.
> - Cost: about 0.2s to compile 50 random nodes with 17 decisions, against 0.06s without decisions.

> [!note] Implementation status (2027-01-01): labels keep clear
> `labelAnchor` from the router is the middle of the edge and only a proposal. `scene/labels.ts` runs after the separation, when the
> edges are final, and moves the labels that cover something or are crossed. It writes the same `labelAnchor` (the center of the
> label), so the renderers did not change.
>
> - **A label without a defect keeps the router's place exactly.** Defects: on a leaf box or another label (W404), a foreign edge
>   through it (W409), a container title (W404), an unclear owner (W412, see the next note), and, without a diagnostic, on an
>   arrowhead of its own edge or on a bundle trunk.
> - The others are placed in document order around all that stay: on the edge first, then right beside it (5px), then up to 48px
>   further off with no foreign edge in between. The last step is for a label longer than the gap between two boxes: there is no room
>   for it at the height of its edge, so it goes above or below the boxes, and the edge with both arrowheads stays visible.
> - Boxes and edges that only `others: hide` removes still count, so `dim` and `hide` put a label at the same place.
> - The bounds of the Scene now include the labels: one beside an outer edge was cut off in the export.
> - **Measured** on 76 documents outside the repository (348 labels): W404 59→8, W409 48→8. Removing any one edge moves 2% of the
>   labels whose own edge stays the same. Compile time rises by 0.3ms on average, by 5ms on the document with the most blocked labels.
> - **Off its edge, a label prefers a place no nearer to a foreign edge than to its own**, or it would be read as the foreign one's. This is
>   a preference, weighed against the distance from the router's place: where every free place is near a foreign edge, it still takes one.
> - **Limit**: in a gap lower than the label (boxes stacked 16px apart) or between edges a lane apart, a defect remains unless an edge
>   can make room (next note). `bezier` labels and merge badges do not move.

> [!note] Implementation status (2027-01-02): every label has one owner
> A reader gives a label to the line it lies on or is nearest to. `scene/ownership.ts` says when that fails, for label placement and for
> W412 alike: a label off its own edge is as near to a foreign one, or it touches a foreign edge or the label of one (less than 4px
> between two labels). Edges with the same label cannot be confused and do not count.
>
> - **Bundling** (`bundle.ts`): an edge joins a trunk only if its label has a free place on, or right beside, the part before the
>   junction, judged by the same code that places it later. An edge that has none drops out, and the rest is redrawn. Edges that all
>   say the same, and edges without a label, bundle as before.
> - **Rejected**: bundling only edges with the same label, or only edges without one. Both also take apart bundles whose labels sit
>   clearly on their branches: on the documents below 60 and 55 of 99 lines stay bundled instead of 85, for at most one unclear label
>   less, and documents without any defect change.
> - **Making room** (`room.ts`): a label that still has a defect may push an edge aside, one at a time, if that gives no other label a
>   defect and adds no crossing.
> - **Titles**: the estimated text width is a fifth too wide for narrow letters. Labels keep clear of the whole estimate; a diagnostic,
>   and an edge that moves, go by the part that has text in any usual font.
> - **Measured** on 83 documents outside the repository (430 labels): unclear labels 31→7, edges through titles 38→17, labels on titles
>   4→0, and no label or edge moved in a document without such a defect. Compile time of a random graph with 200 edges rises by 5–9%,
>   that of `check` by less than its spread between runs.

### 1.5 @archflow/icons

```ts
export interface IconEntry { id: string; pack: string; path: string; terms: string[] }
export interface IconManifest { packs: { id: string; label: string; icons: IconEntry[] }[] }
export function resolveIcon(ref: string, baseUrl: string): { url: string } | { inline: string } | null;
export function searchIcons(manifest: IconManifest, query: string): IconEntry[];
export async function inlineIcon(ref: string, fetcher: (url: string) => Promise<string>): Promise<string>; // data URI for export
```

Assets: move the current prototype's `/public/icons` (official AWS + simple-icons) into this package's `assets/`, including a script that generates the manifest JSON at build time.

### 1.6 @archflow/react

```ts
export interface RenderFrame {                 // immutable snapshot of every derived value one frame needs
  model: ResolvedModel;
  rects: ReadonlyMap<NodeId, Rect>;
  edgePaths: ReadonlyMap<EdgeId, EdgePath>;
  viewState: ViewState;
  revision: number;                            // increasing counter, used as memo key
}
export interface ViewState {
  activeViewId: string | null;
  selection: ReadonlySet<NodeId | EdgeId>;
  collapsed: ReadonlySet<NodeId>;
  dimmedNodes: ReadonlySet<NodeId>; dimmedEdges: ReadonlySet<EdgeId>;
  hiddenNodes: ReadonlySet<NodeId>; hiddenEdges: ReadonlySet<EdgeId>;
}
export type EditorIntent =
  | { type: 'node.dragEnd'; id: NodeId; position: Point }     // already converted to parent-relative
  | { type: 'node.select'; ids: NodeId[]; additive: boolean }
  | { type: 'container.toggleCollapse'; id: NodeId }
  | { type: 'view.activate'; id: string | null }
  | { type: 'align'; mode: AlignMode }
  | { type: 'edge.select'; id: EdgeId };

export function ArchflowCanvas(props: {
  frame: RenderFrame;
  onIntent: (i: EditorIntent) => void;
  interactive?: boolean;                       // false = viewer/export mode
  iconBaseUrl: string;
}): JSX.Element;

export function toReactFlow(frame: RenderFrame): { nodes: RFNode[]; edges: RFEdge[] };  // exposed for testing
export function computeViewState(model: ResolvedModel, view: ViewDef | null, session: SessionOverrides): ViewState; // pure
export function createDomMeasure(font: FontSpec): MeasureContext;   // canvas measureText based (studio fallback)
```

**Important rule**: `@archflow/react` owns no state. It only receives a `RenderFrame`, draws it and sends `EditorIntent` up (a controlled component). Only temporary coordinates during a drag are allowed as RF internal state, and they are committed as an intent at `dragEnd`.

### 1.7 @archflow/export

```ts
export function renderSvg(frame: RenderFrame, opts: {
  inlineIcons: ReadonlyMap<string, string>;    // ref → data URI (prepared with icons.inlineIcon)
  embedFont?: { family: string; woff2Base64: string };
  background?: string;
}): string;                                     // no DOM needed: pure string assembly (deterministic)

export async function renderPng(svg: string, opts: { scale?: number }): Promise<Blob>;  // browser only
export function renderStandaloneHtml(opts: {
  sourceText: string;                           // the YAML source embedded as is (can be extracted again)
  viewerBundleJs: string;                       // single IIFE bundle of apps/viewer (§8)
  inlineIcons: ReadonlyMap<string, string>;
  title?: string;
}): string;
```

SVG is **generated directly from the layout+routing results**, not from a DOM screenshot. The screen renderer and export consume the same `RenderFrame`, so visual equivalence is guaranteed structurally, and golden tests (string comparison) become possible.

### 1.8 Theme and dark mode

**The theme travels with the picture.** `resolve` fills the defaults in (`ResolvedModel.theme`, colors as written) and `compile` puts the
theme to draw with on the Scene (`Scene.theme`). A renderer needs nothing but the Scene. Before 2027-01-01 the Scene had no theme, and
`background`, `font`, `dimOpacity` and `selectionColor` of a document never reached a renderer.
What the selected view sets, `dimOpacity` (01-schema §5.1), is part of `Scene.theme` too, so no renderer looks at views.

**`theme.mode` is the document's choice**, like its background: the picture goes into documents and slides, whatever theme the app has.
The chrome tokens (`tokens.ts`) and the theme setting of the studio are independent of it.

**Colors are converted, not picked.** A document holds light-theme colors only. `core/scheme.ts` converts each one by its role, in OKLCH:
the hue stays, the lightness is remapped, the chroma is capped and then lowered until the color fits sRGB. An inversion would not do,
because the roles need different things:

| Role | Rule |
|---|---|
| Floor (`theme.background`) | Neutral: `#0d1117`, the page color of a dark GitHub README, so an exported picture has no frame there. Tinted (chroma from 0.01): the same lightness, the hue of the document, chroma 0.02 to 0.035, so the contrast of what lies on it does not depend on the tint |
| Surface (`fill`) | Depth is lightness: a white box is at 0.295, a group 0.06 below it, the floor below both. Next to a colored outline a neutral fill takes a little of that hue |
| Outline (`stroke`) | A gray one is lifted for 3:1 against what is behind the box, a color is softened |
| Header band (`headerFill`) | In a group with a colored outline that color, deep |
| Text (`textColor`, `subColor`) | Keeps the order of emphasis upside down and stops short of white. In a group with a colored outline a pale tint of it. Text lighter than its fill stays light (below) |
| Line (edge color, `edgeColor`, `selectionColor`) | Lighter, not more vivid: a saturated line vibrates on a dark floor |

- **A fill equal to the background becomes the dark floor** (`external`: a hole in its group). Not on a white background: there every box has
  the color of the canvas and still is a box.
- **It runs at the end of `compile`.** A container is a group or, collapsed, a card, and only compile knows which. And it must run after the
  geometry: bundling compares edge styles, and two line colors can have the same dark counterpart. For the same reason `lintScene`
  compares the styles as written, so a document has the same diagnostics in both modes.
- **A node is converted as a whole or not at all.** The document may hold any string as a color. If one of the five colors of a node cannot
  be read, all five stay as written and W411 reports it: converting the rest could put light text on a light fill. `nodeMode` tells a
  renderer about such a node, whose icon must be the one for light mode too.
- **What renderers add themselves comes from `paletteFor(mode)`**: label tag, shadows, icon placeholder, sheen, halo of the highlight ring,
  badges, the toolbar of the HTML file. The two renderers used to keep such values as literals of their own.
- Icons drawn in one dark ink (`user`, `anthropic`) have a light variant in the icon registry. It is generated from the same file with the text
  rule, not made by a CSS filter, which the PNG rasterizer does not have. AWS icons are never changed (CC BY-ND).
- **Measured** on every view and every collapsed container of the repository's documents (38 pictures), lowest contrast light → dark: node text
  5.30 → 5.52, edge labels 5.21 → 6.24, lines on the canvas 2.40 → 4.80, lines on the lightest box 2.18 → 3.52, outlines of
  boxes 1.83 → 3.43.
- **Limit: a collapsed container** keeps the pale outline of a group on its card, 1.28 in light and 1.84 in dark. Its fill and its badge
  tell it apart.
- **Text lighter than its fill stays light.** The text rule turns dark text on a light fill over. White text on a solid fill is already light on
  dark, and turned over it was a mid gray: white on `#2563eb` came out at 2.29, on `#475569` at 2.54, on `#dc2626` at 2.50. So where the
  label is lighter than what it stands on (the header band in a group, else the fill, by luminance and as written), it becomes a
  neutral ink at lightness 0.93 and the sublabel one at 0.85: 6.75, 7.48 and 7.36 for the label, 5.25, 5.82 and 5.73 for the sublabel.
  The sublabel sits closer to the label than in other boxes, because the lightest converted fill is at 0.45. Over all fills the lowest
  is 5.84 for the label and 4.54 for the sublabel.
- **Limit: a translucent fill** is judged over the canvas, not over the group around the box, which the conversion of one node does not
  know. White text on a box without a fill is kept light either way; a mid-tone text there, inside a dark group, is turned over.

---

## 2. Dependency direction rules

```
                    ┌─────────────────────────────┐
 apps/studio ──────▶│ react │ export │ io │ icons │──┐
 apps/viewer ──────▶│ react │ export (partial)    │  │
                    └──────┬──────────────────────┘  │
                           │ layout │ routing ◀──────┘
                           └──────┬───────────┘
                                  ▼
                                core          (external deps: none. only ajv allowed)
```

| Package | Allowed dependencies | Forbidden (CI fails on violation) |
|--------|-----------|------------------------|
| core | (none) + `ajv` | DOM, React, yaml, elkjs: all forbidden |
| io | core, `yaml` | DOM, React, layout/routing |
| layout | core, `elkjs` (inside the adapter only) | DOM, React, io |
| routing | core | DOM, React, io, layout (**Rect is defined in core, not layout**, to block this coupling) |
| icons | (none) | everything |
| react | core, layout, routing, icons, `@xyflow/react` | io (no notion of files), export |
| export | core, layout, routing, icons | react (SVG is not drawn with React), io |
| studio | everything | — |
| viewer | core, io (parse only), layout, routing, react, icons | export, FSAA |
| testkit | core, io | (dev only, never a runtime dependency of anything) |

- Enforcement: include an `eslint-plugin-boundaries` (or dependency-cruiser) rule file in the WP0 deliverables. The `dependencies` in `package.json` must also match this table.
- **Reasons for the bans**: cutting react→io keeps the render layer unaware of "where the document came from (file/string/network)". Cutting export→react is what gives a pure string SVG without SSR or headless.

---

## 3. State management design (studio): three layers, one direction

```
┌─ L1 Source ────────────┐   parse/validate    ┌─ L2 Domain ────────────┐  layout/route  ┌─ L3 View ───────────────┐
│ text (source of truth) │ ──────────────────▶ │ ArchDoc                │ ─────────────▶ │ LayoutResult             │
│ SourceHandle (YAML AST)│                     │ ResolvedModel (derived)│                │ EdgePaths                │
│ fileHandle·dirty·mtime │ ◀────────────────── │ diagnostics            │                │ ViewState → RenderFrame  │
└────────────────────────┘  applyToSource(ops) └────────────────────────┘                │ RF nodes/edges (derived) │
         ▲                                              ▲                                └──────────────────────────┘
         │                                              │                                        │ EditorIntent
         └─────────────── CommandBus ◀── DocPatchOp[] ◀─┴────────────────────────────────────────┘
```

### 3.1 zustand store split (file ownership = WP boundary)

| Store | File | Owned state | Derived computation |
|--------|------|-----------|-----------|
| `sourceStore` | `stores/source.ts` | text, SourceHandle, fileHandle, dirty, lastDiskMtime | — |
| `docStore` | `stores/doc.ts` | ArchDoc, ResolvedModel, diagnostics | subscribes to text changes → parse→validate→resolve |
| `sceneStore` | `stores/scene.ts` | LayoutResult, EdgePaths, revision | subscribes to model/collapsed changes → computeLayout (worker)→routingCache.update |
| `uiStore` | `stores/ui.ts` | selection, hover, activeView, collapsed overrides, panel state | computeViewState |
| `historyStore` | `stores/history.ts` | undo/redo stacks (`{ops, inverse, label}[]`) | — |
| `syncStore` | `stores/sync.ts` | watch state, external change detection, merge state | — |

> [!note] Implementation status (2026-07-30): the store split is partially done
> This table drew 6 stores, but the implementation grew differently: the state owned by `sourceStore`, `docStore`, `sceneStore`, `historyStore` and `syncStore` is merged into **a single `editorStore`** (`apps/studio/src/store/editorStore.ts`). The 3-layer IR (source → doc/model → scene) flows as one pipeline and nothing needs to observe it in between, so splitting it would have made the subscription wiring between stores bigger than the computation.
>
> For `uiStore`, **only the panel state** was split out first (`apps/studio/src/panels.ts`: palette, inspector, source and diagnostics, that is, the four columns that take up width). Before, it was scattered over 3 local states in App + 6 Toolbar props + 3 key branches, and that scattering had a real cost (a comment was guarding against the trap in §1.1 where `Mod+B` / `Mod+Alt+B` were shadowed by branch order; it is a table lookup now, so the trap is gone). The rest (selection, hover, activeView, collapsed) is still divided between local App state and `editorStore.viewState`.
>
> Panels moved first because **auto-collapse in §1.1 required it**: "collapse the palette automatically below 1280" is a requirement where someone other than the user decides the value, and `usePersistentToggle`, used until then, only exposed `toggle()`, so nothing outside could tell it to "collapse". `setPanel(name, open, {persist: false})` **collapses only on screen and keeps the saved user preference**: narrowing the window for a moment must not erase the setting for good.
>
> The file location differs from the table (`stores/ui.ts`) because it follows the existing studio convention: an earlier case of the same pattern, `canvasReadout.ts`, also sits at the root of `src/`.

### 3.2 Edit pipeline (the single one-way path)

```ts
// commands/bus.ts: every edit goes through this one function
async function dispatch(ops: DocPatchOp[], label: string) {
  const outcome = applyOps(docStore.doc, ops);                  // 1. domain pre-validation (UI toast on failure)
  if (!outcome.ok) return notify(outcome.error);
  const handle  = applyToSource(sourceStore.handle, ops);       // 2. minimal AST edit (keeps comments)
  sourceStore.commit(handle, toText(handle));                   // 3. update L1 → L2 and L3 derive automatically
  historyStore.push({ ops, inverse: outcome.inverse, label });  // 4. undo stack (per op, above the source layer)
  saveScheduler.requestSave();                                  // 5. debounced (500ms) FSAA save
}
// undo = dispatch(entry.inverse, ...), but moves to the redo stack instead of pushing to history
```

- **Where the undo stack lives**: at the op level above L1. Text snapshot undo does not conflict with comment preservation, but it is poor in memory use and semantic granularity. The op-inverse approach is precise, and a text checkpoint is saved every 20 entries to secure a recovery line in case of an inverse bug.
- Do not dispatch during a drag. Move with RF temporary state and dispatch a single `node.set position` from the `dragEnd` intent (1 undo unit = 1 drag).

> [!warning] Implementation status (2026-09-30): **there is a gap between planning and applying**, so imperative edits are queued
> The real store's `dispatch` changes the document (`doc`) immediately, but the model and scene read by the side that **plans** an edit
> are updated only after the asynchronous `recompute` (layout) finishes. So two inputs that arrive within one layout window both
> plan from the old state. Measured: 3 arrow presses → 1px · `Mod+D`, `Mod+G` or the palette twice → the same id twice → **the document
> breaks with E202** · `Delete` or `Mod+Shift+G` twice → deletes what was already deleted, E999 · align twice → an empty undo entry.
>
> studio puts **commands where one input is one edit** (duplicate, nudge, palette create, delete, group, ungroup, align,
> spacing, layout conversion, edge kind, unpin coordinates, view delete) into the queue in `apps/studio/src/editQueue.ts`. The next
> task plans from the state at execution time, after the previous task's dispatch has finished. There is one rule:
> **"the second of two rapid presses behaves exactly like a second press made after a pause"**. Targets are checked again at execution time (ones that are gone are dropped,
> and if none remain it ends quietly), and tasks that change the selection update the ref immediately as well. Nudges merge inputs that have not started yet
> into one, so holding a key down leaves at most one task waiting.
>
> **Gesture ends and typing commits are outside the queue**: drag, resize, waypoints, inspector, labels and the source panel happen once
> per action, so the rapid-press condition does not arise. Serialization at the store level (`dispatchPlanned(state => ops)`) was also considered but
> rejected: the UI effects after an edit (moving the selection, banners, entering name editing) must finish **before** the next plan, and if
> the store owns the queue, App cannot guarantee that order.

### 3.3 File watch reload and merge

Two tiers of watching: (a) FSAA polling, comparing `lastModified` of `fileHandle.getFile()` every 700ms (works on every Chromium), (b) dev mode, where a vite plugin pushes chokidar events over WS (latency <100ms).

Branches when an external change is detected:

| Local state | Behavior |
|-----------|------|
| dirty=false | Reload immediately. **Merge that preserves session state**: selection, collapsed and activeView are kept by id (only vanished ids are removed), the viewport is kept |
| dirty=true, local ops since the last save | **Try an op rebase**: parse the disk text as the new base, then reapply the unsaved `DocPatchOp[]` in order. Only failed ops (target id gone, etc.) are listed to the user |
| Rebase impossible (parse error, etc.) | A banner offers a choice of "external changes vs my changes". No automatic overwrite |

The AI agent workflow (the core scenario) mostly happens with dirty=false, so the first row is the immediate reload path. On reload, if `docHash` is the same (a meaningless change), the whole pipeline is skipped.

---

## 4. Determinism: the same YAML always renders the same

| Risk factor | Countermeasure | Owning package |
|-----------|------|-------------|
| ELK nondeterminism | Fixed options: `elk.algorithm=layered`, `elk.randomSeed=1`, `considerModelOrder.strategy=NODES_AND_EDGES`, `crossingMinimization.forceNodeModelOrder=true`, `separateConnectedComponents=false`. The children/edges arrays of the input graph are passed **in document order as is** | layout |
| Traversal order | `ResolvedModel.nodes` is a Map in document DFS order. Every sort uses `orderIndex` → `id` in lexicographic order as the secondary key. No reliance on `Object.keys`, only Set/Map insertion order is trusted | core |
| Text measurement variance (OS/browser font rendering) | `createMetricMeasure` computes from **one bundled font (Pretendard Variable subset) + a pre-extracted glyph advance table** (`FontMetricsTable` JSON). `canvas.measureText` is forbidden on the layout path (the fallback `createDomMeasure` is for warning about glyphs missing from the metrics table) | layout / icons (font asset) |
| Floating-point drift | Pass C output is fixed with `Math.round(v*100)/100`. ELK results get the same rounding | layout |
| Randomness and time | Lint forbids `Math.random`/`Date.now` in core, layout and routing (`no-restricted-globals`) | WP0 lint config |
| Automatic EdgeId | Fixed derivation rule (§1.1): same document, same ids | core |
| Preventing ELK coordinates from changing between sessions | "**Bake coordinates**" UX: when the user approves the ELK placement, write the positions of the `autoPositioned` nodes back into the document with `node.set`, so they are fully fixed afterwards. Output is deterministic with the options above even without baking, but baking is recommended to remove rearrangement jitter on partial edits (prompt on save) | studio |

Golden test shape: `fixtures/*.af.yaml` → `computeLayout` (metric measure, fixed seed) → `LayoutResult` JSON snapshot → `routeAll` → `EdgePath` JSON snapshot → `renderSvg` → SVG string snapshot. It must be identical on CI (linux) and locally (win/mac), and the metrics table decision above is what makes that possible.

---

## 5. Test strategy

| Package | Framework | Kinds of tests |
|--------|-----------|-------------|
| core | vitest | table tests of valid/invalid schema fixtures, resolve (parent, depth, variant merge), applyOps↔inverse property (`apply(inverse(apply(doc,ops)))==doc`, fast-check) |
| io | vitest | **roundtrip golden**: YAML with comments and anchors → parse → `applyToSource(no-op and each op)` → toText, string checks that comments are preserved. property: arbitrary doc → createSource → parse → deepEqual. migrate version table tests |
| layout | vitest | row/col/grid golden JSON, property invariants (child rect inside its parent, grid cells do not overlap, gap respected), ELK adapter unit-tests only the graph conversion with a **stub ELK** + 3 real elkjs integration goldens |
| routing | vitest | geometry units for intersection and sideOf (prototype cases ported), golden EdgePath, property (path start and end lie on the rect border, segments are orthogonal), incremental cache = full recompute equivalence property |
| icons | vitest | manifest generation script snapshot, resolveIcon table tests |
| react | vitest + @testing-library/react (jsdom) | `toReactFlow` pure mapping snapshots, `computeViewState` table tests, unit tests for intent emission (the RF canvas itself is covered by E2E) |
| export | vitest | renderSvg golden (string), verify sourceText is embedded in standalone HTML |
| studio | vitest | commandBus (dispatch→state of each store), undo/redo, table tests for sync merge branches (FSAA is an in-memory fake) |
| Integration | Playwright | the scenarios below |

**What testkit provides**: `arbDoc()` (fast-check arbitrary: generator of recursive documents with depth≤4 and nodes≤60), representative fixtures (including `platform.af.yaml`, the prototype's platform operations network diagram ported to `.af.yaml`), and the golden update script `pnpm golden:update`.

**E2E scenarios (Playwright, FSAA via a launch flag + temporary directory)**
1. Open a file → render → check node and edge counts
2. Drag a node → save → on reopening the file the coordinates are applied + **existing comments unchanged**
3. An external process edits the YAML (adds a node) → reflected on the canvas within 700ms, selection kept
4. External change while dirty → rebase banner → confirm both changes coexist
5. Collapse a container → edges to inner nodes reattach to the container → expand restores them
6. View filters (kind/tag) in both dim and hide modes
7. Alignment tools (align left, distribute horizontally) → undo → redo
8. Open a file with 5 added nodes without coordinates → ELK placement → bake → position written to the file
9. SVG/PNG/standalone HTML export → open the standalone file and check rendering and view switching
10. Open the 500-node/800-edge fixture → load <300ms (performance smoke, §7), measure pan and zoom frame drops

---

## 6. Work package (WP) breakdown: 5 to 8 parallel agents

Dependency graph: `WP0 → {WP1..WP5, WP7} in parallel → WP6 (integration) → WP8`. WP1–WP5 and WP7 **do not overlap in file ownership**, so they can proceed in parallel without conflicts.

| WP | Name | Scope (owned files) | Deliverables | Depends on | Definition of done (DoD) |
|----|------|-----------------|--------|------|----------------|
| **WP0** | Fix the contract | The whole repo scaffold: pnpm-workspace, tsconfig project references, each package's `src/types.ts` and `src/index.ts` (signatures + `throw new Error('WP_n')` stubs), `ARCHDOC_SCHEMA` draft, 5 testkit fixtures, lint boundary rules, CI workflow | An empty monorepo that compiles + the finalized `.d.ts` of the interfaces in §1 of this document | — | `pnpm -r build && pnpm -r test` (stub tests) green. **Any later change to types.ts requires the PR label `contract-change` + notice to all WPs** |
| **WP1** | core | `packages/core/src/**` (the implementation, excluding types.ts) | validate/resolve/applyOps + diagnostic code table | WP0 | All core tests in §5 green, resolve succeeds on the 5 fixtures |
| **WP2** | io | `packages/io/src/**` | parse/applyToSource/toText/migrate/locate | WP0 (shares only the contract with WP1) | roundtrip goldens + properties green. **10 comment preservation golden cases** |
| **WP3** | layout | `packages/layout/src/**` | 3-pass layout, ELK adapter, alignment tools, metric measure | WP0 | goldens and properties green. Goldens for the `platform` fixture (with coordinates) and its coordinate-free version (ELK) |
| **WP4** | routing | `packages/routing/src/**` | routeAll/routeOne/cache/fanOffsets | WP0 | goldens, properties and cache equivalence green |
| **WP5** | react + icons | `packages/react/src/**`, `packages/icons/**` | ArchflowCanvas, node/edge components, toReactFlow, computeViewState, icon migration | WP0 | jsdom tests green + visual check of platform in Storybook (or a fixture page). **RenderFrame uses testkit's precomputed JSON, so WP3/4 need not be finished** |
| **WP6** | studio integration | `apps/studio/**` | 6 stores, commandBus, FSAA, watching and merge, undo, alignment UI, diagnostics panel, bake UX | WP1~WP5 | E2E 1–8 green |
| **WP7** | export + viewer | `packages/export/src/**`, `apps/viewer/**` | renderSvg/renderPng/standalone, viewer bundle | WP0 (renderSvg goldens use JSON fixtures produced by WP3/4) | SVG goldens green, E2E 9 green |
| **WP8** | Performance and polish | cross-cutting (PRs to each owner after profiling) | 500/800 fixture, frame budget measurement report, bottleneck patches | WP6, WP7 | E2E 10 green (§7 budgets met) |

**Parallelization devices**
- All data exchange between WPs goes through **testkit's precomputed JSON fixtures**. Example: WP5 consumes `fixtures/platform.layout.json` instead of WP3's real implementation → when WP3 is finished the golden updates this file, and WP5 needs no change.
- If an interface change is needed, that WP first changes only types.ts in a `contract-change` PR → everyone resumes after the merge. types.ts is owned by WP0, so there are no code conflicts.
- Example assignment for 6 people: WP1, WP2, WP3, WP4, WP5, (WP7). The 2 fastest join WP6.

---

## 7. Performance budget (500 nodes · 800 edges)

| Budget | Target | Design decision |
|------|------|-----------|
| Pan and zoom at 60fps | <16ms per frame, 0 React commits during pan and zoom | Pan and zoom only change the RF viewport transform. `RenderFrame` is unchanged, so node and edge components do not rerender. Every component is `memo` + props are primitives or immutable references only |
| File reload <300ms | parse+validate+resolve <50ms, layout <120ms, routing <60ms, RF commit <70ms | parse runs on the main thread (yaml with 500 nodes ≈ a few ms). **ELK runs in a Web Worker** (elkjs worker mode), but when every node has coordinates the worker round trip is skipped via `computeLayoutSync`. Everything is skipped when `docHash` is the same |
| Drag response | Per frame recompute only 1 moved node + its attached edges | `createRoutingCache` uses a rect version counter to reuse edges whose endpoints did not change (average degree per node ~3 → 3 to 5 edges recomputed per frame). A free parent bbox is recomputed only along that ancestor chain |
| RF object stability | New objects only for changed nodes | `toReactFlow` shares structure per revision: it caches the previous array and returns the same reference for ids with the same rect/viewState (RF skips rerenders by reference identity) |
| Large scene rendering | Skip offscreen | Enable RF `onlyRenderVisibleElements` + leaf card internals are simple DOM (minimal nested flex). Icons use `<img loading=lazy>` |
| undo/memory | Stack capped at 200 entries | Stored per op (on the order of 2 coordinate numbers), a text checkpoint every 20 |
| View filter switch | <50ms | dim/hide re-derives only `ViewState` without recomputing layout (in v1 hide is also CSS visibility: a fixed layout is cognitively better too) |

Instrumentation: a `performance.mark` based pipeline timer in studio (development builds only), used by WP8 for its report.

---

## 8. Build and deployment

| Item | Decision |
|------|------|
| Package build | Each package uses tsup (ESM + d.ts). Apps use Vite. TS project references give incremental workspace builds |
| studio deployment | `vite build` → static output. Relative path `base: './'`: deploy by copying the folder to any static server or file share on the internal network. CI publishes `main` to GitHub Pages (<https://jeongmin.github.io/archflow/>) |
| Icon packs | At studio build time, copy `@archflow/icons/assets` to `public/icons/` + manifest JSON. **Not put into the JS bundle** (adding a pack needs no rebuild, the browser cache is used). Only on export are the used icons fetched → inlined as data URIs |
| viewer bundle | Build `apps/viewer` as a **separate Vite library build (single IIFE, inline CSS)** → studio embeds it as a string with a `?raw` import → `renderStandaloneHtml` reuses it. self-contained HTML = viewer IIFE + YAML source + inline icons + subset font (base64 woff2). 0 external requests |
| Fonts | Ship the Pretendard subset woff2 + metrics table JSON in the icons package (the physical basis of the determinism in §4) |
| CI | ① lint (including boundary rules) ② `pnpm -r build` ③ `pnpm -r test` (including goldens) ④ Playwright E2E ⑤ upload artifacts when a golden diff occurs |
| Versions | Pinned to `workspace:*` inside the workspace, nothing published externally: changesets omitted (introduce it when the MCP package is published in Phase 2) |

---

## Appendix A. Diagnostic codes (excerpt, completed by WP1)

| Code | Meaning |
|------|------|
| AF001 | Schema violation (includes the ajv path) |
| AF010 | Duplicate NodeId / AF011 duplicate EdgeId |
| AF012 | Edge endpoint does not exist |
| AF013 | variant `extends` cycle |
| AF014 | `layout` set but there are no children (warning) |
| AF015 | Edge to itself or between ancestor and descendant (warning) |
| AFY01~ | YAML syntax errors (io) |

## Appendix B. YAML example (contract smoke fixture `minimal.af.yaml`)

```yaml
version: 1
kinds:
  auth: { color: "#c0392b", dash: "6 5", label: "Session auth" }
nodes:
  - id: ec2_ai3
    label: "App server (EC2)"
    variant: zone
    layout: { mode: row, gap: 24, padding: 20 }   # auto placement, only the order is managed
    children:
      - { id: nginx, icon: si/nginx, label: nginx, sublabel: Reverse proxy }
      - { id: portal, icon: si/docker, label: signin, endpoint: /auth/session }
  - id: encoder                        # no position → ELK does the initial placement
    icon: si/docker
    label: encoder
    sublabel: Encoder (FFmpeg)
edges:
  - { from: encoder, to: portal, kind: auth }
views:
  - { id: auth, label: Auth, include: { kinds: [auth] }, mode: dim }
```

---

**Summary: three commandments for implementing agents**
1. Every edit uses only the `DocPatchOp` → `applyOps` (model) + `applyToSource` (AST) path. Never reserialize the whole model to YAML.
2. No DOM, randomness, time or `measureText` in core/io/layout/routing. Measurement goes through the injected `MeasureContext`, and order is document order.
3. The contract between packages (`types.ts`) is owned by WP0 and changes only through a `contract-change` PR.
