---
tags:
  - project/archflow
  - category/architecture
  - feature/io
  - pattern/source-patch
created: 2026-07-25
updated: 2026-08-01
status: accepted
type: adr
summary: Removing the only item of a sequence replaces the value with `[]` to keep an empty collection, and flow sequences are edited by item + separator instead of by line. Fixing only the insertion side leaves the removal path that creates that state still writing invalid files
---

# ADR 0004 — Removal path symmetry and flow sequences

## Decision

1. **Removing the only item replaces the value with `[]`.** Deleting just the line leaves the key with no value, as in `edges:`, which is not the array the schema expects (`E104`) and diverges in meaning from `core.applyOps` (which keeps an empty array). A single helper, `removeSeqItemEdit(src, seq, item, ownerPair)`, makes the decision and performs the edit.
2. **Flow sequences are edited by item + separator.** Line-based removal wipes out the whole collection, and inserting a block dash item puts a block inside the brackets. `removeFlowSeqItem` / `insertFlowSeqItem` are used when `seq.flow === true`.
   - Append attaches at **the end of the last item**, not before the closing `]` (see the warning below).
   - YAML allows a trailing comma (`[a,]`), so if one already exists, no second separator is added.
   - **The sequence's own notation wins**: an empty sequence written as `key: []` is filled inline even if the parent is a block map. Editing does not change the notation a person chose.
3. **The meaning of `NodeLoc.ownerPair` is extended** from "the children pair, or null for root" to "the pair whose value is `parentSeq`". For root it is the top-level `nodes:` pair. The new `locateNode(doc, id)` passes that pair along.

## Context

[[0003-empty-sequence-insertion]] fixed only the side that **inserts** into an empty collection. But the removal path that *creates* that empty state was writing invalid files, so only half of the "empty collection" defect had been closed.

`children` already had a special case (`parentSeq.items.length === 1 && ownerPair` → replace with `: []`). But `ownerPair` was null at root, and `removeEdge`/`removeView` called `removeSeqItem` directly, so the special case never reached those three collections:

| Input | op | Before the fix |
|------|----|---------|
| `edges:\n  - "a -> b"` | `edge.remove` | `edges:` → `E104` |
| Last view in `views:` | `view.remove` | `views:` → `E104` + meaning DIVERGE |
| Last node in top-level `nodes:` | `node.remove` | `nodes:` → `E104` |
| `nodes: [{id: a}, {id: b}]` | `node.remove` | `version: 1\n]`: **the whole collection is lost** |
| `nodes: [{id: a}]` | `node.add` | Block dash inside the brackets → parse error |

The special case existed only for `children` because `ownerPair` was narrowly defined as "the children pair". Widening the definition to "the pair that owns parentSeq" includes root naturally, and the three removal functions share the same helper.

## Alternatives and reasons for rejection

| Alternative | Reason for rejection |
|------|-----------|
| Delete the key too when removing the only item | `core.applyOps` keeps an empty array, so doc and source would diverge in meaning. Also, `nodes` is required by the schema, so deleting it gives `E101` |
| Reject flow sequences with `SourcePatchError` | Better than corruption, but removal and insertion would become impossible altogether in documents like `minimal.arch.yaml` (flow notation). An editor that cannot handle documents in a particular notation contradicts the v1 goal ("preserve the style a person wrote") |
| Promote flow sequences to block to handle them | Editing would change the notation a person chose. Following the style is right, consistent with `[[0003-empty-sequence-insertion]]` keeping inline for flow parents |
| Leave `ownerPair` as is and have each removal function find its own pair | The same `pairOf(rootMap(doc), …)` would be scattered in three places. `removeEdge`/`removeView` actually did this (each looking up its root pair), but on the node side `NodeLoc` has already walked the tree, so carrying it in that result is natural |

> [!warning] The first fix **again** tested only single-line flow and missed multi-line flow
> `insertFlowSeqItem` inserted **right before** the closing `]`, so when `]` was on its own line at a column no greater than the owning key's column (multi-line flow notation: `nodes: [\n  {id: a}\n]`), the new item landed at that column and violated the indentation rule for flow continuation lines. `BAD_INDENT` + **the inserted item was silently lost**. 5 review lenses reproduced the same bug independently.
>
> This is the third instance of the same failure mode this session: [[0001-yaml-source-patch-value-replacement]](block sequence at the same column), [[0003-empty-sequence-insertion]](flow map parent), and here (multi-line flow). **Lesson: ask "is this notation also valid YAML" at the time you write the test.** That the repo fixtures use only one notation does not mean it is enough to support only that notation. Moving the insertion point to the end of the last item makes it valid regardless of notation.

## Consequences

