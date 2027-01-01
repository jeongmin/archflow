export const meta = {
  name: "archflow-engine",
  description: "Implement the 5 archflow engine packages in parallel (io/layout/routing/scene/export) on top of the frozen core, each self-verified",
  phases: [{ title: "Implement", detail: "One agent per package implements and verifies in parallel" }],
};

const REPORT = {
  type: "object",
  additionalProperties: false,
  required: ["package", "status", "typecheck", "testsPassed", "testsFailed", "publicApi", "notes"],
  properties: {
    package: { type: "string" },
    status: { enum: ["green", "partial", "blocked"] },
    typecheck: { type: "boolean" },
    testsPassed: { type: "integer" },
    testsFailed: { type: "integer" },
    filesWritten: { type: "array", items: { type: "string" } },
    publicApi: { type: "array", items: { type: "string" }, description: "signatures of the main exported functions and types" },
    notes: { type: "string" },
    blockers: { type: "string" },
  },
};

const COMMON = `
You implement one package of the archflow monorepo (working directory = repo root).
Given: the WP0 contract and WP1 core are finished and frozen. core is pure TS; import it from @archflow/core.

## Read these first
- packages/core/src/types.ts (frozen contract: never change these types)
- packages/core/src/constants.ts, packages/core/src/route-contract.ts
- packages/core/src/index.ts (public API: validate, resolve, applyOps, normalize helpers and so on)
- The decision table R1~R40 in docs/design/00-DESIGN.md (the contract; when it conflicts with a design doc, the R# wins)

## Hard rules
- **Create or edit files only under your own package, packages/<PKG>/src/.** Do not touch other packages, root files, package.json or tsconfig (deps are already installed; npm install is forbidden).
- Relative imports carry the ESM extension .js (e.g. import { foo } from "./foo.js"). Cross-package imports use "@archflow/core" (no extension).
- tsconfig is strict + noUncheckedIndexedAccess. Indexed access needs an undefined guard.
- Trust the types and functions in core; do not reimplement them.
- Avoid Date.now/Math.random for determinism (use seeds in tests). This is a real node environment, so you may use them if needed, but golden and hash tests must be deterministic.

## Self-check (repeat until green)
1) Types: npx tsc --noEmit -p packages/<PKG>/tsconfig.json   → 0 errors
2) Tests: npx vitest run packages/<PKG>   → all pass
Keep fixing until both commands pass. Then confirm that packages/<PKG>/src/index.ts re-exports the public API.

## Return
Report through the StructuredOutput schema. status is "green" only when both tsc and vitest pass.
`;

phase("Implement");

