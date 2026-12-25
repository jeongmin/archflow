# Recursive box model — adversarial design review and improvements

> Review basis: the current prototype (`Services/archflow/src/App.tsx`, `data.ts`, `FloatingEdge.tsx`) and the actual behavior of React Flow v12. Each item goes **attack scenario → verdict → solution**.

## Overall assessment

The direction of the proposed model (node = recursive box, edges separate, mix of free/auto layout) is right. But the current specification leans on the **assumption that "RF's parentId+extent will take care of it"**, and that assumption breaks in 6 of 8 items. The key prescription converges on one:

**Do not hand geometry to React Flow; let a pure function pipeline, `compile(doc, viewState) → absolute position rects + render edges`, own it.** Demote RF to renderer + drag input device. This solves the auto-size cycle (§2), intersection calculation (§3), measurement timing (§7) and header convention (§8) at once, enables headless export and testing, and becomes a natural boundary for layer separation (parallel agent work).

```
doc(YAML tree) ──▶ ① sizing (post-order, pure)             # leaf preset/explicit size → container auto size
                ──▶ ② positioning (pre-order, pure)        # row/grid placement, free relative→absolute conversion, ELK initial placement
                ──▶ ③ visibility (collapse/hide/view)      # effective visibility map
                ──▶ ④ edge projection (lift + merge)       # doc edges → render edges (count badge)
                ──▶ ⑤ rf-adapter                           # RF node array sorting/zIndex/dragHandle, events→commands back-conversion
```

---

## 1. Nested drag and reparenting — `extent:'parent'` is a trap

### Attack scenarios
- **S1-A (inescapable deadlock)**: `extent:'parent'` is a hard clamp. The gesture for taking a child out of its container **ceases to exist**. draw.io users naturally expect "drag to pull out".
- **S1-B (feedback with auto-size)**: extent clamps to the parent's *current* size. If the parent is auto-size: "child touches the border → clamp → parent size recalculated → clamp border changes → child position jumps". It oscillates every frame during a drag.
- **S1-C (`expandParent` is no answer either)**: dragging a child past the left/top makes RF move the parent origin and change the relative positions of all other children → YAML diff explosion. Moreover **it only grows and never shrinks**.
- **S1-D (ambiguous drop target)**: when containers overlap (bound to happen since §2 allows overlap), which parent does it enter? Dropping a node into its own descendant container is a cycle.
- **S1-E (reparent during drag)**: RF does not support changing `parentId` mid-drag (the coordinate system changes and the node jumps).

### Solution
**Do not use extent/expandParent. Unify on the rule "free drag + reparent at drop time".**

