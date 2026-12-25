---
tags:
  - project/archflow
  - category/spec
  - category/architecture
  - feature/diagram-editor
created: 2026-07-24
updated: 2026-07-24
status: approved-for-implementation
type: design-master
summary: archflow (diagram editor) design master. Index of the design documents for 6 areas + the binding contract consolidation decision table for 46 cross-critique findings (R1~R40) + confirmed v1 scope + starting order
---

# archflow design master (CONTRACT)

> **Document precedence rule**: when the decision table (R#) in this document conflicts with design documents `01`~`06`, **this document always wins.**
> The 6 design documents were written in parallel by different agents, so there were contract conflicts (§review), and all of them are resolved here.
> Implementation agents read from [01-schema](01-schema.md), but must be thoroughly familiar with this decision table before starting.

## 0. The product in one line

**"Lay out like draw.io, manage like code."**
YAML is the source of truth → a local web app (editor) renders and edits it → people author through the UI and AI agents by editing files → export to SVG/PNG/standalone HTML.

### Confirmed product decisions (user interview)
| Axis | Decision |
|----|------|
| AI integration | **File editing workflow** (agent edits YAML → app watches the file and reloads). MCP and built-in prompts are Phase 2 |
| Source format | **YAML as source of truth + JSON compatible** (JSON Schema validation, comment-preserving roundtrip) |
| Runtime form | **Local web app** (static SPA + File System Access API). Declared **Chromium only for v1** (R33) |
| v1 layout | free + alignment tools + row/column/grid + **global ELK auto layout** |

## 1. Document map

| Document | Content | Consumers at implementation |
|------|------|--------------|
| [01-schema.md](01-schema.md) | Full specification of the YAML source-of-truth schema (field tables, validation, roundtrip, 2 examples) | core, io, CLI |
| [02-boxmodel.md](02-boxmodel.md) | Attack review of the recursive box model → final specification + invariants I1~I13 | core, layout, react |
| [03-ux.md](03-ux.md) | All editor UX (panels, selection, alignment, complexity management, shortcuts, mockup brief) | studio |
| [04-architecture.md](04-architecture.md) | 8-package monorepo, public API, 3 state layers, WP breakdown, tests | All |
| [05-ai-bridge.md](05-ai-bridge.md) | File watching, validate CLI, agent contract (AGENTS.md), determinism | io, CLI, studio |
| [06-export.md](06-export.md) | Scene render pipeline, SVG/PNG/standalone HTML, themes, icon packs | scene, export |
| 07·08-critique | Original cross critiques (basis for the decision table in this document) | Reference |
| [09-verification.md](09-verification.md) | **Verification contract**: L0~L5 gates, package DoD, 12 E2E tests, performance, **GOAL acceptance scenarios** | All (completion judgment) |

## 2. Contract consolidation decision table — R1~R40 (binding)

> Basis: 30 findings from [07-critique-consistency](07-critique-consistency.md) + [08-critique-feasibility](08-critique-feasibility.md).
> Each decision **replaces** the description in the corresponding design document.

### A. File format contract
| # | Item | Decision |
|---|------|------|
| R1 | Extension | `*.arch.yaml` (JSON is `*.arch.json`) |
| R2 | Version key | Top-level `version: 1` (`archflow: 1` in the ai document is dropped) |
| R3 | ID pattern | `^[a-z][a-z0-9_-]*$` (max 64 characters, kebab-case recommended). Replaces the patterns in all 4 documents |
| R4 | EdgeString DSL | **Quotes required** `- "a -> b : kind #tag"`. Arrows are `->` `<->` `--` (schema §4.2). Dedicated error when unquoted input is detected ("`#tag` is lost as a YAML comment"), `archflow fmt` auto-quotes. The bidirectional normalization field follows schema (`arrowStart`) |
| R5 | Built-in kind | `default` kind is built in → edge `kind` can be omitted (keeps the 5-line minimal document principle). "Omitting kind = error" (ai) is dropped |
| R6 | Field names | `sublabel` (`sub` dropped), ELK direction is `defaults.layout.direction` (`meta.direction` dropped) |
| R7 | Icon resolution | Only **pack registry** (`aws/rds` keys, app bundle) + document inline (`icons.inline`) in v1. Document-relative `base` paths are **Phase 2** due to FSAA constraints (together with the showDirectoryPicker workflow). Redefines schema §6.3 |
| R8 | Unknown keys | Default **warning** (W102) + promoted to error if the did-you-mean distance is ≤2. Error under `--strict`/CI. Blanket `additionalProperties:false` is dropped (resolves the self-contradiction in schema §9) |
| R9 | Version policy | Adding an optional field = no version bump (old apps pass with W102). Only breaking changes increase `version` + get a migrator |

### B. Coordinate system and box model
| # | Item | Decision |
|---|------|------|
| R10 | Child position origin | **Parent content box** (origin excluding header and padding, boxmodel §8). Replaces the border-box description in schema §2. Structural fix for header overlap |
| R11 | `position` on a child of an auto container | **Warning (W303) + ignored** (lenient to agents). Relaxes boxmodel's "forbidden by schema" |
| R12 | Ancestor↔descendant edges | **error** (routing intersections are undefined in a containment relationship: adopts boxmodel I9). W306/AF015/AF1202 are all unified as error |
| R13 | Node `z` | Kept but **only as a tiebreaker among siblings at the same depth**. The global zIndex is owned by the adapter formula (boxmodel §5) |
| R14 | `header.place` enum | `inside \| outside` (schema). arch's `top\|bottom\|overlay` is dropped |
| R15 | collapsed card | **160×84** + `+N` badge + merged edge `×n` badge (unified on the ux values) |
| R16 | fixed container overflow | **Overflow allowed + warning (W3xx)**. No automatic clip. Resize lower bound = children bbox |
| R17 | Position rounding | **Integers** when written to the document (schema, ai). Decimals allowed in Scene/SVG internal calculations |

### C. View and state model
| # | Item | Decision |
|---|------|------|
| R18 | View schema | **schema §5 is canonical** (`match`/`others`/`dimOpacity`/`expand`…). arch `include/mode`, boxmodel `filter` and ai inline notation are dropped |
| R19 | Separating the focus term | The emphasis field of a doc view = **`focus: "normal" \| "highlight"`** (§5.1). **Session N-hop focus mode is not saved in doc** (ux §5.3): this rule is the substance of R19. For export, computed nodeIds are passed via the `scope` parameter |
| R20 | Storing `collapsed` | ux compromise confirmed: **document = default** (keep the `collapsed` field), **session = override**, written to the doc view only on an explicit "Save to view" action |
| R21 | `id: all` | Reserved (implicit full view). Error if defined in a document. Fix the ai example |
| R22 | dim/hide precedence | A view's `others` = document default, global top bar toggle = **session override (not dirty)** |

### D. Edge editing and interaction
| # | Item | Decision |
|---|------|------|
| R23 | ~~**waypoints excluded from v1**~~ → **reversed to included in v1** | Original decision: both UX (§8.3) and engine demoted to Phase 2, `waypoints` a reserved field (parsed and preserved only). **Reversed 2026-07-25**: the engine (orthogonal/straight routing through waypoints) and editing UI (ghost handles, 8px snap, 12px auto-merge) are both implemented. Basis, scope and unimplemented remainder (W308 diagnostic) in [[0002-waypoint-editing-in-v1]] |
| R24 | Double-click | **Enter context** (ux). The collapse toggle is the chevron button/`Mod+.`/Alt+double-click (amends boxmodel §5-3) |
| R25 | Alt key reassignment | Alt+drag = **duplicate** (reserved, not implemented), **holding `Mod` (while dragging) = disable snap + suppress reparent**. The clipboard copy shortcut is `Mod+Alt+C` (Ctrl+Shift+C is reserved by the browser: add the avoidance rule to the shortcut table) |
| R26 | Edge contract | Align arch `EdgeDef` with schema §4.1 (including `fromSide/toSide/routing/style`). EdgeId auto-derivation = **`{from}->{to}~{n}`** |

### E. Architecture, IR, packages
| # | Item | Decision |
|---|------|------|
| R27 | Single IR lineage | 3 stages: **`ResolvedModel` (core) → `LayoutResult` (layout) → `Scene` (scene)**. The names NormalizedModel/RenderFrame/NormalDoc/LayoutedDoc are dropped. Scene = render input with all styles and text wrapping fixed, **shared** by the editor (RF) and export |
| R28 | Package structure | The 8 packages of arch §1 are canonical + **new `@archflow/scene`** (compile: ResolvedModel+LayoutResult+ViewState→Scene). export's single tree and ai's 5 packages are dropped. Use the arch §6 WP breakdown updated to this structure |
| R29 | routing dependency | **Allow the dependency** on `getSmoothStepPath` from `@xyflow/system` (path identical to RF character for character: keeps export D2). Add the exception to the arch dependency table |
| R30 | standalone HTML | **Embed the Document JSON** (no YAML parser included, the export proposal) + include the original YAML for re-extraction in `<script type="text/plain">`. collapsed rects are **precomputed at export time and bundled** → layout code removed from the viewer (keeps the bundle budget) |
| R31 | Save model | **Auto-save off by default, explicit `Mod+S` save** (ux). arch's 500ms auto-save goes behind a settings gate. The dragStop commit goes to the model only (not disk) |
| R32 | Conflict merge | v1 = **either/or** (disk version / my changes) + a third button **"Merge positions only"** (disk structure + UI positions reapplied). arch's op rebase is Phase 2. **After reload-undo, move to the conflict state and stop auto-save** (prevents losing agent changes without warning) |
| R33 | Browser support | State **Chromium only for v1** + a notice screen for unsupported browsers. The standalone viewer works in all browsers |
| R34 | Diagnostic contract | A single code catalog (unified into the E/W scheme of schema §8.3, AF□ dropped). `path` = **JSON Pointer array**. CLI exit: **errors=1, strict warnings=2** |
| R35 | History | A single representation, `DocPatchOp` (with inverse, arch). **Add the ops `node.rename{id,newId}` (rewrites all references + inverse), `node.wrap{ids,container}` and `node.unwrap{id}`** (fills the gap where half of the UI was outside the contract). Replaces the JSONPatch description in ux |

### F. Layout, performance, file watching
| # | Item | Decision |
|---|------|------|
| R36 | ELK options | **Constants in 1 place in the layout package code + `layoutFingerprint`**, documents only reference them. Partial pinning = ai §5.2 is canonical (**forcibly overwrite ELK results with the original positions + AABB push-apart post-processing, processing order = document order**). The description "ELK interactive guarantees pinning" is dropped |
| R37 | Performance paths | ELK runs **scoped only to subtrees without positions** (no global re-placement). compile is **incremental over dirty subtrees** (`compile(doc,view,{dirty?})`): updates during a drag and after the drop use the **same function** (export's "full recompile every frame <5ms" is dropped). The dispatch path skips re-parsing (adopt the model + incremental source map); re-parse only on source typing or external reload. `onlyRenderVisibleElements` goes behind a profiling gate |
| R38 | ELK budget | 08-§4.1 accepted: <120ms is not measured. **Reset the budget after measuring 500 nodes in the WP0 spike**. Above 300ms, keep last-good + spinner UX |
| R39 | File watching | Polling **700ms** (setting 300–2000) + `FileSystemObserver` feature detect. Change detection = **mtime+size, content hash every 10th time**. The validation error overlay also gets a **300ms grace period** (prevents flicker during multi-step agent saves). Replace the atomic write description with "**`createWritable()`→write→`close()`** (Chromium atomic swap)" |
| R40 | Text measurement | The layout path **requires a font metrics table** (canvas measure is for diagnostics). Error contract = **±max(1px, 0.5%)**. SVG export default = **embedded woff2 subset** (promoted to v1), `none` is an option "only for environments with the same fonts installed" |
| R41 | Click priority | **Adopt ux**: click = *"the topmost among the direct children of the current selection context"* (§3.1). boxmodel §5-2's *"leaf > header/border of the deepest container > canvas"* is superseded because it came from **the assumption that there is no context stack** (R24 made the same call for double-click). `Alt+click` (R42) and context entry (R24) are the ways to pick something deep directly |
| R42 | `Alt+click` | **Adopt ux**: *"ignore context, the innermost leaf under the cursor"* (§3.1). boxmodel §5-4's *"cycle through overlapping candidates"* is superseded: containers in this repo **nest** rather than overlap, so "overlapping candidates" has no definition (cycling needs to hold state, and there is no indicator on screen to reset it) |
| R43 | `Esc` · breadcrumb location | **Adopt ux**: `Esc` is the **5-step priority chain** of §3.3 (boxmodel §5-4's *"promote selection to parent"* is superseded since §3.3's `Shift+Enter` handles it). The breadcrumb is a **top-left canvas overlay** (§1.4, clicking a segment = return to that scope), superseding boxmodel §5-4's inspector location: context is **independent** of selection, so it must be visible with nothing selected, and the inspector is empty then |

> [!note] **Two clauses were refined while enforcing R25** (2026-08-11 · smart guides implementation)
> R25 originally read *"Ctrl (while dragging) = disable snap, reparent suppression = drop candidate highlight + Esc"*.
> That assignment was enforced while adding smart guides, and two things were fixed:
>
> 1. **`Ctrl` → `Mod`**: on macOS `Ctrl`+click is a right click, so a drag start leaks into the context menu.
>    All shortcut notation in this repo is `Mod` (⌘/Ctrl) (P5), and `Mod` is free during drag: RF's
>    `selectionKeyCode` and `multiSelectionKeyCode` are closed with `null`, and canvas selection does not look at `Mod` either.
> 2. **Reparent suppression was merged onto the same `Mod`**: "highlight + Esc" cannot express *passing over
>    another container while keeping the parent* (an ability already implemented and tested). Disabling snap and
>    fixing the parent are both "turn off automatic correction", so tying them to one key means fewer rules to memorize.
>
> **`Alt` is left free during drag and reserved for duplication (not implemented).** `Alt+click` (deep select §3.1) and
> `Alt+double-click` (collapse toggle R24) are **different gestures** and stay as they are: the only conflict was drag.
>
> 03-ux §4.1 listed holding `Alt` as disabling snap, and the implementation was also using `Alt` to fix the parent. It was
> **drift where two places each violated what the norm (R25) had already separated** (the same shape as #83 and #84).

> [!warning] **The naming clause of R19 has been reversed** (2026-08-11 · backlog #83)
> Originally the doc field was set to `highlight`, to distinguish it in spelling from session N-hop focus. But 01-schema
> §5.1, the JSON Schema and the shipped fixtures used `focus` from the start, and **only the reading side
> (`scene.compile`) used `highlight`**: so the emphasis the fixtures promised did nothing, and since the schema
> allowed both names there was not even a diagnostic. Unified on `focus`, with `highlight` still read only (W305).
>
> **The substantive rule is unchanged**: session N-hop focus mode is still not saved in doc. `focus` is only the
> **rendering style** of the set chosen by `match` (R18 focus selector), so the two concepts do not mix.

> [!note] R41~R43 are **unadjudicated conflicts** found by the reconnaissance before starting #61 (2026-08-05)
> Neither the 30 items of 07-critique-consistency nor the R table had a ruling on these three: they appear to have been left over because R24 (double-click) and R25 (Alt key) settled only the adjacent conflicts. All three come from the *"escape hatch"* paragraphs of boxmodel §5 (§5-2, §5-4), which were written **on the premise that there is no selection context**. Once there is a context that premise disappears, so ux is adopted.
>
> Also confirmed: the **container pointer-events pass-through model designed in boxmodel §5-2 was never shipped** (measured: the container body absorbs clicks through `.af-container-frame`). So superseding §5-2 is not just tidying the documents but **a record of what has already happened**.

### RF adapter decisions (related to 05-§5)
- **`extent:'parent'` and `expandParent` are forbidden**: free drag + reparent at drop time (adopts boxmodel §1, amends the arch §0 table)
- **`parentId` is not used, all nodes have absolute positions**: geometry is owned by Scene, and children following a parent drag is implemented by the adapter with a subtree delta (the F1/F2 traps disappear)
- Edges following during drag: `onNodeDrag` → incremental update of the geometry store rect + ancestor bbox + attached edges: the same function as R37's dirty-subtree compile
- The container hit model (wrapper pointer-events combination) is a **WP0 spike**: fallback on failure: container = background SVG layer + only the header is an RF node

## 3. v1 scope (confirmed with critique applied)

**Included**: recursive boxes (free/row/column/grid) · scoped ELK auto layout · floating orthogonal edges · kind/tag/view (dim/hide) · session focus (N-hop) and collapse · alignment tools · YAML round trip (comments preserved) · file watching hot reload · validate CLI · SVG/PNG/standalone HTML export · icon packs (aws+simple-icons) · command palette · undo/redo · **waypoint editing (reverses R23)** · **edge attachment side/routing inspector (R26)**
**Excluded (Phase 2)**: MCP server and built-in prompts · document-relative icon paths (R7) · op rebase merge (R32) · multi-file `$include` · Tauri
**Declared**: Chromium only (R33) · single-file documents · no ports (only fromSide/toSide)

## 4. Starting order (for implementation agents)

1. **WP0 — Make the contract concrete + 3 spikes** (prerequisite for all WPs):
   - `types.ts` + JSON Schema + fixtures (minimal/platform AS-IS), reflecting this decision table
   - Spike ① measure ELK with 500 nodes (R38) ② RF container hit model (above) ③ `FilePort` abstraction + OPFS test harness (FSAA cannot be automated with Playwright: E2E injects OPFS/in-memory fakes, FSAA is a manual smoke test)
2. WP1~8 in parallel (assigned from arch §6 updated to the R28 structure): core/io/layout/routing/scene/react/export/studio
3. Test gates: roundtrip property + **applyOps↔applyToSource equivalence property** (fast-check, 9 ops: fills the gap) + layout goldens + Scene parity
4. **Verify → GOAL**: pass the L0~L5 gates of [09-verification.md](09-verification.md) in order → `pnpm verify:goal` exit 0 → finish by recording `GOAL: ACHIEVED` in `IMPLEMENTATION_STATUS.md`. **This is the only definition of implementation complete**: the agent judges it itself without human confirmation (§7 protocol on failure or block)

## 5. Risks (open)

> [!warning]
> - **ELK performance not measured** (R38): depending on the spike result, the "reload <300ms" budget needs renegotiation
> - **RF container hit model not verified**: there is a fallback design, but the adapter WP cannot start before the spike
> - AWS icons are CC-BY-ND (no recoloring): themes and dark mode must keep the original icons, and exports include the license notice

## Related Documents

- [[01-schema]] · [[02-boxmodel]] · [[03-ux]] · [[04-architecture]] · [[05-ai-bridge]] · [[06-export]]
- [[07-critique-consistency]] · [[08-critique-feasibility]]: basis for this decision table
- [[09-verification]]: verification contract and GOAL definition (implementation completion judgment)
