# archflow design review: verdicts on unimplementable / missing / underdesigned items

Overall: each of the 6 documents is high quality, but **6 documents written by different agents define the contract of the same product in 4 to 5 versions.** If parallel implementation started as things are, the WPs would implement different schemas, types and module structures. This contract split is a bigger blocker than any individual defect.

---

## 1. [Critical] Contract conflicts between documents: implementation cannot start

| # | Item | schema | boxmodel | arch | ai | export/ux |
|---|------|--------|----------|------|----|-----------|
| C1 | Version key | `version: 1` | — | `version: 1` | **`archflow: 1`** | — |
| C2 | Extension | `*.arch.yaml` | — | **`*.af.yaml`** | `*.arch.yaml` | `*.af.yaml` |
| C3 | id pattern | `^[A-Za-z][A-Za-z0-9_-]{0,63}$` kebab recommended | `^[a-z0-9][a-z0-9_-]*$` | `^[a-z][a-z0-9_-]*$` | **`^[a-z][a-z0-9_]*$` (no hyphens, snake)** | samples use `auth_portal` snake |
| C4 | Child coordinate origin | **parent border-box top left (ignores padding)** | **parent content-box (excludes header+padding)** | undefined | — | — |
| C5 | Where `collapsed` is stored | doc node field | **removed from doc, view/session only** | doc field | open (§9) | ux: session+optional doc |
| C6 | Ancestor↔descendant edges | W306 warning | **forbidden as lint error** | AF015 warning | AF1202 warning | — |
| C7 | `extent:'parent'` | — | **forbidden (all of §1 is the rationale)** | **§0 "adopted, verified"** | — | — |
| C8 | Coordinate rounding | integer | — | **0.01 units** | integer snap | SVG 2 decimals |
| C9 | Save model | — | I13 commit on dragStop | **500ms debounced autosave on every dispatch** | write back only on explicit action | **ux: explicit Mod+S + dirty conflict flow** |
| C10 | History representation | — | Command | DocPatchOp inverse | — | **ux: JSONPatch[]** |
| C11 | Conflict merge policy | last-writer-wins, pick one side | — | **automatic op rebase reapply** | "Merge positions only" dialog | ux: pick one+diff view |
| C12 | View schema | `match/others/focus/dimOpacity/expand` | `filter/collapsed/hidden/focus` | `include/mode/focus/collapse` | flat `tags/kinds` | — |
| C13 | Intermediate representation (IR) | NormalizedModel | compile→absolute rect | **ResolvedModel+RenderFrame** | NormalDoc+LayoutedDoc | **Scene IR** |
| C14 | Package structure | — | 5-stage pipeline | **8-package monorepo+WP0–8** | **5 packages+T0–T3** | **single src layers+W1–W8** |
| C15 | header enum | `inside\|outside` | `inside\|border\|outside` | **`top\|bottom\|overlay`** | — | — |
| C16 | Document feature coverage | defaults/theme/icons/free meta extension/badge objects | — | **none of them in ArchDoc**: cannot express a schema document | no defaults, `meta.direction` | — |

**Why it is critical**: arch §6, export §2 and ai §9 each declare a different work breakdown (WP/W/T) as the "parallel implementation brief". An implementing agent that receives all 6 documents cannot decide which types.ts is the source of truth, and items such as C4 (coordinate origin), C5 (collapsed) and C7 (extent) are conflicts where **the very meaning of the saved file differs**, so they cannot be reconciled later.