| Rule | Content |
|---|---|
| While dragging | Keep the parent, no clamp (crossing borders allowed). Highlight the drop candidate container under the cursor in real time (border glow) |
| Drop decision | The content box of the deepest container containing the **center point** of the dragged node. **Exclude its own subtree** from the candidate search (cycles blocked at the source) |
| Drop on canvas | If there is no candidate, `parentId=null` (top level), position=absolute |
| Fixing the parent | Drag while **holding `Mod`** = suppress reparent (keep the current parent; the parent's auto-size absorbs the excess). The same key also turns off smart guide snap: R25 reassignment |
| Drop into an auto container | Interpreted as an **insertion index**, not a position (§6) |
| Reparent math | `newRel = childAbs − newParentAbs − contentOffset(newParent)`. Commit parent change + coordinate conversion + RF array reordering (parent first) as **1 atomic command** |

Why the center point test was chosen (over 50% area overlap): predictability. It is based on the node center, not the cursor, so "where the box will go in" is visually obvious.

---

## 2. auto-size cycles and overlap resolution — "do not push automatically"

### Attack scenarios
- **S2-A (cascading push = layout solver hell)**: a child grows, the parent grows and overlaps sibling container B. Push B and B overlaps C… it turns into a global constraint solver. On top of that, the worst UX, "a box I did not touch moved", + a diff disaster where AI fixes one YAML line and dozens of positions change.
- **S2-B (negative position normalization storm)**: dragging a child past the top left of a free container requires the parent origin to move, rewriting every sibling's relative position.
- **S2-C (dependence on DOM measurement)**: if auto size depends on rendered text size (ResizeObserver), headless export (SVG from the CLI) and unit tests become impossible. The current prototype has already removed StrictMode because of React 19 + RF12 measurement issues: bugs of the same class keep appearing.
- **S2-D (reentrant loop)**: parent size change → grandparent auto-layout re-run → parent size change → …

### Solution
1. **Fix sizing as a post-order, 1-pass pure function.** Leaf size = explicit `size` or the variant preset (deterministic width from label length: based on a font metrics table, no DOM measurement). Container size = `f(child layout result) + padding + headerH`. Since size flows only upward and position only downward, **a cycle is structurally impossible** (solves S2-C and S2-D).
2. **Overlap is not resolved automatically.** Policy ladder:
   - Default: overlap allowed + **lint warning** (issue panel: "containers A ↔ B overlap").
   - Explicit command `resolve overlaps`: separate only that level along the minimum displacement axis, or run ELK re-placement once (a single undoable command).
   - Steer containers-of-containers that want automatic placement to `row/column`: auto modes cannot overlap by construction.
3. **Negative position normalization is an atomic transaction at drop time**: if a child is placed past the top left of the content box, move the parent position by the delta + re-base all children as **one command/one undo unit**. Accept the diff cost, but explicitly and atomically.

---

## 3. Containers as edge endpoints — the current intersection formula breaks on overlap

### Attack scenarios
- **S3-A (formula collapse)**: the diamond-normalization intersection in `FloatingEdge.tsx` **assumes the two rectangles are disjoint**. If one box contains the other (child→ancestor edge) or they overlap, the center line starts inside the other box, so the intersection lands on the opposite border or `d≈0` produces a NaN path. `auth_portal → svcs` in the current data (both inside ec2, bbox close) is already a danger zone.
- **S3-B (edges vanish/duplicate on collapse)**: with `a/b/c → x` edges, what happens when `a` is collapsed? With no rule, the edges disappear. If the rule is "lift to the container", the two edges `a/b/c→x` and `a/d→x` are drawn on top of each other as two `a→x`.
- **S3-C (doc contamination)**: implementing lifting by rewriting doc edges destroys the original YAML the moment you collapse and expand.

### Solution
1. **Separate model edges from render edges: projection is a pure function**:
   ```
   rep(n) = n if n is visible, else the nearest visible ancestor
   projectEdges(docEdges, visMap):
     for e in docEdges:
       s, t = rep(e.from), rep(e.to)
       if s == t: skip              # internal flow: option for an "internal flows N" tooltip on the collapsed card
       else: bucket[(s, t, e.kind)] += e
     return bucket.map → RenderEdge{ from:s, to:t, kind, count, sources:[docEdgeRef...] }
   ```
   Merge key = `(repFrom, repTo, kind)`: **direction is kept** (a→x and x→a are not merged), and different kinds are not merged. If `count>1`, show an `×N` badge on the edge label, and clicking it opens a popover listing the original doc edges. doc is never modified (solves S3-C).
2. **Doc edges between ancestor and descendant are forbidden as a lint error.** They are semantically ambiguous too ("a container calls its own child" is properly written child→child). This one line eliminates the containment case of S3-A.
3. **Replace the intersection calculation**: instead of the diamond trick, **Liang–Barsky clip** the anchor→anchor segment against each rect. For overlapping siblings (when the center segment does not cross a border), fall back to "the closest pair of points on the two rect borders". The input rects are **compiled absolute rects** (§7), not RF `measured`: the current class of issue where edges are drawn at (0,0) on measurement-lag frames disappears too.

---

## 4. collapse/expand — state belongs to view/session, not doc

### Attack scenarios
- **S4-A (collapsed size)**: keeping the expanded bbox makes collapsing pointless, and shrinking to leaf size leaves a big hole inside a free parent. What if siblings are pulled in automatically? → The §2 "untouched box moved" problem recurs, and there is no room when expanding again, so they overlap.
- **S4-B (where state is stored)**: storing `collapsed` in YAML produces a git diff every time the UI collapses and expands, and the source an AI sees through file watch reload keeps shifting from the user's UI actions.
- **S4-C (nested collapse)**: collapse `a` → collapse `a/b` → expand `a`. Does `a/b` stay collapsed?

### Solution
| Decision | Content | Rationale |
|---|---|---|
| Collapsed representation | Shrink to the **leaf card size preset** (variant style + icon + label + `+N` badge, N=number of descendant leaves). Anchor **fixed at top-left** (consistent with the coordinate model, restored to the original place on expand) | Deterministic size → fits straight into the sizing pass |
| Effect on a free parent | No sibling movement. Empty space allowed. If expanding overlaps, §2 policy (lint + explicit resolve) | Predictability, YAML unchanged |
| Effect on an auto parent | row/grid reflows naturally: this is the selling point of auto containers | |
| 3 layers of state storage | ① doc: structure, positions, styles (no collapsed) ② the doc's `views:` section: curated views can hold collapse/hide/focus sets (what AI authors when making views) ③ session (localStorage or `.arch.local.yaml`, gitignored): temporary interactive collapse and viewport | Solves S4-B. "Save to view" is promoted to doc only via an explicit button |
| Nesting | `collapsedIds: Set<string>`: an ancestor being collapsed only *hides* descendants and does not clear their own flags | Solves S4-C |

Visibility is computed in one go at step ③ as `visible(n) = all ancestors ¬collapsed ∧ ¬hidden ∧ passes the view filter` → input to the §3 projection. Edge lifting and routing leave the view filter out: `others` decides what is drawn, never where (01-schema §5.2).

---

## 5. z-order and hit testing — "a container body must not eat clicks"

### Attack scenarios
- **S5-A**: if a large container is at a higher z, the smaller containers/canvas below cannot be clicked or marquee-selected. The current prototype dodged by making groups `selectable:false`, but in the new model containers are also targets for selection and drag.
- **S5-B**: if the whole container body is a drag handle, marquee selection inside a container is impossible and clicking empty space between children always selects the container.
- **S5-C**: RF's `elevateNodesOnSelect` pulls the selected leaf above unrelated containers, breaking the visual sense of membership. Double-click conflicts with RF's default zoom.

### Solution
1. **zIndex layer formula (assigned by the adapter)**: container `depth×10`, leaf `depth×10+5`, selected subtree `+1000`. Combined with parent-first topological sorting of the RF array (§7).
2. **Container hit model**: the drag/select handle is **only the header band + border ring (8px)**. Implemented with RF's `dragHandle` selector (`.grp-header`). The content area background is `pointer-events:none` → clicks pass through to children or the canvas (marquee selection possible, solves S5-B). Click priority: leaf > header/border of the deepest container > canvas.
3. **Double-click**: header double-click = collapse toggle (the most frequent action), `zoomOnDoubleClick=false`. Body double-click is reserved (Phase 2 focus mode).
4. **Escape hatch**: `Alt+click` = cycle selection through overlapping candidates under the cursor, `Esc` = promote selection to parent. Show a breadcrumb in the inspector (region > ec2 > svcs > lingo).

---

## 6. Drag inside row/grid = reorder, free↔row conversion

### Attack scenarios
- **S6-A**: the position of an auto container child is a derived value, so if a drag writes position it bounces back on the next compile (rubber band node).
- **S6-B**: live reflow of siblings during a drag drops frames at 300 nodes + oscillation because index detection is affected by its own reflow.
- **S6-C**: on free→row conversion, how to read an order from existing positions is ambiguous. On row→free conversion, the children have no position and pile up at (0,0).

### Solution
1. **Schema invariant**: children of auto containers **cannot** have `position` in YAML (rejected by JSON Schema). Order = the index in the `children[]` array itself. This matches exactly the scenario where AI "mechanically defines only relationships".
2. **Drag = insertion indicator approach** (no live reflow): during a drag the node follows the cursor, the insertion index is computed by comparing sibling midpoints along the main axis, and only an **insertion line (placeholder line)** is shown. On drop, 1 `children.splice` command → compile re-places. Deterministic and cheap (solves S6-B).
3. **Mode conversion (an atomic, undoable command in both directions)**:
   - free→row/column/grid: sort the current positions into reading order to fix the `children[]` order (row: x→y, column: y→x, grid: y-major), then **delete** the position fields. The previous free positions are snapshotted only in the session (for convenient reverting; doc stays clean).
   - row→free: **materialize** the current location computed by the compiler as each child's `position`. 0 visual jump.
4. **Unified rule for dragging between containers**: the `layout.mode` of the drop target decides the interpretation: free is a position drop (§1), auto is an index drop.

---

## 7. List of React Flow parentId mapping traps

### Attack scenarios → countermeasures (as a table)

| # | Trap | Symptom | Countermeasure |
|---|---|---|---|
| F1 | **Array order constraint**: parent nodes must precede children in the array | If order breaks after reparent/undo, RF errors and misrenders | The adapter sorts topologically on every commit (stable sort, same depth keeps doc order) |
| F2 | **Coordinate system**: an RF child position is relative to the parent border-box top left. Our model is relative to the content box (§8) | Children are offset by header/padding | Convert in one place only, the adapter: `rfPos = docPos + contentOffset(parent)` |
| F3 | **measured lag**: size changes apply on the next frame via ResizeObserver → 1-frame jitter of floating edges, React 19 + RF12 measurement bug (already worked around by removing StrictMode) | Edges stretch from (0,0) or contact points jump | **Do not use `useInternalNode.measured` for edge calculation.** Supply compiled absolute rects through a zustand geometry store, and custom edges subscribe to it. The `updateNodeInternals` hack can be deleted |
| F4 | **Container size update timing**: child drag → updating the parent auto size on every drag frame is a doc write storm | Performance and undo pollution | During a drag, update only a render-only temporary bbox (store); **commit to doc once at dragStop** |
| F5 | **Dependence on `expandParent`/`extent`** | See §1 | Forbidden; reparent at drop time |
| F6 | **z-index default behavior** (elevate on select etc.) | See §5 | The adapter owns zIndex entirely |
| F7 | **Performance at 300+**: recreating all node objects re-renders everything | Stuttering pan/drag | Keep node/edge object references stable (the `applyNodeChanges` pattern), `React.memo` on custom nodes, `nodeTypes/edgeTypes` as module constants, view filters only toggle `hidden/className`. No overuse of CSS blur/shadow. collapse uses `hidden`, not node removal (preserves identity and undo) |
| F8 | **Handle dependency**: currently a hidden Handle + ConnectionMode.Loose combination | Measurement dependency creeps back in | Floating edges use the geometry store, so Handle itself is unnecessary: remove it |

**Key prescription**: isolate all RF quirks in a single `rf-adapter` module (`toRFNodes(compiled)`, `fromRFChange(change) → Command`). The core model, layout and projection do not import RF → pure function unit tests + a boundary for parallel agent work.

---

## 8. Preventing header/label overlap — "solve it with the coordinate system, not a convention"

### Attack scenarios
- **S8-A**: a child placed at `y:0` overlaps the header. "Put children below the header" is only a convention, and is not followed when AI generates YAML.
- **S8-B**: a long label overflows past the auto width, or conversely the label silently makes the container 4 times wider.
- **S8-C**: with a style that puts the header outside (`outside`), the label gets cut off in the bbox calculation at export (the current `.glabel` style is this kind).

### Solution
**Build the box anatomy into the coordinate system:**
```
border-box
 ├─ header band   : headerH = 0 (none) | 1 line 28px (+ extra with sublabel): computed deterministically from header settings
 └─ content-box   : border-box − padding − headerH
```
- **Child position is always relative to the content box** → overlap of header and children is **impossible in the coordinate system** (S8-A is eliminated by structure, not convention). If the header grows to 2 lines, only contentOffset grows and child relative positions are unchanged: 0 YAML diff.
- auto width: `w = max(childrenBBox.w + padX×2, headerMinW(label), minSize.w)`, with the excess over `maxAutoWidth` (default 480) handled by label ellipsis + hover tooltip (S8-B).
- `header.place: inside | border | outside`. `border` (AWS style, straddling half) reserves only headerH/2; `outside` has 0 content offset, but the **export boundary must be computed as border-box ∪ outside label rect** (S8-C: stated in the export module spec). **Default `inside`** is recommended (simple boundary calculation).

---

## Conclusion A — improved final box model specification

> [!warning] This sketch is **not a contract**: several items below were later dropped or changed.
> `sizeMode` · `minSize` · `maxAutoWidth` do not exist in the final schema, `border` of `header.place` was dropped by R14 (only `inside | outside`), and `type` was absorbed into `variant`. The canonical contract is **[[01-schema]] + the R decision table of [[00-DESIGN]]**, and in code `packages/core/src/types.ts` wins (its file header pins that down).
>
> What remains valid in this section is the **computation structure of the box model**: post-order 1-pass sizing, the content-box definition (§ below), and the invariant that size flows upward and position downward.

```yaml
# ── Node (recursive) ──
id: string                 # globally unique, ^[a-z0-9][a-z0-9_-]*$
type?: string              # semantic hint (ec2, rds, service …) → derives icon/variant defaults
variant?: string           # style preset key
label?: string
sublabel?: string
icon?: string
badges?: string[]
endpoint?: string
header?: { place: inside|border|outside = inside, align: start|center = start }
size?: { w: number, h: number }   # leaf: optional (else preset + label width). Container: only when sizeMode=fixed
sizeMode?: auto|fixed = auto      # containers only
minSize?: { w, h }
maxAutoWidth?: number = 480
layout?:                          # if present, container rules apply (children without layout default to free)
  mode: free|row|column|grid = free
  gap?: number = 16
  padding?: number|{top,right,bottom,left} = 20   # ← document notation. Internal calculation uses {t,r,b,l}
  align?: start|center|end        # cross axis
  justify?: start|center|end|space-between
  cols?: number                   # grid only
children?: Node[]
position?: { x, y }        # relative to parent content box. Schema violation (forbidden) if the parent is in auto mode.
                           # if absent with a free parent → materialized after ELK layered initial placement fills it

# ── Edge (separate from nodes, top-level array) ──
id?: string                # derived from (from,to,kind,sequence number) if absent
from: string               # node id (not a path: ids are globally unique)
to: string
kind: string               # KIND registry key (color/dash/arrows)
tag?: string[]             # for view filters
label?: string
dir?: forward|both = forward

# ── View (curation inside doc: authored by AI) ──
views:
  - id, label
    filter?: { kinds?: [], tags?: [], nodes?: [] }
    collapsed?: [nodeId]
    hidden?: [nodeId]
    focus?: [nodeId]       # dim the rest

# ── Session (separate .arch.local.yaml / localStorage: gitignored) ──
collapsedIds, hiddenIds, viewport, lastFreeLayoutSnapshots
```

Summary of changes against the proposed model: ① `position` forbidden by schema in auto containers ② `sizeMode` split out (removes overloading of the size field) ③ header band built into the coordinate system ④ collapse field removed from nodes and moved to view/session ⑤ `dir` added (clarifies merge rules) ⑥ `maxAutoWidth`·`minSize` prevent runaway auto size.

## Conclusion B — implementation invariants

| # | Invariant | Where it is upheld |
|---|---|---|
| I1 | Nodes form a tree: parent ≤1, no cycles, ids globally unique | JSON Schema + reparent command |
| I2 | Children of auto containers have no `position`; visible children of free containers always have a position after compile (filled by ELK) | Schema + compiler |
| I3 | Child positions are relative to the parent **content box** and always ≥ 0 in free; when a negative occurs, re-base is 1 atomic transaction | Command layer |
| I4 | Sizing = post-order 1-pass pure function. **No dependence on DOM/ResizeObserver measurement** | layout module |
| I5 | `compile(doc, viewState)` is deterministic and idempotent: same input gives byte-identical geometry | layout module tests |
| I6 | Render geometry (absolute rects) is compile output. RF `measured` must not be used for edges or hit testing | rf-adapter, FloatingEdge |
| I7 | collapse/view/focus never modify doc edges or nodes: only the render projection changes | projection module |
| I8 | Render edge merge key = `(repFrom, repTo, kind)`, direction preserved; `repFrom == repTo` is excluded from rendering; `count`·`sources` preserved | projection module |
| I9 | Doc edges between ancestor and descendant forbidden (lint error) | validator |
| I10 | The RF nodes array is always in parent-first topological order; re-sorted right after reparent/undo | rf-adapter |
| I11 | No automatic overlap resolution: overlap is a lint warning, resolution only by explicit command (1 undo unit) | Command layer |
| I12 | Interactive collapse is recorded in the session; promotion to doc only via the explicit "Save to view" action | State layer |
| I13 | No doc writes during a drag: commit 1 command at dragStop (live display uses temporary store values) | rf-adapter |
| I14 | Every doc change goes through a Command (undoable); YAML serialization is stable in key order and format (minimal diff, comments preserved: `yaml` CST round trip) | io module |
| I15 | The header band is excluded from the content box: header/child overlap is impossible in the coordinate system; `outside` headers are included in the export boundary | layout + export |
| I16 | Kernel modules (model/layout/projection/validator) do not import React or RF: headless tests and CLI export are possible | Package boundaries |

These invariants I1–I16 and the boundaries of the 5 pipeline stages are the split lines for parallel work: different agents can implement `model+schema` (I1–I3), `layout` (I4–I6, I15), `projection` (I7–I9), `rf-adapter` (I10, I13, F1–F8) and `commands+io` (I11–I14) without conflicts as long as they match the pure function contracts.
