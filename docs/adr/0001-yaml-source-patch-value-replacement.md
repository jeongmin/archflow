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
summary: Value substitution must go through a single helper (replaceValueEdit) that puts the original line terminator back, and whether to quote a plain scalar is asked of the parser instead of a reserved-word denylist. Delegating entirely to yamlFlow is rejected because it changes output bytes
---

# ADR 0001: value substitution and quoting policy for YAML source patches

## Decision

In the minimally invasive source patch of `packages/io/src/document.ts`

1. **Every value substitution goes through one of two helpers.**
   - `replaceValueEdit(src, node, text)`: places without a key (sequence items). If the node range ends with a line terminator, that terminator (`\n`/`\r\n`) is put back.
   - `replacePairValueEdit(src, pair, text)`: the value of a mapping pair. If the value has width on the same line as the key, it is replaced in place (bytes preserved); otherwise the span **from right after the colon** to the end of the value is swapped, so that the value always sits on the key line.
2. **Whether something can be written plain (unquoted) is decided by asking the parser**: `PLAIN_RE.test(s) && typeof YAML.parse(s) === "string"`. No reserved-word list is maintained by hand. The reference version is **YAML 1.2 core**.

## Context

The document format allows both flow (`{x: 1, y: 2}`) and block style, and it is natural for a hand-written document to write nested values as blocks:

```yaml
- id: grp
  layout:
    mode: row
    gap: 20
  variant: band
```

UI editing, on the other hand, always writes nested values as one flow line (§10.2). But in the `yaml` AST, **the `range[0..1)` of a block style value node includes the final line terminator**. Swapping that range for flow text without a terminator glues the next sibling key onto the value line:

```yaml
  layout:
    {mode: column, gap: 8}    variant: band     # YAML UNEXPECTED_TOKEN
```

What was worse is that this proceeded silently. `parseDocument` does not look at `doc.errors`, so `applyOpsToSource` returned a broken string without an exception, and studio's `dispatch` adopted that result as the source as is.

The same file had this pattern (`{start: r[0], end: r[1], text}`) in **5 places**, and reproduction confirmed that 4 of them broke documents:

| Path | Trigger | Result |
|------|--------|------|
| `setMapField` substitution | Updating block `layout`/`tags`/`label` | A sibling key is glued onto the value line |
| `setEdgeField` demotion | Removing `waypoints` from a block map edge | **One edge lost** + parse failure |
| `setEdgeField` promotion | Adding `waypoints` to a block scalar edge string | The next edge is lost |
| `renameNode` id substitution | Renaming a block scalar `id` | `BLOCK_AS_IMPLICIT_KEY` |

Quoting was a separate defect. A string that passes `PLAIN_RE` (`^[A-Za-z][A-Za-z0-9_-]*$`) is written as is, but `true`/`False`/`NULL` are tagged as bool or null on reparse, so `label: "true"` becomes a boolean → E104 → canvas frozen. Measured, the exposed set was exactly 9 (`true|True|TRUE|false|False|FALSE|null|Null|NULL`).

> [!warning] `range[1] === range[2]` must not be used as the discriminator
> It was the first candidate, but **flow collections also have `r1===r2` true**. Using it as the discriminator inserts a newline after `{id: leaf, position: {x:1,y:2}` and creates **new corruption**. The real discriminator must be "does the value range end with a line terminator".

> [!warning] Restoring the line terminator was not enough: the problem is the **substitution start point**
> The first fix, which only put the terminator back, missed two cases, and adversarial review found them by reproduction.
> 1. **A block sequence in the same column as its key** (the default dump of js-yaml/pyyaml, a style common in k8s manifests). The range of a block collection value starts on the *next line* after the key, and YAML allows a sequence to sit in the same column as the key. Flow text placed there does not hold as a mapping value: `tags:\n[x, y]` → `MISSING_CHAR`, the tags value is lost.
> 2. **A key without a value** (`layout:`). yaml creates a zero-width value node, and that object is truthy so it takes the substitution branch. In-place substitution sticks directly to the colon, `layout:{mode: row}` → it parses, but the key is mangled and data vanishes **silently with 0 diagnostics**.
>
> Both are closed by pulling the value up to the key line. The tests of the first fix only used styles where the value is indented further than the key, covering this hole with green, because all 4 repo fixtures were of that style.

