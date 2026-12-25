---
tags:
  - project/archflow
  - category/architecture
  - feature/io
  - pattern/source-patch
created: 2026-08-01
updated: 2026-08-02
status: accepted
type: adr
summary: io owns an explicit side table (AnchorGraph) of anchors and aliases extracted from the CST in one pass. Phase 1 unified the 6 guards under one rule, "do not delete a definition whose alias remains outside the span", and closed #39 and #53. Phase 2 added a write policy and closed #9: inline expansion (byte copy) by default, with an inspector toggle to choose "All N shared places" (core fan-out + io edits only the definition). 5 of the 8 lines of the design were refuted by measurement (completed 2026-08-02)
---

# ADR 0006 — Anchor graph

## Decision

1. **io owns `AnchorGraph`.** An anchor is a **source representation** concept with byte offsets, and core does not know about bytes. Both the extraction function and the types are in `@archflow/io`.
2. **It is derived in two places, by the same function.** Each io op extracts it **fresh every time** from the `ydoc` it just parsed (the source changes per op within a batch, so an outer snapshot is always stale). studio extracts it once at `ingestSource`/recomputation time and gives it to the UI as a snapshot, which is **read-only**.
3. **The guards are unified under one rule**: *"Do not delete or replace an anchor definition whose alias remains outside the edit span."* Today six places each have a different rule (table below).
4. **(b) inline expansion vs (c) propagation is not decided now.** Both share this graph as their front part, and with the graph the choice stops being a global semantic and moves down to a **per-site choice at edit time** ("only this node / all N shared places"). Redefining the decision in backlog #9 is half of this ADR.

## Context

Anchor (`&a`) / alias (`*a`) is Excel's `=A1` reference. This editor keeps two ledgers (core in memory / io as text), and on edits that touch an anchored value **the two ledgers say different things**: core's `node.set` changes only one node, but when io replaces the anchor definition, every alias site changes. IMPLEMENTATION_STATUS has long listed as a "remaining risk" that the `fast-check` property does not generate anchors and so cannot catch this divergence.

Until now, anchor handling had grown as **ad hoc rules wherever something collided**. As of 2026-08-01 there are six places:

