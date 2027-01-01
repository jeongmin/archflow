---
tags:
  - project/archflow
  - category/spec
  - category/testing
  - feature/diagram-editor
created: 2026-07-24
updated: 2026-07-24
status: approved-for-implementation
type: verification-contract
summary: Post-implementation verification contract: L0–L5 gates, DoD commands per package, 12 E2E scenarios, performance gate, final GOAL acceptance scenario and completion declaration conditions
---

# Implementation verification contract (Verification → GOAL)

> Purpose: a machine-judged contract that lets an implementing agent **run verification itself without human intervention, and declare the GOAL and finish when every gate is green**.
> Where it conflicts with the decision table (R#) of [00-DESIGN](00-DESIGN.md), R# takes precedence.

## 0. Principles

1. **Machines make the judgment**: every gate has the form `1 command + exit 0`. "It seems to work" is not a judgment.
2. **Local = same command as CI**: what an agent runs locally must be the same as what CI runs (`pnpm verify`).
3. **Goldens are a contract**: change golden files only for "an intended design change", with `--update` + the diff recorded with its rationale in the commit message.
4. **Human eyes are spent only on the 10-minute GOAL demo**: every earlier step is automatic.

## 1. Verification layers (L0–L5)

| Level | Name | Command (contract) | When |
|------|------|-------------|------|
| L0 | Static | `pnpm verify:static` = typecheck + eslint (including dependency direction rules) + prettier check | every commit |
| L1 | Unit/golden | `pnpm verify:unit` = vitest for all packages | every commit |
| L2 | Package contract | `pnpm verify:contract` = roundtrip, equivalence, determinism properties + goldens | when a WP completes |
| L3 | Integration E2E | `pnpm verify:e2e` = 12 Playwright (OPFS fake) scenarios | integration stage |
| L4 | Performance | `pnpm verify:perf` = 500-node fixture benchmark (numbers in §5) | integration stage |
| L5 | **GOAL acceptance** | `pnpm verify:goal` = the §6 scenario script | once, at the end |

`pnpm verify` = all of L0→L4. `verify:quick` = L0+L1 (for the development loop).

## 2. WP0 gate (blocks other WPs from starting)

| Spike | Deliverable | Judgment |
|----------|--------|------|
| ELK 500-node measurement | `docs/design/spike-elk.md`: p50/p95 ms + adopted option constants | the TBD in the §5 budget table is replaced by measured values |
| RF container hit model | `docs/design/spike-rf-hit.md`: adopted option (wrapper combination or SVG fallback) + demo code | the table of 4 click/drag/header cases is all ✓ |
| FilePort/OPFS harness | the `FilePort` interface of `@archflow/studio` + OPFS and in-memory implementations + smoke tests | passes as part of `verify:unit` |
| Contract made concrete | `types.ts` + `archflow.schema.json` + 2 fixtures (minimal/platform) | fixtures pass schema validation, R1–R40 compliance checklist committed |

## 3. DoD gates per package (L1–L2)

| Package | Criteria (all automated tests) |
|--------|------------------------------|
| core | diagnostic catalog snapshot matches · each of the 9 `DocPatchOp` kinds has `apply(inverse(op))` = identity (fast-check ≥1000 runs) · rename rewrites edge and view references too |
| io | **roundtrip**: comments, key order and quoting style are preserved when a fixture is parsed and serialized (byte diff = only intended changes such as position) · **equivalence**: `parse(applyToSource(ops)) ≡ applyOps(doc, ops)` property over the 9 op kinds · error on detecting an unquoted EdgeString `#tag` (R4) |
| layout | golden JSON matches · **determinism**: same input 100 times → same output hash · partial pin: the final coordinates of nodes with coordinates = input coordinates (R36, byte identical) |
| routing | path goldens · **RF parity**: identical character for character with the `@xyflow/system` path string on the same input (R29) |
| scene | incremental == full: the result of `compile(doc,view,{dirty})` ≡ a full recompile (property over arbitrary drag sequences, R37) · snapshot of edge lifting/merging on collapse |
| react | adapter units: no parentId, absolute coordinate mapping, a drop reparent produces 1 `node.move` op · container hit model = regression test of the option the spike adopted |
| export | SVG/PNG golden images (pixelmatch, diff ≤ 0.1% px) · standalone HTML: single file · 0 external requests (CSP simulation) · view and pan/zoom E2E · fail if the bundle budget (06-export table) is exceeded |
| cli | `validate`: snapshot of expected diagnostics per fixture (code, path, exit code, R34) · `fmt`: idempotent (2 runs = 1 run) |
| studio | store units (undo/redo, conflict state transitions R31, R32) + E2E is L3 |

## 4. 12 integration E2E scenarios (L3, Playwright + OPFS fake)

| # | Scenario | Key assert |
|---|----------|-------------|
| 1 | Open file → render | node/edge counts and view chips of the platform fixture |
| 2 | External edit (simulated agent) → auto reload | edit the OPFS file directly → reflected on canvas (within 700ms polling + parse margin) |
| 3 | Drag → save | the YAML diff is only the one `position` of that node (comments and order preserved) |
| 4 | External edit while dirty → conflict banner | the result of each of the 3 button branches (disk/my changes/merge positions only) |
| 5 | File with a parse error | keep last-good + error overlay (shows the line) → recovers automatically once fixed |
| 6 | View switch + dim/hide toggle | only matching elements active (R18, R22 priority) |
| 7 | Focus mode 1/2/3-hop + Esc | the displayed set is correct, not saved in the doc (R19) |
| 8 | collapse/expand | `+N` badge, edge lifting `×n`, session vs document save distinction (R20) |
| 9 | Multi-select align/distribute + undo | coordinate results + restored with 1 undo |
| 10 | Group/ungroup (Mod+G) | children **keep absolute coordinates** (recomputed relative to parent), on ungroup they move up to the grandparent + edges of the container are cascade-deleted, restored with 1 undo |
| 11 | row container reorder + free↔row switch | order = array order, positions handled in bulk |
| 12 | 3 exports | SVG/PNG download output + open standalone HTML in a new page and view switching works |

> [!note] Op names were removed from the acceptance criterion of item 10 (2026-08-02, #59)
> The original wrote the criterion in terms of the `node.wrap`/`unwrap` **ops**, but those two ops were **dead
> ops** that throw at the door of io (`structuralFallback`). The implementation composes them from existing ops (`grouping.ts`). An acceptance criterion should be
> the **result**, not the means, so the sentence was changed to the result: whichever path builds it, it passes if the children's absolute coordinates are kept
> and it comes back with a single undo. Reviving the ops themselves is backlog #67.
>
> 2026-11-30: with #67, io now applies `node.wrap`/`unwrap` by moving the source text, so grouping is now a single `node.wrap`.
> Ungrouping still composes move + delete because it needs the edge and view cascade. The acceptance criterion stays as the result sentence.

## 5. Performance gate (L4): 500-node/800-edge fixture

| Item | Budget | Notes |
|------|------|------|
| File reload → render complete | **TBD ← fixed by the WP0 ELK measurement** (upper guideline 300ms; if exceeded, the R38 negotiation procedure) | includes checking that last-good is kept |
| Pan/zoom frames | p95 ≥ 55fps | measured with Playwright trace |
| Edges following during drag | dirty-subtree recomputation per frame ≤ 8ms | the R37 incremental path |
| Total `verify` duration | ≤ 10 minutes (CI) | keeps the upkeep cost of the gate itself in check |

## 6. GOAL: final acceptance scenario (L5)

`pnpm verify:goal` performs the following **in order, as a script**, and exits 0 if all pass:

1. **Source-of-truth validation**: `archflow validate examples/platform.arch.yaml` → 0 errors
2. **Render golden**: load studio headless → screenshot → golden diff ≤ 0.1%
3. **AI collaboration simulation** (verifies the core of the product):
   a. the script adds 2 nodes + 3 edges to the YAML **without coordinates** (in the agent role)
   b. auto reload → assert that the new nodes are placed by ELK
   c. assert that **all existing node coordinates are byte-unchanged** (R36: "AI cannot touch what a person placed")
   d. simulate a UI drag → save → assert the YAML diff is one position ("a person does not break the structure AI made")
4. **Complexity management**: SVG export with view `caption` active + `live-captions` collapsed → golden matches (partial export applied)
5. **3 outputs**: generate SVG, PNG and standalone HTML; open the standalone with Playwright and assert view switching and pan/zoom work
6. **Lossless round trip**: reparse the file that went through 3-a to d → passes the schema + assert comments are preserved

**Condition for declaring the GOAL**: L0–L5 all exit 0 + a per-gate result table recorded in `IMPLEMENTATION_STATUS.md` → write `GOAL: ACHIEVED (commit hash)` on the last line. This is the only definition of "implementation complete".

## 7. Protocol on failure

| Situation | Action |
|------|------|
| Gate failure | reread the design document of that package (§document map) → fix → verify again. After 3 failures, record the cause analysis in STATUS and do not move on to the next WP |
| A golden changes "legitimately" | record the diff rationale in the commit message before `--update` (updating goldens without rationale = reason to reject in review) |
| A contract (R#) turns out to be unimplementable | **do not modify 00-DESIGN.md on your own.** Record `CONTRACT-BLOCKED(R#)` in STATUS, propose an alternative and escalate to the user |
| Performance budget missed | R38 procedure: record measured values + mitigations (scope reduction, LOD) in STATUS and request renegotiating the budget |

## 8. Progress reporting convention

Update `IMPLEMENTATION_STATUS.md` at the repo root per WP: a `| WP | Owner | L0 | L1 | L2 | Notes |` table + an L3–L5 table after integration. When agents hand over, this file is the only handoff document.

## Related Documents

- [[00-DESIGN]]: contract decision table (ranks above this document)
- [[04-architecture]] §5 test strategy · [[06-export]] §9 · [[05-ai-bridge]] §3 validate CLI
