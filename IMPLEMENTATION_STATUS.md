# archflow implementation status (handoff ledger)

> This file is the **only handoff document** when one agent takes over from another (09-verification §8).
> `node tooling/verify-goal.mjs` reads the WP checkboxes and gates in this file and judges the GOAL by itself.
>
> **What remains is in [`docs/backlog.md`](docs/backlog.md)**: this file records "what has been implemented", while the backlog holds "what remains and why" plus the reasoning behind the priorities. The session task list disappears with the session, so the backlog is its only refuge.
> For the development routine (adversarial review, mutant verification, environment traps), see [[learn-adversarial-review-routine]].

## Environment deviations (from the design)
- The design assumes `pnpm`, but pnpm isn't installed on this machine → use **npm workspaces**. Verify commands keep the same names (`npm run verify:*`).
- The design lists the FilePort abstraction under studio (09 §2), but by nature it is storage IO, so it lives in **`@archflow/io`**. studio only injects it.

## WP ledger
- [x] WP0 contracts made concrete + 3 spikes (see the gate/spike tables below)
- [x] WP1 core — validate/resolve/applyOps + diagnostic catalog + 12 DocPatchOp kinds (54 tests, 1000-run identity property)
- [x] WP2 io — YAML CST round trip (byte-identical) + applyOpsToSource equivalence (fast-check) + detection of R4 unquoted tags (36 tests)
- [x] WP3 layout — ELK scoped auto layout + partial pins + row/column/grid + determinism (100 runs) (12 tests)
- [x] WP4 routing — floating orthogonal + character-level path parity with @xyflow/system (R29) (38 tests)
- [x] WP5 scene — compile + view projection (dim/hide) + collapse lifting/merging + incremental==full (16 tests)
- [x] WP6 react — Scene→RF (absolute coordinates, no parentId), container hit model (pointer-events), reparent op, subtree delta (27 tests, pure functions)
- [x] WP7 export — Scene→SVG/standalone HTML (self-contained) + PNG (stated as the browser's responsibility) (19 tests)
- [x] WP8 studio — Vite app, framework-agnostic store (undo/redo, conflict R32), RF canvas, toolbar (view/collapse/export), FilePort (10 store tests + vite build + 23-node render confirmed in a real browser)
- [x] (Extra) CLI — validate/fmt/export (run with tsx), headless pipeline + GOAL integration tests

## Headless engine verification (integration proof)
`tests/pipeline.test.ts`: with the real platform fixture, the whole path io.roundtrip (byte-identical) → validate (0 errors) → resolve → layout → scene.compile (+routing) → export (SVG/HTML) passes. **GOAL §6-3 (AI collaboration)**: even after adding 2 nodes without positions and 3 edges to the source, hand-placed position tokens and comments stay unchanged and only the new items are auto-placed by ELK, proven headlessly. CLI: `archflow export examples/platform.arch.yaml --svg out/platform.svg --html out/platform.html` → produces 18 nodes/14 edges.

## WP0 gate (blocks other WPs from starting — 09 §2)

| Spike | Deliverable | Status |
|----------|--------|------|
| Contracts made concrete | `packages/core/src/types.ts` + `schema/archflow.schema.json` + 2 fixtures | ✅ schema validation passed (14 asserts) |
| ELK measured at 500 nodes | `docs/design/spike-elk.md` (p50/p95) | ✅ 500n p50=527ms, p95=635ms → budget reset |
| RF container hit model | `docs/design/spike-rf-hit.md` | ✅ adopted wrapper pointer-events, 4 cases ✓ |
| FilePort/OPFS harness | `@archflow/io` FilePort + in-memory/OPFS + smoke | ✅ verify:unit 5 tests passed |

## Gate results (L0~L2, as of WP0, 2026-07-24)

| Gate | Command | Result |
|--------|------|------|
| L0 static | `npm run verify:static` | ✅ tsc noEmit exit 0 |
| L1 unit | `npm run verify:unit` | ✅ 15 tests (core 10 + io 5) |
| L2 contract | `npm run verify:contract` | ✅ PASSED (schema + R checklist) |
| L3 E2E | `npm run verify:e2e` | ⛔ ENVIRONMENT-BLOCKED (see §Verification constraints below) |
| L4 performance | `npm run verify:perf` | ✅ bench ran, numbers in spike-elk.md |
| build | `npm run verify:build` | ✅ vite build succeeded (496 modules, 666KB gz) |
| GOAL §6 | `tests/goal.test.ts` (included in verify:unit) | ✅ headless 1, 3, 4, 5, 6 green |

## Follow-up improvements (2 pieces of user feedback)
- **Performance**: every view switch or edit re-ran ELK (~120ms even at 18 nodes) → added a **layout cache (doc hash key, R37)** to the store. Operations that don't change the doc, such as view/dim-hide/collapse, skip ELK → **116ms → ~1ms**. Regression test `apps/studio/src/store/layoutCache.test.ts` (counts ELK calls). Removing the double notify gives 1 render per action (the getSnapshot warning is gone too).
- **Performance (editing)**: ELK now runs **off the main thread in a Web Worker** (R38). Added a `setElk()` injection point to `@archflow/layout` (default elk.bundled = safe for Node/CLI/tests); studio injects elk-api+elk-worker (Vite `?worker`) through `elkSetup.ts` → ELK's 120ms no longer blocks the UI thread during edits. Confirmed that the build splits out a separate `elk-worker-*.js` (1.9MB) chunk, and that the worker loads and renders in a real browser.
- **Layout defaults wiring (bug fix)**: the document's `defaults.layout` (direction/spacing) wasn't passed to layout() and was ignored (violates R6/R36) → the store and CLI now actually pass it via `toLayoutOptions()`. Document settings such as `direction: DOWN` now take effect (RIGHT h=908 → DOWN h=788, and DOWN is more compact for this diagram). Added edge-node spacing (24) to ELK to improve edge readability. Sibling overlap 0 and determinism are preserved; goldens updated.
- **Routing polish**: an edge between close nodes zigzagged (`M200 512L220 512L190 512L210 512`) → added to routeOrthogonal (1) a straight line when the ends are aligned head-on and (2) an offset=gap/2 clamp for the facing, forward case → `user→waf` is now a straight line, `M 200,512 L 210,512`. No regression in RF parity (R29) or goldens (38 routing tests green).
- **Icons**: rendering drew only 2-letter placeholders → created **the official AWS architecture icons + the simple-icons pack** as `@archflow/icons` (inline SVG data URIs, 0 external requests). core.resolve settles the icon key with alias+autoById (leaves only) → export (`<image>` data URI) and react (`<img>`) render real icons. All 13 leaves in the platform fixture have real icons (aws/rds·lambda·apigw·caption·docker·nginx·user·waf), 0 placeholders. Confirmed in the DOM in a real browser (RDS = official #C925D1, 80×80).

## 2026-07-25 session — edge editing (R23 reversal, R26 wiring) + io hardening

Starting from 2 pieces of user feedback ("I can't see any movement while dragging", "can I adjust the lines too?"), edge editing was filled into v1. Decision records are in [`docs/adr/`](docs/adr/README.md).

| # | Commit | Content |
|---|------|------|
| 1 | `feat(studio)` live preview of node drags | Only `onNodeDragStop` was wired, so the screen didn't update during a drag. `previewNodeDrag` moves only the subtree by a delta from the cached ELK rects and re-runs just compile (including rerouting); Canvas throttles with rAF. doc/source/undo unchanged |
| 2 | `feat(studio)` edge selection + attachment side and routing inspector (R26) | `fromSide`/`toSide` were in the schema but lost in resolve, and scene hardcoded `"auto"`, so they **couldn't actually be adjusted**; now wired resolve→scene→router. Lifted endpoints are demoted to auto. Side fix: raised the edge zIndex to between containers and leaves (999), which fixes edges over a container being unclickable |
| 3 | `feat(routing)` waypoint routing engine (R23 reversal) | orthogonal (every segment stays orthogonal) and straight polylines through waypoints + rounded paths. bezier ignores them, as designed. Ignored when lifted |
| 4 | `feat(studio)` editing waypoints by dragging the line | Ghost handles to add, moves with 8px snap, double-click to remove, 12px auto-merge, live rerouting during the drag. Added to io the **symmetric demotion** for the string↔object promotion |
| 5 | `fix(io)` safe value replacement | See the separate paragraph below |

**Safe io value replacement** ([[0001-yaml-source-patch-value-replacement]]): a block-style value node includes the final line terminator in `range[0..1)`, but replacing it with a one-line flow value lost that terminator, so **the next sibling key stuck to the value line and the document broke**. Reproduction confirmed 7 cases of corruption. The same pattern was in 5 places, and 4 of them actually broke (in particular the edge demotion path added by commit 4: removing waypoints from a block-map edge **lost 1 edge**). The 5 places were unified into a shared helper, `replaceValueEdit`, which also preserves CRLF terminators. Also: the check for whether a plain scalar needs quoting moved from a reserved-word denylist to a parser oracle (`typeof YAML.parse(s) === "string"`), which blocks a defect where `label: "true"` came back as a boolean and caused E104. 20 regression guards (confirmed that 16 fail if the fix is reverted).

> [!warning] Remaining risks (io) — all filed as follow-up work
> - ~~No defense that detects corruption~~ → **resolved** ([[0005-source-patch-corruption-guard]]). As soon as it was introduced it detected 4 unknown cases of corruption. studio's dispatch/undo/redo were also made atomic. The guard only looks at syntax, so semantic corruption (anchor propagation etc.) still has to be handled case by case.
> - ~~Insertion path into empty collections~~ → **resolved** ([[0003-empty-sequence-insertion]])
> - ~~Asymmetry on the removal side, non-empty flow sequences~~ → **resolved** ([[0004-removal-symmetry-and-flow-sequences]]). What's left: adding a key to an empty **map** (`{}`) is unverified, and replacing a flow view doesn't preserve comments inside its items.
> - **Anchors/aliases**: replacing an anchored value also changes the alias sites, so the meaning diverges from `core.applyOps` (which changes one place only). The fast-check property doesn't generate anchors, so it can't catch this.
> - **`%YAML 1.1` documents are outside the contract**: in 1.1 even the `{x, y}` keys we use become bools, quoting can't protect them, and pinning the reader version loses to the directive. Detecting and rejecting them is the right response.

**Node inspector Step 1**: select a node → inspector panel. Text editing for label, sublabel and endpoint (commit on blur|Enter, Esc reverts, empty string = delete the field) + read-only display of placement. Extracted a shell shared with the edge inspector (`InspectorPanel`) and merged App's selection state into a single state, `selection: {kind, id} | null`. During the merge, a real browser caught **a bug where selection didn't work at all**: `Canvas.onNodeClick` called `onSelectEdge(null)` after `onSelectNode(id)` and cleared the selection it had just set (code that was needed in the two-state days).

3 defects the review caught in a real browser (ones my first verification missed): **Esc committed instead of reverting**, **Enter made 2 history entries** (one undo swallowed), **hidden nodes could be edited**. The first two happened because the synchronous focusout from `blur()` re-entered commit with a stale closure; blocked by also holding the draft in a ref. Also fixed: Enter during IME composition was mistaken for a commit (`isComposing` guard, the Hangul input path).

> [!note] Why my first verification passed
> It sent only synthetic events **without giving the input focus** → `blur()` was a no-op → no re-entry happened. This is also when I confirmed that if the browser panel doesn't have window focus, a programmatic `blur()` doesn't emit `focusout` at all (`sawFocusOut: false`). This path can only be verified with real input tools (clicks and typing).

> [!warning] Inspector design constraint — validating values is the inspector's responsibility (corrected 2026-07-25)
> **The initial description was inaccurate.** `dispatch` doesn't run `validate` again (the only caller of `validate` is `ingestSource` = load and reload). So the gate doesn't "close the moment you write something wrong": committing a bad value gives 0 diagnostics and the canvas updates normally, then **on the next load** an error appears and `scene` becomes null, and in that session it doesn't recover even if you revert the value (diagnostics aren't recomputed).
>
> Measured: dispatch an undefined variant → 0 diagnostics, scene of 18 nodes is fine → reload the same source → `E204/error`, `scene: null` → still `scene: null` after restoring the value.
>
> So the risk is **"silently creating a file that can't be opened"**, and because there is no immediate feedback, the closed-value-set strategy matters even more. For values that produce no diagnostic but break rendering (0 or negative size: the schema has no minimum), the inspector enforces the lower bound.

**Node inspector Step 2 (variant and icon)**: only closed value sets are exposed, so a bad value can't be created. The variant candidates are the 4 built-ins + `doc.variants` (split into a pure helper, `variantOptions`, and tested), and the icons are the 16 pack keys. The reason for distinguishing 3 icon states (`Auto` = delete the field / `None` = empty string / `Custom` = a key) is that the `??` in `resolve` lets an empty string through, so **only an empty string** beats the variant icon and the automatic inference from the id.

3 UX defects caught with direct probes during implementation: on containers "Auto" effectively meant "None" but the UI didn't look that way (id inference is `autoById && isLeaf`, so leaves only); with aliases (`rds`→`aws/rds`) the document value and the effective key looked different; and **switching to "Custom" made the icon jump to the first pack key (`anthropic`)** (fixed to write out the icon currently shown).

**Visual ring for the selected node**: `LeafNode`/`ContainerNode` take RF's `selected` prop and draw a 2px blue `outline` (both components destructured only `data` and threw `selected` away). At the same time the `Canvas` props were narrowed to one pair, `selection`+`onSelect`: the 3 channels `selectedEdgeId`/`onSelectNode`/`onSelectEdge` were out of step with App's single state, and that dual channel is where the "selection doesn't work at all" bug came from.

**Inspector structure cleanup (prerequisite for Step 3)**: handled the 3 quality points left by the Step 2 review. Text commit and select/segment each implemented "same value → no-op" and the dispatch point on their own, now merged into one; the growing `NodeInspector` (249 lines) was split into a shell (66 lines) + 3 sections; and the edge's attachment side and routing button rows and the node's 3-state icon button row were unified into a shared `SegmentGroup`. It's a pure refactor, so not an ADR subject (by the criteria in [`docs/adr/README.md`](docs/adr/README.md)).

> [!warning] The "unification" broke a rule — 2 regressions caught by review
> While gathering the no-op decision into one place, the **default → delete-field conversion was put before the comparison**. The comparison then becomes `undefined` (the value the UI made) vs `"auto"`/`""` (the value written in the document), so **a commit goes out even though the value is the same**:
> - Pressing `Auto` again on a `fromSide: auto` edge gave 1 phantom history entry + loss of the redo stack (reproduced in a real browser; 3 agents pointed it out independently)
> - Committing with the input left empty on a node with `label: ""` **deletes** the field, so the label becomes the id (HEAD is a no-op)
>
> My first browser verification passed because it pressed `Bottom` twice (= a non-default value). The trap was **only in the default slot**.
>
> Fix: gather the decision into one function in `inspectorEdits.ts`, `planCommit(projection, document value, UI value)`, and compare **after folding both sides through the same projection**. Each control picks its projection explicitly (`blankAsAbsent`/`autoAsAbsent`/`defaultAsAbsent`/`asWritten`), because it has to be visible that the icon is `asWritten` (it's the only field where an empty string means `None`, so folding it collapses the 3 states). Sections pass a **plan**, not a value, and the shell is the only dispatch point. studio has no component test infrastructure (vitest `environment: "node"`), so the UI path can't be run directly; the broken decision was pulled out into a pure function and pinned with 5 regression tests.

Removed along with it: the second guard in `EdgeInspector.setSide` (`current === "auto" && opValue === undefined`) was **unreachable dead code**. `resolve` fills `fromSide ?? "auto"`, so `def[field]` is always defined, and in that case the first guard already catches it. However, the comparison that replaced that first guard is what created the regressions above.

The review also left this: the edge `Routing` segment has **no slot to go back to the default**. There is no choice corresponding to the attachment side's `Auto`, so once you pick one there is no way in the UI to remove it from the document (listed as unimplemented in [[03-ux]] §1.5).

**Node inspector Step 3a (size and tags)**: added a size row (`Auto`/`Custom` + w·h) to `Shape` and a tags chip input to `Meta`. Removed the size display from the read-only `Placement`: §1.5 puts size under `Shape`, and showing the same value in two places is duplication.

With object and array fields arriving for the first time, the comparison in `planCommit` changed from `===` to a **structural `canonicalJson` comparison** (the same function as core's `docHash`, so "the inspector sees the same value" and "the store sees the same document" can't diverge). With `===`, two `{w:120,h:80}` always look different and every commit goes out. A different key order still counts as the same value.

Unlike the icon, `size` has **2 states**: `size: "auto"` and an absent field mean exactly the same thing in `normalizeSize`, so picking `Auto` again doesn't touch the document (it doesn't delete a `size: auto` a person wrote). The commit timing machinery (draft ref+state, blur|Enter, Esc, IME) was extracted into `useCommitDraft` + `CommitInput` so that text and number inputs use the same implementation.

> [!tip] What was settled by measurement (Step 3 reconnaissance)
> - **io needs no changes**: running all nodes of both fixtures × 17 Step 3 fields = 442 ops gave 0 cases of YAML corruption and 0 semantic mismatches against `core.applyOps`. It takes the same `setMapField → yamlFlow` path that `position` and `waypoints` already use.
> - **A size change re-runs ELK**: the cache key is `model.docHash` (hash of the whole document), so any field invalidates it 100%. Confirmed in a real browser that going from node 160→260 re-places the parent container and siblings together.
> - **size has no diagnostics at all**: the schema has no minimum for w·h, so `{w:0,h:0}` and `{w:-10}` go straight out as rects. The inspector's `MIN_SIDE=8` is the only line of defense. `size: {}` and `{w:100}` (h missing) make ELK crash with `E999`; the commit path always fills both axes, so the UI can't create them.
> - **tags aren't just for display**: a view's `match.tags` selects nodes by this value (adding the tag lifts the dim in that view, pinned by a test).
> - **`dispatch` doesn't run validate again**: see the correction block above. A bad value stays silently in the file and blows up on the next load.

> [!warning] 1 regression caught by review — the same trap for the 3rd time
> The `Custom` segment was **not idempotent**. The seed was always taken from "the size currently drawn" (scene rect), so when the rect didn't reflect the document value, clicking again overwrote the user's value: **on a collapsed container, 732×144 was destroyed to the 160×84 size of the collapsed card** (reproduced and fix confirmed in a real browser). 4 of 5 lenses pointed it out independently.
>
> Why my first verification missed it: it no-op tested only a repeat click on `Auto`, not on `Custom`. And on ordinary nodes where the rect matches the document value the bug doesn't show; it appears **only when rect ≠ def.size** (collapsed, stretched, fractional).
>
> This makes it the third "reselecting the default slot isn't idempotent" (attachment side `Auto`, `label: ""`, and now this). The first two applied the projection to only one side; this one **took the seed from the render instead of the document**, a different cause, so `planCommit` didn't prevent it. Pinned a regression test in `inspectorEdits.test.ts`.
>
> Also fixed: the lower bound applied only to the edited axis (the other axis passed unchecked); input rounding made "retype the shown value → commit" happen on documents with fractions; the old draft came back on `Custom`→`Auto`→`Custom`; wheel scrolling over a number input silently changed the value; a dead `sceneNode` prop in `NodePlacementSection`; an unnecessary `as Parameters<...>` cast.
>
> **The first fix was incomplete too**, and adversarial review caught it. Changing the seed to `document value ?? render` blocks **only the repeat click**; a genuine `Auto`→`Custom` switch on a collapsed node still pins the preset size (there is no document value, so it is seeded from the render = the collapsed card). A warning text wasn't enough, so **the size row itself is now disabled while collapsed**, and the display shows the document value instead of the rect. Reproduced in a real browser: on a clean fixture, select `svcs` (Auto, 732×144) → collapse → click `Custom` → **0 commits** (undo stays disabled); expanding makes it editable again with the lower bound 716×128.
>
> Left as is (not fixed, observed): if you click a segment while an input holds an uncommitted draft, blur→commit and click→commit each go out, giving **2 history entries** (the final state is correct, but it takes 2 undos). This comes from the browser dispatching blur before click, so tidying the draft can't prevent it. It's a narrow path, so the code wasn't contorted for it.

> [!warning] Separate defects found by reconnaissance — outside this scope (filed as follow-ups)
> - **`badges` has 0 consumers**: `SceneNode` doesn't even have the field, so neither react nor export renders it anywhere. §1.5 requires it, but adding an editing UI would make it a field where "the value is saved but the screen doesn't change" (the same trap as with icons). It was **deliberately excluded** from Step 3.
> - **The object form of `layout.padding` is ignored**: the schema says `{top,right,bottom,left}`, but `normalizePadding` reads `p.t/p.r/p.b/p.l`. Padding in a document written per the schema silently has no effect.
> - **layout never reads `layout.justify`**. `layout.align` is for row/column only (grid ignores it).
> - **`header.place: "outside"` is respected by layout but ignored by `ContainerNode`**, so the header overlaps the first child (the fixture's `cloud` actually uses this form).
> - **Using `layout: {mode: grid}` without cols gives E101+E104 on the next load** → scene null. The layout mode segment must write cols **together** when switching to grid (`node.set` replaces the whole top-level key, so a merge is needed; measurement confirmed that `{mode:"row"}` wipes gap and padding).
> - **A partial object `gap: {x:10}` produces NaN coordinates** (legal in the schema, 0 diagnostics).
> - **The N in the `+N` badge is defined three different ways**: the implementation = number of direct children, 03-ux §5.2 = number of hidden children, 02-boxmodel §4 = number of descendant leaves.

**Cleanup of spec↔engine mismatches (#17 #19)**: of what reconnaissance found, the ones blocking inspector progress were closed first.

- **The padding key mismatch was the implementation being wrong**: two document contracts (the 01-schema §2 table + the JSON schema) agree on `{top,right,bottom,left}`, but `normalizePadding` read `{t,r,b,l}`, so padding written per the schema was **ignored with no diagnostic**. Fixed to read the document form, keeping the internal `{t,r,b,l}` (content-box); the two forms are deliberately different layers. The `{t,r,b,l}` sketch in 02-boxmodel, which could have been cited as grounds, is an **abandoned draft** (the `sizeMode`, `minSize` and `maxAutoWidth` in the same block aren't in the final schema, and `header.place: border` was retired by R14), so that section got a warning that it is not a contract. Also: partial specification is allowed (stated in the spec) + fixed `defaults.layout.padding` being discarded entirely when it was an object.
- **`header.place: "outside"` overlap**: layout respects outside and reserves no header height (the first child sits at the top padding), but `ContainerNode` ignored place and drew the header inside the box, covering the child (14px measured on a row container). The header was moved above the box, and `HEADER_HEIGHT` 30→28 to match layout's `HEADER_LINE_H`. The fixture's `cloud` uses this form; confirmed in a real browser that it sits outside the box. (Why the overlap didn't show in the fixture: free mode + ELK placement left 231px of slack. The failing combination is `row`+`outside`.)
- **`layout.align` default**: document "center" vs engine "start" → **the document was fixed**. Changing the engine would move every existing document's render (determinism hashes, SVG goldens), and no R decision requires center. The table also states that grid ignores align.
- **Layout never reads `layout.justify`** → marked unimplemented in the table; implementing it is a separate item (#22). It only becomes meaningful on fixed-size containers, and Step 3a opened that combination.

**Node inspector Step 3b (container `Layout`)**: mode segment (Free/Row/Column/Grid) + gap, padding + align. The section isn't drawn for leaves (W304).

This is **the first case that needs a merge**, so `mergeInto` was created: `node.set` replaces the whole top-level key, so if one control sends only its own key, the sibling keys disappear. `undefined` deletes a key (a spread can't express that: the key remains as `undefined` and `null` goes out to the source), and if the result is an empty object the field is removed. This is the spot 03-ux §1.5 had announced with "the remaining half is merging".

**Switching to `Grid` writes `cols` together**: this was the key risk of this step. A grid without cols is quiet at commit time, then on the next load E101+E104 make scene null. The default is `⌈√(number of children)⌉`. A store test guards it by **revalidating the source** (looking only at dispatch diagnostics can't catch it, so the opposite test, "writing without cols breaks it", is kept alongside).

Confirmed in a real browser: `svcs` (row, gap 20) → switch to grid → cols=2 written automatically + **gap 20 preserved** + children re-placed 2×2 + 0 diagnostics → switch to free (layout deleted) → 1 undo restores grid+cols+gap. Also confirmed that the align segment is hidden in grid and that leaves have no section.

**Collapse default (Step 3b follow-up)**: I thought §10.1 and §1.5 conflicted, but **on rereading there was no conflict**: §10.1 is a *canvas* gesture (session), while §1.5 is the *inspector's* toggle for the document **default**. They are two different features with the same name, so both were implemented as written.

The actual problem was narrower: the session override has top priority (R20), so on a node you had toggled once, editing the document value didn't change the screen, and **there was no path at all to clear** the session value (only set and read).

> [!note] Decided not to clear the session value as a side effect of a document edit
> Clearing it looks convenient, but it is wrong in this scenario: **setting "collapsed by default" on a container you have expanded and are working inside must not close it on screen.** The default is about *the next time it's opened*. Instead, the effective state and its source are shown (`Now collapsed ← session`), and **only when it is a session value**, `Clear session value` is offered as an explicit action (view values belong to view editing). Added `clearSessionCollapse` + `collapseOrigin` to the store; neither touches the document, so no dirty state or history is created.
>
> `Expanded` (=false) is projected to field deletion: the fixture's `collapsed: false` is a line a person wrote, so reselecting must not delete it. **The same pattern for the fourth time** (attachment side auto, label "", size auto, collapsed false), so the machinery is now all in place and it took one projection line.

4-step trace in a real browser: collapse via session (`← session` + button appears) → set the document default to `Collapsed` (**screen unchanged**, source still the session) → `Clear session value` (source and button disappear, stays collapsed by the document value) → `Expanded` (expands immediately and the 4 children return). Also confirmed that when nothing is masking it, a document edit takes effect right away.

**Resize handles (§3.2)**: attached with RF's `NodeResizer`. The library handles the handle interaction and **the studio decides the policy**: 8 handles on leaves / only the 4 corners on fixed containers / none on auto or collapsed containers, plus an explanatory tooltip.

Wiring structure: node components **don't know about the store**. Canvas injects `data.resize` (lower bounds) only into selected nodes (the same place that injects `selected`), and RF passes the result back as `dimensions`/`position` changes in `onNodesChange` (`resizing: true` = dragging, `false` = finished). It's the same structure as receiving drags through `onNodeDrag`/`onNodeDragStop`.

To **share the lower bounds with the inspector input**, they were extracted into `nodeSizeBounds.ts` (leaf 8px, container = bbox of its children = R16). If the two input paths diverge, a value entering through one bypasses the other's rule, and size has no diagnostics, so the UI is the only line of defense. Measured: dragging a container smaller than its children stops exactly at the children's bbox (988×340).

Handles that move the origin (top and left) also commit `position`, **only when the parent respects positions** (row/column/grid parents ignore them with W303, so no dead values are written). Size and position are bundled into one array dispatch, so a single undo reverts both (confirmed by measurement).

> [!note] Caught in a real browser — container handles couldn't be grabbed at all
> The root of `ContainerNode` has `pointer-events: none` (the empty interior must pass through to the pane), so the descendant handles inherited it. Leaf roots aren't none and show no symptom, so testing only leaves would have missed it. Fixed by setting `pointerEvents: "auto"` explicitly in the handle style.
>
> The same verification also found that **the inspector panel covers the right-hand handles** (floating overlay, `zIndex: 20`): a node at the far right has its own handles covered the moment it is selected. It's a panel placement problem rather than a resize defect, so it was handled as a separate item (below) and resolved.

**Inspector docking (§1.1)**: moved the floating overlay to **a 304px column next to the canvas, on its right**. The resize verification above confirmed it blocked real operations, so it was handled right away: §1.1 had drawn it as a side column from the start, and the overlay was a reduced v1 implementation.

It collapses with `Mod+Alt+B` / the `Inspector` toolbar button, and the collapsed state stays in localStorage (as §1.1 specifies). Collapsed, it is 0px with no icon strip, so those two are the only ways to restore it.

**The column stays even with no selection**: adding and removing it with the selection would change the canvas width on every selection and shake the diagram left and right. Selecting is not an operation that moves the view. With no selection, a hint is shown (the document editing mode of §1.5 is unimplemented). The `✕` in the panel header was narrowed to mean **deselect** (distinct from collapsing the column).

Measured: canvas 0–428 / column 428–733 (305px); the inspector is no longer a descendant of the canvas · **all 8 handles clickable** on nodes in the canvas (before, the 3 on the right were blocked by the panel) · when collapsed, the canvas takes the full width (733) · stays collapsed after a reload · `Mod+Alt+B` brings it back. Edge selection appears in the same column too.

A remaining property (normal): if a node extends past the canvas's right boundary, you can't grab the handles on that side, but that is because the node is **off screen**, so you pan (same as at the left and top boundaries). It differs from the occlusion that selection used to create.

**Bottom status bar (§1.6)**: left (cursor position, selection, zoom) │ center (validation state, click → diagnostics panel) │ right (file watch and save state, current view). `Diagnostics N` moved here from the toolbar to reduce clutter.

**Two spec items were left out on purpose** because there is nothing behind them (the same judgment as with icons and justify): the `Snap: 8px` toggle has **no global snap setting** (the 8px of waypoint dragging is a constant of that editor), and `Focus mode` has a `viewState.focus` that **nobody reads** (N-hop focus is unimplemented). The `zoom %` click menu is also unimplemented: it needs a channel for imperatively controlling the RF viewport.

Cursor and zoom are RF internal values, so they are received by a **dedicated tiny store** (`canvasReadout.ts`): putting them in App state or editorStore would re-render the canvas along with them every time the mouse moved. Positions are reported rounded to integers.

> [!warning] The same verification caught 3 narrow-width defects
> 1. **Toolbar buttons overlapped and clicks landed on the wrong button**: the toolbar was designed to scroll with `overflowX: auto`, but the buttons had no `nowrap`, so their text wrapped, the button height exceeded the header (48px) (measured `y:-5, h:58`) and covered the neighbors. Clicking a view chip pressed `Hide`.
> 2. **The view chip container clipped its own children**: the header and the chip container were **both** horizontal scrollers, so a chip pushed outside had a rect but couldn't be hit-tested. Unified into a single scroller, the header.
> 3. **The canvas was squeezed down to 107px**, in a 733px viewport with both the inspector (304) and diagnostics (320) open. Eased with a `minWidth: 320` lower bound; the narrow-width chrome collapsing that §1.1 specifies is filed as #26.
>
> 1 and 2 occurred only below the spec's minimum width (1280), but they **kept getting in the way of my verification**: when view switch clicks didn't work, I first suspected a status bar bug. Confirmed everything works at 1440×900 (canvas 1135 + column 305, no toolbar overflow).

**Source panel phase 1 (§2.1)**: read-only + live sync. Toggled with `Mod+\` / the toolbar `Source` button (kept in localStorage), docked on the right **inside the canvas area** (per §1.1; the inspector is the column outside it), 40% of the canvas cell. CodeMirror 6 + YAML highlighting + line numbers + fold gutter (the stack the spec names).

Why this phase is worth having: the store already applies every edit to the source minimally with `applyOpsToSource` (P1: the source is the source of truth), so **just mirroring it demonstrates on screen "touch the canvas and the YAML changes like this"**. Measured: switching a node's size to `Custom` made `size: {w: …}` appear in place on that node's flow map line, and undo removed it (source line count 0 → 1 → 0).

Read-only turns off **both** `EditorState.readOnly` and `EditorView.editable`: turning off only readOnly leaves the caret and selection alive, so it looks editable, and turning off only editable lets programmatic transactions through (which is needed, since the source is swapped in from outside).

> [!warning] ⚠️ The paragraph above is **superseded** (2026-07-29, `afc779c`): `editable` is no longer touched
> Once the §2.2 reverse direction was added, the rationale became invalid: it is now a feature where the caret **must be alive**, and `editable: false` blocks focus and kills it. The current lock has 3 layers, `readOnly` + `transactionFilter` + removal of the history keymap. For the detailed rationale see the §2.2 section below and the `editableExt` JSDoc in `SourcePanel.tsx`.

> [!note] One limitation of the verification tool
> The browser automation's `cmd+backslash` sends keydown with **`key: ""`** (measured), so `Mod+\` couldn't be tested with a real key. The toggle and its localStorage effect were confirmed with a synthetic event (`key: "\\"`, one character). At first I suspected a bug in my handler, but the cause was that **my test string had 2 backslashes**.

**Selection sync canvas → source (half of §2.2)**: selecting a node or edge paints its definition block with an 8% tint of the selection color + a bar on the left of the lines, and scrolls to the first line. A container is one block including its descendants (measured: `svcs` → 10 lines, down to the child `clips`). An edge is its EdgeString line.

**The source map was exposed as a public io API**: `buildSourceMap(source) → {nodes, edges}`. io already handles `Node.range` for patching, so the only new thing is a thin wrapper, and edge keys are built with the same rule as `deriveEdgeId` (R26), so they mesh directly with the EdgeIds of scene/model.

> [!warning] A defect a real browser caught at the range boundary
> `range[1]` (value-end) is **exclusive** and on block nodes points **past the newline**. Using `lineAt(end)` as is picks up the next line, so **the highlight bled into the sibling**: selecting `svcs` painted the sibling `signin` too (11 lines). Fixed by stepping back one character to find the last line (10 lines), and io tests pin this property (`fixture[end-1] === "\n"`) and the exclusion of siblings.
>
> Had `range[2]` been used, trailing comments and blank lines would have been included and it would have bled further, which is why `range[1]` was chosen from the start.

~~**The opposite direction (source cursor → canvas) is unimplemented**: it is read-only (`editable: false`), so there is no caret and no cursor movement event. To be done with the source editing phase. So §2.2's `origin: 'sync'` loop prevention isn't needed yet either (one direction only).~~ → **superseded**: the reverse direction was implemented in `2bbbc34` and finished in `afc779c` (see the §2.2 section below). Loop prevention is implemented with a one-shot flag inside the panel (`selfSelectRef`).

**Source editing pipeline (§2.1 step 3)**: text change → 400ms debounce → `io.checkSource` (parse + schema validation, resolved down to diagnostic positions) → on success commit with `store.applySourceEdit`, on failure a yellow banner + lint gutter markers + `Source errors N` in the status bar. The header has `Lock` and `Apply to canvas`.

Key decision: **broken source never enters the store at all** (the candidate lives only in the editor). This is stronger than the wording of §2.1 ("the canvas keeps the last valid state"), because the store's `source` must always be valid so that saving never writes a file that can't be opened. It blocks at the root the source editing version of what was measured in this session, "bad value → scene=null on the next load + unrecoverable".

2 incidental fixes:
- **A new `source` kind in history**: same shape as a reload snapshot, but undo means something different (reload-undo raises the R32 conflict banner; undoing my typing is an ordinary undo). Confirmed conflict-free in a real browser.
- **dirty also looks at the source string** (OR `savedSource`): looking only at docHash, an edit that only changes comments appears "saved", and an external change silently overwrites it.
- Added `isContentEditable` to the global shortcut guard: CodeMirror is contenteditable and slipped past the existing INPUT/TEXTAREA guard, so Mod+Z inside the editor would have gone to the store undo and replaced the whole document.

Real browser (real typing): "FastAPI"→"TurboAPI", canvas updated after 400ms / broke it with "[" → banner + 2 markers + status bar count + canvas kept (store diagnostics read "✓ Schema valid", separate from the candidate) / a schema error path (losing the id key) is rejected the same way / Cmd+Z inside the editor is handled by CM history / undo outside the editor reverts without conflict / editing blocked when locked / "Unsaved" immediately on typing (candidate dirty) + "Unapplied source errors: N".

> [!warning] Adversarial review round — all 8 surviving findings fixed
> Reflected the surviving findings of a workflow review (5 lenses, 41 findings → 9 verifications completed, 11 died at the limit) and those I confirmed myself. The 4 core ones:
> 1. **checkSource propagated validate's TypeError**: an object edge without `to` (common mid-typing) killed the pipeline silently. io try/catch + a defense layer in applyNow. validate itself is #30.
> 2. **Uncommitted candidate × external change = typing destroyed without warning**: the symmetric hole of R32. `setEditingCandidate` is added into dirty → conflict banner. Pinned by a store test.
> 3. **Cmd+S inside the editor → the browser's "Save Page"**: the isContentEditable guard swallowed global shortcuts too. Only z is handed to the editor.
> 4. **CM history pollution**: a store→editor replacement could be revived by undo. addToHistory:false + a storeSync annotation (from a userEvent allowlist to the inverse approach, which resolves the omission of toggleComment).
> Others: joining §7.1 history (a 2s burst = 1 entry, confirmed against the spec text) · demoting existing syntax errors to a baseline (files with duplicate keys can be edited) · blocking R4 #tag loss · self-clobber in the commit's async window (appliedRef) · stale response guard · split out the forced scroll on every commit · moved the banner to the §2.1 top right (resolves overlap with the conflict banner) · stated the scope in the status bar's "Unapplied source errors: N".
>
> **Environment note**: CM's scrollIntoView runs in the measure phase (rAF), so it doesn't fire in the automation panel (hidden tab, rAF stopped): the same ENVIRONMENT-BLOCKED class as RF edge mounting. I misdiagnosed it once and added an rAF split "fix", then reverted it after establishing the cause. Verified by the fact that the moment a screenshot makes the panel render, rAF runs and the scroll executes.

**§2.2 reverse direction (source caret → canvas selection)**: caret move → 150ms debounce → `io.findSpanOwner` → canvas selection. Two-way selection sync is complete.

The key is **"the innermost"**: a container span wraps all its descendants, so a simple containment check always gives the top container (measured: the `series` line, contained 4 deep → the leaf is selected). Loop blocking blocks **only the scroll** and still updates the highlight (otherwise every time the caret is put in the middle of a block it rewinds to the first line, making the lower part impossible to edit. Measured: 10-line highlight + scrollTop 768 unchanged).

> [!warning] Adversarial review round — surviving findings applied
> 1. **The asymmetry that highlighting is per line but reverse lookup is per character** broke real use: a span is the YAML value range, so the `- ` bullet, indentation and trailing comments were outside it, and pressing `Home` inside a highlighted line cleared the selection or jumped to the parent (**all 32** fixture definitions; edges on both Home and End; edges were worse since no container wraps them). The rule was redefined as **line specificity first, then character hit within that**. Looking at the character hit first lets the parent win, because a child's bullet lies within the parent's character range (measured: Home on `- id: svcs` → `app-server`). As a regression guard, Home on every definition is swept.
> 2. **Putting `origin` in the selection state made the suppression permanent**: a node picked by caret kept its scroll blocked even after closing and reopening the panel, so the highlight stayed off screen. Moved to a **one-shot flag** inside the panel (measured: caret selection stays at 0 → scrolls to 1034 on reopening).
> 3. **Domain mismatch in the duplicate suppression comparison**: the owner **before** narrowing was compared with the selection **after** narrowing, so inside a collapsed subtree the comparison failed forever and a reselect and re-render went out every 150ms. Narrowing was brought into the panel (`narrowTarget` prop) so both are compared in the same domain.
> 4. **The lock killed half of §2.2**: `editable:false` removes contenteditable, so with no focus there is no keyboard movement and the native caret is invisible. The first fix (`drawSelection()`) was **ruled ineffective by a review that measured it over CDP** (CM only reveals `.cm-cursor` under `.cm-focused`, and `editable:false` blocks focus, so it is `display:none`). I had written a promise in a comment that couldn't be kept, so I removed it and **flipped to turning on only `readOnly`**: a feature now needs the caret alive, so the original rationale ("it looks editable") is invalid.
> 5. **The lock leaked through `undoSelection` (`Mod+U`).** I got this wrong once here: at first I concluded "`undo` doesn't check readOnly" and added a `transactionFilter` on that basis, but the review put the dist code in front of me and showed it was **false** (`cmd(side, selection)` → `if (!selection && state.readOnly) return false`, `undo = cmd(0, false)`). The 3670 → 3668 I measured wasn't CM undo: the **toolbar (store) undo** had reverted the source and it came in through sync (misattribution; I had already diagnosed the same misattribution in another test but failed to apply it to this one).
>    The real hole is `undoSelection = cmd(0, **true**)`: `!selection` is false, so it **passes the readOnly gate**, and history's `pop` creates the transaction with `filter: false` (the only place in all of `@codemirror/*` that uses this escape hatch), so it **passes transactionFilter too**. Measured: after editing, lock **without changing the selection** and press `Mod+U` → 3673 → 3670 (edit lost). With one selection change in between, `pop` takes the selection-only branch and doesn't leak, so the first attempt, which gave focus with a real click, didn't reproduce it; the review's analysis of the mechanism was more accurate than my measurement.
>    The way of blocking it changed too: a filter **structurally** can't catch history, so **the history keymap is removed entirely while locked** (blocked at the entrance). The filter stays, with its role honestly narrowed: a layer that enforces the lock invariant against *programmatic* dispatches that don't check readOnly. Measured: `Mod+U`, `Mod+Z`, `Mod+Shift+Z` and `Mod+Y` all leave the document unchanged.
> 5b. **The price was that `Mod+Z` became a dead key**: CM doesn't handle it because it is readOnly, and App's global guard yields undo to CM for contenteditable, so nobody handled it (measured by the review). It now reads `data-af-locked` so as not to yield while locked: the only meaning of undoing the document while locked is the store undo. Measured: 3670 → 3667, lock kept.
> 6. A path where the deferred reverse lookup interpreted the caret after an external reload and cleared the selection: clearing only the flag **lets an already queued timer escape**. The timer is cancelled too. The inspector blur commit takes 17~22ms, so it always arrives before the 150ms caret debounce, making this an **always-taken path** (reproduced with one click).
> 7. **Full-text replacement preserves the caret**: replacement rewound the caret to 0, so every time one character was fixed on the canvas or in the inspector, the place you were reading in the source jumped to the top of the file.
> 8. **The root was full-text replacement, so it was changed to the minimal contiguous range.** ①②③ run on one thread: with full-text replacement CM can't map the caret and rewinds it to 0 → ① restoring the absolute offset became necessary → ② that clamp used `source.length`, which **killed the app on CRLF documents** (anchor outside the document → synchronous RangeError → empty `#root` + unsaved work lost) → ③ because of that risk even the in-flight caret timer was cancelled, which **swallowed §2.2 clicks on an always-taken path** (the review caught it as high). With a minimal range CM maps the caret by itself, so ①②③ all disappear. `minimalChange` + 7 tests (including 300 random cases).
>    Measured: caret on line 63 + toolbar undo (3681 → 3667) → caret 2266 → **2252** (moved exactly by the deleted amount, more accurate than a clamp) / after editing a label, click the `encoder` line without Enter → **the selection follows to encoder** (the swallowing is fixed) / `Mod+U` while locked stays at 3672 (leak still blocked) · `Mod+Z` is store undo, as designed.
> 9. **`appliedRef` is single-use**: if it isn't cleared, when the store source becomes equal to that text again the replacement is skipped and the editor shows stale content indefinitely (pointed out by review).
>
> The broader problem that CRLF exposed (the assumption that editor↔store strings are identical) needs a line ending policy decision first, so it is filed as #32.
>
> Incidental: the `typecheck` script omitted the studio tsconfig, so it was a partial check (`verify` looks at both). It was a trap, so the scopes were aligned.
>
> Alias nodes (`- *alias`) not being in the source map at all, so two-way sync doesn't work for them, falls under the still-open anchor policy (#9) and is recorded there; `checkSource` also lets them pass silently.
>
> **Environment**: **changes to CodeMirror's extension set aren't applied by HMR**: an EditorView created once with `[]` deps keeps the old `updateListener` closure. Because of this I spent 30 minutes on the misdiagnosis "caret sync doesn't work at all" (fine after a hard reload). The automation console reader also showed every message twice, and I misdiagnosed once more as "double execution" (`[vite] connected` twice too, same viewTag).

**Don't select what isn't on screen** (`selectionVisibility.ts`): the invariant "the selection is on screen", which came free on the canvas click path, broke on the source path. Measured ghost state: in the overview view, clicking the `series` line, a descendant of the collapsed `svcs` → only the status bar says "1 node selected", with no ring, inspector or handles. Narrow to the definition's **current stand-in on the canvas**: a node to its nearest visible ancestor (the inverse of collapse lifting), an edge, when merged, traced back through `SceneEdge.sources`. Learned by measurement: an edge that was only lifted keeps its id (`svcs->apigw~0` → only from/to change), so no substitution is needed, and merging happens only when two edges are lifted to the same container (the fixture has none, so it is tested with a synthetic document). An edge inside a collapsed container has no stand-in, so the selection is cleared.

With an uncommitted candidate the map is out of step with the caret, so the reverse lookup is **deferred** and done after the commit. The side effect came out right: renaming an id in the source makes the selection follow the renamed node (measured `channels`→`magazine2`). Mounting alone does no reverse lookup (when the panel opens, caret 0 is outside any definition, which would silently clear the canvas selection). Outside a definition (`meta:`/`version:`/blank line) the selection is cleared: a choice that keeps the caret ⇒ selection mapping total. Camera sync is off by default in the spec and there is no settings UI, so it is unimplemented (the current behavior is exactly off).

**Palette phase 1 (§1.1 w=248, §1.3 tab A `Basic`)**: left column (Mod+B, localStorage, restore button in the toolbar) + 5 items (empty node / free, row, column and grid containers). **While this was missing, the only way to add a node was typing into the source**: the canvas had no entry point for creation at all.

Click = center of the viewport (without a position ELK puts it somewhere and you wonder "where did it go"); drag = drop location (HTML5 DnD; the canvas inside the provider handles the screen→flow coordinate conversion). **Drop over a container = its child**: pick the smallest-area container that holds the drop point and convert the position to be relative to the parent's content box (R10). Collapsed containers are excluded as targets (don't create where it can't be seen). **position is omitted for auto layout (row/column/grid) parents**: don't dirty the document with a field that will be ignored. On an id clash `-2` is appended; select right after creation.

Measured: click → viewport center (345,406 vs node 342,426) / drop on `svcs` → inserted after `clips` in the source's `svcs.children` + container width 176→219 + no `position` (`mode: row`) / 0 diagnostics / undo restores. 10 tests (pure helpers + `node.add` round trip + R10 positions + duplicate id + undo).

> [!warning] The cleanup review (4 lenses) caught 2 functional defects + 1 test hole
> - **Nothing could be put into an empty container**: `resolve` sets `isContainer` only when `children.length > 0` (measured: false for all 5 palette container kinds), so judging drop targets by that flag makes the containers you just created unusable. The check was changed to "has it **declared** itself a container" (whether the children key exists).
> - **`variant: band` was not for containers**: the built-in container variant is `container` (`band` is a tinted fill with opacity 0.5). I had confused it with the fixture's use of band.
> - **My regression test pinned the behavior the policy is meant to prevent**: with the policy assembly in the App component, the test built the op by hand and wrote `position` into a row container, and since `dispatch` doesn't run validate again it was green with no W303. It was pulled out into a pure planner, `planNodeCreation`, so that tests go through the policy (4 unimplemented features need the same policy: reparent, reparenting in the outline, duplicate, group).
>
> Cleanup: "does the parent ignore child positions", which existed in **four places in two notations**, was gathered into `core.ignoresChildPosition`. The complement form (`!== "free"`) is the notation that matches the engine (`mode === "free" ? placeFree : placeManual`); the enumerated form misses a mistyped mode and only the diagnostic stayed silent. The DnD MIME contract moved from the component to `nodeCreation.ts`, removing the Canvas→Palette dependency. The palette got `memo` + stabilized callbacks (60 re-renders per second during a drag: harmless with 5 items but wasted frames with a catalog of hundreds). The viewport center getter changed from assignment during render → registered once in an effect, and DOM reads were removed (uses the RF store's transform/width/height). Hover is done in CSS (which adds `:focus-visible`, so keyboard feedback comes with it).
>
> Follow-ups filed: #34 insertion index for drops into auto layout (02-boxmodel §39) · #35 export layout `contentOffset` + remove the studio mirror · #36 unify panel state in uiStore (prerequisite for #26).

**Drop into an auto layout container = insertion index (02-boxmodel §39, §132 — backlog #34)**: added `autoInsertionIndex` (`apps/studio/src/components/insertionIndex.ts`). Until then a drop into a row/column/grid parent only **omitted** `position`, so wherever you dropped, it **always went to the very end**. Now where the drop point falls among the siblings goes into the `children` order: the first real use of the `index` argument of `node.add`.

Compare **sibling midpoints** along the main axis (§132). row=x, column=y, grid=pick the row band, then x within that row (row-first). A simple scan is enough because `placeManual` accumulates the main axis only as `pos += mainSize + gap`, so **the sequence of midpoints increases monotonically in document order**: the `gap` value needn't be known, and a boundary exists even at gap 0. The return contract is exclusive: `null` ⇔ position drop / `number` ⇔ positions forbidden (§6 solution 4).

Three things determined the design:
- **Count by observation, not by definition**: don't recompute the placement constants; look only at the midpoints of the placed sibling rects. It doesn't depend on the `contentOffset` mirror (#35), so #34 and #35 are independent (the backlog's expectation "while doing #34 you'll touch the coordinate conversion again" didn't apply to the auto path).
- **Siblings hidden by a view are counted too**: layout doesn't know `ViewState`, so a hidden sibling still occupies its full slot and consumes a document index. Counting only visible children would shift the index. A test pins this path with `auth-view` + `others: hide`.
- **The return value is a product of counting, so it is always an integer in `0…number of children`**: for `index`, core (memory) and io (source) agree only in that range and above it, and **diverge for negatives** (measured: core does `splice(-1)`, one before the end, while io appends → saved with doc↔source out of step and 0 diagnostics. Backlog #11). The index is never produced by coordinate arithmetic, so it structurally can't enter that domain.

Measured (browser): dropping between `channels` and `wishlist` in `svcs` (row, child midpoints 368/548/728/908) → it slots in there at `index 2`, and the inspector shows `Position: Auto layout — row layout controls this (ignored)`, schema check passed, 0 console errors. +24 tests (507 passed).

> [!tip] Two safety nets were laid along with it — both verified with mutants
> - **`layout` had 0 grid goldens.** This index back-calculation rests on two layout invariants (array order = row-first / identical `rect.y` within a row = cells aligned at the top), and if layout quietly changed grid, **only the studio's index would go wrong and no test would cry**. Added a golden to `layout.test.ts` (cols 2, gap 10, cells of different heights mixed).
> - **io's equivalence property never once generated `index`**: `Cmd.j` was a dead field, declared but read by nobody, so **whether the middle insertion path keeps doc↔source equivalence had never been checked** (only append was swept). Put a non-negative in-range seed into `node.add` and added deterministic cases that insert index 0~4 + out of range into `svcs`. Verification: with a mutant that drops `op.index` in io's `addNode`, 4 deterministic cases + the property (immediately, on the first run) catch it. It's also correct that index=4 passes, since it equals append.

> [!note] What was left out of scope — added to the backlog as items
> **There is still no insertion line (placeholder line).** §132 and 03-ux §3.4 require a 2px bar: the index lands correctly but there is no preview. The palette uses HTML5 DnD, so `getData` is empty during `dragover` and the item is unknown, but **the line's position can be drawn without knowing the item** (reuse this function as is). Also, since `containerAt` picks the innermost container, **the only areas where an index can be specified are the header band, the padding and the gaps between siblings** (if a child is a container, a drop on it goes inside the child). The header band fills that role as a full-width insertion ruler, but without an insertion line it is a rule the user can't know.
>
> The `exclude`/`movingId` parameters were **not added**: #34 has no caller. Instead, the function comment carries a warning about the off-by-one contract of `node.move` (index refers to the list **after removal**, so moving backwards within the same parent slots in one position earlier). Design it together when the first consumer (canvas reparent) lands.
>
> Includes one adjacent one-line fix: `containerAt` **let every container pass for a NaN drop point** and picked the smallest-area node (boundary comparisons are all false on NaN, so it didn't `continue`). The insertion index sits on top of that parent, so it was blocked as well.

**The coordinate system contract in one place — `boxmodel.ts` (02-boxmodel §8, §40 — backlog #35)**: added `packages/layout/src/boxmodel.ts`. `@archflow/layout` exports `contentOffset(def, opts)` and `toParentRelative(parent, absolute, opts)`, and the studio mirror (HEADER_LINE_H, SUBLABEL_EXTRA_H, DEFAULT_PADDING_FALLBACK, `headerHeight`, `contentOffset`) was deleted.

> [!warning] It was a **defect fix**, not a cleanup — the mirror's comment described the risk in the future tense, so it was being missed
> The mirror **hardcoded the padding default as 16** and didn't read the document's `defaults.layout.padding`. layout, on the other hand, **uses** that value via `toLayoutOptions(doc.defaults?.layout)`. Measured:
>
> | `defaults.layout.padding` | layout offset | Round-trip conversion | After commit |
> |---|---|---|---|
> | unset / 16 | (16, 44) | (0, 0) ✓ | stays put |
> | **40** | (40, 68) | **(24, 24)** ✗ | (150,188) → jumps to **(174,212)** |
> | **`{top: 40, left: 8}`** | (8, 68) | **(8, 24) off** | differs per axis |
>
> In such a document, dragging a node inside a free-layout container or dropping from the palette **writes wrong coordinates to the file and the node jumps on the next compile** (02-boxmodel §6 S6-A). The mirror comment had narrowed the risk to **the constant side only** ("may drift if the `HEADER_LINE_H` value changes — known limitation"), but the actual defect was the padding source on the line next to it. The fixture's `defaults.layout` gives only `direction`, so all 483 tests were green.

The core of the fix is that `layoutCache` keeps `opts` **paired** with the rects: the inverse transform must use the **same** options that produced those rects, and assembling them separately would bring the same class of defect back. So `contentOffset` **takes no default argument**: with a default, this failure mode would survive inside the new API.

**Its home was decided to be layout** (not core). The function uses nothing beyond `NodeDef` + `normalizePadding`, so the facts of the code point to core, and all five packages depend on core, but core would win only if the render packages used this function, and they use **a different quantity** (below). The actual consumers are {layout, studio}, and layout owns the placement this function inverts. `boxmodel.ts` is kept free of elkjs with `LayoutOptions` type-only, so if a move is ever needed it is just moving the file.

> [!note] `HEADER 28` was not in 4 places but **2 + 2(+1)** — half of them must not be merged
> - **Coordinate system** (merged): `layout.ts` + the studio mirror. They were identical to the letter down to the 3 branches (`show:false` → 0 / `outside` → 0 for the header part / else `28 + sublabel?16`), and the only substantive difference was **the one line for the padding source**, which was the exact spot of the defect.
> - **Rendering** (kept, only commented): `HEADER_H` in `export/src/util.ts` (SVG strip rect, icon center, baseline) · `HEADER_HEIGHT` in `react`'s `ContainerNode.tsx` (header div height) · `headerHeight?` in `react`'s `hitModel.ts` (**0** production callers). The value the coordinate system uses is `headerHeight + padding.t` (44 by default), while rendering uses `headerHeight` alone (28): with a default padding of 16 they **never match in practice**. Merging them would not be a refactor but a change of render behavior (on a sublabel container the band would grow 28→44, yet no renderer draws a container sublabel, leaving an empty 16px strip → #40).
> - Also, **`export` and `react` don't depend on `@archflow/layout`**: adding it would pull elkjs (1.6MB, top-level import) into elk-free packages and clash with 06-export's budget of "no ELK included at all". The backlog's premise that "if layout exports it, the 4 places come together" did not hold.
>
> The repo has **no** `dependency-cruiser`/`eslint-plugin-boundaries` (04-architecture requires it but it isn't installed), so there is no automatic device preventing someone from wrongly unifying the 3 remaining places later. Each of the three files got a comment on "why it must not be merged", and the `boxmodel.ts` header lists them with their paths.

+26 tests (533 total): 17 in `boxmodel.test.ts` (synchronous numbers without ELK: padding source, 3 header branches, §40 inverse transform, negatives not clamped, R17 rounding), **the repository's first `layout(model, opts)` call** in `layout.test.ts` (until then all 14 calls passed no argument, so no package covered the `padding ≠ 16` path) + a symmetric matrix of 8 padding × header cases, 7 in `editorStore.test.ts` (round trip, per axis, **commit idempotence**, top level, sublabel, outside), 1 palette round trip. Mutant verification: reverting `paddingOf` to the hardcoded 16 is caught by **10 tests in 3 files** (5 unit, 4 store, 1 palette). Goldens, snapshots and fixtures unchanged: the fixtures have 0 `padding` keys, so structurally there is no reason for them to change.

> [!note] Promoted to separate items — backlog #40, #41, #42
> No renderer draws container sublabels (#40; first decide whether to fix rendering or coordinates) · outside header labels are not unioned into the export bounds (#41, S8-C; that they aren't clipped now is luck thanks to the 24 viewBox margin) · drag commit has no `ignoresChildPosition` guard, so dead coordinates remain under auto parents (#42; resize commit has it — the rubber-band node, S6-A).
>
> Wrong coordinates already in user files were **not migrated**: after the fix those values are interpreted against the larger, correct offset, so nodes in `padding ≠ 16` documents visibly move once (on the order of 24px). The fixtures have 0 `padding` keys, so the exposure is practically zero.

**CRLF round-trip preservation — only LF exists inside the app (backlog #32)**: added `packages/io/src/eol.ts` (`detectEol`, `toLf`, `restoreEol`). On the way in from disk (`load`, `externalChange`) the EOL is split off as a document property and folded to LF. The only way out is `save()`, so it is restored there. EOL knowledge lives only in **the one `eol.ts` + the one `eol` field in the store**.

CodeMirror folds **both** `\r\n` and a lone `\r` to `\n` when creating a document (the insert string of a dispatch follows the same rule), so the internal standard **can't be chosen: it has to be LF**. Keeping `toLf`'s terminator regex the same set as CM's `DefaultSplit` is the reason `eol.ts` exists, and that equality is checked by **calling CM directly** (`sourceEol.test.ts`).

> [!note] Why the boundary was put outside the store rather than in SourcePanel
> Then the defect disappears **without changing a single line** of the four equality comparisons in `SourcePanel` (candidate check, `syncCaret` reverse lookup guard, `[source]` early return, `appliedRef` own-commit skip), because "store source == editor doc" becomes true again. Putting it inside would institutionalize two offset domains **inside that very file with a crash history** (`b4bcd73`→`83ece81` was because of clamping across the two domains), and the io insertion defect would have to be fixed separately, splitting the owner of the EOL policy in two: the failure pattern of #35. `SourcePanel` only got a warning comment saying "another file establishes this invariant".

> [!warning] The backlog's own defect list was not accurate — 5 corrections from measurement
> 1. **The §2.2 reverse direction was not "completely dead".** The offset error is the accumulated CRs, so it **is proportional to the line number**: early definitions are right and later ones slide into a neighboring span (6 of 18 wrong). So the oracle of the regression test is not "the midpoint points to itself" (container spans wrap their children, so even with LF 4 of them give a child) but **"the EOL doesn't change the result"**.
> 2. **`dirty === false` right after `load(CRLF)`**: "the status bar immediately says unsaved" is not true. The exact symptom is "even after CM undo brings it back to the same as the store, the candidate doesn't go away".
> 3. **A fifth defect nobody had written down**: the `minimalChange` in `[source]` replaces **98.3%** of the document, the common suffix takes the last newline, and **the insert ends with a lone `\r`** → CM splits that CR into a line break and **one blank line is added in the editor** (3667→3668 characters, 101→**102 lines**). Opening a CRLF file, the editor content doesn't differ from the file "only in CRLF": it **has one extra character**, and the first source edit commits it.
> 4. **The rejected option A was already running silently**: today the first source edit turns 100 CRs into 0, and saving makes the file on disk LF.
> 5. **CR-only doesn't die silently; it fails loudly**: `load` gives `doc === null` + `E000`. With `"\r"` added to `Eol`, it now loads normally with 0 diagnostics and is restored to the byte on save. Without it, the store source stays folded to LF and one Mod+S destroys bytes that are preserved today.

Three core invariants: **(A)** the store source has no `\r` → `EditorState.create({doc: source}).doc.toString() === source`. **(B)** for a pure file, `restoreEol(toLf(raw), detectEol(raw)) === raw`. **(C)** `this.eol` is "the EOL that would be written if saved now", so it is updated **only at the disk entry points**: re-detecting in `ingestSource` (the funnel shared by undo/redo, source editing and patches) would let the user's first source edit replace the EOL. For the same reason `applyReloadTransition` **doesn't infer the EOL but takes it as a parameter** (the merged source of `resolveConflict("coords")` is a product of `YAML.stringify`, so it is always LF).

Detection rule: **LF is the default, and a non-LF needs a majority of all terminators** (there is no tie branch, so it is deterministic, and in the common case with no lone CR it equals VS Code's `crlf > lf`). "The first line break wins" was not adopted, because deleting the first line would flip the file's EOL.

+38 tests (571 total): 17 in `eol.test.ts` (detection table, idempotence, 6 kinds of pure file round trips, BOM, idempotent healing of mixed files), 21 in `sourceEol.test.ts` (2 invariants + 5 defect regressions + **a byte round-trip matrix per entry point**: load/externalChange/reload undo·redo/the 3 conflict modes + mixed healing + CR-only), 10 EOL canaries in io `roundtrip`. Verified with 3 mutants: removing the normalization boundary → **7**, removing the restore in `save` → **11**, `applyReloadTransition` re-detecting instead of using the parameter → **3** (exactly the `coords`/`externalChange` cases). Goldens, snapshots and fixtures unchanged.

> [!note] The honest price and the limits of verification
> **A file with mixed line endings is healed to the dominant EOL on the first save**: the only intended exception to P6. archflow itself was the only producer of mixing (the io insertion path), and this change stops that production. The YAML in the export HTML embed is always LF.
>
> **A CRLF smoke test in a real browser could not be done**: opening a file is the File System Access API's native dialog, which can't be automated. Only the absence of regression on the LF path was confirmed in the browser (18 nodes, schema check passed, 0 console errors); CRLF behavior rests on 21 store-level tests + 3 mutants. Those tests go through `MemoryFilePort`, so they cover as far as the port round trip.
>
> Promoted to separate items: **#43** EOL-aware io insertion (there are 0 live producers now, so fixing it would make code with no real use) · **#44** mixed-EOL diagnostic in `checkSource` · **#45** FilePort loses the BOM (`Blob.text()` strips it; an existing P6 violation independent of EOL) · **#46** EOL display UI (no item in 03-ux).

**Drop feedback — blue inset highlight + insertion line (03-ux §1.3, 02-boxmodel §132 — backlog #37)**: during a drag, the drop target container is marked with a blue inset border, and for an auto parent a 2px bar is drawn where the item will be inserted. `dropPreviewAt` (`insertionIndex.ts`) computes it, and `DropPreviewOverlay` (`Canvas.tsx`) draws it in flow coordinates with `ViewportPortal`.

> [!note] When I filed the backlog item I had mixed up two spec clauses — reread and separated them
> What **03-ux §1.3 (line 93)** requires of the palette path is *"the drop target container gets a blue inset highlight"*. The *2px vertical/horizontal bar* of **§3.4 (line 466)** is specified for **dragging an existing child** (reorder mode = #42). Naturally so, since at the time the spec was written a palette drop had no index meaning: #34 changed that.
>
> So both were put in, because they are **complementary**: the highlight says "into this container" and the line says "at this position". With only the highlight, the index meaning #34 created stays invisible; with only the line, feedback disappears for free parents (where there is no line).

It is built so that **the index and the line structurally cannot disagree**. The slot calculation and the choice of "the lane to compete in" are in one place, `resolveLane`, and both the index and the line are derived **from that one lane**: in two places the same calculation would exist twice and one could be wrong (#35 was exactly that failure). This matters especially for grid: the line must cover **only the row** the index picked, so that it doesn't look as if the item goes into another row.

The line geometry is a **segment** (`InsertionLine { axis, pos, from, to }`) with no thickness or color: those are rendering concerns. So the child reordering of §3.4/#42 can reuse this function as is. The main-axis position is the leading edge of the first sibling at the very front, the trailing edge of the last sibling at the very end, and in between **the center of the gap between the two siblings**. The cross-axis range is **the bbox of the siblings in that lane** (not the parent's content box): when `align` moves the cross axis, the line has to follow the siblings.

Incidental cleanup: moved `containerAt` from the palette module to `insertionIndex.ts`. The #34 review pointed out that "consumers need **both** `containerAt` and the index function", and #37 proved it (the renderer has to know the highlight target and the line position together). That module now owns all of "where does this drop land". The point-rectangle comparison was also merged into `isOutside`: `containerAt`'s candidate filter and Canvas's **dragleave guard** use the same calculation.

Two traps of the DnD lifecycle were handled. **`dragleave` also fires when entering a child element**: trusting it would make the line flicker every time the pointer passes over a node card, so instead of `relatedTarget`, the judgment is whether the pointer actually left the canvas rectangle. **`dragend` fires on the drag source and never reaches the drop target**: on ESC cancel or a drop outside the window, neither `onDrop` nor `onDragLeave` arrives, so `dragend` is received **on window** (it bubbles, so it is cleared wherever the drag ends). The dragover computation is throttled with rAF, and the **live reflow** that §132 forbids is not done (only a line is drawn, without pushing siblings).

+21 tests (592 total): numeric goldens of the line geometry (line positions for index 0~4 of a row **288/458/638/818/988** · the cross axis is the siblings' bbox, narrower than the parent · axis switch for column · **grid covers only that row** · no line for position drops · an empty container has index 0 but no line · monotonic coupling of index ↔ line) + 4 `isOutside` boundaries. Mutant: computing the line from a **different lane** than the index is caught by 4 tests.

> [!warning] Scope and limits of the real-browser verification
> In a live drag it was **confirmed by DOM measurement**: the highlight is inset inside `svcs` (462,541,447,88) at (464,542,447,88), the line stands at **684, between** `channels`'s right edge 679 and `wishlist`'s left edge 691, **2 screen px** wide, and both are `pointer-events: none`, so they don't intercept the drop. The thickness is corrected with `max(2, 2/zoom)`: drawn at 2 flow units, it would be 1.24px at 62% zoom and practically invisible.
>
> **The lifecycle transitions (preventing dragleave flicker, dragend cleanup) could not be confirmed in a real browser**: when the preview pane is hidden, `requestAnimationFrame` is throttled and observation is blocked (the same class of constraint that makes `verify:goal` leave L3 as ENVIRONMENT-BLOCKED). So the part with real logic (`isOutside`) was pulled out as a pure predicate and pinned with unit tests; the rest is wiring. If a manual check is needed, drag a palette tile into a container.

**Dragging a child of an auto container = reorder mode (03-ux §3.4 — backlog #42)**: the drag commit **had no** `ignoresChildPosition` guard. The resize commit had it but the drag didn't, so dragging a row child left a `position` in the file that would be ignored, and on the next compile the node bounced back (02-boxmodel §6 S6-A, "rubber-band node"). The right handling is not to discard the coordinates but to **translate them into order**, so it was changed to `node.move`, and the 2px insertion bar of §3.4 is drawn during the drag (reusing #37's geometry).

> [!warning] My earlier report that "only the wiring is left" was wrong — io needed a fix first
> `node.move` was **re-serializing the node instead of moving it** (`toJS()` → remove → `addNode(JS object)`). Measured: the one flow line `- {id: series, label: series, variant: service}` becomes 3 block lines while the siblings stay flow, so the styles mix (3667 → 3695 bytes, and undo can't restore it). Reordering happens often by dragging, so that damage accumulates: **`node.move` itself had a P1 (minimally invasive writes) and P6 violation.**
>
> Added `relocateWithinParent`: for the same parent and a block sequence, it **lifts and moves the item's original text as is**. Within the same sequence the dash column is identical, so no re-indentation is needed, and comments, flow notation and alignment spaces all survive. A move that changes the parent has a different indentation and context, so the re-serialization fallback was kept for it (#47).

> [!note] Two traps that #34 had only foretold in comments are resolved here
> - **off-by-one**: added `exclude` to `insertionAt` so that the dragged node is **left out** of the sibling list when counting. The result is then directly in `node.move`'s index coordinate system (= the list **after removal**; core and io agree, measured), so there is no correction formula. Leaving the correction to the caller creates a silent bug where "it lands one position early only when moving backwards within the same parent". As a side effect, **detecting "same place" becomes clean**: inserting at k after removal restores the original position k, so `index === current position` means same place, and then no op is emitted, so an in-place drag creates no undo entry.
> - **Cycle into its own subtree**: narrowing the scope to reordering within the same parent fixes the parent, so `containerAt` is never called, and therefore that risk from §36 **structurally doesn't exist**. Cycles only arise in a reparent that changes the parent (#47).

The reference point of the judgment is the **center** of the dragged node: §132's "compare sibling midpoints along the main axis" pits midpoints against each other, and comparing by the top-left would judge a large node to be further forward than it is. Also, **live reflow structurally cannot happen**: `previewNodeDrag` only shifts the cached layout rects by a delta, so the siblings stay put and only the dragged node follows the cursor (the prohibition of §132, so there is also no S6-B, where the index judgment oscillates under the influence of its own reflow).

+17 tests (609 total): 11 in io `moveorder.test.ts` (original characters preserved · sibling alignment spaces preserved · order matches core in 5 cases · **round trip byte-identical** · no change in place · front↔end round trip · no change with 1 child · **a comment moves with its own item** · parent change falls back) + 6 `insertionAt` reorder tests (exclude creates the post-removal coordinate system · **the identity "same place = current position"** for all 4 children · computed index → `node.move` → order, no position, undo restores the bytes · the line too · null for free parents · when the only sibling is itself). 2 mutants: disabling `exclude` → **4**, removing the io text move → **7**.

> [!warning] Real-browser verification was not possible — RF drag can't be driven in this environment
> Synthetic pointer events don't start d3-drag (the node has the `draggable` class but `transform` doesn't move). This is exactly the constraint that makes `verify:goal` leave L3 as ENVIRONMENT-BLOCKED. So verification rests on 17 store- and io-level tests + 2 mutants: those tests cover `insertionAt` → `node.move` → order, absence of coordinates and undo bytes, so **the logic is covered and only the wiring (3 RF handlers) is unverified**. What to look at in a manual check: when dragging a child of a row container, does the 2px bar stand between siblings · on release, does only the order change with no `position` created in the file · when released in place, does the undo stack not grow.

**Container sublabels are rendered — header band = what layout reserves (02-boxmodel §8 — backlog #40)**: moved `headerHeight` up to `@archflow/core` so that the coordinate system, canvas rendering and export rendering use **the same function**, and the container header draws the sublabel as a second line.

> [!note] My wording when filing the backlog item, "neither has a basis in the spec", was wrong — there were four bases
> | Basis | Content |
> |---|---|
> | Schema | `sublabel` is a field common to all nodes; container + sublabel is a **valid document** (measured: 0 diagnostics) |
> | 02-boxmodel §8 | `headerH = 0 \| 28px for 1 line (+ extra with sublabel)`; it doesn't distinguish containers from leaves |
> | 02-boxmodel §8 | *"when the header **grows to 2 lines**, only contentOffset grows and child relative coordinates are unchanged — YAML diff 0"* → the coordinate system was **designed for** a 2-line header |
> | 03-ux §1.5 | Container inspector = **"same as leaf + `Layout`"** → sublabel is editable. The implementation does so too (`NodeIdentitySection` renders unconditionally, before the container branch; confirmed in the browser) |
>
> So choosing "don't draw it" (= layout drops the extra) would have required changing **both** the coordinate system design of §8 and the inspector contract of §1.5. Moreover, a coordinate change alters every container's `contentOffset` and moves how users' files render: bringing the renderers in line with the documented box model is a much smaller change.
>
> Severity: the user **could already enter it** in the inspector, yet the text appeared nowhere and there were 0 diagnostics (measured: the SVG has the label but no sublabel, strip height 28, layout reservation 60). What you typed silently disappears.

> [!tip] #35's "don't merge" is lifted here — that judgment was right at the time
> #35 split `HEADER 28` into "2 places for the coordinate system + 3 for rendering" and deliberately left the rendering side. The basis was that *"the renderers ignore the sublabel extra and draw 28"*, so the 28 for rendering and the 44 for coordinates were **actually different quantities**. Once #40 fixed that noncompliance, the three became the same quantity, so `headerHeight` was moved up to `@archflow/core` (everyone depends on core, and depending on `@archflow/layout` would pull elkjs's 1.6MB into elk-free bundles). The only remaining difference is that the coordinate system adds `padding.t`, and layout's `contentOffset` owns that. The only leftover is `headerHeight?` in `hitModel.ts` (0 production callers), and filling it with the core function is now the right answer too.

Rendering details: the icon and label baseline are relative to **the first line**, so they don't shift with or without a sublabel (a test pins that the baseline is identical). `header.place: outside` draws the band at **the same height** (44) but moved up: the judgment that it doesn't occupy interior space belongs to the coordinate system, so `headerHeight` doesn't look at `place`. An empty-string sublabel adds nothing (there is nothing to draw).

+16 tests (625 total): 6 in core `header.test.ts` (default, sublabel extra, empty string, `show:false`, show unset, independent of place) + 5 layout **relational invariants** (`contentOffset.y === headerHeight + padding.t` over 4 combinations × 3 paddings, + the outside exception) + 5 export tests (band 28/44, sublabel text output, **label baseline unchanged**, empty string). 2 mutants: if `headerHeight` drops the extra → **7**, if export drops the sublabel text → **1**.

**Goldens and snapshots unchanged**: the fixtures have 0 container + sublabel combinations, so this change is **harmless** to existing documents. That is the right property, but it is also why this defect wasn't caught by the goldens (the same class as #35's padding defect: if the fixtures never pass through the condition, coverage is 0).

> [!note] Real-browser confirmation — it worked this time
> Confirmed by taking **the user path as is**, entering a sublabel on `svcs` (row container) in the inspector: band 28 → **44** flow units, first child offset 44 → **60** (header 44 + padding 16), sublabel text rendered as the second line. Band (44) = offset (60) − padding (16), so **the empty strip is 0**; before the fix it was band 28 / offset 60, leaving 16px empty.

**Canvas reparent — moving between containers and escaping (02-boxmodel §1, §40, 03-ux §3.4 — backlog #47)**: `dropTargetAt` (a pure function) owns all of the judgment rules of §1, and Canvas commits the parent change + coordinate conversion as **1 atomic command** (op array = 1 undo entry).

The rules of §1 and how they are implemented: judge by the **center point** ("since it's the node center rather than the cursor, it is visually obvious where the box will go") · **exclude its own subtree**, preventing cycles at the root · **holding `Alt` = suppress reparent** · with no candidate, `parentId=null` + absolute coordinates · for an auto parent, the insertion index (#34) · for a free parent, `newRel = childAbs − newParentAbs − contentOffset` (`toRelativePositionIn` owns that contract, #35).

The **24px escape threshold** of §3.4 applies only when going out to an ancestor (or the top level): applying it to a move into a neighboring container would make moving between containers with touching borders impossible. And when going to an auto parent, the existing `position` is **deleted** (`node.set value: undefined`): leaving it would be a dead field that is ignored (W303).

3 previews during the drag: the insertion line (§3.4) · the drop candidate border (§1 "border glow") · **a red dashed line on the original container when escaping** (§3.4). The highlight is drawn **only when the parent changes**: if your own parent glowed every time, you couldn't tell what was different.

> [!warning] Once started, io turned out to be prerequisite work again — the same class as #42
> A parent-changing `node.move` was on the re-serialization fallback (#42 had made only the same-parent path a text move). Measured: one flow line becomes 3 block lines, **comments disappear**, and the round trip goes 3667 → 3683 → **3695** (permanent damage). Reparent is the main body of #47, so as things stood every move would damage the file.
>
> Generalized into `relocateNode`: the captured text is **shifted as a block** by the difference in dash column. Continuation lines of a block sequence item are indented further than the dash, so a uniform shift preserves the structure (block scalar content is also relative indentation, so moving it along is right), and if there aren't enough spaces to outdent, it returns `null` and falls back (cutting by force would break the YAML).

> [!note] Filled one spec ambiguity with a decision — judge by border-box
> §1 describes the drop judgment as *"the **content-box** of the deepest container that contains the center point"*, and it is ambiguous whether that means the hit area is the content box or describes "going into that container's content box". Grounds for deciding on **border-box** (= reusing `containerAt`): (a) the hit area stays **one and the same** as on the palette path: two would be "two answers to the same question", which is #35's failure pattern; (b) #37 using the header band as a "full-width insertion ruler" requires border-box. The consequence of the opposite choice is that a drop on the header band goes to an ancestor.

**An honest limit**: pulling out an only child doesn't round-trip byte-identically: removing the single item produces `children: []` (existing rule), and filling the empty sequence on the way back writes flow (ADR 0003). `relocateNode` falls back if the target is an empty sequence. The meaning is restored and there are 0 diagnostics. This is not a defect I created but the interaction of two existing rules, so it was only **documented** with a test.

+8 tests (637 total): 9 `dropTargetAt` tests (keep parent · no threshold to a neighboring container · **Alt suppression** · cycle blocking · **escape threshold boundary 23/24px** to the left and top · null when very far) + 3 `containerAt` subtree exclusion tests (itself · **descendants** · candidates outside the subtree remain) + 5 reparent commit tests (free→free coordinate round trip and **1-undo atomicity** / free→auto index + position deletion / →top-level absolute coordinates / auto→free / the only-child limit) + 4 io parent change tests (the one original line changes only in indentation · **comment moves** · deepening direction + byte-identical round trip · empty sequence fallback). 4 mutants: disabling subtree exclusion → **2**, removing the indentation shift → **4**, removing the escape threshold → **2**, removing Alt suppression → **1**.

> [!warning] Not verified in a real browser — RF drag can't be driven in this environment
> The same constraint as #42 (synthetic pointer events don't start d3-drag). So **all** of the §1 judgment logic was **pulled out into a pure function** (`dropTargetAt`) and covered with unit tests; what remains in Canvas is only the wiring (3 handlers + overlay). What to look at in a manual check: when dragging a child to a neighboring container, does that container get a blue border and the original container a **red dashed line** · does a slight overshoot (under 24px) leave the parent unchanged · does dragging with `Alt` held keep the parent · after moving into an auto container, is no `position` left in the file · does **1** undo bring back the parent and position together.

**outside headers are included in the export bounds — vertically (02-boxmodel §8 S8-C — backlog #41)**: `compile`'s bounds now also union the header band of `header.place: outside` containers. §8 requires *"export bounds = border-box ∪ outside label rect"*, but only the border-box was being unioned.

> [!note] My wording when filing the backlog item, "evaluating a way to measure text width comes first", was only half right
> export draws the outside label at `baseline = rect.y − 6` and aligns x **within** `[rect.x, rect.x + rect.w]` (the anchor rule of `headerText`). So **vertically it always overflows but needs no measurement** (band height = `headerHeight`, the function #40 moved up to core), while **horizontally it overflows only when the label is wider than the box, and then measurement is needed**. There really is no means of measuring: the `MeasureContext`/`createMetricMeasure` that 04-architecture designed is unimplemented (confirmed by grep). The vertical part was fixed now and the horizontal part filed as #48.
>
> Reproduced by measurement: `bounds.y === box.rect.y` (the band contributes 0) · with `padding: 24`, the top of the ink is −16.4 vs viewBox −24 → not clipped · **with `padding: 0`, the viewBox is 0 → clipped**. It was luck that depended on the default margin.

Using `headerHeight` as the band height is an **overestimate** (band 28 vs actual ink ~16). For a bbox, overestimating is the safe direction (no clipping), and it equals the value canvas rendering uses to draw at `top: -headerHeight`, so **the bounds, the canvas and the coordinate system share one function**. The condition was matched to the letter with export rendering's `outsideHeader` check: if they diverge, the bounds and the picture split.

**The fixtures don't reproduce it**: `cloud` has an outside header, but the top of its band (574) is already inside the bounds widened by other nodes (bounds.y 470). So the goldens stayed silent (and the export goldens use a hand-made scene, so they don't go through the fixtures at all), and the regression test uses a synthetic document.

+12 tests (649 total): 4 in `compile.test.ts` (inside doesn't widen · outside widens by the band · **with a sublabel, by that much more** (the same value as #40) · `show:false` doesn't widen) + 3 pipeline tests (**not clipped with `padding: 0`** · also with the default margin · widened only by the band = not too generous) + leftovers of earlier items such as `moveorder`. Mutant: removing the band union → **4** (one of them is the user's symptom, clipping at padding 0).

**Line ending display in the status bar (03-ux §1.6 — backlog #46, absorbing #44)**: shows the line terminator of the file on disk as `LF`/`CRLF`/`CR`, and for **a mixed file, `CRLF (mixed)` in the warning color + a tooltip** tells you **before** saving that *saving will unify them*. Once saving heals it, the normal color returns.

Since #32 the app internals are always LF, so without this display the app can't answer "my file is CRLF, so why does it look like LF here". The item wasn't in 03-ux §1.6, so **the spec wording was added along with it**.

> [!note] Merged #44 (mixed-EOL diagnostic) into this — the place its title pointed to was wrong
> 1. **`checkSource` structurally cannot see mixed EOL**: its only caller is `applySourceEdit(editor text)`, and since #32 that text is always LF. Putting it there would be dead code with 0 live producers (the same trap as #43, the lesson of #35).
> 2. **`Severity` has no "info"**: it is only `"error" | "warning"` (my filing wording assumed a severity that doesn't exist).
> 3. **W3xx is the schema validation band** and W301~W308 are all assigned (01-schema §8.3). Mixed EOL is not a matter of document content but of **file bytes**, so that band would be a misclassification and the spec table would have to be changed.
>
> So the status bar is right rather than a diagnostic: always visible without noise, and it disappears naturally on save.

**The predicate**: `restoreEol(toLf(raw), detectEol(raw)) !== raw`. It uses only the three functions of `eol.ts`, so the EOL rules stay in one place (the single owner of #32). Measured with 15 cases, **0 false positives**: BOM, no trailing newline, empty file and consecutive blank lines are classified as pure, and the 4 mixed variants (CRLF dominant/LF dominant/CR mixed in/tie) as mixed.

**`eolMixed` is a field, and `buildSnapshot` reads it.** The plumbing also gives a reason why it must not be inserted into the diagnostic list: `ingestSource` **overwrites `this.diagnostics` every time** (on every source edit, undo and patch) → a synthetic diagnostic disappears at the first edit. As a field, those paths don't erase it; it is updated **only at the same points** as `this.eol` (the disk entry points) and cleared in `save()`. During a conflict the disk has not been adopted yet, so my state is kept.

+3 tests (652 total; this item's describe has 6): 3 pure kinds, mixed-dominant judgment · **saving clears the indicator** · **source edits and patches don't disturb the indicator** (plumbing regression) · an external change turns it on · kept during a conflict. 2 mutants: removing the clearing in `save` → **1**, making the predicate always false → **4**. Real browser: the status bar renders `LF` + tooltip `File line endings: LF` (the mixed variant is the same code path with only the boolean flipped, and the tests above cover that boolean).

**Comments disappeared on blank lines of CRLF source — a `shiftIndent` defect (my defect, caught by the reconnaissance for backlog #43)**: when `relocateNode` (#42, #47) shifted the indentation of the captured text, it judged blank lines with `l === ""`, but `split("\n")` leaves the trailing `\r` on CRLF, so **a blank line in CRLF is `"\r"`**. Seen as a line with content, it has only 1 leading space (= `\r`), which falls short of the outdent width, so it returned `null`, the caller dropped to the re-serialization fallback, and **comments and blank lines were lost and mixed EOL was even created**.

Measured (same source, same op): with LF the comments are intact; **with CRLF + a blank line inside the node, comments are lost + 3 lone LFs**. Removing the blank line makes CRLF intact too → the blank line is identified as the trigger. Fixed with `l.trim() === ""`, and blank lines are **passed through unchanged** (their indentation is meaningless; that way the trailing `\r` survives too, the EOL is kept, and no trailing spaces appear when indenting further). 3 tests (both directions + no mixed EOL) + mutant (reverting the check is detected by 3).

The store passes only LF, so it was **unreachable today**, but it was a path that would be hit as soon as #43's envelope arrived: a case where the reconnaissance for a deferred item found a defect in the current code.

> [!note] #43 is deferred with only the signature fixed — the op table in the backlog was wrong
> **`node.move` already preserves CRLF completely** (same parent, reparent, indentation in both directions: 0 lone LFs in all). The `node.move +2` in the old table was a value that appears only on the fallback. The actual contamination is only in **block-style insertions** (`node.add` +2 · `edge.add` +1 · `edges` key +2 · a new key in block `node.set` +1 · `view.upsert` +2), and **flow style is 0 everywhere**. CRLF coverage of the insertion family was 0: the 2 existing CRLF assertions happened to pick paths that were already EOL-aware.
>
> The signature is not a per-function `eol` parameter but a **3-line envelope**, `toLf` on entry to `applyOpsToSource` / `restoreEol` on exit. Grounds for deferring: the only live consumer is `editorStore`, and it always passes LF (#32) → adding it now means code with no real use (the lesson of #35). And on mixed input the envelope breaks the byte identity of `applyOpsToSource(src, [])`, widening #32's healing exception to **every patch**. **Trigger to resume**: 05-ai-bridge §3.1 `archflow layout --write` · §6 Phase 2 MCP `diagram_patch`; put it in **the same commit** as that first consumer.

**`eolMixed` lied on 5 transitions — closed by binding the two values into one (#46 plumbing)**: when the status bar display was added, `eol` was updated in 6 places but `eolMixed` was wired into **only 2**. The result (measured):

| Transition | Value it had | Value it should have | Harm |
|---|---|---|---|
| resolve (`disk`) ← mixed disk | `("\r\n", false)` | `true` | saving heals **without notice** |
| resolve (`disk`) ← pure disk (mine mixed) | `("\n", true)` | `false` | **false warning** on a pure file |
| resolve (`coords`) ← mixed disk | `("\r\n", false)` | `true` | healed without notice |
| reload `undo` (CRLF←MIXED) | `("\r\n", true)` | `false` | false warning |
| reload `undo` (MIXED←CRLF) | `("\r\n", false)` | `true` | silence |

**And the test I wrote let that gap pass green**: the "kept during a conflict" case asserted only `eol` **after** resolution. It is the failure pattern repeated all through this session: if the condition is never passed through, coverage is 0.

Added `EolInfo { eol, mixed }` + `readEolInfo(raw)` to `packages/io/src/eol.ts` and merged the two store fields into that one value. The two describe **exactly the same thing**, *"the disk bytes the current buffer came from"*, so moving together is true by definition, and bundled, diverging is **impossible by type**. The same reason `layoutCache` was bundled as `{hash, result, opts}` (#35's defect was that separation).

**Changing the type of what carries it is the real means**: changing `ConflictInfo.diskEol` and `HistoryEntry.reload.forward/backwardEol` from `Eol → EolInfo` made `verify:static` **point out all 7 places as compile errors**. Instead of a person drawing up a list and hunting, the compiler did the finding. `EditorSnapshot` **stays flat** (`eol`, `eolMixed`): the consumer (StatusBar) has no reason to know about the bundle, and the existing assertions are unchanged.

`save()` clears the mixed flag **after `await write`**: if the write fails, the file is still mixed.

+8 tests: 7 transitions (3 resolve modes · reload undo in both directions · redo) + save failure. 3 mutants: if resolution doesn't take the disk's property → **4**, if reload undo doesn't revert it → **3**, if the order in `save` is flipped → **1**.

> [!warning] The save failure test was **vacuous** at first — it passed even with the order mutant in
> `getState()` returns a **cached snapshot** baked at `notify()` time. A failed `save()` never reaches `notify()`, so the `getState()` right after it is the snapshot from **before** the save and always looked `true`, regardless of when the field changed. It is observable only after making the snapshot be baked again (`setOthersOverride`): only after that fix was the mutant caught. **"A test that passes" and "a test that verifies something" are different.**

**The UTF-8 BOM is preserved (backlog #45)**: added `readBlobText(blob)` to `packages/io/src/fileport.ts` and replaced the **4** `.text()` calls of `FsaFilePort` and `OpfsFilePort`.

`Blob.text()` uses the UTF-8 decode algorithm, which **strips a leading BOM**. Measured: given the BOM bytes (`ef bb bf`), the first code point is `v`. So opening and saving a file that starts with a BOM silently lost 3 bytes (a P6 violation, independent of EOL). `TextDecoder("utf-8", { ignoreBOM: true })` preserves it. The name is counterintuitive: it means not "ignore the BOM" but **"don't treat it specially" (= keep it as an ordinary character)**.

> [!note] My backlog wording, "the only means of verification is a manual Chromium smoke test", overestimated this item
> The defect was not **the port but one line of decoding**. Pulling it out into `readBlobText` makes **headless verification with a real `Blob`** possible (`Blob` is global on Node 18+, so it runs as is in vitest's node environment). It is true that FSAA and OPFS can't be automated, but that fact **did not make the thing to be fixed unverifiable**: the grounds for postponing were weaker than they seemed.
>
> The remaining manual check is only the 4 lines of wiring, "the port uses that function", and tsc + vite build guarantee resolution. App load was also confirmed in a real browser (18 nodes, schema check passed, 0 console errors), but that doesn't go through the port path since the seed is a `MemoryFilePort`.

**The pipeline was already BOM-safe throughout** (measured): 0 errors in `parseDocument` and `validate` (a BOM is legal at the head of a YAML stream) · `roundtrip` and `applyOpsToSource(src, [])` byte-identical · `detectEol`/`readEolInfo` correct (a BOM is not a terminator) · store load→save byte-identical · CodeMirror keeps it as an ordinary character at doc position 0 (offset-neutral). So there was exactly one place to fix.

`byteLength`/`hashContent` are now computed including the BOM: version comparison has to reflect the actual bytes on disk, so that is right, and read and stat use the same decoder, so it is consistent.

+13 tests (682 total): 11 in `bom.test.ts` (BOM preserved · **defect reproduction** showing `Blob.text()` strips it · no effect on files without BOM · multibyte and surrogates · independent of CRLF/CR · empty file and BOM only · parse and validate · roundtrip and 0-op · no effect on EOL judgment · patches don't touch the BOM · size and hash) + 2 cases, `BOM+LF` and `BOM+CRLF`, in the store entry point round-trip matrix. Mutant: reverting `readBlobText` to `blob.text()` is detected by **4**.

**Container header labels are clipped + `header.align` regression fixed (backlog #48)**: the canvas container header was **wrapping long labels past the band**. Measured: header `scrollHeight` 28 → **42** (14 past the 28 band into the parent's padding; with 3 lines it reaches the first child at 44). §8 says header/child overlap (S8-A) is *"impossible in the coordinate system"*, but while the coordinate system keeps the band empty, that promise breaks **if the renderer lets text out of the band**. `LeafNode` was already clipping leaf labels, so only the container header was the exception.

Single-line clip (`nowrap` + `ellipsis` + `overflow:hidden`) + a `title` tooltip with the full text. It no longer exceeds the box horizontally either, so **the canvas-side bounds are structurally correct** (the vertical counterpart of #41).

> [!warning] The same commit fixed **my regression introduced by #40** — `header.align` was dead
> To support two sublabel lines, `flexDirection` could be switched to `column`, but `justifyContent` was then left as the constant `"center"`, so **`header.align` was ignored in the row direction**. Measured: all 4 containers in the fixture had `justifyContent: center` with equal left and right margins (`start`, yet center-aligned).
>
> The trap is that **when the direction changes, the main and cross axes swap roles**. `align` always means a *horizontal* alignment intent, so the main axis (`justifyContent`) carries it in row and the cross axis (`alignItems`) in column. That mapping was **pulled out into a pure function**, `headerFlexAxes` (`packages/react/src/headerLayout.ts`): `packages/react` has no infrastructure for component render tests (all tests are on pure functions), so inside a component there would be no way to catch the regression.

+5 tests (687 total): `headerLayout.test.ts` — main axis for row/cross axis for column · **the horizontal alignment intent is preserved regardless of direction** (regression detector) · `start` ≠ `end` · textAlign mapping. Mutant: reverting `justifyContent` to the constant `"center"` (reproducing the #40 regression) is detected by **3**. Real browser: `justifyContent: flex-start`, 0 band overflow, 0 console errors.

> [!note] The export side was left alone — clipping is **the wrong answer there**
> The same overflow gets different prescriptions in the two renderers: **the canvas is interactive** (the full text can be read in a tooltip, and without clipping it intrudes on children), while **export is static** (there is no way to read cut-off text). In a static artifact a slightly overflowing label is better than a truncated one → widening the bounds is right, and **that needs text width measurement**.
>
> Also, the leading option I had written in the backlog (*"apply §8's `maxAutoWidth` + ellipsis rule"*) leaned on **a rule that was never adopted**: 02-boxmodel:182 itself states that *"`maxAutoWidth` does not exist in the final schema"*, and `headerMinW` exists in neither the implementation nor the schema. So the remaining decision is not "clip or measure" but only **"whether to add a means of measurement"**.

**`layout.justify` — main-axis distribution (01-schema §3.3 — backlog #22)**: `placeManual` reads `justify` and distributes the free space on the main axis (`start`/`center`/`end`/`space-between`). The field had a place in the schema and the inspector but **the engine never read it**. The unimplemented marks in 01-schema and 03-ux were removed and it was exposed in the inspector: "the engine doesn't read it" had been the only reason to hide it.

Two boundaries were set explicitly:
- **It applies only when `size` is fixed.** An auto size wraps the children tightly, so the free space is 0 by definition, and since the size is derived from the placement result (`autoSize`), it would be circular. So `placeManual` receives the definite size as `undefined` and **structurally** skips distribution, and the inspector notes "Auto size leaves no free space, so this is ignored" (the same way as "Auto layout — ignored" for positions).
- **row/column only.** grid is the same boundary as for `align` (the engine already ignores `align` in grid).

`space-between` distributes only **between children**: with 1 child there is no between, so it equals `start`. If the children overflow (free space ≤ 0), nothing is distributed: clamping would make the overflowing children silently overlap.

> [!warning] A test caught an implementation bug — the header height wasn't subtracted for column
> The available main-axis length was computed by subtracting only `padding`, but column's main axis is y, so **the header band (28) has to be subtracted too**. Left as it was, pushing with `end` put the last child 28 past the end of the content. `contentOffset` owns the box anatomy, so it was fixed to use that: the leading edge is `contentOffset` (header + padding), the trailing edge is padding. **Reassembling it here would bring back the class of #35.**

+9 tests (696 total): numbers for default/center/end/space-between (3 children × 160, gap 10, width 800 → 268 free space) · axis switch for column · **ignored with auto size** · no distribution on overflow · 1 child · **grid is not a target**. 3 mutants: ignoring `justify` → **4**, distributing under auto too → **1**, padding instead of `contentOffset` (reproducing the missing header) → **1**. Real browser: confirmed the 4 slots of `Main-axis distribution (justify)` in the inspector + the ignored-under-auto note.

**Connect tool (E) — creating edges on the canvas (03-ux §8.1)**: `planEdgeCreation` (`apps/studio/src/components/edgeCreation.ts`) + canvas clicks, the button at the bottom of the palette, and the `E`/`Esc`/`Tab` keys. **While this was missing there was no way at all to create an edge on the canvas**: nodes were covered (palette creation, reordering, reparenting), but for relationships typing into the source was the only path, with neither `onConnect` nor an `edge.add` from the UI. Confirmed by measurement before starting: `FloatingHandles` **were not removed** but exist as anchors for edge mounting (1×1 · `pointerEvents: none` · `isConnectable: false`). Using RF's connection gesture would mean turning them into real hit areas, and at that moment the spec's "any point on the border" overlaps the resize handles and the container border grip in the same 8px ring. So **a click-based connect tool went in first** and the drag path was filed as #49.

**There is one more refusal reason than in the spec.** §8.1 lists two (itself, duplicate), but in this repo ancestor↔descendant is **error E211** (R12): letting it be created means a red diagnostic the moment it is made. So the reasons map 1:1 to "how would the document be wrong if it were let through" (`self`=E206 · `hierarchy`=E211 · `kind`=E203 · `missing`=E201). Only `duplicate` is a **UI-only** rule with no diagnostic, and a test pins even that fact (confirming a duplicate gives 0 diagnostics). The self-loop check must come **before the ancestor check**: a node is not its own ancestor, so placed after, it would leak through (order pinned by a test).

**"Cycling through 7 kinds" was read as cycling through the document's kinds**: there is 1 built-in kind, `default` (01-schema §4.3), and the 7 are ones the prototype document defines. Kind selection was put into the tool because there is no kind editing in the inspector (§8.2 unimplemented): creating only with the default kind means making lots of gray lines and then fixing the source by hand. The default kind **is not written to the file** (P5). The ghost uses **the same router as real edges**, and over a valid target it routes to that rect, matching the committed path character for character (pinned by a test).

> [!warning] Self-review caught 2 of my defects — before commit
> - **`E` was dead with a Hangul input source.** Letter keys arrive as jamo (`ㄷ`), so looking only at `e.key` doesn't match. `Mod+\` had already hit the same trap (`₩`), and that lesson was locked inside a **private function** of `panels.ts`: the moment a second bare-key shortcut appeared, it was bound to be hit again. `normalizeKey` was moved to `apps/studio/src/keys.ts` and shared by both callers (panel toggle behavior unchanged, the 29 tests of `panels.test.ts` pass as before).
> - **Resize handles stayed alive during the connect tool.** Turning the tool on doesn't clear the selection (intentional: closing the inspector would lose context mid-wiring), so the selected node's 8 handles remained and **a click aimed at the border resized instead of connecting**. The handles are turned off for the same reason `nodesDraggable` is (the selection ring stays). This fix pulled `connectOff` into the `nodes` useMemo and exposed a **declaration order trap**: putting the derived value below that useMemo blows up with a TDZ during render (HMR caught it immediately).
>
> Cleanup along with it: **removed** `EdgePlan.edgeId` (predicting the derived id): since it was decided not to select the new edge, it was an API with 0 production consumers. Instead, a test pins that connecting the same pair several times with different kinds gives distinct ids that coexist.

+25 tests (721 total): success paths (default kind omitted · non-default written · same pair with a different kind allowed) · 6 refusals + each one's diagnostic counterpart · passing through the store (EdgeString written · 0 new errors · **the derived id prediction matches `resolve`** · 1 undo) · kind list, cycling and normalization · ghost identity · `normalizeKey` (`keys.test.ts`: Hangul jamo → physical key). All 7 mutants detected (removing the self-loop check → 2, ancestor one direction only → 1, ignoring kind in duplicates → 2, always writing kind → 1, ordinal always 0 → 1, straight ghost routing → 1, removing the nonexistent-kind check → 1).

**Measured in a real browser (the connect tool is click-based, so the L3 constraint doesn't apply: unlike RF d3-drag it can be driven with synthetic clicks)**: `E` → crosshair cursor (on both pane and nodes) + guide chip · `Tab`×2 → `default`→`proxy`→`auth` (chip color `#c0392b`, focus stays on body) · click `user` → source frame + ghost (dash `7 5`, auth color) · hover `rds` → **green** valid frame (thickness 7.38 = 2/zoom) + the ghost snaps to the rect · click → `user->rds~0` created (edges 14→15, schema check passed, auth color and dash `6 5`) + source released automatically · retrying the same pair → `This connection already exists` + `af-shake` + edges stay 15 · `user`→`user` → `A node cannot connect to itself…` · `live-captions`→`lambda` → `A container cannot connect to its own descendant… [R12]` · `live-captions`→`encoder` → created (**container endpoint**, 16) · clicking a node while connecting **doesn't change the selection** (the inspector keeps "Nothing selected") · no `draggable` class on nodes while connecting → back after exit · `Esc` in 2 stages (cancel source → exit tool) · click on empty space = cancels only the source · palette button toggle + remembers the last kind · 0 console errors. Measured in the source panel: `- "user -> rds : auth"` / `- "live-captions -> encoder : auth"` go in with 2-space indentation at **the end of the `edges:` sequence, before `views:`**, and the alignment spaces and comments of the existing 14 lines are unchanged.

**Tab B outline + individual hiding (03-ux §1.3 tab B, §5.6)**: added `outline.ts` (pure tree model: row list, drop zones, drop resolution, edge list) · `reparent.ts` (reparent policy planner) · `OutlineTab.tsx` (UI) · `canvasApi.ts` (command channel from outside the provider to inside). Manual hiding is `ViewState.hidden?` (an optional field = non-breaking addition per R9) + `computeManualHidden` + status bar counter + `H`/`Shift+H`.

**Reconnaissance before starting broke a backlog premise.** What I had written, *"reuse the `dropTargetAt`/`insertionAt` that #47 built as they are, so there is 0 geometry work"*, was wrong: **all** 9 exports of `insertionIndex.ts` carry `Rect`/`point` in their contract, so nothing is usable in a tree. The conclusion was right but for a different reason (in a tree **row order is document order**, so nothing needs counting). What was actually reused is the two formerly private pure checks (`subtreeOf`, `declaresChildren`), now exported. It is the **sixth wrong premise**, but the first caught **before** starting.

**Removed duplicated policy**: the reparent policy existed only inside `Canvas.handleNodeDragStop`, a spot that would become two copies the moment a second consumer appeared (the same failure pattern as `planNodeCreation`). It was pulled out into `planReparent`, which the canvas uses too: the two callers differ in **one anchor** (where the mouse was released vs where it is now). Cleanup along with it: Canvas's local `isAuto` closure and the reassembly of `parentMode` in the resize commit were merged into one `isAutoParent`.

**There was no camera channel.** There were two channels across the provider boundary, but **both flowed only from inside to outside** (`viewportCenterRef` getter, `canvasReadout` push), and `setCenter`, `fitBounds` and `setViewport` were never called in the repo. The existing getter was merged into a `CanvasApi` object: five unimplemented consumers are waiting for the same channel (status bar `zoom %` menu · fit on entering focus · search preview · command palette `@` jump · §2.2 source caret). It **keeps the zoom and only pans**.

+55 tests (776 total): `outline.test.ts` (39): flattening, depth, excluding collapsed descendants, empty containers, manual-hidden flags, **nodes not in the scene**, 3 kinds of zones, drop resolution + **an index sweep of every combination within the same parent**, 4 kinds of cycle, top-level zone, the whole path (resolveDrop → planReparent → store), 6 edge list cases, expanding ancestors, 3 same-place refusals, 3 hidden comparisons. `reparent.test.ts` (16): auto/free branches, with and without anchor, 4 refusals, passing through the store (screen position kept ±1px, undo atomicity). **27 of 28 mutants detected**: the remaining one was a type predicate that `tsc` catches, and separately, one mutant exposed an **unreachable redundant condition**, which was deleted from the code.

**Measured in a real browser**: HTML5 DnD was driven with synthetic `DragEvent`s. The `computer` tool's mouse events can't start the native drag protocol, but in exchange **the whole path actually runs**, React handlers, state, store and document (only the browser's drag image rendering is missing). Confirmed: tree of 18 rows (icon, label, `(id)`) + 14 edge rows · row click ↔ canvas in both directions (picking a deep node on the canvas **expands its ancestors automatically**) · collapsing the tree goes 18 → 3 rows but **the canvas still has 18 nodes** (§5.2) · eye → it and its descendants vanish from the canvas and the status bar says `1 hidden` · **not dirty** · `Shift+H` restores · `H` also works with Hangul jamo (`ㅗ`+`KeyH`) · target → the node center is **pixel-identical** to the pane center and scale is unchanged · into/before/after/top-level zones all commit · **no off-by-one** (caption behind lambda → `[apigw, lambda, caption, nginx]`) · pulled out to the top level, screen position (775,484) → (775,484) is **pixel-identical** · cycle refused (0 changes, 0 E999) · valid blue / invalid red previews · the 2px insertion line sits exactly on the target row edge · clicking an edge row → select + camera; an edge without a stand-in leaves the selection unchanged · 0 console errors.

> [!warning] Post-implementation adversarial review confirmed **7** of my defects — all fixed before commit
> 6 lenses were used to find them, and each finding was handed to a **refutation attempt** (of 22, 11 confirmed, 11 refuted). The detailed table is in the implementation status of [[03-ux]] §1.3 tab B.
>
> ① Descendants of a document `collapsed` were reported as "visible": nodes **not on the canvas at all** were drawn the same as present ones (icons lost too). ② On a parent change without an anchor, stale coordinates were reinterpreted in the new frame: a **916px jump**, 0 diagnostics. ③ A same-place drop polluted undo. ④ The preview stayed after leaving the tree. ⑤ An orphan id in `viewState.hidden` left a counter that **couldn't be reversed**. ⑥ The ancestor-expanding effect re-ran on every `model` recomputation, so **what the user had collapsed expanded again on a single edit**. ⑦ Manually hiding a container drew **ancestor↔descendant edges**: exactly what R12/E211 forbids, with the line running through the source box.
>
> ⑦ is the case this change **newly created**: while there was only collapsing, the collapsed container itself stayed visible, so an inner endpoint was lifted to it and caught as a self-loop, but manual hiding **removes** the designated container **itself**, so lifting climbs to the grandparent. And **my test was pinning that defect as correct**: it confirmed `svcs -> rds` being lifted to `svcs -> cloud` as "lifting works well", but `svcs` is **inside** `cloud`. The fixtures have no container with document `collapsed: true`, so the goldens were silent on ① and ② too.
>
> **Two lessons.** (1) Unit tests caught all of the pure logic but **couldn't catch wiring that depends on state update timing**: 2 defects where the drop read `dragstart`'s React state in the same tick appeared only by **actually pressing** with synthetic events. (2) When adding a new input to a path where **derivation feeds on derivation**, such as lifting and merging, ask separately whether that input breaks the premise of an existing guard.

**Value notation preservation (01-schema §10.1, §10.2 — backlog #50)**: when `styledValue` (`packages/io/src/document.ts`) replaces a value, it **keeps the original collection kind**: written as a sequence, it stays a sequence (`[300, 40]`); a map stays a map. It applies inside arrays too (`waypoints: [[100, 200], …]`). A newly added key has no original to keep, so it remains a flow map.

**Two grounds I had written in the backlog were wrong, and the spec had to be reread.** ① "P1 violation": P1 is "the source is the source of truth", and the clause about keeping notation is `follow the collection style` in §10.2, but as ADR 0004 states, that deals with **the block/flow axis of sequence item edits** (a different layer from value notation). ② I had written "undo doesn't restore the bytes" as if it were a contract violation, but no clause requires byte identity of undo. The actual ground is **diff stability**, which §10.2 puts forward twice.

**And §10.1 had already settled something**: *"node drag … flow style `{x: 120, y: 340}`"*. The gate in `tests/goal.test.ts` read it as "write it as a map", pinned `position: {x: 300, y: 40}` and noted in a comment `io records a flow map, §10.1`. **My fix broke that gate**, and at that point I stopped and read the spec. In YAML, `flow` is **the inline/block axis**, and the short notation `[120, 340]` is flow too. When this document means a collection kind it writes `flow map` or `flow sequence` separately (the edge promotion row in §10.1, the `collection style` item in §10.2), while the drag row writes only `flow style` and gives a map **as an example**. So it was handled as a **clarification** that keeps the inline requirement and resolves only the ambiguity the example left (the judgment and its grounds are written into §10.1 and §10.2). I state it because this is a point where judgments can differ: the counterargument "normalizing to one notation is simpler" also holds, and reverting it takes one line of wiring + 3 test places.

Scope that surfaced along the way: the same defect was in `size` and **inside the `waypoints` array** (my item had listed only `position`). The folding of values written over several lines into inline was left and filed as #51.

+22 tests (798 total): `packages/io/src/valuestyle.test.ts`: 7 cases of position notation preservation (sequence, map, inside a flow map node, trailing comment, 2 block cases, newly added) · 4 size (including `auto`) · 4 waypoints (short, map, mixed, added items) · **5 guards** · 2 whole-fixture diffs ("punctuation unchanged, only numbers change"). All 8 mutants **detected**: on the first sweep **only 1** was caught (existing tests covered just the one position case), so the guard tests were written then. What the guards protect: folding `{x,y,z}` into an array loses `z`, and folding non-finite numbers gives `[NaN, 1]`, which breaks the schema's `number`.

**Measured in a real browser**: canvas drag is under the L3 constraint (RF d3-drag), so it was checked with the outline's **pull out to the top level**, which emits the same `node.set position`. Moving the fixture's `nginx` (original `position: [280, 20]`) to the top level made the source `position: [312, 1070]` (before it became `{x: …, y: …}`). The short notation of the untouched `user` and `waf` is unchanged, 0 diagnostics.

**Insertion in canonical key order (01-schema §10.2 — backlog #20)**: when `node.set`/`edge.set` adds a field that didn't exist, it finds its place in the `KNOWN_KEYS` order table (both block and flow). Before, block always put it **after the first pair** and flow put it at the end.

No **new** SSOT for the order was created: the same order already appears four times in the code (the schema's `properties` declaration order · `KNOWN_KEYS` · the `NodeDef` interface · the §3.1 table). `KNOWN_KEYS` is used as the order contract too, with a guard binding **KNOWN_KEYS ↔ schema declaration order** (the constant was described as being for did-you-mean, so the expansion of its role had to be locked explicitly). The anchor is **the previous key, not the next**: inserting before the next key's line would move that key's leading comment above the new key, creating the same defect as #38 anew.

**There wasn't a single test locking this contract.** The new-key case in `valuestyle.test.ts` is order-insensitive because its helper collects lines by regex, and the semantic equivalence and property tests compare `hashValue` (keys sorted), so they are immune in principle: the suite was green while the implementation violated the spec. **The guard was written first** (9/16 failing), then the implementation. The mutant sweep exposed one more defect: if the anchor comparison is `<`, inserting two keys absent from the order table **puts the second in front of the first** (both have rank `Infinity`) → fixed to `<=` and added a test.

**Returning edge routing to the default (03-ux §8.2 — backlog #15)**: a `Default` slot at the front of the segment. That slot is a sentinel that exists only in the segment, and it goes to the document as **field deletion** (`inheritAsAbsent`). It differs from the attachment side's `Auto` because `auto` is a real value in the schema, whereas routing has no value meaning "leave it to the kind": only absence means that.

**What was blocking it was the model, not the UI**: the segment read `def.style.routing` (the **effective value** with the kind default applied, always filled), so "the document didn't say" couldn't be expressed. `ResolvedEdge` now carries the **document value** `routing?` as an optional field to tell the two apart (non-breaking per R9). Measured: in a `Default` → `Straight` → `Default` round trip, io promotes the string edge to an object and then **demotes it back to an EdgeString**, returning exactly to the original `"svcs -> rds : data"` (§10.1 symmetry).

**badges — neither implemented nor removed, but reported with W309 (backlog #18)**: the full decision is in the note in [[01-schema]] §3.1.

My hypothesis (*"if layout reserves space but nothing draws it, it's the same situation as sublabel (#40)"*) was **wrong on both counts**. 02-boxmodel doesn't reserve geometry (header height looks only at `sublabel`), and that file's only mention of badges is inside a *"this sketch is not a contract"* block. And **03-ux §1.5 had already decided on "deliberately excluded"**. With sublabel there were four bases, so the verdict was "the renderer is noncompliant", but here the basis is one line in the field table, and the same document withdraws it itself: there isn't a single line anywhere in the v1 scope documents (00-DESIGN §3, R1~R40, 09-verification), and 06-export's `PlacedBadge` has no definition at all.

The real remaining problem was the **silence**: it is in the schema, the types, `KNOWN_KEYS` and the `node.set` union, so it passes validation cleanly and then disappears with 0 diagnostics. This repo already reports "written but has no effect" as W (W302, W303, W304), so it was put in that class. **There was one more of the same class**: `icons.inline` also has 0 consumers, so W309 points to a class rather than a single field.

+32 tests (830 total): `keyorder.test.ts` (18: 6 order cases, comments, CRLF (the #43 property), the #38 guard, 3 flow, edges, 4 SSOT) · 7 W309 in `validate.test.ts` · 3 routing in `resolve.test.ts` · 4 in `inspectorEdits.test.ts`. **13 of 14 mutants detected** (the remaining one is equivalent because sibling keys share a column). Measured: CLI `validate` says `W309 W nodes.0.badges … / 0 error, 3 warning` · 4 routing slots in the inspector + the hint `(kind default: orthogonal)` · putting endpoint into `svcs` places it **between `variant` and `layout`**, and the comment on the `id: svcs` line is preserved.

**Comment ownership — index insertion no longer wedges between a comment and its owner (backlog #38)**: `insertPointBefore` (`packages/io/src/document.ts`) gives an insertion point **before the block of comment lines preceding** the target item. Three paths use it: `node.add` (index) · `edge.add` (index) · `node.move` (destination).

In YAML, a `#` comment on its own line before an item is that item's `commentBefore`, but comment lines are **outside the item range**, so inserting with `itemLineStart` wedges between them. The resulting YAML is valid, so both the corruption guard (ADR 0005) and the diagnostics stayed silent: on save the comment's meaning quietly changes. It scans backwards over consecutive **comment and blank lines**, and if the run has at least one comment, gives the start of the run (because `blank line + comment + item` is one visual group). **With no comment, the old behavior is unchanged**: a run of only blank lines carries no meaning to move.

The guard was written first (7/14 failing → implementation → 17/17). It didn't stop at synthetic documents but also pinned it with **section headers of the real fixture** (`# ── External ──`, `# ── AWS production ──`): that is exactly why this defect is dangerous. All 7 mutants detected.

**Removal and the move origin were deliberately not made symmetric** (filed as #52). ADR 0004 gives the lesson that *"fixing only insertion leaves a removal path that creates that state"*, but that case was a correctness defect where removal wrote **invalid YAML**. Here both sides are valid and it is a **judgment** of *"who owns the comment"*, and the parser can't distinguish a section header from an item description: the fixture's `# ── External ──` is not a description of `user` but a group header, and deleting it along with the item would be invisible data loss. Leaving it shows in the diff and can be undone, so the reversible side was chosen, and the current behavior was pinned by a test.

Measured (real browser, real fixture): dropping `nginx` in the outline on the upper band of `cloud` moves it to the top level, placed **before the `# ── AWS production ──` header**, and the header still describes `cloud`. Before, it was wedged between the header and `cloud`, and the header became `nginx`'s.

**`core.validate` made a function that doesn't throw on `unknown` (backlog #30)**: `validate(input: unknown)` is the contract, but it threw `TypeError` on leaves with mismatched types. When it throws, `io.checkSource`'s try/catch flattens it into a single E000 "cannot be validated" **with no position**, so the user can't tell which line is the problem.

**Cases were found by fuzzing rather than enumerated by hand** (`validate.fuzz.test.ts`, fast-check): hand enumeration covers only the shapes imagined, and this function's risk is precisely "shapes not imagined". Deep paths open up only with an arbitrary that imitates the schema's structure and makes **only the leaves adversarial** (completely random JSON drops out early at the `version` check). Beyond the 3 cases the backlog listed, it found `views: [null]`, `icons: {inline: null}` and a string `children`.

**The biggest finding came next: a type error in a single leaf switched off all semantic checks.** `fatal` looked only at the first segment of the path, so `nodes[0].z` was also treated as "nodes collapsed", and writing `z: "x"` on one node made duplicate id (E202), missing reference (E201) and ancestor↔descendant (E211) **disappear entirely** (measured). The code was out of step with the intent written in the comment (*"version/nodes missing, type collapse"*), so it was narrowed to `path.length === 1`. **This narrowing and the leaf guards are a pair**: once narrowed, semantic checks actually reach broken documents, so without guards crashes would increase.

Design: every place that touches a leaf goes through `strOf`/`arrOf`/`objOf`, and on a type mismatch it **skips quietly**: the schema has already issued E101/E104 on that path (every related field has a type in the schema). Issuing on top piles up duplicate markers and, worse, becomes **a diagnostic that blames the wrong cause**: when both `from` and `to` were absent, `undefined === undefined` produced `E206 from == to ("undefined")`. 4 kinds of phantom diagnostic were removed (E206 self-loop · E201 `"undefined"` · unused kind `"0"` from a scalar `kinds` · unknown key `"0"` from an edge written as an array). The normalization layer, by contrast, **keeps positions**: filtering out non-object node entries would shift the diagnostic paths of later siblings by one, so they are filled with empty nodes.

**Edge diagnostic indexes are based on the original** (#30-3): `edgeAt[i]` = the original index of the normalized `doc.edges[i]`. With an EdgeString that failed to parse in front, the markers of later edges were placed on that failed line.

+22 tests (869 total): `validate.fuzz.test.ts` (7: 2 properties × 4000 and 2000 runs + 5 cases #30 named) · +11 in `validate.test.ts` (4 phantom diagnostics, position keeping, 3 showing a leaf error doesn't switch off the rest) · +5 in `checksource.test.ts` (4 diagnostics with positions + the #30-3 index). **22 of 26 mutants detected**: all 4 remaining were confirmed to be **unobservable** (the undefined key of `isContainer` · the undefined element of `ancestry` · `extends` in `detectVariantCycles` · `layout.mode`). These are not crash guards but **type honesty** to avoid using `!`, so there is nothing for a test to protect. Conversely, the `arrOf` wrapped around `doc.nodes` was **removed**: it is an array created by `normalizeDoc` just above, so the invariant is proven in the same file, and keeping it would be a false signal that "it might not be an array".

Measured (real browser, source panel): the three lines `- {id: a, z: "x"}` / `- {id: a}` / `- a -> nope` get 3 markers + `3 errors` in the status bar (before, only the first line). For `- "garbage"` / `- a -> nope`, E106 and E201 are placed on their own lines (before, both on the earlier line).

**Four strands of leftover io odds and ends (backlog #11)**: a one-line refactoring note was hiding two correctness defects. Sorted out by item-by-item measurement + adversarial review (12 agents).

**The flow separator absorption scan was blind to comments**: the separator absorption of `removeFlowSeqItem` and `removePair` was a `/\s/` scan, so (i) on a same-line comment after the separator it ate the protecting space, giving `[#` → `MISSING_CHAR` (sequences only), and (ii) when the separator was on the line after a comment it couldn't eat the comma, giving `[ ,` → `UNEXPECTED_TOKEN` (both sequences and maps). The corruption guard catches it, so the file isn't broken, but in studio the op was canceled and only E999 appeared, so **that node could be neither deleted nor moved**. Fixed with a single `flowSeparatorSpan` that the two callers share: **the order matters** (fix first, then extract; the other way around promotes the defect into the shared part).

**The domain of the insertion `index` is now enforced**: the 01-schema §10 the backlog cited has no such contract (`index` appears 0 times in the whole text), and 03-ux §1.3 had written it as a **producer discipline**, *"never entering that domain at all"*: no layer had a duty to verify. Added `core.isValidInsertIndex`, and core and io accept only integers of 0 or more with the same predicate (rejection, not clamping: a clamp puts negatives into the middle insertion path and touches the #9, #38, #39, #52 surface). The separate branch of `node.move` (io already clamped, and in flow notation `relocateNode` didn't even trigger, so io gave two results) was closed along with it. Separately: the inverse op of `edge.add` used `ids[op.index]`, which at `index > len` produced `id: undefined`, so **undo failed permanently**; fixed to use the effective insertion position.

**The trailing comment of a zero-width value was absorbed into the value**: for a key without a value (`label: # todo`), the null value's range starts at the `#`, so value replacement ate the space in between, giving `label: L# todo` (the value being `"L# todo"`): 0 errors, the guard passed, and the meaning diverged from core. At width 0 it now **only inserts** after the colon. Comments above block values were not fixed (the folding §10.2 approved, #51, + comment migration is a #52 judgment).

**Empty maps had no defect**: there is no op at all that inserts a key into a nested map (`NodeField`/`EdgeField` are flat). The check was left as a test and the unverified mark in ADR 0003 removed. The "empty block map" branch of `setMapField` was unreachable and removed.

**The lossless condition of §10.1 was only half implemented**: demoting an object edge to a string is *"only when a lossless round trip is confirmed"*, but `edgeStringIfExpressible` looked only at whether the fields could be expressed and didn't count comments. **Two shipped buttons** (the edge inspector's "Remove all" · double-clicking the last waypoint) silently deleted comments inside the item. With comments, anchors or tags, there is no demotion.

**A patch failure froze the canvas permanently**: the catch in `applyOpsAtomically` and `recompute` **accumulated** E999 in `this.diagnostics`, and `recompute` returns early on a single error (§2.1), so after one failure **no later successful edit reached the canvas** (the only ways out were typing in the source panel, reload or opening a file). A failed patch doesn't touch doc or source, so the document is still valid, and counting it as a document error was a category error: document diagnostics and operation diagnostics were separated, and the latter are cleared on every attempt (the on-screen display is unchanged; only the "blocking" status goes away).

**Comments in flow view replacement were moved to pending decisions (#9, #52)**: adversarial review refuted it 2/2: it is a limit ADR 0004 (accepted) took on, and switching to field-level editing would preserve anchors, which falls into #9, and would turn comment loss into stale comments, which requires the #52 judgment. The current behavior was pinned byte for byte and the sentence in ADR 0004 corrected (**the block path is broader**: a one-line item unfolds into several lines and `collapse: [a, b]` becomes block too).

+45 tests (914 total): `flowsep.test.ts` (18) · `valuestyle.test.ts` +11 · `comments.test.ts` +7 · `patch.test.ts` +7 · `editorStore.test.ts` +3. **19 of 22 mutants detected** (the remaining 3 are an unreachable assertion · the `compute` error clearing (no document can be made that makes the engine throw) · the anchor part of the demotion block (a conservative choice that is not a defect in itself)). Measured (real browser, the shipped button): the inspector's "Remove all" deletes only `waypoints` and leaves the comment and column alignment of `to: b            # destination chosen by hand` as they are; before, the item became `- "a -> b"` and the comment disappeared.

**Deletion UI — nodes, edges, views (backlog #54)**: the op layer was complete but there were 0 UI producers. The policy planner `deletion.ts` (`planNodeDeletion`/`planEdgeDeletion`) + four triggers: `Delete`/`Backspace` (03-ux §9.1 lists only `Delete`, but Mac keyboards lack that key, so it was extended) · the inspector delete button · the ✕ on view chips · RF `deleteKeyCode={null}`.

**Verifying the design premises by measurement before starting showed that six were wrong, two of them bigger than #54.**

**`dispatch` didn't revalidate the document**: `diagnostics` belonged to `ingestSource` alone, so even if a missed cascade made the document invalid there were 0 diagnostics, `compile` quietly dropped the broken edges so the screen looked fine, and `save()` wrote it to disk and cleared dirty (after that, source panel edits were refused permanently: `checkSource`'s baseline demotion covers only **syntax** errors). The "canvas freezes" of 03-ux §2.1 is a rule of the **source panel** pipeline and doesn't apply to this path. Added revalidation after `applyOpsAtomically` succeeds (no rollback: there is a path for opening and fixing a document that already carries errors). The repo had written this silence down in a test comment.

**That revalidation immediately exposed a hole in `planReparent`**: moving the fixture's `nginx` into `svcs` makes the edge `nginx -> svcs` a containment relation, so E211 (R12), but the rule that `planEdgeCreation` enforces when **creating** an edge was missing on the **moving** side. The moved subtree is now compared with the new ancestor chain and refused.

**Ordinals of derived edge ids shift**: `~n` is the order of appearance of that pair, and core and io recount it on every op. Deleting the same pair in ascending order **quietly deletes the wrong edge** (measured: `[~0, ~1]` → the first and the third). Incidental edges are emitted in **descending** document index. For a **merged edge** (one line on screen = N document edges), all of `sources` is the target, following the propagation precedent of `EdgeInspector`.

**No confirmation modal was made**: the repo has not a single modal, dialog, confirm or context menu (§4.2 and §5.1 exist only in the spec). Instead the button label states the cascade **before you press** (`Delete (also 4 descendants · 5 edges · 1 view rewritten)`), and a banner afterwards summarizes. View rewrites don't get comments back even with undo, so the banner says so. The **fallback to the `All` view for the active view** was not existing behavior but new code (`view.remove` doesn't touch `activeViewId`). Also: fixed `pruneHidden` not clearing `sessionCollapsed`, which let **a dead session override come back on undo**.

+24 tests (938 total): `deletion.test.ts` (20) · `reparent.test.ts` +4. **13 of 14 mutants detected** (the remaining one was confirmed unreachable and removed from the code). Measured (real browser): inspector button → 18→13 nodes, 5 `svcs` edges gone, schema check passed, banner warning / `Delete` → `Mod+Z` restores / no response with focus in the source panel / view chip ✕ → status bar `View: All`.

**`save()` validity guard + baseline demotion for semantic errors (backlog #55)**: `save()` wrote to disk without any check and cleared dirty. #54's revalidation made invalid documents visible, so the exit door was closed: the judgment is **the same rule** as the source panel (block only **new** errors relative to the baseline; the baseline is `savedSource`). Blocking everything would keep a user in the middle of fixing a file that already carries errors from saving partway.

**While at it, the asymmetry in `checkSource` was removed, and this is the bigger one.** Baseline demotion existed **only for syntax errors**, so a file that opened carrying one E201 was a document where you couldn't change a single character of a comment in the source panel. The same per-code budget was applied to semantic errors too (comparing paths misjudges when items shift), and demoted diagnostics **remain visible as warnings** (hiding them would lose the things to fix).

A failure goes out not as a document diagnostic but as an operation diagnostic (`opError`, kind `save`): a failed save doesn't change the document, so the document is still valid. A successful save also clears the remnant of the previous patch failure.

+11 tests (949 total). All 8 mutants detected. Measured (real browser): pasting a broken edge is refused from commit with `Unapplied source errors: 3`, the canvas keeps 18 nodes, and the committed document passes. The "keep editing and saving a file that already carries errors" side needs a file picker, so it couldn't be checked in the browser; unit tests cover it.

**Anchor graph Phase 1 (backlog #56, [[0006-anchor-graph]])**: io owns an **explicit side table** (`packages/io/src/anchors.ts`) with anchors and aliases extracted from the CST in one pass. Until then anchor rules had grown wherever they were hit, six copies that contradicted each other: in the same document, removal of a flow item was **refused** with 2 items but it was **silently deleted** with 1. The root cause was "nobody knows how many aliases there are", and once that was known the rules became one: *a definition whose aliases remain outside the edit span is neither deleted nor replaced.* **#39** (flow insertion steals an anchor, leaving undo at a dead end) and **#53** (map pair removal creates a `""` key that didn't exist) were closed within it.

**Token spans come from a reverse scan + self-check**: `srcToken.props` is `undefined` at the node level (16 kinds measured), so the CST can't give them, and a forward tokenizer can't be used either because verbatim tags contain `,` and `:`. If the found name differs from `node.anchor`, it retreats to **opaque** and refuses (it doesn't cut bytes at a wrong offset).

**Five places in the design turned out wrong during implementation.** Two were defects in code I had just written: the reverse scan picked up **an anchor of the same name inside a comment**, creating silent corruption where a new item was eaten by the comment (fixed by masking comments first), and the **name→item map** model judged wrongly when the same name was redefined (YAML accepts redefinition without error and binds an alias to the nearest definition → an array in document order). Third, a test showed that **tags rebind too** (`[!!map {id: x}, {id: y}]` → deleting x makes y inherit the type), so the target was widened to all props. Fourth, when the judgment range was taken as the actual deletion span, a block sequence's range starts at the `-` of the first item, so it misjudged **the sequence's own anchor**. The fifth is below.

**A defect #54 had planted surfaced**: even when the anchor guard refused, the deletion UI showed a "Deleted" banner (real browser). That was because `dispatch` marked failure only as `opError` and didn't tell the caller; it was changed to `Promise<boolean>`. Also: `ingestSource` parsed the **original** (possibly CRLF), so graph offsets could be out of step with the snapshot source (LF) (invariant A of #32 is now applied to the graph too).

**Closed an old blind spot**: *"the fast-check property does not generate anchors, so it cannot catch this"* (a remaining risk in this document). `anchorprop.test.ts` runs 7 kinds of anchor documents × 300 runs together with an **expected-value table**. The contract is **(success ∧ core≡io) ∨ explicit rejection**, and statistics make the test fail if rejections dominate, which blocks the self-deception where every guard retreats to rejecting and the suite still turns green. The property immediately found that **the divergence surface of #9 is wider than the one document I had picked** (whenever an alias points at the value of an editable field).

Added a **node-level** shared badge to the inspector (a field-level one would require changing the signatures of 5 sections, and anchors under `kinds` have no corresponding field). The wording states the **consequence**, not the state: `editing changes N other places` / `value borrowed from N places`. Phase 1 does not block such an edit (#9 Phase 2), so the user needs to know what to watch out for.

+61 tests (1010 total). 13 of 14 mutants detected (the remaining one is a double defense on the token boundary: the scan stop set does the same job, so it is unreachable, as noted in a comment). Measured (real browser): the node that defines `&brand` shows `editing changes 1 other place`, the `*brand` node shows `value borrowed from 1 place` · deleting a node whose alias is still alive is **rejected, and no false banner appears**.

**Horizontal overflow of export labels: delegated to the renderer (backlog #48)**: the vertical case (#41) was closed by widening the bounds, but the horizontal one remained. Layout does not measure text, so box width does not know the label length (auto size for a leaf is the `defaultSize` constant). **Clipping is the wrong answer for export**: a static SVG has no tooltip, so the clipped characters cannot be read at all. Clip plus tooltip is right for the canvas (interactive); export gets a different prescription.

With `textLength` + `lengthAdjust="spacingAndGlyphs"`, the renderer **compresses** the text into the given width. No font is measured, so determinism (same input → same SVG bytes) holds. **Attaching it conditionally is the key**: `textLength` forces an exact width, so on a short label the glyphs stretch to fill the box. The decision uses an estimate from the `estimateTextWidth` constant table and counts **Hangul and CJK as full-width** (a uniform `0.6` estimate sees this repo's Korean labels as 40% narrower and misses the ones that really overflow). Not only headers but also the leaf label, sublabel and endpoint go through the same test.

+10 tests (1020 total). All 7 mutants detected. Measured (real browser `getBBox`): the fixture's longest band label at the time (Korean, 21 characters) had a natural width of **189.4px** against **172px** available, overflowing by 17px; it now fits in exactly 172px **without a single character being cut**. The other labels are unchanged (golden snapshot bytes identical).

**Palette auto-collapse below 1280 (§1.1)**: `matchMedia("(max-width: 1279px)")` fires only when the threshold is crossed (a `resize` listener would fire on every frame while the window is being dragged). Measured: 1279 → collapsed (canvas 583px), 1280 → open (435px).

**Collapsing does not write the saved preference.** 1280 is the "minimum supported resolution", so this is a layout constraint, not a user preference: the visible value is kept derived as `intent && !(narrow && target && overridden by the user)`. All four transitions were checked in a real browser: narrowing → collapses (stored value stays `"1"`) / **widening → comes back** / if the user opens it at a narrow width it opens and stays open even when resize fires again / re-entering a narrow width → the constraint applies again.

> [!note] The derived model replaced the `persist: false` of #36
> The earlier version collapsed only the screen with `setPanel(name, false, {persist: false})`. A review verifier **proved by measurement that this approach also behaves correctly if the caller uses an entry edge guard (`isNarrow && !wasNarrow`)** (dismissing the concern I had left). There are still two reasons for switching to derivation: (a) the panel did not come back on widening, so briefly narrowing and then widening the window left a palette the user never closed still gone, and (b) correctness hung on an **implementation detail**, the caller's edge guard, so it would break silently if someone later used a plain resize listener. With derivation the store enforces it, and a test pins this by replaying "the user opens it, then 5 resizes in a row".

The palette is the only auto-collapse target (§1.1 specifies only that). At 733px, with the source panel and inspector also open, the canvas is 256px (191px before auto-collapse). Shrinking at narrower widths was not added because the spec does not set a priority.

> [!warning] The three-way split gave the §1.1 auto-collapse its first real target
> On a 733px viewport, opening the palette, source panel and inspector together squeezes the canvas pane to **191px** (16% zoom, measured). "Auto-collapse the chrome below 1280" (§1.1) is still unimplemented, but the thing to collapse (the palette) now actually exists, so the grounds for #26 are in place.

**Panel state merged into uiStore (04 §3.1)**: `apps/studio/src/panels.ts`. Before, it was scattered over 3 App local states (`usePersistentToggle`) + 6 Toolbar props + 3 key branches. The scattering had a real cost: a comment was fending off a **trap where `Mod+B` / `Mod+Alt+B` were shadowed by branch order** ("Alt has to be checked first"). It is now an **exact-match table lookup** in `PANEL_SHORTCUTS`, so the trap is gone.

`usePersistentToggle.ts` had App as its only consumer, so it was deleted entirely. Toolbar subscribes to the store directly instead of taking props (so that the §6 command palette does not have to request the same bundle again).

**Covers what #26 requires**: `setPanel(name, open, {persist: false})` collapses only the screen and **keeps the saved user setting**, since briefly narrowing the window must not erase the setting for good. It is idempotent under repeated resizing (same value → no notification → no rerender). If the user opens the panel themselves at a narrow width, it opens.

The width (§1.1 source panel 28–60%) was left out on purpose: that feature is unimplemented, so adding it now would be dead state. The spec does not say whether to auto-restore on widening, and thanks to `persist: false` the stored value is safe whichever is chosen, so it was left to the UX decision in #26.

Measured: three panels toggle independently + localStorage updates immediately → all restored closed after reload / real keys `Mod+Alt+B` and `Mod+B` do not shadow each other (`["1","1","0"]`) / `Mod+\` toggles the source panel / `Mod+Alt+S` is null in the table → falls through to save (same as before) / the diagnostics panel is session-only / diagnostics stay after HMR. 21 tests.

> [!warning] A test I wrote **could never fail** (the review caught it as high)
> The only test guarding `persist: false` was written as `globalThis.localStorage?.getItem(k) ?? "1"`, but the studio test environment is `environment: "node"`, so there is no `localStorage` at all: the optional chain yields undefined, `?? "1"` covers it, and **both assertions collapse to `"1" === "1"`**. The core contract of #36 had no coverage.
>
> A fake storage is now injected (stub → dynamic import, so the initialization read is covered too) and verified with mutants: removing the `persist` guard → fails; making initialization ignore the stored value → fails. It now really guards the contract.
>
> **A third lens caught two more things that affect this user directly**:
> - **`Mod+\` dies with a Korean input source**: the macOS two-set (2-beolsik) layout remaps the physical backslash key to `₩`, so `e.key` arrives as `"₩"`. Added a fallback to `e.code` (physical key, layout-independent): `Backslash` → `\`, `KeyB` → `b`. Letter keys that arrive as jamo are solved too.
> - **The diagnostics panel closed on every HMR**: module-scope state is reinitialized, and a session-only value cannot be recovered from localStorage. Carried it over with `import.meta.hot.data` (a branch that does not exist in the production bundle). Measured: it stays open even after touching `panels.ts` twice.
> - Made parsing of the stored value strict: using only `raw === "1"` turns every unrecognized value (old format, corrupted) into "closed", so **a panel whose default is open closes silently**. Only `"1"`/`"0"` are accepted and everything else falls back to the default. Verified with mutants (removing strict parsing → 2 failures, removing the code fallback → 1 failure).
>
> Also fixed: the table lookup **resolved inherited `Object.prototype` members** (`panelForShortcut("constructor")` → `Object`), so an `Object.hasOwn` guard was added. `Mod+Alt+\` no longer toggling the source panel is an **intentional change**, and the reason is recorded: AltGr on Windows sets ctrlKey+altKey together, so on layouts where backslash is an AltGr key (German, Nordic, Polish, Czech, Turkish, Brazilian) the previous version toggled the source panel **when the user simply typed a backslash**. The separate subscriptions of the 3 toolbar buttons had zero isolation benefit (all three read the whole PanelState), so they went back to a single subscription in Toolbar.

**Still unimplemented**: the rest of the palette (icon catalog, variant presets, search) · creating edges by **dragging** (port dots, #49; the connect tool E is done) · drag-resizing the source panel (28–60%) · the W308 diagnostic (warns when auto layout moves an endpoint of a waypoint edge) · edge right-click context menu · multi-selection · smart guides (for both drag and resize, including the same W/H matching of §3.2) · local preview while typing (required by §1.5, can reuse the `previewNodeDrag` path) · node inspector follow-ups (container Children section / badges (no consumer, #18) / variant color swatches / id rename / no-selection document mode).

## Session of 2026-08-02: #56 Phase 2, write policy for anchored values (closes #9)

Phase 1 unified the edits that **delete or intercept** anchors; this closes the other half: core (memory)
and io (text) diverging **on edits**. `packages/io/src/anchorwrite.ts` (policy) + wiring in `document.ts` +
`apps/studio/src/components/anchorScope.ts` (UI model) + an inspector segment + an after-the-fact banner.
For details and the record of the design rebuttal, see "Implementation results (Phase 2)" in [[0006-anchor-graph]].

**What diverged**: in `nodes: [{id: a, label: &v L}, {id: b, label: *v}]`, editing the label of a made io
replace `&v`, which changed **b as well**, while core changed only a. There were 0 diagnostics: the canvas
shows that only a changed, but b has changed in the file too, and on reopening, the canvas tells a
different story.

**There are two policies, both derived from the batch** (decided again for each op from the source at that point → order-independent):

| Batch | io | Result |
|---|---|---|
| Definition site only | **Expand, then edit**: **copy the source bytes** of the defined value into each alias site, and give only the definition the new value | Sharing ends · matches core |
| Definition + **all** aliases set to the same value | Write only the definition and **skip** the alias ops | Sharing is kept · matches core · **undo round-trips byte for byte** |

> [!warning] Implementing *"[All] = fan-out into N ops"* exactly as the ADR designed it **kills the anchor**
> The range of the value node at an alias site is `*v` itself, so replacement overwrites it with a literal and `&v` is left as an orphan with 0 aliases.
> **The document hash matches**, so neither the semantic-equivalence property nor the golden complains; sharing
> just stops working from the next edit on. The right implementation is **fan-out in core, only the single definition in io** (hashes matched
> in all five shapes, measured).

**Doing expansion as a byte copy removed several problems at once**: notation is preserved for free (`[10, 20]` is not
flipped into `{x, y}`), it does not go through `styledValue`, and **there is no need to touch the anchor token** (an orphan `&v`
with 0 aliases is valid, so it stays, as P6 says. Removing it would need a span helper that branches on whether the value is on the same line, and
removing it unconditionally gives `BLOCK_AS_IMPLICIT_KEY`). It is also **independent of core's op vocabulary**, so aliases that ops
cannot reach, such as those in `kinds`, `meta` and `x-ref`, converge too. The price is that **multi-line values cannot be expanded**: they are rejected with the anchor named.

**Deletion cannot fan out** (deleting the definition leaves the skipped aliases unresolved). Deleting a definition site
always expands first, so the "definition first" order, which used to fail the whole batch with `SourcePatchError`,
now succeeds.

**The core of this is the io default policy, not the UI**: `anchorprop.test.ts` hits io directly without a UI,
and **6** of the 11 producers of `node.set` are **outside the inspector** (canvas drag, resize, reparent, waypoint).
So those six paths were fixed for free without a toggle, and a way became necessary to **report that sharing
was broken on that side**: io reports the number of expansions (`applyOpsToSourceReported`, existing signature kept, non-destructive per R9),
the store carries it as `sharingBreak`, and App shows a banner. The opposite choice ([All shared places]) is **not announced**:
the user just clicked it, and the result is all visible on screen.

**Closed blind spot**: removed both `allowDiverge` exceptions in `anchorprop.test.ts` and **deleted the field itself**
(a leftover escape hatch becomes the hiding place of the next defect). Added 5 kinds of documents, including 3 unreachable aliases, two sites on the same node and
sequence shorthand, plus a fan-out command. The contract is absolute: **0 silent divergences**.

+43 tests (**1063** total) · **all 13 mutants detected**. Two survived the first sweep: one was a
**false survivor whose mutation had not been applied** (the perl pattern did not match; rerun with the exact mutation, it was detected), and the
other was a **real hole**: with the early return `aliases.length === 0` removed, replacement passes by accident because the fan-out test is `every` over an empty
set, which is true, but **only deletion** is wrongly rejected. That case was added as a test.

**Measured (real browser)**: `[This place only]` → the 2 alias sites freeze into literals and the banner `YAML anchor sharing was broken; 2 other places keep the old value` appears / `[All 2 shared places]` → both `*t` survive and all three change · no banner ·
✓ Schema valid / if there is a `meta` alias, only that option is disabled.

> [!warning] A real browser caught my defect again: `SegmentGroup.disabled` turns off the **whole group**
> So even `[This place only]`, which is always possible, turned grey and it looked like "nothing can be chosen".
> Fixed by adding `SegmentOption.disabled` (per option): **having fewer choices and having a dead control are different
> states.** The repo has no React render test infrastructure (`environment: "node"`), so a real-browser measurement is the only
> evidence for this. It is the fifth case in this session where UI wiring was caught only by an actual click.

**Also fixed**: when writing a value at an alias site, `styledValue` saw the `Alias` node and lost the notation:
editing a site that references `position: &p [10, 20]` flipped it into `{x, y}` (the anchor-path version of #50).
The definition node is now `resolve`d and passed in.

**Remaining loose ends**: the edge inspector has no toggle (`EdgeInspector` has no `key`, so it cannot hold local state, and
the ordinal problem of derived ids (R26) stacks onto fan-out; **there is no divergence**, only no choice) · the delete UI cannot announce an anchor rejection
in advance · `- *alias` **items** are a §2.2 dead zone missing from the source map (split off as #57: on measuring,
`nodes: [&n {id: a}, *n]` turned out to be an invalid document with E202, and **the real reproduction is the `x-anchors` convention that §7.3 recommends**
itself: `x-tpl: &n {id: tpl}` + `nodes: [*n, …]` has 0 diagnostics, yet the source map has no `tpl`).

## Session of 2026-08-02 (2): multi-selection (§3.1 · §1.5 · §3.3)

Widened app selection to a set: `SelectionTarget[]` + Shift toggle + `Mod+A` + rubber band + multiple rings and a bbox
frame + multi-highlight in the status bar, outline and source + **a union planner for multi-delete** + multi inspector.
Four new pure layers: `pruneSelection`/`applyClick` (selectionVisibility) · `planDeletion` (deletion) ·
`multiEdits.ts` · `sourceHighlight.ts`. +46 tests (**1109** total) · **all 13 mutants detected**.

**Measurement before starting refuted 8 premises, and three of them changed the scope.**

1. **`core.ViewState.selection` was a dead field**: 0 readers (the JSON compiled with an empty Set and with a set of 5
   was byte-identical). **Removed it.** The reason was not that it was dead but that **it caused misjudgments**: the premise "core
   already has set selection, so reviving it will make the scene draw the rings" arose precisely from it.
2. **Today's single selection was already out of sync**: the status bar used the unguarded original, the inspector the guarded value,
   and edges were unguarded. When a selected node was collapsed, "1 node selected" and "Nothing selected" showed at the same time.
   So **unifying the source of truth came before turning it into a set**, and that is half of this work.
3. **Mapping through `visibleTarget` collapses N→1** (four children of a collapsed `svcs` → one proxy). Cleaning up what is held
   must be a **filter**, not a lift: comments and tests nail down that the two functions point in opposite directions.

**Multi-delete must be one union.** Calling the planner per target and concatenating breaks in three ways: the first two
fail loudly with `E999`, but **the third produces an invalid document while looking successful**: two `view.upsert` ops
each rewrite the same view, and the later one revives the id the earlier one removed (`applied: true` + E205). This is the class of
silence that #54 removed, so that mutant was put at the top of the sweep list.

**Alignment (#58) and Mod+G (#59) were left out**: §1.5 includes them in the multi inspector, but **adding the buttons would either
break the document or do nothing**: 15 of the 18 alignable siblings are ELK-placed without coordinates, so partial
alignment throws unselected siblings off by up to (-392,+792)px, and `node.wrap` is a dead op on which io's `structuralFallback`
throws. The inspector states this in one line.

**`Mod+A` was reduced to the root context**: §3.1 says "direct children of the current context", but the selection
context stack (§3.3) is entirely unimplemented (#61). A code comment records that this is a reduction.

**The crux of the rubber band was that RF is controlled**: it does not apply `select` changes to its own store, so
reading `getNodes()` in `onSelectionEnd` returns nothing. The changes have to be **accumulated** between `onSelectionStart`
and `End`. And RF sends `select` **on a plain click too**, so absorbing it unconditionally kills Shift
toggle. As §9.1 says, panning stays on `Space+drag`, middle and right click, and left drag was given to the band
(`selectionMode={Partial}`; the default `Full` differs from the spec's "intersection").

> [!warning] Three things a real browser caught, all in code that had passed unit tests (sixth time in this session)
> - **Clicking the empty canvas turned the app blank**: `applyClick` could not take `null`. The cause was that the branch
>   existed only in the React callback, so it was **moved down into a pure function** and tested (mutant m1).
> - **Shift toggle left only the last one**: the band absorber also ate the `select` of a plain click.
> - **RF's internal ring was not cleared**: returning the same reference for an unselected node makes RF keep its own
>   `selected` (it **merges** rather than being controlled). `selected: false` has to be explicit for our bookkeeping to win.
>
> Two harness traps are also recorded (not product defects): a synthetic `MouseEvent` has no `view`, so d3-drag
> dies, and a synthetic `PointerEvent` makes `setPointerCapture` throw, which aborts the start of RF's band. The rubber band
> can only be verified with a **trusted drag from `computer`**.

**Measured**: Shift-selecting three → 3 thin 1px rings + a dashed bbox frame + `3 nodes selected` + `3 selected` /
toggling one off 3→2 / clicking the empty canvas → `No selection` / `Mod+A` → 3 roots / rubber band → 18 / bulk
variant `service`→`aws` changes only the three and **preserves alignment whitespace** / multi-delete → 18→15 + banner `Deleted 3 nodes` +
✓ Schema valid.

**Cleaned up along the way**: `SelectionTarget`, not `SegmentGroup`, became the source of truth for the selection type
(`CanvasSelection` is a deprecated alias) · `elevateNodesOnSelect={false}` (RF raises selected nodes to z 1000,
but our leaves are already in that band, so a container's opaque background covers the leaves) ·
`selectionKeyCode/multiSelectionKeyCode={null}` (Cmd+click leftovers = today's bug).

**Remaining**: #58 align and distribute · #59 Mod+G · #60 bulk edge kind + the EdgeInspector representative-comparison bug ·
#61 context stack.

## Session of 2026-08-02 (3): #58 align and distribute (§4.2 · §1.5)

A pure planner `apps/studio/src/components/alignment.ts` (eligibility + 6 directions + distribution + **bake**) +
`AlignGrid.tsx` (the §4.2 toolbar and the §1.5 inspector grid are **the same component**) + a floating toolbar on the canvas +
the `align.ts` shortcut table. +30 tests (**1139** total) · **all 14 mutants detected**. **Store, io, core and layout:
0 changes.**

**Measurement before starting refuted the backlog numbers twice over**: in the *"15 of the 18 alignable siblings are
ELK-placed"* that I had written, 18 was the **node count of the whole document** and 15 the number of nodes without `position`. 7 of them are
band children and so not subject to alignment or bake, and the number actually placed by ELK is **8**. Also, *"`autoPositioned` has 0 consumers,
so exposing it from the store comes first"* was wrong: by definition the value is `{parent is free ∧ no position}`, and
studio already has both pieces (`isAutoParent` · `def.position`).

**The real bug was not 'alignment' but 'partial pinning'.** `placeFree` hands only the children **without** coordinates to
ELK and seeds the siblings that have coordinates as obstacles. So baking a single sibling **exactly where it is now**
changes the input graph, and the unselected `live-captions` strays by `(-392,+792)px`: even an alignment that changes no coordinate
by 1px breaks the picture.

**The bake scope was the heart of this work, and one level was not enough**:

| Bake scope | Drift outside the selection |
|---|---|
| None | `app-server (604,-388)` + all its descendants |
| Only the free siblings under the parent | **Still** `(604,-388)` |
| + the parent itself | `live-captions (0,2808)` |
| **+ all free siblings at every ancestor level** | **(none)** |

ELK runs per container scope, but **auto sizes propagate upward** and change the input of every ancestor level. The bake itself is
lossless and idempotent (0 movement · 0 diagnostics · 0 source round-trip change · 0 over 3 repetitions).

**The 602px jump disappeared too**: it was one round of the root AABB push-out (`470+84+48`), and it is **discontinuous at a 1px
threshold**, so camera correction could not absorb it. Of the 6 directions it occurred only with top align.

**The honest cost**: alignment permanently pins that group and its ancestor chain, which lose automatic overlap avoidance. There is no
alternative, so this is accepted, and a banner reports it as `N positions fixed in the document`. Overlap is a **normal result** of alignment
(only one axis is aligned), so it is counted and reported; automatic resolution is #64.

**Four rejections**: fewer than 2 · mixed parents (the spec's wording) · row/column/grid parent (without blocking it, dead
`position` values pile up in the source: a "button that does nothing") · a collapsed container, **only for operations that use its size** (w and h are the
preset collapsed card, so they are off by 32px once expanded; left and top pass because they look only at x and y).

**Distribution is disabled in all 4 fixture groups** (negative gap). Letting it through would not just overlap but **reverse
the order**. The remedy, equal spacing (§4.2), was split off as #62.

**Shortcuts are a third effect** (`Alt` only). It does not touch the gates of the existing two: the early return on
`altKey` in the bare-key handler is the only thing preventing the `Alt+H`↔`H` (hide individually) and `Alt+Shift+H`↔`Shift+H` collisions.
The table lookup copies `panels.ts` exactly (including the `Object.hasOwn` guard). On macOS `Alt+A` arrives as `å`,
so the physical-key fallback in `normalizeKey` is essential.

> [!note] The mutant sweep exposed **two holes in my tests**
> Removing the band guard and the rect guard of `bakeTargets` still left the suite green: both tests called it with `parentId: "cloud"`,
> so **no level in the ancestor chain reached those guards** (the same class as the "test that silently skips" from early in the
> session). Fixed so they are reached, using a synthetic document (free > row band > free) and `othersOverride: "hide"`.
> In the process one more fixture premise turned out to be wrong: the default for nodes outside a view's `match` is **dim**, not hidden.

**Measured (real browser)**: the toolbar sits at the top center of the bbox · only distribution is disabled, with a reason / left align →
`Moved 1 item · 3 positions fixed in the document · 1 pair overlaps` + **0 movement outside the selection** + ✓ Schema valid /
`Mod+Z` → all rects restored + dirty cleared / row band children → 8 buttons disabled + W303 reason tooltip /
`Alt+W` (arrives as `∑`) → the physical-key fallback works.

**Spec correction**: the toolbar position disagreed within the document (the §1.1 ASCII is a fixed band at the top, §4.2 follows the selection).
**§4.2 was made the source of truth**, and the §1.1 sketch and the §1.4 list were fixed.

**Remaining**: #59 Mod+G · #62 equal spacing · #63 §4.3 transforms (waiting on #59) · #64 overlap · #65 W308.

## Session of 2026-08-02 (4): #59 Mod+G, group and ungroup (§4.2)

A pure planner `apps/studio/src/components/grouping.ts` (`groupScope` · `planGroup` · `planUngroup`) +
a toolbar button + a multi inspector button + an ungroup button in the single inspector + `Mod+G` and `Mod+Shift+G`.
+19 tests (**1158** total) · **all 11 mutants detected**. **io and core: 0 changes.**

**`node.wrap` was never used in the end**: it is a dead op on which io's `structuralFallback` throws. Reviving it would require
150–200 lines of io plus fixing core's non-contiguous undo bug first (#67, #68), so it was **composed** from existing ops:
`node.add (with a placeholder child)` → `node.move × n` (document order) → `node.remove(tmp)` →
`node.set position` (container + children).

> [!warning] **The placeholder child is the key**: without it, comments are lost
> io's `relocateNode` returns null when the destination sequence is flow or empty, which drops into the **reserialization
> fallback**. `children: []` is flow, and with no key there is no seq at all. Of the three measured, only
> `children: [{id: gid-tmp}]` preserves the source text (down to comment column alignment). Coordinates also have to go in a
> **separate `node.set`**, not the `node.add` payload, to be written inline.

> [!warning] A composed workaround inherits **none** of core's guards
> Grouping an ancestor with a descendant leaves the ancestor as `children: []` and promotes the descendant to a sibling (0 diagnostics) · mixing different parents
> pulls nodes out of another container (0 diagnostics) · if the selection order differs from document order, siblings are
> reordered and the round-trip bytes break. The five guards (same parent · ancestor↔descendant · fresh id · **sort by document order** ·
> `index = min`) are the body of this file.

**Ungrouping needed a shadow model**: to leave the container removal cascade to `planDeletion`, the model has to be one in which *the children have
already moved out*. Calling it with the original model puts the descendants into doomed too, **deleting even the edges that pointed at the
children**. The stock fixture passed by accident, so the mutant sweep called for a test with a modified fixture.

**Two premise corrections**: *"a new store method is needed"* was wrong: there is no reason to look up the new container
(container coordinates are relative to the existing parent, and child coordinates are the pure subtraction `childAbs − bbox`, so contentOffset
cancels out). All that is needed is **injecting** `contentOffset`, and the literal 16 is off by (24,24) in a `padding: 40` document
(the #35 regression). Also, core's non-contiguous undo bug gives `[p,r,q,s]`, not the `[p,q,s,r]` the backlog
says.

**"Enter inline label editing immediately" (§4.2) cannot be done because there are 0 primitives for it** (#66). It was replaced by selecting the
grouped container and opening the inspector. **Focus is deliberately not moved there**: the following `Mod+Z` would then go to
the browser's input undo rather than the store, and **the banner's `Mod+Z to undo` hint would become false**. Undo is this repo's safety net,
so it takes precedence over the convenience of focus.

**Measured (real browser)**: `Mod+G` → `defaultPrevented: true` (blocks the browser's find) · banner
`Grouped 2 items · 3 positions fixed in the document` · **0 movement of existing nodes** · comments preserved · 0 traces of `-tmp` ·
✓ Schema valid / the ungroup button announces the cascade up front as `Ungroup (2 children moved up)` / `Mod+Shift+G` → back to 18 nodes.

**Two spec and comment corrections**: the acceptance criterion of item 10 in 09-verification pinned the **op name** `node.wrap`,
so it was changed from the means to the **result**. The note *"includes re-basing child coordinates"* in `types.ts` was also untrue
and was fixed (that branch has 0 lines of coordinate arithmetic, and core could not do it anyway since it does not depend on layout).

**Opened**: #66 inline editing · #67 io wrap · #68 core undo order · #69 ownership of comment runs · #70 anchor guard judges a
move as a deletion · #71 `Mod+.` unbound · #72 auto parent policy.

## 2026-08-03: re-verification right before commit caught a real defect (ADR 0006 Phase 2)

Before committing the five features (#48 · #56 · multi-selection · #58 · #59), `npm run verify` was run one last
time, and `seqShorthandAnchor` in `packages/io/src/anchorprop.test.ts` failed **once**.
fast-check uses a different random seed on every run, so all earlier runs had simply happened not to
produce this condition. **The commit was postponed and the counterexample was traced first.**

**Cause**: `isFullFanout` in `packages/io/src/anchorwrite.ts` asked with `some()` whether "the value this op is about to write exists
anywhere in the batch". **If the same spot is written several times within a batch**, the question itself
is wrong: ops apply in array order, so only the **last write** remains on screen.

The actual counterexample (reproduced after more than 20000 runs): apply `set(a,L140) → set(box,SHARED0) → set(a,SHARED0) → set(b,SHARED0) →
set(b,L140)` to the document `nodes: [{id: a, label: &v L}, {id: b, label: *v}]` wrapped in a subtree.
The **intermediate value** of a (L140) happens to equal the **final value** of b (L140), so the old
test mistook this for a "fan-out" (keep sharing) and skipped the write to b. But the **final value of a is
SHARED0**, so core (a=SHARED0, b=L140, unrelated) and io (b is also dragged to SHARED0 through the anchor)
diverged with **0 diagnostics**.

**Fix**: added `finalValueAt(batch, range)`, which looks only at the value of the op **latest in the array** among those targeting that range.
`isFullFanout` now compares both the definition and the alias sides against this "final value" (the `value`
parameter was removed and it is computed directly from the batch). The reverse direction (differing intermediate values with equal final values
must still be a fan-out) is also pinned by a test: fixing only one direction would retreat into over-expansion, the opposite defect of breaking anchors needlessly.

**Verification**: 11 documents (the existing 8 + 2 with unreachable aliases + 1 with two sites on the same node) × 8–50 seeds ×
2000–4000 runs = up to 176,000–550,000 random reproduction attempts with 0 recurrences. All 3 mutants (reverting to
the first value · allowing fan-out for deletion too · allowing fan-out for alias deletion too) are detected by the new regression tests.
2 regression tests, forward and reverse, were added permanently to `anchorwrite.test.ts` (**1160 tests** total).

**This defect had existed since the moment the #56 Phase 2 code appeared**: this session's property tests had simply happened not to
produce the condition. It is the same class as the lesson from #54 ("the fixture never exercised that condition, so the golden
stayed silent"), except that this time the subject was fast-check's random seed rather than a fixture.
It is recorded as **a case where the habit of rerunning the full gate right before commit actually caught a defect**.

## Session of 2026-08-03 (2): pan/rubber band reversal (2 user bug reports, outside the backlog)

The user reported: (1) even with Space held, if a component is under the cursor you get selection/drag instead of pan, and
(2) dragging the empty canvas defaults to a rubber band, which is awkward; they would like it to pan. This is a UX change that reverses the
source of truth in §3.1, so the detailed background is in the [[03-ux]] §3.1 note. In short: **empty canvas drag = pan (default)**,
reversed to **Shift+drag = rubber band**, and `Space+drag` was fixed to pan even over components.

**The cause of the Space bug was confirmed by reading the RF (`@xyflow/react` 12.11.2) source**: `panActivationKeyCode`
only upgrades `panOnDrag` at the `FlowRenderer` level, while `useDrag` in `NodeWrapper` (the per-node
d3-drag) looks only at `disabled: node.hidden || !isDraggable` and knows nothing about the space state. So
`nodesDraggable` itself is turned off with space (`Canvas.tsx`) to block that path. `onClick` stays
alive even with `nodesDraggable=false` (`hasPointerEvents` turns on just because `onClick` exists), so the click
decision was disabled separately too.

**A second (self-inflicted) bug was caught in a real browser during implementation**: adding left click (0) to `panOnDrag` unconditionally and
gating only `selectionOnDrag` with Shift made Shift+drag produce **a rubber band and a pan at the same time**
(a mix-up where the viewport panned by exactly the drag distance while one node it brushed was left `selected`;
the `translate` delta matched the mouse delta exactly, confirming a pan). Cause: RF makes its own `selectionKeyCode` and pan mutually exclusive
by giving `ZoomPane` `panOnDrag: !selectionKeyPressed && panOnDrag`,
but we have `selectionKeyCode={null}` (Shift+click toggle lives on that path, so it cannot be used; see below)
and so do not get that wiring. Fixed by **gating `panOnDrag` itself with our `shiftPressed`**
(`shiftPressed ? [1,2] : [0,1,2]`): while Shift is held, left click drops out of the pan candidates.

**Why `selectionKeyCode="Shift"` is not used**: that prop makes `Pane.onPointerDownCapture` intervene
regardless of `eventTargetIsContainer` (over nodes too). Shift+click toggle depends on an ordinary click event that reads
`evt.shiftKey` over a node, and this capture handler calls `preventDefault()`, killing
the click itself (per the pointer events spec, preventing the default of pointerdown suppresses the compatibility
mouse events). So gating is done only with `selectionOnDrag` (which reacts only to a start on the empty canvas).
`shiftPressed`/`spacePressed` use `useKeyPress`, which RF publicly exports, as is (the same function as the internal
`panActivationKeyCode` tracking, so blur/contextmenu resets and input field exceptions come for free).

**Verification**: 4 things checked in a real browser (trusted drags from `computer` + coordinates confirmed beforehand with
`getBoundingClientRect`/`elementFromPoint`; eyeballing screenshot pixels gets it wrong, and the first attempt misjudged this time too).
The viewport `translate` delta served as the oracle (pan = matches the mouse delta, selection = delta 0):
(1) Space+drag starting over a node → the viewport delta exactly matches the mouse delta (pan), the node's own
`transform` is unchanged, and the selection text stays `Nothing selected`. (2) Plain drag on the empty canvas → delta matches (pan).
(3) Shift+drag from empty space across two nodes → viewport delta 0 (no pan), `2 selected` + both nodes have the
`selected` class. (4) Adding/removing with Shift+click toggle still works (1→2→1, no regression).
Space and Shift are tracked through keydown events (`useKeyPress`), and the `modifiers` parameter of `computer`
only puts the bit on the drag's mouse events without firing a real keydown (measured: starting with Shift held did not
turn on `selectionOnDrag`), so it did not work. Instead the keydown was fired directly with `document.dispatchEvent(KeyboardEvent)`
and the actual trusted drag was done with `computer` (the `setPointerCapture` limit of synthetic pointer events
still applies, so the drag itself must be `computer`).

**Follow-up report (same day): the hand tool has to cover the cursor and the hit surface.** In Space pan mode, the cursor over a component
was still the pointing finger. RF sets node/edge cursors through two separate classes, `selectable` (=`pointer`) and `draggable` (=`grab`),
and we had turned off only `draggable`, so `pointer` remained (edges showed the same symptom through `.react-flow__edge.selectable`:
**the edge cursor during pan was wrong all along**). The `af-pan` class now sets pane, nodes, edges and handles to `grab`, and
descendants of `.react-flow__pane.dragging` to `grabbing` (`styles.css`). Pan is handled not by the pane but by the d3-zoom of the ancestor
`.react-flow__renderer`, so all of its descendants are pan surface. When it coincides with `af-connect` (crosshair),
**`af-pan` wins**: `handleNodeClick` returns immediately on `spacePressed`, so that click picks no
source or target, and a crosshair would be a lie. UI chrome (Controls, MiniMap, align toolbar) is deliberately
excluded (it is `nopan`, so not a pan surface).

**Fixing only the cursor would be a lie**: two places remained where the hand cursor showed but dragging did not pan,
the resize handles and the edge waypoint handles. Both intercept the drag with d3-drag/`preventDefault`. While Space is held,
**the handles themselves are hidden** (the same policy as removing the resizer during the connect tool · `InteractiveEdge` does not cut off a
drag in progress: the listener is on `window` and the component is not unmounted).

**Measured** (defect and fix compared in the same frame by A/B, removing and adding `af-pan` on the same space-held DOM):
node and edge cursor `pointer` (before) → `grab` (after) / during a drag, pane, nodes and edges are all `grabbing`
(sampled with a `MutationObserver` at the moment `.dragging` appears) / a Space+drag started over a node moves only the viewport,
with the node `transform` unchanged and nothing selected / resizer 8→0→8 · waypoint handles 3→0→3, selection kept /
after releasing Space, the `draggable` and `nopan` classes and the edge `pointer` come back.

> [!warning] Harness trap: when the browser pane is **scaled**, `getBoundingClientRect` coordinates cannot be used as they are
> Reopening the pane gave an 800×804 screenshot while the page was 769×773 CSS px (at first it was 632, 1:1).
> `computer` coordinates are in **screenshot space**, so feeding in CSS coordinates shrinks them by `× 0.961` and clicks somewhere else.
> Node clicks kept doing nothing, which looked like a product regression, but a `click` capture listener showed that the requested
> (162,361) actually landed at (156,347), so it was a harness problem. Convert with `× (800/innerWidth)`.
> The earlier session note "confirm coordinates beforehand with `getBoundingClientRect`" is sufficient **only at 1:1**.

> [!warning] During an earlier verification, one align op was issued on the user's document by mistake: reverted with undo, not saved
> Coordinates taken to be empty canvas were actually over the align toolbar (`align-toolbar`) that appeared after selecting 2 nodes. The click
> pressed an align button and `Undo` became enabled (bottom status bar `Saved`→`Unsaved`). It was not a `git`-tracked
> file, so the file itself offered no rollback, but the app's `Undo` restored it exactly and it returned to `Saved`,
> which was confirmed. The file was never saved (`Ctrl+S`), so the disk was safe from the start.
> Recorded as a harness lesson that overlays shown during multi-selection (the align toolbar etc.) can break the assumption that
> coordinates are "empty canvas": recheck with `elementFromPoint` every time before reusing coordinates.

## 2026-08-04: #63 conversion between free and row/column/grid (§4.3)

A pure planner `layoutMode.ts` (`layoutModeScope` · `planLayoutMode` · `detectCols` · `describeLayoutMode`) +
a toolbar dropdown `LayoutModeMenu.tsx` + rewiring the inspector segment + the multi inspector. +38 tests (**1198** total) ·
**all 11 mutants detected** · not one line of io or core changed. Details are in the [[03-ux]] §4.3 implementation status note.

**Premise verification before starting was run as a workflow (8 agents + 1 synthesis), and 7 premises were wrong.** This session's failure mode
held again, but this time it came out **before a single line was written**. In particular, *"the reverse conversion is free because it is the same code as the #58 bake"* was
measured to be false: `bakeTargets` structurally skips `isAutoParent` levels and returns **0/4**.
The list of premises is in the #63 entry of [[backlog-done]].

**This item was not a new feature but a fix to a half implementation.** The inspector's `Layout` mode segment
was already writing mode (`NodeLayoutSection.pickMode`) and editing the document while omitting the four §4.3 rules:
reordering, gap estimation, deleting dead coordinates and freezing on reverse conversion were all missing. The policy was moved down into the planner, shared by both entry points.

**Three spec sentences broke on real data, so rules were settled**: gap is not the mean but the **median of positive values only** (the mean is negative
for every conversion target, and a negative gap passes with 0 diagnostics while overlapping children) · cols is the **maximum width**
of the row clusters, but √N for one-dimensional arrangements (otherwise the detected value reproduces the current picture and **grid does nothing**) · order is not
lexicographic but **row clusters + sorting within a row** (strict lexicographic order flips the x order within the same visual row). The supporting figures are
in the table in the header comment of `layoutMode.ts`.

**Reverse conversion does not delete `layout` as a whole; it removes only the `mode` key**: the judgment in the old inspector code (*"deleting only mode
leaves gap and padding behind with no meaning"*) was wrong. `padding` and `gap` are effective in free too, so deleting the whole thing moves the children
(measured Δ(-24,-24)). Removing only `mode` gives 0 movement and **undo becomes byte-exact**: with whole deletion, reinsertion
went to the canonical position of §10.2 and swapped the order of `layout` and `tags`. So the right choice also removed a loss as a side effect.

> [!warning] Two things a real browser caught, both in code that had passed unit tests (seventh time in this session)
> - **The `ViewportPortal` overlay was underneath every node** (pre-existing defect). The portal has `z-index: auto` while
>   nodes get a positive value from `zIndexFor` (leaf `1000+depth`). The align toolbar floats in the empty space above the bbox, so it merely happened
>   not to be covered; when the `Layout ▾` menu unfolded over nodes, **clicks reached the node behind** (confirmed with `elementFromPoint`).
>   `zIndex: 5000` on the toolbar container.
> - **Group-and-convert flipped left and right.** `planGroup` inserts children `inDocOrder` to keep round-trip bytes,
>   but in managed layouts the array order is the screen order: `rds`(x=295)+`encoder-host`(x=383) → `encoder-host`(295) · `rds`(399).
>   The unit test looked only at `created`, the child count and W303, so it passed. `inDocOrder` was exported, a reorder op was added on top,
>   and a regression test that **checks the on-screen x order as well** was added.

**Measured**: multi-select `rds`+`encoder-host` → `To row` → 19 nodes · `group` created · child order `[rds, encoder-host]` ·
`layout: {mode: row, gap: 20}` · 0 child `position` entries · the original one-line flow source of `rds` preserved as is · schema passes ·
after conversion the absolute x of the two children is **the same as before** (295/383) / undo → 18 nodes · back to `Saved`.
Reverse conversion `svcs→free` → 4 child coordinates frozen · **0/18 strayed** · undo byte-exact.

**One known loss was filed as #74**: delete child `position` → undo normalizes the shorthand (`[x, y]`) to
`{x, y}`. The cause is that `normalizeNode` at `validate.ts:165` folds the notation **before it enters the store**, so the inverse of no op
knows the original text. `size: [w, h]` is folded on the same line, so **clearing the size in the inspector and undoing** does
the same: this property already exists in the shipped UI and #63 is its second consumer. A test pins the current behavior.
Animation (§4.3:572) was split off as **#73**: conversion moves children by 990–1382px and root ELK reflows the whole
document, so a 200ms translate of the children alone does not achieve the spec's purpose.

## 2026-08-04 (2): #71 `Mod+.` binding · #62 equal spacing (§4.2 toolbar complete)

**#71**: added a `key === "."` branch to the Mod handler. The toolbar `Collapse/expand` button advertised `Mod+.` in
its tooltip, but it was bound nowhere. It calls the same function (`store.toggleSessionCollapse(soleNodeId)`), so there is
one policy. Measured: select `live-captions`, then `Mod+.` → 3 children hidden + shrinks to the preset card (78×41);
press again to restore (94×180), **stays `Saved`** (session state, so not dirty). It does not yield to the source panel:
the same handler's yields for `z`, `a` and `g` rest on CM history, text selection and document structure changes respectively, whereas this is
view state that creates no dirt. The pass-through contract for `.` is pinned in `keys.test.ts`.

**#62**: `spacingScope` · `suggestGap` · `planEvenSpacing` · `describeSpacing` in `alignment.ts` +
`SpacingMenu.tsx`. +14 tests (**1213** total) · **all 8 mutants detected**.

**The backlog premise was right, and measurement made it stronger**: distribution is rejected not for "4 fixture groups" but for **every
free group on both axes**. The two with a positive gap (`svcs` H · `live-captions` V) are managed layouts and are blocked as `managed`.
So **the §4.2 distribution set cannot be used at all on the fixture**, and the judgment that equal spacing is the only remedy was accurate.

**Two premises turned out otherwise.** *"A new UI part is the bulk of it"* shrank a lot, because #63 had already built the dropdown skeleton
with `LayoutModeMenu` (outside click, Escape, capture listener, `zIndex: 5000`). *"Generalize `distributeOrigins` into a fixed-gap
version"* was **not done**: distribution fixes both ends and shares out the remaining space, while this fixes the first element and pushes the rest in sequence, so
the only thing to share is the sort order. Instead, **the common guards were extracted from `alignScope` into `coordScope`**:
the three tools that write coordinates share the rejection conditions (with two copies only one gets fixed and the "button that does nothing" comes back).

The default is not the §4.2 sentence (*"the current average gap"*) but the **median of positive adjacent gaps**: #63 met the same problem
first and the grounds are the same (the mean is dragged negative, and a negative gap passes with 0 diagnostics while overlapping children).
The value differs per axis, so there is **an input field per axis**. Sequential placement with `gap >= 0` makes overlap structurally impossible, so
there is no field corresponding to `overlapPairs` of `planAlign`.

**Measured** (real browser): select the four children of `cloud` → distribute buttons **disabled + the tooltip points to `Spacing ▾`** (the #58
"not implemented" wording was updated) · `Spacing ▾` enabled · suggested value H 20 filled in automatically → apply → **gaps in flow coordinates exactly
20·20·20** (screen coordinates read 19/19/22 from rounding at 37% zoom, so they were converted to flow to confirm) · schema passes · fully
restored by undo (`Saved`).

**The §4.2 toolbar is now complete**: everything in `[align 6][distribute 2] | [Spacing ▾] | [Layout ▾] | [group Mod+G]`
works (#58 · #62 · #63 · #59). That line of the spec has no unimplemented slot.

## 2026-08-04 (3): #60 edge kind editing (§8.2) + 2 io defects

New: `apps/studio/src/components/edgeEdits.ts` (pure policy) · `KindPicker.tsx` (extracted from the §8.1 palette chips).
Added a kind row to `EdgeInspector`, moved **all fields** onto a path that decides per target, and added an
`Edge kind` section to `MultiInspector` (**independent** of the node section: it appears even when only edges are selected). +53 tests (**1266** total).

**The defect was real, and the backlog recorded only half of it.** "If the representative already has that value, 0 ops" was right, and there was one more in the opposite
direction: if only the representative differs, **targets that already have the value are written again** (measured, `fromSide`: `top` → 0 ops, `auto` →
2 where 1 would do). `planEdgeFieldForAll` decides per target. The measurement table is in the header of `edgeEdits.ts`.

**Two io defects were dragged out, both on paths that shipped buttons already take.**

1. **Reserializing a value destroys hand-made alignment.** `setEdgeField` rewrote the whole EdgeString item, so
   `"user -> waf       : access"` → `"user -> waf : data"`. The fixture has 14 lines with aligned columns, yet
   changing a kind once broke the alignment of just that line, and **undo did not bring the spaces back** (only value and parent come back:
   §10.2 already gives the same reason for `vec2` notation). A new `core.edgeStringFieldSpan(raw, field, next)`
   **splices only the field position**. Self-verification is the key: the candidate is **parsed again** and adopted only when exactly the intended field
   changed to the intended value; otherwise `null` → falls back to the existing reserialization (insertion, deletion, values that break
   the grammar and strings without an arrow all go through this door). On the io side, an in-place edit is produced only after passing a 3-stage guard (value offset per quote style →
   span computation → reparse check after patching).
2. **An anchored EdgeString bypassed ADR 0006 entirely.** `setValueRange` returned `null` for a scalar,
   so `planAnchorWrite` judged it `PLAIN` → **the alias sites were not expanded**, and core changed one place while io
   changed another. The two ledgers diverged with **0 diagnostics** (measured: core `call` / io `auth`). Fixed by adding a scalar
   branch (`expandedAliases: 1` · hash match confirmed). What #9/#56 Phase 2 closed was the **map value** surface, and
   the EdgeString scalar was outside that net.

**Mutant verification**: m3 is logically subsumed by `verified`, so the guard was deleted and the reason left in a comment (after deletion m6 became
detectable); m13 was not caught at first because my test put no space before `#` (YAML treats only a `#` preceded by a space as a comment), and it was
detected once the test was fixed. m7 and m11 are masked by sibling layers and are documented as **intentional defense in depth**.

**Real browser**: single change (`access → data`, alignment preservation confirmed) · bulk change of 2 (`access/proxy → auth →
call → proxy`, mixed display · `describeEdgeKind` banner · the rejection wording when the value is already the same, `All 2 selected edges are already
call`) · in an edge-only selection the node-only sections are all disabled with accurate tooltips · **merged edges**: in the fixture,
collapsing any container never yields two of the same `visFrom/visTo/kind` pair, so a merge **structurally** cannot occur.
So `clips -> rds : data` was drawn with the connect tool and `svcs` collapsed to give `svcs->rds~0` 2 `sources`,
then `auth` was applied → inspector `×2` · tooltip `All 2 merged edges:` · **both document lines** changed together · column alignment of the existing line
preserved. The whole run was restored with `Mod+Z` down to the bytes of the fixture's 14 lines (confirmed by the return to `Saved`).

**Two items branched off**: **#75** a `default: true` view is not applied on open (the store starts with `activeViewId: null`
and nothing reads the value; the fixture has that condition, so it shows as soon as it opens) · **#76** editing a **value** of a map-notation edge
demotes the notation to EdgeString (§10.1 states "**removing** an inexpressible field" as the condition;
a decision comes first).

## 2026-08-04 (4): #75 apply the `default: true` view when a document opens (§5.1 · 01-schema §218)

Added `initialActiveViewId(doc)` + `pruneActiveView(view, model)` to `editorStore.ts` and wired them into
`load` and `recompute` respectively. +17 tests (**1283** total) · all 7 mutants detected.

**The only consumer the spec defines was empty.** 01-schema §218 defines `default` as *"the initial view when the document opens.
At most 1 may be true (E208)"*, and E208 even checks uniqueness, yet **no code read** the value:
the store started with `activeViewId: null` and nothing filled it, so even though the fixture has `auth-view … default: true`,
studio always opened as `All`.

**Only one boundary needed a judgment, and `load` was chosen.** Reload (`applyReloadTransition`: adopting an external change,
resolving a conflict, reload undo/redo) is an **update of the same document**, so the view the user picked is kept. Switching views is
session state that creates no dirt (§9 · 03-ux §5.1), and having the view you are looking at bounce every time an agent edits the file
would be more surprising. As it happens, **opening a file creates a new store and calls `load`**, so there is no place for the session state of the previous
document to leak in: `load` is exactly "when the document opens". The initial value is not forced: clicking `All` clears it,
and that choice survives reloads.

**One hole came along with it**: `activeViewId` had effectively always been `null` until now, so there was nothing to clean up **a dead active view id**
(`pruneHidden` only sweeps `hidden` and `sessionCollapsed`). #75 makes it non-null as soon as a file opens, which makes the path of
editing or deleting a view id in the source panel common: a dead id that stays leaves no chip looking active,
and the status bar shows the name of a view that does not exist (a symptom already measured with `view.remove`). It was attached next to `pruneHidden` in `recompute`.
**The value it resets to is `null`, not "the new default"**: rename and delete cannot be told apart,
so trying to follow a rename could drag a delete into an unrelated view. The explicit reset in `App.tsx`
was **kept**: the prune is inside `recompute`, so on a blocking error it is skipped along with the pipeline.

**An existing test was using this defect as its baseline.** In `editorStore.test.ts`, *"setActiveView changes only the Scene
projection"* got the absence of `dimmed` right after `load` for free: that was the defect of the time, not the subject of the
test, so it was changed to state the `All` baseline explicitly with `setActiveView(null)`. **This session's failure mode held again**:
it was not that the golden stayed silent although the fixture had the condition (`default: true`); the golden was **pinning the defective
side.** The `setActiveView` workaround in the `folded()` helper left by #60 was also removed, and instead an `expect` pins that opening alone
attaches the view: if #75 is reverted, every test that uses that helper loses its merge.

Of the 7 mutants, only removing the `all` exception (R21) was not caught at first: `resolveActiveViewDef` also filters out `all` at the same place,
so if prune does not know about it, **the stored representation silently changes from `all` → `null`** and the two functions write the same state
differently. Instead of deleting the guard, an R21 symmetry test was added.

**Real browser**: the `Auth` chip is active right on open · status bar `View: Auth` · `Saved` (not dirty) · unfocused elements dimmed ·
clicking `All` clears it (`View: All`) · reload brings back `Auth` · 0 console errors.

## 2026-08-05: #61 Phase 1, selection context (§3.1 click rules · §3.3 entering · §1.4 breadcrumb)

New: `apps/studio/src/components/selectionContext.ts` (pure policy) + `Breadcrumb.tsx` (the §1.4 `Panel` at the top left of the
canvas). +65 tests (**1348** total) · all 10 mutants detected · every item checked in a real browser.

**Reconnaissance before starting (12 agents) overturned four backlog premises**: "ESC has 4 stages" (→5 stages) · "breadcrumb §1.2"
(→§1.4) · "`Alt+click` and `Tab` are §3.3" (→§3.1 · §9.1) · and **the missing click row of §3.1**. The last one was decisive:
`applyClick` did not touch the hit target, so §3.1's *"the topmost among the direct children of the current selection
context"* was **unimplemented**, and could not be implemented without a context. So #61 is not a task of adding gestures
but of **changing what a click means** (user decision: switch to what the spec says).

**Three spec self-contradictions remained without a ruling.** All 40 rows of the R table and the 30 items of 07-critique were checked, but
on `Alt+click`, `Esc` and the breadcrumb, 02-boxmodel §5 and 03-ux disagree with no precedent (R24 settles only
double click, R25 only the Alt key). **R41–R43** record the adoption of ux. The grounds: the "escape hatch" paragraph
of boxmodel §5 was written **on the premise that there is no context**, and once a context exists the premise is gone.
The **container pointer-events pass-through model** designed in that same paragraph was never shipped (measured: the body
absorbs clicks through `.af-container-frame`), so superseding §5-2 is a record, not document cleanup.

**Measurement overturned two reconnaissance reports**: double-click zoom is **inert** today. A real `dblclick` (detail 2)
reaches pane→renderer→document, yet the d3 transform changes by 0 (both on an empty pane and on a leaf; listeners confirmed the event
arrives, which rules out an automation artifact). The cause is unexplained, so `zoomOnDoubleClick={false}` was stated explicitly:
relying on something without knowing why is a contract that will break on the next RF upgrade.

**Entering goes one level at a time.** RF's `onNodeDoubleClick` gives the **deepest** node under the cursor, so entering the hit
directly made the breadcrumb jump to 4 levels at once when double-clicking `svcs` from the root (a real browser caught it).
`planContextEntry` goes only as far as a direct child of the context and selects the child under the cursor within it: the latter part
of the spec sentence only has meaning then, and it is symmetric with `Esc` leaving one level.

**Two RF mismatches were fixed along with it: this item did not create them, it exposed them.**
1. The branch that injects `selected: false` into unselected nodes had **never run** because of the condition `n.selected === true`
   (`toReactFlow` does not set that key, so the value was always `undefined`). As long as clicked node = selected node, RF's
   internal value happened to match and hid it; once the click rules separated the two, **two rings** showed
   (click=`channels`, selection=`cloud`).
2. RF attaches its own `onKeyDown` to the focused node and **changes the internal selection directly** with `Esc`/`Enter`. If our
   state is already empty, no render happens to revert it and the ring stays (measured: a leftover after leaving the context).
   Closed with `disableKeyboardA11y` + `nodesFocusable={false}`: the same "the store is the only path" policy as `deleteKeyCode={null}` ·
   `selectionKeyCode={null}`. The price is losing the canvas keyboard focus
   model, filed as **#78** (even before, the 18 nodes were only tab stops and could not change the selection).

**Real browser**: click rules (root→`cloud`) · click inside a context (→`app-server`) · `Alt+click` deep select ·
double click enters one level + selects the child under the cursor · `Enter`/`Shift+Enter` · `Tab` cycles in document order ·
`Mod+A` 4 direct children · `Esc` 2 stages (clear → leave, one at a time) · all 4 breadcrumb segments hittable +
jumping to a middle segment · rejection wording for a leaf · **rubber band filter** (even when the band catches all nested nodes, only `user·waf·
cloud` remain; `panned: false` confirms it was not a pan).

> [!warning] Two harness traps learned during verification: they will catch us again
> **Changing the length of a `useEffect` dep array leaves a stale effect in HMR.** React throws *"final argument
> changed size between renders"* and after that the old closure keeps running: in that state even the fit-view button
> did not work. A **full reload** is the only cure. It is easy to misdiagnose as an app defect.
>
> **`modifiers: shift` of `computer` only sets the bit on mouse events**: there is no real keydown, so
> `useKeyPress("Shift")` stays false, `selectionOnDrag` stays off and **the drag becomes a pan**
> (not a rubber band). A synthetic `KeyboardEvent('keydown')` has to be sent to `document` first for the band to run.
> How to tell: if the d3 transform moved, it was a pan.

**Unimplemented (#77)**: the whole 5-stage ESC chain and the 6% scrim. ① overlay, ② inline editing and ⑤ focus mode have **no
subject** (command palette and search unimplemented · inline editing is #66 · no code reads `viewState.focus`), and two dropdowns
each eat ESC with their own window listener, so §3.3's *"consume only one at a time"* is **already broken** (reproduction:
select 2 nodes → `E` → `Layout ▾` → `Esc` = menu closes + connect tool turns off). So half of #77 is not a feature
addition but a bug fix.

## 2026-08-05 (2): #77 centralizing the ESC priority chain · #78 roving tabindex

New: `apps/studio/src/escape.ts` (overlay registry + pure `escapeStep`) · `components/useDismissable.ts`
(shared hook). +24 tests (**1372** total) · all 18 mutants detected · every scenario checked in a real browser.

**Half of #77 was a bug, not a feature.** There are four `Esc` consumers and **0 uses of keyboard `stopPropagation` in the whole repo**
(measured), so one press was consumed by two or more. Reproduced → fix confirmed: select 2 nodes → `E` →
`Layout ▾` → `Esc` = before, the menu closed **and the connect tool turned off too**. Now only the menu closes and the tool and selection
stay as they were.

The structure was inverted: overlays attach no listener and only register through `pushOverlay`, and **one capture-phase
listener** in `App` executes exactly one step according to `escapeStep`, then stops the event (on `none` it does not).
**Why it has to be capture**: in the bubble phase it competes with other window listeners by registration order, and that order changes on every effect re-registration
(pressing `E` actually flips it). **Why it was pulled out as a pure function**: there is no DOM test environment (vitest
`environment: "node"`), so nothing protects an if-else inside a listener: this defect arose that way in the first place.

Order: **① overlay → (connect tool, 2 stages) → ③ clear selection → ④ context → ⑤ focus mode**. ② cancelling inline editing is not
in the chain: **the editing surface owns its own `Esc`** (yielded through `yieldsToEditor`). The price was paid
in one place: the number field of `Spacing ▾` has its own `Esc` (closes the menu). ⑤ has only a branch and no subject
(no code sets `viewState.focus`): the order is a contract, so the branch is there in advance and the caller passes `false`.

**Deduplication**: `LayoutModeMenu` and `SpacingMenu` duplicated the same 24 lines (outside click + ESC). With two copies it was a place where
only one would get fixed, and that is what happened: merged into one `useDismissable`.

**#78**: when #61 turned `nodesFocusable` off, tab stops went from **18 → 0**. 0 is not right either (the canvas cannot be entered
by keyboard). `rovingTabIndex` gives back **1**: only one of the context's direct children has `tabIndex=0`,
the other siblings `-1`, and nodes outside the scope are unset. It uses the fact that RF spreads `domAttributes` straight onto the node wrapper.
That one must be **the same** as the reference point of `cycleSibling`, and a test pins the match (if they diverge, `Tab` sends focus and
selection to different places). The focus ring is drawn by us with `.react-flow__node:focus-visible`.

**Two lines that prevent a keyboard trap**: §3.1 assigns `Tab` to sibling cycling, so focus cannot be sent out of the canvas
from inside it. So (a) `Tab` interception is **limited to when a canvas node has focus**, and (b) clearing the selection with `Esc`
**releases focus** (`blur`). Measured: with focus on `BODY`, `Tab` → UI button (0 selection change); with node focus,
`Tab` → sibling cycling (focus and tab stop move together).

**Real browser**: 1 tab stop + 2 siblings at `-1` (root context) · the regression scenario of 3 presses (overlay → tool →
clear selection, the remaining state preserved at each step) · leaving the context · `Esc` in the `Spacing ▾` number field closes only the menu
(selection kept) · 0 console errors.

**Remaining**: the 6% scrim (rest of #77). A per-node flag turns 6% → 17% in nested regions (1−0.94³), and a screen-coordinate
overlay does not follow because RF does not render during pan. On top of that, **the spec has no rule for composing it with view dim**:
the app already opens in a dimmed view (#75), so a decision comes first.

## 2026-08-05 (3): #64 overlap after alignment: a forecast before pressing

Added `forecastOverlap` · `describeForecast` · `alignedRects` to `alignment.ts`, wired the `AlignGrid` tooltip and border,
and changed `describeAlign` to name the remedy. +8 tests (**1380** total) · all 8 mutants detected.

**Neither of the two options the backlog offered was it.** The item said *"add a diagnostic, or redistribute perpendicular to the alignment axis"*
and recommended the diagnostic, but measurement before starting overturned three things:

1. **A diagnostic is structurally impossible**: overlap is geometry after layout, but `layout` and `scene` have **no** channel to emit
   diagnostics (0 references to `Diagnostic`), and `validate` looks only at the document (`ResolvedNode` has no `size`).
   Besides, if one alignment pours out 21 of them, the diagnostics panel becomes useless.
2. **Redistribution already existed**: *"redistribute perpendicular to the alignment axis"* is the perpendicular axis of equal spacing (#62). Measured:
   after left align overlapped 21 pairs, vertical equal spacing → **0 pairs**, a single line at x=0. There was nothing new to build.
3. **The real gap was "you only know after pressing"**: measured (8 top-level nodes of minimal), `left align` **21/28 pairs**,
   `top align` **1/28**. Disaster and harmlessness diverge within the same button group, and the divergence can be computed
   **before pressing**. The "21/28" the backlog quoted was right, but it missed **what the number means** (it depends on direction).

So it was delivered as a forecast: an amber border + tooltip warning on the buttons whose direction would create overlap, without blocking (some overlaps
are intended). The after-the-fact banner also does not stop at a number but names the remedy axis (the same convention as the #62 distribution rejection wording pointing to
`Spacing ▾`).

**Forecast and after-the-fact report use the same function**: `planAlign` calls `forecastOverlap`, and a test pins that the two numbers match
for all 6 ops. With two copies the warned number and the reported number would diverge, which means "the warning lies".

Of the 8 mutants, only **the variant that counts boundary contact as overlap** was not caught at first: a gap 0 layout touches but does not overlap,
so a test nailing down that meaning was added (exactly touching → 0 pairs, 1px of penetration → 1 pair).

**Real browser**: selecting `user`+`waf` gives the 3 horizontal aligns an amber border + `⚠ … overlaps 1 of 1 pairs; … fix it with even vertical
spacing`, while the 3 vertical aligns are plain (y already equal) · left align → the two nodes land on exactly the same spot · the banner
names the remedy · `Spacing ▾` vertical 24 → overlap resolved · undo back to `Saved`.

## 2026-08-05 (4): #66 inline node label editing + fix for `Mod` keys yielding to editors

New: `labelEditing.ts` (pure policy) · `NodeLabelEditor.tsx` (overlay edit field) + `modKeyBelongsToEditor`
in `keys.ts`. +26 tests (**1407** total) · all 10 mutants detected.

**There are four entry points, each with different eligibility**, and this was the real content of the item: double click and `Enter` are **leaves only**
(the container side was taken by context entry in R24 and §3.3), `F2` is **every node** (§9.1 assigns it unconditionally:
the only key that can edit a container label), and right after `Mod+G` it is the new container (§4.2:587, the slot #59 left empty).
Mashing them into one predicate makes double-clicking a container override R24.

> [!warning] The `Mod+Z` decision the backlog called "half of this item" **had already been made**, and there was a different defect in that spot
> The early return on `INPUT` is real and it is an **intentional yield**: undoing typing is not undoing the document.
> The problem was that the yield was **too broad**: it judged by surface type and yielded everything for `INPUT`/`TEXTAREA`,
> so `Mod+S` in the inspector's label field did not reach the app (measured: `defaultPrevented: false`, the document stayed
> dirty). For a real user, the **browser's save-page dialog** opens at that moment: the very trap the comment in the contenteditable
> branch had already warned about, but it had not been applied to input fields.
>
> It is now judged **by key, not by surface**: only `z`, `a` and `g` belong to the editor, while save, panel toggles and collapse are global.
> The exception for `z` in the locked source panel was kept (CM is readOnly, so yielding would make it a dead key).

The edit field is an **overlay** above the node rect (`ViewportPortal` + `zIndex: 5000`): node rendering belongs to
`packages/react` and editing is studio's job, so no edit mode was put into the renderer. The z-index applies
the lesson of #63 as is (`ViewportPortal` has `z-index: auto`, so left alone it goes under the nodes).
When it opens, the value is **selected entirely** so that typing overwrites the old name.

The commit rules reuse those of the inspector inputs (`Enter` commits · `Esc` cancels · **blur commits** · IME guard).
The grounds for blur not being cancel is the measurement recorded in §2.2 (*"clicking without Enter commits and the selection follows"*).
The edit field handles `Esc` as its own: **the first real subject of the #77 contract "the editing surface owns its `Esc`"**,
so that contract did not remain only as a design.

**Empty value = field deletion** (`blankAsAbsent`): `label` shows the id when omitted (01-schema §85), so clearing it
removes the key from the source and the id remains on screen. The placeholder shows that id in advance.

**Real browser**: double-click a leaf → edit field opens + all selected (`selStart 0, selEnd 5`) · type + `Enter` →
commit + banner · `Esc` → draft discarded (label and selection kept) · `F2` → edit field opens on a container (`cloud`) · double-clicking
a container body → no edit field, and the breadcrumb reads `Root › AWS production` · `Mod+S` in an input field →
`handledByApp: true` + `Saved` · 0 console errors · the fixture on disk unchanged (MemoryFilePort).

## 2026-08-05 (5): #76 editing a value of a map-notation edge demotes the notation (decision (a))

Added a **trigger condition** to the demotion decision in `setEdgeField`. +9 tests (**1416** total) · all 4 mutants detected ·
a clarification recorded in 01-schema §10.2.

**Decision (a): align the code with the letter of the spec.** In §10.1, *"**removing** a field inexpressible in EdgeString from an
object edge"* is a **trigger condition**, not a resulting state. The implementation looked only at the set of fields afterwards, not at
what had been done, so changing `kind` once on an edge written as a map turned the whole item into a one-line string:

    - {from: a, to: b, kind: auth, label: "session"}   →   - "a -> b : data | session"

Why (b) (stating "revert to the canonical notation" in the spec) was not chosen: in a document whose table header is "everything else unchanged" and whose §10.2 twice
cites diff stability as grounds, that behavior is excessive, and **undo restores value and parent but not
notation** (the same class of loss as #74). The judgment is written in §10.2, in the same place as the "clarification" precedent of #50.

The current rule: demote only when the touched field is **inexpressible** in EdgeString, the remaining set is expressible, and the item has no comment,
anchor or tag (the lossless condition of #11 is kept). Deleting an **expressible** field (`label`) is not
a trigger condition.

> [!note] A mutant is what taught us to delete the `value === undefined` check
> The first condition was `value === undefined && !EDGE_STRING_FIELDS.has(field)`, but deleting the first clause broke
> **no test**. *Setting* a value on an inexpressible field leaves that key in place, so `edgeStringIfExpressible`
> returns `null` anyway: the "removal" condition was already contained in the expressibility check. Writing it twice makes a place where only one
> gets fixed, so it was deleted and the grounds left in a comment (the same judgment as `verified` in #60).

**This behavior had no test.** None of the 1416 pinned the demotion on value edits, which is why the defect
survived (it had only been confirmed with a probe during the #60 investigation). Now 9 tests pin both directions: value edit → map kept ·
removing an inexpressible field → demoted · removing an expressible field → kept · kept if an inexpressible field remains · kept if there is a
comment, with doc↔source hashes matching in each case.

**No real-browser verification was done, and the reason is recorded**: all 14 fixture edges are EdgeString, so there is no map-notation
edge on screen. Creating one requires promoting it by dragging a waypoint, and that gesture is hard to drive by automation.
It was covered instead at the io layer with byte-level assertions + hash match. All four shipped consumers (the inspector's `fromSide`, `toSide`,
`routing` and `Remove all` waypoints) are on the "inexpressible field" side, so **their behavior does not change**.

## 2026-08-05 (6): #74 patch undo through source snapshots (three losses: notation, quoting, key position)

`HistoryEntry.patch` in `editorStore.ts` now carries **the source text just before the edit** instead of inverse ops.
+13 tests / 6 existing ones flipped (**1429** total) · all 3 mutants detected · recorded in 01-schema §10.2.

**The backlog recorded one loss, but measurement found three.** Before starting, round trips were measured over several op kinds:

| Measured | Loss |
|---|---|
| Delete `position: [280, 20]` → undo | `{x: 280, y: 20}`: collection notation |
| Delete `sublabel: reverse proxy` → undo | `"reverse proxy"`: plain → **quoted** |
| Delete `layout`/`tags` → undo | Not the original place but the **§10.2 canonical position** |

There is one cause: **the inverse op holds only the value and knows nothing of notation, quoting or position.** So the three options of the backlog (a notation
side table · extending op types · a sibling-notation heuristic) all fix only the first row. That was reported to the user and
**a fourth** was chosen: the patch entry carries the source just before the edit, and undo restores it with `ingestSource`.

That path was not newly made: `source` and `reload` entries **already behaved that way**. It merges the remaining one of the three kinds
into the approach two were already using, and it also fits P1 (source is the source of truth) better: even if doc and source disagree,
re-deriving the doc from the text is the correct restoration.

> [!note] Six "known loss" tests flipped: that is the proof of this fix
> Exactly what the backlog had recorded, *"fixing it will break that test and reveal it"*, happened. Three in `layoutMode.test.ts` ·
> `deletion.test.ts` (deleting a subtree and bringing it back reserialized it) · `insertionIndex.test.ts` (removing an only child rewrote
> `children: []` → flow) · `editorStore.test.ts` (column alignment lost in waypoints promotion→demotion).
> All were flipped from `not.toBe(before)` → `toBe(before)`. That five files each pinned a different loss
> says itself how wide the reach of this defect was.

**Closed as a bonus: anchors come back.** The inline expansion of ADR 0006 freezes alias sites into literals, and
inverse ops could not restore the `*alias` notation. A source snapshot restores it (pinned by a test). And undo does **not
announce again** that anchor sharing was broken.

**Price**: a copy of the source per entry (one document, so a few KB) · the undo path **no longer exercises the `applyOps` inverse at
runtime** (the equivalence properties in `patch.test.ts` and `document.test.ts` cover the contract) ·
inverse ops are not stored in history.

**Real browser**: clear the `sublabel` of `WAF` in the inspector and commit (key disappears from source · dirty) → `Mod+Z` →
the line returns **byte-identical** (plain, not quoted) · back to `Saved` · console 0.

> [!warning] Harness trap: CodeMirror does not render off-screen lines
> The `innerText` of the source panel cannot be used to read the whole file (virtual scrolling). `nginx` on line 42 is not found
> and `(none)` comes out, which is easy to misread as "the field disappeared". A node near the top of the file (lines 29–30)
> was picked for verification, and the other two losses are covered by unit tests that compare `store.getState().source` directly.

## 2026-08-05 (7): #65 W308 + waypoints of auto-placed endpoints

`core.isLayoutPlaced` (shared predicate) · W308 in `validate` · actual ignoring in `compileEdges` ·
`waypointEdits.ts` (commit planner) · `EdgeEditApi` (commit goes to App). +19 tests / 2 existing ones moved
(**1448** total) · all 10 mutants detected.

**The spec defined the warning and the ignoring as a pair, and the implementation had neither.** §168 and §450 state *"if auto layout …
moves the endpoint, W308 warning + waypoints ignored"*, but measurement showed 0 diagnostics and the waypoints
**used as they were**, routing lines around stale absolute coordinates. The backlog's "W308 unimplemented" was only half right.

> [!warning] ADR 0002's description was wrong, and measurement caught it
> *"Currently they are silently ignored, so the user cannot know 'why don't my waypoints work?'"*: they were silently being **used**.
> The symptom was the opposite (*"why does the line go somewhere odd"*). The ADR was corrected. That is why adding only the warning
> was not possible: the wording is `"waypoints ignored"`, and if they are not ignored the warning becomes a lie.

The decision is **one predicate** (`isLayoutPlaced`: auto parent or no `position`): `validate` raises W308 with it
and `compileEdges` ignores by the same predicate. With two copies warning and behavior would diverge. A lift
(collapse, view hide) is ignored by the scene only and raises no diagnostic (it is the result of session and view state).

**Turning on just that rule nearly killed the feature**: 1 of 14 valid on platform, 0 of 8 on minimal. The spec's premise
(*"a diagram whose manual coordinates are already settled"*) does not hold for documents that default to auto layout. Three
options were put to the user, and the decision was **(C) the commit creates the premise**: creating a waypoint fixes the endpoints (and the
free siblings at every ancestor level, the `bakeTargets` scope of #58) where they are now, and a banner says so.
Bake and waypoint are one array, so it is a single undo (R35). Inside an auto parent fixing would be ignored anyway, so it is **rejected**, and
**removal does not fix anything**.

Along the way, `InteractiveEdge`'s direct call to `store.dispatch` was moved to an App callback (`EdgeEditApi`):
policy, rejection and banner now sit in the same place as for the other tools.

**Real browser**: select `svcs->rds` → 3 ghost handles → drag → banner *"Fixed 7 positions in the document"*
· `✓ Schema valid` (no W308) · 1 real waypoint + 4 ghosts · everything restored by a single `Mod+Z` (`Saved`) ·
console 0.

> [!note] This gesture cannot be verified with `encoder->rds`: a pre-existing geometric condition
> That edge's path length is **44 flow units**, so all of it falls under `InteractiveEdge`'s short-segment omission rule
> (`HANDLE * 2.5` = 20) and not one ghost handle appears. It is unrelated to my change (on selection
> the `<g>` renders with 0 children), and that edge is covered by unit tests. At first I misread it as a context-change
> regression: another edge (931 units) showing 3 handles normally told the two apart.

## 2026-08-06: #73 §4.3 conversion animation (the first node position animation in this repo)

Pure policy `layoutAnimation.ts` (`capturePlacements` · `planLayoutAnimation` + a module-scope armed slot) +
the application in `Canvas`'s `useLayoutEffect`. The entry point (`pickLayoutMode`) **captures the current positions and arms just before conversion**,
and the next snapshot consumes it. **+23 tests (1471 total)** · **all 13 mutants detected** · core, io and scene unchanged.

**The answer of the experiment before starting was "CSS transition cannot be used".** With `.react-flow__node { transition: transform
200ms }` applied, converting `cloud` free→row changed 14 transforms in one batch, but `getAnimations()`
caught **only 4** (reproduced twice). Writing the same elements directly from a script catches all 18, so the problem is not the elements
but **the order in which styles are flushed during a React commit**; the cause was not fully traced. **WAAPI**
(`el.animate`) specifies the keyframes, so it does not depend on that comparison, and since nodes carry no permanent transition, **the problem of drag
lagging 200ms behind does not exist structurally** (and no state machine to open and close a transition window is needed).

**Two of three backlog premises were wrong**: it is not the children but **14/18 of all descendants** (two groups, 428px and 1024px) · the container is
1640x400 and **only its size changes, not its position** · "the whole document reflows (bounds y 470 → −28)" **did not reproduce**
(nothing outside the container moves by even 1px). "The subtree has to be walked" was unnecessary too: **all RF nodes are
siblings in the DOM** (the parent of `channels` is `.react-flow__nodes`), so one independent animation per moved node is enough.

**"For 1.2 seconds" was not implemented as a window**: `recompute` calls `notify()` only once per conversion, so no settling snapshot
follows. **The camera is not touched either**: the result is 1624 flow px while the viewport is 1177, so 44% goes off screen,
and `focusRect` is a pan that keeps the zoom, so panning does not bring it in. That gap is the three unimplemented cameras of §9.1, so it was filed
as **#79**. With `prefers-reduced-motion` everything is skipped. Undo is not animated (the spec says *"right after conversion"*).

**Edges fade**: their paths are SVG paths precomputed by our router, so they cannot be recomputed every frame, and left as they are,
for 200ms a line would join destinations and point into empty space. Only those with an end that moved (13 of 14) brighten from
transparent with `ease-in`.

**Real-browser verification** (rAF produces 0 frames in a hidden tab, so visual confirmation was impossible and it was inspected through the API): right after conversion,
**15** node animations (14 transform + 1 container width/height) · **13** edge ones, all `200ms/ease` (edges
`ease-in`), with keyframe start and end matching measured coordinates (e.g. `app-server translate(16,1006) → translate(196,618)`).
Frozen at 50% with `a.pause(); a.currentTime = 100` and captured → the interpolated values are accurate too (`app-server` computed (160.4, 694.7),
`cloud` 1520.65x474.29). Stubbing `matchMedia` to reduce, the conversion applies with **0 animations**.

**The simplification pass merged one existing duplicate**: the `.react-flow__node[data-id=…]` selector used by the roving
focus of #78 is now shared as `nodeEl()`. Node ids are CSS identifiers per R3, but **edge ids look like `a->b~0` (R26) and
need `CSS.escape`**: that distinction is written down in one place.

## 2026-08-06 (2): #51 preserving block notation (01-schema §10.2 · io)

`blockLines` (pure, `document.ts`) + a block branch in `replacePairValueEdit` + one line at the call site.
**+19 tests (1490 total)** · 12 of 17 mutants detected · core, scene and studio unchanged.

**The item had the wrong character.** The backlog recorded it as "block/flow **style** is not kept: a matter of notation taste",
but measurement showed **silent information loss**: the old path swapped out `[colon+1, valR[1])`, pulling the value up onto the key line
and erasing along with it whatever sat between the colon and the value: in `position: # hand-tuned value` (end-of-line comment),
`position: &p` (anchor) and `position: !!map` (tag), **all of it vanished**, with **0 reparse errors**, so the damage
guard (ADR 0005) stayed silent. Flow values on the same line were replaced in place and fine, so this was an **asymmetry that occurs only for block
values**. Writing a block as a block leaves the key line untouched, so all three survive.

**"Low priority because the fixtures have no block coordinates" was overturned too**: it is true there are 0 written by hand, but **we
create them**. Node creation appends in block style (§10.1), so a new node's `position` is a block, and one drag
folded it. The two writers had opposite polarity within the same document.

**Two design judgments**:
- The notation decision is taken from **the place being written** (`pair.value`). The `old` that `styledValue` uses is, for an alias, the
  **resolved definition node**, so it does not know the location (measured: an alias pair has its value on the key line, so inserting a block breaks it at once).
- The end is `valR[1]` (≠`valR[2]`). A trailing comment in **the same column** as the value is in `r1..r2`, so it survives today
  too (measured range `[48,64,84]`), and a comment **deeper** than the value is inside `r0..r1`, so it is erased today too: neither changes.

The indent width is **measured from the document** (a 4-space document gets 4 spaces inside too). Only sequence items are structurally +2,
because `- ` is exactly 2 columns. CRLF, no newline at EOF, empty collections, kind changes, block scalars and aliases all drop to the existing path.

**The four surviving mutants are mutually redundant guards**: `!sameLine` · `!isAlias` · the source of the decision. Deleting just one is covered by
the others, so a black-box test cannot tell them apart, and deleting **all three together** is caught by a test (confirmed). The failure path is silent
(a body indented one level short gives `errors=0` but `position: null`, with x/y leaking to node level),
so the redundancy was kept and that fact written in a code comment. **Byte assertion tests are the only safety net of this feature.**

**Real browser**: create a node from the palette → `position:` + `x: 300` + `y: 306` in the source (3 block lines) → drag on
the canvas → **still 3 lines**, only the numbers are `339`/`332` · `✓ Schema valid` · fully restored with two `Mod+Z` (`Saved`)
· console 0.

During the investigation **#80** was found (`view.upsert` reserializes the whole thing without looking at the original notation: the fixture's flow views
explode into block) and filed as a separate item. Fixing only the replacement path and closing #51 would harden that asymmetry into precedent.

## 2026-08-06 (3): #81-A/B, fix the premises of bake before expanding it

The **two preliminary repairs** of #81, which started from a user report ("a single drag rearranges the whole document"). Wiring (C) and
the escape hatch (D) are the next commit. **+6 tests (1496 total)** · all 9 mutants detected.

**A: the R32 `coords` merge did not look at the parent.** `applyPositions` matched only by id, so a node an agent had moved to another
parent got **coordinates relative to the old parent's frame** stamped on it with 0 diagnostics (reproduced). Canvas reparenting already
clears or re-measures coordinates because of the same risk (the 916px measurement comment in `reparent.ts`), and only the merge was bypassing
that precedent. Coordinates are now applied only to nodes with the same parent, and a banner reports how many were dropped. It is an existing defect
independent of bake, but bake grows its footprint from 1 → 12, so it was closed first.

**B: two holes in the shared `bakeTargets` predicate.** The adversarial review caught them, and they were **already latent in 5 existing
consumers**:
- **It included nodes the source cannot fix.** Alias items that the spec allows (`x-tpl: &n` + `nodes: [*n]`) are
  missing from the source map (#57), so `node.set` throws, and dispatch atomicity **cancels the whole array**: one sibling the user
  never touched kills the entire alignment or drag, and retries keep failing. The store now carries
  `writableNodes` (source map keys) in the snapshot (updated in the same place as `anchors`), and the five planners
  take it. What could not be baked is counted separately by `bakeScan` so the banner can say so.
- **It excluded hidden siblings.** This was due to the `!n.hidden` filter in `rectOf`, but `hidden` is only a flag and **the rect keeps
  the ELK value**. If they are not baked, only those siblings stay in the ELK input and **get rearranged off screen**. This is not session
  state leaking into the document: layout takes no `viewState` as input (cache key `docHash`),
  so a hidden rect has the same coordinates as in the full view. Split off into a bake-only `bakeRectOf`.

**One old test was flipped**: the premise of "does not include a node with no rect in the scene: a sibling hidden by a view" was
untrue (the rect is the same when hidden). The new test asserts that fact as well.

## 2026-08-06 (4): #81-C, wiring bake into position gestures (a drag no longer shakes the document)

The body of the user report. **+20 tests (1516 total)** · all 11 mutants detected · core, io and scene unchanged.

**Bake was made a contract instead of an enumeration of sites.** Before, the five of align, distribute, group, convert and waypoint each called
`bakeTargets` and the four of drag, resize, create and reparent were missing. The bake family was gathered into `bake.ts`
(`bakeScan` · `planBake` · `describeBake`), with the contract written at the top: *"a planner that writes `position` into a free scope
must be accompanied by `planBake`"*. The new planners are in `freeMove.ts` (`planFreeMove` ·
`planResizeCommit` · `planCreationBake`), and reparenting was put **inside `planReparent`**, which
**fixed outline row DnD for free** (it is a second consumer, so fixing only the call site would have left it running wild).

**The exclusion rule was redefined**: not "the node being dragged" but **"every node this commit writes `position` to"**.
On resize the cursor is not the source of truth for position (the east and south handles write no position), so excluding itself would leave it as the only
node without coordinates at that level, and **it jumps itself** (measured 192px). Reparenting excludes the **whole moved subtree**.

**Two chains are baked**: the parent level left (rearranged because a child is gone) and the parent level entered (a new obstacle). They overlap
from the common ancestor, so `planBake` dedupes. An arrangement where the chains really diverge (moving into a sibling container) is pinned
separately by a test: covering only one side can be masked by accident, and a mutant survived that way.

**Creation is not limited by parent mode**: even putting a child into an auto container propagates the container's auto size
upward and rearranges free ancestor levels (measured +112px). `bakeScan` skips the auto levels themselves, so
no dead coordinates (W303) arise.

**Guard against the document generation changing during a drag**: `docHash` is captured along with `dragOrigin` and checked before commit.
While a drag takes several seconds, file watching (700ms polling) or a debounced source commit can swap the document,
and then the geometry we hold is from the old generation: before, the mismatched value was one coordinate, but bake hardens N siblings into stale
positions. On a mismatch the commit is discarded, the preview reverted and a banner reports it.

**The banner was moved behind `applied === true`**: commits were lifted into App callbacks (`onCommitMove`/`Reparent`/`Resize`),
taking the same shape as `commitWaypoints`. The old drag discarded the result with `void store.dispatch(...)`,
so a success banner could appear even for a failed batch.

**Real browser**: drag `app-server` by 27px → **0 drift outside the subtree** (previously 902px) · 4 bakes in the source
(`cloud` · `encoder-host` · `rds` · `live-captions`) + 1 move · banner "Fixed 4 positions in the document so that nearby nodes stay in place ·
Mod+Z to undo" · **the second drag shows no banner** (effectively once per document) · fully restored with two `Mod+Z`
(the baked coordinates disappear too, `Saved`) · console 0.

## 2026-08-06 (5): #81-D, the way back to auto layout + overlap forecast

The last piece of #81. **+14 tests (1530 total)** · all 7 mutants detected.

**Bake without an opposite is a one-way ticket.** The inspector's `Layout` section was read-only (a comment said
so), §4.5 global auto layout is unimplemented, and even once implemented it is an operation that **writes** coordinates, so it is not a way back. Past the undo
horizon, the only path left to a canvas user was manual editing in the source panel.

Added `unbake.ts` (`planUnbake` · `describeUnbake`) and two triggers: **`Back to auto layout`** on the position row (that
node) and **`Children with a fixed position: N · Clear all`** on a container. The rule is the same as the `Auto/Custom` toggle of
`size`: **"auto" means deleting the field**, not writing some value (P5). So the reverted document is
**byte-identical** to a document that never had coordinates (a test asserts it). The child scope goes down **only one
level**: sweeping descendants would wipe arrangements made by hand in other containers, and selecting that
container and clicking again does the job.

**The price of bake is forecast.** ELK pushes auto-placed items out by AABB to avoid overlap (R36), and once bake pins a whole level
that mechanism is gone: from then on a growing parent or a dragged node simply covers its siblings
with **0 diagnostics**. `countSiblingOverlaps` measures **before and after** the commit and speaks only **when the count went up**
(what already overlapped is not the fault of this gesture). Exactly touching is not overlap (alignment results must not always raise
a warning), and collapsed containers are not counted since their rect is the reduced card.

**Real browser**: select `user` → inspector `Position: 40, 470 · Back to auto layout` → click → banner "Cleared 1 position;
auto layout places them again · Mod+Z to undo" · the inspector changes to `Position: Auto layout`
and the line disappears from the source · `✓ Schema valid`. After baking by drag, select `cloud` → `Children with a fixed
position: 4 · Clear all` → click → "Cleared 4 positions" · the row disappears and only 1 position is left in the source.

## 2026-08-06 (6): three documents: a guide for people · a contract for machines · repairing catalog drift

It started from the user's question ("is the YAML syntax and usage documentation being organized systematically?"). The answer was **the spec is being
maintained, but there was no user documentation, and the spec side had drift too**.

**Measured drift**: only 21 of 24 diagnostic codes matched: four that the code emits but the catalog lacks
(`E106` · `E207` · `E211` · `W102`), and three that exist only in the catalog and nothing emits (`E001` · `W301` · `W306`).
`W306` was a leftover from a draft "ancestor↔descendant edge as a warning" that was promoted to the `E211` error. The table was
aligned to the implementation and "codes that do not exist yet" were listed separately.

**The draft agent contract in §4 of `05-ai-bridge.md` was wrong in six places**: top-level key `archflow: 1` (actually
`version: 1`) · snake-case ids (actually `^[a-z][a-z0-9_-]{0,63}$`) · missing quotes in the edge shorthand (used as
written, YAML reads `:` as a mapping and `#tag` is cut off as a comment) · `kinds.preset` (no such field) ·
`AF1005` (no such code) · `--format compact` (no such flag). That section was replaced by a pointer to the source of truth, with the six mismatches
stated. In the same section, *"a git diff comes down to one position line"* has also been false since #81 and was corrected (4–5 lines
on the first drag, 1 line after that).

**Three new documents**:
- **`AGENTS.md`** (root): the contract for agents and scripts. The edit loop (real CLI flags) · the absolute rule on coordinates ·
  common edits · schema summary · diagnostic code table · the conflict convention when a person is editing.
- **`docs/guide/yaml.md`**: a syntax reference for people, centered on per-field examples.
- **`docs/guide/editing.md`**: how to use the editor, for people. §9 explicitly gathers **what does not exist yet**
  (command palette · camera shortcuts · focus mode · arrow-key movement · duplicate · view editing UI and so on).

**All three documents state only "what the implementation actually does"**, drawn from the code and the running app, not the spec:
shortcuts from the real bindings in `App.tsx`, toolbar and inspector items enumerated from the browser DOM, fields from the JSON
Schema, diagnostic codes from `validate.ts`. Writing into user documentation what the 03-ux spec has but is unimplemented
would make the documentation lie, so that boundary was separated into §9.

## 2026-08-07: #80 `view.upsert` field by field

**+7 tests (1537 total)** · all 8 mutants detected · core and studio unchanged.

**A check before starting found "a decision already made".** The backlog had *"no decision needed"* written on it, but
`comments.test.ts` was locking this behavior in as **pinning the current state** and recording three grounds (adversarial review converged
2/2). Two of the three were already closed (**#9** ← #56 Phase 2 · **#52** ← settled as (a)), and the third ("core is a
`structuredClone` wholesale replacement, so field-level is a redefinition of the op's meaning") was answered by **identity of the resulting document**:
a test pins `hashValue(io) === hashValue(core)`. That doc block had written *"when the behavior changes, the signal
comes from here"*, and the two checks sent exactly that signal.

**Implementation**: `upsertViewFields` walks (original keys ∪ new value keys) and edits only what differs by `sameValue`, using
`setMapField`. It **reparses per edit**: the add path of `setMapField` appends a line at the end of the anchor pair's value, so
adding two fields at once would have two edits aiming at the same offset (a view has at most 11 fields, so the cost is immaterial).
The special flow-seq branch was removed: `setMapField` edits flow maps in place too, so it does that better.

`sameValue` is a deep comparison independent of key order. With `JSON.stringify`, `{kinds, mode}` and `{mode, kinds}`
look different, which rewrites fields that did not change. The mutant sweep revealed that the length and key-count checks were not caught,
so tests for **values that grew** (an added sequence element, an added nested map key) were added: if that side leaks, the change the user
asked for silently disappears.

**Measured**: upsert with unchanged values → all three views **byte-identical**. Changing only `label` changes just that line; adding or removing a field
is ±1 line. Flow views stay on one line and comments inside items survive too.

**Two things that came up on the side were filed in the backlog**: **#83**, the spec says `view.focus` and the implementation `view.highlight`, so
the fixture's `focus: highlight` **does nothing** (measured: 0 highlighted, 9 dimmed). No diagnostic appears either (the JSON
Schema allows both). **#84**, io always quotes non-ASCII strings (`PLAIN_RE` is ASCII only), so editing a Hangul
label adds quotes to that line. Both are pre-existing properties, not regressions of #80.

## 2026-08-10: #84 quote only when needed (completes io notation preservation)

**+6 tests (1543 total)** · 4 of 5 mutants detected (the surviving 1 was eliminated by deleting the code) · core and studio
logic unchanged.

**The regex was removed** from `isPlainSafe`. What remains is one round trip: `YAML.parse(\`{k: ${s}}\`).k === s`.
No reserved-word list or indicator list is maintained by hand, and the parser that judges is **the same instance with the same
options** as the parser that reads (every parse in the repo uses the default schema). So this is not a model of the parser but the parser itself.

**Measurement set the scale**: of the 32 `label`/`sublabel`/`endpoint` values the fixture writes without quotes, **25** would be quoted
under the old rule. The shipped label editing (#66) was adding quotes to that line every time in Hangul documents.

**Asking in a flow position is the only decision in this work.** Plain rules differ by position (`a, b` is valid as a block value
and broken inside flow), and the same output goes to both positions. The stricter flow was chosen; measured: everything that passes
flow also passes block (the converse is false). The only price is that things like `a, b` are quoted in block too, which is **the same behavior as
before**, so nothing gets worse. It was kept as one rule instead of passing a context argument around.

> [!warning] The spec was right from the start, and **the implementation had put a gate in front of it**
> §10.2 said *"the decision queries the parser directly instead of a reserved-word list"*, and the code did have that query
> too, only there was a regex fast path **in front of it**. Unless you look at **bypasses at the front** as well when reading whether spec and code
> say the same thing, this kind of drift is invisible. The old comment had even noted itself that *"if PLAIN_RE is relaxed
> later, the decision follows"*.

**The mutant sweep found a dead guard**: `if (s === "") return false;` was caught by no test:
`{k: }` is read as null, so the round trip already filters it. It was deleted and that fact written in the doc block. (The four mutants of relaxing to `==`, treating a parse
failure as safe, querying in a block position and abolishing quoting were all detected.)

**Impact boundary**: `plainOrQuoted` is used only for values and **keys**. R4 edge strings use `JSON.stringify` directly, so they are
always quoted (preventing loss of `#tag`), and node ids are plain under both rules because of R3, so the `renameNode`
path is byte-identical.

**Real browser**: editing a container label to `platform 운영망 (AS-IS)` writes `label: platform 운영망 (AS-IS)`
(the same notation as the fixture's `label: 사용자`; Hangul values are the point here), while `risk: value #comment` is written as `label: "risk: value #comment"` and
passes the schema.

## 2026-08-11: #79 three camera commands + status bar `Zoom %` menu

**+18 tests (1561 total)** · all 7 mutants detected · core and io unchanged.

`Shift+1` zoom to fit · `Shift+2` zoom to selection · `Shift+0` 100%. The decision is the pure module `camera.ts`
(`cameraForShortcut` table lookup + `selectionBounds`), and execution is 3 `canvasApi` methods (`fitAll` · `resetZoom` ·
`focusRect(rect, "zoom")`). The status bar `Zoom %` became a click menu that **calls the same `runCamera`**: the two
entry points cannot diverge.

**Reproduction before starting set the scale**: after `cloud` free→row, **6 of 18** nodes disappear completely from the screen
(on a 435px pane, 32% of the width is outside). The 44%/719px measured in #73 was with a pane of 1177px, so the numbers
move but the phenomenon is the same.

> [!warning] **`Shift+1` arrives as `!`**: the fifth keyboard trap
> On a US layout `e.key === "!"` (`code === "Digit1"`), and on AZERTY `&` even without modifiers. A `Digit([0-9])`
> branch was added to `normalizeKey` (`Mod+\` · `E` · `H` · `Alt+A` were the earlier four). An existing test was holding the old contract with
> `normalizeKey("Dead", "Digit1") === "dead"`, so it was changed too: unlike #80, commit history confirmed that it was not a "do not do this"
> decision but an arbitrary example of the guard, and it was widened.

> [!warning] Self-review caught **a recurrence of the bug #77 had removed** before commit
> The menu draft tried to block the arbiter with its own `window` `Esc` listener + `stopPropagation`. That is the defect pattern #77
> defined, and **it does not even work**: the arbiter registers first at App mount and always runs first in the capture
> phase. Changed to `useDismissable` (overlay registration only). Real browser: open the menu and press `Esc` → only the menu closes and
> the selection stays.

**The mutant sweep revived a guard that looked dead**: removing the empty-point-array guard of `selectionBounds` did not make
any test fail: a lone empty edge is blocked by chance by the `minX === Infinity` check. **Mixed** with a live
node, `Math.max(...[])` is `-Infinity`, so `w`/`h` become **NaN** and go straight to
`fitBounds`. A test for that combination was added and it became detected.

**Simplification**: the computation the outline did separately for targets (node `rect`) and the edge list (bbox of points) was merged into one `selectionBounds`:
multi-selection can mix the two, so it had to be merged there anyway.

**Reduced motion**: `cameraMs()` looks at `prefers-reduced-motion` and returns 0. The camera is an effect where the whole screen
moves, so it is the axis where that signal applies most strongly (the #73 node animation already looks at the same signal).

> [!note] This feature can only be **half** verified in the in-app preview: it is the condition of the "verification constraints" below
> The preview has `document.hidden === true`, so rAF is stopped. Calls with `duration` and `fitView`
> (queued with `fitViewQueued: true`, waiting for a measurement cycle) do not move. **The Controls fit
> button is unresponsive in this window too, which is not a product defect**: during the investigation I misjudged it as "fit is dead" and corrected that by reading the RF
> store directly. The zoom ± buttons are immediate, with no duration, so they work.
>
> Verification was done by faking `prefers-reduced-motion` as true to make `cameraMs()` 0 (which also verified the reduced-motion
> branch). Measured: `Shift+0` zoom 49%→**100%** · `Shift+2` makes the selected `cloud` fit completely, filling **87%** of the
> pane width (matches padding 0.15) · the menu renders 3 items + `Esc` closes only the menu.
> Only `Shift+1` cannot be checked in this window, so unit tests + reaching `preventDefault` stood in.

## 2026-08-11: save safety net: `beforeunload` guard + tab title (§7.2)

**+4 tests (1565 total)** · all 3 mutants detected · core and io unchanged.

Measured: **0** `beforeunload` in the whole repo · **0** places that set `document.title`. Neither auto-save nor crash
snapshots are implemented (the other two items of §7.2), so **an unsaved document vanished without any warning the moment
the tab was closed**. This is the only safety net for now.

The decision is just `snapshot.dirty`: that field already sums uncommitted source candidates, the doc hash and the source string.
Only the wording was pulled into a pure module (`unsaved.ts`). **The listener is attached only when dirty**: keeping it attached always makes the browser
stay in the "this page holds on to leaving" state and blocks bfcache restoration.

Checked both ways in a real browser: add a node → title `● platform.arch.yaml — archflow` · `beforeunload` actually cancels
a cancelable event · reverting with `Mod+Z` removes the dot from the title and releases the guard.

## 2026-08-11: 4 quick wins: minimap · id editing · delete label · stale wording

**+11 tests (1576 total)** · all 5 mutants detected · core and io unchanged.

**① The minimap covered a narrow canvas.** It is fixed at 200×150, and with the source panel open it takes **46%** of a 435px
pane. It now collapses when the pane is < 560px. The criterion is the pane width rather than the window width because the same thing happens on a wide
screen when all three panels are open. The gate input is the pane width RF maintains, so the DOM is not
read again.

**② UI for editing `id` (§1.5).** The op (`node.rename`) and io's reference rewriting **existed from the start; only the place to press
was missing**. `planRename` decides R3 and collisions before you press: `core` blocks a collision by throwing, but throwing
does not tell what to fix. On success the selection follows the new id (otherwise the inspector goes blank).
The label is not touched: I wrote the test as "the old name disappears from the document", was refuted by the fixture's
`label: nginx`, and restated the contract accurately.

**③ The delete button called the targeted edge incidental.** Selecting one line gave `Delete (also 1 edge)`: a sentence that calls what is
being deleted an "also". `DeletionPlan.explicitEdges` was added to separate what was targeted from what comes along.
When two or more are targeted (collapse merge), `N document edge lines` is reported separately: the fact that one delete removes N lines
must be visible before pressing. Real browser: on selecting an edge the label changed to `Delete`.

**④ Stale rejection wording.** `selectionContext.ts` said *"label editing is not implemented"*, but #66 was
closed on 2026-08-05. Moreover that branch is **unreachable** (both callers check `isContainer` before calling).
The guard was kept and the sentence corrected to fact.

> [!note] What real-browser verification taught: looking for the banner in `innerText` misses it
> The `announce` banner disappears after 7 seconds. While checking the rejection path I twice misjudged that "the banner does not appear",
> then caught it with a `MutationObserver` and confirmed it works (`An id must be lowercase kebab-case: … (got
> BAD_ID)`). Transient UI **is not there if you look after it is gone**: set up observation first, then act.

## 2026-08-11: #83 make `view.focus` the source of truth (highlighting did nothing)

**+12 tests (1588 total)** · all 6 mutants detected · studio logic unchanged.

Measured: turning on the fixture's `caption-view` gives **0** highlighted (dimmed is a normal 9). `compile.ts`
looked only at `viewDef?.highlight === true` and the fixture used `focus: highlight`. The JSON Schema allows both
names, so there was **not even a diagnostic**: a feature promised by a shipped document silently did nothing.

> [!warning] This was not "spec vs implementation" but **two places in the spec saying opposite things**
> When recommending (a) (`focus` as the source of truth) to the user I cited *"the name the spec settled first"* as grounds, but
> **R19** of the normative R table **had decided the opposite**: "the highlight flag of a doc view = `highlight`", with the intent of
> distinguishing the wording from session N-hop focus. The check before starting thus refuted the grounds of my recommendation. I reported
> that fact to the user and went with (a) as decided.
>
> **Only the naming clause** of R19 was reversed, with the grounds written in place. The substantive rule (session N-hop is not stored in
> the doc) is unchanged: `focus` is only the way of rendering the set chosen by `match` (R18), so the two concepts do not mix.

**Backward compatibility**: `focus === "highlight" || highlight === true`. When the two say opposite things, highlighting wins:
the contract is that a deprecation cycle (§8.4) does not reduce reading behavior. A diagnostic **says who won**
(staying silent when the two fields differ leaves the user not knowing what they are looking at).

**One drift in the diagnostic catalog was fixed along the way.** W305 was listed in the catalog as "use of a deprecated field"
while never being used, and the code borrowed that number for a `view match` glob with 0 matches (that use
was not in the catalog). W305 was returned to its documented meaning and the glob moved to **W310**. `schema.ts` is the SoT,
so it was fixed there and the root derivative regenerated with `tooling/gen-schema.mjs`: the drift guard test
caught exactly the first attempt, which had edited only the root.

The regression guard was locked in **with the fixture** (`tests/pipeline.test.ts`): this defect was invisible on synthetic documents and visible only
on a real one. With unit tests alone the same thing happens again.

## 2026-08-11: smart guides (§4.1 drag): alignment lines · equal spacing · snap

**+29 tests (1617 total)** · all 9 mutants detected (2 turned out to be dead code and were deleted) · core and io unchanged.

It started from a user request. It is the half that remained after #81 made coordinate ownership the same as draw.io: nothing
told you during a drag "what you are lined up with now" (measured: 0 files of related code).

**Four design decisions**:
1. **Guides snap.** The spec only said "alignment lines" and "detection", but drawing lines alone leaves the problem of matching pixels
   by hand. draw.io and Figma both snap, and those two were also the standard the user asked for.
2. **Drag frames and commit go through the same function** (`guidesFor`). Snapping only in frames would make the position stuck on screen
   differ from the position written to the file. It is pure and deterministic, so calling it twice gives the same answer, and a test locks that.
3. **The threshold is in screen px** (`6 / zoom`). Fixed in flow units it would become 2.2 screen px at 37% zoom (the fixture's default fit),
   which a human hand cannot hit: this is the grounds for reading the spec's "6px" in screen terms.
4. **Alignment beats equal spacing.** When the two ask for different deltas on the same axis, adding them matches neither.

> [!warning] Self-review caught a real defect before commit: **snapping while reparenting**
> The draft always snapped. Then a line drawn against a sibling in the old parent is false guidance, and worse, the snap pushes the center
> by up to the threshold and can **change the drop target itself** (6px, but at a boundary the result differs).
> The order was flipped: the drop target is decided first from the coordinates **before snapping**, and snapping happens only "when it stays". Auto
> parents turn it off too: they ignore coordinates (W303), so a guide would be a false promise.

> [!note] The mutant sweep found **two** dead guards
> `gap <= 0` and `band.length < 2` were caught by no test. The equal spacing computation is called only after alignment snapping fails
> = both gaps exceed the threshold = `gap > 0` is guaranteed. Both are unreachable and were deleted (the same judgment as the empty
> string guard of #84). The three survivors became detected after adding tests: a tie at equal distance (if the later one wins, the screen
> jumps with hand tremor) · the sum of alignment and equal spacing · rounding of half pixels in equal spacing.

**Measured** (real coordinates fed into the `svcs` band of the fixture): dragging `wishlist` (x 648, y 1246, siblings 288·468·828) from a spot
off by 3px·4px returns exactly to the original coordinates · 3 alignment lines on the y axis (same height, so left, center and right at once) · **an x axis equal-spacing
label `20`** = the actual gap between the service cards.

**Left unimplemented**: 8px grid snap (there is no global snap setting or status bar toggle: the §1.2 settings gear comes first) ·
same W/H guides during resize (a comparison of dimensions, so a different computation).

> [!warning] **Visual verification was not possible because of environment limits**
> The rendering of the red lines and snap following during a pointer drag were not checked. The in-app preview is a hidden tab
> (`document.hidden === true`), so rAF is stopped and drag frames (inside `requestAnimationFrame`) never run,
> and even after swapping `window.requestAnimationFrame` for synchronous execution, RF's `fitView` waited for its own measurement cycle and
> did not move. **Screenshots do not update either**: with no repaint, the first frame of the session keeps
> coming back (confirmed this time. Before using a capture as evidence, it must be cross-checked with another signal).
> Instead the evidence was that the app comes up with 0 console errors and renders 18 nodes, and the results of running the pure layer
> on **real fixture coordinates**.

## 2026-08-11: resolving the `Alt` drag conflict: carrying out the R25 reassignment

**2 test adjustments (total stays 1617)** · all 2 mutants detected · core and io unchanged.

During a drag `Alt` doubled as snap release (§4.1) and parent lock (implementation), and R25 had reserved that key for duplication.

> [!warning] I reported to the user that "a decision is needed", and that was **wrong: the norm already had the answer**
> R25 is titled "Alt key reassignment" and its body separates the three: `Alt+drag = duplicate` ·
> `Ctrl (during a drag) = release snap` · reparent suppression with no modifier. It was not a conflict but a **drift** in which §4.1 and the implementation
> each broke R25. I found this only on reading R25 in full after the user said "propose something", and
> corrected that fact first when reporting.
>
> **This is the third time in this session**: #83 (R19 had already settled the name) · #84 (§10.2 had already written down the parser query)
> · here. All three started as "let's make a new norm" and ended as "the norm already exists and the implementation broke it".
> **Reading the normative documents to the end before starting** is the cheapest verification in this repo.

In carrying it out, two clauses of R25 were refined. **`Ctrl` → `Mod`** (on macOS `Ctrl`+click is a right click, so the drag
start leaks into the context menu; checked: `Mod` during a drag is free. RF's `selectionKeyCode` and
`multiSelectionKeyCode` are `null`, `zoomActivationKeyCode` is unset, and canvas selection does not look at `Mod` either).
**Parent lock was merged into the same key**: R25's "highlight + Esc" cannot express *passing over another container while
keeping the parent*, and both are "turn off automatic correction", so one key means fewer rules to memorize.

`Alt+click` (deep select) and `Alt+double-click` (collapse) are different gestures and stay as they are: the conflict is only in the drag.

**The key was removed from policy names**: `altKey` → `lockParent` (`dropTargetAt`) · `noAssist` (guides). A key having moved once
means it can move again, so a policy that carries the key name would be shaken along with it next time too.
The key decision is in one place, `noAssistFrom` in `Canvas`. Measured: `Alt` only → `false`, `Cmd`/`Ctrl` → `true`.

## 2026-08-12: duplicate (`Mod+D` · `Alt+drag`) + keyboard nudging (§4.4)

**+39 tests (1656 total)** · 12 of 13 mutants detected · core and io unchanged.

Filled the slot vacated by the `Alt` reassignment (R25). Leaving only the reservation would be doing half of the reassignment.

**A check before starting told two things.** ① core has **no** duplicate op: it is composed from existing ops (the #59
group went the same way). ② `ResolvedNode.def` holds **the original `NodeDef` as is**, so there is no need to walk
the doc tree (measurement confirmed that no defaults are mixed in: `nginx` has no `variant`, `channels` has no
`label`). `def.children` is the original subtree, so one deep copy brings the descendants too.

> [!warning] **A test caught a real bug: inherited coordinates**
> Copying `def` as is brought the free parent's `position` along into the copy, and duplicating into an auto parent makes it
> a dead field (W303). "This branch does not *add* coordinates" was not enough: **the inherited ones had to be
> removed**. `size` is not removed (row/column respect child sizes too: W303 is only about coordinates).

> [!warning] **Self-review caught three more real defects**, all before commit
> 1. **The bake level was always the root.** `levelOf` was called with the copy's id, but that node is not in the document yet,
>    so it became `undefined ?? null`. The planner now brings `level` (the original's parent), with a regression guard.
> 2. **One banner silently disappeared.** `announce` has one slot and it was called twice: the later one
>    overwrites the earlier. Merged into one line with `bakeAnnouncer(bake, level, extra)`. Confirmed in a real browser that both sentences
>    come out together.
> 3. **`Mod+D` while editing changed the document structure.** The reason the same handler yields `g` to editors is
>    *"the document structure must not change while typing"*, but `d` did not. Yielding (= early return) opens
>    the browser's bookmark dialog (this file has the precedent of `Mod+S`), so the choice was to **only block it and do
>    nothing**.

**Nudging**: the spec sentence of §4.4 contains a self-correction of the draft (*"...no, simplify"*), so the latter part was read as the settled
reading. The parent's layout mode decides the branch: free moves coordinates (+bake, the #81 contract), auto moves
**order** (no bake: adding it would leave N coordinates behind for one reorder). The spec did not mention `grid`, but it is
auto for the same reason: ←/→ = ∓1, ↑/↓ = ∓`cols` (one row up or down matches what you see).

> [!note] `describeNudge` was **guessing** the reason
> It lumped things together as "cross axis or end of list", and that sentence also came out when a multi-selection blocked the move (a test caught
> it). Fixed so the plan carries the reason (`NudgeBlock`, 5 kinds): `planDeletion`, `planRename` and
> `planReparent` already do this.

**`Alt+drag` branches at drop time**: the original is returned to its place and a copy is made at the drop point. In reference
tools the copy follows the cursor **during** the drag, but that wiring requires swapping the drag target RF is holding for a new
node, and it cannot be visually verified in this environment, so it was not added without having been seen. The end state is the same.

**One mutant was left, with the grounds recorded**: `taken.add(id)` in `cloneDef`. It is not observable under the current calling pattern
(seeding is from the ids of the whole document, so suffixes of different bases cannot collide), but the reason it is correct depends not on local logic
but on the premise that *the caller seeds widely*, so narrowing the seeding breaks it at once. It is in a **different category** from the empty-string
guard of #84 and the two guards of smart guides: those were unreachable by local logic alone.

> [!tip] Two things learned from real-browser verification
> 1. **Screenshots do not update** (hidden tab = no repaint). This time, trying to click by capture coordinates showed a mismatch with the DOM
>    rect. The reliable way is to take coordinates with `getBoundingClientRect` + `elementFromPoint` and send
>    **synthetic PointerEvents** (`el.click()` alone does not give RF selection:
>    `clientX/clientY` are needed).
> 2. **The automation tool sends arrows as `key: ""`.** Digits had `code: ""`, and arrows arrive with even `key`
>    empty. The handler reads only `key`/`code`/`shiftKey`, so constructing and sending a `KeyboardEvent` directly is a
>    faithful verification.
>
> Also, the §3.1 click rule confused the verification once: clicking a nested node picks the **top-level ancestor**
> (#61). Selecting `channels` needed `Alt+click` (deep select). The rule was working correctly.

**Measured** (fixture, 62% zoom, flow coordinates):

```
user      Shift+→  x 40 → 50   ·  →  50 → 51
channels  →        swaps places with wishlist (468 ↔ 648)
channels  ↑        no-op + cross-axis reason banner
channels  Mod+D    channels-2 · selection moves to the copy · schema passes · 18→19
Mod+Z ×12          18 nodes · user_x 40 · order restored · "Saved" · the ● in the title disappears
```

## 2026-08-12: 4 crumbs of backlog consistency

When the ledger gets old, "what is left" can no longer be read from that document. Four things were fixed:

1. **The #81 heading said "(in progress)"**: the body says `Done ✅ 2026-08-06` and the summary at the top says "closed" too, but
   with no strikethrough on the heading it read as an open item.
2. **The #73 table row said "ready to start"**: the body heading says `✅ 2026-08-06`.
3. **The "major unimplemented" list** still had the already closed **multi-selection** (2026-08-02) and **smart guides** (2026-08-11).
   They were removed and the list updated to what actually remains (settings gear and empty-state onboarding added).
4. **`#26` was an orphan reference**: three places in this document (`:205` · `:297` · `:737`) point to that number with
   grounds, but the backlog had no item. It was filed as an item and the grounds gathered (prerequisite #36 is closed, and
   minimap collapsing is the first case of the same class, including the lesson that the criterion is **pane width**, not window width).
   The remaining decision is "whether to restore an auto-collapsed panel on widening" (the question noted at `panels.ts:19`).

## 2026-08-13: design tokens + dark theme

**+21 tests (1677 total)** · hardcoded colors **176 → 0** (enforced by a guard test).

The user asked, "Are we using a design system now? If making one is a good idea, let's do it together." Measurement before starting
changed the question itself: **half of it already existed**.

| Layer | Source of truth | Can the user change it? | State |
|---|---|:---:|---|
| Document theme | `DEFAULT_THEME` · `BUILTIN_VARIANTS` | ✅ YAML `theme:` | **existed** |
| App chrome | none → `tokens.ts` | ❌ | 176 hardcoded (26 values) |

The values were off at the boundary and **the user could see it**: the highlight ring differed in color and shape between canvas and export
(the next stage of #83: the two renderers had not agreed on "highlight"), and the typeface the spec chose had never once been
rendered (0 font loads in `index.html` → silent fallback, while export used Segoe UI).

> [!warning] **The first migration was wrong**: direct import of literals
> After moving 176 places to `ACCENT.base` literals, the moment dark was added it turned out the values were **frozen** into the components and the theme
> could not be changed. The structure was corrected: the literal ramps are for export and variable generation, **the DOM uses `var()`**.
> The lesson is general: a value that may be themed has to be handed out as a **reference**.

> [!warning] Decided not to ship a web font: the premise was refuted
> After adding a Google Fonts link I found *"internal network folder copy deployment"* at 04-architecture:523 (0 external URLs
> in the repo). A CDN fails silently in that environment, which brings back the problem being fixed.

**12 accidental deviations + 8 shadow values** were folded into role names (accent backgrounds 2 · warning ramp 3 · warning text 2 ·
medium text 2 · green 2 · danger text 2 · 8 shadow values → `elevation` 3 levels).

> [!tip] **You only know contrast by measuring it**: the test caught two places
> Light `ink.faint` had a contrast of 2.56 against the white panel (below the UI floor of 3.0). And `ink.muted` passed on the white panel at 4.76
> but narrowly missed at **4.478 on the slightly grey canvas**: this came out only after writing the test.
> **With two surfaces it has to pass on both.** The values were lowered one step at a time while keeping the hierarchy (`body` > `muted` > `faint`),
> and the floor was locked in a test.

**Dark is not inversion**: pure black was avoided (cards must appear to float), the brightest text was set below white,
the accent was raised one step (blue-600 sinks on a dark background), the `bg`/`text` of the status ramps were swapped, and
shadows were strengthened. **Diagram content does not follow the app theme**: it is the export artifact, so the document decides the
background. In dark it reads as "a bright artifact on a dark workbench", which fits the product theme.

RF's own chrome (minimap, controls) is out of reach of our tokens: it uses internal `--xy-*` variables. It was handled with the library's own mechanism by passing RF v12's
`colorMode` (measured: without it they stay white blocks in dark).

**21 guard tests** prevent recurrence: identical ramp key sets · dark is not a copy · variable naming rules ·
0 hardcoded hex/rgba · matching FOUC fallback · contrast floor. This is where the repo has repeatedly been burned by duplicated values
(#83 · #84 · diagnostic catalog · Alt reassignment), so the same device as `schema.sync.test.ts` was attached.

**Remaining**: `DEFAULT_THEME.selectionColor` **has the wrong name**: where export uses that value is not selection but the
highlight ring (selection is session state and does not appear in export). It is a document field, so fixing it needs a W305
deprecation cycle (the same procedure as #83): this time only the value was aligned and the name was passed to the backlog.

## 2026-11-30 (7): #67 io source level `node.wrap` / `node.unwrap` + switching group to it

**+23 tests (1823 total)** · uncommitted. The detailed record is #67 in [[backlog-done]].

io applies the two ops by moving source text. A comment above a grouped item follows the item into the group, and a contiguous selection returns to the
original bytes on undo. Item boundaries are cut by line (`itemChunk`) instead of `range[2]`, and the existing `node.remove`, which deleted the next sibling's
explanatory comment because of the same excess, was fixed along with it. Cases where the source text cannot be moved, such as flow notation, fall back to
composing existing ops. Studio's group is now a single `node.wrap`, and the `gid-tmp` placeholder is gone.

## 2026-11-30 (6): #68 the inverse of core `node.wrap` preserves sibling order

**+6 tests (1800 total)** · uncommitted. The detailed record is #68 in [[backlog-done]].

The inverse appends a sequence of `node.move` ops after `node.unwrap` that restores the original sibling order (the wrapped nodes in descending original index).
Non-contiguous siblings (p and r in `[p,q,r,s]`) and ids in an order different from the document order now return exactly, and duplicate ids are rejected.

## 2026-11-30 (5): #87 drag to resize the source panel width (§1.1)

**+7 tests (1794 total)** · uncommitted. The detailed record is #87 in [[backlog-done]].

Dragging the divider on the left of the source panel changes its width between 28% and 60% of the canvas cell, and on release it is saved to localStorage as a ratio.
Double click restores 40%, and ←/→ with focus move by 2%. On a narrow window the source panel shrinks and the canvas keeps at least
192px (the default 40% layout is unchanged). The state is `getSourceFraction`/`setSourceFraction` in `panels.ts`, and the computation is two
pure functions in the same file.

## 2026-11-30 (4): #86 same width and height snap during resize (§3.2)

**+11 tests (1787 total)** · uncommitted. The detailed record is #86 in [[backlog-done]].

When the width or height of the node being resized comes within 6 screen px of a sibling's, it snaps to that value, and each rectangle that becomes the same size gets
a dimension line and a value label (`W 160`). The pure function `planResizeGuides` looks only at axes whose size changed, fixes the opposite side for
left and top handles, and does not snap to values below the minimum size. The rect snapped in the frame is committed as is, and holding `Mod`
turns snap off. The origin comparison at commit and the restore on cancel were changed to use the rect at the start of the resize.

## 2026-11-30 (3): #70 a move carries its anchors

**+5 tests (1776 total)** · uncommitted. The detailed record is #70 in [[backlog-done]].

Source-text moves went straight through the removal guard, so merely moving an anchor definition node to another container was rejected with "deleting it leaves the alias
unresolved". A move carries the anchor token along, so that judgment is false. Now a source-text move skips the removal guard
and only checks whether an alias ended up before its definition after the move (`assertAliasesAfterAnchors`). Cases that used to yield only `UNREADABLE`
are caught by this check and state the cause. A move that goes through reserialization loses the anchor, so the guard stays and says "move".

## 2026-11-30 (2): #57 put alias item nodes into the source map (§2.2)

**+5 tests (1771 total)** · uncommitted. The detailed record is #57 in [[backlog-done]].

Nodes written with the `x-anchors` convention that 01-schema §7.3 recommends (`nodes: [*tpl]`) were missing from the source map, so selection sync
was dead in both directions. `buildSourceMap` resolves the alias to read it, and the span gives the alias site. Descendants inside the alias
get the same site. Both canvas → source (the `  - *tpl` line highlighted) and source → canvas (caret on that line
→ `tpl` selected) were checked in a real browser.

> [!warning] The key set of the source map was also being used as "writable nodes"
> The store's `writableNodes` is `buildSourceMap(...).nodes.keys()`, so merely putting alias nodes into the map makes bake
> write coordinates to them, reviving the whole-gesture cancellation that #81 had blocked. They are marked separately with `SourceMap.aliasedNodes`,
> and `writableNodes` subtracts them. Using one data structure to mean both "can be found" and "can be edited" means that
> widening one silently widens the other.

## 2026-11-30: #85 editing edge tag and label + reversing direction (§8.2)

**+27 tests (1766 total)** · uncommitted. The detailed record is #85 in [[backlog-done]].

**tag and label needed only UI.** io `setEdgeField` already handled both fields by in-place replacement (measured).
A label input and tag chips were added to `EdgeInspector`, and the tag chips were extracted to be shared with the node Meta section
(`TagEditor.tsx`). Merged edges are decided per target by the same rule as node multi-selection (two-tone tags, label `Mixed`).

**Reversing direction is a new op, `edge.reverse`** (core `applyOne` + io `reverseEdge`). It swaps from/to and fromSide/toSide, including
whether they exist, and reverses waypoints. io does not change the notation: for a string edge,
`reverseEdgeString` (core) swaps the two ids while keeping the `:` column, and for an object edge the source fragments of the values are swapped.
Items with anchors or aliases are rejected. All 14 fixture edges pass reverse → matches core → reverse again → original bytes
(`reverse.test.ts`).

> [!note] Reversal changes derived ids: it shows up in two places, ordinals and selection
> Reversing parallel edges from the front pulls up the ordinal of the second after the first op, so the second op becomes "no such edge".
> `planEdgeReverse` emits ops from the end of the document backwards and also computes the ids to select after reversal. The button
> goes into [[editQueue]] and reads its targets from the selection at execution time, so a second rapid click restores the original direction
> (real browser: two clicks → `user->waf~0`, and the `●` in the tab title disappears too).

## 2026-09-30: restoring the duplicate and nudge wiring + rapid-press defects

**+16 tests (1737 total)** · started from a user question ("Did some features disappear?").

**How it was lost.** On 2026-09-02, after writing the App.tsx and Canvas.tsx wiring for duplicate (`Mod+D` · `Alt+drag`) and
nudging (arrow keys), I ran `git checkout -- apps/studio/src` in the same session in order to redo the design token migration
from scratch. The 9 wiring edits, not yet committed, were reverted with it, while the policy
modules (new untracked files) and the documents (outside the directory) survived. So for 4 weeks the documents said "implemented", 1721 tests
passed, and all three actions did nothing in the app. The original edits were pulled from the session log (jsonl) and the
final form was reapplied to the current code: all 13 anchor points were still there, so no redesign was needed.

> [!warning] "All tests pass" did not guarantee that the feature existed
> In this repo's structure, which splits policy into pure functions (no DOM test environment), the tests of a policy module
> **cannot see the absence of wiring**. With the call sites gone entirely, 1721 stayed green. Only real-browser
> verification says whether the wiring exists: when a document says "implemented", look at which verification it rests on.

**A defect revealed by the recovery verification: the original wiring had it too.** The model and scene a plan reads are updated only after the asynchronous
`recompute` that follows `dispatch` finishes, but rapid presses plan before that. 3 arrow presses moved 1px, and
2 presses of `Mod+D` used the same copy id twice and **broke the document with E202 (duplicate id)**. The original verification pressed each once,
so it did not show. Fixed with `editQueue.ts` (serializing work + coalescing nudges) and `times` in
`planNudge`. Duplicate, which changes the selection, also updates `selectionRef.current` immediately: the ref is updated on render, and
the next job in the queue can run before the render, so if it is late a rapid `Mod+D` duplicates the original again.

> [!note] All 6 mutants detected
> Removing the queue · removing coalescing · adding to a job already started · comparing targets by reference · ignoring `times` · clipping grid steps
> at the end. The core regression is pinned with a fake store: it reads public state when planning and reflects the apply one tick later,
> the same shape as the real `dispatch`/`recompute`, so it reproduces "without a queue, 3 rapid presses count as 1" as the defect is.

**The same class was removed across imperative editing** (same day, +2 tests · 1739 total). Measured with two inputs within the same task,
`Mod+G` and the palette pressed twice **broke the document with E202**, `Delete` and `Mod+Shift+G` twice gave E999, and aligning
twice left an empty undo entry. Keyboard and buttons use the same callbacks, so ten callbacks (delete, group, ungroup, align, spacing,
layout conversion, edge kind, unpin position, view delete, palette create) were put on the queue.

> [!warning] Queuing alone was not enough: the target has to be looked at again at execution time
> The second `Delete` holds the target captured when pressed (an already deleted node), so even planning from the new state after the queue
> gives the same E999. Serialization moves only the **time of planning**: it does not renew the **input** of the plan (the arguments captured at press time).
> Once the rule was set as "the second of rapid presses behaves exactly like a second press made after a pause", each command's job
> was determined: delete leaves out targets that are gone, group yields to a name edit opened after the press, and the palette makes one more
> with a new id. Each result was compared in a real browser against pressing with a pause.

Store-level serialization (`dispatchPlanned(state => ops)`) was also considered and rejected. UI effects after an edit (moving the selection,
banner, entering name edit) have to finish before the next plan, and if the store holds the queue, App cannot guarantee that order.

## 2026-09-29: obstacle-avoiding routing

**+21 tests (1721 total)** · started from a user report ("lines cut across components").

The cause was in the contract: `RouteInput` took only the two rectangles of source and target, so the router had no way at all
to know about obstacles. Delegating to ELK was rejected after three spikes (fixed does not compute routing · INTERACTIVE
rearranges · INCLUDE_CHILDREN is incompatible with per-scope runs), and it was implemented with an optional `obstacles?` field (non-destructive per R9) +
grid A* avoidance (`routing/avoid.ts`) + collection in scene (visible rects − both ends, ancestors and descendants).

It was confirmed that the architecture had been ready for this work: RouteFn is an injected pure function contract,
and canvas and export draw the svgPath settled by scene as it is, so changing one function changed both sides
together, and D2 (identical character for character) held structurally.

> [!warning] An optimization branch bypassed the common post-processing
> The "head-on alignment → straight line" branch returned early before the avoidance check, so the straight line between two aligned nodes
> ran right through an obstacle (measured: internet→igw). The early return was turned into a candidate so that every path
> goes through the check. When adding a branch to a function with common post-processing (avoidance, logging, normalization), check that every return path
> passes through it.

> [!note] Mutant sweep: the test set up the "swallowing" wrongly and had no teeth
> All tests passed even with the inflation-halving loop removed. Digging in, the test layout had a gap of 10, narrower than the exit length
> (12), which is a pathological region where the exit point lies inside the neighbor's **original** rect; there even the correct code
> gives up on that neighbor, so it behaved the same as the mutant. Changing the gap to 16 (outside the original, inside the inflation) killed
> the mutant. For a test involving boundary constants, **check the arithmetic first to see which region it pokes**: the contract is the
> coordinates, not the scenario name.
>
> The grid point blocking check also passed when turned off, but this is a provably redundant correctness check (a segment touching an interior point
> is stopped by segClear), so it was kept with a comment giving the performance rationale.

Measured: on the AWS development environment documents (39 nodes, 17 edges) run-throughs went **25→0**, on platform **8→0**, and compile takes
2.4ms on average (avoidance included). As side work, the run-through measuring tool (SVG parsing, scratch) and the ELK spike record were kept.

## 2026-09-17 — Container corners and layout padding

**+7 tests (1661 total)** · 31 existing tests adjusted · Started from a user report.

**Corners that looked doubled** had a separate cause in each of the two renderers. On the canvas, the border frame and the header
are siblings but both used the **outer** radius, so the curvatures were off by `strokeWidth`. In export,
`<rect rx>` applied to all four corners, so even the bottom of the header was rounded. The former was fixed by moving the header
inside the border and giving it `radius − strokeWidth`, the latter by switching to a path that rounds only the top two corners.

> [!warning] That fix nearly **neutralized the #40 regression guard**
> The band height test read the `height` attribute of the `rect` with a regex. After switching to `path` that attribute is gone and
> the test passes silently. **When the means of verification disappears, so does the guard**: the property (the bottom of the band equals
> the space layout reserves) was rewritten in terms of path coordinates. When changing how something is rendered, first check what
> the tests that look at that element were actually pinning down.

Measurement pinpointed **where the cramped feeling came from**: a 160×84 card with 16 of padding inside the container. All four values were
raised together while keeping their ratios (`padding` 24 · `gap` 32 · `nodeSpacing` 64 · `layerSpacing` 104).

> [!warning] `padding` is the origin of the coordinate system, so **existing documents render in different places**
> `contentOffset` puts the origin of a child's `position` at the padding. Documents do not change (P6 holds) and
> relative placement is the same, but every child with a written position moves 8px inward. The change is intended and is the
> direction the user asked for, but it is recorded here as a change that touched the coordinate system.

> [!note] **31 tests failed** over a single default: we fixed the quality of the signal
> All of them hardcoded coordinates on top of the defaults, and not one policy was broken (exactly ±8 / ±48). Those
> tests now use explicit values (`layout(model, { padding: 16 })`), and the defaults are pinned in one place,
> `defaults.test.ts`. 31 failures make you ask "what broke?", while 1 failure makes you ask "was this change
> intended?", and the latter is the right question.
>
> That file locks not only the values but also the hierarchy (layer > node > between children > padding) and multiples of 8. The ratios are
> the hierarchy, so raising only one of them makes the groups look scattered.

A before/after mockup was made together on the `/design` canvas: a comparison with corners magnified 8 times, and a padding comparison.

## Verification constraints (environment) — §7 protocol
- **One real bug found and fixed while checking the live studio render**: the RF adapter node components (LeafNode/ContainerNode) had no `<Handle>` anchors, so **RF never mounted the edges at all** (not even in the foreground). Fixed by adding `packages/react/src/components/handles.tsx`; also, toReactFlow now injects explicit dimensions (width/height/measured) into RF nodes, and Canvas forces a call to `updateNodeInternals` (robustness for background tabs). Added a toReactFlow regression guard test.
- **L3 live RF drag E2E = ENVIRONMENT-BLOCKED (root cause confirmed)**: the in-app preview pane runs with `document.hidden===true` (hidden tab) → the browser **pauses requestAnimationFrame** → RF's measurement and edge-positioning pipeline (RAF-driven) never completes, so the edge SVG is not painted (the 18 nodes are rendered in the DOM). Neither the in-app preview nor Claude-in-Chrome could render in the foreground in this session, so no visual capture was obtained. **Not a code defect**: it was demonstrated headlessly that the engine pipeline produces 14 edge svgPaths from the same fixture (`tests/pipeline.test.ts`), and the adapter is covered by unit tests. In a foreground browser (localhost:5183 in the user's regular Chrome/Edge window) the edges render too.
- **§6-2 live screenshot golden → replaced by a deterministic SVG export golden** (stronger determinism). **§6-5 PNG → belongs to the browser/canvas** (toPng throws explicitly, and this is documented). **Pan/zoom in the standalone HTML viewer** does not use RF (vanilla SVG), so it works in real browsers.
- Follow-up (once a real Chromium is available): running the 12 L3 scenarios (09 §4) with Playwright + an OPFS fake would close out the whole GOAL (L0~L5). The harness contract can already be injected via `MemoryFilePort` from `@archflow/io`.

> [!warning] R38 triggered: global 500-node layered exceeds the 300ms guideline (p50 527ms). Mitigation = scoped ELK runs (R37) + Web Worker + last-good/spinner. For the revised budget table see [[spike-elk]].

## R1~R40 adoption checklist (contracts made concrete)
- R2 `version:1` — required by the schema, fixtures comply
- R3 id `^[a-z][a-z0-9_-]{0,63}$` — constants.ID_RE, schema and fixtures agree
- R4 EdgeString quotes required — every fixture edge is quoted, `#tag` preservation verified
- R5 built-in `default` kind — constants.BUILTIN_KINDS
- R6 `sublabel`, `defaults.layout.direction` — types/schema
- R7 icon pack keys (`aws/rds`) + inline — schema iconConfig, fixture aliases
- R8 additionalProperties:false dropped entirely — schema is open, unknown keys are handled by semantic validation (WP1)
- R10 content-box child coordinates — comment in types
- R14 header.place `inside|outside`
- R18 View schema = schema §5
- R19 highlight flag / session focus separated
- ~~R23 waypoints reserved (parsed and preserved only)~~ → **reversed: routing computation + editing UI implemented** (2026-07-25, [[0002-waypoint-editing-in-v1]]). **W308 diagnostic + ignored by the scene + endpoint bake on commit** (2026-08-05, #65)
- R26 EdgeId `{from}->{to}~{n}` — normalize.deriveEdgeId / **attachment sides `fromSide`·`toSide` wired through resolve→scene→router + inspector** (2026-07-25)
- R27 three-stage IR ResolvedModel→LayoutResult→Scene — types
- R28 8+1 package structure
- R33 Chromium only / R39 700ms polling — io.watchFile

## 2026-12-06 — AI feedback loop (`docs/specs/ai-feedback-loop.md`)

Built a loop in which the AI looks at its own diagram and fixes it. Before this, `validate` only checked syntax, so label overflow, run-throughs and crossings showed up only when a person opened the picture.

| Piece | Location | Notes |
|---|---|---|
| Label glyph width estimate, `NODE_PAD`, `ICON_SIZE` | `packages/core/src/text.ts` | Moved over from export. Auto width, export and lint use the same formula |
| Label auto width | `packages/core/src/resolve.ts` | Only leaves without `size` and cards collapsed in the document; widens only, multiples of 8, capped at `AUTO_WIDTH_MAX = 320`. Cards of containers collapsed only in the session keep the default width (out of scope because it is entangled with layout's minimum width calculation) |
| Layout quality diagnostics W401~W407 | `packages/scene/src/lint.ts` | Pure functions computed from the Scene. The catalog is in `AGENTS.md` §6 |
| `archflow check` · `export --png` · `runCheck` | `packages/cli/src/{cli,check,paths,validate}.ts` | check = validate → layout → lint. Paths are indices into the source arrays |
| Headless PNG | `packages/cli/src/png.ts` | `@resvg/resvg-js` (a cli-only dependency, kept out of the export and studio bundles) |
| MCP server | `packages/mcp` | `diagram_read`·`render`·`write`·`patch`. Position guard + transaction + EOL restoration at the disk boundary closed #43. `node.remove` always cascades (#54) |
| Global commands | `bin/archflow`, `bin/archflow-mcp` | `~/.local/bin/archflow` link |
| Corpus regression | `tooling/eval-corpus.mjs`, `evals/` | `npm run eval:corpus -- <dir…>`. Real diagrams outside the repository are not copied but passed by path |

> [!note] Remaining limitation
> The W403 (crossing) hint says "change the order", but the layer of a top-level node is decided by edges, not declaration order. In the demo, moving the DB node actually left the crossing unchanged.

## 2026-12-09 — Merging incoming edges · edge label padding · child count on collapsed cards

| Piece | Location | Notes |
|---|---|---|
| Merging incoming edges (fan-in) | `packages/scene/src/bundle.ts`, `edges.ts` | `defaults.edge.bundle` (default true) → `ResolvedModel.edgeBundle`. Edges with the same destination and style are gathered at a junction on the side where the source boxes cluster and enter as a single trunk. Each branch is redrawn by the router and shares the trunk coordinates, so the Scene IR and renderers are unchanged. If run-throughs, overlaps or crossings increase, that edge or bundle is discarded |
| Polyline crossing and overlap | `packages/scene/src/geometry.ts` | `countCrossings` (moved from lint W403), `pathsOverlap`, `rectOutline` |
| Edge label box | `packages/core/src/text.ts` `edgeLabelRect` | Horizontal padding `EDGE_LABEL_PAD_X = 8`, vertical `EDGE_LABEL_PAD_Y = 3`. SVG, React (FloatingEdge `labelBgPadding`) and lint W404 use the same values |
| Collapsed card `+N` | `SceneNode.childCount` | compile fills in the number of direct children according to the document. The old renderer approach of counting the children present in the Scene showed `+0` for containers collapsed in the document |

## 2026-12-16 — Avoidance routing: edges that stick to their own box border or cut through the box

The avoidance search did not know about the two end boxes. Moving from the exit point back toward the box was free, so paths ran along the border or cut through their own box, and for a neighbor closer than the exit length (12px) the search gave up and ran through it.

- `leavesCleanly` in `packages/routing/src/avoid.ts` detects such paths, and `avoidRoute` in `route.ts` adds the two end boxes as obstacles and searches again **only in that case**. For an end set to auto it tries all four sides, preferring one that does not cut through another box, then the cheaper one. Sides chosen by the user are not changed.
- Healthy paths are left alone. The router cannot see other edges, so applying the side test to every edge crowded them into the middle of the sides and increased overlaps and crossings (platform overlaps 1→4 pairs, devops crossings 0→2).
- Merging (`bundle.ts`) draws all the source side candidates, and uses one earlier in the order only when a later one does not reduce the bends by two or more.

> [!note] Remaining cost
> Sometimes a run-through turns into an overlap or a crossing. One dense work document went from 7→0 run-throughs and 2→0 own-box run-throughs, but crossings rose from 15→18 and overlaps between edges heading to different destinations from 6→9 pairs. Reducing this requires the router to know about other edges (a contract change).

## 2026-12-16 — Port dot drag (#49) · settings gear (§1.2)

| Piece | Location | Notes |
|---|---|---|
| Drawing an edge by dragging from a port dot | `components/connectDrag.ts`, `Canvas.tsx` | Same `ConnectMode` session (`drag: true`) as the connect tool (E). The rest of the border is still used by resize and container move |
| Settings store and gear | `settings.ts`, `components/SettingsMenu.tsx` | localStorage `af.settings`. Defaults are snap on at 8px, auto save and camera sync off |
| Grid snap | `components/smartGuides.ts` `snapToGrid` | Drag, resize, waypoints. Alignment guides first, grid second |
| Auto save | `autoSave.ts` (when), `editorStore.ts` `autoSave()` (what) | Compares with disk right before writing |
| Four save defects | `editorStore.ts`, `store/saveEcho.test.ts` | Watcher echo, edits made during a write, overlapping saves, the "Saved" indicator after `Merge positions only` |
| Camera sync and shortcut sheet | `App.tsx` `selectFromSource`, `components/ShortcutSheet.tsx` | When adding a new shortcut, also add a line to the sheet |

The decisions and measurements are under "Completed after the cleanup" in [`docs/backlog-done.md`](docs/backlog-done.md).

## 2026-12-20 — Command palette (`Mod+K`, 03-ux §6)

| Piece | Location | Notes |
|---|---|---|
| Fuzzy matching | `apps/studio/src/fuzzy.ts` | Two stages: substring → subsequence. Accepts Hangul initial consonants (`ㅈㄹ`) and a final syllable still being composed. This is the function the §5.4 search will use as is |
| Input parsing, ranking, search, recents | `apps/studio/src/commandPalette.ts` | Prefixes `@` (nodes) and `:` (views). Node field weights: label > id > sublabel > endpoint > tag. Recents are in localStorage `archflow.palette.recent` |
| Command list | `apps/studio/src/commands.ts` | Only features that exist in the app. Enablement uses the same functions as the toolbar, such as `alignScope`; execution goes to App's existing functions through `CommandActions` |
| UI | `components/CommandPalette.tsx` | Keys stop at the box. `Esc` is handled directly (the arbiter yields to input fields), and keys during IME composition are ignored |
| Selection expansion | `components/selectionExpand.ts` | Same variant · same tag · connected nodes (based on scene edges). Visible nodes only |
| Collapse all / expand all | `editorStore.ts` `setAllSessionCollapsed` | Applies session overrides to every node that has children. Returns the number changed and does not recompute when it is 0 |
| Wiring | `App.tsx` | `Mod+K` is in the Mod handler. On close, focus is returned **synchronously** to where it was before opening (because `Edit label` then opens the edit field) |
| Shared notation and tokens | `keys.ts` `displayShortcut`, `tokens.ts` `surface.scrim` | The cheat sheet and the palette use the same shortcut notation |

The decisions and the real-browser checks are in the implementation status note in §6 of [`docs/design/03-ux.md`](docs/design/03-ux.md).

---

GOAL: ACHIEVED (headless-verified) — L0/L1/L2/build + §6 headless scenarios (1·3·4·5 (SVG/HTML)·6) all green. L3 live editor drag E2E is ENVIRONMENT-BLOCKED (RF measurement is constrained by the hidden-tab preview, not a code defect).

## 2027-01-01 — Edges keep apart

The router draws one edge at a time and does not know the others, so unrelated edges ran on top of each other (the "remaining cost" of 2026-12-16). Instead of teaching the search about other edges, a pass after routing and bundling slides segments sideways.

| Piece | Location | Notes |
|---|---|---|
| Separation | `packages/scene/src/separate.ts`, `edges.ts` | 12px lanes, 6px where it is tight. Only edges that lie on or beside another one move, in document order. Design and limits: 04-architecture §1.4 |
| Which paths may move | `RouteOutput.cornerRadius` in `packages/core/src/route-contract.ts` | Set by the router for free orthogonal paths. Waypoint, straight, bezier and bundled paths stay |
| Drawing a polyline | `packages/core/src/polyline.ts` | `roundedOrthogonalPath` and `polylineMidpoint`, moved from routing because scene redraws too |
| Two-way edges are not merged | `edges.ts`, `bundle.ts` | On a trunk, the start box next to the junction kept a stub of a few px with an arrowhead on it, which looked unconnected |
| Regression test | `packages/cli/src/lineOverlap.test.ts` | Every fixture, example and scenario, also with each container collapsed: no overlap outside a trunk, no added run-through or crossing |

The ghost edge of the connect tool is still the router's path alone, so the committed edge can lie a lane beside it.

## 2027-01-01 — Edge labels keep clear

The router puts a label in the middle of its edge and knows nothing else, so labels lay on boxes, on each other and under foreign edges, and a label longer than its edge hid all of it. A pass after the separation of edges moves the labels that have such a defect and leaves the others where they were.

| Piece | Location | Notes |
|---|---|---|
| Placement | `packages/scene/src/labels.ts`, `edges.ts` | On the edge, else beside it, else up to 48px off it. Design, measurements and limits: 04-architecture §1.4 |
| What a label avoids | `nodes.ts` `labelObstacles` | Leaf boxes and the title texts of containers. Title positions follow the header drawing in export `svg.ts` |
| Shared with lint | `packages/scene/src/trunk.ts`, `geometry.ts` | Trunk recognition and rect helpers moved out of `lint.ts`, so that placement and W404/W409 judge alike |
| Text size | `ResolvedModel.fontSize` | `theme.fontSize` or the default. compile had no access to it before |
| Scene bounds | `compile.ts` | Include the labels |
| Regression test | `packages/cli/src/labelPlacement.test.ts` | Every fixture, example and scenario: no W404/W409, clean labels unmoved, labels near their edge and inside the picture |

The exporter draws edge labels at the default text size even when the document sets `theme.fontSize`, while lint and placement use the size of the document. That difference is older than this change.

## 2027-01-01 — The canvas draws leaf text as the export does

The two renderers laid the content of a leaf out on their own: the canvas put the label on the left next to its icon in HTML and cut a long one off with an ellipsis, the export centered it under an icon in the corner and squeezed a long one. The same document looked different in the editor and in the exported picture.

| Piece | Location | Notes |
|---|---|---|
| Shared geometry | `packages/core/src/leafContent.ts` | `leafContent` gives the icon corner and the centered lines (label, sublabel, endpoint), also below the cap of a cylinder. `textOverflows` decides when a line is squeezed |
| Export | `packages/export/src/svg.ts` | Draws from `leafContent`. The SVG bytes did not change |
| Canvas | `packages/react/src/components/LeafContent.tsx`, `LeafNode.tsx` | Draws the same lines in SVG. A squeezed line is shown in full in the tooltip of the box |
| Sizes | `ContainerNode.tsx`, `FloatingEdge.tsx` | Container titles and edge labels use the text size of the export (13px). They were 16px and 10px |

This supersedes the 2026 decision to clip leaf labels on the canvas (backlog #48): a clipped label hid text that the exported picture showed. Container titles are still clipped with an ellipsis on the canvas and squeezed in the export.

## 2027-01-01 — Dark mode of the document: theme plumbing and color conversion

`theme:` reached only half of the pipeline: `resolve` used three of its fields, and nobody passed the rest to a renderer, so a document with `background: "#000000"` got a black `external` box on the default light canvas. The theme now travels on the Scene, and `theme.mode: dark` converts every color of the picture. The rule, the reasons and the measurements are in 04-architecture §1.8.

| Piece | Location | Notes |
|---|---|---|
| Theme on the Scene | `ResolvedModel.theme`, `Scene.theme`, `mergeTheme` in export `util.ts` | Scene colors are final. `opts.theme` still overrides single values, but not `mode` |
| Color rule | `packages/core/src/scheme.ts` | OKLCH, one function per role. Approved as a mockup: `docs/specs/mockup-diagram-theme-dark-v4.html` |
| Text lighter than its fill | `LIGHT_INK` in `scheme.ts` | Added to the approved rule: it stays light. Turned over, white on `#2563eb` had a contrast of 2.29, now 6.75 |
| Conversion | `compile.ts` `inMode` | The last step: geometry, routing and labels do not see it |
| Colors of the renderers | `paletteFor`, `nodeSheen`, `nodeMode`, `edgeLabelColors(line, tag)` | The light values are the literals the renderers already have |
| W411 | `packages/scene/src/lint.ts` | A color dark mode cannot read. Line diagnostics compare styles as written, so they are the same in both modes |
| Icons | `tooling/gen-icons.mjs`, `getIconDataUri(key, mode)` | Light variants of `user` and `anthropic`. The generator now runs with `tsx` |
| Mode override | `withThemeMode(doc, mode)` | For rendering a light document dark, and the reverse, without editing the file |
| Regression test | `packages/cli/src/darkMode.test.ts` | Every fixture, example and scenario, in every view and with each container collapsed: WCAG contrast, and nothing but colors differs from light |

The SVG of a document without `theme:` did not change by a byte. Its standalone HTML did, by the `theme` in the embedded Scene JSON. A document that sets `theme.fontSize` is now exported at that size, labels included, which closes the difference noted under "Edge labels keep clear".

## 2027-01-01 — CLI and MCP: diagnostics an agent can act on

Agents write a diagram, check it and fix it in a loop, and parts of that loop gave them nothing to act on or accepted wrong input silently.

| Piece | Location | Notes |
|---|---|---|
| Unquoted edges | `packages/io/src/unquoted.ts` | YAML reads `- a -> b : k #t` as a mapping and a comment. `validateSource` gives one `E106` with the quoted line and validates the rest as if it had been quoted, so there is no cascade. Used by `validate`, `check`, `export` and the MCP tools. A comment line below an item no longer counts as a lost tag |
| YAML syntax errors | `unquotedEdgeHint` | `- a -> b : k \| x: y` does not parse at all: `E000` now carries the quoted line |
| Label after `:` | `core/validate.ts` | `E203` shows the line rewritten with `\|` |
| Repeated diagnostics | `groupDiagnostics` in `cli/format-diagnostics.ts` | CLI text writes a code once with its count, items and hint. MCP tools return the same groups. `--json` is unchanged |
| Arguments | `cli/src/commands.ts` | One table drives the parser and `--help`. Unknown flags, missing values and a second file are usage errors. `--version`. `-` reads stdin |
| Unknown view | `cli/src/render.ts` | Rejected in `render`, so `export` fails like `check` did. `compile` still falls back to everything, which the editor relies on |
| Write results | `mcp/src/tools.ts` | `diagram_write` and `diagram_patch` run the check of `diagram_render` after writing and return its diagnostics and stats, without the picture. A failing check does not fail the write |
| Tests | `cli/src/usability.test.ts`, `mcp/src/tools.test.ts` | |

Writing `fixtures/platform.arch.yaml` through the tool took a median of 4 ms before and now takes about 40 ms (the layout); the first call of a process also starts the layout engine.

## 2027-01-02 — One npm package: `@anitoy/archflow`

The CLI and the MCP server could only be used from a clone: every workspace package is private, the commands were TypeScript run with `tsx`, and the server read its resources from the repository root. `packages/archflow` is now one publishable package that holds both. Nothing has been published yet.

| Piece | Location | Notes |
|---|---|---|
| Build | `packages/archflow/build.mjs` | esbuild bundles the internal packages into ESM for Node 20. Third-party packages stay in `dependencies`; the build fails when that list and the imports of the bundle differ |
| Commands | `packages/archflow/src/archflow.ts` | `archflow`, `archflow-mcp`, and `archflow mcp` so that `npx -y @anitoy/archflow mcp` registers the server. The dispatch is here because the MCP package depends on the CLI package |
| CLI entry | `packages/cli/src/run.ts` | `runCli`, shared by `cli.ts` (source) and the package. The package adds `mcp` to the help |
| Version and documents | `packages/cli/src/release.ts` | The version is that of `packages/archflow/package.json` in both modes. The three MCP resources are copied to `dist/docs/` |
| Notices | `THIRD_PARTY_NOTICES.md`, `licenses/aws-icons-LICENSE` | The bundle carries the icons. Both are copied in by the build |
| Check | `tooling/verify-pack.mjs` (`npm run verify:pack`) | Packs, installs into a temporary directory and runs the commands and both ways to start the server. SVG output must be byte-identical to the export from source. Needs the network, so it is not part of `verify` |

The editor is not in the package. A change to `AGENTS.md`, `docs/guide/yaml.md` or the schema reaches users of the package with the next release.

### Releasing a new version

1. Set `version` in `packages/archflow/package.json`, then run `npm install` so that `package-lock.json` follows.
2. `npm run verify` and `npm run verify:pack`.
3. `cd packages/archflow && npm publish` (`prepack` builds again, and `publishConfig` makes the scoped package public).

## 2027-01-02 — CI and the rules of `main`

Everything had been run on macOS by hand. `.github/workflows/ci.yml` runs the four checks on Linux, with Node 20 and Node 24, for every push to `main` and every pull request: `verify`, the editor build, `eval:corpus` and `verify:pack`. On GitHub, `main` refuses force pushes and deletion, a pull request merges only when both jobs pass, and a merged branch is deleted.

## 2027-01-02 — README pictures are reproducible

The four first-draft pictures came from two documents that were not in the repository.

| Piece | Location | Notes |
|---|---|---|
| Sources | `docs/assets/readme/shop-first-draft*.arch.yaml` | Next to their pictures, outside the directories the layout benchmark and the tests scan: their lines cross on purpose |
| Script | `tooling/readme-pictures.mjs` (`npm run docs:pictures`) | Writes all twelve pictures. `-- --check` compares them with the committed ones. Meaningful on macOS only, since PNG text depends on the fonts of the machine, so it is not in CI or `verify` |

Run `npm run docs:pictures -- --check` after a change to rendering: a difference means the pictures of the README are stale.

## 2027-01-02 — Line numbers in JSON diagnostics

`check --json` and `validate --json` named a path but no line, and the MCP tools gave a line for validation diagnostics only.

| Piece | Location | Notes |
|---|---|---|
| Mapping | `io/src/lines.ts` | `withLines(source, diagnostics)` adds `line` (1-based, in the source as given, CRLF included). The CLI and the MCP server both use it |
| CLI | `cli/src/run.ts` | Only with `--json`; the text output is unchanged |
| MCP | `mcp/src/tools.ts` | `diagram_render`, `diagram_write`, `diagram_patch` and `diagram_read` (`normalized`) give `line` on every item that resolves, layout diagnostics (W4xx) included |
| Tests | `cli/src/usability.test.ts`, `mcp/src/tools.test.ts` | |

A path that ends in a map key points at the key, so a diagnostic about a whole list points at `edges:`. A field that is not written out (inside an EdgeString, or missing) points at the enclosing item. A YAML syntax error has no path and so no line, except in the write tools, which take it from the parser.

## 2027-01-02 — CLI: light and dark pictures in one export

A README that follows GitHub's theme took two export runs and a hand-written `<picture>` element.

| Piece | Location | Notes |
|---|---|---|
| `export --theme both` | `cli/src/run.ts` | Renders once per mode before writing anything. Each output path gets the light file, and the same path with `-dark` before its last extension the dark one, byte-identical to two runs |
| `<picture>` element | `cli/src/bothThemes.ts` | Printed on stdout with `--png` or `--svg` (PNG preferred). `alt` is `meta.title`, escaped; a space is `%20` in `srcset` |
| Arguments | `cli/src/commands.ts` | `both` is a value of `export` only and needs an output flag (exit 2) |
| Tests | `cli/src/bothThemes.test.ts` | |

## 2027-01-02 — The default view outside the editor

The editor opens a document in its `default: true` view, but `export`, `check --png` and the MCP `diagram_render` ignored the mark and drew everything.

| Piece | Location | Notes |
|---|---|---|
| Picture | `cli/src/render.ts` | Without a view: the default view, or everything if there is none. `all` is always everything. `RenderResult.defaultView` is set when the default was drawn unasked |
| Diagnostics and stats | `cli/src/check.ts` | Of the whole document unless a view is named, since a view can hide or collapse the part with the defect. The second Scene comes from the same layout. `diagram_render` and the write tools share this. What only the default view has wrong is added: see "Defects of the default view" below |
| What the caller is told | `cli/src/run.ts`, `mcp/src/tools.ts` | `export` and `check --png` name the view on stderr, `diagram_render` in `view` and `note` |
| Tests | `tests/defaultView.test.ts`, `cli/src/defaultView.test.ts`, `mcp/src/tools.test.ts` | The first compares the picture of the editor store, `render` and `diagram_render` |

Documents without a default view give the same bytes as before. For the next release note: a document with a default view, exported without `--view`, now gives the picture of that view.

## 2027-01-02 — Development tools: vitest 4 and a single vite

Dependabot listed 16 known vulnerabilities, all in vitest 2 and the vite, esbuild and tinypool it brought along. vitest is 4 now, and vite 6 is listed at the root so that vitest and the editor share it (npm would otherwise add vite 8 for vitest, which needs a newer Node 20). `npm audit` reports none. The time limit of a test is 20 seconds (`vitest.config.ts`): the tests that start CLI processes came close to the default 5 and failed on a busy machine.

## 2027-01-02 — A view's dim opacity, and names on collapsed groups

| Piece | Location | Notes |
|---|---|---|
| `view.dimOpacity` | `scene/src/compile.ts` | It was in the schema and read by nothing. The selected view's value is now on `Scene.theme`, so the exports and the canvas take it without looking at views |
| Collapsed container on the canvas | `react/src/components/ContainerNode.tsx` | It showed only its `+N` badge. It now draws the icon and text of the exported card (`LeafContent`), and takes no pointer events with them |
| Tests | `scene/src/compile.test.ts`, `react/src/containerNode.test.ts` | |

A document without `view.dimOpacity` exports byte for byte as before.

## 2027-01-02 — Defects of the default view, and lines of a rejected patch

Without a named view the picture was the default view, but only defects of the whole document were reported. A rejected `diagram_patch` gave line numbers of a document that was never written.

| Piece | Location | Notes |
|---|---|---|
| Defects of the default view | `cli/src/viewDefects.ts`, `check.ts` | Added after those of the whole document, with `view` on the diagnostic. `stats` stays that of the whole document; `--strict` counts them |
| The same defect | `cli/src/viewDefects.ts` | W402, W403, W404, W407, W409, W410: the same two things, a line being its source edges. W405, W406, W408, W411: the same place in the document. Others: place and message. The pairs come from `lintScene` on a Scene reduced to two things, since messages shorten their lists |
| Output | `cli/src/format-diagnostics.ts`, `mcp/src/tools.ts` | Text: `[in view <id>]`. `--json`: `view`. MCP: groups of their own with `view`, explained in `note` or `notes` |
| Rejected patch | `mcp/src/tools.ts` | `patchedText`, the text of the line, instead of `line`; `notes` says which document it is from. `diagram_write` keeps `line` |
| Tests | `cli/src/viewDefects.test.ts`, `cli/src/defaultView.test.ts`, `mcp/src/tools.test.ts` | |

A document without a default view, or whose default view adds no defect, gives the same bytes as before. A W403 with `view` counts every crossing of that view, also those the whole document has.

Cost, only for a document with a default view: 0.1 s more on random graphs of 100 edges (0.6 s), 2.4 s more with 200 (3.4 s) and 6.7 s more with 300 (13 s), where routing is already the slow part.

> [!note] Remaining
> `check --view <id>` reports W405 for a line merged from edges that all have labels. The line shows `×N`, so there is nothing to fix.

## 2027-01-02 — The editor on GitHub Pages, and saving the example

The editor is public at <https://jeongmin.github.io/archflow/>. It is a static page: documents stay in the browser and on the disk of the person, and it makes no request after loading.

| Piece | Location | Notes |
|---|---|---|
| Publishing | `.github/workflows/ci.yml` (`deploy-editor`) | Every push to `main` that passes both `Verify` jobs |
| Relative paths | `apps/studio/vite.config.ts` | `base: "./"`, as 04 §8 says; it was missing |
| `licenses.txt` | `apps/studio/licenses.ts` | The licenses of every package in the build, and the icon notices. A package without a license file stops the build |
| Saving the example | `apps/studio/src/draftFilePort.ts` | It only wrote to memory, said "Saved" and dropped the warning on closing the tab, so the work was lost. The first save now asks for a file, which is watched from then on; cancelling leaves it unsaved. Without the File System Access API a save downloads a copy. Autosave waits for that first save |
| Failed saves | `App.tsx` (`handleSave`) | Shown as a notice; before, the error was dropped |
| elkjs | `apps/studio/package.json` | The editor did not list it and got 0.9.3 of `spikes/elk`, while the CLI had 0.12. All use 0.12.2 now, the version the npm package installs. The coordinates of every example and fixture are the same in all three |

> [!note] Remaining
> The editor needs the screen of a computer: on a phone the inspector is cut off.

## 2027-01-02 — Dense pictures: one owner per label, a legend, decisions

In dense pictures a reader could give a label to the wrong line, had to guess what a dashed line stands for, and could not tell a question from a step.

- **Every line label has one owner.** A line joins a bundle only if its label has a free place before the junction (`scene/bundle.ts`). Labels avoid places where they could belong to another line; placement and lint share the rules (`scene/ownership.ts`). Lines slide off container titles (`scene/separate.ts`) and off labels that have no other place (`scene/room.ts`). `check` reports labels on titles (W404), lines through titles (W409) and labels that can be read as another line's (W412). Boxes never move for it, and a picture without such a defect is drawn as before.
- **Legend of line kinds.** compile places it under the picture (`Scene.legend`), and SVG, PNG, HTML and the canvas draw the same entries. It is shown when the visible lines differ by kind; the top-level `legend: true|false` forces it. Every document of this repository gets one, so the pictures in the README are 35px taller.
- **Decisions.** `shape: diamond` and the built-in variant `decision` (196x112) draw a question in a flow. Outline and text placement come from core for both renderers; a label takes two lines, and the diamond widens up to 320px. Lines meet it at its four corners: `scene/corners.ts` chooses them for all lines of a diamond before routing, so up to three answers stay apart from each other and from the incoming line. ELK lines the next box up with the corner. The palette has a Decision entry.

> [!note] Remaining
> - Moving a line adds no bend and finds no other way around a box, so a title as wide as the way in stays crossed.
> - Widths of legend labels are estimated, and the legend does not list a `style` set on a single line.
> - More than three answers share a corner, which `check` reports as W410. Choosing corners is slow in large flows: 100 random nodes with 33 decisions compile in about 1.9s.
