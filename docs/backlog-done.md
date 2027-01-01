---
tags:
  - project/archflow
  - category/roadmap
  - meta/handover
created: 2026-11-30
updated: 2026-12-20
status: completed
project: archflow
type: roadmap
summary: "The original text of the 69 items closed in the archflow backlog (2026-07-30 ~ 2026-12-16). Each item records what was implemented and decided and which premise turned out wrong. Split out of backlog.md on 2026-11-30"
source: conversation
---

# archflow backlog: completed items

These are the bodies of the 69 items closed in [[backlog]]. They were moved without editing the original text when the backlog was cleaned up on 2026-11-30. Remaining work and recommended next steps are in [[backlog]].

> [!note] Read with care
> - Phrases in the bodies such as "the item above", "the item below", "this session" or "the first ~ in this repo" refer to the document and point in time before the move.
> - Items keep the order of the original document. The `##` group headings are the classification at the time of filing, and everything in them is now closed.
> - #26 and #69 were closed during the 2026-11-30 cleanup. A cleanup note was added above the original text.
> - Items closed after the cleanup (#85~) are in the "Completed after the cleanup" group.
> - The table and the "recommended next steps" (around 2026-08-11) that sat at the top of the original document are kept as they were in "Front matter from before the move" at the very bottom.

## Index: by completion date, newest first

| Completed | Item | Result |
|--------|------|------|
| 2026-12-20 | Command palette (`Mod+K`, §6) | ✅ |
| 2026-12-16 | Settings gear (§1.2) — grid snap · auto save · camera sync · shortcut sheet | ✅ |
| 2026-12-16 | #49 Creating edges by drag (port dots) | ✅ |
| 2026-12-06 | #43 The io insertion path hardcodes LF — closed at the consumer boundary (MCP) | ✅ |
| 2026-11-30 | #67 io source-level `node.wrap` / `node.unwrap` | ✅ |
| 2026-11-30 | #68 core `node.wrap` scrambles order on undo of non-contiguous siblings | ✅ |
| 2026-11-30 | #87 Drag to resize the source panel (§1.1) | ✅ |
| 2026-11-30 | #86 Same W/H matching guides while resizing (§3.2) | ✅ |
| 2026-11-30 | #70 The anchor guard judges a move as a deletion | ✅ |
| 2026-11-30 | #57 `- *alias` items are missing from the source map — a dead zone in §2.2 selection sync | ✅ |
| 2026-11-30 | #85 Edge tag and label editing + direction reversal (§8.2) | ✅ |
| 2026-11-30 | #69 An insertion changes which item the comment run before the insertion point belongs to | ✅ |
| 2026-11-30 | #26 Chrome does not auto-collapse on narrow screens (§1.1) | ❌ Refuted |
| 2026-09-30 | Rapid-fire commands are planned against stale state — command-style editing in general | ✅ |
| 2026-09-29 | Edges run across unrelated nodes — obstacle avoidance routing | ✅ |
| 2026-09-17 | Doubled rounding on container corners · layout padding | ✅ |
| 2026-08-13 | 2 pieces of usability feedback — theme discoverability · wheel zoom sensitivity | ✅ |
| 2026-08-13 | Design tokens + dark theme | ✅ |
| 2026-08-12 | Duplicate (`Mod+D` · `Alt+drag`) + keyboard nudge (§4.4) | ✅ |
| 2026-08-11 | #83 The spec says `view.focus`, the implementation `view.highlight` — the fixture's emphasis did nothing | ✅ |
| 2026-08-11 | `Alt` drag conflict — carried out the R25 reassignment | ✅ |
| 2026-08-11 | Smart guides (§4.1 drag) — alignment lines · equal spacing · snap | ✅ |
| 2026-08-11 | Save safety net — `beforeunload` guard + tab title (§7.2) | ✅ |
| 2026-08-11 | 4 quick wins — minimap · id editing · delete label · stale wording | ✅ |
| 2026-08-11 | #79 Conversion results do not fit in the viewport — the three camera commands (`Shift+1`/`2`/`0`) are missing | ✅ |
| 2026-08-10 | #84 Strings written by io are always quoted unless they are ASCII | ✅ |
| 2026-08-07 | #80 `view.upsert` reserializes the whole thing without looking at the source notation | ✅ |
| 2026-08-06 | #51 Values written across several lines are folded inline | ✅ |
| 2026-08-06 | #81 A drag rearranges the whole document — position gestures moved to the draw.io model | ✅ |
| 2026-08-06 | #82 A node added by text to a fully pinned level has nowhere to go | ❌ Refuted |
| 2026-08-06 | #73 §4.3 conversion animation | ✅ |
| 2026-08-05 | #65 W308 + waypoints on auto-laid-out endpoints | ✅ |
| 2026-08-05 | #74 Field deletion → undo loses the notation | ✅ |
| 2026-08-05 | #76 Editing a value of a map-notation edge downgrades the notation | ✅ |
| 2026-08-05 | #66 Inline editing of node labels | ✅ |
| 2026-08-05 | #64 Overlap after aligning | ✅ |
| 2026-08-05 | #77 ESC priority chain · #78 roving tabindex | ✅ |
| 2026-08-05 | #61 Selection context | ✅ Phase 1 |
| 2026-08-04 | #75 A `default: true` view is not applied when the document is opened | ✅ |
| 2026-08-04 | #60 Bulk kind change for multiple edges + `EdgeInspector` representative-comparison bug | ✅ |
| 2026-08-04 | #62 `Even spacing ▾` — the only remedy for groups where distribute degenerates | ✅ |
| 2026-08-04 | #63 §4.3 `Convert to row ▾` — free→row/column/grid conversion | ✅ |
| 2026-08-04 | #71 The `Mod+.` advertised by `Toolbar` is not bound anywhere | ✅ |
| 2026-08-02 | Multi-selection (§3.1 · §1.5 multi-rows · §3.3) | ✅ |
| 2026-08-02 | #58 Align and distribute tools (§4.2 toolbar + §1.5 grid) | ✅ |
| 2026-08-02 | #59 `Mod+G` / `Mod+Shift+G` group and ungroup | ✅ |
| 2026-08-02 | #9 doc↔source semantic divergence with anchors/aliases | ✅ |
| 2026-08-01 | #48 Horizontal label overflow | ✅ |
| 2026-08-01 | #30 `core.validate` robustness — throws on arbitrary data | ✅ |
| 2026-08-01 | #38 Inserting into the middle of a block sequence reassigns the previous item's comment to the new node | ✅ |
| 2026-08-01 | #39 Inserting into the middle of a flow sequence hijacks an anchor, and its undo is blocked | ✅ Included in #56 Phase 1 |
| 2026-08-01 | #52 Removal and move-source leave comments behind | ✅ Decision |
| 2026-08-01 | #11 Remaining io odds and ends — negative index · empty map · `removeFlowSeqItem` duplication · flow view comments | ✅ |
| 2026-08-01 | #56 Anchor graph Phase 1 | ✅ |
| 2026-08-01 | #53 Removing an anchored map pair creates a `""` key that did not exist | ✅ Included in #56 Phase 1 |
| 2026-08-01 | #54 Delete UI — nodes, edges, views | ✅ |
| 2026-08-01 | #55 `save()` has no validity guard | ✅ |
| 2026-07-31 | Tab B outline + individual hide (§1.3 · §5.6) | ✅ |
| 2026-07-31 | Connect tool (E) — there was no way to create edges on the canvas | ✅ |
| 2026-07-31 | #22 Implement `layout.justify` (main-axis distribution) | ✅ |
| 2026-07-31 | #18 New render path for badges (or decide to remove it from the spec) | ✅ |
| 2026-07-31 | #15 Add a reset-to-default slot to the edge routing segments | ✅ |
| 2026-07-31 | #50 io rewrites the `position: [x, y]` shorthand as a map | ✅ |
| 2026-07-31 | #20 io — new keys are not inserted in the §10.2 canonical order | ✅ |
| 2026-07-30 | #34 A drop into an auto-laid-out container must be an insertion index, not coordinates | ✅ |
| 2026-07-30 | #37 Drop feedback — blue inset highlight + insertion line | ✅ |
| 2026-07-30 | #40 Container sublabel — layout reserves 44 but no renderer draws it | ✅ |
| 2026-07-30 | #41 Outside header labels are not unioned into the export bounds (S8-C) | ✅ |
| 2026-07-30 | #32 The editor↔store identity assumption breaks on CRLF sources | ✅ |
| 2026-07-30 | #35 Export layout's `contentOffset` and remove the studio mirror | ✅ |

## Completed after the cleanup (2026-11-30~)

These are items closed after [[backlog]] was cleaned up. The text from the open queue is moved as is, with an implementation record added on top.

### Command palette (`Mod+K`, §6)

**Done** ✅ 2026-12-20. This item was in the backlog table of "big features that are in the spec but not in the code" (no number). Command search, `@` to jump to a node, `:` to switch views, an argument step for even spacing, and weighting by recent use are in. Features in the spec table that the app does not have were not listed, and the `#` prefix is not accepted because there is no filter bar. The source of truth for what was decided and why is the implementation status note in [[03-ux]] §6.

Added along with it: `Collapse all / Expand all` (§5.2, store `setAllSessionCollapsed`), three selection expansions (`same variant` · `same tag` · `connected nodes`, `components/selectionExpand.ts`), and the token `surface.scrim`.

**Verification**: all 2046 tests pass (newly added tests: `fuzzy` 15 · `commandPalette` 19 · `commands` 12 · `selectionExpand` 11 · store 3). While checking in a real browser, a defect where old rows stayed because of duplicate row keys was caught and fixed (see the 03-ux note).

### Settings gear (§1.2)

**Done** ✅ 2026-12-16. The ⚙ at the right end of the toolbar changes theme · grid snap (Off/4/8/16) · auto save · camera sync and opens the shortcut sheet. The `settings.ts` store keeps the values in localStorage.

**Auto save exposed four defects in the existing save path.** What was rare when a person saved now and then becomes routine when saving every 2 seconds. `saveEcho.test.ts` locks all of them.

- **There was no echo suppression (§2.3).** The file watcher took what I had just written as an external change, so every save piled a reload onto the history and wiped redo. If more edits had been made in the meantime, a banner appeared about a conflict with myself. The raw bytes on disk (`diskRaw`) are now remembered and identical content is ignored.
- **Edits made during a write were treated as saved**, because the source at the time after `await write` was taken as the baseline. What was written is now the baseline.
- **The order of overlapping saves was not guaranteed.** They are now queued.
- **The result of `Merge positions only` showed as "Saved".** The merge result is not on disk, so it is now unsaved.

Auto save reads the disk once right before writing. If there is an external change the watcher has not seen yet, it does not write and hands over to the conflict banner.

**The grid is relative to the inside of the parent.** The relative position written to the file is a multiple of the spacing. Alignment with siblings beats the grid, and an axis that has not moved even half a cell keeps its place, even off the grid.

The grid snaps **only on drop**. Snapping during the drag as well drew a complaint that the screen looked jittery, and it was fixed the same day. The bouncing at the boundary where sibling alignment snaps and releases (present since 2026-08-11) was removed too, by increasing the release distance.

**Two things done differently from the spec.** A 1px spacing is the same as "off" because positions are integers, so the two were merged into `Off`. The theme was put in the gear but also left in the status bar: moving it to the gear only would bring back the two clicks that were complained about before.

**Verification**: checked in a real browser, opening with an OPFS file handle and the watcher on. Undo still reverts a drag after drag → auto save → echo, external changes are not overwritten but go to the banner, and choosing `Keep my changes` resumes saving. A real local file through the file picker could not be opened in this environment.

### #49 Creating edges by **drag** (port dots)

**Done** ✅ 2026-12-16. The user picked **(a) port dots only**. Hovering a node shows a dot in the middle of each of the four sides, and dragging from a dot and dropping on another node creates an edge. The wheel or `Tab` changes the kind during the drag. Hit detection is in `connectDrag.ts`; commit, rejection and ghost use the same session as the connect tool (E).

- Dropping on the node itself or on a container that encloses it cancels. The inside of a container receives the click (see "Small leftovers" below), so without this every drop on an empty spot of the parent raised a "containment" rejection.
- Just pressing a dot (under 4px) is an ordinary node click.
- Also fixed a defect where the source and target outlines of the connect tool were drawn **below** leaf nodes and could not be seen (`ViewportPortal` has z-index auto).

Below is the original text from before the decision.

This is the "default (drag)" path of §8.1: hovering a node fades in port dots at the middle of the 4 sides → drag from a port **or any point on the border** → ghost → dropping on a valid target creates the edge. The kind chip + wheel/`Tab` cycling also belong to this path.

The connect tool (E) gives the same result, so this is **not a functional gap**: what is left is a second gesture.

**One point needs a decision**: the spec's "any point on the border" already overlaps two gestures.
- **Resize handles** (§3.2) — the border and corners of a selected node
- **Container border grip** (hit model `hitTestContainer`, recommended ring ≈8px) — the only area where a container can be grabbed and dragged (the fill passes through)

Putting "start connection" on the same ring as a third one would **either make containers impossible to move or kill resizing**. Candidates: (a) start connections from **port dots only** (not the border, narrowing the spec wording), (b) split by modifier, (c) split by selection state (unselected = connect, selected = resize).

**Note on RF wiring**: the RF v12 connection gesture must start on a `Handle` element. The current `FloatingHandles` are anchors for mounting edges, so they are 1×1 · `pointerEvents: none` · `isConnectable: false` (`packages/react/src/components/handles.tsx`). Making the port dots real `Handle`s would allow going with `connectionMode="loose"` + `onConnect`, but **at that moment the 4 handles become hit areas** and the overlap above becomes real. Another route is to implement it directly with pointer events without `onConnect` (much can be reused because the connect tool already has hit detection, commit and ghost).

### ~~#43 The io insertion path hardcodes LF~~ ✅ 2026-12-06 — closed at the consumer boundary (MCP)

> [!note] Resolved (2026-12-06)
> **io was not changed.** The condition for reopening, "the first consumer that patches disk bytes directly", arrived as MCP `diagram_patch`·`diagram_write` (`packages/mcp/src/tools.ts`), and that consumer handles EOL at the disk boundary: it reads the original with `readEolInfo`, does all of expand, apply, guard and validate on LF text folded with `toLf`, and restores with `restoreEol` only when writing. This is the same structure as the studio's `editorStore` folding to LF at the disk boundary (#32 "only LF inside the app"), so io still receives only LF.
>
> Why the option in the body below of wrapping `applyOpsToSource` was dropped: on mixed-EOL input it breaks the byte identity of `applyOpsToSource(src, [])`, widening #32's healing exception to **every patch**. At the consumer boundary, healing happens only at the moment of actually writing to disk, and MCP records that in `notes` in the result (spec ai-feedback-loop §6 Design Decision).
>
> **Verification (measured)**: `packages/mcp/src/tools.test.ts` — patching a CRLF file with block-style insertions (`node.add` · `edge.add` · a new key via block `node.set`) and cascade deletions (`edge.remove` + `node.remove` + `view.upsert`) in one batch leaves no lone LF in the result. Passing LF YAML to `diagram_write` also stays CRLF. A mixed-EOL file is unified to the dominant EOL and this is recorded in `notes`.
>
> Left: if another disk consumer such as `archflow layout --write` appears, put the same three steps at its boundary.

Block-style insertions into a CRLF document (`node.add` · `edge.add` · creating the `edges` key · a new key via block `node.set` · `view.upsert`) mix in lone LFs. Flow style and `node.move` already preserve CRLF. Right now, though, no producer passes CRLF into this path, because the only consumer, `editorStore`, folds to LF at the disk boundary before passing it on (#32's "only LF inside the app"). Fixing it now would produce code with no real use (the lesson of #35).

The signature has been settled. Instead of an `eol` parameter on every function, it is a three-line wrapper that does `toLf` on entry to `applyOpsToSource` and `restoreEol` on exit. However, this wrapper breaks the byte identity of `applyOpsToSource(src, [])` on mixed-EOL input, widening the healing exception allowed by #32 to every patch. So it will be judged together with the consumer when one appears.

**Reopen when**: the first consumer that patches disk bytes directly appears, such as `archflow layout --write` in 05-ai-bridge §3.1 or MCP `diagram_patch` in §6; put it in the same commit as that consumer. The measurement table is in the note "#43 is deferred and only the signature is settled" in [[IMPLEMENTATION_STATUS]].

### ~~#67 io source-level `node.wrap` / `node.unwrap`~~ ✅ 2026-11-30

> [!note] Implementation (2026-11-30)
> **io applies the two ops as source-text moves** (`wrapNode`·`unwrapNode`, `document.ts`). Of the reuse candidates named in the body below, `shiftIndent`·`applyEdits`·`serializeSeqItem`·`itemLineStart` were used as they were. The `captureItemText`/`insertTextAtSeqIndex` extraction that the body saw as a prerequisite was not needed. wrap cuts and pastes the items as a single batch of edits, so there was never a reason to borrow the body of `relocateNode`, which inserts one at a time into an existing seq.
>
> **Comments follow their item.** For each item, "its own share" (`itemChunk`) is cut and moved. Above, that is the comment run indented at or below the dash column (excluding blank lines at the start of the run); below, it is every line indented deeper than the dash column. When two items adjacent in document order are grouped together, the later item's share starts at the end of the earlier one, so all blank lines and comments in between come along. A contiguous selection therefore becomes one stretch of the source, and unwrap puts the same bytes back in the same place. The `# about a` in the measurement note below now goes into the group with `a`. This differs from the #52 decision, where a move leaves comments at the origin, because when grouping, the comment and its owner go to the same place side by side and no bytes are lost.
>
> **Boundaries are cut line by line, directly.** Measurement showed that a block map's `range[2]` swallows the next item's descriptive comment and that line's indentation, and for a container with a trailing comment at the end of its child seq, even `range[1]` ended in the middle of the next sibling's line. The end was first taken from `range[1]`, and a test caught unwrap falling back to the composed path because of it.
>
> **Fixed as a bonus.** Because of the same `range[2]` overreach, the existing `node.remove`, when deleting a container whose last child had a trailing comment, also removed the next sibling's descriptive comment and cut off that line's indentation (the data stayed, the comment vanished). The end in `removeSeqItem` now uses the same line-based boundary. The start is still the item's line, so the #52 decision does not change. All 820 existing io tests passed unchanged.
>
> **Fallback.** A flow sequence, a flow container, not enough whitespace to outdent, or an anchor on the head of a container that disappears goes to composing existing ops (wrap is `node.add` with a placeholder child + `node.move` + `node.remove`; unwrap is `node.move` + `node.remove`). The composition inherits each op's guards, so in cases such as deleting an anchor that leaves an alias behind, that guard states the reason. A grouping that would place an alias before its definition is rejected with `group: … would put alias *L before the definition of anchor &L`.
>
> **Studio.** The structural op of `planGroup` is now a single `node.wrap`, and the `gid-tmp` placeholder is gone. Ungrouping (`planUngroup`) still needs the cascade for edges and views that pointed at the container, so it remains moves + `planDeletion`.
>
> **Verification.** 21 tests in `wrap.test.ts`: tree agreement with core, byte round trip for every adjacent pair in the fixtures, and a 300-run property over arbitrary siblings, comments, notations, subsets and orders (io = core; the inverse restores the original as a tree, and byte for byte when contiguous and in document order). In a real browser, grouping `encoder-host`·`rds` with `Mod+G` puts the one-line flow entry of `rds` into the group exactly as in the source with no `-tmp` trace, and `Mod+Z` returns the original bytes and clears dirty. The edit was not saved.

It removes the two things left by the composed workaround of #59: the mid-batch **placeholder** (`gid-tmp`) and the **change of ownership of the comment run
before the insertion point** (the same surface as #69). Much is already reusable: `itemLineStart` · `insertPointBefore` ·
`shiftIndent` · `applyEdits` · `serializeSeqItem` · `addChildrenKey` · `targetChildSeq`.
About half of the body overlaps with `relocateNode`, but it cannot be used as is (that one moves 1 item into an **existing** seq,
while wrap moves N items while **creating** the destination seq), so extracting `captureItemText`/`insertTextAtSeqIndex`
comes first.

**#68 comes first**, and the anchor guard that judges a move as a deletion (#70) has to be looked at too. The gain today is
small, so this is low priority. (#70 was closed on 2026-11-30. A source-text move now carries the anchor, and only a reserializing move is caught by the guard.)

> [!note] Measured 2026-11-30: #69 was closed and its forward part folded into this item
> Feeding the op list from `planGroup` (`apps/studio/src/components/grouping.ts:154`) straight into io leaves the comment that was above a grouped item below the new group block, right above the next sibling. This happened for the comment above the first selection, the comment above the second selection, and a section header at the top of the list. Below is the result of grouping `a`·`b` out of `x`·`a`·`b`·`c`, where `# about a` reads as if it described `c` (the `version` line is omitted).
>
> Before grouping:
> ```yaml
> nodes:
>   - {id: x}
>   # about a
>   - {id: a}
>   - {id: b}
>   - {id: c}
> ```
> After grouping:
> ```yaml
> nodes:
>   - {id: x}
>   - id: g
>     label: Group
>     children:
>       - {id: a}
>       - {id: b}
>   # about a
>   - {id: c}
> ```
>
> Two behaviors combine to cause it. The new container goes in before the comment run of the first selection (`insertPointBefore`), and the following `node.move` leaves the comment at the origin (#52 (a)). The undo round trip was already closed by #74 (the #69 cleanup note in [[backlog-done]]). It was reproduced with a one-off `tsx` script that was not kept in the repo.

### ~~#68 core `node.wrap` scrambles order on undo of non-contiguous siblings~~ ✅ 2026-11-30

> [!note] Implementation (2026-11-30)
> The inverse changed from a single `node.unwrap` to **`node.unwrap` + a series of `node.move` that restores the original sibling order** (`restoreOrder`, `patch.ts`). Only the wrapped nodes are moved into place, in **descending** order of original index. Because the block sits at the original first position, every node not yet moved is always ahead of the target of the node being moved, and the part behind the target matches the original at every step. The first version fixed mismatched positions from the front; it was correct, but the number of moves exceeded the number of wrapped nodes (6 moves when wrapping `n6`·`n0` out of 8), and ascending order is wrong for `[X,a,b,Y,Z]`. Descending order takes at most as many moves as there are wrapped nodes, and 0 when the selection is contiguous and the ids are in document order.
>
> A hole not mentioned in the body below was also closed. Passing ids in an order different from the document (`[c, a]`) reversed the order through the same problem, and passing a duplicate id copied the same node twice (now rejected). Verification is a property run 1000 times with an arbitrary number of siblings (1~9) and arbitrary subsets and orders. This inverse is applied with io's existing `node.move`, so #67 had nothing separate to handle.

The `node.wrap` branch in `patch.ts`: removal splices in reverse order, but restoration inserts everything **bunched at the single point** `insertPos`.
Wrapping p and r in `[p,q,r,s]` and then undoing gives `[p,r,q,s]` (hash mismatch).

**Today it is a dead op, so the blast radius is 0** (io throws at the door). It matters only as a prerequisite for #67.

### ~~#87 Drag to resize the source panel (§1.1)~~ ✅ 2026-11-30

> [!note] Implementation (2026-11-30)
> **Premise check.** It went into `panels.ts` as the body below guessed, but not as a field of the `PanelState` object. That object keeps "a new reference only when a visible value changes" with boolean comparisons, and the width is a number with no derived constraints, so keeping it separately as a single primitive (`getSourceFraction`) was simpler. Subscription (`subscribePanels`) and HMR carry-over are shared.
>
> **Behavior.** Dragging the 6px splitter on the left side of the source panel (`SourceSplitter.tsx`) changes the width between 28~60% of the canvas cell, and on release the ratio is saved in `af.sourceFraction`. It is not saved every frame because synchronous I/O would interrupt the drag. The drag is computed from the starting point, so dragging past the end of the range and back makes the splitter meet the pointer again. Double-click restores 40%, and ←/→ while focused move by 2%. These two are additions not in the spec.
>
> **Rules where it meets a narrow window.** This is the point the body said to check. Automatic palette collapse does not apply to the source panel, so the real risk was a widened source panel squeezing the canvas in a narrow window. The source panel was therefore changed to `flex: 0 1 X%` (can shrink) and the canvas was given a minimum of 192px. 192 is the width that the default 40% leaves at the cell's lower bound of 320, so the layout at the default width does not change. The saved value is not touched, so widening the window brings back the original ratio.
>
> **Also prevented.** If the splitter's arrow keys bubble up to App's global shortcuts, the selected node is nudged along with it (the global handler only filters out input fields). This is blocked with `stopPropagation`, and it was confirmed in a real browser that node positions stay put.
>
> **Real-browser check** (1024px window): dragging −300px → 60% (end of range), −72px → 50%, saved value after release `0.5`, → key `0.48`, double-click `0.4`. In a 760px window, dragging to 60% gives canvas 192px and panel 263px out of a 455px cell. Returning to 1024px and reloading opens at 60%. After checking, the saved value was reset to the default.

§1.1 specifies that the source panel width is changed by dragging between 28~60% and kept in localStorage, but it is currently fixed at 40%. Code check (2026-11-30): a comment at `SourcePanel.tsx:41` and the implementation status note in 03-ux §2.1 record it as unimplemented, and the header comment of `panels.ts` leaves a place for a width field (the state is an object, so only a field needs adding). It goes into the same store as the narrow-screen auto collapse (`d8b62ca`), so also check how the two rules meet when the source panel is widened at a narrow width.

### ~~#86 Same W/H matching guides while resizing (§3.2)~~ ✅ 2026-11-30

> [!note] Implementation (2026-11-30)
> **Premise check.** The guess in the body below was only half right. The snap threshold (`GUIDE_THRESHOLD` ÷ zoom), the overlay (`SmartGuideOverlay`) and `guideSiblings` were used as they were, but the alignment line rendering could not be reused. Equal width is a property of separated rectangles and cannot be drawn as one line, so each matched rectangle gets its own dimension line and `W 160` label on its outer side (`GuidePlan.sizes`).
>
> **It snaps.** The reason is the same as for drag guides (if only lines are drawn, the user still has to match pixels by hand). The pure function `planResizeGuides` (`smartGuides.ts`) holds four rules: look only at the axis whose size changed; for a left or top handle, move the origin while keeping the opposite side fixed; do not snap to values below the minimum size (`minSizeOf`); and at equal distance pick the smaller value. 11 tests lock each rule. Holding `Mod` turns snapping off, as with dragging. RF gives no events for resize, so `Canvas` picks up the modifier keys from pointer and key events. Unlike drag guides, these stay on inside an auto parent too, because what that parent ignores is position, not size.
>
> **Also changed.** `commitResize` compared against the rect in `snapshot.scene` to tell whether the origin had moved. But the preview swaps that scene every frame, so there is no guarantee that the rect at commit time is the starting point (an actual mismatch was not reproduced). The rect at resize start (`resizing.current.start`) is now carried along and used for the origin comparison, restore on cancel, and the fixed-side decision for snapping.
>
> **Real-browser check**: stretching the fixture's `waf` to near its sibling `user` (width 160) commits `w: 160`, and stretching to the same spot while holding `Mod` commits `w: 171`. Shrinking with the left handle keeps the right side at 381 and gives `position: [221, 470], size: {w: 160}`. The dimension display during the drag was checked in the DOM (two `W 160`), but watching it follow frame by frame was not possible because rAF stops in a hidden tab (the verification constraint of 03-ux §4.1). The edit was not saved and was discarded by reloading.

This is the remaining half of smart guides (§4.1, 2026-08-11). It is a different calculation that compares dimensions rather than positions, so it was not included then. Code check (2026-11-30): `smartGuides.ts` has no resize path. The alignment line rendering and snap threshold can probably be reused (a guess). No decision is needed.

### ~~#85 Edge tag and label editing + direction reversal (§8.2)~~ ✅ 2026-11-30

> [!note] Implementation (2026-11-30)
> **Premise check.** The guess in the first bullet below was right. io `setEdgeField` already handles label and tags with in-place replacement (`inPlaceEdgeFieldEdit`), so this work needed only UI (measured: adding a tag to `"a -> b : access #web"` gives `#web #db`, and adding a label gives `| HTTPS`). Labels containing `#`·`|`·`:` also round-trip with 0 diagnostics, and a label with leading or trailing whitespace is promoted to map notation (6 cases measured).
>
> **label and tags.** `EdgeInspector` got a label input and tag chips. The tag chips were extracted into a component shared with the node `Metadata` section (`TagEditor.tsx`). For a merged edge, writing one representative's value wholesale would overwrite the values of the other sources (the same family as #60), so the node multi-selection rules are used as is. Tags are split into two tones, held by all and held by some (`edgeTagBuckets`·`planAddEdgeTag`·`planRemoveEdgeTag`), and a label shows a `Mixed` placeholder when the values differ.
>
> **Direction reversal is a new op, `edge.reverse`.** Composing it from two `edge.set` calls would change the derived id twice mid-batch, and the in-between state could contend for an id with another edge. With one op there is also one inverse (reverse again on the new id). core `reverseEdgeDef` swaps from/to and fromSide/toSide **including whether they exist**, and reverses the order of waypoints. `style` is defined relative to from/to and is left alone, so the arrowhead moves to the other end.
>
> io swaps positions without changing notation. For a string edge, `reverseEdgeString` (core) swaps the two ids while keeping the separator column, and keeps the arrow column only when there is alignment whitespace after the source id. For an object edge, it swaps the source fragments of the from/to values, renames the key when there is only one attachment side, and rewrites waypoints with `setEdgeField`. Items involving an anchor or alias are rejected (core changes only this item, but io would change the shared value, so the two would diverge). Reversing all 14 fixture edges agrees with core, and reversing again returns the original bytes (measured, `reverse.test.ts`).
>
> The studio emits ops with `planEdgeReverse` **from the end of the document backwards**. The ordinal of a derived id is assigned by looking only at earlier items, so reversing two parallel edges from the front makes the second one's id disappear (the ordinal trap of #54). The same function computes the id to select after reversal, so the selection is not lost. The button is queued in the command-style edit line (`editQueue`) and reads its target from the selection at execution time. So a rapid second click reverses the edge produced by the first reversal and returns to the original direction (confirmed in a real browser).
>
> **Real-browser check**: added the tag `https` and the label `Sign-in redirect` to `user → waf` and saw the canvas label and subtitle update; reversed the direction and confirmed that the path is drawn as `waf → user` and the selection follows to `waf->user~0`. Everything was undone back to the fixture bytes.
>
> **Left**: the edge right-click menu of §8.2 needs a context menu primitive first, so it stays in the big features table of [[backlog]]. Two small leftovers (loss of `: default`, round trip of arrow alignment) are written under "Small leftovers not yet filed as items" in [[backlog]].


Of what §8.2 requires of the edge inspector, tag and label editing and direction reversal are missing. Code check (2026-11-30): `EdgeInspector.tsx` has only attachment side, routing, kind and delete, and the implementation status note in 03-ux §8.2 (2026-08-04) also records the three as unimplemented. Right now the only way to edit an edge label is the source panel.

What to look at first when starting (all guesses):

- io's `edgeStringFieldSpan` (#60) swaps out only the field's slot in an EdgeString, preserving hand-aligned columns. The first check is whether `label`·`tags` also take that path.
- Direction reversal changes `from`/`to`, so the derived id (`{from}->{to}~{n}`, R26) changes. The selection has to follow the new id (`planRename` does the same for nodes), and if there are parallel edges on the same pair, ordinals are renumbered too (the ordinal trap of #54).
- For a merged edge, all `sources` are targeted (precedent from #60).
- The edge right-click menu of §8.2 is out of scope because there is no context menu primitive ([[backlog#Big features that are in the spec but not in the code|big features in the spec but not in the code]]).
### ~~#57 `- *alias` items are missing from the source map — a dead zone in §2.2 selection sync~~ ✅ 2026-11-30

> [!note] Implementation (2026-11-30)
> Done exactly as the body describes. When the walk in `buildSourceMap` meets an alias item, it resolves the definition to read id and children, and gives the span of the **alias position** (the two characters `*n`). Descendants inside the alias get the same alias position. Even when parent and descendant spans are identical, the exact-tie rule of `findSpanOwner` (keep the one scanned first) picks the parent.
>
> **There was one trap.** The store's `writableNodes` was `buildSourceMap(...).nodes.keys()`. Merely putting an alias node into the map would turn it into "editable", reviving the defect that #81 had closed (bake writes a position to the alias node, io throws, and the whole gesture is cancelled). So `SourceMap` gained `aliasedNodes` to mark them separately, and `writableNodes` excludes them (`writableNodeIds`). The #81 regression test in `alignment.test.ts` passing unchanged is the evidence.
>
> **Real-browser check**: putting `x-tpl: &tpl {...}` and `- *tpl` in the source panel produced `tpl` on the canvas; clicking that node highlights the `  - *tpl` line (not the definition line), and placing the caret on that line selected `tpl` on the canvas. It was discarded by rereading without saving.
>
> **Left**: an alias node still cannot have its position frozen (the source has no place just for that node). What the 2026-11-30 code check note below says, "its place may change after align or group (a guess)", still holds.


The walk in `buildSourceMap` accepts only `YAML.isMap(item)`. So if a node **item is itself an alias**, the node is **entirely missing** from the source map and both directions of canvas↔source sync are dead (§2.2).

> [!note] Measured (2026-08-02) — the reproduction I first wrote down was **an invalid document**
> `nodes: [&n {id: a}, *n]` → **E202** (duplicate id). An alias duplicates the same item, so the ids collide and it is invalid from the start.
>
> **The real reproduction is the very convention the spec recommends**: the `x-anchors` store in 01-schema §7.3:
> ```yaml
> x-tpl: &n {id: tpl}
> nodes: [*n, {id: b}]
> ```
> It passes with **0 diagnostics**, yet the source map holds only `b` (no `tpl`). In other words, using the notation the spec tells you to use kills selection sync for that node alone.

Split off from #9: #9 was the surface where a **value** is shared, and #56 Phase 2 closed it. This one is the surface where an **item** is shared, so the mechanics differ: to fix it, when the walk meets `isAlias` it must `resolve` and read that map, but the **span must point at the alias position** (pointing at the definition would highlight the `x-tpl:` line).

> [!note] Code check 2026-11-30
> `buildSourceMap` is unchanged (`if (!YAML.isMap(item)) continue` at `packages/io/src/document.ts:159`). The bake of #81 skips this node when it meets it and reports the count in a banner (`apps/studio/src/components/bake.ts:77`·`:179`). That is how the latent defect where the whole gesture was cancelled got blocked, but the node's position is not frozen, so its place may change after align or group (a guess). The cause is still this item.

### ~~#70 The anchor guard judges a **move** as a deletion~~ ✅ 2026-11-30

> [!note] Implementation (2026-11-30)
> A move lifts and relocates the source text (`relocateNode`), so the anchor token goes with it. "Deleting it leaves the alias unresolved" is therefore false for a move, and the only real danger of a move is **an alias ending up before its definition**. The guard was fitted to that danger.
>
> - `removeSeqItemEdit` takes the reason for removal (`RemovalGuard`). A source-text move (`relocate`) does not run the removal guard; after moving, `assertAliasesAfterAnchors` checks that every alias comes after its anchor definition. If not, it rejects with *"move: moving user there would put alias \*lab before the definition of anchor &lab"*. This is where `UNREADABLE` used to be.
> - A move to a place the source text cannot be moved to (a flow sequence etc.) loses the anchor through reserialization, so the guard stays, but the message says "move" rather than "remove item" (`move-reserialize`).
> - A real `node.remove` is still rejected.
>
> **Also fixed**: in the intermediate state of moving a definition node (after removal, before reinsertion), the alias does not resolve, so `toJS` in `parseDocument` threw. `relocateNode` now reads that intermediate state without values (`YAML.parseDocument`). Without this, the move dies with `ReferenceError` even with the guard lifted (measured).
>
> Also checked through the store path: moving an anchor definition node out of its container is applied, and a move that puts an alias before its definition returns `false` with the new message issued as a diagnostic. The tests are the 5 cases in the #70 group of `anchorguard.test.ts`.
>
> **Left**: rebinding, where a move changes which anchor an alias binds to in a document that defines an anchor of the same name twice, is not checked. No such document has ever been seen.


`assertNoDanglingAliases(…, "remove item")` in `document.ts` also applies to `node.move`. Merely **moving** an anchor definition node
to another container is rejected with *"removing anchor &x would leave alias \*x unresolved"*.

And moving an alias node **before** the anchor definition makes the corruption guard emit only `UNREADABLE`, **without
saying why**. The source is not broken (both are rejected): it is a message quality problem.

> [!note] Code check 2026-11-30
> The path where a move is caught by the delete guard is unchanged. When `moveNode` → `relocateNode` removes from the original place, it goes through `nodeRemovalEdit` → `removeSeqItemEdit`, where `assertNoDanglingAliases(…, "remove item")` runs (`packages/io/src/document.ts:1430`). The guard does not know whether it is a move or a deletion.

## Classification at filing: Done

### ~~#65 W308 + waypoints on auto-laid-out endpoints~~ ✅ 2026-08-05

`core.isLayoutPlaced` (shared predicate) · `validate` W308 · `compileEdges` actually ignores them · `waypointEdits.ts` (commit planner). Tests +19 / 2 existing ones migrated (**1448** total) · all 10 mutants detected.

**The spec defined the warning and the ignoring as a pair, but the implementation had neither.** 01-schema §168·§450 says *"if auto layout moves an endpoint of an edge with waypoints, emit warning W308 and ignore the waypoints"*, but measurement showed 0 diagnostics and the waypoints were **used as they were**, so the edge detoured through stale absolute coordinates. The backlog's note "W308 not implemented" was only half right.

> [!warning] ADR 0002's description was wrong — measurement caught it
> It said *"currently they are silently ignored, so the user cannot tell 'why don't my waypoints work?'"*, but they were silently being **used**. The symptom was the opposite: *"why does the edge go somewhere odd?"* The ADR was corrected.
>
> So adding only the warning was not an option: the wording is `"waypoints ignored"`, and if they are not ignored, **the warning lies**. The decision was put in a single core predicate (`isLayoutPlaced`) so that `validate` (warning) and `compileEdges` (ignoring) cannot diverge.

**Turning on just that rule nearly killed the feature**: measured, waypoints were valid on **1** of 14 platform edges and on **0** of 8 in minimal. The spec's premise (*"a diagram whose manual positions are already settled"*) does not hold for these documents, which default to auto layout. The question was whether it is right to kill, this way, a feature that R23 pulled up into v1, and the decision was **(C) the commit creates the premise**.

So creating a waypoint fixes its endpoints where they are now: **not just one endpoint but all free siblings at every ancestor level** (reusing `bakeTargets` from #58: a free container seeds positioned siblings as obstacles, so pinning only one would rearrange the rest). The bake and the waypoint are **one array**, so a single undo restores everything (R35). The banner states how many were frozen.

Places that cannot be made valid even by fixing are **rejected**: inside an auto parent `position` is ignored (W303), so committing silently would leave only dead coordinates. **Removal does not fix anything** (a delete action must not freeze other items' positions).

Along the way, `InteractiveEdge` calling `store.dispatch` directly was changed to **App's callback** (`EdgeEditApi`), so policy, rejection and banner live in the same place as for the other tools.

**Real browser**: select `svcs->rds` → 3 ghost handles → drag one → banner *"Fixed 7 positions in the document to apply the waypoint"* · `✓ Schema valid` (no W308, since they are fixed) · 1 actual waypoint handle + 4 ghosts · a single `Mod+Z` restores the waypoint and the 7 positions together (`Saved`) · console 0. (`encoder->rds` has a path length of 44 flow units, so all ghost handles are omitted: a preexisting geometry condition, and that edge was covered by unit tests.)

### ~~#74 Field deletion → undo loses the notation~~ ✅ 2026-08-05 — patch undo via source snapshot

Tests +13 / 6 existing ones flipped (**1429** total) · all 3 mutants detected.

**The backlog recorded one loss, but measurement showed three.** Round trips were measured with several op types before starting:

| Measured | Loss |
|---|---|
| `position: [280, 20]` delete→undo | `{x: 280, y: 20}` — collection notation (the one that was recorded) |
| `sublabel:` with Korean text, delete→undo | the value comes back quoted: plain → **quoted** |
| `layout`·`tags` delete→undo | reinserted at the **§10.2 canonical position** instead of the original one |

All three have one cause: **the inverse op carries only the value and knows nothing of notation, quoting or position.** So the backlog's three options (notation side table · op type extension · sibling notation heuristic) would each **fix only the first row**.

**A fourth option was chosen** (user decision): a patch history entry carries **the source text just before the edit**, and undo restores it with `ingestSource`. The `source` and `reload` entries **already worked that way**: the remaining one of the three kinds was merged into the path two of them already used. It also fits P1 (the source is the source of truth) better: when doc and source diverge, rederiving the doc from the text is the right restoration.

> [!note] Six "known loss" tests flipped — that is the evidence for this fix
> It happened just as the backlog had written: *"fixing it will show up as those tests breaking"*. Three in `layoutMode.test.ts` · `deletion.test.ts` (deleting and restoring a subtree reserializes it) · `insertionIndex.test.ts` (removing the only child rewrites `children: []` → flow) · `editorStore.test.ts` (column alignment disappears on waypoints promotion→demotion). All were flipped from `not.toBe(before)` → `toBe(before)`.

**Also closed as a bonus: anchors come back.** The inline expansion of ADR 0006 freezes an alias position into a literal, and an inverse op could not restore the `*alias` notation. A source snapshot does (pinned by a test). Undo also **does not report** the loss of anchor sharing **again** (reporting the same event twice would make the banner lie).

**The cost, written down**: every entry carries a copy of the source (a few KB, since it is one document) · the undo path **no longer exercises** `applyOps` inverses at runtime (the equivalence properties in `patch.test.ts` and `document.test.ts` cover that contract) · inverse ops are not stored in history.

**Real browser**: emptied the `sublabel` of `WAF` in the inspector and committed (the key disappears from the source · dirty) → `Mod+Z` → the line returns **byte-identical** (the Korean `sublabel:` value still unquoted) · back to `Saved` · console 0. (CodeMirror does not render off-screen lines, so this was verified with a node near the start of the file; the other two losses are covered by unit tests that compare `store.getState().source` directly.)

### ~~#76 Editing a value of a map-notation edge downgrades the notation~~ ✅ 2026-08-05 — **(a) code fix**

Added a **trigger condition** to the downgrade decision in `setEdgeField`. Tests +9 (**1416** total) · all 4 mutants detected.

**Decision (a)**: §10.1's *"**removing** a field not expressible in EdgeString from an object edge"* is a **trigger condition**, not an after-the-fact state. The implementation looked only at the resulting set of fields, not at what it had done, so changing the `kind` of a map-notation edge once turned the whole item into a one-line string:

```
- {from: a, to: b, kind: auth, label: "Session"}   →   - "a -> b : data | Session"
```

Why (b) was not chosen: the table header says `(no other changes)`, this behavior is excessive in a document whose §10.2 twice cites diff stability as its reason, and **undo restores values and parents but not notation** (the same class of loss as #74). The judgment is written into 01-schema §10.2 as *"a downgrade is triggered by 'removal'"* (the same place as the "clarification" precedent of #50).

The current rule: downgrade only when the touched field is **not expressible** in EdgeString (`waypoints`·`style`·`fromSide` etc.), the remaining set is expressible, and the item has no comment, anchor or tag (the lossless condition of #11 is kept). Deleting an **expressible** field (`label`) is not a trigger.

> [!note] `value === undefined` (is it a removal?) is not checked separately — a mutant taught us that
> It was first written as `value === undefined && !EDGE_STRING_FIELDS.has(field)`, but removing the first clause **broke no test**. *Putting* a value into a non-expressible field leaves that key in place, so `edgeStringIfExpressible` returns `null` anyway, which means the "removal" condition was already included in the expressibility check. Writing it twice creates a spot where only one side gets fixed, so it was removed and the reasoning left in a comment (the same judgment as `verified` in #60).

**This behavior had no test**: none of the 1416 pinned downgrading on a value edit, which is why the defect survived. Now 9 tests pin both directions (value edit → stays a map · removing a non-expressible field → downgrade · removing an expressible field → kept · a remaining non-expressible field → kept · a comment → kept · doc↔source hashes agree in each case).

> [!warning] Real-browser verification was not done — the fixtures have **no map-notation edge**
> All 14 are EdgeStrings, so there is nothing on screen to exercise this path. Making one requires dragging a waypoint to promote an edge (a gesture that is hard to drive by automation), so it was covered in the io layer by **byte-level assertions + hash agreement** instead. The shipped consumers are the inspector's `fromSide`·`toSide`·`routing`·`Remove all waypoints`, and all four are on the "non-expressible field" side, so their **behavior does not change** (the downgrade still happens).

### ~~#66 Inline editing of node labels~~ ✅ 2026-08-05

New `labelEditing.ts` (pure policy) · `NodeLabelEditor.tsx` (overlay edit field) + `modKeyBelongsToEditor` in `keys.ts`. Tests +26 (**1407** total) · all 10 mutants detected.

**There are four entry points with different eligibility**, and this was the real substance of the item: double-click and `Enter` are **leaves only** (on containers, R24 and §3.3 took these for context entry), `F2` is **every node** (assigned unconditionally by §9.1: the only key for editing a container label), and right after `Mod+G` it is the new container (§4.2:587, the spot #59 left empty). Collapsing them into one predicate would make container double-click override R24.

> [!warning] The `Mod+Z` decision that the backlog called "half of this item" **had already been made** — and there was another defect in that spot
> The backlog said: *"In a focused input, `Mod+Z` goes to the browser's input undo, not the store (App's Mod handler returns early for `INPUT`). That decision is half of this item."* The early return is real, and it is an **intentional yield**. The decision was already in place.
>
> The problem was that the yield was **too broad**. It judged by the kind of surface and yielded **everything** for `INPUT`/`TEXTAREA`, so `Mod+S` in the inspector label field never reached the app (measured: `defaultPrevented: false`, the document stays dirty), and for a real user the **browser's save-page dialog** would open at that moment. That is exactly the trap a comment in the contenteditable branch had already warned about (*"if everything is passed through … Cmd+S opens the browser's 'save page' dialog instead of saving the store"*), but the lesson had not been applied on the input field side.
>
> So the decision was changed to judge **by key, not surface** (`modKeyBelongsToEditor`): only `z`·`a`·`g` belong to the editor, while save, panel toggles and collapse are global. The `z` exception for a locked source panel was kept (CM is readOnly, so yielding would make it a dead key).

The edit field is an **overlay** over the node rect (`ViewportPortal` + `zIndex: 5000`): node rendering belongs to `packages/react` and editing is the studio's job, so no edit mode was put into the renderer. The z-index applies the lesson of #63 as is (`ViewportPortal` is `z-index: auto`, so left alone it sits below every node).

The commit rules reuse those of the inspector inputs (`Enter` commits · `Esc` cancels · **blur commits** · IME guard). The reason blur is not a cancel is in the measurement record of §2.2. The edit field handles `Esc` as its own: it is the **first real subject** of #77's contract *"an editing surface owns its `Esc`"*, so that contract did not remain only a design.

**Empty value = field deletion** (`blankAsAbsent`): an omitted `label` shows the id (01-schema §85), so clearing it removes the key from the source and leaves the id on screen. The placeholder shows that id in advance.

**Real browser**: double-click a leaf → edit field opens with the whole value selected (`selStart 0, selEnd 5`) · typing + `Enter` → commit + banner · `Esc` → draft discarded (label and selection kept) · `F2` → edit field opens for a **container** (`cloud`) · double-click on a container body → no edit field, and the breadcrumb becomes `Root › AWS production` · `Mod+S` in an input → `handledByApp: true` + `Saved` (the fixed defect) · 0 console errors.

### ~~#64 Overlap after aligning~~ ✅ 2026-08-05

**It was neither of the two options the item offered.** The backlog said *"add a diagnostic or redistribute perpendicular to the alignment axis"* and recommended the diagnostic, but measurement before starting overturned three things.

**1. A diagnostic is structurally impossible.** Overlap is geometry after layout, but `layout`·`scene` have **no** channel for emitting diagnostics (0 references to `Diagnostic`, confirmed), and `validate` looks only at the document (`ResolvedNode` has no `size`). Emitting a W-code would require opening a new diagnostic source. Besides, if one alignment pours out **21** of them, the diagnostics panel becomes useless.

**2. Redistribution was already implemented.** *"Redistribute perpendicular to the alignment axis"* = the vertical axis of `even spacing` (#62). Measured: after left align leaves 21 pairs overlapping, applying vertical distribution gives **0 pairs**, tidied into one column at x=0. There was nothing new to build.

**3. The real gap was "you only find out after pressing".** Measured (8 top-level nodes of minimal, 240px apart in x, almost equal y): `left align` **21/28 pairs**, `top align` **1/28**. Disaster and harmlessness **split within the same button group**, and that split can be computed before pressing. The "21/28" the backlog quoted was right, but the **meaning** of the number was missed.

So `forecastOverlap` was built and delivered as a **forecast before pressing**: buttons in a direction that would create overlap get an amber border + tooltip (`⚠ Aligning this way overlaps N of M pairs; afterwards, fix it with even vertical spacing in \`Spacing ▾\``). Nothing is blocked (some overlap is intended). The after-the-fact banner also does not stop at a number but names the axis that fixes it: the same convention as #62's distribute refusal message pointing to `Spacing ▾`.

The forecast and the after-the-fact report use **the same function** (`planAlign` calls `forecastOverlap`): with two copies, the warned count and the reported count would diverge, which reads as "the warning lies". A test pins that the two counts agree for all 6 ops.

Tests +8 (**1380** total) · all 8 mutants detected (the mutation that counts edge contact as overlap slipped through at first, so a test "exactly touching is not overlap" was added) · real browser: amber border + warning tooltip on the 3 horizontal alignments, the 3 vertical ones plain (user and waf already share y) · left align → two nodes overlap exactly · the banner names the remedy · applying `Spacing ▾` vertical 24 → overlap resolved · undo returns to `Saved`.

### ~~#77 ESC priority chain~~ ✅ 2026-08-05 (the 6% scrim is left over) · ~~#78 roving tabindex~~ ✅

New `escape.ts` (overlay registry + pure `escapeStep`) · `useDismissable.ts` (shared hook). Tests +24 (**1372** total) · all 18 mutants (8 escape + 10 selectionContext) detected.

**Half of #77 was a bug fix, not a feature.** There were four `Esc` consumers and **0 keyboard `stopPropagation` calls in the entire repo** (measured), so one press was taken by two or more at once. Reproduced and confirmed fixed: select 2 nodes → `E` → open `Layout ▾` → `Esc` = previously **the menu closed and the connect tool turned off too**. Now only the menu closes, and the tool and selection stay (real browser).

The structure was inverted: overlays attach no listener and only **report "I am open"** through `pushOverlay`, and **a single capture-phase listener** in `App` performs exactly one step as `escapeStep` decides and stops the event. Why it must be capture: in bubble phase they compete by registration order, and that order changes every time an effect re-registers (pressing `E` actually flips it). Why the decision was extracted into a **pure function**: this repo has no DOM test environment (vitest `environment: "node"`), so nothing would protect an if-else inside a listener, which is how this defect arose in the first place.

**② Inline editing was not put into the chain**: an editing surface owns its `Esc` (yielded through `yieldsToEditor`). The cost was paid in one place: the number field of `Spacing ▾` has its own `Esc` (close menu). Before, the menu's own window listener received it.

**Duplication was removed along the way**: `LayoutModeMenu`·`SpacingMenu` duplicated the same 24 lines (outside click + ESC), and with two copies it was a spot where only one side would get fixed (which is what actually happened). Merged into a single `useDismissable`.

**#78**: when #61 turned off RF's `nodesFocusable`, tab stops went from **18 → 0**. 0 is not right either: there is no way into the canvas by keyboard. `rovingTabIndex` gives back **1**: only one of the direct children of the current context has `tabIndex=0`, the other siblings `-1`, and anything outside the scope is not a tab target at all. It uses the fact that RF spreads `domAttributes` onto the node wrapper as is (confirmed). That one must be **the same** as the reference point of `cycleSibling`, and a test pins that the two agree: if they diverge, `Tab` sends focus and selection to different places.

> [!tip] Two lines that keep the canvas from becoming a keyboard trap
> §3.1 assigns `Tab` to sibling cycling, so focus cannot be sent out from inside the canvas. So (a) `Tab` interception is **limited to when a canvas node has focus** (elsewhere the browser's default movement applies, so you can reach the toolbar and inspector), and (b) deselection by `Esc` **releases focus** (`blur`). Both are needed for "get out with Esc and move to the next UI with Tab" to work. Confirmed by measurement: `Tab` with focus on `BODY` → UI button (no selection change); `Tab` with focus on a node → sibling cycling (focus and tab stop move together).

We draw the focus ring ourselves (`.react-flow__node:focus-visible`): having replaced RF's node focus, the ring has to be replaced too. Being `:focus-visible`, it does not appear on mouse clicks (the selection ring does that job).

**Left**: the 6% scrim (#77). The reason is written in the table row and the implementation status of §3.3.

### ~~#61 Selection context~~ ✅ **Phase 1** 2026-08-05 (scrim and ESC chain are in #77)

New `selectionContext.ts` (pure policy) + `Breadcrumb.tsx` (§1.4 `Panel` at the top left of the canvas). Tests +65 (**1348** total) · all 10 mutants detected.

**What the backlog had written was wrong in several places — reconnaissance before starting (12 agents) caught it:**

| Backlog | Actual |
|---|---|
| "ESC **4 steps**" (two places: title and table) | §3.3 has **5 steps**. The body correctly said 5 |
| "Breadcrumb (**§1.2**:169)" | The line number is right, but it is **§1.4 Canvas**. The §1.2 top bar table has no breadcrumb row |
| "`Alt+click`·`Tab` = §3.3" | They belong to **§3.1 and §9.1**. #61 is not just §3.3 but a **bundle of §3.1+§3.3+§1.4** |
| (omitted from the list) | **The click row of §3.1** was not listed, and it is the most invasive piece |

> [!warning] #61 was not "adding gestures" but **changing what a click means**
> §3.1 defines a click as *"the topmost among the direct children of the current selection context"*, but `applyClick` **did nothing** to the hit target: that row was unimplemented, and could not be implemented without a context. So clicking `channels` at the root now selects `cloud` (user decision: switch to what the spec says). This is why it went into **the same commit** as entry and breadcrumb: changing only the click would leave no way to select anything inside.

**The spec contradicted itself on three of #61's core gestures, and there was no ruling.** All 40 entries of the R table and the 30 items of 07-critique were checked, and `Alt+click` (cycle through overlapping candidates vs the innermost leaf) · `Esc` (promote to parent vs the 5-step chain) · breadcrumb location (inspector vs canvas) appeared nowhere; only R24 (double-click) and R25 (Alt key) had settled adjacent conflicts. The adoption of ux was recorded as **R41~R43** (grounds: the "escape hatch" paragraph of 02-boxmodel §5 was written on the premise that *there is no context*). Also, the **container pointer-events pass-through model designed in that paragraph never shipped** (measured: the body absorbs clicks with `.af-container-frame`).

**Measurement overturned two reconnaissance reports**: double-click zoom is **inert** today (a real `dblclick` reaches pane→renderer→document, yet the d3 transform changes by 0; a listener confirmed it is not an automation artifact). The cause is unexplained, so `zoomOnDoubleClick={false}` stays set explicitly.

**Two RF mismatches were fixed along with it** (this item did not create them, it **exposed** them):
1. The branch that sets `selected: false` on unselected nodes had **never run** because of the `n.selected === true` condition (`toReactFlow` does not set that key). While the clicked node = the selected node, they happened to agree and it stayed hidden; once the click rule split the two, **two rings** showed.
2. RF attaches its own `onKeyDown` to the focused node and changes its internal selection directly with `Esc`/`Enter` → `disableKeyboardA11y` + `nodesFocusable={false}`. The price was losing the canvas keyboard focus model, so **#78** was filed.

**All confirmed in a real browser**: click rule (root→`cloud`) · click inside the context (→`app-server`) · `Alt+click` deep · double-click enters one level + selects the child under the cursor · `Enter`/`Shift+Enter` · `Tab` cycles in document order · `Mod+A` 4 items · `Esc` in 2 steps (deselect→exit) · all 4 breadcrumb segments hittable + jump from a middle segment · leaf refusal message · **rubber band filter** (even when the band catches all nested nodes, only `user·waf·cloud` remain; `panned: false` confirms it is not a pan).

### ~~#75 A `default: true` view is not applied when the document is opened~~ ✅ 2026-08-04

01-schema §218 defines a view's `default` as *"the initial view when the document is opened. At most 1 may be true (E208)"*, and E208 even checks uniqueness, but **no code read it**: the store started with `activeViewId: null` and nothing filled it, so even though the fixture had `auth-view … default: true`, the studio always opened on `All`. `initialActiveViewId(doc)` was wired into `load`.

**Only one boundary needed judgment, and it was settled as `load`.** A reload (`applyReloadTransition`: adopting an external change · conflict resolution · reload undo/redo) is **an update of the same document**, so it keeps the view the user chose. View switching is session state that does not make the document dirty (§9), and it would be more surprising if the view being looked at bounced every time an agent edited the file. Conveniently, **opening a file has App create a new store and `load`** it (the file open path in `App.tsx`), so there is no room for the previous document's session state to leak in, and `load` is exactly "when the document is opened".

> [!note] One hole that came along — `pruneActiveView`
> Since `activeViewId` had effectively been `null` until now, the store had nothing to clean up a **dead active view id** (`pruneHidden` only sweeps `hidden`·`sessionCollapsed`). #75 makes it **non-null as soon as a document opens**, turning this into a common path: if you change the `id` of the active view in the source panel or delete that item, no chip in the toolbar looks active and the status bar shows the name of a view that does not exist (a symptom already measured for `view.remove`). It was added next to `pruneHidden` in `recompute`.
>
> **The value it falls back to is `null`, not "the new default"**: rename and delete cannot be told apart, so trying to follow a rename could drag the user to an unrelated view on delete. It follows the precedent `deleteView` in `App.tsx` had already chosen, and that explicit reset was **kept**: the prune is inside `recompute`, so it is skipped along with the pipeline when the document has a blocking error.

**One existing test was using this defect as its baseline**: *"setActiveView changes only the Scene projection"* in `editorStore.test.ts` was getting "no `dimmed`" for free right after `load`. That was not the subject of the test but the defect of the time, so it was changed to state the `All` baseline explicitly with `setActiveView(null)`. The `setActiveView` workaround in the `folded()` helper left by #60 was also removed, and instead **the fact that merely opening attaches the view was nailed down with `expect`** (if #75 regresses, every test using that helper loses its merge).

Tests +17 (**1283** total) · all 7 mutants detected (one, the `all` exception, slipped through at first, so an R21 symmetry test was added) · real browser: on opening, the `Auth` chip is active · `View: Auth` · `Saved` (not dirty) · out-of-focus items dimmed · pressing `All` clears it and reloading brings back `Auth` (the initial value is not forced) · 0 console errors.

### ~~#60 Bulk kind change for multiple edges + `EdgeInspector` representative-comparison bug~~ ✅ 2026-08-04

New `edgeEdits.ts` (pure policy) · `KindPicker.tsx` (shared widget extracted from the §8.1 palette chip). `EdgeInspector` gained a kind row, and **every field** moved to a path that judges each target separately. `MultiInspector` gets an `Edge kind` section **independent** of the node section: it appears even when only edges are selected.

**The defect was real and worse than the spec.** "0 ops if the representative already has the value", as the backlog recorded, was right, but there was also the opposite direction: if only the representative differs, **targets that do not need it are rewritten too** (measured with `fromSide`: `top` → 0 ops, `auto` → 2 where 1 would do). Now `planEdgeFieldForAll` judges each target and skips only those that already have the value.

> [!warning] This item dragged out **two io defects** — both on paths that already shipped buttons take
> **(1) Value reserialization destroys hand-made alignment.** `setEdgeField` rewrote the whole EdgeString, so `"user -> waf       : access"` became `"user -> waf : data"`. The fixture is a document with 14 lines of aligned columns, so changing a kind once broke the alignment of that line only, and **undo restores values and parents but not the whitespace** (§10.2 diff stability already gives the same reason for `vec2` notation). A new `core.edgeStringFieldSpan` **splices only the field's slot**: the candidate is reparsed and adopted only if exactly the intended field changed to the intended value (`verified`); otherwise it returns `null` and falls back to reserialization (insertions, deletions and grammar-breaking values all go there).
>
> **(2) An anchored EdgeString bypassed ADR 0006 entirely.** `setValueRange` returned `null` for a scalar, so `planAnchorWrite` judged it `PLAIN`, and so **with the alias sites not expanded**, core changed one place and io another: the two ledgers diverged **with 0 diagnostics** (measured: core `call` / io `auth`). Fixed by adding a scalar branch (`expandedAliases: 1` + hash agreement confirmed). What #9 closed was the **map value** surface; EdgeString lay outside that net.

**Real-browser check**: single change · bulk change (mixed display · `describeEdgeKind` banner · refusal message when the value is already the same) · **merged edge**. The fixture produces no merge (collapsing any container never yields two of the same `visFrom/visTo/kind` pair), so `clips -> rds : data` was drawn with the connect tool and `svcs` collapsed to make 2 `sources`: applying `auth` changed **both document lines together** and preserved the column alignment of the existing line. Everything was restored to the fixture bytes with `Mod+Z`.

What branched off from here: **#75** (`default: true` view not applied) · **#76** (editing a value of a map-notation edge downgrades the notation).

### ~~Tab B outline + individual hide (§1.3 · §5.6)~~ ✅ 2026-07-31

New `outline.ts` (pure tree model) · `reparent.ts` (reparenting policy planner) · `OutlineTab.tsx` (UI) · `canvasApi.ts` (command channel). Built the manual hide facility with `ViewState.hidden?` + `computeManualHidden`, and added the status bar counter and `H`/`Shift+H`.

**The premise before starting was wrong again**: what I had written above, *"reuse `dropTargetAt`/`insertionAt` as they are"*, was not true. All 9 exports of that file carry geometry in their contract. The conclusion (no geometry work) was right, but for a different reason, and what was actually needed was exporting two private functions. Running reconnaissance first caught it before starting.

**Removed duplicated policy**: the reparenting policy lived only inside `Canvas.handleNodeDragStop`, a spot that would become two copies as soon as a second consumer appeared. It was extracted into `planReparent`, which the canvas uses too. The only difference is the anchor (mouse position vs current position).

Details in the implementation status of §1.3 tab B and §5.6 in [[03-ux]] · [[IMPLEMENTATION_STATUS]].

### ~~Connect tool (E) — there was no way to create edges on the canvas~~ ✅ 2026-07-31

New `planEdgeCreation` (`apps/studio/src/components/edgeCreation.ts`) + canvas, palette and key wiring. The node side was in place (#34·#37·#42·#47), but **the only way to connect a relationship was typing source**: there was neither `onConnect` nor `edge.add` in the UI.

There is one more rejection reason than in the spec (ancestor↔descendant = **E211**). For each reason, "what diagnostic would have appeared had it been let through" is checked by running it through the actual writer: if policy and validation diverge, the pair breaks and it gets caught. Details in the §8.1 implementation status of [[03-ux]] · [[IMPLEMENTATION_STATUS]].

**Self-review caught 2 of my defects before the commit**: `E` was dead with a Korean input source (a trap `Mod+\` had already hit, but the lesson was locked inside a private function of `panels.ts` → shared via `keys.ts`) · resize handles stayed live during the connect tool, so a border click became a resize. This session's failure pattern held again (tip below).

What remains is only the **drag (port dot) path**, which needs a decision, so it was filed as #49.

### ~~#34 A drop into an auto-laid-out container must be an insertion index, not coordinates~~ ✅ 2026-07-30

New `autoInsertionIndex` (`apps/studio/src/components/insertionIndex.ts`) + `planNodeCreation` wiring. Compares midpoints along the main axis (row=x / column=y / grid=row band, then x). Both regression criteria are pinned by tests (left of the first child → 0, right of the last child → number of children). Details in [[IMPLEMENTATION_STATUS]].

What this **exposed** was promoted to the items below: #37 (insertion line UI) · #38·#39 (2 io mid-insertion defects, on a path #34 activated for the first time) · a negative index measurement added to #11.

> [!note] Two expectations that were wrong
> - "Doing #34 means touching coordinate conversion again" (the reason for bundling #35): **it did not.** Comparing only observed rect midpoints needs no `contentOffset`. The two items are independent.
> - "A pure function next to `planNodeCreation`": it was split into a **sibling module** in the same directory. The 4 later consumers have nothing to do with the palette, so keeping it inside the palette policy module would drag the palette catalog into their import graph.

> [!warning] A trap the first consumer of this function (canvas drag reparent) will step into — not blocked by a parameter, only left as a comment
> The `index` of `node.move` is relative to the list **after removal** (`core.applyOps` processes it as remove → insert). When moving a child **later** within the same parent, passing the `autoInsertionIndex` return value as is **inserts it one slot early**, because the dragged node is still in the sibling list. Either count with the dragged node removed from the siblings (`exclude`) or correct the return value.
>
> The `exclude` parameter was **deliberately not added**: #34 has no caller, so a test would pin in advance a contract nobody uses. Design it together when the consumer lands. At that point `containerAt` also needs to **exclude its own subtree** (02-boxmodel §36, cycle prevention): that is not the responsibility of `autoInsertionIndex`, and assuming this function will do it leads to dropping into one's own descendant and creating a cycle.
>
> Look at this too: there is an observation that a `node.move` round trip **does not preserve the source byte for byte** (violates P6). `node.add`+index was confirmed to preserve it, so #34 itself is safe, but this needs checking and fixing before reparent lands.

## Classification at filing: Spec implementation (missing features)

### ~~#37 Drop feedback — blue inset highlight + insertion line~~ ✅ 2026-07-30

`dropPreviewAt` (`insertionIndex.ts`) + `DropPreviewOverlay` (`Canvas.tsx`, `ViewportPortal`). During a drag, it draws a **blue inset highlight** (03-ux §1.3) on the drop target container and, for an auto parent, a **2px bar** (02-boxmodel §132) at the insertion position. Details in [[IMPLEMENTATION_STATUS]].

> [!note] I had mixed two things when filing the item
> Rereading the spec, they are distinct: what **03-ux §1.3 (line 93)** requires of the palette path is *"the drop target container gets a blue inset highlight"*, while the *2px vertical/horizontal bar* of **§3.4 (line 466)** is specified **for dragging an existing child** (reorder mode = #42). Naturally so, since at the time the spec was written a palette drop had no index meaning: #34 changed that.
>
> So **both** were added, because they complement each other: the highlight says "into this container", the line says "at this position". The line geometry was made a pure function (`InsertionLine`) that §3.4/#42 will reuse as is.

### ~~#40 Container sublabel — layout reserves 44 but no renderer draws it~~ ✅ 2026-07-30

**The renderers did not comply with the spec**: layout's +16 is right. The header band now draws the whole header and outputs the sublabel text (both canvas and export). Details in [[IMPLEMENTATION_STATUS]].

> [!note] My filing text "neither side has a basis in the spec" was wrong — there were four lines of basis
> | Basis | Content |
> |---|---|
> | Schema | `sublabel` is a field common to nodes: container + sublabel is a **valid document** (measured 0 diagnostics) |
> | 02-boxmodel §8 | `headerH = ... (+added for sublabel)`: makes no distinction between containers and leaves |
> | 02-boxmodel §8 | *"when the header **grows to 2 lines**, only contentOffset grows and the children's relative positions are unchanged"*: the coordinate system was **designed for** a 2-line header |
> | 03-ux §1.5 | Container inspector = **"same as leaf + `layout`"** → sublabel is editable. The implementation agrees (`NodeIdentitySection` renders unconditionally) |
>
> In other words, choosing "do not draw it" would have required changing **both** the coordinate system design of §8 and the inspector contract of §1.5. And the user could already enter it in the inspector, yet the text appeared nowhere with 0 diagnostics: what they entered silently vanished.

**Side effect: #35's "do not merge them" was lifted here.** The basis for that judgment was "the renderer ignores the sublabel addition and draws 28", so the 28 for rendering and the 44 for coordinates really were different quantities. Now all three use **the same quantity**, so `headerHeight` was moved up to `@archflow/core` (everyone depends on core, and depending on layout would pull elkjs into the elk-free bundle). The only remaining difference is that the coordinate system adds `padding.t`, and layout owns that.

### ~~#41 Outside header labels are not unioned into the export bounds (S8-C)~~ ✅ 2026-07-30 — **vertical only**

The bounds in `compile` now union the outside header band. Details in [[IMPLEMENTATION_STATUS]].

> [!note] My filing text "evaluating a way to measure text width comes first" was only half right
> **Vertical overflow needs no measurement.** export draws an outside label at `baseline = rect.y − 6` and aligns x within `[rect.x, rect.x + rect.w]`: that is, **it always overflows vertically (no measurement needed) and overflows horizontally only when the label is wider than the box (measurement needed)**. `headerHeight` (the function #40 moved up to core) gives the vertical share exactly.
>
> Measured reproduction: `bounds.y === box.rect.y` (band share 0) · with `padding: 24` the ink top is −16.4 vs viewBox −24 → not clipped · with `padding: 0` the viewBox is 0 → **clipped**. It was a coincidence that depended on the default padding.

**It does not reproduce with the fixtures**: the top of `cloud`'s band (574) is already inside bounds widened by other nodes (bounds.y 470). So the golden stayed silent, and the regression test uses a synthetic document.

### ~~#48 Horizontal label overflow~~ ✅ 2026-08-01 — canvas uses clip + tooltip, export compresses with `textLength`

Fixed the canvas part: the container header label is **truncated** to one line (same as what `LeafNode` does for leaf labels) + the full text in a `title` tooltip. So on the canvas a label exceeds neither the band nor the box. Details in [[IMPLEMENTATION_STATUS]].

> [!warning] The "leading option" I had written leaned on a rule that was never adopted
> I wrote *"§8 already specifies `maxAutoWidth` + ellipsis for auto width: applying that rule to outside headers too would remove the overflow itself"*, but **02-boxmodel:182 had nailed it down itself**: *"`sizeMode` · `minSize` · `maxAutoWidth` do not exist in the final schema … in code, `types.ts` wins"*. That sentence at §8:174 is a discarded proposal, and `headerMinW`·`maxAutoWidth` exist in neither the implementation nor the schema.

> [!note] What remains is **export only, and clip is the wrong answer in export**
> The same overflow gets different treatment in the two renderers, because **one is interactive and the other static**.
> - **Canvas**: clip is right. The full text can be read in the tooltip, and without truncation the label wraps, goes past the band and **invades the child area** (measured: with a long label, header `scrollHeight` 28 → 42, 14 past the 28 band into the parent padding. At 3 lines it reaches the first child (44)). The renderer was breaking S8-A, which §8 calls "impossible in this coordinate system".
> - **export**: with clip there is **no way** to read the cut characters (a static SVG has no tooltip). In static output, a label that overflows slightly is better than a truncated one → **widening the bounds is right, and that needs measurement**.
>
> So the decision narrowed from "clip or measure" to one question: **"do we add a way to measure text width?"**

> [!note] **Decision: (c) delegate to the renderer — no measurement is added** (2026-08-01)
> However, `(c)` has two branches, and **the note above already rejected one of them**:
> - **clip / `clip-path`** — ✗. A static SVG has no tooltip, so there is **no way to read** the cut characters. Exactly the argument of the note above.
> - **`textLength` + `lengthAdjust="spacingAndGlyphs"`** — ✓ adopted. The renderer **compresses the glyphs to fit the given width**. Nothing is cut, so the full text can be read, and since we do not measure the width, **determinism is kept** (same input → same SVG bytes). It means adding two attributes to the single `text()` function in `packages/export/src/svg.ts`.
>
> **Cost**: if a label is much longer than its box, the glyphs get squashed and look bad. The judgment is that this beats being cut off and unreadable, and branching automatically on "how squashed" would need measurement after all, so that line is not drawn. The canvas keeps clip + tooltip as now: **it is right for the two renderers to have different treatments** (one interactive, one static).
>
> To check during implementation: `textLength` can only be used if the width is **known**, and the header already has `r.w` (the box width set by layout). This is **using a given value**, not measuring, so it does not introduce measurement. The golden SVG snapshots change, so update them along with it.

> [!note] ✅ **Done 2026-08-01 — but (c) had one more branch**
> `textLength` forces an **exact** advance width: attached unconditionally, short labels **stretch** to fill the box.
> So an "does it overflow" decision is needed, which is exactly the measurement we had decided not to add.
>
> Solution: a **constant-table estimate** (`estimateTextWidth`). It reads no font metrics, so determinism is kept (same
> input → same bytes), and if the estimate is wrong, the only cost is "compressing or not compressing a borderline label":
> nothing is cut or broken. The key is counting **Hangul and CJK as full width**: a uniform `0.6` estimate would
> have seen this repo's Korean labels as 40% narrower and **missed the very ones that overflow**. The same file already
> had `label.length * fontSize * 0.6` (edge label background), so estimating is not a new practice in itself.
>
> **Not only headers were fixed**: leaves have the same problem (layout does not measure text, so leaf auto width is
> the `defaultSize` constant). label, sublabel and endpoint all get the same decision.
>
> Measured (real-browser `getBBox`): the fixture's `Live captions (AWS managed)` label, then written in Korean, had a natural width of **189.4px**
> against an available width of **172px**: it overflowed by 17px. Now it is drawn at exactly 172px and **not a single character
> is cut**. Other labels are untouched (golden snapshot bytes unchanged). The `MeasureContext`/`createMetricMeasure(FontMetricsTable)` designed in 04-architecture is not implemented. Going around with `<clipPath>` is also possible, but export has a compatMode practice of avoiding `<marker>` and drawing directly in coordinates (06-export §4.1), so bringing in a feature of the same class would need a judgment.

### ~~#22 Implement `layout.justify` (main-axis distribution)~~ ✅ 2026-07-31

`placeManual` reads `justify` and distributes the free space on the main axis (`start`/`center`/`end`/`space-between`). It is also exposed in the inspector: the only reason it was hidden was "the engine does not read it" (03-ux §1.5). The **unimplemented marks were removed** from 01-schema and 03-ux. Details in [[IMPLEMENTATION_STATUS]].

**Two boundaries**: it applies only when `size` is fixed (with auto the free space is 0 by definition, and the size is derived from the placement result, which is circular, so it is **structurally** ignored under auto and the inspector says so). And it is **row/column only**: grid has the same boundary as with `align`.

### ~~#18 New render path for badges (or decide to remove it from the spec)~~ ✅ 2026-07-31 — **neither was done**

Decision: neither build a render path nor remove it from the schema, but **report it with W309**. The full reasoning is in the decision note in §3.1 of [[01-schema]].

**Two reconnaissance findings overturned the decision.** My hypothesis was *"if layout reserves space for badges and nobody draws them, it is the same situation as sublabel (#40)"*, but **both halves were wrong**: (a) 02-boxmodel **reserves no** geometry for badges (§8 header height looks only at `sublabel`, and leaf auto size is just the variant's `defaultSize`). The only mention of badges in that file is inside a block that states itself *"this sketch is not a contract"*. (b) **03-ux §1.5 had already written this decision down**: *"badges are deliberately excluded … they will be added when a render path exists"*.

So the situation differs from sublabel. There the basis had four lines (schema · §8 coordinate system design · §8 header line count · §1.5 inspector contract) and the verdict was "the renderers do not comply with the spec". Here the basis is **one row in a field table**, and no document that defines the v1 scope includes badges (not a single line in 00-DESIGN §3 include/exclude · R1~R40 · the 09-verification acceptance criteria). The `PlacedBadge` that 06-export references has no definition anywhere in the repo or docs.

**The real remaining problem was the silence**: it is in the schema, types, `KNOWN_KEYS` and the `node.set` field union, so it passes validation cleanly while nothing appears on screen. Whether a person or an agent writes it, it vanishes with 0 diagnostics. This repo already reports "written but has no effect" with warnings (W302·W303·W304), so it was put in that class.

**There was one more of the same class**: `icons.inline` also exists only in types and schema with 0 consumers. So W309 points at a **class**, not a single field.

### ~~#15 Add a reset-to-default slot to the edge routing segments~~ ✅ 2026-07-31

A `Default` slot was added in front of the segments. That slot is a **sentinel that exists only in the segments**, and it goes to the document as **deletion of the `routing` field** (`inheritAsAbsent`).

Why it differs from `Auto` for attachment sides: `auto` is a real value in the schema, so writing it in the document is still valid (the projection expresses "better not to write it"), but routing has **no value** that means "leave it to the kind": only absence means that.

**What was blocking it was the model, not the UI.** The segments read `def.style.routing`, but that is the **effective value** with the kind default overlaid, so it is always filled and cannot express "the document did not write it". The two were separated by carrying the **document value** `routing?` as an optional field on `ResolvedEdge` (R9, non-destructive). When absent, the label also shows `(kind default: orthogonal)`.

Measured: in the `Default` → `Straight` → `Default` round trip, io promoted the string edge to an object and then **downgraded it back to an EdgeString** (§10.1 promotion/downgrade symmetry): it returns exactly to the source `"svcs -> rds : data"`.

## Classification at filing: needs a decision first

### ~~#32 The editor↔store identity assumption breaks on CRLF sources~~ ✅ 2026-07-30 — **option B (preserve on round trip) adopted**

CodeMirror normalizes `\r\n` → `\n` when creating a document (DefaultSplit of `Text`, measured: `"a\r\nb\r\nc"` 7 characters → doc 5 characters). So opening a CRLF file leaves **the editor text permanently different from the store source** (measured on the fixture: store 4267 / doc 4167, 100 CRs). `SourcePanel` uses string identity between the two as the basis for several decisions:

1. The candidate guard of `syncCaret` is always true → **§2.2 reverse direction (source caret → canvas selection) is completely dead**
2. `candidateRef` is always true → **dirty stays true forever** ("Unsaved" never goes away) + a conflict banner on every external change
3. The early return of the `[source]` effect never fires, so the full text is replaced on every store change
4. The `appliedRef` comparison also mismatches forever → the "my own commit came back" skip is void

> [!note] The crash was already fixed
> Clamping the caret to the store length created an anchor outside the document, so `checkSelection` threw a synchronous RangeError → empty `#root` + loss of unsaved work (`b4bcd73`). `83ece81` switched to minimal range replacement and removed that class at the root.

**Adopted: option B (preserve on round trip).** A (normalize comparisons only) violates P6 head on, and C (CRLF read-only) kills the feature for Windows files. B is also the most conservative choice, keeping the bytes on disk as they are.

**Boundary = the point where `EditorStore` faces the disk.** **Inside the app only LF exists**: on the way in from disk (`load`·`externalChange`), `detectEol` takes the EOL off as a document property and `toLf` folds the text. The only way out is `save()`, where `restoreEol` turns it back. Knowledge of EOL lives only in `packages/io/src/eol.ts` + one `eol` field in the store.

**Why the boundary is on the outside rather than inside (SourcePanel)**: that way the defect disappears **without changing a single line** of the four identity comparisons in `SourcePanel` (because store source == editor doc is true again). Putting it inside would institutionalize two offset domains in the very file with a crash history, and the io insertion defect would have to be fixed separately, giving the EOL policy two owners: the failure pattern of #35.

> [!note] 5 corrections from measurement — the defect list above was not accurate either
> 1. **Defect 1 was not "completely dead".** The offset error is the accumulated CR count, so it is **proportional to the line number**: definitions near the start of the file are still right and later ones slide into neighboring spans (6 of 18 wrong).
> 2. **The reproduction text of defect 2 was wrong.** Right after `load(CRLF)`, `dirty === false` (the status bar does not immediately read "Unsaved"). The exact symptom is "the candidate does not disappear even after reverting with CM undo to be identical to the store".
> 3. **A fifth defect nobody had written down.** On a CRLF file, `minimalChange` in the `[source]` effect replaces **98.3%** of the document, but the common suffix takes the last newline, so **the insert ends in a lone `\r`** → CodeMirror splits on that CR as a line break and **the editor gains one blank line** (3667→3668 characters, 101→**102 lines**). That is, after opening a CRLF file the editor content does not differ from the file "only in CRLF" but **has one extra character**, and the first source edit commits that text.
> 4. **The rejected option A was already running silently.** Today the first source edit takes the 100 CRs in the store source to 0, and saving turns the disk into LF. (With no auto save, nothing broke without a user edit.)
> 5. **A CR-only file does not die silently but fails loudly**: `load` gives `doc === null` + `E000`. With `"\r"` added to `Eol`, it now **loads normally with 0 diagnostics and is restored byte for byte on save**. Without it, the store source stays folded to LF and a single Mod+S destroys bytes that are preserved today.

**2 honest costs**: a file with mixed line endings is **healed** to the dominant EOL on first save (the only intended exception to P6: archflow itself was the only producer, and this change stops that production). And the YAML in the export HTML embed is always LF.

**Note on test fixtures**: the repo has **no** `.gitattributes`. Committing a CRLF fixture file could let line endings change on checkout, so tests read an LF fixture and derive the variant **at runtime** (first folding with `toLf`, then transforming, so it is independent of the checkout state).

Reproduction: `perl -pe 's/\r?\n/\r\n/' fixtures/platform.arch.yaml > /tmp/crlf.arch.yaml` → opening it with Open file, the status bar immediately reads "Unsaved", and moving the caret in the source does not change the canvas selection.

### ~~#50 io rewrites the `position: [x, y]` shorthand as a map~~ ✅ 2026-07-31

`styledValue` (`packages/io/src/document.ts`) **keeps the source's collection kind** on replacement: a sequence stays a sequence and a map stays a map, down into arrays (`waypoints`). A newly added key has no source to preserve, so it is a flow map as before.

> [!warning] Two of the grounds I wrote for this item were wrong — found out after starting
> 1. It is not a **"P1 violation"**. P1 says "the source is the source of truth", and the clause forbidding notation normalization is §10.2's `follow the collection style` (= an edit does not change the notation a person chose), but that, as ADR 0004 states, deals with **the block/flow axis of sequence item edits**. It is a different layer from value notation.
> 2. I wrote **"undo does not restore bytes"** as if it were a contract violation, but no clause in the spec requires byte identity on undo. The actual ground is **diff stability**, which §10.2 puts forward twice: normalizing notation mixes punctuation changes into a diff where only values should change.
>
> And **§10.1 had already settled something**: *"node drag … flow style `{x: 120, y: 340}`"*. Reading this as "write a map" would make this fix a spec violation. The gate in `tests/goal.test.ts` read it exactly that way, pinning `position: {x: 300, y: 40}` with the comment `io writes a flow map, §10.1`.
>
> **I reread it**: in YAML, `flow` is the **inline/block axis**, and the shorthand `[120, 340]` is flow too. When this document means the collection kind, it writes `flow map`·`flow sequence` separately (the §10.1 edge promotion row, the §10.2 `collection style` entry), while the drag row says only `flow style` and gives a map **as an example**. So the inline requirement is kept as is, and it was handled as a **clarification** that resolves only the ambiguity left by the example: that judgment and its grounds are written in §10.1 and §10.2. The `flow map` comment in the gate was an interpretation that went beyond the spec wording.
>
> This is a point where judgment can differ, so to state it: the counterargument "normalizing to one notation is simpler" also holds. Reverting takes one line of `styledValue` wiring and 3 places in tests.

Exposed along the way: the same defect existed in `size`, and also **inside the `waypoints` array** (my item mentioned only `position`). Values written across several lines being folded inline was left: #51.

Tests: `packages/io/src/valuestyle.test.ts` (22 cases): 6 notation preservation + 4 size + 4 waypoints + **5 guards** (3-key object · non-coordinate object · non-finite number · sequence that is not 2 elements · non-numeric sequence) + 2 whole-fixture diffs. All 8 mutants detected: the first sweep caught **only 1**, so the guard tests were added then.

### ~~#51 Values written across several lines are folded inline~~ ✅ 2026-08-06

`blockLines` (pure) + a block branch in `replacePairValueEdit`. Tests +19 (**1490** total) · **12 of 17 mutants detected** (four survivors below).

> [!warning] This was not a matter of notation taste but **silent information loss** — the item was mischaracterized
> The old path replaced `[colon+1, valR[1])` to pull the value up onto the key line, and in doing so also erased
> what was between the colon and the value. Measured: `position: # hand-tuned value` (end-of-line comment) · `position: &p` (anchor) · `position: !!map`
> (tag) **all vanished**, with 0 reparse errors, so the corruption guard stayed silent. A flow value on the same line was replaced in
> place and was fine, so **the loss was asymmetric, occurring only with block values**. Writing a block as a block leaves the key line
> completely untouched, so all three survive: that is the real achievement of this commit.

**"Low priority because the fixtures have no block positions" was also wrong**: by grep there are indeed 0 hand-written ones, but **we create them**: node creation (§10.1) appends in block style, so a new node's `position` is a block, and dragging that node once folded it (confirmed in a real browser: create from palette → `position:` on 3 lines → still 3 lines after drag, only the numbers change `300,306 → 339,332`). Two writers in the same document had opposite polarity.

**The four surviving mutants are mutually redundant guards**: `!sameLine` · `!isAlias` · the source of the decision (`pair.value` vs `old`). Deleting just one is covered by the rest, so tests cannot catch it; deleting **three together** plants the block body at an alias position and the tests catch it (confirmed). The redundancy was kept because the failure path is silent.

**Not done**: comments and anchors **inside** a block value (impossible as long as it is reserialized; they vanished before too, the #52 family) · source **key order** (flow never preserved it either, pinned by a test) · #80 below.

### ~~#81 A drag rearranges the whole document — position gestures moved to the draw.io model~~ ✅ 2026-08-06

**User report**: *"When I move one component, the rest rearrange along with it far too much. It has nothing to do with my intent, and the result is not harmonious either."* Measured (`platform`, 20px drag): `app-server` → 11 nodes shift, the `live-captions` subtree moves **902px**. The cause: **15 of the 18** nodes in this fixture are placed by ELK with no position, and the drag commit writes `position` to **only the one dragged node**, changing the ELK input wholesale.

**Adopted model (draw.io)**: Figma and draw.io have no "automatic rearrangement": the engine computes once when asked, hands over positions and steps back. So **a gesture with position intent fixes (bakes) the siblings that would shift at their current spots before writing its position**. The text path (YAML authoring, agents, source panel) never bakes, keeping the benefit of auto layout. A drag inside an auto (row/column/grid) parent is already a reorder and unaffected, like a Figma Auto Layout frame.

> [!note] This repo was already more than halfway to this model
> Of the paths that write positions, **five already bake**: align/distribute (#58), spacing (#62), group (#59), layout conversion (#63) and waypoints (#65). What was missing was only **the most frequent gestures** (drag, resize, create, reparent). This is not a new architecture but the completion of an existing principle.

**Adversarial review (15 agents) caught 3 regressions** — things that would have shipped had it been implemented as planned:

| Confirmed defect | Measured |
|---|---|
| **An alias item node permanently voids the gesture** | The spec-permitted `x-tpl: &n` + `nodes: [*n]` node is not in the source map (#57), so the moment bake tries to write it, it throws and **atomicity cancels the whole array**. Retries keep failing. **Already latent in the 5 existing consumers** |
| **Hidden siblings are left out of the bake** | The `!n.hidden` filter in `rectOf`. Dragging while something is hidden (H) → the hidden sibling is rearranged out of sight |
| **The resized node itself jumps** | With the exclusion rule written as "the dragged node", in a resize the node itself becomes the only auto one and jumps 192px |

Dismissed concerns: drag during session collapse (collapse does not rerun layout, so positions are the expanded values) · N-op offset collision · anchor damage · #63 conversion conflict · performance (amortized after the first drag).

**Done** ✅ 2026-08-06 — A (R32, coords merge only) · B (shared predicate repair) · C (drag, resize, create, reparent wiring) · D (back-to-auto-layout toggle + overlap forecast). Three commits: `8d8cf30` · `a2edf6d` · D.

**C result** (real browser): dragging `app-server` 27px gave **0 displacements outside the subtree** (previously 902px) · banner "Fixed 4 positions in the document so that nearby nodes stay in place — Mod+Z to undo" · **no banner on the second drag** (already frozen: effectively once per document) · two `Mod+Z` presses restore everything (`Saved` · the frozen positions are gone too) · console 0.

**D result**: the inspector's `Placement` section is no longer read-only: `Back to auto layout` on the position row (that node) and `Children with a fixed position: N · Clear all` on containers. The rule is the same as `Auto/Custom` for `size` ("auto" = **delete** the field). Measured: reverting a document frozen by dragging makes it **exactly equal to the original bytes**. And the overlap avoidance a frozen level loses is forecast **only when overlap increases** (before/after comparison of `countSiblingOverlaps`: pre-existing overlap is not this gesture's fault).

**Left**: nothing. `#79` (the camera trio) is closed too. `#82` was **refuted** (below): a baked level turned out to be more stable.

### ~~#82 A node added by text to a fully pinned level has nowhere to go~~ ❌ Refuted 2026-08-06

**It was a guess, and it was wrong.** I had written down the scenario from the adversarial review as is (original: *"it is the only free node, so it is
placed near the origin … falls into a corner or sits somewhere that ignores the edges"*), but on reproducing it, the **opposite** happened.

**Measured** (`platform`, after baking 4/4 of the `cloud` level, adding a node without a position via `node.add`):

| Situation | New node position | Overlap | Existing siblings pushed |
|---|---|---|---|
| **All pinned** | `(16, 750)`: right below `rds` (16,618), 48px gap | **0 pairs** | **none** |
| Control (0 pins) | `(196, 618)` | 0 pairs | **2 by 180px** |

That is, **a baked level is actually more stable**: the pins stand as obstacles, so R36 push-apart puts the node in the empty
spot beside them, and not one existing sibling moves. 0 diagnostics.

**One fact remains** (no fix needed): adding an edge (`rds -> newbie`) along with it gives **the same position**: with only
one free node at that level, ELK's edge-based layering has no room to intervene. The result is already
reasonable, though (it happens to be right below `rds`, the other end of the edge), so it is hard to see it as a problem.

### ~~#80 `view.upsert` reserializes the whole thing without looking at the source notation~~ ✅ 2026-08-07

Existing view items now get **minimal field-level edits** (`upsertViewFields`). Tests +7 (**1537** total) ·
all 8 mutants detected · core and studio unchanged.

**Measured**: a `view.upsert` that **changes not a single character** of any value is now **byte-identical** for all three views (before:
101 lines → 106/103/103). A one-line flow view stays one line, and end-of-line comments inside an item (`match: {} # focus everything`,
`collapse: [...] # saved collapse state`) survive. So do comments inside flow items.

> [!warning] What I had written, "no decision needed", was wrong — **there already was a "do not do it" decision**
> `comments.test.ts` locked this behavior as **pinned current behavior** and recorded three reasons (converged 2/2 in adversarial review).
> The check before starting found it, and **two of the three were already closed**:
> - Field-level editing **preserves** anchors and so goes straight into **#9** → #9 was closed by #56 Phase 2
> - The "lost" → "stale" comment judgment was pending in **#52** → #52 was settled as (a)
>
> The third ("core replaces the whole thing, so field level is a redefinition of the op's meaning") was still alive, so it was answered with
> **identity of the resulting document**: a test pins `hashValue(io) === hashValue(core)`. That docblock had said *"if the behavior changes,
> the signal comes from here"*, and the two checks did send exactly that signal.

### ~~#83 The spec says `view.focus`, the implementation `view.highlight` — the fixture's emphasis did nothing~~ ✅ 2026-08-11

**Decided on (a)**: `focus` is canonical and `highlight` is kept for reading only (W305). Tests +12 (**1588** total) ·
all 6 mutants detected.

**Measured** (reproduced before starting): turning on `caption-view` (fixture) gave **0** highlighted · 9 dimmed. `compile.ts` looked
only at `viewDef?.highlight === true`, while the fixture used `focus: highlight`. The schema allows both names, so **there
was not even a diagnostic**: a shipped document was quietly lying.

> [!warning] **The check before starting refuted the grounds of my recommendation**
> I recommended (a) saying "the name the spec settled first is `focus`", but **R19** in the normative R table **had decided the opposite**:
> *"the emphasis flag of a doc view = `highlight`"*, meant to distinguish the word from session N-hop focus. So this
> item was not "spec vs implementation" but **two places in the spec contradicting each other** (§5.1 = `focus`, R19 = `highlight`).
>
> Going with (a), only **the naming clause** of R19 was reversed and the grounds written there. R19's substantive rule (session N-hop is not
> stored in the doc) is untouched: `focus` is only how the set chosen by `match` is rendered, so
> the two concepts do not mix. §5.1, the JSON Schema and the fixtures were already on the `focus` side, so that side also changes fewer files.

**One diagnostic catalog drift was fixed nearby**: W305 was listed in the catalog as *"use of a deprecated field"*
yet **had never been used**, and the code borrowed that number for a `view match` glob with 0 matches
(that use was not in the catalog at all). W305 was returned to its documented meaning, and the glob moved to **W310** and
was added to the catalog. The comment reference in `deletion.ts` was fixed too.

The regression guard was locked **with the fixtures** (`tests/pipeline.test.ts`): the essence of this defect is that "it was invisible in
synthetic documents and visible only in real ones", so unit tests alone would let the same thing happen again.

### ~~#84 Strings written by io are always quoted unless they are ASCII~~ ✅ 2026-08-10

**The regex was not relaxed but deleted.** `isPlainSafe` is now a single round trip: `YAML.parse(\`{k: ${s}}\`).k === s`.
Tests +6 (**1543** total) · 4 of 5 mutants detected.

**Measured** (before starting): editing a Korean label with `node.set label` turned an unquoted `label:` value into a quoted `label: "…"`.
Of the **32** `label`/`sublabel`/`endpoint` values the fixture wrote without quotes, **25** would be quoted by that rule
(Korean names such as the reverse proxy, the AWS production and the app server (EC2), as well as `/auth/session` …). That is, the shipped label editing (#66) was
adding quotes to that line every time in Korean documents. Confirmed in a real browser: changing a container label to
a new one mixing `platform`, Korean and `(AS-IS)` now writes it unquoted, while a value containing `: ` and ` #`
is written quoted and passes the schema.

> [!note] **The decision is made at the flow position** — settled by measurement
> Plain rules differ by position: in a block value `a, b`·`a [b]`·`a {b}` are valid, but inside a flow collection
> (`{k: a, b}`) the characters are delimiters and it breaks. The same `yamlFlow` output goes to **both positions**, so the stricter
> flow is asked. Measured: everything that passes flow also passes block (the converse is false). The only cost is that `a, b` is quoted
> in block position too, which is **the same as before**, so no case gets worse. Key position is safe with the same
> decision (Korean keys·`a b`·`a#b` plain / `a,b`·`a: b`·`12`·`true`·`- a` quoted).

> [!warning] The spec was right all along, and **only the implementation was quietly narrower**
> §10.2 said from the start *"the decision asks the parser directly instead of using a reserved word list"*. The implementation put
> a `/^[A-Za-z][A-Za-z0-9_-]*$/` fast path **in front of** that query and sent everything the path did not pass
> to quoting. The fast path was changing not performance but **accuracy**: when reading whether the spec sentence and the code say the same
> thing, bypasses in front must be looked at too.

R4 (edge strings) is not affected: the edge paths of `addEdge`·`renameNode` use `JSON.stringify` directly, not
`plainOrQuoted` (to avoid losing `#tag`). Node ids follow R3, so they are plain under both rules.

### ~~Multi-selection (§3.1 · §1.5 multi-rows · §3.3)~~ ✅ 2026-08-02

Widened app selection to a **set** (`SelectionTarget[]`) and added Shift toggle · `Mod+A` · rubber band · multiple rings + a dashed bbox
frame · status bar · outline · multi-highlight in the source · a **multi-delete union planner** · a multi
inspector. Tests +46 (**1109** total) · **all 13 mutants detected**.

> [!warning] Measurement before starting refuted 8 premises — three of them changed the scope
> 1. **`core.ViewState.selection` was a completely dead field.** It was read in **0** places (`compile` with an empty Set and with a
>    Set of 5 gave byte-identical result JSON). My premise that "the core already has set selection, so reviving it will make the scene
>    draw rings" arose precisely from that dead field: **it was deleted** (1-line edits in 7 places, non-destructive).
> 2. **Today's single selection was already inconsistent.** The status bar received the **unguarded original**, the inspector the guarded
>    value, and edges had no guard at all. When a selected node was collapsed, the status bar's "1 node selected" + the inspector's
>    "Nothing selected" showed at once. Multi-selection multiplies this N times, so **unifying the source of truth came first**.
> 3. **Mapping over `visibleTarget` collapses N→1**: the four children of a collapsed `svcs` are crushed into one
>    proxy. Cleaning up held items must be a **filter**, not a lift (new `pruneSelection`).

**Align (#58) and Mod+G (#59) were left out**: §1.5 includes both in the multi inspector, but **with the buttons there, the
document gets broken or nothing happens**:
- **15** of the 18 alignable siblings are placed by ELK with no position. Picking only some and aligning sends unselected siblings
  flying by up to **(-392, +792)px**. A `bake` that freezes unselected nodes first is needed, and its information source
  (`LayoutResult.autoPositioned`) has 0 consumers.
- `node.wrap` **throws** at the io door (`structuralFallback`): `dispatch` gives `false` + an `E999` "op not supported at source
  level" error. It is a dead op.
The inspector states that fact in one line so the user does not look for a feature that is not there.

**`Mod+A` was reduced to the root context**: §3.1 says *"all direct children of the current context"*, but **the selection
context stack (§3.3) is unimplemented** (`grep breadcrumb` 0 hits). The reduction is noted in a code comment (#61).

**The crux of the rubber band was that RF is controlled**: it does not apply `select` changes to its own store, so
reading `getNodes()` in `onSelectionEnd` returns nothing. Changes must be **accumulated** while the band is active
(`onSelectionStart`~`End`). And `select` also arrives on a plain click, so absorbing unconditionally kills Shift toggle.

> [!note] Three things a real browser caught — all in code that passed unit tests
> - **Clicking the empty canvas turned the app blank.** `applyClick` could not take `null`. The cause was having that branch only at
>   the call site (a React callback), so it was **moved down into the pure function** and given a test.
> - **Shift toggle kept only the last one**: the rubber band absorber also swallowed the `select` changes of plain clicks.
> - **RF's internal ring was not cleared**: returning the same reference for an unselected node makes RF keep its own `selected`
>   (it is **merged**, not controlled). `selected: false` has to be explicit for our ledger to win.
>
> Measured: Shift-selecting three → 3 **thin 1px rings** + dashed bbox frame + `3 nodes selected` + inspector
> `3 selected` / toggling off 3→2 / click on empty canvas → `No selection` / `Mod+A` → 3 at root / rubber band →
> 18 (intersection test) / bulk variant `service`→`aws` changes only 3 and **preserves alignment whitespace** / multi-delete →
> 18→15 + banner `Deleted 3 nodes` + ✓ Schema valid.

### ~~#58 Align and distribute tools (§4.2 toolbar + §1.5 grid)~~ ✅ 2026-08-02

Pure planner `alignment.ts` (target decision + 6-way align + distribute + bake) + `AlignGrid.tsx` (**shared** by toolbar and
inspector) + floating canvas toolbar + 8 `Alt` shortcuts. Tests +30 (**1139** total) · **all 14 mutants detected**.

> [!warning] The numbers I had written for this item were wrong twice over
> *"15 of the 18 alignable siblings are placed by ELK with no position"*: **18 is the number of nodes in the whole document**, and 15 is
> the number of nodes without `position`. Seven of them are children of row/column bands, which belong to `placeManual` and are
> **neither align targets nor bake targets** (freezing them would make W303 dead fields). The real ELK-placed count is **8**, and the
> alignable sibling groups are 3 groups/10 nodes in platform.
>
> And *"`LayoutResult.autoPositioned` has 0 consumers, so exposing it in the store comes first"* was **not a prerequisite** either.
> That value is by definition `{parent is free ∧ no position}`, and the studio already has both pieces
> (`isAutoParent` + `def.position`). **Not one line of `editorStore` changed.**

**The bug was not 'align' but 'partial pinning'.** A free container passes only children **without** positions to ELK and
seeds positioned siblings as obstacles. So freezing one sibling **exactly where it is now** still changes the ELK input
graph, and the unselected `live-captions` strays by `(-392,+792)px`: even an alignment that changes no position by 1px
breaks the picture.

**The bake scope was the easiest part of this work to get wrong.** "The free siblings of the parent" is not enough:

| Bake scope | Strays outside the selection |
|---|---|
| None | `app-server (604,-388)` + all its descendants |
| Parent's free siblings only | **still** `app-server (604,-388)` |
| + the parent itself | `live-captions (0, 2808)` |
| **+ all free siblings at every ancestor level** | **(none)** |

That is because ELK runs per container scope but **auto size spreads upward** and changes the input of each ancestor level
(synthetic measurement: child height 400→1200 moves a grandparent sibling `(0,104)`→`(360,0)`). Bake itself is lossless and idempotent.

**Bake also removed the 602px jump**: it was not a property of alignment but one round of root AABB push-apart
(`470+84+nodeSpacing 48`), a **discontinuity at a 1px threshold** that camera compensation cannot absorb. Of the 6 directions it
triggered only for top align.

**One honest cost**: alignment **permanently turns** the group and its ancestor chain into pins, losing auto layout's AABB
overlap avoidance. The only alternative is "not shipping alignment", so this is accepted, and the banner reports it with
`N positions fixed in the document`. And since alignment matches only one axis, **overlap is a normal result**:
`N pairs overlap` is counted along with it, and automatic resolution was moved out to #64.

**Four refusals**: fewer than 2 · mixed parents (spec text *"only elements in the same container can be aligned"*) ·
row/column/grid parent (if not blocked, dispatch succeeds and `position` is written to the source while the screen stays the same:
a "button that does nothing" leaving only dirty and undo) · collapsed containers **only for actions that use size** (left and top look only at x and y, so they pass).

**Distribute is disabled in all 4 fixture groups**: the gap is negative (cloud −181.3 · app-server −40 · root −160).
Letting it through would not merely overlap but **reverse the order**. The remedy, `even spacing` (§4.2), was moved out to #62, and the tooltip
says so.

**Measured (real browser)**: the toolbar appears at the top center of the bbox, with only distribute disabled and the reason shown / left align →
`Moved 1 item · 3 positions fixed in the document · 1 pair overlaps` + **0 moves outside the selection** + ✓ Schema valid /
`Mod+Z` → all rects restored + dirty cleared / selecting children of a row band → all 8 buttons disabled + W303 reason tooltip /
`Alt+W` (arrives as `∑` on macOS) → works through the physical key fallback.

> [!note] The mutant sweep revealed **two holes in my tests**
> Deleting the band guard and the rect guard of `bakeTargets` stayed green: the two tests called it with `parentId: "cloud"`,
> so **no level in the ancestor chain reached those guards**. Fixed with a synthetic document (free > row band > free) and
> `othersOverride: "hide"` so they are actually reached. In the process one more fixture premise turned out wrong:
> the default for nodes outside a view's `match` is **dimmed**, not hidden.

### ~~#62 `Even spacing ▾` — the only remedy for groups where distribute degenerates~~ ✅ 2026-08-04

Added `spacingScope`·`suggestGap`·`planEvenSpacing`·`describeSpacing` to `alignment.ts` + the toolbar
dropdown `SpacingMenu.tsx` + multi inspector. Tests +14 (**1213** total) · **all 8 mutants detected**.

**The premise was right and measurement made it stronger**: distribute is refused not in "4 groups" but in **every free group of the
fixtures, on both axes** (minimal root -109/-54 · platform root -160/-18 · `cloud` -181/-69 ·
`app-server` -160/-32). `svcs` (H) and `live-captions` (V), where the gap is positive, are managed layouts and are refused as `managed`:
that is, **distribute cannot be used anywhere in the fixtures**, and the backlog's judgment that this is the only remedy was accurate.

**Two premises were different.** ① *"One new UI part is the bulk"*: #63 had already built the dropdown skeleton with `LayoutModeMenu`
(outside click, Escape, capture listener, `zIndex: 5000`), and the pattern was used as is. ② *"For the arithmetic, generalize
`distributeOrigins` into a fixed-gap version"*: it was not generalized. Distribute **fixes both ends and divides the free
space**, while this **fixes the first element and pushes the rest in sequence**, so the only shared body is the sort order. Instead,
the **common guard was extracted from `alignScope` into `coordScope`** and shared by the three (tools that write positions must have the same
refusal conditions: with two copies only one gets fixed).

The default is not the §4.2 sentence (*"the current average gap"*) but the **median of the positive adjacent gaps**: #63 had met the same
problem first, with the same grounds (in a 2D arrangement the average is dragged negative, and a negative gap passes with
0 diagnostics while overlapping children). The value differs per axis (`cloud` H 20 · platform root H 10/V 48), so there is also **one input field
per axis**. Sequential placement with `gap ≥ 0` makes **overlap structurally impossible**, so there is no `overlapPairs` as in `planAlign`.

Measured (real browser): select the four children of `cloud` → distribute buttons **disabled + tooltip points to `Spacing ▾`** ·
`Spacing ▾` enabled · suggested H 20 filled in automatically → apply → **flow coordinate gaps exactly 20·20·20** · schema passes ·
fully restored by undo (`Saved`).

### ~~#63 §4.3 `Convert to row ▾` — free→row/column/grid conversion~~ ✅ 2026-08-04

Pure planner `layoutMode.ts` (`layoutModeScope`·`planLayoutMode`·`detectCols`·`describeLayoutMode`) +
toolbar dropdown `LayoutModeMenu.tsx` (the first dropdown in this repo) + rewired inspector segments + multi inspector.
Tests +38 (**1198** total) · **all 11 mutants detected**. Details in the §4.3 implementation status note of [[03-ux]].

> [!warning] Premise verification before starting (measured by 8 agents) showed **7 to be wrong**
> Most of what was written for this item was inaccurate:
>
> 1. **"The toolbar dropdown among the three entry points"**: the inspector segment **already existed** (`NodeLayoutSection.pickMode`).
>    And it was editing documents while missing the four §4.3 rules. This item was not a new feature but
>    **fixing a half implementation**.
> 2. **"With a container selected only the mode changes, so it is simpler"**: the toolbar **never sees** a single selection
>    (`MultiSelectFrame` returns `null` at `ids.length < 2`). Converting one container and all reverse conversion are the inspector's job.
> 3. **"Just append `node.set(layout)` after `planGroup`"**: insufficient. `planGroup` inserts with `inDocOrder` to preserve
>    bytes, so **left and right get swapped** (measured in a real browser). A `node.move` reorder is mandatory.
> 4. **"gap = current average gap"**: negative for every conversion target. The median of positive values only must be used.
> 5. **"cols = clustering or √N"**: the "or" is undefined. For a 1D arrangement the detected value reproduces the current picture,
>    so **grid does nothing**.
> 6. **"Reverse conversion is free because it is the same code as #58's bake"**: `bakeTargets` skips `isAutoParent` levels, so it
>    **structurally never returns** the children of a row container (measured 0/4). The freeze code is new.
> 7. **"Just delete `layout` entirely"** (the inspector's existing judgment): `padding`·`gap` take effect under free too, so
>    children move. Only the `mode` key must be removed.
>
> The eighth is on the spec side: the **command palette** entry point of §4.3 is out of scope because `Mod+K` itself is unimplemented.

**One known loss**: deleting a child's `position` and undoing normalizes the shorthand (`[x, y]`) to `{x, y}`.
The cause is that `normalizeNode` at `validate.ts:165` folds the notation before it enters the store, so **no op's inverse
holds the source notation** (io's reinsertion path writes a missing pair as a map). `size: [w, h]` is folded on the same line,
so **clearing the size in the inspector and undoing** does the same: a property already present in shipped UI, with #63 as the second
consumer. Semantic hashes are identical and there are 0 diagnostics. `layoutMode.test.ts` pinned the current behavior → filed as **#74**.

### ~~#73 §4.3 conversion animation~~ ✅ 2026-08-06

Pure policy `layoutAnimation.ts` (`capturePlacements`·`planLayoutAnimation` + an arming slot) + the
`useLayoutEffect` application in `Canvas`. Tests +23 (**1471** total) · **all 13 mutants detected** · verified in a real browser.

> [!warning] The answer of the first experiment was "unusable" — CSS transition applies to **only 4 of 14**
> With `.react-flow__node { transition: transform 200ms }` set, a conversion changed 14 transforms in one batch,
> but `getAnimations()` caught only 4 (`live-captions`·`apigw`·`lambda`·`caption`): reproduced twice.
> Writing directly to the same elements from a script applies to all 18, so the problem is not the elements but **the order in which styles are
> flushed during a React commit** (`updateNodeInternals`, which runs for every scene, calls `getBoundingClientRect`).
> The cause was not fully identified. **WAAPI** (`el.animate`) has us specify the keyframes, so it does not depend on that
> comparison. And with no permanent transition on nodes, the problem of drag lagging by 200ms structurally cannot occur.

Of the three premises of this item, **two were wrong** (the original above is kept: children 990~1382px · container 1652x400 · the whole document reflows):

| What had been written | Measured |
|---|---|
| Children move 990~1382px | **14/18 of all descendants**, in two clusters at 428px and 1024px |
| Container 1036x776 → 1652x400 | **1640x400**, position unchanged: **only the size** changes |
| Root ELK reflows and bounds y goes 470 → −28 | **Not reproduced**: nothing outside the container moves even 1px |

"Need to walk the subtree" was also unnecessary: **RF nodes are all siblings in the DOM** (each with its own absolute transform), so
one independent animation per moved node moves the container and descendants together. `prefers-reduced-motion`
skips everything, and edges with a moved end (13 of 14) fade because their precomputed paths would not line up.

### ~~Rapid-fire commands are planned against stale state — command-style editing in general~~ ✅ 2026-09-30

The defect found while restoring the duplicate and nudge wiring (the duplicate item above) existed **in other commands too**. There is one cause:
`dispatch` changes the document immediately, but the model and scene that planning reads change after `recompute`, so the second
input within one layout window plans against stale state. Measured with two inputs within the same task:

| Twice | Before fix | After fix |
|---|---|---|
| `Mod+G` | `[E202]` duplicate node id `"group"`: **document broken** | one group · the second yields to name editing |
| Palette click | `[E202]` duplicate node id `"leaf"`: **document broken** | `leaf` · `leaf-2` |
| `Delete` | `[E999]` no such edge `user->waf~0` | deleted only once |
| `Mod+Shift+G` | `[E999]` no such edge `svcs->apigw~0` | ungrouped only once |
| `Alt+A` align | empty undo entry: one undo does not restore positions | one undo restores positions |
| View delete ✕ | (same class) | deleted only once |
| Layout conversion 'Column' | (same class) | applied only once |

The keyboard and the toolbar/inspector buttons use **the same callbacks**, so queuing the callbacks fixed both paths together. The body is
`…Once` (plans from the state at execution time, `await`s dispatch), and the entry point is a thin wrapper made with `useQueued`.

> [!note] One rule — "the second of a rapid pair behaves exactly like a second press made after a pause"
> Queuing alone was not enough. The second `Delete` holds the target captured when pressed (an already deleted node), so even behind
> the queue it raises E999. So the target is **rechecked at execution time** (`pruneSelection`, the same function as the source of truth
> for selection): if nothing is left it ends quietly (had it been pressed after a pause, the selection would be empty and nothing would happen).
> With a pause, the second `Mod+G` key goes to the name input that just opened, so the queued second one also yields **if
> name editing opened after it was pressed**. The palette creates two nodes when clicked with a pause, so behind the queue it also creates two with new ids.

**Left out of the queue**: gesture ends (drag, resize, waypoint, outline drag) and typing commits (inspector fields, labels,
id changes, source panel): they happen once per action, so the rapid-fire condition cannot arise. Edge creation by the connect tool also becomes a new source selection,
since the second click arrives after React has cleared the source (a render completes between discrete events).

Tests +2 (**1739** total): the premise was pinned with the real store and the real creation policy: planning back to back without the queue
uses the same id twice and gives E202, and queuing gives different ids. This test catches a mutation that removes the queue. If the store someday
updates the model synchronously, the first test will fail: at that point, reconsider why this queue exists.

### ~~Edges run across unrelated nodes — obstacle avoidance routing~~ ✅ 2026-09-29

User report: *"Quite often the lines just cut right across the components."* The cause spanned three layers:
`RouteInput` had **no** obstacle field (contract), `getSmoothStepPath` cannot avoid anything at all (implementation), and
04-architecture promised only floating orthogonal routing (spec, an intended limitation of v1). Tests +21 (**1721** total).

**ELK delegation spike — rejected.** Three direct elkjs experiments: `fixed` computes no routing ("sections 0"
error), `INTERACTIVE` uses positions only as hints and rearranges (violating R37's ban on global rearrangement), and
`INCLUDE_CHILDREN` gives cross-hierarchy sections but presumes rearranging every level, which is incompatible with
scoped runs. As long as canvas drag is core UX, a **router separate from layout** is needed.

**Implementation**: `RouteInput.obstacles?` (R9, non-destructive) + `routing/avoid.ts` (grid of inflated boundary coordinates + A*,
bend penalty) + obstacle collection in scene (visible rects − the two ends themselves, their ancestors and descendants). Three layers of conservatism:
if clean, the existing path is kept · if avoidance fails, fall back to the run-through path · waypoints take priority. Details in
the implementation status of 04-architecture §1.4.

> [!warning] The head-on aligned straight branch **bypassed** avoidance
> With the avoidance check only at the return at the end of the function, the "facing sides + aligned on the perpendicular axis → straight line" branch returned
> early before it, and the straight line ran squarely through an obstacle (measured: internet→igw). The early return was turned into a base
> candidate so that every path goes through the avoidance check: when adding an optimization branch, check **whether it creates a return
> that bypasses common post-processing**.

> [!note] What the mutant sweep sorted out — dead defense and blunt tests
> ① Turning off grid point blocking (`blocked`) still passed everything → a segment touching an interior point necessarily passes through the interior,
> so `segClear` blocks it anyway. **Redundant for correctness, a performance cut**: kept with a comment giving the reason; the exit point re-verification
> is guaranteed by the halving loop, so it was deleted. ② Removing the inflation halving loop still passed → the "swallowing" arrangement in the test had,
> through a calculation error, a gap of 10 (under the exit length 12), so it was an **original penetration region**, where even correct code gives up
> on the neighbor (allowing a run-through beats not arriving). Fixing the gap to 16 gave the test teeth, and original penetration is pinned in a
> separate test as an intended limitation.

**Measured**: AWS development environment documents run-throughs 25→0 · platform 8→0 · compile averages 2.4ms (39 nodes, 17 edges,
avoidance included: within the frame budget of drag preview). The run-through meter parses the export SVG and counts segment-rect
intersections (curves approximate the Bezier at t=0.5: a chord approximation misreports a graze as a run-through).

### ~~Doubled rounding on container corners · layout padding~~ ✅ 2026-09-17

User report: *"The title part of each component and the top of the body part each have rounding, and it looks bad.
Also, the components are too close together and it feels cramped overall."* Both had clear causes in the code.
Tests +7 (**1661** total) · 31 existing tests adjusted.

**① Why the corners looked doubled — there was a cause in each of the two renderers.**

- Canvas: the border frame and the header are **siblings**, and both started at the same spot. The frame is `border-box`,
  so `radius 10` is the **outer** curve and the inner curve of the border is `10 − 1.5 = 8.5`, but the header used 10
  as is. Two curves of different curvature overlapped 1.5px out of line, leaving a crescent in the corner.
- export: `<rect rx>` applies to **all four corners**. The header band was drawn as a `rect`, so the bottom was rounded
  too, which looked like one more curve at the top of the body. Changed to a `path` that rounds only the top two
  corners (`topRoundedPath`).

> [!warning] That fix nearly **neutralized the #40 regression guard**
> The band height test read an attribute of `<rect … height="28">` with a regex, and after switching to `path` that
> attribute is gone, so the test could pass silently. What was rewritten is the **property**, not the **means** of verification:
> what #40 meant to protect is "the band equals the space layout reserves", read from the bottom y of the path.

**② The stuffy feel came from `padding: 16`.** A card is 160×84 and the container's inner padding was 16:
less than a fifth of the card height, so cards looked squashed against the wall. Four values were raised
together **with their ratios kept**: `padding` 16→24 · `gap` 24→32 · `nodeSpacing` 48→64 ·
`layerSpacing` 80→104. Raising only one breaks the hierarchy: with only `padding` raised, a container is
looser at its edge than between its children, and the group looks scattered.

> [!warning] `padding` is the **coordinate origin**: existing documents render in different places
> `contentOffset` takes padding as the origin of a child's `position`. Changing the default moves every
> child with written coordinates by 8px in the same direction. **The document does not change, only the
> render does** (P6 holds) and relative placement is the same, but a fixed-size container fills up a
> little more.

> [!note] Changing one default made **31 tests fail at once**
> All of them had hard-coded coordinates on top of the default, and no policy was broken (each moved by
> exactly ±8 / ±48). Two things were done: those tests now pass **explicit values**
> (`layout(model, { padding: 16 })`), and the defaults themselves are pinned in **one place**,
> `defaults.test.ts`. The next time someone touches a default, only that file fails: 31 failures and 1
> failure are signals of very different quality.
>
> That file locks not only the values but also the **hierarchy** (layer > node > between children > inner
> padding) and the **multiples of 8**.

Before-and-after mockups were also built on the `/design` canvas (corners magnified 8× and padding compared).

### ~~Two usability reports: theme discoverability and wheel zoom sensitivity~~ ✅ 2026-08-13

Both came from real use, and in both **the spec already had the answer or the feature was not implemented**.
+17 tests (**1694** total).

**① The theme setting could not be found.** *"It would be nice to turn dark theme on and off"* →
*"Oh, where is the setting, I couldn't find it."* It was a dropdown, so while closed there was no way to
know it existed, and switching took two clicks. It is now a **segmented control**: all three states are
always visible and one click is enough. The inspector's `seg` style was exported and shared, so
"exclusive choice" reads the same way across the app (a dividend from the design token cleanup).

**② Wheel zoom was far too sensitive.** Measurement pinpointed the cause:

| Input | Before | Now |
|---|---|---|
| Wheel | **×1.149** (15%/tick) | ×1.05 |
| `Mod`+wheel | ×1.149 (**same as the plain wheel**) | ×1.015 |
| Trackpad pinch | ×1.516 (d3 multiplies by 10 on `ctrlKey`) | ×1.1 |

**§9.1 promised `Mod+wheel = precise zoom`, but it was not implemented**: the user's complaint and the
spec gap had the same cause. RF v12 has no zoom speed prop, so the d3-zoom default was in use, and d3 does
not distinguish modifier keys, so precise zoom cannot even be expressed that way. `zoomOnScroll` is now
off and the wheel is handled directly.

The curve is `exp(-deltaY × k)`. It is multiplicative, so the ratio is the same at any scale and **a round
trip returns exactly to the start** (the d3 default was off slightly, at 1.0007). Zoom is anchored at the
**pointer**, not the screen center, and at the limits (min/max) translate is left alone too: correcting
for the cursor with a clamped scale makes the screen slide sideways as you keep scrolling.

On Windows `Mod` is `ctrlKey`, which overlaps with trackpad pinch. In that case `precise` wins: an
intentional modifier takes priority over an incidental gesture, and a more precise pinch is not a change
for the worse.

**Real browser**: wheel ×1.05 · `Mod`+wheel ×1.015 · round trip 1.05 × 0.9524 = 1.000 · cursor stays fixed,
all true.

### ~~Design tokens + dark theme~~ ✅ 2026-08-13

The user asked for it ("polish the whole design / are we using a design system at the moment?").
+21 tests (**1677** total) · hard-coded colors **176 → 0**.

> [!warning] **Half a design system already existed**: measuring before starting changed the question
> `DEFAULT_THEME` and `BUILTIN_VARIANTS` in `core/constants.ts` are the source of truth for **document
> content**, and `export` and `scene` look only at them. What was missing was the **app chrome** side
> (toolbar, panels, inspector, status bar). So the question was not "build one or not" but "add the rest to
> the existing half and draw the boundary".

**Four measured contradictions, all between sources that claim authority**

| Concept | core (document/export) | studio (chrome) | Spec |
|---|---|---|---|
| Canvas background | `#f8fafc` | `#f7f8fa` | `#f7f8fa` |
| Selection and accent color | `#3b82f6` | `#2563eb` | `#2563eb` |
| Body text | `#1e293b` | `#0f172a` | — |
| Font | `"Segoe UI", system-ui` | `Inter, Pretendard` (not loaded) | Inter/Pretendard |

The two worst: **the highlight ring differed in both color and shape between canvas and export** (the next
stage of #83, just closed: the two renderers had not agreed on "highlight"). And **the typeface the spec
chose had never once been rendered** (no `<link>` or `@font-face` in `index.html`, so it silently fell
back to the system font, while export used Segoe UI).

**12 accidental variations were folded**: 2 highlight backgrounds · a caution ramp of 3 values · 2 caution
text colors · 2 medium text colors · 2 greens · 2 danger text colors. In addition, **8 shadow values were
expressing 3 levels of hierarchy**, so they were grouped into `elevation`.

> [!warning] **The first migration was wrong**: it imported the literals directly
> 176 places were moved to literal constants such as `ACCENT.base`, and the moment dark theme was added it
> turned out that those values were **frozen** into the components, so the theme could not be switched.
> The structure was fixed: the literal ramps (`LIGHT`, `DARK`) are for export and CSS variable generation,
> and **the DOM chrome uses `var(--af-…)` strings**. Now swapping `:root` is all it takes, without touching
> a single line of any component.

> [!warning] We decided **not to ship** web fonts: the premise was disproved
> A Google Fonts link was added, and then 04-architecture:523 turned out to state firmly *"deploy by copying
> the folder to any static server or file share on the internal network"* (0 external URLs in the repo). A
> CDN fails silently in that environment and **brings back the very problem it was meant to fix**. Bundling
> would add megabytes because of Hangul coverage (Inter has no Hangul). Instead the font stack was spelled
> out down to Korean fonts: use them if installed locally, otherwise the OS font. Export uses the same stack.

**Contrast was measured and two places fell short.** In light theme, `ink.faint` had a contrast of **2.56**
against a white panel (below the UI floor of 3.0), and `ink.muted` was 4.76 on a white panel but
**4.478 on the slightly gray canvas**, just short (the latter showed up only after the contrast test was
written: with two surfaces, it has to pass on both). Both were darkened by one step while keeping the
hierarchy. The floors are locked by tests.

**Dark is not an inversion.** Surfaces are not pure black (cards need to appear to float), the brightest
text is one step below white, the accent is one step brighter (`#2563eb` → `#60a5fa`, since blue-600 sinks
into a dark background), the status ramps have their `bg`/`text` relationship flipped, and shadows are much
stronger.

**Diagram content does not follow the app theme**: it is the export output, and the document sets its
background (YAML `theme:`). As a result, in dark theme it reads as **a bright artifact on a dark
workbench**, which fits the subject of this product. Our tokens cannot reach RF's own chrome (minimap,
controls), so RF v12's `colorMode` is passed through.

**21 drift guards**: light and dark have the same key set · dark is not a copy of light · CSS variable
naming rules · **0 hard-coded hex or rgba enforced** · the `styles.css` FOUC fallback matches the tokens ·
contrast floors.

**Real browser**: switching light ↔ dark carries through to 30 `:root` variables, `color-scheme` and the RF
chrome, and diagram nodes are identical in both themes at `rgb(255,255,255)`/`rgb(15,23,42)`. The choice is
kept in localStorage and survives a reload.

### ~~Duplicate (`Mod+D` · `Alt+drag`) + keyboard nudge (§4.4)~~ ✅ 2026-08-12

The slot left empty by reassigning `Alt` was actually filled: leaving it only reserved would have been half
a reassignment. +39 tests (**1656** total) · 12 of 13 mutants caught · core and io unchanged.

**Duplication copies the original `def`.** `ResolvedNode.def` is **exactly as written in the file**
(measured: the def of `nginx` has no `variant` and `channels` has no `label`; both are filled in by
inheritance), so using the resolved side would bake every default into the file and break P5.
`def.children` is the original subtree, so **one deep copy brings all descendants**, and every id is newly
assigned (`svcs` → `svcs-2`, and each descendant gets its own).

**Edges are not duplicated**: where the copy's lines should connect is ambiguous (to the original's
counterpart? between copies?). draw.io and Figma do the same. Edges mixed into the selection are skipped
silently and their count is stated in the message.

> [!warning] A test caught a real bug: **inherited coordinates**
> Copying `def` as is carried a free parent's `position` over to the copy. Duplicating into an auto parent
> left it in the file as a dead field (W303) (reproduction: duplicating `user` into `svcs` gives
> `position: [40, 470]`). "This path does not *add* coordinates" was not enough: the inherited ones had to
> be **removed**. Both directions (free→auto, auto→free) are locked by tests.

> [!warning] Self-review caught three more real defects
> 1. **The bake level was always the root.** `levelOf` was called with the copy's id, but that node was not
>    yet in the document, so it became `undefined ?? null`. The planner now brings `level` with it (the
>    original's parent).
> 2. **One banner disappeared.** `announce` has **one** slot but was called twice. `bakeAnnouncer` now
>    carries the extra text so that both are merged into one line.
> 3. **`Mod+D` while editing changed the document structure.** The reason the same handler yields `g`
>    (group) to the editor is *"the document structure must not change while typing"*, yet `d` did not.
>    But yielding it opens the browser's bookmark dialog (`Mod+S` is the precedent), so it now
>    **only blocks and does nothing**.

**The spec sentence for nudge contained a draft correcting itself**: *"...no, simplify: arrow 1px /
Shift+arrow 10px"*. The latter part was read as the final reading. The parent's layout mode decides the
path: in free it is coordinates, in auto it is **order**. ↑ doing nothing in `row` is intentional, and a
banner states why.

> [!note] `describeNudge` was **guessing** the reason
> At first it lumped things together as "cross axis, or end of the list", and that sentence also appeared
> when a multiple selection was what blocked it (a test caught this). Like the other planners in this repo
> (`planDeletion`, `planRename`, `planReparent`), the plan now **carries the reason** (5 kinds of
> `NudgeBlock`).

**`Alt+drag` branches at drop time**: the original goes back to its place and a copy is created at the drop
point. In draw.io and Figma the copy follows the cursor **during** the drag, but that wiring would require
swapping the drag target held by RF for a new node, and it cannot be visually verified in this environment
(hidden tab), so it was not added unseen. The end state is the same.

**One mutant was kept, with the reason written down**: `taken.add(id)` in `cloneDef` is not observable
under the current call pattern (it is seeded with every id in the document, so suffixes of different bases
cannot collide). It was still not removed: the reason it is right hangs not on local logic but on the
premise that *the caller seeds widely*, and narrowing the seed breaks it immediately (measured). The dead
guards removed earlier were unreachable by local logic alone: a different category.

**Real browser** (zoom 62%, measured in flow coordinates):

```
user      Shift+→  x 40 → 50   (+10)      ·  →  50 → 51  (+1)
channels  →        swaps places with wishlist (468 ↔ 648)
channels  ↑        no-op + "There is no order in this direction; it is the cross axis of an auto layout container"
channels  Mod+D    channels-2 created · selection moves to the copy · schema passes · 18→19 nodes
                   one-line banner: "Duplicated: channels-2  Fixed 6 positions …"
```

Only `Alt+drag` could not be visually verified (a drag gets no frames in a hidden tab where rAF is paused).

> [!warning] The wiring was lost and was restored on 2026-09-30: in between, this item was not true
> After the implementation above, in the same session, `git checkout -- apps/studio/src` was run to redo the
> design token migration, and it also reverted the not-yet-committed wiring in App.tsx and Canvas.tsx (9
> edits). The policy modules were new untracked files so they survived, and this document is outside that
> directory so the "✅" remained: **all 1721 tests passed while none of the three actions responded in the
> app** (the tests only look at the policy modules). The final form of the edits left in the session record
> (including the self-review fixes) was reapplied to the current code, and the three actions were confirmed
> in a real browser. Lesson: do not revert a whole directory that mixes in uncommitted work; revert file by
> file or stash.

> [!warning] Verifying the restore exposed a **defect where rapid presses got lost**: it was in the original wiring too
> The model and scene a plan reads are updated only after the asynchronous `recompute` following `dispatch`
> finishes, but rapid presses plan before that. Measured: 3 arrow presses → 1px · **2 × `Mod+D` → the same
> copy id twice → the document breaks with E202 (duplicate id)**. The original verification pressed one at
> a time and missed it. `editQueue.ts` lines up both features in one queue (the next plan runs after the
> previous edit is applied), and nudge merges inputs that have not started yet into one (pending work ≤ 1
> even while a key is held, and it stops as soon as you let go). `times` in `planNudge` takes the order
> steps of the merged input, but in a grid they are reduced **only by whole rows** (cutting at the end would
> turn 'up' into 'left'). +16 tests (**1737** total) · all 6 mutants caught.
>
> Measured (after the fix): 3 real key presses 40→43 · 10 presses in one task plus 1 with Shift +20 · 5
> times, one per task, +5 · 3 × `Mod+D` → 3 copies in a staircase (+16px each, 0 errors) · 3 undos → one
> copy at a time · 2 rapid presses in row → order 1→3 · `Mod+D` in an input field → only the default action
> is blocked, no copy · `Alt+drag` → original stays, copy at the drop point (as a child if inside a
> container). `Alt+drag` was confirmed in a real browser for the first time here, although screenshot
> coordinates were off from page coordinates, so instead of a real mouse, the mouse events that d3-drag
> receives were dispatched from the page.
>
> **The same class of defect remained**, such as `[E999]` on rapid `Delete`. The same day it was resolved by
> moving imperative edits in general onto the same queue (see the item below, "Rapidly repeated commands are
> planned against stale state").

### ~~`Alt` drag conflict: applying the R25 reassignment~~ ✅ 2026-08-11

During a drag, `Alt` served both as **snap off** (§4.1) and as **parent lock** (implementation), while R25
had reserved that key for **duplicate**. Implementing duplication would have collided head-on in the same
gesture.

> [!warning] Writing "needs a decision first" was wrong: **the norm already had the answer**
> The title of R25 is "Alt key reassignment", and its body had assigned the three to different keys:
> `Alt+drag = duplicate` · `Ctrl (during drag) = snap off` · reparent suppression without a modifier.
> So it was not a conflict but **drift where §4.1 and the implementation each broke R25** (the same shape as
> #83 and #84). **Read to the end** before creating a new norm: third time in this session.

While applying it, two clauses of R25 were refined:

- **`Ctrl` → `Mod`**: on macOS, `Ctrl`+click is a right click, so starting a drag leaks into the context
  menu. Checked: `Mod` is free during a drag (RF's `selectionKeyCode` and `multiSelectionKeyCode` are
  closed with `null`, `zoomActivationKeyCode` is unset, and canvas selection does not look at `Mod` either).
- **Parent lock was merged into the same `Mod`**: R25's "highlight + Esc" cannot express *passing over
  another container while keeping the parent* (a capability already implemented and tested). Both are
  "turn off automatic assistance", so one key is right.

`Alt+click` (deep select §3.1) and `Alt+double-click` (collapse R24) are **different gestures** and were
left as they are: the conflict was only in the one place, drag.

**The key was taken out of the policy names**: the `altKey` of `dropTargetAt` → `lockParent`, and the
guide argument → `noAssist`. That the key moved once means it can move again, and the policy code should not
be shaken along with it. The key check lives in one place only, `noAssistFrom` in `Canvas`.

2 test adjustments (total stays **1617**) · both mutants caught · core and io unchanged.

### ~~Smart guides (§4.1 drag): alignment lines, equal spacing, snap~~ ✅ 2026-08-11

A user request. This was the half left after #81 made coordinate ownership the same as draw.io:
**nothing told you, during a drag, what you were currently aligned with** (measured: 0 files of code
related to `smartGuide`/`snapLine`). +29 tests (**1617** total) · all 9 mutants caught (2 of them turned out
to be dead code and were removed) · core and io unchanged.

Pure layer `smartGuides.ts`: 6 alignment lines (left/center/right · top/middle/bottom) + equal spacing
(between the neighbours on both sides) + **snap**.

**Guides snap.** The spec sentence only said "alignment lines" and "detection", but drawing lines alone
leaves the user still matching pixels by hand, so the problem this feature was meant to remove remains.
What the user asked for was also *"similar to draw.io and Figma"*, and both of those snap.

**Measured** (real coordinates fed into the fixture's `svcs` band): dragging `wishlist` from a spot 3px and 4px
off returns it exactly to its original coordinates, showing 3 y-axis alignment lines (same height, so left,
center and right match at once) + **an x-axis equal spacing label `20`** (the actual spacing of the service
cards).

> [!warning] **Self-review caught a real defect before commit**: snapping during reparenting
> The draft always snapped. Then (a) lines drawn against siblings of the old parent were false guidance,
> and (b) worse, snapping pushed the center by up to the threshold and **could change the drop target
> itself**. Fixed by reversing the order: the drop target is decided first from the **pre-snap**
> coordinates, and snapping happens only "when staying". Drag frames and commit use the same order.

> [!note] The mutant sweep found **two dead guards**
> `gap <= 0` and `band.length < 2` were not hit by any test. On inspection they are unreachable: the equal
> spacing calculation is only called after the alignment snap fails, which means both gaps exceed the
> threshold, so `gap > 0` is guaranteed, and `band.length < 2` is subsumed by the later
> `before/after undefined` check. They were removed with the reasoning written down. The other three survivors (equal
> distance tie, combined alignment and equal spacing, half-pixel rounding) were turned into caught ones by
> adding tests.

**Left unimplemented**: **8px grid snap** (the first bullet of §4.1): there is no global snap setting or
status bar toggle, and that toggle is a spot §1.6 deliberately left out *"because there is nothing behind
it"*. The settings UI (§1.2 gear) comes first. **Matching W/H guides during resize** (§3.2): a different
calculation that compares dimensions rather than positions, so it was not included.

> [!note] **The `Alt` conflict was closed by applying R25** (2026-08-11, item below)
> It was first written down as "needs a decision first", but **reading R25 to the end showed the answer was
> already there**: as its title says, "Alt key reassignment", with the three assigned to different keys. It
> was not a conflict but **drift** broken separately by §4.1 and the implementation. `Mod` = snap off +
> parent lock, `Alt+drag` reserved for duplicate (not implemented).

### ~~Save safety net: `beforeunload` guard + tab title (§7.2)~~ ✅ 2026-08-11

**Measured**: **0** `beforeunload` and **0** `document.title` settings in the whole repo. Neither autosave
nor crash snapshots are implemented (the other two items of §7.2), so **an unsaved document vanished
without warning the moment the tab was closed**. This is currently the only safety net. +4 tests (**1565**
total).

The decision is just `snapshot.dirty` (it already adds up the uncommitted source candidate, the doc hash
and the source string); only the wording was pulled into a pure module (`unsaved.ts`). **The listener is
attached only while dirty**: keeping it always attached leaves the browser thinking "this page holds up
leaving", which blocks bfcache restore.

The tab title is `● platform.arch.yaml — archflow`. The file name comes first because the end is cut off
when tabs are narrow, and `●` is even further forward, so it is cut last. **It is the only place to learn
about dirty state while you are on another tab.**

What remains of §7.2 is autosave (the settings UI comes first) and the 30-second IndexedDB crash snapshot.

### ~~Four quick wins: minimap, id editing, delete label, outdated text~~ ✅ 2026-08-11

Out of the user's request ("look into UI improvements"), these are the ones that are **small and need no
decision**. +11 tests (**1576** total) · all 5 mutants caught · core and io unchanged.

**① The minimap covered a narrow canvas**: it is fixed at 200×150, so with the source panel open it takes
up **46%** of the 435px pane (measured). It is now collapsed when the pane is < 560px. The criterion is the
pane width, not the window width, because the same thing happens on a wide screen with all three panels
open.

**② UI for editing `id` (§1.5)**: the op (`node.rename`) and io's reference rewriting **existed from the
start; only a place to press was missing**. `planRename` checks R3 and conflicts before you press (`core`
blocks a conflict by throwing, and a throw does not tell you what to fix). On success the selection follows
the new id; otherwise the inspector goes blank.

**③ The delete button referred to the targeted edge as a side effect**: selecting one edge showed
`Delete (also 1 edge)`. `DeletionPlan.explicitEdges` now separates the targeted ones from the incidental
ones. When two or more are targeted (collapse merge), they are reported separately as `N document edges`:
the fact that one delete removes N lines must be visible before pressing.

**④ Outdated refusal text**: `selectionContext` said *"Label editing is not implemented"*, but #66 was
closed on 2026-08-05. Moreover, that branch is **unreachable** (both callers check `isContainer` before
calling). The guard was kept and the sentence corrected to match the facts.

> [!tip] UI that disappears **is not there if you look after it is gone**
> Checking the `announce` banner (7 seconds) with `innerText`, I twice wrongly concluded "it does not
> show". You have to **attach a `MutationObserver` first** and then act. It is written down here as a
> general lesson for real browser verification.

### ~~#79 The converted result does not fit in the viewport: the three camera commands (`Shift+1`/`2`/`0`) are missing~~ ✅ 2026-08-11

`camera.ts` (pure policy) + 3 `canvasApi` methods (`fitAll`, `resetZoom`, `focusRect(rect, "zoom")`) +
the `zoom %` menu in the status bar (§1.6). +18 tests (**1561** total) · all 7 mutants caught · core and io
unchanged.

**Reproduced before starting** (435px pane with the source panel open): after `cloud` free→row, **6 of the
18 nodes disappear completely from the screen** (`encoder-host`, `encoder`, `live-captions`, `apigw`, `lambda`,
`caption`, 32% of the width outside). The 44%/719px originally measured in #73 was from when the pane was
1177px, so the numbers move with the pane, but **the symptom still reproduces**.

> [!note] **`Shift+1` arrives as `!`**: the fifth keyboard trap this repo has fallen into
> On a US layout `e.key === "!"` (`code === "Digit1"`), and on AZERTY `Digit1` is `&` even without a
> modifier. Solved by adding a `Digit([0-9])` branch to `normalizeKey`; the previous four were `Mod+\`,
> `E`, `H` and `Alt+A`. One existing test **pinned the old contract** with
> `normalizeKey("Dead", "Digit1") === "dead"`, so it was fixed too. Unlike with #80, this was not a "don't
> do it" decision but an **arbitrary example** for the guard *"do not make up unknown codes"* (the commit
> message has no grounds about digits either): checked, then widened the contract.

> [!warning] Self-review caught a **recurrence of the bug #77 removed**
> The draft of the status bar menu attached its own `window` `Esc` listener and tried to block the arbiter
> with `stopPropagation`. That is exactly the defect pattern #77 defined (a listener per dropdown + nobody
> stopping), and it **does not even work**: the arbiter is registered first at App mount, so it always runs
> first in the capture phase. Changed to `useDismissable` (only reports the overlay). Confirmed in a real
> browser: open the menu and press `Esc` → **only the menu closes and the selection stays**.

> [!warning] This feature is **only half verified in the in-app preview**: an environment limitation
> The preview window has `document.hidden === true` (documented as ENVIRONMENT-BLOCKED), so rAF is paused.
> So camera calls with a `duration`, and `fitView` (RF queues it with `fitViewQueued` and waits for a
> measurement cycle), **do not move**. The fit button in Controls is unresponsive in this window for the
> same reason: **not a product defect** (the zoom ± buttons are immediate, without duration, so they work).
> During the investigation this was misjudged as "fit is dead", then corrected after reading the RF store
> and seeing `fitViewQueued: true`.
>
> Verification was done by faking `prefers-reduced-motion` to true so that `cameraMs()` is 0 (instant
> move), which also verified the reduced motion branch as a bonus. Measured: `Shift+0` zoom 49%→**100%** ·
> with `cloud` selected, `Shift+2` brings it fully into view filling **87%** of the pane width (matching
> padding 0.15) · `Shift+1` goes through `fitView` and cannot be checked in this window (covered by unit
> tests + reaching `preventDefault`).

The §5.3 fit on entering focus (300ms) can now use the same path; there, N-hop focus itself is not
implemented.

### ~~#59 `Mod+G` / `Mod+Shift+G` group and ungroup~~ ✅ 2026-08-02

Pure planner `grouping.ts` (`groupScope`, `planGroup`, `planUngroup`) + toolbar buttons + multi-inspector
button + single inspector ungroup button + `Mod+G` and `Mod+Shift+G`. +19 tests (**1158** total) ·
**all 11 mutants caught**. **Not a single line of io or core changed.**

**`node.wrap` was never used**: it is a dead op thrown to io's `structuralFallback`, and reviving it needs
150 to 200 lines of io plus a fix for the non-contiguous undo bug in core first. It is **composed** from
existing ops instead:

```
node.add(parent, index=min, {id: gid, children: [{id: gid-tmp}]})
node.move(selection → gid) × n          ← in document order
node.remove(gid-tmp)
node.set(gid, position) · node.set(child, position) × n
```

> [!warning] **The placeholder child is the key**: without it, comments are lost
> io's `relocateNode` returns null when the destination sequence is flow style or empty, falling back to
> **reserialization**. All three approaches were measured:
>
> | Container creation | Result |
> |---|---|
> | `children: []` | moved items are flattened into one flow line and **requoted** (`Amazon RDS` → `"Amazon RDS"`) |
> | no `children` key | the first move reserializes as a 5-line block |
> | **`children: [{id: gid-tmp}]`** | **source text unchanged**: even comment column alignment is preserved |
>
> Also, **coordinates must be a separate `node.set`**, not part of the `node.add` payload: put in the
> payload, they are written in block style (`position:\n  x: -16`).

> [!warning] The composed workaround inherits **none** of core's guards
> `core.node.wrap` refuses non-siblings and id collisions, but the composed path does not go through that
> code. All of these were measured to **pass silently**: grouping an ancestor with a descendant leaves the
> ancestor with `children: []` and promotes the descendant to a sibling (0 diagnostics) · mixing in another
> parent pulls a node out of someone else's container (0 diagnostics) · a selection order that differs from
> document order reorders siblings and breaks the byte round trip. So the five guards (same siblings ·
> ancestor↔descendant · fresh id · **sorting into document order** · `index = min`) are the body of this
> file.

**Ungroup needed a shadow model**: for `planDeletion` to handle the container removal cascade, it needs a
model in which *the children have already left*. Called with the original model, the descendants end up in
doomed too and **even edges that point at the children are deleted** (the stock fixture passes by luck, and
in a variant with one more edge on a child, `series->rds~0` silently disappears; the mutant sweep demanded
that test).

**Two premises corrected**: what the backlog said, *"a new store method is needed
(`toRelativePositionIn` cannot find the new container)"*, was **wrong**: the new container never needs to
be looked up. The container position is relative to the *existing parent*, and child positions are a pure
`childAbs − bbox` subtraction (contentOffset cancels out). All that is needed is to have `contentOffset`
**injected**; using a literal 16 would be off by (24,24) in a document with `padding: 40` (#35
regression). Also, the non-contiguous undo bug in core actually yields `[p,r,q,s]`, not the `[p,q,s,r]`
the backlog said.

**"Enter inline label editing immediately" (§4.2) cannot be done**: the repo has **not a single** inline
editing primitive (#66). Instead the new container is **selected and the inspector opened** (03-ux §1.3
already records the same approach as a convention). **The label input is deliberately not focused**: the
`Mod+Z` that follows right away would go to the browser's input undo rather than the store, and **the
`Mod+Z to undo` hint the banner gives at that moment would be false**.

**Measured (real browser)**: `Mod+G` → `defaultPrevented: true` (blocks the browser's find) · banner
`Grouped 2 items · 3 positions fixed in the document` · **0 existing nodes moved** · comments preserved ·
0 traces of `-tmp` · ✓ Schema valid / the ungroup button label states the cascade in advance,
`Ungroup (2 children moved up)` / `Mod+Shift+G` → back to 18 nodes.

**Spec correction**: the acceptance criterion of item 10 in 09-verification pinned the **op name**
`node.wrap`; it was changed from the means to the **result** (children keep absolute coordinates · promoted
to the grandparent · one undo). The comment *"includes re-basing child coordinates"* in `types.ts` was also
untrue and was fixed (that branch has 0 lines of coordinate arithmetic).

### ~~#69 Insertion changes which item owns the comment run before the insertion point~~ ✅ 2026-11-30 (the user-facing surface was closed by #74)

> [!note] Cleanup memo (2026-11-30): measurements
> 1. **The round trip that flips is not "insert → undo" but "move → inverse".** In io, three shapes reverted by the inverse after a `node.add` before a comment run (a comment between siblings · a comment above the first item · a comment inside nested `children`) were all byte identical, and so was `node.move` of another item to before a comment run. The only case where bytes differed was reverting with the inverse after a `node.move` of the item that carries the comment. The move leaves the comment behind when it departs (#52), and on the way back `insertPointBefore` places it before the next item's comment run, so `# b description` goes below `- {id: b}`.
> 2. **Studio's undo does not use that inverse.** Since #74 a patch entry reverts to the source right before the edit (`backwardSource`). Reverting the same move in the studio store is byte identical. The only things that still go through the inverse path are the semantic equivalence properties in `patch.test.ts` and `document.test.ts`, and as they compare meaning, they do not look at comment positions.
> 3. What remains is comment ownership in forward edits. That is the intended behavior of #52 (a), and the share arising from the composed workaround for grouping (#59) is removed by #67.
>
> The reproduction was done with a one-off `tsx` script that was not kept in the repo.

`insertPointBefore` places an insertion **before** the comment run, while removal (#52) deliberately
**keeps** comments. Because of that asymmetry, the ownership of one comment line changes over an
"insert → undo" round trip: `# section header` / `- {id: a}` → after undo,
`- {id: a}` / `# section header`.

The doc and hash are always restored, and the byte difference is just 1 comment line, so it shows in a
diff. It is a surface created by #38 and #52, and #59 is the second consumer to step on it.

### ~~#26 Chrome does not collapse automatically on a narrow screen (§1.1)~~ ❌ disproved 2026-11-30 (already implemented on 2026-07-30)

> [!warning] Cleanup memo (2026-11-30): this item was already untrue when it was filed
> `d8b62ca` (2026-07-30), "collapse the palette automatically below 1280 (§1.1)", implemented it. A `matchMedia` effect in `App.tsx` reports the width, and `panels.ts:143` derives the visible value as `user intent && !(narrow && subject to auto collapse && user overrode the constraint)`. The question the body below calls "decision first" (whether to restore when the window widens) is answered by this derivation too. Widening restores it, and a panel the user opened by hand at a narrow width is kept. The implementation status note of 03-ux §1.1 (2026-07-30) has measurements (palette collapsed at 1279px, open at 1280px).
>
> The measurement in the body (191px of canvas at 733px) and the "not implemented" sentence were copied from the 03-ux §1.6 note `[!warning] The canvas is squeezed at narrow widths (§1.1 not implemented)` (`03-ux.md:336` to `:339`), and that note was a record from before the implementation. The one remaining question (whether to collapse by pane width when all three panels are open on a wide screen) is a new requirement not in the spec, so no item was filed. (checked in code)

**Measured**: in a 733px viewport with palette, source and inspector all open, the canvas pane is squeezed
to **191px** (zoom 16%). The `minWidth: 320` floor only softened it; §1.1's *"chrome collapses
automatically below 1280"* is not implemented.

**`#26` was already referenced in three places but had no item** (IMPLEMENTATION_STATUS `:205`, `:297`,
`:737`: orphan references). Those places had already recorded the grounds, so they are gathered here:

- The thing to collapse (the palette) actually exists (`:737`)
- Unifying panel state into uiStore (#36) was the precondition, and it is closed (`:297`)
- The minimap already collapses based on a **pane width of 560px** (quick wins, 2026-08-11): the first
  case of the same kind, and the lesson learned there was that **the criterion should be the pane width,
  not the window width** (the same thing happens on a wide screen with all three panels open).

**A decision comes first**: the spec does not say whether a panel collapsed automatically is **restored**
when the window widens (`panels.ts:19` records that question). Restoring means the app brings back
something the user may have collapsed on purpose, and not restoring leaves the palette missing on a wide
screen.

### ~~#71 `Mod+.`, which `Toolbar` advertises, is not bound anywhere~~ ✅ 2026-08-04

Added a `key === "."` branch to the Mod handler (`App.tsx`). It does **the same thing** as the toolbar's
`Collapse/expand` button (`store.toggleSessionCollapse(soleNodeId)`), so there is one policy. Measured:
select `live-captions` then `Mod+.` → 3 children hidden + the container shrinks to a preset card (78×41), press
again to restore (94×180). **`Saved` stays**: session collapse does not touch the document (§10.1).

It **does not yield** to the source panel (contenteditable). The yields of `z`, `a` and `g` in the same
handler are grounded in CM's own history, text selection and document structure changes respectively,
whereas session collapse is **view state** that does not make the document dirty, the same category as
panel toggles. `keys.test.ts` pins the contract that `.` passes through (`Mod+Shift+.` is `>`, so it does
not match).

### ~~#9 Doc and source diverge in meaning with anchors/aliases~~ ✅ 2026-08-02: closed by #56 Phase 2

The anchor (`&a`) is outside the value range, so it survives the substitution and **even the alias (`*a`) sites change value**, while `core.applyOps` changes only one place, so the two ledgers diverged **with 0 diagnostics**. Details in [[0006-anchor-graph]], "Implementation result (Phase 2)".

**The decision was not "forbid vs allow"**: 01-schema §7.3 had already recorded *"inline expansion + warning in the edit log"* as the v1 convention, and only the implementation was missing. That was put in as **io's default policy** (expand, then edit), and the **second choice** that was not in the convention ([all N shared places]) was added as an inspector toggle.

> [!warning] **Five** of the eight lines of the ADR's Phase 2 design were wrong: measuring before starting caught four, and the real browser caught one
> The biggest: *"[all] = fan out into N ops"* **kills the anchor**. The value range of an alias site is `*v` itself, so the substitution overwrites it with a literal and `&v` is left an orphan with 0 aliases, and **the document hash matches, so no check complains**. The correct implementation is **fan out to core, but only the definition site to io** (hashes match for all five shapes + `*v` preserved + undo round trip is byte exact).
>
> Also, *"choosing the site at edit time"* cannot replace a global policy: `anchorprop.test.ts` hits io directly without UI, and **6 of the 11** producers of `node.set` are outside the inspector (canvas, reparenting, waypoints). So **the body is io's default policy**, and the toggle is an opt-in on top of it. The six paths without an inspector were fixed for free.

**Expansion is a byte copy, not reserialization**: the source bytes of the definition value are put as they are in the alias spot. Notation is preserved for free and the anchor token does not need touching (an orphan `&v` with 0 aliases is **valid**, so it is left per P6). The price is that **multi-line values cannot be expanded**: editing such a definition is refused, naming the anchor.

**The rest of §2.2 selection sync remains**: the walk in `buildSourceMap` only accepts `YAML.isMap(item)`, so a `- *alias` **item** (where the node itself, not a value, is an alias) is not in the source map. This is a different surface from value editing, so it was split out (#57).

**Blind spot closed**: the two `allowDiverge` exceptions in `anchorprop.test.ts` were removed and **the field itself deleted**, since leaving it would give the next defect a hiding place. 5 kinds of documents, including 3 unreachable aliases (kinds, meta, x-ref), and a fan-out command were added. The contract is now absolute: **0 silent divergences**.

+43 tests (1063 total) · **all 13 mutants caught**. Real browser: `[This place only]` → the 2 alias sites harden into literals, with banner `YAML anchor sharing was broken; 2 other places keep the old value` / `[All 2 shared places]` → both `*t` survive and all three change (no banner, since nothing is surprising) / when there is a `meta` alias, **only that cell** is disabled.

> [!note] My defect, caught by the real browser
> `disabled` on `SegmentGroup` turned off **the whole group**, so even `[This place only]`, which is always possible, was greyed out: it looks like "nothing can be chosen". Fixed by adding `SegmentOption.disabled` (per cell). **Fewer choices and a dead control are different states.** The repo has no React render test infrastructure (`environment: "node"`), so a real browser measurement is the only evidence for this.

> [!warning] In the full verification right before commit, a property test found one more **real counterexample** (2026-08-03)
> When `npm run verify` was run one last time, `seqShorthandAnchor` diverged with a probability under
> 1/1000. fast-check uses a random seed, so every run sees different input, and this one was hit by chance:
> **the counterexample was traced before committing.**
>
> The cause was how `isFullFanout` decided: it asked with `some()` whether "the value this op is about to
> write is somewhere in the batch", but **when the same spot is written several times within a batch**, the
> question itself is wrong. Ops apply in order, so only the **last write** remains on screen. The actual
> counterexample:
> `set(a,L140) → set(box,SHARED0) → set(a,SHARED0) → set(b,SHARED0) → set(b,L140)`:
> the **intermediate value** of a (L140) happened to equal the **final value** of b (L140), so the old check
> mistook this for a fan-out and skipped b (leaving it to the anchor). But the **final value of a is
> SHARED0**, so core (a=SHARED0, b=L140) and io (b dragged to SHARED0 too through the anchor) diverged with
> 0 diagnostics.
>
> **Fix**: `finalValueAt(batch, range)` looks only at the value of the **latest op in the array** that
> targets that range. Both the definition and the aliases must be compared on their "final value" for the
> fan-out decision to be right. The reverse direction (intermediate values differ but final values are the
> same, so it should be a fan-out) is also pinned by a test: fixing only one direction would regress into
> over-expansion, the opposite defect that breaks anchors needlessly.
>
> **Verification**: in up to 176,000 to 550,000 random reproduction attempts (11 documents × 8 to 50 seeds
> × 2000 to 4000 runs), 0 recurrences. All 3 mutants (reverting to the first value · allowing fan-out for
> deletes too · allowing fan-out for alias deletes too) are caught by the new regression tests. 2
> regression tests, forward and reverse, were left permanently in `anchorwrite.test.ts`.
>
> This defect **was always in the Phase 2 code**: the property test made in this session had simply never
> happened to produce this condition (the same kind as in #54, "the fixture never passed through that
> condition, so the golden stayed silent", differing only in that the subject was the random seed rather
> than a fixture). **The habit of rerunning the full gate right before commit actually caught a defect this
> time**: it was found later than any other feature work in this session, just before the merge.

## Category at filing: cleanup (works, but badly structured)

### ~~#35 Export layout's `contentOffset` and remove the studio mirror~~ ✅ 2026-07-30: **it was a defect fix**

> [!warning] This is not "works but badly structured": it is a **measured coordinate defect**
> The studio mirror **hard-codes the padding default as 16** and **does not read** the document's `defaults.layout.padding`. layout, on the other hand, **uses** that value through `toLayoutOptions(this.doc.defaults?.layout)` passed in at `editorStore.ts:325`. Measured (a free-layout container + child `position: {x:0,y:0}` round trip):
>
> | `defaults.layout.padding` | actual layout offset | `toRelativePositionIn` round trip |
> |---|---|---|
> | unset / 16 | (16, 44) | (0, 0) ✓ |
> | **40** | (40, 68) | **(24, 24)** ✗ |
>
> It is off by exactly `padding − 16`. In such a document, dragging a node inside a free-layout container, or dropping one from the palette, **writes wrong coordinates to the file and the node jumps on the next compile** (the 02-boxmodel §6 S6-A kind). A code comment recorded this as "may drift: known limitation", but it is a present defect, not a future risk. The fixtures give `defaults.layout` only `direction`, so all existing tests pass.

> [!note] The four copies of `HEADER 28` are really **two kinds**, and exporting from layout cannot reach half of them
> - **For the coordinate system** (true duplicates): `HEADER_LINE_H` in `layout.ts` + the studio mirror. They decide where children start.
> - **For rendering**: `HEADER_H` in `packages/export/src/util.ts` (SVG header strip rect, icon center, text baseline) + `HEADER_HEIGHT` in `ContainerNode.tsx` of `packages/react` (height of the header band div). Neither computes `contentOffset`, and both **intentionally do not include the sublabel addition (+16)** (the comment at `ContainerNode.tsx:15-19` records that judgement).
>
> And **neither `@archflow/export` nor `@archflow/react` depends on `@archflow/layout`** (both go through core, and layout drags in `elkjs`). The backlog's premise "layout exports it" cannot reach the two rendering places. To truly gather the constants in one place, the candidate is **`@archflow/core`, which everyone already depends on** (`normalizePadding`, `Sides` and `Padding` are already there, and `contentOffset` needs nothing from layout).

> [!note] There was no reason to bundle it with #34
> The expectation that "doing #34 means touching the coordinate conversion again" was **wrong**: `autoInsertionIndex` only compares the midpoints of laid-out sibling rects and does not use `contentOffset` at all (the free path is the existing code as is). The two items are independent. The grounds for #35 are the defect above and the 4 unimplemented consumers below.

Created `packages/layout/src/boxmodel.ts`: the only implementation of 02-boxmodel §8 and §40. It exports `contentOffset(def, opts)` and `toParentRelative(parent, absolute, opts)`, and the studio mirror (3 constants + `headerHeight` + `contentOffset`) was **deleted**. `layoutCache` keeps `opts` **paired** with the rects, so the inverse conversion uses the same options that produced those rects: that is the substance of the defect fix.

**Intentionally left out**: `paddingOf`, `headerHeight`, `Sides` and the header constants are private (exposing the header height alone would open the way to mixing it up with the rendered band height). `contentOffset(def, opts)` **takes no default**: with a default, the failure mode of this defect would remain inside the new API.

**Its home is layout** (not core). The function uses nothing beyond `NodeDef` + `normalizePadding`, so the code facts point to core, but core only wins if the rendering packages use this function, and they use **different quantities** (below). The actual consumers are {layout, studio}, and layout owns the placement this function inverts. `boxmodel.ts` has no elkjs dependency and imports `LayoutOptions` type-only, so if moving it to core is wanted later, it is just a file move.

> [!note] Wrong coordinates already written into user files were not migrated
> After the fix those values are read with a **larger**, correct offset, so nodes in documents with `padding ≠ 16` move visibly once (around 24px). `resolveConflict("coords")` reapplies coordinates without conversion, so conflict resolution does not bring them back either. The repository fixtures have 0 `padding` keys, so the exposure is effectively zero and no migration was written.

02-boxmodel §40 writes the reparent math into the **document contract** as `newRel = childAbs − newParentAbs − contentOffset(newParent)`, but `packages/layout/src/index.ts` does not export it.

1. `@archflow/layout` exports `contentOffset(def)` (the studio → layout dependency is allowed in the 04 §2 table)
2. Delete the studio mirror (HEADER_LINE_H, SUBLABEL_EXTRA_H, DEFAULT_PADDING_FALLBACK, headerHeight, contentOffset)
3. Pull out a pure function `toParentRelative(parentDef, parentRect, absolute)` and add **numeric unit tests**: at the moment coordinate accuracy is verified only by inequalities in fixture integration tests

4 unimplemented consumers need the same conversion: reparent (02-boxmodel §40), outline reparenting (§1.3), `Mod+G` grouping (§4.2), free inverse conversion (§4.3). Side note: `HEADER 28` is in **4 places**: layout.ts / editorStore.ts / packages/export/src/util.ts / packages/react ContainerNode.tsx.

### ~~#30 `core.validate` robustness: it throws on arbitrary data~~ ✅ 2026-08-01

The contract is `validate(input: unknown)`, yet it threw `TypeError` at leaves with mismatched types. When it throws, the try/catch in `io.checkSource` collapses it into a single **location-less** E000 "Could not validate", and the user cannot tell which line is the problem.

**The cases were found by fuzzing rather than listed by hand** (`packages/core/src/validate.fuzz.test.ts`, fast-check). A hand-made list only covers the shapes I imagined, and the danger of this function is exactly "shapes not imagined". The arbitrary has to mimic the schema's structure and make **only the leaves adversarial** to open deep paths: fully random JSON drops out early at the `version` check.

Besides the 3 cases recorded in the backlog, the fuzzer found a **fourth and fifth**: `views: [null]` (accessing `v.id`) · `icons: {inline: null}` (`Object.keys(null)`) · `forEach` in `walk2` when `children` is a string.

**The biggest finding came after that: a type error in one leaf turned off all semantic checks.** `fatal` looked only at the **first segment** of the path, so `nodes[0].z` was also treated as "nodes collapsed". Writing `z: "x"` on one node made the diagnostics for duplicate ids (E202), nonexistent references (E201) and ancestor↔descendant (E211) **vanish entirely** (measured). The code disagreed with the intent the comment recorded, *"version/nodes missing, type collapse"*. Narrowed to `path.length === 1`. This narrowing and the leaf guards are **a pair**: once narrowed, semantic checks actually reach broken documents, so without the guards crashes would increase. They must also be reverted together.

**Design**: every spot that touches a leaf goes through `strOf`/`arrOf`/`objOf`, and on a type mismatch it is **silently skipped**, because the schema has already raised E101/E104 on that path (all the related fields have types in the schema). Raising both stacks duplicate markers on one line, and worse, gives **diagnostics that point to the wrong cause**: with both `from` and `to` missing, `undefined === undefined` produced `E206 from == to ("undefined")`. Four kinds of phantom diagnostics were eliminated (E206 self loop · E201 `"undefined"` · the unused kind `"0"` of a scalar `kinds` · the unknown key `"0"` of an edge written as an array).

**The normalization layer keeps positions.** Filtering out node items that are not objects would shift the diagnostic paths of all later siblings by one, so they are replaced with an empty node.

**#30-3 (edge path index)**: `edgeAt[i]` = the source index of the normalized `doc.edges[i]`. If an EdgeString that failed to parse came first, the markers of later edges landed **on the failed line**. Measured (real browser): on the two lines `- "garbage"` / `- a -> nope`, the E106 and E201 markers each land on their own line (before, both landed on line 4).

**22 of 26 mutants in the sweep were caught.** The 4 survivors were all confirmed **unobservable**: the undefined key of `isContainer` · the undefined element of `ancestry` · `extends` in `detectVariantCycles` · `layout.mode`. These are not guards against crashes but **type honesty**, there to avoid `!` (non-null assertion), so tests have nothing to protect. Conversely, the `arrOf` that had been put around `doc.nodes` was **removed**: the array is made by `normalizeDoc` right above, so the invariant is proven in the same file, and leaving it would be a false signal that "it might not be an array".

Measured (real browser, source panel): 3 markers, one on each of the lines `- {id: a, z: "x"}` / `- {id: a}` / `- a -> nope`, + status bar `3 errors`. Before, only the one on the first line appeared.

### ~~#20 io: the insert position of a new key does not follow the §10.2 canonical order~~ ✅ 2026-07-31

Block maps always inserted after the **first pair**, and flow maps at the end. Now the position is found from the `KNOWN_KEYS` order table (for both block and flow).

**No new SSOT for the order was created.** The same order already appears four times in the code (schema `properties` declaration order · `KNOWN_KEYS` · the `NodeDef` interface · the table in 01-schema §3.1), and making a fifth would only add a drift point. `KNOWN_KEYS` also serves as the order contract, and a guard tying **KNOWN_KEYS ↔ schema declaration order** was put in `keyorder.test.ts` (the constant was originally described as being for did-you-mean, so the extension of its role needed to be locked explicitly).

**The anchor point is the previous key, not the next key.** Inserting before the next key's line would **move the leading comment of that key above the new key**, which would create anew the defect that #38 has with sequence items. Pinned by a test.

**The repo had not a single test locking this contract.** In the new-key case of `valuestyle.test.ts` the helper collects lines by regex and is order insensitive, and the semantic equivalence and property tests compare by `hashValue` (keys sorted), so they are immune in principle. So **the guard was written first** (9/16 failing) and then implemented.

The mutant sweep exposed one more defect: with `<` in the anchor comparison, inserting two keys that are not in the order table **puts the second before the first** (both rank `Infinity`, so each goes after the last key with a finite rank). Fixed to `<=` and a test added.

Left as a separate item: `serializeSeqItem` (serialization of new objects, used by node.add) writes nested values as multi-line block maps, which disagrees with §10.2's "new keys are flow maps". It is a different defect from #20, so it was not touched.

### ~~#38 Inserting into the middle of a block sequence reassigns the previous item's comment to the new node~~ ✅ 2026-08-01

`insertPointBefore` (`packages/io/src/document.ts`) gives an insertion point **before the comment block on the lines preceding** the target item. Three paths use it: `node.add` (index) · `edge.add` (index) · `node.move` (destination).

It scans backwards over consecutive **comment and blank lines**, and if the run contains at least one comment, gives the start of the run. Blank lines are included because `blank line + comment + item` is one visual group. **Without a comment, behavior is as before**: a run of only blank lines carries no meaning across, so there is no defect to fix, and touching it would disturb the existing byte assertions.

The guard was written first (7/14 failing → implementation → 17/17). It does not stop at synthetic documents: it is also pinned with **section headers of a real fixture** (`# ── External ──`, `# ── AWS production ──`), which is the very reason this defect is dangerous. All 7 mutants caught.

Measured (real browser, real fixture): placing `nginx` in the band above `cloud` in the outline moves it to the top level, **before the `# ── AWS production ──` header**, and the header still describes `cloud`. Before, it was wedged between the header and `cloud`, and the header became `nginx`'s.

**The removal and move-departure side was deliberately not made symmetric**: filed as #52.

### #39 Inserting into the middle of a flow sequence hijacks an anchor, and its undo is blocked: **included in #56 Phase 1**

When inserting at index 0 into `nodes: [&an {id: a}, {id: c}]`, the insertion point is before the item's `range[0]` and the anchor is outside the range, so **the anchor comes to point at the new item** → the meaning of aliases changes silently. Worse, the inverse op (`node.remove`) is refused with *"removing a flow sequence item with an anchor or tag is not supported"*, a **dead end where `Mod+Z` does nothing**: the removal side has a guard but the insertion side does not.

No fixture currently uses anchors, so real exposure is 0, but it is a new exposure surface on the index path only. Decide it together with #9 (anchor/alias meaning divergence).

### ~~#52 Removal and move-departure leave comments behind~~ ✅ decided 2026-08-01: **(a) keep the current behavior**

The other side of #38. Deleting an item or moving it elsewhere leaves the comment lines preceding it **in place**, so they appear to describe the next item.

```yaml
children:
  - {id: a}
  # b description   ← delete b and this comment stays, as if it described c
  - {id: b}
  - {id: c}
```

**The reason it was not fixed together with #38** is recorded here. ADR 0004 teaches that *"fixing only insertion leaves the removal path that creates that state"*, but in that case removal wrote **invalid YAML**, a correctness defect. Here both sides are valid YAML, and it is a **judgement** about *"who owns the comment"*. Moreover, a parser cannot tell section headers from item descriptions: `# ── External ──` in the fixture is not a description of `user` but the header of the group below it, and deleting it along with `user` would be **invisible data loss**. Keeping it shows in the diff and can be undone. The reversible side was chosen.

Closing it needs a decision: (a) keep them as now (current behavior, pinned by tests) / (b) delete them with the item, accepting the loss of section headers / (c) split by heuristic (for example, keep comments containing the divider characters `──` as headers); without a rule in the document this is arbitrary.

**Decision: (a) keep them.** No code change: the current behavior is the right answer.

Three grounds: ① the parser **cannot tell section headers from item descriptions**. `# ── External ──` in the fixture is not a description of `user` but the header of the group below it, and deleting it along with `user` would be **invisible data loss**. ② If kept, even a wrong attribution **shows in the diff and can be undone**: the "reversible side" criterion this repo has chosen repeatedly. ③ The (c) heuristic has no rule in the documents, so it is arbitrary, and that arbitrariness later produces "why was only this comment deleted?".

The current behavior is pinned byte for byte by the last describe in `packages/io/src/comments.test.ts`: if this decision is reversed, that check will signal it.

**Knock-on effect**: of the two decisions that the "flow view substitution comment" remainder of #11 depended on, one is now settled. The other is #9.

### ~~#11 Small io leftovers: negative index, empty map, duplicated `removeFlowSeqItem`, flow view comments~~ ✅ 2026-08-01

The list written as four lines (= the four bullets of "Remaining risks" in ADR 0004) was **investigated by measurement and adversarially reviewed** item by item. The results split four ways, and **a one-line refactoring memo had been hiding two correctness defects.**

**1. Negative and fractional `index`: real. Closed with `core.isValidInsertIndex`.**
01-schema §10, which the backlog cites, **does not contain this contract** (the string `index` appears 0 times in the whole text). Where it is actually written is 03-ux §1.3, and there the contract is a **producer discipline**, *"it never enters that domain at all"*, meaning **no layer was obliged to validate**. The discipline was turned into enforcement: core and io accept only integers of 0 or more, using **the same predicate**. It rejects rather than clamps because a clamp would send negatives down the "insert in the middle" path and touch the anchor (#9, #39) and comment run (#38, #52) surfaces, dragging in open decisions.
`node.move` was a separate branch not in the backlog (io already clamped in `relocateNode`, diverging **differently** from core, and with flow notation `relocateNode` does not fire, so io itself gave two results). Closed together.
**One more separate item turned up**: the inverse of `edge.add` in `patch.ts` used `ids[op.index]`, producing `id: undefined` even when `index > len`. **Undo fails forever**, and since studio puts the failed entry back on the stack, `Mod+Z` stays blocked. Fixed to use the effective position of the inserted item.

**2. Empty map: no defect.** The failure mode of ADR 0003 (`seqItemIndent` being 0 because there is no sibling) does not hold for maps. There is no op that inserts a key into a nested map at all (`NodeField`/`EdgeField` are flat), and substituting into an empty flow map works. **Only the check was missing**, so the check was left as a test. Also: the "empty block map" branch of `setMapField` was **unreachable** (YAML cannot express an empty block map) and was removed.
The investigation turned up **a different defect**: when a key without a value has an end-of-line comment (`label: # todo`), the range start of the null value the parser gives is the `#` position, so substituting the value eats the whitespace in between and **the comment is absorbed into the value** (`label: L# todo` → the value is `"L# todo"`). 0 YAML errors, passes the corruption guard, diverges in meaning from core = silent value contamination. For zero-width values it now **only inserts** after the colon (the comment keeps its original place and whitespace). The end-of-line comment on a key above a block value was **not fixed**: it involves the inline collapse approved by §10.2 (#51), and moving comments is a #52 judgement.

**3. Duplicated `removeFlowSeqItem`: not "duplication" but two correctness defects.** ADR 0004 said *"the logic is almost the same"*, and the backlog reduced it to the single line `- removeFlowSeqItem duplication`. That "almost" was the defect: the separator absorbing scan was `/\s/`, **blind to comments**, so (i) with a comment on the same line after the separator, it ate the protective space → `[#` → `MISSING_CHAR`, and (ii) with the separator on the line after a comment, it did not eat the comma → `[ ,` → `UNEXPECTED_TOKEN`. (i) is sequence only; (ii) affects **both** sequences and maps. The corruption guard caught it so the file was not damaged, but in studio the op was cancelled and only E999 appeared, so **that node could be neither deleted nor moved**.
It was fixed in a single `flowSeparatorSpan`, now shared by both callers. **Order matters**: fix first, then extract. The other way round promotes the defect into the shared part (the adversarial review pointed this out: the investigator proposed using `removePair`, which they considered "fine", as the consolidation baseline, but it had (ii) too).

**4. Flow view substitution comments: moved to pending decision (#9, #52).** **2/2 adversarial reviews refuted it.** The backlog sentence is literally true, but it is a limit that ADR 0004 (accepted) **accepts** under "Remaining risks", and closing it needs a decision before code: switching to field-level editing would **preserve** anchors and walk straight into #9 (meaning divergence at alias sites), and comment loss would turn into **comment staleness**, requiring a #52 judgement. `view.upsert` replaces wholesale in core too, so field-level editing is not an optimization but a **redefinition of the op's meaning**.
Instead, the **current behavior is pinned byte for byte** and the sentence in ADR 0004 corrected: it is not "flow views" but **the block path that is wider** (an item written on one line is expanded into several lines, and `collapse: [a, b]` also changes to block).

**The investigation exposed one more studio defect: a failed patch froze the canvas permanently.** The catches of `applyOpsAtomically` and `recompute` **accumulated** E999 in `this.diagnostics`, and `recompute` returns early if there is any error (§2.1), so **after one failure, no later successful edit ever reached the canvas**: the document and source changed correctly but the screen stopped, making it "an editor where edits do not take". The only ways out were typing in the source panel, reloading or opening a file. It was a category error: a failed patch does not touch doc or source, so the document is exactly as valid as before. **Document diagnostics and operation diagnostics are now separated**, and the latter are cleared on every attempt (they are still shown on screen; what disappears is only the right to "block").

**The lossless condition of §10.1 was only half implemented.** Demoting an object edge to a string is allowed *"only when a lossless round trip is confirmed"*, but `edgeStringIfExpressible` checked **only whether the fields were expressible** and did not count comments. **Two shipped buttons** (the edge inspector's waypoints "Remove all" · double-clicking the last waypoint) silently deleted comments inside the item. With a comment, anchor or tag, it now keeps the object notation instead of demoting: this implements the spec sentence literally, and since no comment moves, it creates no new #52 judgement.

**Measured (real browser, shipped button)**: on an edge with `to: b            # destination picked by hand` + `waypoints`, pressing "Remove all" in the inspector removes only `waypoints`, and **the comment and its column alignment stay**. Before, the whole item turned into `- "a -> b"` and the comment vanished.

+45 tests (914 total). **19 of 22 mutants caught.** The 3 survivors are (a) the unreachable empty block map assertion, (b) clearing of `compute` kind errors (not verified because no document that makes the engine throw can be built; kept as defensive symmetry), and (c) the **anchor/tag** part of the demotion block (an anchor is outside the item range and survives demotion, so it is not a defect in itself: it is a conservative choice to avoid doc↔source divergence in documents where an alias points at the item, such as `edges: [&e1 {...}, *e1]`, to be revisited once #9 is settled).

### ~~#56 Anchor graph Phase 1~~ ✅ 2026-08-01: details in [[0006-anchor-graph]]

io now owns an **explicit side table** of anchors and aliases extracted from the CST in one pass. The moment it knew "how many aliases this anchor has, and where", the ad hoc rules in six places became one: *"a definition whose alias remains outside the edit span is neither deleted nor replaced."* **#39 and #53 closed within it.**

**Five places in the design differed from measurement and all were caught during implementation**, two of them defects in code I had just written: the backward scan picked up **an anchor of the same name inside a comment**, creating silent corruption (fixed by masking comments first), and the **one entry per name** model misjudged redefinitions of the same name (document-order array + binding to the nearest definition). Also, tests revealed that **tags rebind just like anchors** (`[!!map {id: x}, {id: y}]` → delete x and y inherits the type), so the target was widened to all props.

**A defect planted by #54 also surfaced**: even when the anchor guard refused, the delete UI showed a "Deleted" banner (real browser). `dispatch` was changed to `Promise<boolean>` so the caller knows whether it was applied.

**An old blind spot was closed**: *"the fast-check properties do not generate anchors, so they cannot catch it"* (a remaining risk in IMPLEMENTATION_STATUS). `anchorprop.test.ts` runs 7 kinds of anchor documents with an expected value table: the contract is **(success ∧ core≡io) ∨ a clear refusal**, and statistics make it fail if it produces nothing but refusals (guarding against the self-deception where the guard retreats to refusing everything).

**Phase 2 (2026-08-02) reversed that table**: see item #9 above. Two loose ends remain: the delete UI cannot report an anchor refusal **in advance** (the planner does not look at the graph; you only learn it from E999 after pressing) · the edge inspector has no scope toggle (`EdgeInspector` has no `key` so it cannot hold local state, and the ordinal problem of derived ids (R26) piles onto fan-out). **There is no divergence**: the io default policy makes edges converge too, so only the choice is missing.

### #53 Removing a map pair with an anchor creates a `""` key that was not there: **included in #56 Phase 1**

Deleting `label` from `{id: a, &k label: L}` leaves `&k` behind because it is **outside the pair range**, giving `{id: a, &k }`, a `""` key that did not exist appears, and E102 is raised. The alias `*k` rebinds to the next pair.

`removeFlowSeqItem` **refuses** the same situation (ADR 0004:61), but that refusal only applies when there are 2 or more items (a single item is intercepted by `emptySeqValueEdit`, which silently deletes the anchor). The map pair side has no refusal at all.

**To be decided together with #9**: whether to refuse (symmetry with ADR 0004) · whether to include the anchor in the span and delete it too (with an alias, the corruption guard catches it as `UNREADABLE`) · whether to implement the "inline expansion + warning in the edit log" that §7.3 records. The three choices must apply as **one rule** to the three paths: seq, map and single item.

### ~~#54 Delete UI: nodes, edges, views~~ ✅ 2026-08-01

The op layer (`node.remove`, `edge.remove`, `view.remove`) was complete but had **0 UI producers**, so deleting a single node meant editing the YAML in the source panel by hand. Filled with a planner (`deletion.ts`) + four triggers (Delete/Backspace · inspector button · view chip ✕ · blocking RF's default key).

**Verifying the design premises before starting showed that six were wrong.** Two of them were bigger than #54.

**1. "If not deleted, E201 stops the canvas": there was no safety net at all.** `dispatch` **did not revalidate** the document (`diagnostics` was only for `ingestSource`). So if the cascade was missed: 0 diagnostics · `compile` silently dropped the broken edge so the screen looked fine · `save()` wrote an invalid document to disk and cleared dirty · afterwards source panel edits were refused forever (the baseline demotion in `checkSource` existed only for **syntax** errors) · and the next open gave `scene: null`. 03-ux §2.1 is a rule of the **source panel** pipeline, so it did not apply to the dispatch path.
→ **Revalidation after a successful `applyOpsAtomically`** was added (no rollback: there is a path that opens a document already holding errors, and rolling back would mean nothing could fix such a document). The repo had **written this silence down as a test**: *"quiet at the moment of commit (dispatch does not run validate)"* in `editorStore.test.ts`.

**2. That revalidation immediately exposed a hole in `planReparent`.** Moving `nginx` into `svcs` in the fixture turns the existing `nginx -> svcs` edge into a containment relationship, which is **E211** (R12). `planEdgeCreation` already blocked the same rule on the side that **creates** edges (a `hierarchy` refusal), but the side that **moves** had none: the same violation could be created from the opposite direction, and passed because of the silence. It now compares the moved subtree against the new ancestor chain and refuses (edges are not deleted automatically: removing the user's edge with a single drag is worse than refusing. There is now a delete UI for that).

**3. Ordinals of derived edge ids shift: descending order is the contract.** The `n` of `{from}->{to}~{n}` is the occurrence order of that pair, and core and io **recount it for every op**. Deleting parallel edges of the same pair in ascending order pulls the later ordinals forward the moment the first is deleted, and **the wrong edge is silently deleted** (measured: `[~0, ~1]` → the first and the **third** disappear. 0 diagnostics). Incidental edges are emitted in **descending** document index order.

**4. Merged edges: one line on screen is N document edges.** When lifted to a collapsed container, several edges merge into one and the selection id is the representative. Deleting only the representative does not remove the line, only reduces the `×N` badge. It follows the precedent of `EdgeInspector` propagating edits to all of `sources` (an item not in the design: found on my own).

**5. No confirmation modal was built.** The repo has **not one** modal, dialog, confirm or context menu primitive (the §4.2 warning modal and the §5.1 chip context menu exist only in the spec). Instead of creating one just for delete, (a) **the button label states the cascade before pressing** (`Delete (also 4 descendants · 5 edges · rewriting 1 view)`) and (b) a banner afterwards summarizes the result (the same approach as `ConflictBanner`). This fits the repo's criterion of undo being one atomic entry (the "reversible side"). **One exception**: when a view is rewritten, its comments do not come back even with undo, so the banner says so.

**6. The fallback of the active view to `All` was not "existing behavior" but new code.** `view.remove` is a document op, so it does not touch `viewState.activeViewId`, and there was no cleanup mechanism: if a dead id remained, no chip looked active and the status bar showed the name of a nonexistent view. When the deleted view is the active one, `setActiveView(null)` is now called too (view state is not in history, so **undo does not bring back the active view**: just press the chip again).

**Fixed along with it**: `pruneHidden` cleared only `hidden` and left `sessionCollapsed`, so **reviving a deleted node with undo resurrected the dead session override**, which overwrote the document value.

**Not done**: multi-selection delete (multi-selection itself is not implemented) · outline row context menu (a new primitive) · the meaning of the `cascade?` flag in 05-ai-bridge (to be decided when building MCP).

> [!note] `cascade?` decision (2026-12-06)
> MCP **always cascades**: there is no flag. Without cascade the result is always refused with E201/E205, so a flag would be meaningless. `diagram_patch` expands `node.remove` with the same policy as this planner (edges in descending order · exact matches only · globs preserved) (`packages/mcp/src/expand.ts`, spec ai-feedback-loop §6).

+24 tests (938 total). **13 of 14 mutants caught**; the remaining one (the glob-preserving clause of `match.nodes`) was confirmed **unreachable** and removed (a glob string is never in the `doomed` set since the id pattern has no `*`). Measured (real browser): the inspector button states the cascade in advance → 18→13 nodes · 5 `svcs` edges gone · schema passes · view rewrite warning in the banner / delete with the `Delete` key → `Mod+Z` restores / **no response when the source panel has focus** / view chip ✕ → chip gone + status bar `View: All`.

### ~~#55 `save()` has no validity guard~~ ✅ 2026-08-01

`save()` wrote `this.source` to disk without any check and cleared `dirty`. With the dispatch revalidation of #54 making invalid documents **visible**, the exit door is now closed.

**The rule is the same as for the source panel: block only errors new relative to the baseline.** Blocking all of them would mean **a user who opened a file already holding errors and is fixing it cannot save in between**. This failure mode was already learned once with syntax errors (that side had the demotion), so the same rule is used. The baseline is `savedSource` (the source that last matched the disk).

**While there, the asymmetry in `checkSource` was removed: this is the bigger fix.** The baseline demotion existed **only for syntax errors**, so a file opened while holding one E201 was **a document in which not one character of a comment could be edited** in the source panel (the `ok` of `checkData` did not look at the baseline at all). The same budget approach is now applied to semantic errors, including counting by **number** per code, as on the syntax side (matching by path would misjudge a "new error" if an item shifted by even one). Demoted diagnostics **remain visible as warnings**: hiding them would lose the user's target to fix.

A failure is reported as an **operation diagnostic** rather than a document diagnostic (`opError`, the channel made in #11), because the document is exactly as valid as before even when the save fails. `kind: "save"` is cleared by the next save attempt. **A successful save also clears the previous patch failure message** (no leftovers: the mutant sweep demanded this case).

+11 tests (949 total). All 8 mutants caught (two of them at first were **equivalent mutants I wrote**: changing only `null ?? X` and a comment. Fixed and rerun).

Measured (real browser): pasting a broken edge into the source panel gets the commit refused with `Unapplied source errors: 3`, the canvas stays at 18 nodes, and the committed document is `✓ Schema valid`. **The side of "a file already holding errors can still be edited and saved" could not be verified in the browser**: reaching that state requires opening a file with errors through the file picker, which cannot be driven by script. Unit tests cover it (5 in `checksource.test.ts` · 3 in `editorStore.test.ts`).

---

## Markers from before the move (around 2026-08-11)

The beginning and end of backlog.md as it was before the cleanup, moved as is. The status column of the table reflects that point in time, so some already closed items, such as #51, are still listed as "ready to start".

### Baseline line at the time

**Baseline**: `d8b62ca` (2026-07-30) 483 tests → **1158 tests** (2026-08-02) · full `verify` + `verify:build` + `verify:goal` 9/9 and 4/4 · golden and fixtures unchanged

### The at-a-glance table at the time

| # | Item | Status | Blocker |
|---|------|------|--------------|
| **#18** | badges render path (or removal from the spec) | ✅ Done | Decision: **neither; report it with W309** |
| **#9** | Doc↔source meaning divergence with anchors/aliases | ✅ Done | Closed by #56 Phase 2: io default = inline expansion, [all shared] via toggle |
| **#48** | Export label **horizontal** overflow | ✅ Done | (c) delegated to `textLength`, without font measurement (2026-08-01) |
| **#40** remainder | Container sublabel render policy | None: closed | — |
| **#43** | LF hard-coded in io insertion paths | **On hold** | 0 live producers: in the same commit as the first direct consumer |
| **#15** | A "back to default" cell in the edge routing segments | ✅ Done | — |
| **#20** | Inserting a new key does not follow the §10.2 canonical order | ✅ Done | — |
| **#30** | `core.validate` robustness (throws on arbitrary data) | ✅ Done | — |
| **#11** | Small io leftovers (negative index, empty map, duplication, comments) | ✅ Done | Three of four resolved, one moved to #9/#52 |
| **#53** | Removing a map pair with an anchor creates a `""` key that was not there | ✅ Done (#56 Phase 1) | — |
| **#54** | Delete UI (nodes, edges, views) | ✅ Done | — |
| **#55** | `save()` has no validity guard | ✅ Done | — |
| **#56** | Anchor graph [[0006-anchor-graph]] | ✅ **Phase 1 and 2 done** | — |
| **#38** | Inserting mid block seq reassigns the leading comment | ✅ Done | — |
| **#52** | Removal and move-departure leave comments behind | ✅ Closed | Decision: **(a) keep current behavior**, leave them (2026-08-01) |
| **#39** | Inserting mid flow seq hijacks an anchor and undo is blocked | ✅ Done (#56 Phase 1) | — |
| **#44** | Mixed EOL notice | ✅ Absorbed into #46 | — |
| **#22** | `layout.justify` | ✅ Done | — |
| **Multi-selection** | §3.1 · §1.5 multiple rows · §3.3 bbox frame | ✅ Done | Alignment (#58) and Mod+G (#59) split off |
| **#58** | Align and distribute tools (§4.2 toolbar + §1.5 grid) | ✅ Done | Bake covers the ancestor chain |
| **#62** | `Spacing ▾`: the only remedy for groups where distribution degenerates | ✅ Done | Distribution cannot be used anywhere in the fixture (measured) |
| **#63** | §4.3 `to row ▾` free→row/column/grid conversion | ✅ Done | 7 premises were wrong: details in the item below |
| ~~#73~~ | §4.3 conversion animation | ✅ 2026-08-06 | The first node position animation in this repo (WAAPI FLIP) |
| **#74** | Field delete → undo loses notation, quoting and key position | ✅ Done | **There were three losses**: patch undo is now a source snapshot |
| **#64** | Overlap after alignment | ✅ Done | **Neither**: a forecast before pressing + naming the existing remedy |
| **#65** | W308 + waypoints on auto layout endpoints | ✅ Done | **Neither a warning nor ignoring existed**: commit pins coordinates to establish the premise |
| **#59** | `Mod+G`/`Mod+Shift+G` group and ungroup | ✅ Done | Composed workaround: the placeholder child is the key |
| **#66** | Inline editing of node labels | ✅ Done | 4 entry points + fixed a pre-existing `Mod+S` defect |
| **#67** | io source level `node.wrap`/`unwrap` | Ready to start | Removes the workaround's placeholder and comment ownership |
| **#68** | core `node.wrap` undo order of non-contiguous siblings | Ready to start | A dead op today: precedes #67 |
| **#69** | Insertion changes which item owns the comment run before it | Ready to start | Asymmetry of #38/#52 |
| **#70** | Anchor guard judges a **move** as a delete | Ready to start | On insert in front, only emits `UNREADABLE` |
| **#71** | `Mod+.` advertised by `Toolbar` is unbound | ✅ Done | Same single behavior as the toolbar button |
| **#72** | `Mod+G` policy under an auto parent | Ready to start | Currently refused |
| **#60** | Bulk kind change of multiple edges + EdgeInspector representative comparison bug | ✅ Done | The defect was **two-way** + dragged out 2 io defects |
| **#75** | `default: true` view is not applied when a document opens | ✅ Done | The boundary is `load`: reload keeps the view the user chose |
| **#76** | Editing the **value** of a map-notation edge demotes the notation | ✅ Done | **(a)** adopted: removal triggers demotion |
| **#61** | Selection context (§3.1 click rules · §3.3 entering · §1.4 breadcrumb) | ✅ **Phase 1 done** | Scrim and ESC chain split into #77 |
| **#77** | ESC chain ✅ / **6% scrim remaining** | Partly done | Chain centralized (bug fix). Scrim needs a compositing rule decision first |
| **#78** | Canvas keyboard focus model (roving tabindex) | ✅ Done | Tab stops 18→0→**1**, focus follows the selection |
| **#57** | `- *alias` **items** missing from the source map (§2.2 selection sync) | Ready to start | Split from #9: a surface where the item, not a value, is an alias |
| **#49** | Edge creation by **drag** (port dots) | **Pending decision** | How to share the 8px border ring with resize and border grips |
| **#50** | io rewrites the `position: [x, y]` shorthand as a map | ✅ Done | — |
| **#51** | Values written over several lines collapse to inline | Ready to start | Low priority: no coordinates written that way in the repo or fixtures |
| Connect tool `E` | §8.1 edge creation | ✅ Done | — |
| Tab B outline | §1.3 tree, reparenting, edge list | ✅ Done | Includes `Mod/Shift` click multi-selection |
| Individual hide `H` | §5.6 | ✅ Done | Only the counter popup is not implemented |

**Palette leftovers** (icon catalog, variant presets, fuzzy search): the skeleton is in place, so it is only a matter of adding entries.
**Other large unimplemented features**: command palette (`Mod+K`) · search and filter · smart guides · N-hop focus · auto layout preview · L3 Playwright E2E (ENVIRONMENT-BLOCKED).

### The recommended next step at the time

**The §4.2 toolbar is complete**: `[Align 6][Distribute 2] | [Spacing ▾] | [Layout ▾] | [Group]` all work (#58, #62, #63, #59).

**The edge inspector also reached the kind of §8.2** (#60). What remains of §8.2 is tag/label editing, a context menu and direction reversal.

**#75 is closed**: studio now opens with the view the document declares (`Auth` in the fixture). The remaining gaps in the view area are §5's N-hop focus and a view editing UI.

**#61 Phase 1 is closed**: click rules (§3.1), entering (§3.3), breadcrumb (§1.4), `Tab`, `Mod+A` and rubber band all take the context. **The meaning of a click changed**: clicking a nested node at the root selects the top ancestor, and the inside is chosen by double-click entering or `Alt+click`.

**The ESC chain of #77 and #78 are closed**: the `Esc` consumers were gathered into one (including that bug fix), and canvas tab stops went from 18 to 1.

**#73 is closed**: the last unimplemented sentence of §4.3 is gone, and this is the repo's **first node position animation** (the arming slot of `layoutAnimation.ts` + WAAPI FLIP). Three unimplemented things are waiting on the same primitive: *"animate the move right on execution / cancel = return to place"* of the §4.5 auto layout preview · the 1.2s change flash of §7.2 external reload · collapse/expand.

**#81 is closed**: it started from a user report ("one drag rearranges the whole document") and went in four commits A/B/C/D. This repo's coordinate ownership model is now the same as draw.io's: **gestures that intend a position fix their own premises, and the text path never writes absolute coordinates.**

**#80 is closed**: that investigation produced two new items: **#83** (spec `focus` vs implemented `highlight`: the fixture's highlight does nothing; needs a decision first) · **#84** (io always quotes non-ASCII strings: diff noise when editing Korean labels).

**#84 is closed too**: instead of widening the regex, it was deleted. **io's notation preservation is complete here**: #50 (collection notation) · #51 (block/flow) · #80 (item level) · #84 (quoting). What remains is only the undo side (#74), and that is already answered as "the bytes right before the edit".

**#79 is closed too**: the three camera commands (`Shift+1`/`2`/`0`) and the status bar `zoom %` menu now go through one path (`runCamera`). The path the §5.3 fit on entering focus was waiting for is open (there, N-hop focus itself is not implemented).

Among what remains, the items **without a decision** are **#57** (source map dead zone for alias items) and **#70** (quality of the anchor refusal message), and on the UI side there is the **same W/H guide on resize** (§3.2: the remaining half of smart guides). **#83** (spec `focus` vs implemented `highlight`), the **rest of #77** (6% scrim), **#49** (edge drag creation) and **#72** (`Mod+G` in an auto parent) need a decision first.

**#76** (demotion of map edge notation) needs a decision first: reading the spec sentence literally it is a defect, and reading it as "revert to the canonical notation" it is intent. Whether the table or the code is fixed, **one side has to be chosen**.

**The decision bundle is practically empty.** `#9` was the gate, and #56 Phase 2 closed it (`#39` and `#53` in Phase 1, `#52` settled as (a)). The only one still waiting is the view substitution remainder of `#11`, and since what blocked it was #9, it **can now be started**: switching to field-level editing preserves anchors, and that meaning is now defined.

Remaining tracks:

1. **Pending decisions**: `#49` (edge drag creation) · `#72` (`Mod+G` in an auto parent) · the rest of `#77` (scrim compositing rule).
2. **Big features**: command palette (`Mod+K`) · search and filter · the rest of `#61` (§3.4 drag to reorder in auto containers).
3. **Small and visible**: `#73` (§4.3 conversion animation) · `#51` (multi-line values collapse to inline) · `#69` (ownership of the comment before the insertion point).

The functional gaps in palette, edges and multi-selection are closed: the remaining #49 (drag creation) is a second gesture and needs the overlap decision first, so it is not urgent.

> [!tip] The failure mode repeated in this session: look at the next item from this angle first
> In **8 of the 21** completed items, the premise written in the backlog was wrong: "the canvas path is already correct" (#32) · "only the wiring is left" (#42, #47: io was twice a prerequisite) · "there is no basis in the spec" (#40: there were four) · "measurement comes first" (#41: the vertical direction needs no measurement) · "just apply the §8 rule" (#48: it was **a rule that had not been adopted**) · "reuse `dropTargetAt`/`insertionAt` as they are" (Tab B: every export of that file has geometry in its contract, so the reusable share was 0) · **"this violates P1"** (#50: the cited clause deals with another layer, and §10.1 could even be read as having already decided that behavior. The defect itself was real, but both the grounds and the scope were wrong) · **"layout reserves space for badges but nobody draws them"** (#18: it does not reserve any. Moreover, 03-ux had already decided "intentionally excluded").
>
> The common cause is one: **the fixtures and tests never passed through that condition, so the golden stayed silent.** Before starting, ask first "is there an input in the fixtures that goes through this condition?". Tab B was caught by **reconnaissance before starting**, and #50 was caught **because an existing test failed**: it was lucky that there was a gate quoting the spec. When creating a new item, **actually open the cited clause** before writing it.
>
> And **independent review and measurement caught my defects five times**: `shiftIndent` CRLF (#43 reconnaissance) · the 5 `eolMixed` transitions (#46 synthesis) · the `header.align` regression (#48) · `E` dying under Hangul input + resize handles surviving during the connect tool (§8.1 self-review) · **drop reading the React state of dragstart in the same tick** (Tab B, exposed only when actually driven with synthetic events). All of these were things the safety nets I built did not catch.
>
> The lesson of the last one in particular: **UI event handlers are verified only by "actually pressing them".** Unit tests caught all the pure logic, but wiring that depends on state update timing lies outside pure functions and passed.

### Table of palette and source panel leftovers at the time

| Item | Spec | Note |
|------|------|------|
| Icon catalog section | §1.3 Tab A | AWS and general: just a matter of adding entries |
| Variant preset cards | §1.3 Tab A | Reuse `variantOptions(doc)` |
| Fuzzy search input | §1.3 Tab A | Icon catalog comes first |
| ~~Connect tool (E)~~ ✅ | §1.3 · §8.1 | Done: only the drag (port dot) path remains (#49) |
| ~~Tab B outline~~ ✅ | §1.3 | Done: tree, reparenting DnD, edge list, eye, target. Only multi-selection remains |
| Drag resize of the source panel | §1.1 | 28 to 60%, width also kept in localStorage → add a field to `panels.ts` |
| Source cursor → canvas camera sync | §2.2 | The spec has it off by default and there is no settings UI at all, so not implemented |

### List of other big unimplemented features at the time

Command palette (§6 `Mod+K`) · search and filter (§5) · N-hop focus mode · auto layout preview (§4.5) · empty state onboarding (§9.2) · settings gear (§1.2) · L3 Playwright E2E (ENVIRONMENT-BLOCKED)

> **Multi-selection** (✅ 2026-08-02) and **smart guides** (✅ 2026-08-11) were removed from this list. If the list goes stale, "what is left" cannot be read from here.

## Related Documents

- [[backlog]]: remaining work and recommended next steps
- [[IMPLEMENTATION_STATUS]]: what has been implemented (handoff ledger)
- [[0006-anchor-graph]]: design and implementation results of #9, #39, #53, #56
- [[03-ux]]: the UI spec that each item's § number points to
- [[02-boxmodel]]: the coordinate and insertion index contracts of #34 and #35
- [[01-schema]]: #9 anchor policy (§7.3), #20 canonical key order (§10.2)
- [[04-architecture]]: package dependency direction of #35, status of the store split
- [[learn-premise-verification]]: a learning note generalizing the "the premise was wrong" repeated in this record
- [[learn-adversarial-review-routine]]: the development routine that consumed this queue
