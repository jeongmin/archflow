---
tags:
  - project/archflow
  - category/architecture
  - type/index
created: 2026-07-25
updated: 2026-07-25
status: active
type: index
summary: archflow ADR index, a record of structural decisions that are expensive to reverse. If the design docs (docs/design) are "what we build", ADRs are "why we decided this way and what we discarded"
---

# archflow ADR (Architecture Decision Records)

While `docs/design/` defines **what we build** (contracts and specs), ADRs record **why it was decided that way and which alternatives were discarded and why**.

## When to write an ADR

- Decisions that are expensive to reverse (data format, package boundaries, coordinate system, save strategy)
- Decisions that **reverse a design document**: something the spec marked "excluded to Phase 2" was pulled forward, or conversely taken out
- Decisions that **explicitly rejected** a plausible alternative: the kind someone might later ask "why didn't we use this?" about
- Traps confirmed by reproduction: places where the same mistake could recur

Simple bug fixes, refactoring and implementing what the spec already says are not ADR material (a commit message is enough).

## Format

`NNNN-kebab-slug.md`, with monotonically increasing numbers. Each document contains **decision / context / alternatives and reasons for rejection / consequences**, and records what to look at when reverting. Status only changes from `accepted` → (`superseded by [[NNNN-...]]`): the body of an existing ADR is not edited to erase history.

## List

| # | Title | Status |
|---|------|------|
| [0001](0001-yaml-source-patch-value-replacement.md) | Value replacement and quoting policy for YAML source patches | accepted |
| [0002](0002-waypoint-editing-in-v1.md) | Include waypoint editing in v1 (reverses R23) | accepted |
| [0003](0003-empty-sequence-insertion.md) | Inserting an item into an empty sequence | accepted |
| [0004](0004-removal-symmetry-and-flow-sequences.md) | Removal path symmetry and flow sequences | accepted |
| [0005](0005-source-patch-corruption-guard.md) | Source patch corruption detection guard | accepted |

## Related Documents

- [[01-schema]]: §10 preservation rules for the UI edit ↔ text round trip (the contract these ADRs cite)
- [[00-DESIGN]]: R1~R40 list of design decisions (the decision record format before ADRs)
- [[IMPLEMENTATION_STATUS]]: ledger of implementation status