const tasks = [
  {
    pkg: "io",
    label: "io:roundtrip",
    spec: `# Package: @archflow/io (WP2: YAML round trip)
Files that already exist: src/fileport.ts, memory-fileport.ts, opfs-fileport.ts, index.ts (leave them as they are).
What to add: **YAML Document round trip + applying DocPatchOp to the source**.

## Design docs to read
- docs/design/01-schema.md §10 (rules for preserving text when the UI edits it), §4.2 (EdgeString), §7.4 (comments)
- docs/design/05-ai-bridge.md (if present)

## Implementation (src/document.ts + re-export from src/index.ts)
Use the Document (CST) API of eemeli/yaml (package name "yaml", already installed). Never deserialize to a JS object and serialize again. Change **only the target path** with setIn/deleteIn on the Document, so comments, key order, quotes and flow/block style survive.

Required exports:
- parseDocument(source: string): { data: unknown; doc: import("yaml").Document } — data is the plain value to pass to core.validate
- serialize(doc: import("yaml").Document): string
- roundtrip(source: string): string — parse, then stringify unchanged. **Keeps comments, key order and quotes** (input == output bytes, except the trailing newline)
- applyOpsToSource(source: string, ops: DocPatchOp[]): string — applies core DocPatchOps to the Document with minimal changes
  - node.set position → only adds or updates position:{x,y} (flow style, integers) in that node's mapping
  - node.add → appends in block style to the end of the parent's children (or nodes)
  - edge.add → appends the string shorthand to edges (use core.serializeEdgeString)
  - supports node.remove/edge.remove/node.rename/node.set/edge.set/view.upsert/view.remove/node.move
  - nodes and edges are located by id (edges use the same derived id as core)
- detectUnquotedEdgeTag(source): Diagnostic[] — detects " #tag" being lost as a YAML comment in an unquoted EdgeString (R4). Example: \`- a -> b : k #tag\` (no quotes) → error.

## DoD tests (src/*.test.ts)
- **roundtrip**: read fixtures/platform.arch.yaml; the roundtrip result equals the source (comments and key order kept). Compare bytes.
- **Equivalence property**: for any list of DocPatchOps, the ArchDoc made from parseDocument(applyOpsToSource(src,ops)).data via core.validate is **semantically equal** to core.applyOps(baseDoc,ops).doc (comparable with core.hashValue). Cover at least node.set/node.add/edge.add/node.remove. (fast-check may be used; already installed)
- **R4**: detectUnquotedEdgeTag returns an error for a source with an unquoted #tag.
- Locality: applying node.set position leaves other lines and comments unchanged (the diff is the position only).`,
  },
  {
    pkg: "layout",
    label: "layout:elk",
    spec: `# Package: @archflow/layout (WP3)
## Design docs to read
- docs/design/02-boxmodel.md (box model, content-box coordinates R10, invariants)
- docs/design/spike-elk.md (chosen ELK options and budget), 00-DESIGN R36/R37/R38
- LayoutResult, ResolvedModel and Rect in packages/core/src/types.ts

## Implementation
Use elkjs ("elkjs/lib/elk.bundled.js", already installed). ResolvedModel → LayoutResult (rects Map in absolute coordinates, contentBounds, autoPositioned).

Required exports:
- interface LayoutOptions (direction/nodeSpacing/layerSpacing/gap/padding; defaults from core DEFAULTS.layout)
- async function layout(model: ResolvedModel, opts?: Partial<LayoutOptions>): Promise<LayoutResult>
- function layoutFingerprint(opts: LayoutOptions): string  (hash of the options; core.hashValue may be used)

Behaviour (R36/R37):
- **Partial pinning**: a node with def.position keeps that position as its **final position** (the ELK result never overwrites it). Only siblings without a position go through ELK layered. autoPositioned lists only the ids ELK placed.
- A container with at least one child without a position: run ELK only on the subgraph of its direct children (no global re-layout).
- layout.mode row/column/grid: placed by hand in array order (not ELK). gap/align apply. position is ignored even if present.
- Child positions are relative to the parent content box (header + padding excluded) (R10) → accumulate into absolute coordinates and store in rects.
- Container size auto: child bbox + padding + header height. Leaf size auto: effectiveStyle.defaultSize.
- Positions are rounded to integers (R17).

## DoD tests
- **Determinism**: 100 layouts of the same model → the same result hash (core.hashValue(serialized rects)). ELK seed stability.
- **Partial pinning**: the final rect.x/y of a node with a position equals the input exactly.
- **Golden**: fixtures/minimal through core.validate→resolve→layout, snapshot of rects (toMatchSnapshot or value asserts).
- row/column placement order = array order.
ELK is async, so the tests are async too.`,
  },
  {
    pkg: "routing",
    label: "routing:orthogonal",
    spec: `# Package: @archflow/routing (WP4)
## Design docs to read
- docs/design/06-export.md (path pipeline, RF parity), 00-DESIGN R29 (depending on getSmoothStepPath is allowed)
- packages/core/src/route-contract.ts (RouteFn/RouteInput/RouteOutput: implement this signature)
- packages/core/src/types.ts (Rect/Vec2/Side)

## Implementation
Floating orthogonal edges: attach where the line between the two node centers meets each border, then build an orthogonal polyline.
Build svgPath with getSmoothStepPath from @xyflow/system ("@xyflow/system", already installed) → identical to RF character for character (R29).

Required exports (following the RouteFn signature):
- const route: RouteFn — branches on the routing mode
- const routeOrthogonal: RouteFn
- const routeStraight: RouteFn
- (bezier uses getBezierPath or falls back to straight)
- Choosing the attachment side: with sideHint=auto, pick the side from the relative position of the two rectangles (compare dx, dy). Otherwise use the given side.
- Map core Side → @xyflow Position when calling getSmoothStepPath({sourceX,sourceY,sourcePosition,targetX,targetY,targetPosition}).
- points: fill with the coordinates from getSmoothStepPath or the orthogonal bends. labelAnchor = middle of the path.

## DoD tests
- **RF parity**: for the same input, our svgPath === getSmoothStepPath(same arguments)[0] (same characters).
- **Golden**: path snapshots for a few typical arrangements.
- Automatic side selection (left/right, top/bottom).
- Returned sourceSide/targetSide are correct.`,
  },
  {
    pkg: "scene",
    label: "scene:compile",
    spec: `# Package: @archflow/scene (WP5)
## Design docs to read
- docs/design/01-schema.md §4.4 (lifting and merging container endpoints), §5 (pseudocode for the focus set of a View)
- 00-DESIGN R18/R19/R20/R27/R37
- packages/core/src/types.ts (Scene/SceneNode/SceneEdge/ViewState/ViewDef/ResolvedModel/LayoutResult), route-contract.ts (RouteFn)

## Implementation
compile(ResolvedModel + LayoutResult + ViewState) → Scene. Shared by the editor (RF) and export.

Required exports:
- interface CompileOptions { router: RouteFn; dirty?: Set<NodeId> }
- function compile(model: ResolvedModel, layout: LayoutResult, view: ViewState, opts: CompileOptions): Scene
- Keep a default router fallback (straight) inside so tests can run without opts.router (the signature still requires router; tests inject a simple straight stub).

Behaviour:
- SceneNode: settle rects (layout) + effectiveStyle (model) + label/sublabel/endpoint/icon/header. Apply collapsed (document def.collapsed + view.collapse/expand + ViewState.sessionCollapsed, precedence R20): a collapsed container is a reduced 160×84 card (R15) and its descendants are hidden.
- View projection (R18): compute the focus set from the active view's match (§5 pseudocode: E_f, N_sel, including ancestors). others=dim→dimmed=true, hide→hidden=true. highlight flag. ViewState.othersOverride (session) wins.
- **Edge lifting and merging (§4.4)**: if an endpoint is not visible (collapsed ancestor or hidden), lift it to the nearest visible ancestor. After lifting, merge edges with the same (from,to,kind) → mergedCount>1 + sources[]. Hide self-loops (from==to).
- Fill points/svgPath/sides of every visible edge with the router.
- nodes are in topological order, parents first.

## DoD tests
- **Incremental == full**: compile(...,{dirty}) ≡ a full compile(...) (for any dirty set). Ignoring dirty and computing everything is OK, but the equality test must pass.
- **Lifting and merging on collapse**: snapshot showing that collapsing a container lifts outside edges to it and merges equal (from,to,kind) into mergedCount.
- View dim/hide projection is correct (match kinds/tags/nodes).
- Build LayoutResult/Scene by hand in tests (the layout package is not needed).`,
  },
  {
    pkg: "export",
    label: "export:svg-html",
    spec: `# Package: @archflow/export (WP7)
## Design docs to read
- docs/design/06-export.md (SVG/PNG/standalone HTML, themes, icons, bundle budget), 00-DESIGN R30/R33/R40
- packages/core/src/types.ts (Scene/SceneNode/SceneEdge)

## Implementation
Scene → output files. Pure string generation without a renderer.

Required exports:
- function toSvg(scene: Scene, opts?: { theme?; padding?; fontEmbed?: boolean }): string
  - node rectangles (radius/fill/stroke/opacity), header strip, label/sublabel text, icon slot (<text> or a placeholder when icon is set), edge svgPath + markers (arrow/triangle/diamond/waf) + labels, and dimmed (opacity), hidden (left out), highlighted (bold/ring). ×N badge when mergedCount>1. +N child-count badge when collapsed.
  - viewBox = scene.bounds + padding. self-contained (0 external references).
- function toStandaloneHtml(scene: Scene, opts?): string
  - A single HTML file. Scene JSON embedded (R30) + inline SVG. 0 external requests (CSP-safe). Simple inline pan/zoom JS (wheel + drag). If opts.sourceYaml is set, the YAML source goes alongside in <script type="text/plain">.
- function toPng(scene, opts?): Promise<Uint8Array> — if node canvas is unavailable, throw new Error("PNG export is supported only in the browser/studio") and record it in notes (an environment limit, not a deduction).

## DoD tests
- **SVG golden**: hand-built Scene → toSvg snapshot. As many elements as there are nodes and edges.
- **self-contained**: the SVG/HTML has no http(s):// external URL, <link> or remote src= reference (regex assert).
- **standalone HTML**: single file, contains the Scene JSON and a pan/zoom <script>.
- Markers, dim and hidden are reflected.`,
  },
];

const results = await parallel(
  tasks.map((t) => () =>
    agent(`${COMMON}\n\n<PKG>=${t.pkg}\n\n${t.spec}`, {
      label: t.label,
      phase: "Implement",
      agentType: "general-purpose",
      schema: REPORT,
    }),
  ),
);

return results.filter(Boolean);