**Proposed fix**: force one "contract consolidation pass" before WP0, ahead of any implementation. ① Promote the schema document to the single SoT for the document format and patch C1–C6, C8 and C15 into the other 5 documents on the schema basis (except that for C4 boxmodel's content-box proposal is technically superior: fix schema. Adopt the boxmodel proposal for C5 (remove from doc), adopt it for C7 and fix the arch §0 table). ② Unify the IR into two layers, export's Scene IR + arch's ResolvedModel, and retire the other names. ③ Take arch §1 as the source of truth for package structure and map export's layers into it. ④ Produce the consolidated result as a single `CONTRACT.md` + `types.ts` + JSON Schema: only this is input for implementing agents.

---

## 2. [Critical] Items where the spec itself cannot be implemented

### 2.1 The edge string DSL is not a string in YAML
- **Problem**: `- user -> cdn : http` is parsed by YAML not as a string but as a **single-key map** `{"user -> cdn": "http"}` (`: ` = key separator). Worse, the `#bedrock` in `- svcs -> apigw : call #bedrock` is **lost at the parser stage as a YAML comment**: the tag silently disappears. The schema §11 examples and the ai §1.2 example all have this form.
- **Why**: the discrimination pre-pass of schema §8.1 (`typeof === "string"`) and the rule in §10 "preserved as a string in the file" collapse from their premise. ai §7.1's "distinguished by YAML type, so there is no ambiguity" is false on its own example. Only `a -> b` without a kind is a string, and with a kind it is a map: the types mix.
- **Proposed fix**: (a) redefine the DSL as **quotes required**, `- "user -> cdn : http #tag"`, have `archflow fmt` normalize unquoted forms by quoting them automatically + give a dedicated error when an unquoted form is detected (E10x "quotes required: #tag is read as a comment"). (b) Or formalize the single-key map syntax, but in that case a `#tag` on the value side is also lost as a comment, so replace the tag syntax with `+tag`. (a) is recommended: the parser's discrimination becomes a real `typeof string`. Fix all the example YAML.

### 2.2 "atomic write = tmp file + rename" does not exist in FSAA
- **Problem**: the tmp+rename that schema §10.2 prescribes cannot be implemented because the File System Access API has no atomic rename/move API (`move()` within the same directory needs a directory handle and is non-standard).
- **Why**: FSAA's `createWritable()` already writes to a swap file internally and replaces atomically on `close()`, so a separate tmp is unnecessary and impossible.
- **Proposed fix**: replace the spec with "`createWritable()` → write → `close()` (Chromium guarantees atomic replacement)". But state that this path also guarantees no partial write on a crash before close.

### 2.3 Icon paths relative to the document file (`base: "./icons"`) cannot be loaded with FSAA
- **Problem**: schema §6.3 resolves icons from a directory relative to the document file, but `showOpenFilePicker` gives **only a file handle**: there is neither permission nor path information to access the sibling directory `./icons/`. The whole autoById (`{base}/{id}.svg`) lookup cannot run in a static SPA.
- **Why**: arch and export also collide head on with schema by assuming icon packs bundled with the app (`aws/rds` registry keys).
- **Proposed fix**: v1 = app-bundled packs + in-document inline only (`icons.inline`, export §7.5). Introduce the file-relative `base` together with the workflow of opening a folder with `showDirectoryPicker` (Phase 2). Remove the file path branches of ①, ③ and ④ from the schema §6.3 resolution order, or state the condition "only when a directory handle is held".

### 2.4 The FSAA scenarios in Playwright E2E cannot be automated
- **Problem**: arch §5 E2E 1–4 and 8 ("open file → save → reopen", "detect external process edit") have to go through the real FSAA file picker, but **there is no Chromium flag or CDP command that auto-approves a file picker.** The mention of "launch flag + temporary directory" refers to a feature that does not exist.
- **Why**: the picker is browser chrome level UI, outside page scripts and CDP.
- **Proposed fix**: abstract the file layer into a `FilePort` interface (open/save/watch), and in E2E **inject an OPFS (Origin Private File System) implementation or an in-memory fake** to verify the watch, conflict and reload logic (external edits are written directly into the OPFS file through a test hook). Demote the real FSAA path to a manual smoke checklist and exclude it from the E2E DoD. This is also consistent with the "FSAA is an in-memory fake" wording (studio unit tests) in the arch §5 table.

### 2.5 The schema §9 versioning policy contradicts itself
- **Problem**: the paragraph "adding an optional field = no bump, older apps should downgrade to W … but no list is maintained → the old app emits E102" says both sides without a conclusion. `additionalProperties: false` (§8.1) and the policy "added fields are always optional" cannot coexist.
- **Proposed fix**: restate as a single rule: "unknown keys are a **warning** by default (W102), an error only under `--strict`/CI. Typo detection is promoted to error when the did-you-mean distance is ≤2." That gives both forward compatibility and typo protection.

---

## 3. Missing core features (against the 4 requirement axes)

### 3.1 Half of the UI edit → document change mapping is missing [human UI editing]
- **Problem**: the schema §10.1 table only covers drag/resize/create/delete/edge/collapse. There are no doc write rules for what ux requires: **inspector field edits (label, variant, tags, badges), id rename (+bulk update of edge and view references, ux §1.5), group/ungroup (Mod+G: reparent N children+re-base coordinates), free↔row conversion (bulk delete/materialize position), reparenting by dragging in the outline**. In particular, id rename has no corresponding op in arch `DocPatchOp` (node.set is a single field with no reference propagation).
- **Why**: without these, half of the UI "cannot be expressed as a command" and gets implemented ad hoc outside the undo/roundtrip contract.
- **Proposed fix**: add to `DocPatchOp` the composite ops `node.rename {id, newId}` (including reference rewrite, automatic inverse) and `node.wrap {ids, container}` / `node.unwrap {id}`. Extend the schema §10.1 table to every operation in ux §1.5, §4.2 and §4.3, each row including "scope of AST change".

### 3.2 waypoint: full feature in UX, not implemented in the engine [human UI editing]
- **Problem**: ux §8.3 designs ghost handles, orthogonal constraints and automatic merging, yet arch EdgeDef says "route.waypoints: **v1: stored and passed through only, computation not supported**" and the `routeOne(edge, source, target)` signature has no waypoints argument.
- **Proposed fix**: state the choice between two options: (a) demote waypoint, UX included, to Phase 2 for v1 (recommended: schema also admits it is a "finishing feature"), (b) if included in v1, add `waypoints?: Point[]` to `routeOne` + specify the "only the end segments follow" rule as routing golden test cases.

### 3.3 No browser support policy
- **Problem**: FSAA, OffscreenCanvas and ClipboardItem are assumed, but no document has a Firefox/Safari fallback or a "Chromium only" declaration.
- **Proposed fix**: state v1 = "Chromium only" (acceptable since it starts as an internal tool) + a notice screen when an unsupported browser is detected. The minimal fallback (open with `<input type=file>` + save by download, no watching) is already unnecessary for the viewer (standalone HTML), so it concerns studio only.

### 3.4 Overflow policy of fixed-size containers undefined
- **Problem**: in boxmodel `sizeMode: fixed`, it is undecided whether a children bbox that exceeds the fixed size is clipped, allowed to overflow, or bounded by a resize minimum: both renderer and export would decide arbitrarily at implementation time.
- **Proposed fix**: unify on "allow overflow + lint warning (W3xx)" (automatic clipping loses information on export). Resize handle minimum = children bbox.

### 3.5 Undo after an external reload → agent changes silently lost on save
- **Problem**: ux §2.3 says "a reload = 1 history entry, undoable", but after undo the app state is older than the disk. If arch's 500ms autosave (C9) then runs, it **silently overwrites what the agent just wrote.**
- **Proposed fix**: on undoing a reload, force syncStore into the dirty-conflict state so that the next save shows a warning modal (reuse the ux §2.3 banner). Autosave stops while in conflict.

---

## 4. Performance traps

### 4.1 The ELK budget <120ms (500 nodes/800 edges) is baseless optimism
- **Problem**: 500-node ELK layered with a hierarchical graph + `considerModelOrder` + crossing minimization commonly takes hundreds of ms to several seconds. 120ms including the worker round trip and serialization is a number with no measurement.
- **Why**: if this budget breaks, the whole "file reload <300ms" breaks in a chain, and the core experience of agent collaboration (edit → reflected immediately) dies.
- **Proposed fix**: ① in WP0, spike-measure elkjs with a 500-node fixture and reset the budget. ② Put mitigations into the contract: after coordinates are baked, default to the `computeLayoutSync` path (already exists) and run ELK scoped to "subtrees without coordinates" only (no global rearrangement: promote the per-container execution rule of schema §3.3 to the layout package contract). ③ Specify the spinner+keep-last-good UX for over 300ms.

### 4.2 The drag frame strategies of two documents are opposites
- **Problem**: export §1.3 says "**recompile everything on every frame** during a drag, target <5ms for 500 nodes", arch §7 says "recompute only 3 to 5 edges with an incremental routing cache". A full recompile includes text placement (thousands of measure calls), so 5ms is impossible.
- **Proposed fix**: unify on the incremental path: specify compile as dirty-subtree recomputation (the moved node's ancestor chain bbox + attached edges only). Delete the "<5ms full recompile" wording in the export document. Since sizing is a post-order pure function (boxmodel I4), subtree memoization follows naturally: put it in the contract as the signature `compile(doc, view, {dirty?: NodeId[]})`.

### 4.3 A pipeline that reparses the whole text on every dispatch
- **Problem**: in arch §3.2, after applying ops, `sourceStore.commit(text)` → docStore reruns **the full parse→validate→resolve**. Even updating one coordinate is O(whole document), spending the 300ms budget on every drag commit.
- **Proposed fix**: on the dispatch path, adopt the model from `applyOps` as is (already computed), skip reparsing and incrementally update only the source map from the `applyToSource` result. Reparse only for (a) direct typing in the source panel, (b) external reload, (c) a consistency check every N times (development builds). This makes the equivalence test of the double implementation in §7.4 even more essential.

### 4.4 `onlyRenderVisibleElements` can backfire on large scenes
- **Problem**: this RF option causes visibility recomputation + node mount/unmount on every pan/zoom, and there are known cases where with 500 nodes + complex custom nodes it causes frame drops and mount thrashing instead.
- **Proposed fix**: do not enable it unconditionally; put it behind the WP8 profiling gate and also name the alternative (simplified rendering of node content by zoom level, LOD) as a candidate.

---

## 5. React Flow constraints

### 5.1 The arch document adopts `extent:'parent'`, which boxmodel forbids (C7 re-emphasized)
- **Problem**: arch §0 adopts, as "verified in the prototype", the approach that boxmodel §1 refuted with 4 attack scenarios. The prototype was a half verification with groups at `selectable:false`.
- **Proposed fix**: replace the arch §0 table with the boxmodel conclusion (free drag + reparent at drop time, extent/expandParent forbidden). Include the boxmodel F1–F8 table as is in the DoD of the rf-adapter of `@archflow/react`.

### 5.2 "Container body pointer-events:none" conflicts with the RF node wrapper structure
- **Problem**: boxmodel §5 requires clicks to pass through the content area, but in RF a `.react-flow__node` wrapper div per node owns the events (selection, drag start). Even with `pointer-events:none` on an inner div, hitting the wrapper selects the container, and putting none on the whole wrapper also kills header clicks and `dragHandle`.
- **Why**: whether the combination "wrapper none + auto only on header/border children" works with RF's selection logic (wrapper mousedown) depends on the RF version and has never been verified.
- **Proposed fix**: list it in WP0 as a **spike task**: (a) verify the combination of wrapper `pointer-events:none` + header `auto` + `dragHandle:'.grp-header'`, (b) if it fails, fall back: draw the container not as an RF node but as a **background SVG layer** (non-interactive), with only the header as a thin RF node. Fix the result in the rf-adapter contract.

### 5.3 The path for edges to follow during a drag is unspecified
- **Problem**: "edges subscribe to the compiled rect store, not RF measured" (boxmodel I6), but during a drag nodes move in RF temporary state (arch §3.2 "no dispatch during a drag"). The store has the old coordinates → **edges do not follow the node during a drag.** arch F4's "update a render-only temporary bbox" recognized this contradiction, but no contract has the update path (who, at what interval, through which API).
- **Proposed fix**: specify in the rf-adapter contract the incremental calls from `onNodeDrag` → the rect in the geometry store + the ancestor bbox chain + `routingCache.update` (attached edges only). This must be the same function as the dirty-subtree compile of §4.2 (no separate code path, or the picture during the drag and after the drop will differ).

### 5.4 Split on whether to use parentId
- **Problem**: boxmodel/export say "compile owns absolute rects, RF is a renderer", while keeping arch/react's `SceneNode.parentId` → RF parentId mapping (F1 topological sort). Using parentId makes RF move children automatically when a parent is dragged (diverging from the store); not using it removes the F1 and F2 traps entirely, but then the adapter must implement children following during a parent drag itself.
- **Proposed fix**: **no parentId + absolute coordinates for all nodes** is recommended (consistent with the geometry ownership principle, removes the F1/F2 traps). Parent drag = the adapter applies a delta to the subtree. Nail the decision into CONTRACT.md.

---

## 6. Feasibility of file watching

Overall verdict: **feasible, limited to Chromium**, but the details are scattered and 3 documents give different values and policies.

### 6.1 Mismatched polling interval and policy
- **Problem**: ai=700ms (configurable 300–2000ms), arch=700ms, ux=1.5s. It looks minor, but the perceived delay of "agent edit → reflected" = polling + 250ms debounce + parse/layout, up to ~2s at worst. That is at odds with the onboarding wording ("reflected immediately").
- **Proposed fix**: unify on 700ms + include the `FileSystemObserver` feature detection (already designed) in v1. Change the expectation wording in the UX document to "within 1–2s".

### 6.2 mtime alone can miss changes
- **Problem**: with the mtime resolution of some file systems (1s+), the second of 2 writes within the same second leaves mtime unchanged → if polling compares only mtime, it is never detected.
- **Proposed fix**: when polling, compare `lastModified` **and `file.size`** together, and once every N times (for example 10) always compare a content hash. Files are tens of KB, so the cost is negligible.

### 6.3 "Show validation errors immediately" conflicts with multi-step agent edits
- **Problem**: ai §2.3 gives only syntax errors a 600ms grace, and **validation errors (broken references) are overlaid immediately**. But if an agent splits "add node → add edge" into 2 saves, the intermediate state is a file that "looks finished": syntactically valid but with a broken reference, and the overlay flickers every time.
- **Proposed fix**: give validation errors a short grace too (300ms, reset on new input). Keeping the last-good render stays the same.

### 6.4 Deciding what the 3 conflict merge policies (C11) actually are
- **Proposed fix**: v1 = ux's pick one side + guaranteed undo (the simplest, and the division of labor "the app does only coordinates/the agent only structure" already avoids real conflicts). arch's op rebase has many failure modes (vanished targets, order dependence), so it goes to Phase 2. Accept ai's "Merge positions only" (disk structure + reapplied UI coordinates) as the 3rd button of the pick-one dialog: its implementation is a single reapplication of `applyPositions`, so it is cheap.

---

## 7. Untestable or fragile designs

### 7.1 The ±1px contract of the font metrics table is overconfident
- **Problem**: the "error within ±1px of canvas measurement" of export §9.3 breaks on long Latin/mixed labels because of kerning and accumulated sub-pixel advances. Risk of this contract test becoming permanently flaky.
- **Proposed fix**: make the error contract **proportional to string width (the larger of ±0.5% or ±1px)** rather than absolute. And copy the arch §4 rule into the export document too, so the editor must also use the metrics table on the layout path (canvas measure is for diagnostics), otherwise the parity test of §9.4 fails from measure differences.

### 7.2 The SVG `embedFont: none` default contradicts the claim "renders anywhere in Office"
- **Problem**: if the receiving environment lacks Pretendard, it falls back to Malgun Gothic etc. → the wrapping, ellipsis and box widths that compile fixed with Pretendard metrics go off, causing **text overflow in external viewers**. The key selling point of option A+ (external compatibility) breaks under the default settings.
- **Proposed fix**: (a) promote subset embedding (woff2-subset) from Phase 2 to v1, or (b) make the v1 default `woff2-full` (+size warning) and demote `none` to an option "only for environments with the same font installed". At minimum, state the fallback risk in the export dialog.

### 7.3 No equivalence test for the double implementation applyOps (model) ↔ applyToSource (AST)
- **Problem**: the same semantics is implemented twice (model patch, minimal AST edit), but the contract tests lack "both produce the same document": io only checks roundtrip, core only checks inverse. With an optimization that skips reparsing as in §4.3, divergence accumulates silently.
- **Proposed fix**: add a property test to the io DoD: for an arbitrary doc + arbitrary ops, `parse(toText(applyToSource(h, ops))).json ≡ applyOps(doc, ops).doc` (fast-check, all 9 kinds of ops).

### 7.4 ELK determinism options exist in 3 versions across 3 documents
- **Problem**: schema (§3.3 interactive pinned), arch §4 (randomSeed=1, forceNodeModelOrder…) and ai §5.1 (semiInteractive, BRANDES_KOEPF…) declare different option sets as "fixed constants". In particular, for partial pinning schema says "ELK interactive will keep them fixed", while ai assumes exactly the opposite level of trust: "ELK only respects hints, so **forcibly overwrite the result with the original coordinates + AABB push-apart post-processing**" (ai is right: ELK does not guarantee pins).
- **Proposed fix**: keep the option constants in one place, the layout package code, + `layoutFingerprint`, and have the documents only reference them. Take ai §5.2 (overwrite+post-processing) as the source of truth for partial pin semantics and fix schema §3.3. The push-apart post-processing itself must be deterministic too (it is order dependent), so state processing order = document order.

### 7.5 Leftovers of unfinished drafts in the documents
- **Problem**: ux §4.4 has "…move 16px... no, simplify: arrows 1px / Shift+arrows 10px": the thought process from writing is still in the spec. Also, ux's clipboard shortcut `Ctrl+Shift+C` (export §4.5) is **Chromium's inspect element shortcut, which a web app cannot intercept.**
- **Proposed fix**: tidy ux §4.4 into a settled sentence (1px/10px). Change the clipboard shortcut to something outside browser reservations, such as `Mod+Alt+C`, and add avoiding browser-reserved shortcuts (Ctrl+W, Ctrl+T, Ctrl+Shift+C etc.) as a design rule of the shortcut table.

### 7.6 measure is missing from the standalone HTML viewer bundle
- **Problem**: the export §4.3 viewer runtime composition says "core/layout (**collapse only**)", but collapse needs container size recomputation → sizing pass → **measure (font metrics table)**. The metrics JSON is not in the size budget table.
- **Proposed fix**: state the sizing pass + metrics table (~a few KB, small under the single Hangul width assumption) in the viewer bundle composition and add a row to the budget table. Or include in the Document JSON the sizes on collapse as "collapsed rects precomputed at export time", removing layout from the viewer altogether (simpler, recommended).

---

## 8. Recommended order of actions

1. **Contract consolidation pass** (§1): resolve the 16 conflicts across the 6 documents and produce a single CONTRACT.md + types.ts + JSON Schema. No WP may start without it.
2. **Fix 5 spec defects** (§2): 2.1, the edge DSL, is a problem of the file format itself, so it comes first.
3. **3 spikes**: ELK 500-node measurement (4.1), RF container hit model (5.2), FilePort/OPFS test harness (2.4), with results reflected in the contract.
4. Re-settle feature scope: decide explicitly the v1/Phase 2 boundaries for waypoint (3.2), the font embedding default (7.2) and the merge policy (6.4).
5. Then start parallel implementation with the arch §6 WP breakdown.
