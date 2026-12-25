---
tags:
  - project/archflow
  - category/roadmap
  - meta/handover
created: 2026-07-30
updated: 2026-12-25
status: active
project: archflow
type: roadmap
summary: "archflow remaining work queue: 3 open items (3 pending decisions) and a table of spec features not implemented. The command palette (Mod+K, §6) was implemented on 2026-12-20 and removed from the table. #49 (drawing edges by port dot drag) and the settings gear (grid snap, auto save, camera sync, shortcut sheet) were closed on 2026-12-16. On 2026-12-06, together with the MCP server (@archflow/mcp), #43 (EOL) was closed at the consumer boundary and the cascade? of #54 was decided as 'MCP always cascades'. In the 2026-11-30 cleanup the bodies of 59 closed items were moved to backlog-done and #26 and #69 were closed, and the same day #85 (edge tag and label editing + direction reversal), #57 (source map for alias items), #70 (anchor guard's judgement of moves), #86 (same width and height snap on resize), #87 (source panel width drag), #68 (core wrap inverse op order) and #67 (io source level wrap/unwrap) were implemented and closed"
source: conversation
---

# archflow remaining work queue

There are 3 open items. None can be started right now without a decision, and all 3 are waiting for a decision whose candidates are written down. #43, which was on hold, was closed at the consumer boundary with the MCP server on 2026-12-06 ([[backlog-done]]). As the next step, I recommend making all 3 decisions in one sitting ([[#Recommended next steps]]). Big features that are in the spec but not in the code (command palette, search, N-hop focus and so on) are gathered without numbers in [[#Big features that are in the spec but not in the code|a separate table]].