| Place | Current rule | Problem |
|------|-----------|------|
| `removeFlowSeqItem` (document.ts:1161) | **Always rejects** if there is an anchor or tag | Rejects even with 0 aliases: the single-item path (`emptySeqValueEdit`) **deletes silently**, but with 2 or more it rejects. Inconsistent within the same document |
| Block seq item removal | **Silently deletes** the anchor along with the line | If there is an alias, the corruption guard catches it as `UNREADABLE`, but the message does not state the cause |
| Map pair removal (**#53**) | **Leaves** the anchor | `{id: a, &k label: L}` → `{id: a, &k }`: a `""` key that did not exist (E102). The alias rebinds to the next pair |
| Flow seq **insertion** (**#39**) | The insertion point is `range[0]` = **after** the anchor token. **Block is already correct** (`itemLineStart`): the design draft was wrong to say both | `[&a NEW, {...}]`: **the anchor hijacks the new item**. The inverse operation hits the removeFlowSeqItem rejection, so **`Mod+Z` is a dead end** |
| `fillEmptySeqEdit`/`emptySeqValueEdit` (748·1133) | **Restores** the anchor and tag on the key line | Correct: the precedent for the unified rule |
| Edge demotion `hasUnportableTrivia` (1452) | Does not demote if there is an anchor or tag | Conservatively correct, but also blocks anchors with 0 aliases |

The root cause is that **nobody knows "how many aliases this anchor has, and where"**. The moment that fact is known, the six rules become one.

### Confirmed facts (measured 2026-08-01)

- A single `YAML.visit` can enumerate all anchors (including node type and range) and aliases (source name and range).
- **The anchor token is outside the node range**: in `a: &x {v: 1}` the range starts at `{`. This is exactly the mechanism of #39 and #53.
- `srcToken.props` is `undefined` at node level: the anchor token span cannot be obtained from the CST. It is located by **scanning backward through the text before the range** (the approach this repo already uses in `itemLineStart`, `flowSeparatorSpan`, etc.).
- `toJS()` makes alias references into **shared objects**. ~~`structuredClone` breaks that sharing~~ → **wrong**: `structuredClone` **preserves** sharing (measured), and only **field assignment** breaks it. The conclusion is the same: we must not rely on an invisible invariant that is not written down anywhere in the types, so we go with an explicit side table.

## Data model

```ts
// packages/io: owned by io because it is a source layer concept with byte offsets
export interface AnchorSite {
  /** Same coordinate system as diagnostic paths (R34): `["nodes", 0, "style"]`. */
  path: readonly (string | number)[];
  range: readonly [number, number];
}

export interface AnchorEntry {
  name: string;
  definition: AnchorSite;
  /** Span of the `&name` token itself (**outside** the node range). `null` = opaque → reject conservatively. */
  token: readonly [number, number] | null;
  aliases: readonly AnchorSite[];
}

export interface AnchorGraph {
  /** **Array in document order**, not a name map (see implementation result 2). */
  entries: readonly AnchorEntry[];
  sourceLength: number;
}

export function extractAnchorGraph(doc: YamlDocument, source: string): AnchorGraph;
/** The only predicate of the unified rule: does this span swallow a definition while aliases remain outside. */
export function danglingAliases(g: AnchorGraph, start: number, end: number): readonly { name; site }[];
/** Start of the place this node occupies: before its props (anchor/tag) if any. Used by insertion points and removal spans. */
export function nodeStartWithProps(src: string, node: YAML.Node): number;
```

`ownerOfPath` (path → owning object) was **not built**: putting badges at node level removed the need.
The inspector reconstructs the document path from the parent chain of `ResolvedNode` and compares prefixes (`anchorBadge.tsx`).

## Consumer contract

| Consumer | When derived | What it uses |
|--------|-----------|---------|
| Each io op (`applyOneToSource`) | **Per op, from its own ydoc**: during a batch, an outer graph is stale | Unified guard rule, insertion point correction, span extension |
| studio store | After `ingestSource` + `applyOpsAtomically` succeed | Snapshot `anchors` field (read-only) |
| Inspector | Snapshot | **Node-level** badge (not field-level: that would require changing 5 section signatures, and anchors under `kinds` have no corresponding field) |
| Planners (deletion etc.) | Snapshot | Announce the rejection reason by label **before execution** (the #54 approach) |

## Phases

### Phase 1 — Graph + guard unification + #39·#53 (no decision needed, ready to start)

The write **policy** does not change. Only consistency and two defects change.

| Place | After Phase 1 |
|------|--------------|
| Flow seq removal | Rejects only when an alias is **outside** the removal span (the reason states the alias position). With 0 aliases, deletes the anchor along with it, matching the single-item path |
| Block seq removal | Same rule: silent deletion → **clear rejection** if there is an alias (today the UNREADABLE guard catches it after the fact) |
| Map pair removal (#53) | With no alias, **include the anchor token in the span** (the `""` key disappears); with one, reject |
| Flow seq insertion (#39) | Move the insertion point **before the props (anchor/tag)**, so they stay with the original item. Both the hijacking and the undo dead end disappear. Block is unchanged |
| Empty sequence replacement | Keep as is (already follows the rule) |
| Edge demotion | Keep as is (conservative rejection, a Phase 2 candidate) |
| Inspector | Node-level badge (read-only): the wording states the **consequence** (`editing changes N other places`) |

**Verification**: ① extraction unit tests (scalar, map, sequence, nested, anchored key, `<<` as an ordinary key), ② lock each row of the guard table down byte for byte, ③ add an **arbitrary that generates anchors** to the io property tests, closing the recorded blind spot ("the property does not generate anchors, so it cannot catch this"). Contract: every op is either (success ∧ core≡io) ∨ a clear rejection. No silent divergence. ④ Mutant sweep (revert span extension, invert the alias presence check, remove the insertion point correction).

### Phase 2 — Write policy: site choice (started separately, needs one UI decision)

With the graph, #9's (b)/(c) is not a global policy but **two buttons in an edit dialog**:

> `style` is **shared by 3 places**: [Only this node] [All 3 shared places]

- **[Only this node]** = (b): editing an alias site → expand that site into a literal, then apply the new value. Editing the definition site → **expand-then-edit** (expand every alias site into a literal of the old value, remove the anchor, give only the target the new value). Deterministic and consistent with core's meaning (per site). *Rejected alternative*: relocating the anchor (moving the definition to the next alias site), because the rule for choosing the new definition place is arbitrary.
- **[All]** = a practical form of (c): **fan out into N ops** (precedent: EdgeInspector's `sources` propagation, one undo entry). core stays as is: the meaning of an op is not redefined.
- The warning surface reuses the after-the-fact banner from #54 (the "edit log warning" of §7.3 without a new primitive).

Left open: whether to carry anchors over into string notation on demotion (`- &e1 "a -> b"` is valid), and which button should be the default.


## Implementation results (Phase 1, 2026-08-01)

`packages/io/src/anchors.ts` + 3 guards (entry of `removeSeqItemEdit` · flow branch of `removePair` ·
`insertFlowSeqItem`). Tests +59 (1010 in total). 13 of 14 mutants detected (the remaining one is a
double defense at the token boundary: the scan's stop set already does the same job, so it is
unreachable, as stated in a code comment).

**Five things that differed from the design**, all caught by measurement:

1. **The backward scan had a silent corruption.** If the **last token** of a comment is a `&x` with the
   same name (`- &x # ref &x`), the scanner picks the one inside the comment. Inserting at that offset
   makes the new item get eaten by the comment and vanish, and because the result is valid YAML, the
   corruption guard stays silent too. Fixed by **masking comments before scanning** (since `#` can be
   part of an anchor name, `&a#b` is valid, only a `#` preceded by whitespace counts as a comment).
2. **One entry per name was wrong.** YAML accepts redefinition of the same name without error or
   warning, and an alias binds to **the nearest definition before it**. With a map, one definition
   silently disappears and the "would aliases dangle if this definition were removed" check is wrong
   → **array in document order + nearest-definition binding**.
3. **Tags rebind too.** Removing x from `[!!map {id: x}, {id: y}]` gives `[!!map {id: y}]`: y inherits
   the type. What was meant to handle only anchors was widened to **all props (anchor and tag)**.
4. **The range for the check is the item's range.** At first the actual deletion span (from the start
   of the line) was used, but a block sequence's range **starts at the `-` of the first item**, so it
   misjudged **the sequence's own anchor** as "being deleted" (`emptySeqValueEdit` restores that
   anchor).
5. **`dispatch` did not report whether it applied.** Even when the anchor guard rejected, the delete UI
   showed a "Deleted" banner (measured in a real browser). `dispatch` was changed to
   `Promise<boolean>` so callers can know: #56 exposed a defect that #54 had planted.

**Fixed along with it**: `ingestSource` was parsing the **original** (possibly CRLF). Graph offsets
must be in the same coordinate system as the snapshot source (LF), so it now parses `this.source`
(invariant A of #32, applied to the graph too).

**What Phase 1 did not close**: if an alias points to an **editable field value**, `node.set` still
splits doc↔source: `anchorprop.test.ts` **pins that divergence as today's fact** (Phase 2 flips that
table). The property immediately found that this surface is **wider** than the one document I picked.
And the delete UI cannot announce a rejection **in advance** (the planner does not look at the graph):
you only learn of it through E999 after clicking.

## Implementation results (Phase 2, 2026-08-02)

`packages/io/src/anchorwrite.ts` (policy) + wiring in `document.ts` + `apps/studio/.../anchorScope.ts` (UI model)
+ inspector segment + after-the-fact banner. Tests +43 (1063 in total). **All 13 mutants detected.**

**Five of the eight lines of the Phase 2 design were wrong**: measurement before starting caught four, a real browser caught one:

1. **`[All] = fan out into N ops` kills the anchor.** The document hash matches (so no check
   complains), but the value range of an alias site is the `*v` itself, so replacement overwrites it
   with a literal and `&v` is left an orphan with 0 aliases. From the next edit on, nothing is shared.
   → **Fan-out in core, only the single definition site in io.** In all five shapes the hashes match
   exactly (`1x6n56he3t8`/`1spnx5ohbni`/`4fcfvw0r1p`/`jghzvayskj`/`16offgrsp1l`), `*v` survives and
   **undo round-trips byte for byte**.
2. **The alias site half of `[Only this node]` was already implemented**: today's single `node.set`
   does exactly that and core≡io. The only thing Phase 2 newly wrote is the **definition site**
   (expand-then-edit).
3. **"Removing the anchor" is not done.** The core vocabulary has no anchors, and unconditionally
   deleting the token span gives `BLOCK_AS_IMPLICIT_KEY` on block values. An orphan anchor with 0
   aliases is **completely valid** (measured: 0 diagnostics), so it is **kept**: this is P6, and a
   name a person chose is not thrown away.
4. **"Site choice at edit time" cannot replace a global policy.** `anchorprop.test.ts` hits
   `applyOpsToSource` directly without UI, and **6 of the 11** producers of `node.set` are **outside
   the inspector** (canvas, reparenting, waypoints). → **The core of it is io's default policy**, and
   the toggle is an opt-in on top. As a result, the six paths without an inspector were fixed for free.
5. **The toggle does not fit next to the header badge** (real browser): the header has no `flexWrap`,
   so the title gets squashed to 0px. Moved down to the **first row of the panel body**.

**Expansion is a byte copy, not reserialization.** The source bytes of the definition value are put
into the alias place as they are: notation is preserved for free, `styledValue` is not involved and
the anchor token need not be touched. The price is that **multi-line values cannot be expanded**
(putting one in an inline place breaks the indentation) → edits to such definitions are rejected,
naming the anchor.

**The plan is rebuilt for every op.** If built once at batch start, earlier structural ops shift the
sites and it goes stale (measured: a single `node.remove` changed an alias path from `nodes.2` →
`nodes.1`). This also brings **order independence**.

**Deletion cannot ride the fan-out**: skipping aliases leaves them unresolved the moment the
definition is deleted. Deleting a definition site always expands first, so the "definition first"
order, which used to fail the whole batch with `SourcePatchError`, now succeeds.

**Closed blind spot**: **removed the two** `allowDiverge` exceptions in `anchorprop.test.ts` **and
deleted the field itself** (leaving it would make it a hideout for the next defect). Added 5 kinds of
documents (3 kinds of unreachable alias, two sites in the same node, sequence shorthand notation) and
a fan-out command. The contract is now absolute: **0 silent divergences**.

**What the real browser caught**: `disabled` on `SegmentGroup` turned off the **whole group**, so even
the always-available `[This place only]` was greyed out and it looked like "nothing can be picked".
Fixed by adding `SegmentOption.disabled` (per cell): **fewer** options and a **dead** control are
different states.

**Remaining**: the edge inspector has no toggle (`EdgeInspector` in `App.tsx` has no `key`, so it
cannot hold local state, and the ordinal problem of derived edge ids (R26) piles onto the fan-out).
io's default policy converges edges too, so **there is no divergence**, only no choice. And per-cell
disabling has only real-browser measurement as evidence, because the repo has no React render test
infrastructure (`environment: "node"`).

## Non-goals

- **YAML merge key (`<<`)**: not special in 1.2 core, so it parses as an ordinary key. Like `%YAML 1.1` being outside the contract: it is neither detected nor rejected, and is left to the unknown key diagnostic (W102).
- **Anchored keys** (`? &k`): recorded in the graph, but edits touching the key are rejected. 0 uses in fixtures or real use.
- Introducing an anchor concept into core: we will not. core stays ignorant of bytes and notation.

## Risks

- **Stale graph**: the source changes during a batch → io never accepts an outer graph (contract table). On a `sourceLength` mismatch, development builds throw.
- **Fragility of the backward scan**: irregular notation where tags and comments pile up before `&name`. Extraction tests lock down a collection of irregular cases, and on failure to locate, instead of removing the entry from the graph, **only that anchor is marked "opaque", not the whole edit rejected**, retreating to conservative rejection.
- **Direction of behavior change**: Phase 1 becomes **more permissive** in two places (deleting anchors with 0 aliases). The corruption guard still stands behind.

## Related Documents

- [[0004-removal-symmetry-and-flow-sequences]]: origin of the flow item rejection. This ADR makes that rejection conditional
- [[0005-source-patch-corruption-guard]]: the UNREADABLE backstop. The graph does not replace it but stands in front of it
- [[backlog-done]] #9 · #39 · #53 · #56: items this design closes or opens
- 01-schema §7.3: origin of the "inline expansion + edit log warning" convention
