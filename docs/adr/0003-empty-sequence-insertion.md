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
summary: When adding an item to an empty sequence (`children: []`), replace the value itself with a block sequence instead of writing a new key or appending after the value. Treating an empty sequence as "no key" caused the duplicate keys and column-0 items
---

# ADR 0003 — Inserting an item into an empty sequence

## Decision

When an item is added while `map[key]` is **an empty sequence or null**, we do not write a new key or append after the value: we **replace the value itself**. `isEmptySeqPair(pair)` makes the decision, and a single helper, `fillEmptySeqEdit(src, map, pair, items, blockItem)`, performs the edit.

**Follow the style of the owning map**: a block sequence for a block map, inline for a flow map:

```yaml
# block parent
children: []                    →  children:
                                     - id: leaf
# flow parent (inserting a block sequence gives BLOCK_IN_FLOW)
- {id: grp, children: []}       →  - {id: grp, children: [{id: leaf}]}
```

The rest of the key line (anchor `&a`, tag, trailing comment) is reattached to the key line, and CRLF line terminators are preserved.

## Context

All 4 insertion paths (`addNode` at top level and in parent children, `addEdge`, `upsertView`) required `YAML.isSeq(seq) && seq.items.length > 0`, and handled every other case as **"there is no key"**. An empty sequence fell between the two conditions, and reproduction confirmed that all of these broke:

| Input | op | Result |
|------|----|------|
| `children: []` | `node.add` | `children:` key appears **twice** → `DUPLICATE_KEY` |
| `children:` (no value) | `node.add` | Same |
| `nodes: []` | `node.add` | Item lands at **column 0** → `MULTILINE_IMPLICIT_KEY` |
| `edges: []` | `edge.add` | `edges:` key appears twice → `DUPLICATE_KEY` |
| `views: []` | `view.upsert` | Item at column 0 |

`DUPLICATE_KEY` is only a YAML warning level, so `toJS()` silently picks one side and **data disappears with 0 diagnostics**.

The root cause is "where does the indentation come from". `seqItemIndent` derives the indentation from the column of the first sibling item, and an empty sequence has no sibling, so it returns 0. An empty sequence therefore cannot be handled by append and needs a separate edit that computes the indentation from the key column.

> [!note] Why fix it now
> This is the spot you step on as soon as the node inspector starts using `node.add` (adding a node from the palette). Creating an empty container and adding its first child goes through exactly this path.

## Alternatives and reasons for rejection

| Alternative | Reason for rejection |
|------|-----------|
| Handle the empty sequence inside `insertSeqItem` | That function takes only `seq` and does not know the parent pair. Without the key column and colon position it cannot compute the indentation. Changing the signature to take a pair would change every call site anyway |
| Two-step edit: on an empty sequence, first delete `[]`, then write the key anew | The 2 edits overlap, breaking `applyEdits`' "non-overlapping edits" precondition, and the intermediate state is invalid |
| Fill it as flow, like `key: [item]` | §10.1 specifies block-style append for node and edge items. If only the first item is flow, adding the second would require converting back to block |
| Forbid empty sequences in `validate` | An empty `children: []` is valid under the schema and something a person can write. This would move a write-side defect into a read-side restriction |

> [!warning] The first fix missed flow map parents: an adversarial review caught it with a real fixture
> It handled only block parents and did not check `fixtures/minimal.arch.yaml` (flow maps in the form `- {id: web, label: Web App}` for **all 8** nodes). `node.add` on that fixture appended a block `children:` key after the flow map, breaking it with `MISSING_CHAR` + `E101`, and because `editorStore` updates doc separately with `core.applyOps`, `save()` wrote invalid source to disk **with no signal in the UI**. The tests also verified only block-style parents and hid the hole behind green: **the same failure mode** as in [[0001-yaml-source-patch-value-replacement]] (tests not representing notation that actually exists in the repo).

## Consequences

- 12 regression guards: 4 empty sequence cases + key with no value + 3 flow map parent cases (`children: []` / no children key / the actual minimal fixture) + trailing comment + anchor + CRLF + rejection of a non-sequence value. Insertion into a non-empty sequence is locked down by byte identity.
- `addChildrenKey` has a narrower role: it is called **only when a block parent has no children key at all**.
- If the `children` value is not a sequence, it now fails with `SourcePatchError` instead of a raw `TypeError`. This restores the existing `isSeq` guard that the first fix lost through an `as YAML.YAMLSeq` cast.
- Preserving anchors made diagnostics **accurate**: if a child is added to `children: &c []` and another node aliases it with `*c`, two parents sharing the same list is what that document actually means, so `E202` (duplicate id) is the correct result. Before the first fix, the anchor was deleted and the document broke with "Unresolved alias".

## Remaining risks

- **The removal side is not symmetric**: removing the last item of a top-level collection leaves only `edges:` (null), which gives `E104` ("expected: array"). Only `children` has a special case that replaces the value with `[]`. Only the insertion side was fixed, so the path that *creates* that state still writes a file that cannot be reloaded.
- **Non-empty flow sequences** (`nodes: [{id: a}, {id: b}]`) support neither insertion nor removal: removal deletes the whole line and wipes out the collection. This ADR covers only empty flow sequences.
- ~~The path that adds a key to an empty **map** (`node: {}`, `kinds: {}`) has not been verified.~~ → **Verified (2026-08-01, no defect)**. The failure mode of empty sequences (no sibling, so `seqItemIndent` returns 0) does not apply to maps: there is no op that inserts a key into a nested map at all (`NodeField`/`EdgeField` are flat, so `node.set style` replaces the map **value as a whole**), and replacing an empty flow map works correctly. `valuestyle.test.ts` covers `style: {}`, `layout: {}`, keys with no value, trailing comments and multi-line notation. Also, the "empty block map" branch of `setMapField` was **unreachable** (YAML cannot express an empty block map: `{}` is always flow) and was removed.
- Line breaks inside a block item body are still fixed to LF (`serializeSeqItem`). Only the key line preserves CRLF.

## Related Documents

- [[0001-yaml-source-patch-value-replacement]]: the corresponding decision for the value replacement path (same file, same kind of trap)
- [[01-schema]]: §10.2 detailed serialization rules
- [[IMPLEMENTATION_STATUS]]: list of remaining io risks
