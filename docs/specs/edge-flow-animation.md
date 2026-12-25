---
tags:
  - project/archflow
  - category/spec
  - feature/diagram-editor
  - feature/export
  - feature/export/edge-flow-animation
  - feature/routing
created: 2026-12-25
updated: 2026-12-25
status: active
type: spec
summary: "Makes animated edges visible as dots travelling along the line (kinds.*.animated, a per-edge style.animated override, and views[].flow for the selected view) in the studio, SVG and standalone HTML, keeps PNG/print/reduced-motion output static, and makes others: hide stop moving edges by routing as if others were dim"
---

# Spec: edge flow animation — animated edges, view flow, and routes that stay put under `hide`

> Mockups: [[mockup-edge-flow-animation-v1.html]] (three candidate effects) · [[mockup-edge-flow-animation-v2.html]] (view flow, three usage examples)
> Schema: [[01-schema]] §4.3, §5 · Export pipeline: [[06-export]] §1 · Guide: [[yaml]]

## What we are building

1. **Flow effect.** An edge that flows shows dots travelling from its `from` end to its `to` end. The line keeps its colour, width and dash. The effect appears in the studio canvas, exported `.svg` and standalone `.html`; PNG, print and reduced-motion output look exactly as they do today.
2. **Three ways to make an edge flow.** `animated: true` on its kind, `style: {animated: true}` on the edge (which can also switch a kind's flow off with `false`), or `flow: true` on a view, which makes that view's focused edges flow while the view is selected.
3. **`others: hide` no longer moves edges.** Switching a view between `dim` and `hide` changes what is drawn, never where: an edge has the same path under both.

## Goal

Two things are wrong today.

`kinds.*.animated` is accepted by the schema, resolved into `SceneEdge.style.animated`, and documented in the guide as "Flow animation", but no renderer reads it. A document that sets it renders exactly like one that does not, with no diagnostic.

Under `others: hide`, hidden nodes stop being routing obstacles and hidden edges stop taking part in bundling, so the remaining edges take different paths than under `dim`. Measured on `examples/shop.en.arch.yaml`: with the `async` view, `order -> queue` runs down to y=622 and then right under `dim`, but bends at y=433.5 through the place of the hidden `payment` container under `hide`, and the top-left corner of its label background moves from (654, 554) to (785, 424). Node positions are identical in both.

After this spec, the flag has one defined behaviour in every output, a view can carry the flow, and a view's `others` setting cannot move an edge.

### Success criteria

All counts refer to `examples/shop.en.arch.yaml` (6 `req`, 2 `data`, 2 `event` edges; views `payment` and `async`), modified as each row says. Tests build these documents inline or under `fixtures/`; they do not edit the example file.

| # | Criterion | How it is judged |
|---|---|---|
| S1 | With `req: {…, animated: true}`, the studio canvas shows moving dots on exactly the 6 `req` edges | Manual run + `document.getAnimations()` count = 6 |
| S2 | `archflow export <that file> --svg out.svg` writes an SVG with 6 `af-flow` paths and one `<style>` block, and the dots move when it is opened in Chromium | CLI test on the string + manual open |
| S3 | Exporting a document in which no edge flows produces **byte-identical** SVG to the current output | Existing `export.test.ts` snapshot passes unchanged |
| S4 | `export --png`, `check --png`, MCP `diagram_render` and the studio PNG path produce a picture with no dots | String test: the SVG handed to the rasteriser contains no `af-flow` |
| S5 | With `req` animated and `--view payment`, the dimmed edge `worker -> mail` has no overlay: 5 `af-flow` paths | CLI test |
| S6 | With `prefers-reduced-motion: reduce`, the studio and the exported SVG show no dots and run 0 animations | Manual with emulated media + `getAnimations()` = 0 |
| S7 | The line under the dots is unchanged: every `af-path` element is byte-identical whether or not its edge flows | String test |
| S8 | With no animated kind, the single edge `{from: order, to: pay, kind: req, style: {animated: true}}` flows and no other edge does: 1 `af-flow` path | CLI test |
| S9 | With `req` animated, the same edge written with `style: {animated: false}` does not flow in the full view: 5 `af-flow` paths | CLI test |
| S10 | With no animated kind and `flow: true` on both views: the full view has 0 `af-flow` paths, `--view payment` has 5, `--view async` has 2 | CLI test |
| S11 | With `flow: true` on both views and `event` animated: the full view has 2, `--view payment` has 5 (the `event` edges are dimmed), `--view async` has 2 | CLI test |
| S12 | For every view of every fixture, each edge present under `others: hide` has the same `points`, `svgPath`, `sourceSide`, `targetSide` and `labelAnchor` as under `others: dim` | Property test over fixtures + the measured `order -> queue` case |
| S13 | In the studio, toggling the toolbar `Dim` button on a selected view does not move any edge or label | Manual |

### Not in this spec

- Changing the speed, spacing or effect from YAML. `animated` and `flow` stay booleans.
- Node effects, step-by-step playback of a flow, GIF or video export.
- A studio setting that turns motion off. The OS-level reduced-motion signal is the only switch.
- Showing in the legend that a kind is animated.
- Animating the connect-tool preview line, which is not a Scene edge.
- An inspector control for `style.animated` or a view editor for `flow`. The edge inspector has no control for any `style` field today; both keys are written in YAML or the source panel.
- Reporting unknown keys inside an edge's `style`. Measured: `style: {bogus: 1}` passes `archflow validate` with no diagnostic. That gap is older than this spec and goes to the backlog.
- Routing under **collapse** and **manual hide** (`ViewState.hidden`). Both change which node an edge attaches to, so their routes legitimately differ; they keep today's behaviour.
- Adding `flow: true` to the shipped examples.

## Design

### Terms

| Term | Meaning |
|---|---|
| flows | The edge draws the flow overlay. Settled by the compiler as `SceneEdge.flows` |
| focused edge | An edge in the active view's focus set (01-schema §5.2). With no active view, or a view with an empty `match`, every edge is focused |
| view flow | The active view has `flow: true` |
| filter-hidden | Hidden because the active view (or the session override) says `others: hide` and the element is not focused |
| structure-hidden | Hidden by a collapsed ancestor or by manual hide |

### Where the flag comes from

Per edge, `style.animated` is settled in `packages/core/src/resolve.ts`:

1. the edge's own `style.animated`, if the key is present (`true` or `false`),
2. otherwise the `animated` of the edge's kind,
3. otherwise `false`.

Per view, `flow` is a new optional boolean on `ViewDef`, default `false`. The implicit full view (`all`) has no `flow`.

```yaml
kinds:
  req:  {label: Request, color: "#2563eb", width: 2, animated: true}
  data: {label: Data, color: "#059669"}

edges:
  - "web -> gateway : req"                                         # flows: from the kind
  - {from: order, to: pay, kind: req, style: {animated: false}}    # edge override: off
  - {from: order, to: db, kind: data, style: {animated: true}}     # edge override: on

views:
  - id: payment
    label: Payment path
    match: {nodes: [web, app, gateway, order, pay, pg]}
    focus: highlight
    flow: true            # while this view is selected, its focused edges flow
```

EdgeString has no syntax for `style`, so an edge with the override is written in object form. io already keeps such an edge in object form: `style` is not in `EDGE_STRING_FIELDS`, so `edgeStringIfExpressible` returns `null` and no edit demotes it to a string.

### Which edges flow

`SceneEdge` gains a required field `flows: boolean`. `packages/scene` computes it; renderers only read it.

```
flows = !dimmed && (style.animated || viewFlow)
```

`style` is the style the Scene edge already carries (after a merge, the representative's). Hidden edges are not in the Scene, so they need no term.

| Edge state | `flows` | Reason |
|---|:---:|---|
| not dimmed, `style.animated` true | true | Kind or edge asked for it |
| not dimmed, view flow on | true | Includes an edge whose own `style.animated` is an explicit `false` (decision D7) |
| not dimmed, neither | false | — |
| dimmed by the view | false | A dimmed edge is background (D5) |
| highlighted, or selected in the studio | follows the rows above | Dot diameter follows the thicker drawn line |
| merged after a collapse (`mergedCount > 1`) | follows the rows above | The merged edge already carries one style and one `dimmed` |
| arrow `<->` or `--` | follows the rows above; dots run `from → to` | Decision D4 |

### Constants

Defined once in `packages/core/src/constants.ts` as `EDGE_FLOW`. Every other place refers to these names.

| Name | Value | Meaning |
|---|---|---|
| `EDGE_FLOW.gap` | `30` | Distance between dot centres, in scene units. Also the animation period length |
| `EDGE_FLOW.grow` | `3` | Dot diameter = drawn line width + `grow` (width 2 → 5, width 1.5 → 4.5) |
| `EDGE_FLOW.speed` | `32` | Scene units per second |
| duration (derived) | `gap / speed` = `0.938s` | Written with 3 decimals |
| class / keyframes name | `af-flow` | Overlay path class and `@keyframes` name |

Speed is in scene units, so on-screen speed scales with zoom: at 48% zoom the dots cover about 15 px per second.

### The overlay

The effect is one extra `<path>` per flowing edge, drawn on top of the line with the same `svgPath`. A dash of length 0 with round caps renders as a dot whose diameter is the stroke width; animating `stroke-dashoffset` from `gap` to `0` moves the dots toward the end of the path.

```html
<path class="af-flow" d="{edge.svgPath}" fill="none" stroke="{edge.style.color}" opacity="0"
      stroke-width="{drawn width + EDGE_FLOW.grow}" stroke-linecap="round" stroke-dasharray="0 30"/>
```

"Drawn width" is the width the renderer already uses for that edge, including the highlight or selection increment.

Because the period is the same for every edge, one CSS rule covers all of them:

```css
@keyframes af-flow{from{stroke-dashoffset:30;opacity:1}to{stroke-dashoffset:0;opacity:1}}
.af-flow{animation:af-flow 0.938s linear infinite}
@media print,(prefers-reduced-motion:reduce){.af-flow{animation:none}}
```

**The dots are visible only while the animation runs.** The element's own `opacity="0"` hides it, and the keyframes are what raise it to 1. So anything that does not run the animation shows today's picture with no extra rule: a viewer without CSS animation (Office, Illustrator, resvg), a printed page, and reduced motion, where `animation:none` drops the overlay back to its attribute.

### Export (`packages/export`)

`SvgOptions` gains `motion?: boolean`, **default `false`**. With `motion: false` the output is what it is today.

With `motion: true`:

- `renderEdge` emits the overlay for an edge with `flows` true, right after the `af-path` element and before the markers and the label, so arrowheads and labels stay on top of the dots.
- `toSvg` emits the CSS above in a `<style>` element at the position where the font `<style>` goes, **only if at least one edge flows**. A Scene with no flowing edge gets no `<style>` and stays byte-identical (S3).
- `toStandaloneHtml` passes `motion` through to `toSvg`.

Who passes what:

| Call site | `motion` |
|---|---|
| Studio "SVG" and "HTML" buttons (`apps/studio/src/App.tsx`) | `true` |
| CLI `export --svg`, `export --html`, and SVG to stdout (`packages/cli/src/render.ts`) | `true`; `false` with `--no-motion` (added after Step 6) |
| `toPng` in `packages/export/src/png.ts` (browser canvas) | `false` |
| CLI `export --png`, `check --png`, MCP `diagram_render` (resvg via `svgToPng`) | `false` |

The CLI `render()` currently builds one SVG string and reuses it for the file and for the PNG. It must build the PNG input separately with `motion: false`. resvg would not draw the overlay anyway (it does not run animations), but the browser canvas path rasterises an SVG image whose animation has started, and one rule for all four paths is easier to keep true than two.

### Studio (`packages/react`, `apps/studio`)

- `toReactFlow` copies `flows` from the Scene edge into the edge data. `FloatingEdge` reads only that field.
- When `flows` is true, `FloatingEdge` renders the overlay `<path className="af-flow">` after `BaseEdge`, with the attributes above and `pointerEvents: "none"` so the hit path keeps receiving clicks.
- The CSS rule lives in `apps/studio/src/styles.css` next to the other `af-*` keyframes. A test pins its literals (`30`, `0.938s`) to `EDGE_FLOW`, the same device `cssVars.test.ts` uses for the font fallback.
- While a node or waypoint is dragged the overlay follows the line because it reads the same `svgPath`. The animation is not restarted or paused.
- View flow needs no studio code of its own: selecting a view recompiles the Scene, and `flows` arrives with it.

### `others` decides what is drawn, never where

`compile` computes edge geometry **as if `others` were `dim`**, then removes what `hide` hides. Three places in `packages/scene` change.

1. **Obstacles** (`compile.ts`): the obstacle candidates are the rects of every node that is not structure-hidden. Today they are the rects of visible nodes, which drops filter-hidden nodes. Rename `EdgeContext.visibleRects` to `obstacleRects` so the name stays true.
2. **Routing and bundling** (`edges.ts`): unfocused edges are no longer skipped before routing under `hide`. Every merge group is routed, and every routed path takes part in `bundleFanIn` (candidates, crossing counts and overlap checks), exactly as under `dim`. Lifting uses structure-hidden only, which is what `dim` uses today.
3. **Removal** (`edges.ts`): after bundling, under `hide`, a merge group keeps only its focused edges. A group with none is removed from the output. A group with some keeps its geometry; `mergedCount`, `sources`, `id`, `kind`, `style` and `label` are taken from the remaining edges in document order, the way today's code takes them from the group.

Everything else about `hide` is unchanged: which nodes and edges are hidden, and the Scene `bounds` (the union of visible nodes and returned edge points).

> [!warning] Exports of `others: hide` views change
> Any edge that today takes a shortcut through a hidden node's place moves back to its `dim` path, so the exported picture of such a view changes, and its bounds can grow by the detour. Snapshots and goldens that pin a `hide` view are expected to change; those that pin `dim` or the full view must not.

### Scenarios

| Given | Action | Result |
|---|---|---|
| `req: {…, animated: true}` | `export --svg` | 6 `af-flow` paths, 1 `<style>`; the `event` edges keep `stroke-dasharray="6 5"` and have no overlay |
| same | `export --view payment --svg` | 5 `af-flow` paths; `worker -> mail` is dimmed and has none |
| same | `export --view async --svg` | 0 `af-flow` paths and no `<style>`: every `req` edge is dimmed |
| same | `export --png` | PNG equals the PNG of the same file without `animated` |
| `event: {…, dash: dashed, animated: true}` | `export --svg` | 2 `af-flow` paths; their `af-path` siblings still have `stroke-dasharray="6 5"` |
| nothing flows | `export --svg` | Output byte-identical to today |
| `req` animated, OS reduced motion on | open studio | 0 running animations, no dots |
| no kind animated; `order -> pay` as `{from: order, to: pay, kind: req, style: {animated: true}}` | `export --svg` | 1 `af-flow` path, on `order -> pay` |
| `req` animated; `order -> pay` with `style: {animated: false}` | `export --svg` | 5 `af-flow` paths; `order -> pay` has none |
| no kind animated; both views `flow: true` | `export --svg` | 0 `af-flow` paths, no `<style>` |
| same | `export --view payment --svg` | 5 `af-flow` paths, on the five edges between the matched nodes |
| same | `export --view async --svg` | 2 `af-flow` paths, on the two `event` edges |
| `req` animated; `order -> pay` with `style: {animated: false}`; view `payment` with `flow: true` | `export --view payment --svg` | 5 `af-flow` paths, `order -> pay` included: view flow covers every focused edge |
| view `async` with `others: hide` | `export --view async --svg` | `order -> queue` has the same `d` as with `others: dim` (it goes around the place of the hidden `payment` container) |
| view `payment` with `others: hide`, `flow: true` | `export --view payment --svg` | 5 edges drawn, 5 `af-flow` paths |

## Implementation Steps

- [x] **Step 1**: core: types, schema, constants, resolve
  - Files: `packages/core/src/constants.ts` (`EDGE_FLOW`), `packages/core/src/types.ts` (`EdgeStyleOverride.animated?`, `ViewDef.flow?`, `SceneEdge.flows`), `packages/core/src/schema.ts` (`animated` under the edge `style` properties, `flow` under `view`, `"flow"` in `KNOWN_KEYS.view`), `schema/archflow.schema.json` (kept equal by `schema.sync.test.ts`), `packages/core/src/resolve.ts` (`if (e.style.animated != null) style.animated = e.style.animated;`), and every test fixture that builds a `SceneEdge` literal (add `flows: false`)
  - Verification: resolve test covers the three-step order, including an explicit `false` over an animated kind; `flow: true` on a view validates and a misspelt `flows:` gets the unknown-key diagnostic; an io test confirms that `edge.set` on an edge carrying `style.animated` leaves it in object form

- [x] **Step 2**: scene: `flows`, and geometry independent of `others`
  - Files: `packages/scene/src/compile.ts`, `packages/scene/src/edges.ts`, `packages/scene/src/compile.test.ts`
  - Verification: the truth table of "Which edges flow"; S12 as a property test; the measured `order -> queue` case; a merge group with one focused and one unfocused edge under `hide`

- [x] **Step 3**: SVG export
  - Files: `packages/export/src/svg.ts` (`SvgOptions.motion`, overlay in `renderEdge`, conditional `<style>`), `packages/export/src/html.ts`, `packages/export/src/export.test.ts`
  - Verification: S3 (snapshot unchanged), S7, overlay order (after `af-path`, before `af-marker`)

- [x] **Step 4**: call sites
  - Files: `apps/studio/src/App.tsx` (SVG/HTML buttons pass `motion: true`), `packages/cli/src/render.ts` (separate static SVG for PNG), `packages/cli/src/cli.ts`, `packages/mcp/src/tools.ts`
  - Verification: S2, S4, S5, S8–S11

- [x] **Step 5**: studio canvas
  - Files: `packages/react/src/toReactFlow.ts`, `packages/react/src/components/FloatingEdge.tsx`, `apps/studio/src/styles.css`, a literal-pinning test
  - Verification: S1, S6, S13 in a real browser

- [x] **Step 6**: documents
  - Files: `docs/design/01-schema.md` (§4.3: the `animated` description becomes "Dots travel along the edge, from → to"; the edge `style` row gains `animated?`; §5.1 gains `flow`; §5.2 states that `others` does not affect routing), `docs/guide/yaml.md` (kinds table, the edge override, `flow` on views), `docs/design/06-export.md` (motion option and the PNG rule), `AGENTS.md` (the view key list, if it enumerates view keys), `docs/backlog.md` (this item, plus the follow-ups: inspector control, unknown keys in edge `style`)
  - Verification: no document still says "Flowing dash animation"

## Verification Methods

### Automated Tests
- [x] Resolve: edge override over kind in both directions (S8, S9)
- [x] Scene: `flows` truth table; view flow counts (S10, S11); geometry equal under `dim` and `hide` (S12)
- [x] Export: overlay count per scenario row, `<style>` present only when an edge flows, `af-path` unchanged (S3, S5, S7)
- [x] PNG input contains no `af-flow` on all four PNG paths (S4)
- [x] CSS literals in `styles.css` equal `EDGE_FLOW`
- [x] `npm run verify`

### Manual Verification
- [ ] Studio, `req` animated: dots move on 6 edges; drag a node and the dots stay on the moving line (S1). Checked 2026-12-25 in Chromium: 6 overlays, 6 running animations, each overlay has the `d` of its line, labels unmoved. The node drag was not exercised
- [x] Studio, views with `flow: true`: selecting `Payment path` starts 5 edges, `All` stops them (S10)
- [x] Studio, a selected view: the `Dim` button switches dim and hide without moving an edge (S13)
- [x] Emulate reduced motion in DevTools: dots disappear in the studio and in an opened exported SVG (S6). Same result with print media. Not checked for an SVG embedded with `<img>`: the emulation does not reach an image document
- [ ] Open the exported SVG in Chromium, Firefox and Safari: dots are round and move. Only Chromium was checked while writing this spec; if another engine does not draw zero-length round dashes, change the dash to `0.01 29.99`
- [ ] Open the exported SVG in a viewer that does not animate (macOS Quick Look, an Office document): no dots
- [ ] Studio, a generated document with 200 animated edges: pan and drag stay usable (feeds O1). Measured 2026-12-25 for idle and wheel pan (see O1); node drag not measured

## Open

| # | Undecided | Who decides | What it blocks |
|---|---|---|---|
| O1 | A policy for documents with many animated edges. Animating `stroke-dashoffset` repaints the edge layer every frame. Measured 2026-12-25 in headless Chromium on a 12×9 grid with 195 animated edges, against the same document without `animated`: idle 119 vs 120 fps, wheel pan 120 vs 120 fps (p95 frame 9.5 ms vs 10 ms). No cost was visible there; a node drag and a real GPU-less or low-end machine were not measured. Candidate policy if it is too slow: pause the animation while a drag or pan is in progress | Decided from the measurement | Nothing in Steps 1–6 |
| O2 | Final values of `EDGE_FLOW.speed` and `gap`. `32` and `30` are the mockup defaults; the v1 mockup slider covers 10–90 | Project owner | Nothing; a one-line change |

## Design Decisions

### Chosen Approach

> [!note] D1: dots on top of the line, not a moving dash pattern
> The schema text said "Flowing dash animation", the React Flow built-in. Turning a solid line into moving dashes makes a solid `req` edge look like a dashed `event` edge, and dash is how these documents mark "async" or "external". The overlay leaves `dash` alone (S7). It also needs one keyframes rule for all edges, where a dash animation needs one period per dash pattern. Rejected with it: a translucent travelling segment, which was hard to see at fit zoom.

> [!note] D2: the exported SVG and HTML move too
> The editor screen and the export are outputs of the same Scene ([[06-export]] §1.2), so a canvas-only effect would break that. CSS animation runs when the SVG is opened in a browser or embedded with `<img>`. A viewer without CSS animation shows the plain line, because the overlay is hidden unless the animation runs.

> [!warning] D3: raster and print output never show dots
> Frozen dots would read as a different line style. Two things keep them out: the overlay is invisible without a running animation, and `motion` defaults to `false` so that only the SVG/HTML file call sites opt in. A new PNG path that forgets the option stays correct.

> [!note] D4: direction is always `from → to`
> `animated` is a property of the kind, and arrowheads are a separate style. Deriving the direction from arrowheads would give `--` and `<->` no answer. Document order is the one piece of direction every edge has.

> [!note] D5: a dimmed edge does not flow
> Views exist to push the unmatched part of the diagram into the background. Motion on a 15%-opacity line works against that.

> [!note] D6: one edge can override its kind (decided 2026-12-25)
> Every other visual field of a kind can already be overridden per edge: `color`, `dash`, `width`, `arrowStart`, `arrowEnd` through `style`, and `routing` through its own field. `animated` was the one exception. Kinds have no `extends`, so without the override, animating one edge means copying a whole kind and adding a legend entry. Runtime cost is the same either way, because the renderers read only the settled value; the override makes it easier to animate fewer edges. Rejected: kind-only, whose one advantage was a smaller change.

> [!note] D7: view flow covers every focused edge, including one with `style: {animated: false}`
> The view says "show this path moving". A gap in the middle of the path would read as a broken link. It also keeps the Scene simple: `style.animated` stays a boolean, with no third state for "explicitly off".

> [!note] D8: `flow` is a key of the view, not a new `focus` value
> `focus: highlight` (thicker lines and node rings) and flow are independent: the v2 mockup shows flow with highlight, without it, and with `others: hide`. A `focus: "flow"` value could not combine with `highlight`.

> [!note] D9: `hide` reuses the `dim` geometry (decided 2026-12-25)
> A view is a way of looking at one diagram. Node positions already stay the same in every view, and edges should too, or walking through views makes lines and labels jump. Rejected: keeping today's behaviour, in which a `hide` export has no detour around an invisible box. The cost of this decision is that such a detour can look unexplained in a `hide` export.

> [!note] D10: `flows` is a Scene field, not a predicate each renderer calls
> With view flow, the answer depends on the active view, which renderers do not see. The compiler already settles `dimmed` and `highlighted` per edge; `flows` joins them ([[06-export]] §1.2: renderers do not compute).

### Alternatives Considered

- **SMIL `<animate>` instead of CSS**: works without a stylesheet, but cannot react to `prefers-reduced-motion` or `print`.
- **Hiding the overlay with `display:none` in a media query**: covers reduced motion and print, but a viewer that ignores the stylesheet would still draw the dots, frozen.
- **Static dots in PNG as a marker of "this edge is animated"**: rejected with D3. Colour, dash and label already carry the meaning; the motion is an addition.
- **Keeping only hidden nodes as obstacles, without routing the hidden edges**: fixes the measured case, but bundling still sees fewer paths under `hide` (its crossing and overlap checks read every path), so a bundle can form under `hide` and not under `dim`.

## Related Documents

- [[01-schema]]
- [[06-export]]
- [[03-ux]]
- [[yaml]]
- [[ai-feedback-loop]]