> [!warning] Why this document exists
> The work queue had been kept only in the session's task tool, and **that disappears with the session**. [[IMPLEMENTATION_STATUS]] records "what has been implemented" but not "what is left and why". This document is that place.
>
> The bodies of closed items were moved to [[backlog-done]] (2026-11-30). What was decided and which premises were wrong remain there in the original text. When another document points to a closed number in `docs/backlog.md` (#9, #52, #63 and so on), look for it there.

> [!important] Notation convention: **distinguish observation from inference** (introduced 2026-08-06)
> Over time, the **boundary between inference and observation blurs** in this document's statements. A
> number makes something look observed, but there were cases where a plausible mechanism was imagined and
> numbers attached to it. In the 2026-08 session, the premises of **6 of 10** items were wrong, and three of
> them would have killed the feature if implemented as written.
>
> | Label | Meaning | Reliability |
> |---|---|---|
> | **Measured** | Numbers or behavior obtained by running the code or measuring in a browser | May be used as a premise for starting |
> | **Code checked** | Confirmed by reading the source. Not run | Mostly right, but recheck edge conditions |
> | **Estimated** | Inferred from the mechanism. Not reproduced | **Always try to disprove it before starting** |
>
> When writing a new item, attach one of the three to any claim about numbers or behavior. Do not delete
> disproved items; keep them as `❌ disproved`, so that the next person does not repeat the same mistake
> (for example `#82`).
>
> **Items written before 2026-08-06 have no labels.** Apart from what the body marks as `Measured`, treat
> everything as **Estimated**, and remeasure that item's numbers when starting. Labels were not added
> retroactively because guessing the source now and attaching one would **manufacture reliability that does
> not exist**.
>
> Basis: [[learn-premise-verification]]

**Baseline**: `2c9dbbd` (2026-09-30) + uncommitted implementation of #85, #57, #70, #86, #87, #68, #67 · all 1823 tests in 87 files pass (measured 2026-11-30, `npx vitest run`)

## Remaining items at a glance

All items below were checked against the code on 2026-11-30 and confirmed to be still open. Sizes are estimates.

| # | Item | Status | Size (estimate) | Next action · blocker |
|---|------|------|-----------|--------------------------|
| **#72** | `Mod+G` in an auto parent | Pending decision | S | Currently refused. Allow without coordinates / switch the parent to free / keep refusing |
| **#77** remainder | 6% scrim (§3.3) | Pending decision | M | Compositing rule when overlapping view dim: (a)/(b)/(c) |
| **#88** | Name `theme.selectionColor` → `highlightColor` | Pending decision | S | Is one name worth running a W305 deprecation cycle? |

## Recommended next steps

1. **Make all 3 decisions in one sitting.** The bodies of #72, the rest of #77 and #88 list the candidates and the material for judging, so choosing turns them into ready-to-start right away. For #88, I think bundling it with the next schema change costs less than running a separate deprecation cycle for one name. For the other two it is better to compare the candidates directly on screen before deciding.
2. **If choosing a big feature, the context menu or search (§5.4).** The context menu is blocking three menus: view chips, edges and outline rows. Search can use `fuzzy.ts` and `searchNodes` of the command palette (2026-12-20) as they are, so what remains is the overlay and live preview. Now that there is a palette, every feature built from here on also adds one command line to `commands.ts`.

## Ready to start: what can be begun without a decision

There is nothing at the moment. #85, #57, #70, #86, #87, #68 and #67 were closed one after another on 2026-11-30 ("Completed after the cleanup" in [[backlog-done]]). Choosing one of the pending decision items below moves it into this section.

## Pending decisions: candidates are written down and only need choosing

### #72 `Mod+G` policy in an auto (row/column/grid) parent

Currently it is **refused**: inside one, preserving the children's absolute coordinates is impossible in principle (giving coordinates gets them ignored with W303, and not giving them pushes the children by the contentOffset of the new container).

The only alternatives are "allow without coordinates" (deterministic, but it cannot keep the spec's *"keep the children's absolute coordinates"*) or "switch the parent to free after grouping" (a change the user did not ask for), so a decision is needed.

### #77 remainder: 6% scrim (§3.3 outside the context)

§3.3:534 *"Press down everything outside the context slightly with a 6% gray scrim to visualize the scope (elements remain visible; clicking one switches the context to that element's parent automatically)"*. #61 implemented the automatic switch on click, and **only the gray press-down** remains.

**A per-node flag does not work** (measured in reconnaissance): container fill is translucent, so in nested regions (padding and gap of `svcs`) 3 layers of container are physically stacked. Applying 6% per node makes that spot 1−0.94³ = **17%** while leaf faces are 6%. Uneven gray reads as a stain, not as "scope".

**A screen coordinate overlay would have to track pan**: RF **deliberately** does not do a React render during a pan (it only changes the transform). So a screen coordinate overlay stays in place while the canvas is dragged. `ViewportPortal` (flow coordinates) follows, but with `z-index: auto` it is laid under the nodes: #63 hit this with the alignment toolbar and got over it with `zIndex: 5000`. Edges also need covering, and edges are on a separate layer, `.react-flow__edge`.

**A decision comes first: the compositing rule is not in the spec.** The app already opens with a dimmed view (#75, the fixture's `Auth` view), so the scrim overlaps the view dim. Neither §3.3 nor §5.1 says what should be visible when one node receives **view dim + scrim** at the same time. Candidates: (a) multiplied as independent layers (simplest, accept the darkening) · (b) the scrim replaces the view dim (the claim that scope is the more important context) · (c) skip the scrim when the view is `others: hide`. Decide, then write it into §3.3 as an addendum.

Verification: the geometry of the hole (context rect) by pure function tests; **paint order and click-through require a real browser**: every overlay z/hit defect in this repo was caught only in a real browser (#63 alignment toolbar, #61 breadcrumb).

> [!note] Code checked 2026-11-30
> There is still no scrim. The clause quoted above is now at `03-ux.md:573`, and the implementation status note of §3.3 (`03-ux.md:592`) also records it as not implemented. The refusal rules for entering a context (`apps/studio/src/components/selectionContext.ts:146`) were written on the premise that a scrim would exist, so look at those reasons too when implementing.

### #88 `theme.selectionColor` is misnamed: the value is used for the **highlight ring**

**Code checked** (2026-08-13): the places where `export/svg.ts:98` and `:283` use `theme.selectionColor` are the **highlight ring** and badge of `focus: highlight`. **Selection does not appear in export**: it is session state (§10.1). So the document field name differs from what the field does.

The value was matched in the design token cleanup (2026-08-13) (`#3b82f6` → `accent.base`). What is left is the name.

**A decision comes first**: it is a document field, so fixing it needs a **W305 deprecation cycle** (the same procedure #83 used to move `view.highlight` → `focus`): make `highlightColor` canonical and keep `selectionColor` read-only · mark it `deprecated` in the JSON Schema · change the schema SoT (`schema.ts`) and regenerate the derivatives.

There is a precedent of running the same cycle once, so the cost is known (#83: +12 tests, 6 mutants). Whether it is worth going through the document compatibility procedure again for one name now still needs judgement.

> [!note] Code checked 2026-11-30
> The field name is unchanged (`packages/core/src/schema.ts:215`). Only the line numbers of the export usages noted above have shifted: they are now at `packages/export/src/svg.ts:119` (highlight ring) and `:310` (badge).

## Implemented, browser checks pending

### #89 Edge flow animation

`kinds.*.animated`, the per-edge `style.animated` override and `views[].flow` draw travelling dots in the studio, SVG and standalone HTML, and `others: hide` now routes as `dim` does ([[edge-flow-animation]]). Implemented on 2026-12-25 and covered by automated tests. **The manual checks in the spec's "Manual Verification" have not been run**: run them in a real browser before closing this item. Its two numbers, O1 (cost with 200 animated edges) and O2 (final speed and gap), are open as well.

## On hold: resume condition set

There is nothing now. The resume condition of #43 (hard-coded LF in io insertion paths), "the first consumer that patches the disk directly", arose with MCP `diagram_patch`, and it was closed on 2026-12-06. Instead of wrapping io, it was resolved at the **consumer boundary (MCP)** with `readEolInfo` → LF processing → `restoreEol`. The grounds and measurements are in item #43 of [[backlog-done]].

## Big features that are in the spec but not in the code

These are features that are in the v1 spec but not in the code (code checked 2026-11-30). They are split and numbered when started. This is not an exhaustive list. The source of truth for per-section implementation status is the implementation status note in each section of 03-ux and [[IMPLEMENTATION_STATUS]].

| Feature | Spec | Notes |
|------|------|------|
| ~~Command palette `Mod+K`~~ | 03-ux §6 | **Implemented (2026-12-20)**: lists only commands for existing features. What was left out, why, and the decisions are in the implementation status note of 03-ux §6. The entry point for layout conversion (§4.3) and `Collapse all / Expand all` (§5.2) came with it |
| Search · tag/kind filter bar | §5.4 · §5.5 | Fuzzy matching (`fuzzy.ts`) and the node index (`searchNodes` in `commandPalette.ts`) are already used by the palette's `@`. What remains is the `Mod+F` overlay and ↑↓ live preview. When the filter bar exists, open the palette's `#` prefix (`parseInput`) as well |
| N-hop focus mode | §5.3 | `viewState.focus` is only initialized (`editorStore.ts:235`) and nothing sets it. `Esc` handling has the branch for that step in advance (`escape.ts:93`). The path for the entry fit was opened by #79 |
| UI for creating and editing views | §5.1 | The only emitter of `view.upsert` is the delete cascade (`deletion.ts:142`). The chip context menu `Edit`/`Duplicate` needs a context menu first |
| ELK global auto layout command + preview bar | §4.5 | Neither the command nor the preview-and-confirm bar exists. The position animation (#73) can be reused. The palette, one of the entry points, exists, so just add `Auto layout` to `commands.ts` |
| Crash snapshot (30s IndexedDB) | §7.2 | The current safety net is the `beforeunload` guard, the `●` in the tab title, and auto save when turned on |
| Save as · save failure notice | §7.2 | There is no `Mod+Shift+S`. When the write of a direct save (`Mod+S`) fails, nothing is said on screen (code checked 2026-12-16: `void store.save()` discards the reject). Auto save failures are reported by a banner |
| 1.2s change flash on external reload | §2.3 | The animation of #73 can be reused. The old backlog wrote §7.2, but the rule is in §2.3 |
| Empty state onboarding | §9.2 | |
| Context menu | §5.1 · §8.2 | There is no primitive. View chip right click, edge right click (kind, direction reversal, waypoint removal, delete) and the outline row menu are blocked on this |
| Warning modal | §4.2 | There is no modal primitive. Delete substitutes the button label before pressing and a banner afterwards (#54) |
| Palette: icon catalog (AWS, general) · variant preset cards · fuzzy search | §1.3 Tab A | The skeleton is in place (`Palette.tsx:191`). Search needs the catalog first, and presets reuse `variantOptions(doc)` |
| Collapse/expand animation | Basis clause not confirmed | The old backlog listed it as a consumer waiting for the #73 animation |
| CLI `init` · `layout --write` | 05-ai-bridge §3.1 · §4 | The CLI only has `validate`, `fmt`, `export`. The sentence putting `init` into v1 is only in 05-ai-bridge, not in 00-DESIGN (scope needs confirming). If `layout --write` is built, handle EOL the same way as MCP (`readEolInfo` → LF → `restoreEol` at the disk boundary) (#43) |
| ~~MCP server~~ | 05-ai-bridge §6 · ai-feedback-loop §6 | **Implemented (2026-12-06)**: `packages/mcp`, four tools `diagram_read`, `diagram_render` (diagnostics + PNG), `diagram_write`, `diagram_patch`, position guard, transactional writes. Usage is in [[mcp]]. The `cascade?` of #54 has no flag: **MCP always cascades** (otherwise the result is always refused with E201/E205). The other tools of 05-ai-bridge §6.1 (semantic-unit ops such as `remove_node`) were not built: only the existing `DocPatchOp` is exposed |
| L3 Playwright E2E | 09-verification | ENVIRONMENT-BLOCKED |

## Small leftovers not yet filed as items

Among what closed items left as "not done", these are either not big enough to number or to be looked at when a consumer appears. The source is the corresponding item in [[backlog-done]].

- The comment of the container hit model says "the inside passes through", but in fact the whole inside receives clicks (measured 2026-12-16, `af-container-frame` has `inset: 0` · `pointer-events: auto`). Port dot drag got around it by treating its own ancestors as empty space, and whether the comment or the behavior is right was not decided (#49).
- Auto save fails if the browser has no write permission at the moment the file is first changed, and asks the user to press `Mod+S` once. There is a way to ask for the permission in advance on the click that turns the setting on (estimated: `requestPermission` needs a user click).
- The delete button cannot report an anchor refusal before pressing. The planner does not look at the anchor graph, so you only learn it from E999 after pressing (#56).
- The edge inspector has no anchor scope toggle (`[This place only]` / `[All N shared places]`). The io default policy makes edges converge too, so there is no divergence, only the choice is missing (#56).
- `Alt+drag` duplication creates the copy on drop. Unlike draw.io and Figma, the copy does not follow the cursor during the drag. The end state is the same (item "Duplicate + keyboard nudge").
- Serialization of new nodes (`serializeSeqItem`) writes nested values as block maps. It disagrees with §10.2's "new keys are flow maps" (code checked 2026-11-30: it uses `YAML.stringify` as is). #51 protects editing of those block values, so there is no loss (separate item from #20).
- Export text width is an estimate from a constant table (`estimateTextWidth`). There is no `MeasureContext` as designed by 04-architecture (#48).
- The "escape hatch" paragraph of 02-boxmodel §5 (container pointer-events pass-through, `Esc` = promote to parent, inspector breadcrumb) differs from the shipped model. R41~R43 replaced it, so only the spec paragraph needs cleaning up (#61).
- Adding a label or tags **for the first time** to a string edge with a hand-written `: default` removes the `: default` (measured 2026-11-30: adding a label to `"a -> b : default #web"` gives `"a -> b #web | …"`). That is because inserting a field goes to reserialization rather than in-place replacement, and `serializeEdgeString` does not write the default kind. The meaning is the same and there is no diagnostic (#85).
- Reversing edge direction is byte exact on a round trip in documents that only align `:` (the fixture notation), but in documents that also align the arrow column, when an id that fills the column moves to the source position, reversing again loses the arrow column, because one line alone does not tell whether it was aligned. Studio undo reverts to the source before the edit, so there is no loss on the user-facing surface (#85, the `reverseEdgeString` comment).
- The palette's `@` jump does not expand collapsed containers: it selects that container (2026-12-20). If revealing is wanted, expanding changes the session collapse, so it has to be decided separately.
- The palette rebuilds and re-ranks the whole command list every time it opens (every time App renders). With a few dozen commands this is no problem now, but if a large list such as the icon catalog is loaded as commands, reduce it then.
- There is no inspector control for an edge's `style.animated` and no view editor control for a view's `flow`: both are written in YAML or the source panel (#89). The view control belongs with the "UI for creating and editing views" row above.
- Unknown keys inside an edge's `style` pass validation without a diagnostic (measured 2026-12-25: `style: {bogus: 1}` passes `archflow validate`). Older than #89.
- #11 mutant leftover (c): the anchor/tag clause of the demotion block is a spot to revisit now that #9 is closed. It is not a defect.

## Things to check before starting

The premises written in this queue have often been wrong: 8 of the 21 items completed in the early sessions, 6 of the 10 in the 2026-08 session, and in this cleanup too the premises of 2 open items (#26, #69) were wrong. So before starting, do the following first.

- Check whether there is an input in the fixtures or tests that goes through this condition. Most defects the golden stayed silent about arose because nobody passed through the condition.
- Open the spec clauses and R tables cited as grounds and read them to the end. Several times an already made decision was missed and the item was written as "needs a decision first" or "no decision needed" (#66, #80, the Alt reassignment of R25).
- Before copying a "not implemented" sentence from another document, check whether it is implemented with `git log -S`. #26 arose from copying a stale note in 03-ux.
- UI wiring is verified only by actually pressing it. Unit tests only look at the pure policy modules. All 1721 tests passed even while the duplicate and nudge wiring was lost (item "Duplicate + keyboard nudge").

The original accounts of these cases are in "Markers from before the move" of [[backlog-done]] and in [[learn-premise-verification]].

## Closed or corrected in the 2026-11-30 cleanup

| Subject | What was written | Verified fact |
|------|------------|------------|
| #26 Automatic chrome collapse on narrow screens | Not implemented, needs a decision first | ❌ Disproved. `d8b62ca` of 2026-07-30 had already implemented it (code checked). Details in #26 of [[backlog-done]] |
| #69 Ownership of the comment before the insertion point | Ready to start | The user-facing surface was closed by #74 (measured). The forward share moved to #67, which was closed the same day |
| §3.4 drag to reorder in auto containers | Big feature (`#61` remainder) | `e26d906` (#42) of 2026-07-30 implemented it |
| §5.6 hidden counter popup | Not implemented | Deliberately not done. The outline eye icon handles individual restore (comment at `StatusBar.tsx:262`) |
| Byte preservation of the `node.move` round trip (#34 memo) | Needs checking before reparent | Resolved. A move carries the source text (`relocateNode`, #42, #47). In the 2026-11-30 reproduction too, the source of the moved item was unchanged |
| #51 · #39 · #53 | Still listed like open items in the table or headings | #51 had already been closed on 2026-08-06, #39 and #53 on 2026-08-01 in #56 Phase 1 |
| Four scattered leftovers | Inside completed item bodies and the "recommended next steps" paragraph | Filed as #85~#88. #85, #86 and #87 were implemented and closed the same day |

## Related Documents

- [[backlog-done]]: the original text of closed items (2026-07-30 ~ 2026-11-30) and the grounds for this cleanup
- [[IMPLEMENTATION_STATUS]]: what has been implemented. This document is its other side
- [[03-ux]]: UI spec. The § numbers of items point here
- [[01-schema]]: anchor convention (§7.3), canonical key order (§10.2)
- [[05-ai-bridge]]: original design of the CLI and MCP
- [[ai-feedback-loop]]: MCP server, check and PNG spec
- [[mcp]]: how to use the MCP server
- [[0006-anchor-graph]]: background of #57 and #70
- [[learn-premise-verification]]: the habit of verifying premises before starting
- [[learn-adversarial-review-routine]]: the development routine that consumes this queue