- 21 regression guards: 3 only-item removal cases + flow removal and insertion + multi-line flow (`]` at column 0 / aligned with the key column) + trailing comma + flow notation round trip + anchor preservation + key line comment preservation + rejection of removing an anchored item.
- `node.move` (remove, then reinsert) also works with flow notation.
- Ran **52 remove and add ops over every node** of the two fixtures (minimal: 8 nodes, all flow maps / platform: 18 nodes, mixed block+flow) and confirmed 0 cases of YAML corruption and identical meaning in all cases compared with `core.applyOps`.
- The `[]` replacement preserves the anchor, tag and comment on the key line. Losing the anchor leaves aliases elsewhere unresolved, and re-parsing fails **with an exception, not a Diagnostic** (`ReferenceError: Unresolved alias`). Comment preservation is a path actually exercised by the `children:  # free mode (default) …` notation in the platform fixture.
- Removing a flow item that has an anchor or tag is **rejected** with `SourcePatchError`: the anchor is outside the item range, so it would be left behind and rebind to the next item, silently changing what aliases mean. Neither keeping nor deleting it is right, so it is left open (anchor policy, schema §7.3).

## Remaining risks

- `upsertView`'s view replacement rewrites the whole item node, so **comments, alignment and inline notation** inside the item are not preserved. **The block path is affected more widely**: flow keeps a single line with `yamlFlow`, but block uses `serializeSeqItem` (=`YAML.stringify`), so an item written on one line spreads over several lines and inline sequences such as `collapse: [a, b]` also become block (measured: the `overview` view in the fixture). The sentence had been shortened to "flow view replacement" and carried into the backlog and IMPLEMENTATION_STATUS just as narrowly; this was corrected on 2026-08-01. **Closing it needs a decision first**: switching to field-level edits would preserve anchors, which falls into #9 (meaning divergence at alias sites), and turns comment loss into stale comments, which requires the #52 judgment. `comments.test.ts` locks the current behavior down byte for byte.
- ~~The path that adds a key to an empty **map** (`node: {}`, `kinds: {}`) is still unverified.~~ → **Verified (2026-08-01, no defect)**. There is no op that inserts a key into a nested map at all (`NodeField`/`EdgeField` are flat, so `node.set style` replaces the map value as a whole). `valuestyle.test.ts` covers the combinations of empty flow map replacement, `layout: {}`, keys with no value and trailing comments. Also, the "empty block map" branch of `setMapField` was **unreachable** (YAML cannot express an empty block map) and was removed.
- ~~A negative `index` diverges from `core.applyOps`~~ → **Resolved (2026-08-01)**. With `core.isValidInsertIndex`, core and io use **the same predicate** and accept only integers of 0 or more (rejection, not clamping: clamping would send negatives into the mid-insertion path and touch the #9, #38, #39 and #52 surface). Decimals and NaN blowing up as a raw `TypeError` in io was closed at the same time.
- ~~`removeFlowSeqItem` has almost the same logic as the flow branch of `removePair`~~ → **Merged (2026-08-01)**, and inside that "almost" were **two correctness defects**: the separator absorption scan used `/\s/` and was blind to comments, so (i) it ate the protective space in a same-line comment after the separator, giving `[#` → `MISSING_CHAR`, and (ii) when the separator was on the line after a comment, it failed to eat the comma, giving `[ ,` → `UNEXPECTED_TOKEN`. (i) is sequence-only; (ii) affects both sequences and maps. The corruption guard caught it, so files were not damaged, but in studio **that node could be neither deleted nor moved**. Fixed with a single `flowSeparatorSpan`, which both callers now share (the order matters: fix first, then extract; the reverse would promote the defect into the shared code). `addEdge` still duplicates the block branch of `insertSeqItem`: it cannot use `serializeSeqItem` because of R4 (always quote).
- **Removing an anchored map pair** is not rejected, unlike seq items (the key anchor is outside the span and the value anchor inside, so the same rule does not apply). Removing `label` from `{id: a, &k label: L}` leaves `&k` behind, creating a `""` key that did not exist, and `*k` rebinds to the next pair: handed to #9 as a **measured case**.
- The fundamental problem that there is no corruption detection defense remains: a guard where `applyOpsToSource` re-parses the result and detects new errors is left as follow-up work ([[0001-yaml-source-patch-value-replacement]]). Given that io corruption turned up in four forms this session, that net is the most valuable.

## Related Documents

- [[0003-empty-sequence-insertion]]: the corresponding decision on the insertion side (this ADR completes the symmetry)
- [[0001-yaml-source-patch-value-replacement]]: value replacement path, lack of corruption detection
- [[01-schema]]: §10.1 mapping of UI actions to document changes, §10.2 detailed serialization rules
