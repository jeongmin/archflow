# archflow render/export pipeline: detailed design

> Design inputs: the `Services/archflow` Phase 0 prototype (`src/data.ts`, `src/FloatingEdge.tsx`, `src/App.tsx`), the box model proposal, settled decisions 1–4.
> Scope: the "YAML → HTML render → export to various formats" pipeline. No implementation: a design centered on contracts (interfaces) detailed enough for parallel implementation.

---

## 0. Overall design summary (TL;DR)

- **Recommended architecture**: drop RF DOM serialization (option B), keep an **intermediate representation "Scene IR" with all layout resolved** in the core, and adopt **option A+**, where **(a) the React Flow adapter (editor)** and **(b) a pure SVG string renderer (export)** consume the same Scene. The risk of visual mismatch between the two renderers is removed structurally by the principle "leave no logic in the renderers (measurement, placement, routing and style resolution all belong to the compiler)".
- Every export format (SVG/PNG/standalone HTML/PDF/clipboard) is **derived from the single SVG renderer**. PNG = a rasterized SVG, standalone HTML = a viewer bundling the SVG renderer + a mini compiler, PDF = print-mode HTML.
- Partial export, view-state export and applying collapse are not separate features at export time but **parameters of the compile input (ViewState)**. Because the editor screen and the export result are outputs of the same function, WYSIWYG comes for free.
- Quality is guaranteed in three layers: **Scene JSON snapshot (fast) → SVG string snapshot (deterministic) → Playwright pixel golden (final)**.

---

## 1. Render architecture: the relation between the editor and the export renderer

### 1.1 Comparison of two options

| Criterion | **Option A: domain model → RF view / pure SVG renderer generated separately** | **Option B: RF DOM serialization** (html-to-image, dom-to-svg, etc.) |
|---|---|---|
| WYSIWYG | 2 renderers → mismatch risk **(but solvable with the Scene IR of 1.3)** | Captures the screen as is: 100% match |
| Initial implementation cost | High (a separate SVG renderer) | Low (one library line) |
| SVG quality | Pure SVG (`<text>`, `<path>`, `<use>`): renders anywhere, Office/Illustrator/Confluence/browsers | `<foreignObject>`+HTML leftovers: **mostly broken in non-browser viewers**, no text selection or search |
| PNG quality | SVG→canvas, any scale, easy font/CORS control | Chronic html-to-image issues: missing web fonts, external image CORS, scroll/transform offsets, RF viewport transform correction needed |
| headless / CLI export | **Possible** (the SVG renderer needs no DOM → runs in Node and CI) | Nearly impossible (a real browser is required) |
| standalone HTML | Reuses the SVG renderer as the viewer runtime: no React, small | Needs the whole React+RF bundle embedded (hundreds of KB to MB), or only a static snapshot |
| Determinism (golden tests) | High: string serialization is controllable | Low: depends on browser/OS/font rendering |
| File size | Small (symbol deduplication, text stays text) | Large (inline style explosion, base64 raster) |
| React 19+RF12 measurement issue | **Can be avoided** (1.3 below: the compiler fixes node sizes and injects them) | Exposed as is |

### 1.2 Recommendation: option A+ (centered on Scene IR)

The only real risk of option A is "the two renderers draw slightly differently". It comes from each renderer **running its own measurement, placement and routing logic**. Therefore:

> **Principle: renderers do not compute.** Text wrapping, node size, child placement, collapsing, bbox, edge paths (path d) and even the final color, width and dash are all fixed by the **Scene Compiler (core, pure TS, no DOM dependency)**. The RF adapter and the SVG renderer only "draw" the Scene.

Side effects:

