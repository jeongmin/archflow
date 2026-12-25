---
tags:
  - project/archflow
  - category/architecture
  - feature/routing
  - feature/edge-editing
created: 2026-07-25
updated: 2026-07-25
status: accepted
type: adr
summary: "Reverses R23's \"waypoints excluded from v1\" and includes the engine (waypoint routing) and editing UI (ghost handles, snap, auto merge) in v1. The schema and UX spec were already complete so the real cost was lower than the original estimate, and attachment sides alone could not produce practical placement"
---

# ADR 0002: include waypoint editing in v1 (reversing R23)

## Decision

[[00-DESIGN]] R23's "waypoints excluded from v1: both UX and engine demoted to Phase 2" is **reversed** and included in v1.

- Engine: the `orthogonal` and `straight` routers produce polylines that pass through the waypoints in order (orthogonal stays orthogonal on every segment). `bezier` ignores them as designed.
- Editing: with an edge selected, add by dragging a ghost handle at the middle of a segment, move by dragging an existing handle (8px snap), remove by double-click, auto merge within 12px of a neighbor.
- Storage: `edges[].waypoints: [{x,y}]` absolute coordinates. A single `edge.set` op at drag end (1 undo step).

## Context

The ground for the original decision was "the implementation cost exceeds v1 scope". On actually starting, **most of the prerequisite assets were already there**:

- `waypoints` was defined as a first-class field in the schema (reserved, but parsing and preservation worked).
- [[03-ux]] §8.3 had a **complete UX spec** down to ghost handles, orthogonal constraint, 8px snap and 12px merge: no design work was left.
- The `edge.set` patch op and the undo/YAML round trip infrastructure already existed. Adding one `waypoints` entry to `EdgeField` was all it took.
- The routing contract (`RouteInput`/`RouteOutput`) was already injected, so adding a waypoint argument to the router was a non-breaking extension.

Conversely, **use revealed that attachment sides alone are not enough**. `fromSide`/`toSide` only decide "which side the edge leaves from", and the path is still automatic, so in a real diagram with dense nodes (the platform production network fixture, 18 nodes / 14 edges) a person had no way to correct lines that ran through other nodes. The product premise "placement like draw.io" did not hold for edges.

> [!note] 07-critique had already pointed out this conflict
> #17 of [[07-critique-consistency]] had left "ux §8.3 specifies a complete waypoint editing UX for v1 but arch does not support the computation: a v1 scope decision is needed". This ADR closes that open item on the "implement" side.

## Alternatives and reasons for rejection

| Alternative | Reason for rejection |
|------|-----------|
| Keep R23: close v1 with attachment sides only | There is no way to fix edge crossings in dense graphs. The quality of the export output is directly tied to the product's value, and this would give that up |
| Waypoints as session state only (not written to YAML) | They disappear when the file is reopened. Waypoints are "finishing work", so they must persist |
| Store as parent-relative positions | The two ends can belong to different containers, so "relative to which parent" is ambiguous. The note in [[01-schema]] §4.1 already records why absolute positions were chosen, and we accept that trade-off (invalidation when auto layout is re-run) |
| Engine first (editing through YAML) | This is the order actually used: the engine commit and the UI commit were separate. But closing without a UI would force people to compute positions by hand, leaving the feature effectively unused |

## Consequences

- 7 routing tests (waypoint order, orthogonality of every segment, svgPath↔polyline round trip, combined use with attachment sides, bezier ignored, empty array equivalence) + 2 store tests.
- Lifting rule: when an endpoint is lifted to an ancestor (by collapse and the like), absolute waypoints lose their meaning, so they are **ignored** (the same demotion policy as attachment side hints).
- YAML notation: adding waypoints to a string edge promotes it to object notation, and removing them all demotes it to a string ([[0001-yaml-source-patch-value-replacement]] prevents source corruption on this demotion path).

## Remaining risks

- ~~**W308 diagnostic not implemented**~~ ✅ **2026-08-05 (backlog #65)**. Original text: *"The [[01-schema]] §8.3 catalog defines the warning 'auto layout moved an endpoint of an edge with waypoints → waypoints ignored', but it is not emitted. They are currently ignored silently, so the user cannot tell why their waypoints don't take effect."*
  - **The second half of this description was wrong.** Measurement showed they were being silently **used** (the edge detoured through stale absolute positions). So there was neither a warning nor ignoring, and the symptom was not *"why don't my waypoints take effect"* but *"why does the edge go somewhere strange"*.
  - Now a single predicate, `core.isLayoutPlaced`, decides both in `validate` (W308) and in `compileEdges` (the actual ignoring). And since that rule alone would make this feature nearly unusable (measured: 1 of 14 fixtures valid), **the commit creates the precondition by pinning the endpoints**. See the implementation status in [[03-ux]] §8.3 for details.
- The fundamental fragility of absolute positions remains: after ELK re-places boxes, waypoints can end up in strange places. The only mitigation is "Remove all" in the inspector.
- The 03-ux §8.3 rule "when a node moves, only the end segments follow and intermediate points stay" is not implemented as an explicit rule (it merely behaves similarly as a side effect of pinned absolute positions).

## Related Documents

- [[00-DESIGN]]: R23 (the decision being reversed), R26 attachment sides
- [[03-ux]]: §8.3 waypoint UX spec + implementation status note
- [[01-schema]]: §4.1 rationale for the waypoints coordinate system, §8.3 W308
- [[07-critique-consistency]]: #17 points out the v1 scope conflict
- [[0001-yaml-source-patch-value-replacement]]: prevents source corruption on the demotion path