## Alternatives and reasons for rejection

| Alternative | Reason for rejection |
|------|-----------|
| Handle the terminator individually at each substitution point | Fixing only 1 of 5 places was the original mistake. Every new value substitution path would hit the same trap again: push it down into a helper and close it once |
| Put the rule into the `applyEdits` layer | `removePair`/`removeSeqItem` delete up to `r[2]` and **intentionally** absorb the newline. A rule in the common layer would make them misbehave |
| Delegate `yamlFlow` entirely to `YAML.stringify(v, {collectionStyle:"flow"})` | Attractive because the library decides quoting too, but the quotes on values with spaces or parentheses such as `Encoder (FFmpeg)` and `External network` **disappear**. It changes unrelated output bytes beyond the scope of this change (blocking 2 corruptions). Left as a separate decision |
| Keep a reserved-word denylist | Equally correct, but if `PLAIN_RE` is relaxed later (for example allowing a leading digit), the list silently falls short. The parser oracle delegates the decision to the parser, so there is no drift |
| Ask the oracle **both** 1.2 and 1.1 and quote `yes`/`no`/`y` too | An attempt to protect `%YAML 1.1` documents, but **rejected**. (a) Our canonical output `position: {x: 1, y: 2}` changes to `{x: 1, "y": 2}`, violating the format §10.1 prescribes, since `y` is a bool in 1.1. (b) But in 1.1 the **key `y` also** becomes `true`, so quoting only values still leaves `position` broken. It gives half the reassurance and only dirties the output |
| Pin the reader to `{version: "1.2"}` | Measured: the `%YAML 1.1` directive **takes precedence** over this option (`parseDocument(src, {version:"1.2"})` still reads `k: no` as `false` with no error). Pinning is impossible |

## Consequences

- The 5 value substitution paths converge on two helpers (with/without a key): adding a new path does not run into the trap again.
- 20 regression guards. Reverting the fix makes exactly these 20 fail (confirming they are not empty tests).
- CRLF line terminators are preserved on value substitution paths (before, only that line turned into LF and EOLs got mixed). **Insert and delete paths still hard-code `\n`**, so EOLs can be mixed in CRLF documents: outside the scope of this ADR.
- Block collection values are pulled up to the key line: `layout:\n  mode: row` → `layout: {mode: column, gap: 8}`. This is valid regardless of indentation style and conforms to the "one flow line" rule of §10.1.
- The criterion for plain quoting is YAML 1.2 core. `yes`/`no`/`on`/`off` are not quoted (avoids over-quoting).

## Remaining risks

- **There is no corruption detection defense.** `parseDocument` discards `doc.errors`, so if new corruption appears in the future it passes **silently again**. A guard in `applyOpsToSource`, "new YAML errors relative to the input baseline → throw", remains as follow-up work. This ADR closed the known paths and cannot detect unknown ones.
- **`%YAML 1.1` documents are outside the contract.** In 1.1 even our `{x, y}` keys become bool and cannot be protected by quoting, and pinning the reader version loses to the directive. Detecting and refusing them is the right response and remains as follow-up work.
- **The path for adding items to an empty collection** (`children: []`, `nodes: []`, `edges: []`) remains as a separate defect: it creates a second key of the same name or attaches items at column 0. It is an insert path, not value substitution, so outside the scope of this ADR.
- **Anchors/aliases**: the anchor (`&a`) is outside the value range, so it survives the substitution and even the alias (`*a`) sites change value. `core.applyOps` changes only one place in the expanded object, so doc↔source diverge in meaning. Before the first fix this showed up as a parse error, but now it passes silently.

## Related Documents

- [[01-schema]]: §10.2 detailed serialization rules (where this decision is reflected as a contract)
- [[00-DESIGN]]: P6 UI editing = minimally invasive writes
- [[IMPLEMENTATION_STATUS]]: WP2 io