1. **Solves the React 19 + RF12 ResizeObserver issue**, the reason the current prototype removed StrictMode. Injecting `width`/`height` explicitly into nodes skips RF's measurement path altogether.
2. The intersection + `getSmoothStepPath` logic of `FloatingEdge.tsx` is already a pure function. `getSmoothStepPath` can be imported from **`@xyflow/system`** (RF's framework-independent core package), so moving this logic into `core/route` makes RF edges and SVG edges use **literally the same path d**.
3. 90% of golden tests can be replaced by Scene JSON comparison without pixel comparison (§9).

### 1.3 The whole pipeline flow

```
                    ┌────────────────────── Editor (browser) ──────────────────────┐
YAML file ──parse──▶ Document (normalized model) ──┐
   ▲   (yaml→JSON,                        │
   │    JSON Schema validation)           ▼
   │                              layout(document)          ← async: ELK (nodes without coords only)
File System                                │                   results are back-written to Document
Access API /                               ▼
file watching      ViewState ──▶  compile(document, viewState, theme, measure) ──▶ Scene IR
(hot reload)       (view, collapse,        (sync, pure function)
                   selection, focus)              │
                                    ┌─────────────┴──────────────┐
                                    ▼                            ▼
                          render/rf (adapter)             render/svg (string)
                          RF nodes/edges                  <svg>…</svg>
                          = editor canvas                        │
                                              ┌────────┬────────┼──────────┬───────────┐
                                              ▼        ▼        ▼          ▼           ▼
                                            .svg      .png   standalone  PDF(print)  clipboard
                                                    (canvas)   .html
```

- Why `layout()` and `compile()` are separate: ELK is async (elkjs web worker) and expensive. For a document that has all coordinates (the usual case) `layout()` is a no-op, and `compile()` is sync, so it can recompile on every frame even during a drag (target: 500 nodes < 5ms).
- `measure` is an **injected text measurement function**: browser = `CanvasRenderingContext2D.measureText`, Node/CI = a precomputed font metrics table (§9.3). This single injection makes the whole core DOM-independent.

---

## 2. Module/layer structure (units of parallel work)

```
src/
  core/
    model/        # schema, types, YAML parser, validation, normalization   [deps: none]
    theme/        # design tokens, theme resolution                          [deps: none]
    icons/        # icon registry, inlining, sanitize                        [deps: model]
    layout/       # row/column/grid/free, collapse, bbox, ELK                [deps: model]
    route/        # edge routing (intersection+smoothstep, @xyflow/system)   [deps: model]
    scene/        # Scene IR types + compile()                  [deps: model, theme, layout, route]
  render/
    svg/          # Scene → SVG string (no DOM needed)          [deps: core/scene, core/icons]
    rf/           # Scene → React Flow props (editor only)      [deps: core/scene, @xyflow/react]
  export/
    svg.ts png.ts html.ts pdf.ts clipboard.ts                 [deps: render/svg]
    viewer/       # standalone HTML viewer runtime (separate build target) [deps: core/*, render/svg]
  app/            # SPA: editor UI, open/save files, export dialog         [deps: everything]
  test/
    fixtures/     # *.af.yaml corpus
    golden/       # scene snapshots · svg snapshots · pixel goldens
```

**Parallel work assignment and dependency order** (once the contract, the interfaces of §3–§8, is merged first, everything after is parallel):

| Workstream | Scope | Prerequisite | Test method |
|---|---|---|---|
| W1 | `core/model` + JSON Schema | none | Unit tests with valid/invalid schema fixtures |
| W2 | `core/layout` + ELK adapter | model types | input Document → coordinate snapshot |
| W3 | `core/route` | model types | 2 rects → path d snapshot |
| W4 | `core/theme` + `core/icons` | none / model | Unit tests for token resolution and sanitize |
| W5 | `core/scene` (compile) | W1–W4 interfaces | Scene JSON snapshot (§9.1) |
| W6 | `render/svg` | Scene types (can start early with a mock Scene) | SVG string snapshot |
| W7 | `render/rf` + editor integration | Scene types | Playwright parity test (§9.4) |
| W8 | `export/*` + viewer | W6 | pixel goldens |

**Core enforcement rule** (enforced by CI lint): no references to `window`, `document` or `navigator` in `core/` and `render/svg` (oxlint `no-restricted-globals`). This rule is what holds up headless export and ease of testing entirely.

---

## 3. Scene IR specification (the single contract for every renderer and export)

```ts
// core/scene/types.ts
export interface Scene {
  /** Whole content bbox + padding. Used as is for viewBox */
  size: { w: number; h: number };
  theme: ResolvedTheme;                 // §8: tokens already resolved
  nodes: SceneNode[];                   // sorted by z-order (parents have a lower index than children)
  edges: SceneEdge[];
  legend?: SceneLegend;                 // kinds of the visible lines, placed by compile (§4.1)
  meta: {
    docHash: string;                    // hash of the Document's normalized JSON, used as cache key
    viewId: string;
    collapsed: string[];
    title?: string;
    attributions: string[];             // icon pack license notices (§7.4)
  };
}

export interface SceneNode {
  id: string;
  kind: "leaf" | "container";
  rect: Rect;                           // absolute (not parent-relative), key to simple renderers
  parentId?: string;                    // for parentId mapping in the RF adapter
  depth: number;
  style: ResolvedNodeStyle;             // final values of fill/stroke/radius/strokeWidth…
  icon?: { ref: IconRef; rect: Rect };  // position and size fixed
  texts: PlacedText[];                  // label/sublabel/endpoint/header: wrap, alignment, font fixed
  badges: PlacedBadge[];                // includes the collapse "+N" badge
  state: { dimmed: boolean; collapsed: boolean; hidden: boolean };
}

export interface SceneEdge {
  id: string;                           // stable ID `${from}->${to}:${kind}`
  from: string; to: string;             // actual endpoints after collapse remapping
  kind: string;
  path: string;                         // SVG path d, routing fixed (shared by RF and SVG)
  arrow: { pos: Point; angle: number }; // marker computed separately (avoids SVG marker-end issues)
  label?: PlacedText;
  style: ResolvedEdgeStyle;             // color, width, dash, markerShape
  state: { dimmed: boolean; hidden: boolean };
}

export interface PlacedText {
  lines: string[];                      // line breaks are fixed by measure at compile time
  x: number; y: number;                 // relative to the baseline of the first line
  font: { family: string; size: number; weight: number; lineHeight: number };
  anchor: "start" | "middle" | "end";
  color: string;
  role: "label" | "sublabel" | "endpoint" | "header" | "badge" | "edgeLabel";
}
```

Compiler signature:

```ts
// core/scene/compile.ts
export interface ViewState {
  viewId: string;                       // view filter (kinds/tags matching)
  collapsed: string[];                  // ids of collapsed containers
  hidden: string[];                     // explicitly hidden
  focus?: string;                       // focus node (dim everything but connected nodes)
  dimmedMode: "dim" | "hide";           // how elements that fail the filter are handled (§6)
  scope?: { nodeIds: string[] };        // scope of a partial export (§6)
}
export interface CompileOptions {
  theme: ThemeName | ThemeTokensOverride;
  measure: TextMeasurer;                // injected (§1.3)
  padding?: number;                     // outer margin of the scene, default 24
}
export function compile(doc: Document, view: ViewState, opts: CompileOptions): Scene;

// core/layout/elk.ts: called only when some node has no coordinates
export async function autoLayout(doc: Document, opts?: ElkOptions): Promise<Document>; // back-writes coords
```

**collapse semantics** (inside compile, `core/layout/collapse.ts`):
1. A collapsed container is replaced by a leaf-sized box of header height + icon, with a `+N` badge attached.
2. Inner child nodes are `hidden`; for edges between inside and outside, the endpoint is remapped to **the nearest visible ancestor**.
3. If (from,to,kind) is duplicated after remapping, merge into one and show `×n` on the edge label.

---

## 4. Design per export format

Common entry point:

```ts
// export/types.ts
export interface ExportRequest {
  format: "svg" | "png" | "html" | "pdf-print" | "clipboard-png" | "clipboard-svg";
  view: ViewState;                      // §6: partial export, views and collapse all go here
  theme: ThemeName;                     // light | dark | print
  svg?:  { embedFont: "none" | "woff2-full" | "woff2-subset"; attribution: boolean };
  png?:  { scale: 1|2|3|4 | number; background: "transparent" | "theme"; maxPixels?: number };
  html?: { title?: string; initialHash?: string; embedFont?: boolean };
  pdf?:  { page: "A4" | "A3" | "auto"; orientation: "landscape" | "portrait"; margin: number };
}
export async function runExport(doc: Document, req: ExportRequest): Promise<Blob | string>;
```

### 4.1 SVG (`export/svg.ts` + `render/svg`)

Rendering rules:

| Item | Design | Rationale |
|---|---|---|
| Root | `<svg xmlns viewBox="0 0 w h" width height>`, width/height in CSS px | viewer compatibility |
| Structure | `<defs>` (symbol, marker) → `<g class="af-nodes">` → `<g class="af-edges">` → `<g class="af-legend">` → attribution | fixed z-order, stable diffs |
| Nodes | `<rect>`+`<use href="#af-ic-…">`+`<text><tspan>`, **foreignObject absolutely forbidden** | renders in Office/AI/Confluence |
| Text | line breaks come straight from the Scene's `lines[]` as `<tspan x dy>`, no word-wrap in the renderer | determinism |
| Icons | only the ones used, `<symbol id="af-ic-{pack}-{id}">` once + `<use>` | deduplication, size |
| Edge dim | `opacity` attribute (not a CSS class: minimize CSS dependence in static SVG) | viewer compatibility |
| Markers | `<marker>` defs per kind. But against marker rendering bugs in Office products, **an option to draw the path directly from the `arrow` field** (`compatMode`) | the reason the §3 arrow field exists |

**Edge look** (the canvas draws the same; shared numbers are in `@archflow/core`):

| Part | Drawing |
|---|---|
| Line | round joins and caps, width from the kind (default 1.75) |
| Line end | at a marker the stroke stops short of the tip, far enough back that its round cap fits inside the head (`trimEdgePath`, from the marker shape and the drawn width). Markers and the flow overlay keep the full path; a dashed line trimmed at its start gets a `stroke-dashoffset` so its dashes do not move |
| `arrow` marker | filled triangle, 10.5 long, 4.8 half-width, with a 1px same-color outline and round joins (`EDGE_ARROW`). The size does not follow the line width. `triangle`, `diamond` and `circle` are filled without an outline |
| Label | white tag with fully rounded ends on `edgeLabelRect`, a 1px outline of the line color mixed 30% into white, text in weight 500 of the line color mixed 72% with `#0f172a` |

**Legend.** Compile places it (`Scene.legend`) and both renderers only draw it, so the canvas, SVG, PNG
and HTML viewer agree. It is one row without a frame under the picture, aligned with its left edge,
wrapping to more rows when wider than the picture: for each kind a 36px line with the color, dash, width
and arrowheads of the kind (dark mode converted, never animated), then its label one size under
`theme.fontSize`. `Scene.bounds` contains it; nodes and edges do not move for it, and diagnostics ignore
it. Label widths are the estimate of `estimateTextWidth` with a fifth added, so that a label is not cut.
On the canvas it is a node that takes no input, which is what puts it into fit view. When it is drawn:
[[01-schema]] §1.1.

The tag colors are written as literal hex (`edgeLabelColors`), because rasterizers cannot resolve `color-mix()`. A line color it cannot parse (anything but hex and `rgb()`/`rgba()`) keeps the line as written and takes the tag of the default line color.

**Font strategy** (3 levels, `svg.embedFont`):

| Mode | Content | Size | Default |
|---|---|---|---|
| `none` | only the stack `font-family: "Pretendard Variable", Pretendard, -apple-system, "Malgun Gothic", sans-serif` | +0 | v1 default |
| `woff2-full` | the whole font embedded with `<style>@font-face{src:url(data:font/woff2;base64,…)}</style>` | +300KB–1.2MB (Hangul) | option |
| `woff2-subset` | a subset of only the glyphs that appear in the document (harfbuzzjs) | +20–80KB | **Phase 2**: ultimately required because it is a Hangul font; out of v1 scope because of the weight of the subsetter |

Converting text to outlines (paths) is **not recommended**: no search or editing, and size explodes for Hangul documents. Left only as a PDF option.

**Deterministic serialization rules** (a premise of golden tests, `render/svg/serialize.ts`):
- Coordinates and dimensions are rounded to a fixed 2 decimal places.
- Attributes sorted alphabetically, with our own string builder (no DOM `outerHTML`: it differs per browser).
- ids are content-based (`af-ic-aws-rds`), no random values or timestamps. `meta.generatedAt` appears only as a comment and is stripped in golden comparison.

**Motion (flow overlay)**: `SvgOptions.motion`, **default `false`**. With it on, each drawn edge with `SceneEdge.flows` gets one extra `<path class="af-flow">` right after its line and before the markers and label, and the file gets one `<style>` with the animation, only if at least one drawn edge flows. With nothing flowing, or `motion` off, the output is identical to a static export. The overlay carries `opacity="0"` and only the running keyframes raise it, so print, `prefers-reduced-motion: reduce` and viewers without CSS animation show the plain line.

| Call site | `motion` |
|---|---|
| Studio SVG and HTML export | `true` |
| CLI `export --svg`, `export --html`, SVG to stdout | `true`; `false` with `--no-motion` |
| `toPng` (browser canvas) | `false`, whatever the caller passes |
| CLI `export --png`, `check --png`, MCP `diagram_render` | `false` |

`toStandaloneHtml` passes `motion` on to `toSvg`.

> [!note] Implementation status (2027-01-01): dark mode
> The Scene carries final colors, and the renderer adds its own from `paletteFor(scene.theme.mode)`: label tags, shadows,
> icon placeholders, badge text and the controls of the HTML viewer. Dark mode also draws a sheen (one `linearGradient`,
> laid over opaque leaf boxes in their own shape) and a halo under the highlight ring: plain SVG, no CSS filters, so that
> browsers and resvg agree. `--theme light|dark` of `export` and `check`, and `theme` of the MCP `diagram_render`, apply
> `withThemeMode` between validation and resolution. The headless PNG stands on the theme background.
> `export --theme both` renders once per mode: each output path gets the light file and `-dark` before its last
> extension the dark one, the same bytes as two runs, and `--png` or `--svg` also prints a `<picture>` element.

> [!note] Implementation status (2027-01-02): the view of a headless render
> Without a view, `export`, `check --png` and the MCP `diagram_render` draw the view with `default: true`, like the
> editor on opening the document, and say so; without such a view they draw everything, and `all` always does.
> `check`, `diagram_render` and the MCP write tools diagnose and count the whole document unless a view is named: a
> view with `others: hide` or `collapse` leaves out parts that can have defects.

### 4.2 PNG (`export/png.ts`)

**PNG is always static.** A raster cannot move, and dots frozen into it would read as a different line style.

```
SVG string → Blob(image/svg+xml) → load as <img> → OffscreenCanvas (apply scale) → toBlob(png)
```

- **Scale**: 1x/2x (default)/3x/4x + arbitrary. Actual pixels = `scene.size × scale`.
- **Limit guard**: check browser canvas limits (Chrome ~16384px per side, Safari total area limit) → if exceeded, lower the scale automatically + UI warning. `png.maxPixels` defaults to `4096×4096×4`.
- **Fonts**: even without embedding, it is drawn in the same browser, so it matches the screen. But wait for `document.fonts.ready` before drawing (prevents a web font load race).
- **No CORS trouble**: icons and fonts are already inline in the SVG, so tainted canvas issues are ruled out at the source, a decisive advantage over option B.
- Background: `transparent` by default; with `theme`, the canvas is pre-filled with `theme.canvas.bg`.

### 4.3 Standalone HTML (`export/html.ts` + `export/viewer/`)

**Goal**: a single `.html` file. When opened, (1) view filter tabs (2) pan/zoom (3) container collapse toggle (4) theme toggle work. 0 external requests.

**Structural decision: a bundle of pre-rendered SVGs vs an embedded viewer runtime:**

| | Option ①: pre-render an SVG per view×collapse combination + CSS toggle | Option ②: embed Document JSON + a mini viewer runtime |
|---|---|---|
| Interaction | view switching only; collapse explodes combinatorially (2^containers) | views, collapse, focus and theme, all of them |
| Size | 8 views × 100KB SVG = 800KB+ | fixed runtime cost + JSON (budget below) |
| Implementation | simple | little extra code because core is reused |
| **Choice** | fallback option (`html.static: true`) | **default** |

The core of option ②: **viewer runtime = a rebundle of `core/model (JSON only) + core/scene + core/layout (collapse only) + core/route + core/theme + render/svg`. No React, React Flow, YAML parser or ELK.**
- Rationale for excluding ELK: at export time the `autoLayout()` result coordinates are already baked into the Document (frozen layout), so the viewer needs no auto layout.
- Pan/zoom: without a library, wheel (zoom to cursor) + pointer drag, updating a `<g transform>` at the SVG root, about 60 lines. Manipulating `viewBox` is not used (text hinting jitter).

**File template:**

```html
<!doctype html><html><head><meta charset="utf-8"><title>{{title}}</title>
<style>/* viewer.css inline (~6KB) + theme token CSS variables */</style></head>
<body>
<div id="af-toolbar"></div><div id="af-stage"></div>
<script type="application/json" id="af-doc">{{documentJson}}</script>
<script type="application/json" id="af-state">{{initialViewState}}</script>
<script>/* viewer.js inline (min) */</script>
</body></html>
```

**Security rules**: when inserting `documentJson`, escape `</script>` → `<\/script>` and `<!--` → `<\!--`. The viewer inserts label text only with `createElementNS`+`textContent` (no innerHTML), on the premise that the YAML source may be untrusted input.

**Size budget** (a typical document with 50 nodes, 20 icons, 8 views):

| Part | Budget (min, uncompressed: a single file has no gzip) |
|---|---|
| viewer.js (compiler+SVG render+pan/zoom+toolbar) | ≤ 120KB (target 80KB) |
| viewer.css + tokens | ≤ 8KB |
| Document JSON | ~200B per node → ~15KB |
| Icons (used ones inlined, after sanitize+svgo) | 1–5KB each → ~60KB |
| Fonts | 0 (not embedded by default, `html.embedFont` option) |
| **Total** | **target ~250KB / warning at 500KB / hard limit 2MB (when exceeded, the export dialog shows the culprit items)** |

Add a viewer.js bundle size check to CI (for example fail above 120KB) so the budget becomes a contract.

### 4.4 PDF / print (`export/pdf.ts`)

**v1 = via browser printing** (no separate PDF library):

1. Generate a **print mode** variant of the standalone HTML in a hidden iframe: toolbar removed, `print` theme forced (§8.3), `@page { size: A4 landscape; margin: 10mm }`.
2. Compute the scale that fits the scene bbox inside the paper and set the SVG width/height (vector, so scaling is lossless).
3. `iframe.contentWindow.print()` → the user picks "Save as PDF".

Rationale: generating directly with pdf-lib/svg2pdf.js is painful for **Hangul font embedding, subsetting and complex SVG support** alike, and the result quality is below the browser print engine. Programmatic PDF (automated batches) is better solved in Phase 2 with a Playwright `page.pdf()` CLI, which gives exactly the same render result.

Multi-page tiling (splitting a large diagram over several A4 pages + crop marks) is Phase 2. v1 only fits a single page + warns "A3 recommended if it gets too small".

### 4.5 Clipboard (`export/clipboard.ts`)

| Action | Implementation | Notes |
|---|---|---|
| **Copy image** (default button, shortcut `Ctrl+Shift+C`) | PNG 2x Blob → `navigator.clipboard.write([new ClipboardItem({"image/png": blob})])` | pasting into PPT, Slack, Notion, team wikis: best compatibility |
| Copy SVG code | `writeText` the SVG string as `text/plain` | `image/svg+xml` ClipboardItem is limited to Chrome 124+ and poorly supported by receivers → use text |
| Failure fallback | on permission denial or lack of support, fall back to download automatically + toast | for old Safari versions |

---

## 5. Embedding

### 5.1 URL hash state encoding (shared spec for standalone HTML, editor and iframe)

querystring syntax after `#`. **Only read-only view state** is encoded (document content is never put in the URL).

| Key | Value | Example | Meaning |
|---|---|---|---|
| `view` | view id | `#view=auth` | view filter |
| `collapsed` | comma list | `collapsed=ec2,captions` | collapsed containers |
| `hidden` | comma list | `hidden=gitlab1` | hidden |
| `focus` | node id | `focus=encoder` | focus (dim all but neighbors) + auto zoom |
| `theme` | `light\|dark\|print\|auto` | `theme=dark` | theme |
| `z` | `fit` or `x,y,scale` | `z=fit` / `z=120,80,1.5` | camera |
| `dim` | `dim\|hide` | `dim=hide` | handling of elements that fail the filter |

- The parser/serializer lives in `core/model/urlstate.ts` and is shared by editor and viewer. Unknown keys are ignored (forward compatibility).
- The viewer reacts via a `hashchange` listener → **the parent page can control it without a reload just by changing the iframe's hash**. On user interaction the viewer also updates the hash in reverse (`history.replaceState`) → a button that copies the current state URL comes for free.

### 5.2 iframe embed

```html
<iframe src="https://intra/diagrams/ai-infra.html#view=auth&theme=auto"
        width="100%" height="600" loading="lazy" sandbox="allow-scripts"></iframe>
```

- standalone HTML makes no external requests, so `sandbox="allow-scripts"` alone is enough: it can be inserted as is into the HTML macro of a team wishlist (Confluence etc.).
- With `theme=auto`, `prefers-color-scheme` is matched inside the iframe.
- Phase 2: `postMessage` API, the `{type:"af:set", state:{view:"auth"}}` / `{type:"af:ready", views:[…]}` handshake. Only the spec is reserved; not implemented in v1.

### 5.3 Script embed (Phase 2, spec reserved)

```html
<script src="https://intra/archflow/embed.js" defer></script>
<div data-archflow-src="./ai-infra.af.yaml" data-archflow-state="view=auth"></div>
```

embed.js = viewer.js + YAML parser + fetch loader. It fetches the source YAML remotely, so CORS and CSP are documented as the host's responsibility. v1 scope only goes as far as making the viewer runtime embeddable (an IIFE that does not pollute globals, exporting a mount function).

---

## 6. Partial export

Partial export is not a separate code path but **`ViewState.scope` + the final crop step of the compile pipeline**.

```
order inside compile(doc, view):
  … view filter/dim → collapse → routing …
  → apply scope:
     (1) included set = scope.nodeIds + all their ancestor containers + (if a container is selected) all descendants
     (2) edges: keep only those with both ends in the included set
     (3) dimmedMode: "dim"  → keep elements failing the filter, dimmed (opacity 0.15–0.25)  [for talks: "the picture with this view on"]
                     "hide" → remove failing elements entirely                              [for docs: a clean partial diagram]
                              (edges are still routed as under "dim": 01-schema §5.2)
     (4) recompute bbox (visible elements only) + padding + move the whole coordinate origin (translate)
```

| Scenario | ExportRequest settings |
|---|---|
| PNG of only the selected canvas area | `view.scope.nodeIds = selected nodes`, `dimmedMode:"hide"` |
| The whole picture "with the auth view on" | `view.viewId:"auth"`, `dimmedMode:"dim"` (the rest stays dimmed: the same picture as the prototype view filter) |
| Deployment flow with the ec2 group collapsed | `view.viewId:"deploy"`, `collapsed:["ec2"]` |
| Partial diagram centered on a node | `view.focus:"encoder"` + `scope` = focus neighbors expanded automatically (the editor UI computes them and passes nodeIds) |

**Boundary edge rule**: edges with only one end in scope are excluded in v1. A "stub mode" (cut at the scope boundary, with an arrow + label naming the other node) is reserved for Phase 2: only the `SceneEdge.stub?: {label}` field is defined in Scene ahead of time.

Editor UX: the preview in the export dialog is itself the result of `compile(doc, requestedView)` → `render/svg`. The invariant **preview = output** is the point to check when reviewing this design.

---

## 7. Icon pipeline

### 7.1 Pack structure

```
icons/
  packs/
    aws/        pack.json  svg/{ec2,rds,lambda,…}.svg
    gcp/        …
    azure/      …
    k8s/        …
    simple/     pack.json  svg/{nginx,gitlab,docker,metabase,anthropic,…}.svg
    generic/    pack.json  svg/{user,server,db,queue,…}.svg   # made in-house, free license
    custom/     (user additions, managed by the app)
  index.json    # build output: search index
```

```jsonc
// packs/aws/pack.json
{
  "name": "aws", "title": "AWS Architecture Icons", "version": "2024.07",
  "license": {
    "spdx": null, "name": "AWS Architecture Icons Terms",
    "url": "https://aws.amazon.com/architecture/icons/",
    "attribution": "AWS Architecture Icons © Amazon Web Services, Inc.",
    "allowRecolor": false,          // ★ key flag, read by the theme pipeline
    "allowDerivative": false
  },
  "icons": [
    { "id": "rds", "title": "Amazon RDS", "keywords": ["database","postgres","mysql","rds"],
      "categories": ["database"], "file": "svg/rds.svg" }
  ]
}
```

### 7.2 Referencing, validation, inlining

- In YAML, `icon: aws/rds` (pack/id). The prototype's `/icons/aws/rds.svg` path style is normalized to `aws/rds` during migration.
- The schema leaves it a string (not an enum, so that a document does not break when an AI guesses a new icon), and at validation **an unregistered icon = warning + placeholder render** (gray hexagon + id text). Export keeps the placeholder too: a pipeline that does not fail.
- Inlining (`core/icons/inline.ts`): load → sanitize (svgo + remove `<script>`, event attributes and external href) → prefix internal ids with `af-ic-{pack}-{id}--` (avoid collisions) → normalize viewBox → cache as `<symbol>`. The editor may lazy-load with `<img src>` instead of `<use>`, but **export always inlines symbols**.

### 7.3 Recoloring and theme interaction

| `allowRecolor` | Light theme | Dark theme | print theme |
|---|---|---|---|
| `true` (simple/generic) | brand color by default, `currentColor` substitution allowed | tone correction allowed | black monochrome allowed |
| `false` (AWS etc.) | original as is | **original as is + a light background chip** (rounded rect) for contrast | original as is (assumes color printing) + only the background chip in black and white |

So that there is no code path at all that modifies recolor-forbidden icons, the recolor function checks `allowRecolor` and returns the original.

> [!note] Implementation status (2027-01-01)
> Only icons drawn in one dark ink get a dark mode variant, generated into the registry (`tooling/gen-icons.mjs`). AWS icons are PNGs with a
> plate of their own, so they need no chip and are never touched. The color conversion is described in 04-architecture §1.8.

### 7.4 License notices

- `Scene.meta.attributions` = the deduplicated `attribution` strings of the packs used.
- SVG export: a `<metadata>` element + a 6px gray caption at the bottom right (option `svg.attribution`, on by default when AWS is included).
- standalone HTML: a one-line footer. PNG: no metadata, a notice in the export dialog.

### 7.5 Search index and custom icons

- Build script `scripts/build-icon-index.ts`: the pack.json files → `index.json` `[{key:"aws/rds", title, keywords, pack}]`. The app searches by substring + weighting (title > keywords): no external fuzzy library needed.
- For AI agents: keep `index.json` alongside in the document repository (or an `archflow icons list` manual section) to support the workflow where an agent looks up the available icons and writes them into the YAML.
- 2 routes for custom additions: (a) drop an SVG on the app → sanitize → register in the `custom/` pack, (b) **embed in the document** `icons: { inline: { myicon: "<svg …>" } }`, consistent with the YAML-as-source-of-truth philosophy that a single file must be portable. Inline icons pass through the same sanitize.

---

## 8. Themes and tokens

### 8.1 Three layers of tokens

```
primitive  →  semantic                     →  variant presets
(gray.500,    canvas.bg, node.bg, node.border,   node.variant.service = { border: semantic.accent.blue, … }
 blue.600…)   text.primary, edge.kind.auth.color, node.variant.aws     = { … }
              edge.kind.auth.dash, dim.opacity …  edge.kind.proxy      = { color, dash, marker }
```

- Source: `core/theme/tokens/{light,dark,print}.json` (only the semantic layer is overridden per theme, primitives are shared).
- 2 consumption routes: (a) editor: a CSS variable generator (`tokensToCss()`) → `:root[data-theme]`, (b) compile: `resolveTheme()` → a `ResolvedTheme` object → **final values inlined** into the Scene. Static SVG does not use CSS variables (external viewer compatibility). Only the standalone HTML viewer exceptionally uses CSS variables so that toggling the theme swaps colors without recompiling: safe because dash and structure are identical.

### 8.2 Double encoding of kinds (safe for color blindness and black and white)

Promote color+dash of the current 7 kinds to formal tokens, and fix as a contract a dash system that **remains distinguishable without color**:

| kind | Color (light) | dash pattern | marker |
|---|---|---|---|
| access | teal | `solid` | triangle |
| proxy | gray | `solid` (width +0.5) | triangle |
| auth | red | `6 5` | triangle |
| data | blue | `2 3` (dot) | triangle |
| call | violet | `10 4` (long dash) | triangle |
| log | amber | `8 3 2 3` (dash-dot) | open-triangle |
| cicd | green | `4 4` | diamond |

- Pairs whose dash overlaps, such as proxy/access, are distinguished a third way by **width or marker shape**: "at least 2 of the channels color, dash, marker differ" is enforced by a test (token unit test: verify channel difference ≥ 2 for every pair of kinds).
- Custom kinds (user-defined) get palette+dash assigned in rotation and must pass the same validation.

### 8.3 print theme

- `canvas.bg=white`, remove node fills (borders only), fold all colors → 4 grayscale steps and **move the distinction to dash+width+marker**, dim is 40% gray instead of opacity, no shadows or gradients.
- PDF export applies it automatically (§4.4), and it can also be chosen for SVG/PNG.

---

## 9. Quality assurance: golden test strategy

### 9.1 Three-layer structure

| Layer | Target | Tool | Speed | Regressions caught |
|---|---|---|---|---|
| L1 | **Scene JSON snapshot** of the `compile()` output | vitest snapshot | ms | layout, collapse, routing, view filters, theme resolution: ~90% of regressions |
| L2 | **SVG string snapshot** of the `render/svg` output | vitest snapshot | ms | serialization, symbols, markers, text placement |
| L3 | **pixel golden**: results of SVG, standalone HTML and PNG export | Playwright + odiff (or pixelmatch) | seconds | font rendering, CSS, real browser differences |

Because L1 and L2 are deterministic (§4.1 serialization rules + measure injection), most PRs can be reviewed with text diffs and no pixel comparison. This is the main cost saving of the strategy.

### 9.2 Pixel golden (L3) details

- **Single-platform golden**: only Chromium in the CI Linux container is the reference, keeping per-OS font hinting differences out of the goldens. Local (Windows) runs use a relaxed threshold mode.
- **Fixed font**: bundle a pinned version of WOFF2 (for example a specific Pretendard 1.x release) into the test page and take screenshots after `document.fonts.ready`. System font fallback is forbidden.
- Threshold: 0.1% diff pixel ratio as antialiasing margin + perceptual color error. On failure upload the three `expected/actual/diff` images as CI artifacts.
- PNG export verification: since the export code uses the browser canvas, **run the real `export/png.ts` inside a Playwright page** and compare the resulting Blob with the golden (tests the conversion code itself).
- standalone HTML verification: load the exported file with Playwright `page.setContent()`, without `file://` or a local server → screenshot view tab clicks, collapse toggle and hash control.

### 9.3 measure for Node: font metrics table

- A build script extracts glyph advances of the fixed font (opentype.js; Hangul is mostly full-width fixed, so the table is small: individual ASCII + a single width for Hangul/Hanja + fallback average width) and produces `core/model/metrics/pretendard.json`.
- `createTableMeasurer(metrics)` is the measure implementation for CI and CLI. A contract test verifies that the error against browser canvas measurement is within ±1px (compare the two measurers over a string corpus).

### 9.4 Renderer parity test (the safety net of option A+)

Draw the same Scene with (a) `render/svg` and (b) `render/rf` mounted in Playwright, then:
- extract node rects and edge path d from the RF DOM and verify they numerically match the Scene values (tolerance 0.5px),
- screenshot pixel diff of the two results ≤ 1%.

As long as this test passes, the invariant "what you see in the editor = the export result" holds.

### 9.5 Fixture corpus (`test/fixtures/`)

| Fixture | What it verifies |
|---|---|
| `minimal.af.yaml` | 2 nodes + 1 edge: smoke |
| `platform.af.yaml` | port of the current prototype data: real-world regression reference |
| `long-labels-ko.af.yaml` | wrapping and measurement of long Hangul labels |
| `nested-3deep.af.yaml` | 3 levels of containers + mixed row/grid |
| `collapse-matrix.af.yaml` | collapse remapping, edge dedupe, `×n` |
| `all-kinds.af.yaml` | all 7 kinds + legend |
| `no-coords.af.yaml` | ELK auto layout (pinned ELK version + result coordinates snapshotted too) |
| `partial-export.af.yaml` | scope, dim/hide, boundary edges |
| each fixture × {light, dark, print} | themes |

Golden updates: a single command, `pnpm golden:update`, and a checklist item in the PR template to "attach diff images when goldens change".

---

## 10. Decision summary table

| # | Decision | Rationale | Rejected alternative |
|---|---|---|---|
| D1 | Centered on Scene IR, renderers have no logic | structurally removes mismatch between two renderers + headless export + avoids the RF measurement issue | RF DOM serialization (foreignObject, CORS, no headless) |
| D2 | Edge routing in `core/route`, reusing `@xyflow/system` | path identical to RF character for character | reimplementing routing ourselves |
| D3 | Every export = derived from the SVG renderer | single source of quality | independent renderer per format |
| D4 | standalone HTML = Document JSON + mini viewer (no React), ELK excluded thanks to frozen coordinates | size ~250KB, full interaction kept | pre-rendering view combinations (combinatorial explosion) |
| D5 | PDF v1 = print theme + browser printing | avoids Hangul font embedding hell, render matches | direct generation with pdf-lib/svg2pdf |
| D6 | Partial export = ViewState parameter (no separate path) | preview=output invariant | export-only filter code |
| D7 | Make the license a code contract through the icon `allowRecolor` flag | compliance with the AWS modification ban lives in types, not human memory | a caution note in documentation |
| D8 | kind = at least 2 differing channels among color+dash+marker (test enforced) | safe for color blindness and black-and-white printing | single color encoding |
| D9 | Three-layer goldens (Scene JSON → SVG string → pixels) | 90% of regressions as millisecond text diffs | full pixel comparison |
| D10 | Font subset embedding, multi-page PDF, postMessage, stub edges = Phase 2 (only fields/spec reserved) | keeps v1 scope in control, keeps the schema forward compatible | including everything in v1 |

**Referenced files**: `C:\Users\jjung\Workspace\Services\archflow\src\data.ts` (kind/variant/View definitions, to be promoted to §8 tokens), `C:\Users\jjung\Workspace\Services\archflow\src\FloatingEdge.tsx` (intersection routing, to move to `core/route` per §1.2), `C:\Users\jjung\Workspace\Services\archflow\public\icons\` (16 current icons, to migrate to the §7.1 pack structure).
