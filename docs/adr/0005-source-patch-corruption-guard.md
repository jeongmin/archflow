---
tags:
  - project/archflow
  - category/architecture
  - feature/io
  - pattern/source-patch
created: 2026-07-25
updated: 2026-07-25
status: accepted
type: adr
summary: applyOpsToSource re-parses the result of each op and throws if a YAML error that was not in the input appears. Notation combinations are unlimited, so individual corruptions cannot all be prevented; instead we put up a net that detects corruption itself
---

# ADR 0005 — Source patch corruption detection guard

## Decision

`applyOpsToSource` **reads back the result of each op and throws `SourcePatchError` if a YAML error that was not in the input appears.**

- The baseline is the multiset of error codes in the **input source**. Editing an already broken document is not itself blocked (only an increase in the same code counts as new).
- Not only `doc.errors` but also a throwing `toJS()` counts, as `UNREADABLE`: unresolved aliases do not show up in `errors`, yet the document cannot be read.
- studio's `dispatch`/`undo`/`redo` commit doc and source only **after both succeed** (`applyOpsAtomically`).

## Context

io corruption turned up in **four forms** this session ([[0001-yaml-source-patch-value-replacement]], [[0003-empty-sequence-insertion]], [[0004-removal-symmetry-and-flow-sequences]]). It followed the same pattern every time: only the notation used by the repo fixtures was tested, and other notation YAML allows was missed:

| Missed notation | Result |
|-----------|------|
| Block sequence at the same column as its key | The next sibling key sticks to the value line |
| Flow map parent | A block key is appended after the flow map |
| Multi-line flow (`]` on its own line) | The item lands at the `]` column and is silently lost |
| The collection key is not a sequence | The same key is written twice (`DUPLICATE_KEY`) |

Notation combinations are practically unlimited, so **a strategy of enumerating and preventing each corruption does not converge.** Moreover, `DUPLICATE_KEY` is warning level, so `toJS()` silently picked one side, **data disappeared with 0 diagnostics**, and studio wrote that result to disk as is.

So we changed direction: *detect* corruption instead of *preventing* it. As soon as this guard went in, it caught **4 unknown paths** (duplicate keys when `views`/`edges` is a map or scalar). With a prevention strategy we would not yet have known about them.

> [!note] Why the io layer
> `parseDocument` discards `doc.errors`, so until now no layer reported corruption. studio's `dispatch` catches only `SourcePatchError` (E999), and core's `validate` receives already broken text and emits irrelevant `E1xx` codes. The layer that made the edit should verify its validity, and since `applyOneToSource` already re-parses per op, the extra cost is only one more per op.

## Alternatives and reasons for rejection

| Alternative | Reason for rejection |
|------|-----------|
| Keep adding per-notation branches | Tried four times, and each time a new notation turned up. It does not converge |
| Make `parseDocument` throw on errors | That blocks the read path too, so **broken documents could not be opened**. Opening such documents and showing diagnostics is a core v1 feature (P7) |
| Check only in studio | The CLI and other consumers would be unprotected. `applyOpsToSource` is a public API |
| Silently return the input if the result is broken | The user could not tell that the edit vanished. Failure must be loud |
| Include semantic validation (`validate`) in the guard | Legitimate edits can produce warnings (e.g. dangling edge references after deleting a node: cascade deletion is the UI's responsibility), and diagnostics belong to core's pipeline. The guard looks only at **syntax and readability** |

## Consequences

- As soon as the guard went in it detected 4 unknown corruptions → instead of fixing those spots we left them to **fail loudly** (they are schema-violating input such as `views: {}`, so editing them is not supported).
- studio's `dispatch`/`undo`/`redo` are atomic. Previously `this.doc` was updated first, so a throw left doc and source out of step with no undo entry, and all later edits and saves ran against the wrong source. On failure, undo/redo also restore the stacks so they can be retried.
- Incidental finding: `validate` accepted a non-array `views` as is and **crashed** in `forEach` (an exception where a diagnostic should have been emitted). Fixed by filtering it the same way as `edges`.
- Cost: the fast-check property tests went from 2.1s → 4.0s. On the real usage path (1 op per dragStop) it is negligible compared with ELK at ≈120ms.

## Remaining risks

- The guard looks only at **syntax**. It cannot catch corruption that is syntactically valid but changes meaning (e.g. replacing an anchored value also changing the alias sites): those remain as individual rejections or open policy, like the anchor item in [[0004-removal-symmetry-and-flow-sequences]].
- The baseline comparison is a multiset of codes, so it passes if an error's **position** changes but the count stays the same.
- If the guard throws, that op is not applied. Callers must not expect partial application (`applyOpsToSource` was all-or-nothing to begin with).

## Related Documents

- [[0001-yaml-source-patch-value-replacement]] · [[0003-empty-sequence-insertion]] · [[0004-removal-symmetry-and-flow-sequences]]: the 3 individual corruption decisions this guard is a net for
- [[01-schema]]: §10 preservation rules for the UI edit ↔ text round trip
- [[IMPLEMENTATION_STATUS]]: remaining io risks
