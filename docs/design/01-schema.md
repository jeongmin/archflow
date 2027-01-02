# archflow YAML schema detailed design (v1)

> Subject: the archflow source-of-truth document format. It assumes people and AI agents author it as text, and the app renders and edits it and saves it back as text (roundtrip).
> This document defines a contract at a level that another agent can implement as is, **without an implementation**.

---

## 0. Design principles

| # | Principle | Rationale |
|---|------|------|
| P1 | **YAML is the source of truth, fully JSON compatible** | Every structure must be expressible in JSON (anchors and comments are conveniences, not required). Internal validation uses JSON Schema |
| P2 | **Positions are always optional** | Nodes without positions are auto-laid out by ELK. The core of the requirement "a quality diagram even when AI defines only the relationships" |
| P3 | **Declaration minimalism** | The only required fields are `version` and `nodes[].id`. Everything else is defaulted or inferred. A minimal valid document is 5 lines |
| P4 | **References are flat ids** | Node ids are unique across the document regardless of nesting → edges and views reference them without paths. Refactoring (moving nodes) needs no edge edits |
| P5 | **Styles by name, exceptions inline** | Define presets in `variants`/`kinds` → nodes and edges reference only names. Only one-off exceptions override with `style` |
| P6 | **UI edits = minimally invasive writes** | The UI edits the YAML CST (syntax tree) directly. Comments, key order and formatting are preserved. A drag only adds or updates that node's `position` |
| P7 | **Errors in a form agents can self-correct** | Code + YAML path + line:col + allowed values + did-you-mean. `--json` output supported |

File extension convention: `*.arch.yaml` (`*.arch.json` when authored in JSON). v1 supports **single files** only; `$include`/multiple files are a Phase 2 candidate.

---

## 1. Top-level document structure

```yaml
# yaml-language-server: $schema=https://…/archflow.schema.json   ← convention for editor autocompletion
version: 1            # format version (required)
meta: { … }           # document metadata (freely extensible)
defaults: { … }       # global defaults for nodes/edges/layout
kinds: { … }          # edge kind definitions (name → color/dash/arrows)
variants: { … }       # node style preset definitions
icons: { … }          # icon registry settings
theme: { … }          # canvas-level tokens (background, font, dim strength)
legend: true          # legend of line kinds (default: when the lines shown differ by kind)
nodes: [ … ]          # recursive box tree (required, may be an empty array)
edges: [ … ]          # connections between nodes (flat list)
views: [ … ]          # saved views (filter/highlight/collapse state)
```

### 1.1 Top-level field table

| Key | Type | Required | Default | Description |
|----|------|:---:|--------|------|
| `version` | integer ≥ 1 | ✅ | — | Document format version. See §9 |
| `meta` | object | | `{}` | Recommended keys `title`, `description`, `author`, `created`, `updated` + **free extension allowed** (the only top-level section with additionalProperties: true) |
| `defaults` | `Defaults` | | §6.1 | Global defaults |
| `kinds` | map\<string, `KindDef`\> | | 1 built-in `default` | Edge kinds. The key is the kind name |
| `variants` | map\<string, `VariantDef`\> | | 6 built-ins (§6.2) | Node style presets. The key is the variant name |
| `icons` | `IconConfig` | | §6.3 | Icon resolution rules |
| `theme` | `ThemeDef` | | §6.4 | Canvas tokens |
| `legend` | boolean | | by the lines | The legend under the picture. Absent: drawn when the visible lines have two or more different looks by kind (color, dash, width, arrowheads, as written). `true`: also for one kind. `false`: never. It lists the kinds of the visible lines in the order of `kinds`; `default` only when the document gives it a `label` |
| `nodes` | `Node[]` | ✅ | — | Top-level nodes. Array order = ordering hint for auto layout |
| `edges` | `(Edge \| EdgeString)[]` | | `[]` | All edges (edges between nested nodes go here too, never inside a node) |
| `views` | `View[]` | | `[]` | Saved views. `id: all` (the full view) is reserved and always exists implicitly |

> [!note] **Decision: `nodes` is a list, not a map**
> The alternative (map: `nodes: {nginx: {...}}`) prevents duplicate ids syntactically, but (1) in row/grid auto layout **order is data**, and depending on map order is fragile under JSON compatibility, (2) React Flow and ELK take arrays, so mapping is simple, (3) arrays read well in diffs and merges. Duplicate ids are caught by the validator (E202).

---

## 2. Common scalar and helper types

| Type | Definition | Normalization |
|------|------|--------|
| `Vec2` | `{x: number, y: number}` **or** a `[x, y]` tuple | Tuple → normalized to object. Unit px, y axis points down |
| `SizeVal` | `"auto"` **or** `{w: number, h: number}` **or** `[w, h]` | Tuple → object |
| `Color` | CSS color string (`"#2563eb"`, `"rgb(…)"`, named) | As is |
| `Dash` | `"solid" \| "dashed" \| "dotted"` **or** an SVG dasharray string (`"6 5"`) | named → dasharray (`dashed`=`"6 5"`, `dotted`=`"2 4"`) |
| `Padding` | number **or** `{top, right, bottom, left}` (partial allowed) | number n → n on all 4 sides. When partial, the rest come from `defaults.layout.padding`. Internal calculations fold it into `{t,r,b,l}` (the 02-boxmodel content box): **a different layer** |
| `TagsVal` | string **or** string[] | Scalar → 1-element array |
| `IdRef` | Node id reference string | Existence check (E201/E205) |

Coordinate system: **positions relative to the parent's top left** (same as the React Flow `parentId` convention). Top-level nodes use canvas coordinates. `padding` only affects auto layout and does not move the origin of relative positions in free mode (the origin is fixed at the top left of the parent box, so changing padding does not break child positions).

---

## 3. Node schema — recursive box model

A node is a single recursive concept. Without `children` it is a **leaf** (icon + label card), with them a **container** (group/band/region). The prototype's `Comp` and `Group` are unified into this one.

### 3.1 Field table

| Field | Type | Required | Default | Description |
|------|------|:---:|--------|------|
| `id` | string, `^[A-Za-z][A-Za-z0-9_-]{0,63}$` | ✅ | — | **Unique across the document**. Referenced by edges and views. kebab-case recommended |
| `label` | string | | value of `id` | Display name. The id as is when omitted |
| `sublabel` | string | | — | Secondary description (e.g. "reverse proxy") |
| `variant` | string (variants key) | | `defaults.node.variant` | Style preset name. E204 when referencing an undefined variant |
| `icon` | string | | auto resolution §6.3 | Icon name/path. When omitted, searched automatically by `id` |
| `badges` | (string \| `{text, color?}`)[] | | `[]` | Small badges on the right of the card/header. **Not rendered yet: using it gives W309** (note below) |
| `endpoint` | string | | — | Monospace text at the bottom (e.g. `/auth/session`) |
| `tags` | `TagsVal` | | `[]` | Tags for view selectors |
| `href` | string (uri) | | — | Link opened on click |
| `notes` | string (may be multiline) | | — | For tooltips/documentation. Not rendered directly on the canvas |
| `position` | `Vec2` | | **none → auto layout** | Top left position relative to the parent. **Ignored + W303** if the parent layout is row/column/grid |
| `size` | `SizeVal` | | `"auto"` | auto: leaf = variant `defaultSize` (text measurement fallback), container = children bbox + padding + header |
| `z` | integer | | 0 | Overlap order hint among siblings in free mode |
| `header` | `HeaderDef` | | §3.2 | Container header. W304 if set on a leaf |
| `layout` | `LayoutDef` | | `{mode: free}` | How children are placed. W304 if set on a leaf |
| `children` | `Node[]` | | `[]` | Child nodes (recursive) |
| `collapsed` | boolean | | `false` | Document default collapsed state. Views override with `collapse`/`expand` |
| `style` | `StyleOverride` | | `{}` | Partial override on top of the variant (same key set as §6.2) |
| `meta` | object (free) | | `{}` | Extension slot. The validator ignores its contents |

> [!note] Decision (2026-07-31): `badges` is **neither built nor removed, but warned about** (backlog #18)
> This field is in the schema, the types, `KNOWN_KEYS` and the `node.set` field union, so it **passed validation cleanly yet was rendered nowhere**: `SceneNode` has no field for it, so neither canvas nor export can see it. Whether a person or an agent (05-ai-bridge) wrote it, it silently vanished with 0 diagnostics.
>
> **Why no render path was built**: 03-ux §1.5 had already recorded that decision: *"badges were intentionally excluded … they will be attached when a render path exists"*. And no document that sets the v1 scope includes it: not one line in the 00-DESIGN §3 included/excluded lists, the R1~R40 decisions or the 09-verification acceptance criteria. 02-boxmodel does **not reserve** geometry for it (the header height in §8 looks only at `sublabel`, and the leaf auto size is the variant `defaultSize` as is). The `PlacedBadge` referenced by 06-export is defined nowhere in the repo or documents, and the comment there says the array is meant to hold the collapse `+N`.
>
> Contrast with `sublabel` (#40). There the evidence came from four directions: schema, the §8 coordinate system design, the §8 header line count and the §1.5 inspector contract. So the verdict was "the renderer does not comply with the spec". Here the evidence is **one line of the field table**, and the same document (03-ux) withdrew it itself.
>
> **Why it was not removed from the schema either**: removing a field is a breaking change that needs §9 version handling, and it would have to be reverted if a render path appears later. This repo already announces "written but has no effect" with warnings (W302 unused kind · W303 ignored position · W304 layout/header on a leaf). `badges` is exactly that class.
>
> A second field of the same class is `icons.inline` (only in types and schema, 0 consumers). So W309 refers to a **class**, not a single field.

### 3.2 `HeaderDef` (containers only)

| Field | Type | Required | Default | Description |
|------|------|:---:|--------|------|
| `show` | boolean | | `true` | Whether the header strip is shown |
| `place` | `"inside" \| "outside"` | | `"inside"` | A strip at the top inside the box vs a label outside above the box (band style) |
| `align` | `"start" \| "center" \| "end"` | | `"start"` | Horizontal alignment |

### 3.3 `LayoutDef`

| Field | Type | Required | Default | Description |
|------|------|:---:|--------|------|
| `mode` | `"free" \| "row" \| "column" \| "grid"` | | `"free"` | Placement mode |
| `gap` | number or `{x, y}` | | `defaults.layout.gap` (24) | Gap between children (row/column/grid) |
| `padding` | `Padding` | | `defaults.layout.padding` (16) | Content padding. The header height is additionally reserved automatically |
| `align` | `"start" \| "center" \| "end" \| "stretch"` | | `"start"` | Cross axis alignment: **row/column only** (grid ignores it) |
| `justify` | `"start" \| "center" \| "end" \| "space-between"` | | `"start"` | Main axis distribution: meaningful only with a fixed `size` (auto has 0 leftover space). `row`/`column` only: grid ignores it, like `align` |
| `cols` | integer ≥ 1 | ✅ if grid | — | Number of grid columns. Enforced with JSON Schema `if/then` (E101) |

**Semantics by mode**:

| Mode | Placement rule | Treatment of position |
|------|-----------|---------------|
| `free` | Children placed absolutely. **If even one child has no position**, run ELK layered on the subgraph of that container's direct children. Children with positions are treated as fixed nodes (ELK interactive); skipped if all are fixed | Respected |
| `row` / `column` | Laid out along the main axis in array order. Cross axis by `align` | Ignored + W303 |
| `grid` | Wraps every `cols` items in array order. Cell size = max w per column × max h per row | Ignored + W303 |

ELK subgraph projection rule: **edges between descendants** of different direct children are projected to edges between those direct children and used for rank calculation. For global options such as direction, see `defaults.layout` (§6.1).

**Collapsed render rule**: a collapsed container shrinks to the shape of a leaf card (keeps the variant style, `+N` child count badge, size = variant `defaultSize`). Descendants and edges internal to them are hidden; external edges are lifted (§4.4).

> [!note] **Decision: ports are excluded from v1**: floating edges (intersection of the center line and the border) are the default. The `ports` field name is reserved for the future (the E102 message says "reserved for future use"). If manual control is needed, solve it with an edge's `fromSide`/`toSide` (§4.1).

---

## 4. Edge schema

### 4.1 Field table (object form)

| Field | Type | Required | Default | Description |
|------|------|:---:|--------|------|
| `id` | string | | auto `"{from}->{to}~{n}"` | Distinguishes multiple edges of the same (from,to) pair and is used in error reporting. Globally unique when specified |
| `from` | `IdRef` | ✅ | — | Source node. **Both leaves and containers allowed** |
| `to` | `IdRef` | ✅ | — | Target node. `from == to` is E206 |
| `kind` | string (kinds key) | | `defaults.edge.kind` (`"default"`) | E203 when referencing an undefined kind |
| `tags` | `TagsVal` | | `[]` | For view selectors |
| `label` | string | | — | Label at the middle of the edge, or at the nearest free place along or beside it |
| `fromSide` / `toSide` | `"auto" \| "top" \| "right" \| "bottom" \| "left"` | | `"auto"` | Attachment side hint. auto = floating intersection. An edge attaches at the middle of a given side, or beside it when another edge is there already. On a diamond auto picks a corner (§6.2) |
| `waypoints` | `Vec2[]` | | `[]` | Manual waypoints. **Canvas absolute positions** (note below) |
| `routing` | `"orthogonal" \| "straight" \| "bezier"` | | the kind's `routing` | Per-edge override |
| `style` | `{color?, dash?, width?, arrowStart?, arrowEnd?, animated?}` | | `{}` | Partial override on top of the kind. `animated` resolves as: the edge's own `style.animated` if present (`true` or `false`), else the kind's `animated`, else `false` |
| `meta` | object (free) | | `{}` | Extension slot |

> [!note] **waypoints coordinate system: why absolute positions were chosen**: parent-relative is ambiguous about "which parent?" (the two ends belong to different containers). Absolute positions can be invalidated when auto layout is re-run, but waypoints are a finishing feature used on "diagrams whose manual positions are already settled", so the trade-off is accepted. If auto layout moves an endpoint of an edge with waypoints, W308 warns and the waypoints are ignored.

### 4.2 String shorthand notation (`EdgeString`)

An element of the `edges` array may be a one-line string instead of an object:

```
"from -> to"                          # kind=default
"from -> to : kind"
"from -> to : kind #tag1 #tag2"
"from -> to : kind | label text"
"from <-> to : kind"                  # bidirectional (normalized to arrowStart=arrow)
"from -- to"                          # undirected (normalized to arrowEnd=none)
```

Grammar (EBNF approximation): `edge = id ws arrow ws id [ws ":" ws kind] {ws "#" tag} [ws "|" ws label]`, `arrow = "->" | "<->" | "--"`. Advanced fields such as waypoints and style cannot be expressed as strings → use the object form. The parser normalizes strings into objects, but **the file keeps the string as is** (§10).

### 4.3 `KindDef` (value of the kinds map)

| Field | Type | Required | Default | Description |
|------|------|:---:|--------|------|
| `label` | string | | the kind key name | Shown in the legend (§1.1 `legend`) and tooltip |
| `color` | `Color` | | `theme.edgeColor` (`#566275`) | Line color. The label tag takes its outline and text colors from it |
| `dash` | `Dash` | | `"solid"` | Dash pattern |
| `width` | number | | `1.75` | Line width px |
| `arrowStart` | `"none" \| "arrow" \| "triangle" \| "diamond" \| "waf"` | | `"none"` | Start marker |
| `arrowEnd` | 〃 | | `"arrow"` | End marker |
| `routing` | `"orthogonal" \| "straight" \| "bezier"` | | `defaults.edge.routing` | Default routing |
| `animated` | boolean | | `false` | Dots travel along the edge, from → to. The line keeps its colour, width and dash. Output rules: [[06-export]] §4 |

There is one built-in kind, `default` (slate solid arrow). The prototype's 7 kinds (proxy/auth/data/…) become **user kinds defined by the document** (see the §11.2 example), which meets the "kinds are user-definable" requirement.

### 4.4 Container endpoint rules (normative)

1. `from`/`to` allow any node (leaf or container). A container endpoint attaches floating to the box border, making the prototype's group-as-endpoint pattern a first-class citizen.
2. **Lift**: if the actual endpoint is not visible (ancestor collapsed, manual hide), the visual endpoint is lifted to the nearest **visible ancestor**.
3. **Merge (dedupe)**: edges that end up with the same `(visible from, visible to, kind)` after lifting are rendered as 1 + a `×N` badge. The original edges are kept as data (restored when switching views).
4. If `visible from == visible to` (a self-loop) after lifting, the edge is hidden.
5. Ancestor↔descendant edges (e.g. container → its own child) are allowed but warned with W306 (usually a modeling mistake).

---

## 5. View schema

### 5.1 Field table

| Field | Type | Required | Default | Description |
|------|------|:---:|--------|------|
| `id` | string (id pattern) | ✅ | — | Globally unique. `all` is reserved (implicit full view) |
| `label` | string | | `id` | Toolbar button text |
| `default` | boolean | | `false` | Initial view when the document opens, and the picture of a headless render that names no view (06-export §4.1). At most 1 true (E208) |
| `match` | `Matcher` | | `{}` (everything in focus) | Focus set selector |
| `others` | `"dim" \| "hide"` | | `"dim"` | Treatment of non-focused elements |
| `focus` | `"normal" \| "highlight"` | | `"normal"` | Whether to emphasize focused elements (thicker edges + node ring). **The canonical name per R19** |
| ~~`highlight`~~ | `boolean` | | — | **deprecated**: use `focus: "highlight"`. Still read, but W305. Basis: backlog #83 |
| `dimOpacity` | number 0–1 | | `theme.dimOpacity` (0.15) | Dim strength |
| `flow` | boolean | | `false` | While this view is selected, every focused edge flows, one with `style: {animated: false}` included. Dimmed edges never flow. The implicit `all` view has no `flow` |
| `collapse` | `IdRef[]` | | `[]` | Containers to collapse in this view (W307 if a leaf is given) |
| `expand` | `IdRef[]` | | `[]` | Expands, in this view, nodes whose default is `collapsed: true` |
| `notes` | string | | — | View description |

### 5.2 `Matcher`

| Field | Type | Description |
|------|------|------|
| `kinds` | string[] | Matches edge kinds |
| `tags` | string[] | Matches tags, **shared by nodes and edges** |
| `nodes` | string[] | Node ids. `*` wildcard globs allowed (`"svc-*"`), a convenience for agent authoring |
| `variants` | string[] | Matches nodes of those variants |
| `mode` | `"any" \| "all"` (default `any`) | Combination across fields. `any`=union (prototype semantics), `all`=intersection |

**Focus set computation (normative pseudocode)**:

```
E_f = { e | e.kind ∈ kinds  or  e.tags ∩ tags ≠ ∅ }              # for mode=any
N_sel = { n | n.id ∈ glob(nodes) or n.tags ∩ tags ≠ ∅ or n.variant ∈ variants }
E_f  ∪= { e | e.from ∈ N_sel and e.to ∈ N_sel }                  # edges between selected nodes are focused too
N_f  = N_sel ∪ endpoints(E_f)
N_f  ∪= ancestors(N_f)                                            # ancestor containers always stay visible (not included in dim targets)
```

With `others: hide`: non-focused nodes are hidden → hiding a container hides all its descendants → edges outside `E_f` are not drawn.

**`others` decides what is drawn, never where.** Edge geometry is computed as if `others` were `dim`: nodes hidden by the view stay routing obstacles, edges hidden by the view are still routed, take part in bundling and keep their lane beside other edges, and they are removed only afterwards. Routing under `hide` is therefore the same as under `dim`, for the view's own `others` and for the session toggle alike. A merge group (§4.4) that keeps only some of its edges keeps the group's geometry and counts only the drawn ones in `×N`. Collapse and manual hide change which node an edge attaches to, so their routes can differ.

---

## 6. defaults / variants / icons / theme

### 6.1 `Defaults`

| Key | Type | Default | Description |
|----|------|--------|------|
| `node.variant` | string | `"default"` | Default node variant |
| `edge.kind` | string | `"default"` | Default edge kind |
| `edge.routing` | enum | `"orthogonal"` | Global default routing |
| `layout.direction` | `"RIGHT" \| "DOWN" \| "LEFT" \| "UP"` | `"RIGHT"` | ELK flow direction |
| `layout.nodeSpacing` | number | `64` | ELK spacing within a rank. Siblings that nothing in their container connects are `32` apart unless this is set; then it applies to them too |
| `layout.layerSpacing` | number | `104` | ELK spacing between ranks |
| `layout.gap` | number | `32` | Default gap for row/column/grid |
| `layout.padding` | `Padding` | `24` | Default container padding |

> [!note] The four values were raised together on 2026-09-17 (previously: 48 / 80 / 24 / 16)
> It started with a user report: *"The gaps between components are too tight and cramped."* Measurement pinned down the source:
> leaf cards are 160×84 while the container's inner padding was 16, so on padding less than a fifth of the card height
> the cards sat as if squashed against the wall.
>
> **The ratios are the hierarchy, so never change just one.** Raising only `padding` makes a container looser
> than the space between its children, blurring what forms one unit. The four values must keep the order
> `layer > node > between children > inner padding`, and `packages/core/src/defaults.test.ts` locks both that order and the values.
>
> **`padding` is the origin of child positions.** `contentOffset` takes a child's `position` relative to padding,
> so changing the default shifts every child with a written position by 8px in the same direction. The document does not change,
> only the rendered location does (P6 holds). To keep the previous placement, specify `layout.padding: 16`
> in the document.

### 6.2 `VariantDef` (value of the variants map) = same key set as `StyleOverride` + `extends`

| Field | Type | Default | Description |
|------|------|--------|------|
| `extends` | string | — | Inherit another variant (single). E210 on a cycle |
| `shape` | `"rect"` \| `"cylinder"` \| `"diamond"` | `"rect"` | How a leaf is drawn. The shape fills the node rect, and `radius` applies to `rect` only. Lines meet a diamond at its corners, the middles of the four sides. W304 on a container |
| `fill` | `Color` | `"#ffffff"` | Background |
| `stroke` | `Color` | leaf `"#7a8699"`, container `"#94a3b8"` | Border color. The `container` variant uses `"#cfd7e3"` |
| `strokeWidth` | number | `1.5` | Border width. The default colors `"#7a8699"` and `"#cfd7e3"` are drawn 1.25 and 1 wide |
| `strokeDash` | `Dash` | `"solid"` | Border dash (external systems = dashed by convention) |
| `radius` | number | leaf `9`, container `10` | Corner radius |
| `textColor` | `Color` | leaf `"#0f172a"`, container `"#27344a"` | Label color |
| `subColor` | `Color` | derived from theme | Sublabel color |
| `headerFill` | `Color` | `"transparent"` | Container header strip background. The strip is not drawn by default |
| `opacity` | number 0–1 | `1` | Opacity of the whole box, its text included. For a faint area use a translucent `fill` |
| `shadow` | boolean | unset | Unset = a soft resting shadow, `true` = a stronger one, `false` = none. Ignored on containers |
| `icon` | string | — | Variant-level default icon |
| `defaultSize` | `{w, h}` | `{w: 140, h: 84}` | Leaf auto size / collapsed size |

**6 built-in variants** (overridable): `default` (leaf card), `container` (translucent white background, pale border), `band` (a translucent tint without a border: the prototype biband/band family), `external` (dashed border, filled with `theme.background`, no shadow: external systems), `storage` (`shape: cylinder`: databases and caches), `decision` (`shape: diamond`, `defaultSize: 196×112`: a question in a flow).

### 6.3 `IconConfig`

| Field | Type | Default | Description |
|------|------|--------|------|
| `base` | string | `"./icons"` | Base directory relative to the document file. **Not supported in v1** (R7: Phase 2, together with the `showDirectoryPicker` workflow) |
| `aliases` | map\<string, string\> | `{}` | Short name → pack key (e.g. `rds: aws/rds`) |
| `autoById` | boolean | `true` | When icon is not set, try the node id as a pack key. **Leaves only** |

**Resolution order** (implementation: `core.resolve`): ① `nodes[].icon` ② the variant/style `icon` ③ the node id if `autoById` and it is a **leaf** ④ otherwise no icon. The raw value chosen this way is replaced with `aliases[raw] ?? raw` to get the final pack key. If the key is not in the pack, it renders without an icon (W301).

> [!important] `icon: ""` (empty string) is **icon suppression**, different from deleting the field
> The `??` in ① passes an empty string through, so only an empty string beats **both** the ② variant icon and the ③ id inference. A node's `icon` field therefore has three meanings:
>
> | Document state | Meaning | Effective result |
> |-----------|------|-----------|
> | Field absent | Automatic: left to precedence | variant icon → id inference → none |
> | `icon: ""` | **Suppressed** | Always no icon |
> | `icon: <key>` | Specified | That key after alias substitution |
>
> The editing UI (inspector) exposes these three states separately (03-ux §1.5). A "cleanup" that changes `??` to `||` silently removes suppression: such a change must update this table too.

### 6.4 `ThemeDef`

| Field | Type | Default |
|------|------|--------|
| `mode` | `"light"` \| `"dark"` | `"light"` |
| `background` | `Color` | `"#f7f8fa"` |
| `font` | string | system stack |
| `fontSize` | number | `13` |
| `edgeColor` | `Color` | `"#566275"` |
| `dimOpacity` | number | `0.15`, in dark mode `0.3` |
| `selectionColor` | `Color` | `"#2563eb"` |

The colors of a document are light-theme colors in both modes. `mode: dark` converts all of them, these included, when the Scene is compiled (04-architecture §1.8).

---

## 7. Authoring conveniences for people and AI

### 7.1 Minimal valid document

```yaml
version: 1
nodes:
  - {id: user}
  - {id: api}
edges:
  - user -> api
```

**5 lines**. label=id, icon by autoById, kind=default, no positions → ELK auto layout. There is effectively one rule to give an agent: *"only id on nodes, one `a -> b : kind` line per edge"*.

### 7.2 ID rules

- Pattern `^[A-Za-z][A-Za-z0-9_-]{0,63}$` (E105). **Lowercase kebab-case recommended** (benefits from matching icon autoById and file names).
- Uniqueness scope: node id is **document-wide** (regardless of nesting, E202). view ids and explicit edge ids are each global. kinds/variants/aliases are guaranteed syntactically as map keys.
- Reserved words: view `all`, kind/variant `default`. Usable as node ids but not recommended (W).
- Semantic rule: an id is a stable identifier (referenced by edges, views and git diffs): state in the schema description the convention that to rename, change `label` and keep the id.

### 7.3 YAML anchors/references

Anchors are expanded at parse time, so they can be used freely regardless of the schema. Convention:

```yaml
x-anchors:            # anchor store that the validator ignores (x- prefixed keys are allowed at top level)
  hl: &hl {stroke: "#d97706", strokeWidth: 2.5}
nodes:
  - {id: a, style: *hl}
  - {id: b, style: *hl}
```

> [!warning] Anchors + UI editing: if the UI modifies a value shared by alias, other nodes change unintentionally too. The v1 UI does **inline expansion + edit log warning** the moment an aliased value is edited. For repeated styles, defining `variants` is the proper way rather than anchors (P5).

> [!note] Implementation status (2026-08-02): **implemented**, and one more option was added (backlog #9 · [[0006-anchor-graph]] Phase 2)
> The sentence above remained a convention only for a long time. Meanwhile the actual behavior was the opposite: when io replaced an anchor
> **definition**, the alias sites changed with it, while `core.applyOps` changed only one node, so **the two ledgers diverged with 0 diagnostics**.
> The canvas looked as if only one node changed, but the file had all of them changed, and reopening the file made the canvas
> say something else.
>
> Now, per §7.3, **inline expansion is the default** (`packages/io/src/anchorwrite.ts`). Expansion **copies the source bytes**
> of the definition value, so notation (`[10, 20]` vs `{x, y}`) is preserved, and the anchor token `&hl` **remains**
> with 0 aliases (it is valid YAML, and removing it would not be P6 minimal invasion).
>
> **A second option that the convention did not have** was added: choosing
> `[All N shared places]` in the inspector's `Scope for shared values` segment changes every referencing place together **while keeping** the anchor.
> It lets the person who used an anchor avoid taking it apart when sharing was the intent, so it does not contradict the purpose of §7.3.
> However, if an alias is in a place **ops cannot reach**, such as `x-anchors`, `kinds`, `meta` or edges, that cell is disabled
> (changing only some would let the rest follow the anchor and diverge again). The `x-anchors` store convention in the example above is exactly
> that case: expansion works, changing all does not.
>
> The "edit log warning" is shown as an **after-the-fact banner** (reusing the surface from #54): it appears only for edits where expansion happened,
> and also on paths outside the inspector (canvas drag, resize, reparenting), because there is no UI to choose with there and the default
> policy silently stops sharing.

### 7.4 Comment conventions (preserved by roundtrip)

```yaml
nodes:
  # ── AWS production network ────────────────────  ← section banner
  - id: nginx          # receives 80/443           ← end-of-line comment
    # TODO: consider switching to ALB              ← block comment before a node
```

The only magic comment recognized is `# yaml-language-server: $schema=…` (editor support). No other directive-like comments are introduced.

---

## 8. JSON Schema validation strategy + agent-friendly errors

### 8.1 Two-stage validation pipeline

```
YAML text
  → ① Parse: `yaml`(eemeli) Document: preserves the CST, records line:col of each value. Parse failure = E000
  → ② Structural validation: JSON Schema draft 2020-12 + Ajv (strict, allErrors, verbose)
  → ③ Semantic validation: code-level reference/consistency checks (E2xx/W3xx below)
  → ④ Normalization: expand shorthand (tuple→object, EdgeString→object, tags scalar→array),
       inject defaults, resolve variant/kind → NormalizedModel (the only input type of the renderer and ELK)
```

The Schema file for ② is the single `schema/archflow.schema.json`, with `node`/`edge`/`view`/`kindDef`/`variantDef`/`vec2`/… defined in `$defs`. **`additionalProperties: false` is applied to all objects**, with only `meta` and `^x-` patternProperties excepted: catching mistyped keys immediately is half of agent self-correction. `oneOf` is used only minimally, such as for tuple shorthand (Ajv oneOf errors are very noisy, so EdgeString discrimination branches on `typeof === "string"` in a pre-pass outside the schema, and only the discriminated branch goes into the schema).

### 8.2 Error object format (shared by CLI `archflow validate [--json]` / app panel)

```json
{
  "code": "E201", "severity": "error",
  "path": "edges[3].to", "line": 42, "col": 9,
  "message": "Unknown node id \"nginx2\"",
  "hint": "edges.from/to must be a nodes[].id (containers included)",
  "suggestions": ["nginx"]
}
```

Text rendering (for both people and agents):

```
E201  edges[3].to (line 42)  Unknown node id "nginx2" — similar ids: nginx
      ↳ edges.from/to must be a value defined in nodes[].id.
```

**Agent-friendly principles**: ① 1 error = reducible to 1 fix action ② give the path as both the YAML path **and** line:col (agents find by path, people by line) ③ for enum/reference violations, **list all allowed values + Levenshtein did-you-mean** ④ do not expose raw Ajv text; convert it with per-code message templates ⑤ truncate beyond 50 + `"…and N more"` ⑥ exit code: 0=clean, 1=warnings only, 2=error.

### 8.3 Error/warning catalog

| Code | Condition | Message gist |
|------|------|------------|
> [!note] This table matches **the codes the implementation actually emits** (cross-checked 2026-08-06). When adding a new code, update this and
> `packages/core/src/validate.ts` together: previously four were missing and three remained as ghosts.

| Code | Condition | Message gist |
|------|------|------------|
| E000 | YAML parse failure | Parser text + line:col |
| E101 | Missing required field (required) | "nodes[2]: 'id' is required" / "grid layout requires 'cols'" |
| E102 | Unknown key (additionalProperties) | Key name + list of valid keys for that object + did-you-mean (`sublable → sublabel`) |
| E103 | enum violation | Lists allowed values |
| E104 | Type mismatch | Expected/actual type |
| E105 | id pattern violation | Pattern + example |
| E106 | **EdgeString syntax error** | Parser reason + guidance on the `from -> to : kind #tag \| label` form |
| E201 | edge from/to does not exist | did-you-mean |
| E202 | Duplicate node id | Also shows "first defined at nodes[1] (line 12)" |
| E203 / E204 | Reference to an undefined kind / variant | List of defined ones + "add it under kinds:" snippet |
| E205 | A view's nodes/kinds/variants reference does not exist | Globs are demoted to W when they match 0 |
| E206 | `from == to` | — |
| E207 | **view id is `all`** | `all` is reserved as the implicit full view [R21] |
| E208 | 2 or more views with `default: true` | — |
| E210 | variant `extends` cycle | Shows the cycle path |
| E211 | **Ancestor↔descendant edge** | Routing is undefined in a containment relationship [R12] |
| W102 | **Unknown key (warning level)** | Includes the list of valid keys: the schema is open, so semantic validation catches it (R8) |
| W302 | Defined but unused kind/variant | — |
| W303 | position on a row/column/grid child ignored | — |
| W304 | layout/header set on a leaf, or `shape: cylinder` or `diamond` on a container | — |
| W305 | Use of a deprecated field | Points to the replacement field (§9). Current use: `view.highlight` → `focus` (#83) |
| W310 | view match glob matches 0 | — (a nonexistent **name** is error E205, a glob is a warning) |
| W307 | view.collapse target is a leaf | — |
| W308 | Auto layout places an endpoint of an edge with waypoints | "waypoints ignored" + how to fix |
| W309 | Use of a **field that is only declared and neither rendered nor consumed** (`badges`, `icons.inline`) | "The value is kept but does not appear on the canvas or in exports" |

**Codes that do not exist yet** (only in the design, never emitted): `E001` (version out of range: there is no §9 migrator) ·
`W301` (icon resolution failure: the resolver silently passes over failures) · `W306` (the draft that would have made ancestor↔descendant
edges a warning: **promoted to error `E211`**, because routing is undefined and no picture comes out).

---

## 9. Versioning / migration policy

- `version` is a **single integer counter** (the semver alternative is rejected: one migrator chain is enough for a document format, and writing minor in the document would make compatibility judgments more complex). Currently `1`.
- **Bump criteria**: removing a field, changing meaning, making it required or changing a default = bump. **Adding an optional field = no bump** (so that old apps meeting a new field downgrade E102 to W, the validator does not keep a "list of known future fields not in the schema" → instead, *fields added within the same version are always optional*, so only new apps understand them and old apps emit E102. To avoid this, state additions in the release notes too: accepted because this starts as an internal tool).
- **Deprecation cycle**: within the same version, keep reading old fields as aliases + W305 warning (e.g. when porting early prototypes, `tag:` scalar → `tags:` array). Removed in the next version.
- **Migrators**: a sequential chain of `migrate_1_to_2(doc: YamlDocument): YamlDocument`. Implemented as a **CST (Document) transformation** to preserve comments and key order: only rename/move keys, no value reserialization. Each migrator is snapshot tested with a pair of before/after YAML string fixtures.
- Execution paths: the `archflow migrate file.arch.yaml` CLI + a "convert v1 → v2" banner when the app opens an old-version file (back up the original as `.bak`, then overwrite). Future-version files are refused with E001 (rendering a partial interpretation would mislead, so we do not).

---

## 10. Preservation rules for the UI edit ↔ text round trip

**Implementation contract**: the app does not deserialize the document into JS objects and reserialize it. The comments, key order, quote style, flow/block style and anchors of every untouched node must remain **byte for byte**. The `NormalizedModel` for rendering (§8.1 ④) and the source text for editing are separate layers.

> [!note] The implementation is **range-based splice**, not `setIn/deleteIn`
> `setIn/deleteIn` of the `yaml` (eemeli/yaml) `Document` API can change values, but turning it back into a string goes through `Document.toString()`, which rearranges flow style and alignment whitespace. So the actual implementation (`packages/io/src/document.ts`) **splices only the target range of the string** using the source offsets provided by AST nodes (`node.range`). Pure round trips (`roundtrip`) are handled with the CST to guarantee byte identity.

### 10.1 Mapping of UI actions to document changes

| UI action | Document change (nothing else changes) |
|---------|------------------------|
| Node drag | **Add or update** `position` on that node + **pin the siblings that would shift** (bake rule below). Rounded to integers. **A new write uses a flow map** (`{x: 120, y: 340}`); **an update keeps the notation that was written** (shorthand `[120, 340]` stays shorthand) |
| Resize | Add/update `size`, same rule as above (`{w, h}` / `[w, h]`) |
| Alignment tools (align N) | Update only the `position` of the N targets, all at once |
| "Bake auto layout result" button | When run explicitly, write `position` for every node without a position in the **whole** document (§4.5, not implemented) |
| **Position-intent gestures** (drag, resize, reparent, create, align, distribute, spacing, group, layout conversion, waypoints) | **Before** writing positions, pin the siblings without positions from that level up to the root **exactly where they are now** (bake): rule below |
| Node creation | Append in block style to the end of the target parent's `children` (or top-level `nodes`) array. Minimal keys only (`id`, plus `label`/`variant`/`position` if needed) |
| Node deletion | Delete the node item + delete edges referencing that node (and descendants) (confirmation dialog) + leave view references and show W205 |
| Edge creation | Append to `edges` in string shorthand notation (`"a -> b : kind"`), the same style a person writes |
| Editing waypoint/label etc. on a string edge | Promote to object form **only at that point** (string → map replacement). Other string edges are unchanged |
| Removing a field not expressible in EdgeString from an object edge | The **mirror image of promotion: demote to string notation**. When removing `waypoints`/`style` etc. leaves only `from/to/kind/tags/label`, revert to the canonical string notation (only when a lossless round trip is confirmed) |
| Collapse toggle on canvas | **Not written** to the document (session state). Only the "Save to current view" action updates that view's `collapse`/`expand` arrays |
| kind/variant edit panel | Update only that key of the `kinds`/`variants` map |

### 10.2 Detailed serialization rules

- **Insertion order of new keys**: existing key order is never rearranged; only new keys are inserted at the closest position per the canonical order table (`id → label → sublabel → variant → icon → … → position → size → layout → children`) → diff stability.
- Numbers are rounded to integers (no decimal positions: prevents diff noise). String scalars such as colors stay as written.
- Saving is an atomic write (tmp file + rename).
- **Value replacement preserves line terminators (invariant)**: nested values (`layout`/`style`/`header`/`size`/`position`/`tags`) are written as one flow line, but if the original is block style, the source range of that value node **includes the terminator of the last line**. Swapping it in without the terminator makes the next sibling key stick to the value line and breaks the document. Every value replacement must go through a single path that reattaches the original terminator (including CRLF preservation). Background: [[0001-yaml-source-patch-value-replacement]]
- **Plain scalars are quoted according to the parser**: only values that read back as the same string when written unquoted are written plain. Tokens that YAML tags as bool or null, such as `true`/`False`/`NULL`, must be quoted (otherwise the type changes on re-parse and gives E104). The decision queries the parser directly instead of maintaining a reserved word list by hand. The reference version is **YAML 1.2 core**: documents with a `%YAML 1.1` directive are outside the contract (in 1.1 even **keys** such as the `y` in `{x, y}` become bool and cannot be protected by quoting).
  - **Do not put a regex gate in front of the query** (backlog #84): the implementation had a `/^[A-Za-z][A-Za-z0-9_-]*$/` fast path **in front of** the parser query, and sent every value it did not pass to quoting. Measured: **25 of the 32** `label`/`sublabel`/`endpoint` values the fixtures write unquoted (Hangul values such as `리버스 프록시` · `앱 서버 (EC2)`, and `/auth/session` …) get quoted at that gate. **In a Korean document, quotes appearing on the line every time a label is edited** is exactly the diff noise this section forbids.
  - **The query is made for a flow position**: plain rules differ by position (in a block value `a, b`, `a [b]` and `a {b}` are valid, but inside a flow collection they are delimiters and break). The same serialization result goes both after `key: …` and inside `{…}`, so **ask with the stricter flow**: measurement shows everything that passes flow also passes block. Key positions use the same check.
  - This rule does **not apply to edge strings**: R4 is not a notation preference but prevents losing `#tag`, so they are always quoted (§4 EdgeString).
- **An empty sequence is not "no key"**: when adding an item while the key exists and the value is an empty sequence, such as `children: []` / `nodes: []`, writing a new key creates the same key twice (`DUPLICATE_KEY`), and appending after the value puts the item at column 0. An empty sequence has no sibling item to derive indentation from, so **replace the value itself**. The same goes for a key with no value at all (`children:`). Details: [[0003-empty-sequence-insertion]]
- **Removing the only item leaves an empty collection**: deleting the last item of a sequence by line leaves the key without a value, as in `edges:`, which is no longer an array (E104). Replace the whole value with `[]` to keep an empty collection, matching the meaning of the document model (`applyOps`) keeping an empty array.
- **A patch verifies its own result**: after applying each op, read the result back and **fail if a YAML error that was not in the input appears** (`SourcePatchError`). Range-based splicing can produce invalid edits depending on notation, and such corruption easily passes without diagnostics because re-parsing is lenient (e.g. `DUPLICATE_KEY` is warning level): never return silently broken source. Editing an already broken document is still allowed through the baseline comparison. Details: [[0005-source-patch-corruption-guard]]
- **Value notation is followed too** (§10.1 clarification, backlog #50): for values where the schema allows more than one notation, such as `vec2` and `size`, **replacement keeps the original collection kind**: written as a sequence, it stays a sequence (`[300, 40]`); as a map, a map (`{x: 300, y: 40}`). This applies inside arrays too (`waypoints: [[100, 200], …]`). The basis is the **diff stability** this section already argues twice: normalizing notation mixes punctuation changes into a diff where only the value should change, and that change does not come back with undo (value and parent do). A **newly added** key has no original to keep, so it is written as a flow map.
  - **Why this is a "clarification"**: what §10.1 requires is `flow style`, and in YAML flow is the **inline/block axis**: the shorthand `[120, 340]` is flow too. This document writes `flow map` and `flow sequence` separately when it means the collection kind (the §10.1 edge promotion row, the `collection style` item in this section), and the drag row says only `flow style` and gave a map **as an example**. So the inline requirement is kept as is, and the ambiguity left by the example is resolved on this section's diff stability grounds. The previous implementation normalized to `{x: …, y: …}`, and as a result the example document in §11.2 itself (`nginx: position: [280, 20]`) was rewritten by a single drag.
- **The block/flow axis is followed too** (backlog #51): a nested value written in block style is **rewritten as block**: the indentation width is whatever the document used (4 spaces in a 4-space document), and block/flow is kept independently at each nesting level (`[100, 200]` inside a `waypoints:` block sequence stays flow). The `flow style` that §10.1 writes in the drag row applies only to **new keys with no original to keep** (the same reading as the item above).
  - **This was not a matter of notation preference but information loss.** The old path replaced everything from right after the colon to the end of the value, pulling the value up onto the key line, and deleted whatever was between colon and value along the way. Measured: `position: # hand-tuned value` (trailing comment), `position: &p` (anchor) and `position: !!map` (tag) all vanished, with **0 re-parse errors**, so the corruption guard above stayed silent. Flow values written on the same line were fine because they were replaced in place, so the loss was an **asymmetry that occurred only with block values**. Writing block as block does not touch the key line at all, so all three survive.
  - **The argument for low priority was wrong too**: it is true that "there are no block positions in the repo or fixtures", but **we create them ourselves**: node creation appends in block style per the §10.1 table above, so a new node's `position` is block, and dragging that node once folded it. The two writers had opposite polarity in the same document.
  - **What cannot be kept**: comments and anchors **inside** a block value (impossible as long as the value is reserialized: they disappeared before too) and the original **key order** (emitted in the order the value gives: flow was always so). If the collection **kind** changes (`size:` block map → `auto`), there is no notation to keep and it falls back to flow.
- **Demotion is triggered by "removal"** (§10.1 clarification, backlog #76): the row *"**Removing** a field not expressible in EdgeString from an object edge"* in the table above is a **trigger condition**, not a resulting state. An edge reverts to string notation **only when** a field a string cannot hold, such as `waypoints`, `style` or `fromSide`, was **removed**. **Changing** `kind` or `label` of an edge written as a map does not touch the notation.
  - **Why a clarification was needed**: the implementation did not look at what was done, only at the **resulting field set**, so changing `kind` once on an edge whose map notation was chosen by hand turned the whole item into a one-line string (measured: `- {from: a, to: b, kind: auth, label: "Session"}` → `- "a -> b : data | Session"`). This contradicts `(nothing else changes)` in the table header and the diff stability basis of this section, and **undo restores value and parent but not notation** (the same class of loss as #74). The shipped inspector's `fromSide`, `toSide`, `routing` and `Remove all` waypoints already took this path.
  - Removing an **expressible** field (`label` etc.) is not a trigger: even if the remaining set could be expressed as a string, it stays a map. The lossless condition (no comments, anchors or tags inside the item) is still checked as well (#11).
- **Position-intent gestures pin their own precondition** (§10.1 clarification, backlog #58·#81): this table's *"do not implicitly save auto layout results"* is narrowed to a rule for the **text path**: YAML authoring, agent file edits and the source panel **never** write positions (which is how auto-laid-out documents stay auto-laid-out). But **gestures that specify a place on the canvas** are different: a free container passes only children without positions to ELK and seeds positioned siblings as obstacles, so writing a position on one sibling **re-places all the rest** (measured: a 20px drag → 11 siblings shifted, up to 902px). So before writing a position, the siblings without positions on each level from that one to the root are pinned **exactly where they are now**.
  - **Why this is not "implicit saving"**: the moment the user says "this node goes here", that level has already switched to manual placement. It is what draw.io and Figma do: the engine computes once when asked, hands over positions and steps back. The bake itself **moves nothing** (0 movement · 0 diagnostics · 0 source round trip), goes out in **one array** with the actual edit and is reverted together by one undo (R35). The banner states the number pinned.
  - **Scope**: one parent level is not enough: auto size spreads upward and changes the ELK input of ancestor levels. `row`/`column`/`grid` levels are skipped (positions are ignored there, so only dead fields would remain, W303). Reparenting pins **both chains, the parent left and the parent entered**.
  - **What cannot be pinned**: a node whose whole item is an alias (`nodes: [*tpl]`) has no place of its own in the source, so a position cannot be written. Since #57 the source map does find that node (for selection sync; the span is the alias place), but it is marked separately with `aliasedNodes` and the store's `writableNodes` removes it. Including it would make `applyOpsToSource` throw and **cancel the whole gesture**, so it is left out and the banner says so: that node still gets pushed.
  - **Price**: a pinned level loses the AABB auto avoidance of `placeFree`. A growing parent can cover siblings with 0 diagnostics: overlap is announced as a forecast (#64).
- **`view.upsert` does not rewrite the whole item** (backlog #80): if the view exists, **only the changed fields** are modified. An upsert that changes not one character of a value **does not touch any bytes** (measured: previously that alone exploded a one-line flow view into a 6-line block: 101 lines → 106 lines). Trailing comments and flow notation inside the item survive. The resulting document is identical to a full replacement (locked with `hashValue`), because keys only in the original are removed and keys only in the new value are added.
- **Position merge is applied only to nodes with the same parent** (R32 `coords` clarification, backlog #81-A): *"keep positions only"* in conflict resolution reapplies the local `position` to the disk document, but positions are **relative to the parent content box** (§4.1), so with a different parent the same numbers mean a different place. Putting old-frame values on a node the agent moved sends it to the wrong place with **0 diagnostics** (reproduced: `{x:40,y:40}` relative to `zone-a` reinterpreted inside `zone-b`). Canvas reparenting (`planReparent`) already deletes or remeasures positions for the same reason, so only the merge was bypassing that precedent. Nodes whose parent changed **follow the disk placement** (this mode is "adopt the disk structure"), and the banner reports the number discarded. Dead positions (W303) from moving into an auto parent disappear too.
- **Undo restores the bytes from just before the edit, not an op** (backlog #74): an inverse op holds **only the value** and knows nothing about notation, quoting or key position. Three measured losses: `position: [280, 20]` → `{x: 280, y: 20}` (collection notation) · `sublabel: Reverse proxy` → `"Reverse proxy"` (plain → quoted) · `layout` reinserted at the canonical order position above instead of its original place. All three have the same meaning and 0 diagnostics, so **the goldens stay silent**.
  - So the store's undo restores **the source text from just before the edit** (the approach `source`·`reload` history entries already used). It is also a restoration more faithful to P1 (the source is the source of truth): even if doc and source get out of step, re-deriving doc from the text is the right side.
  - The rules of this section (canonical order, plain quoting, filling empty sequences) remain valid for **forward edits**. Only how undo restores has changed.
  - As a bonus, **anchors come back too**: ADR 0006's inline expansion freezes the alias place into a literal, and an inverse op could not restore the `*alias` notation.
  - **What cannot be kept**: block/flow style. A value written over several lines folds inline (`position:` + `  x: 280` → `position: {x: 300, y: 40}`). Keeping it would require creating indentation and writing several lines, changing the structure where value replacement writes on the same line after the colon: left as is because no positions in the repo, docs or fixtures are written that way (#51).
- **Collection style is followed**: item insertion, removal and replacement are edited according to whether the target sequence is block or flow. Attaching a block dash item to a flow sequence or deleting a flow item by line breaks the document. A block sequence cannot be used as a value inside a flow map (`BLOCK_IN_FLOW`). Editing does not change the notation a person chose. Details: [[0004-removal-symmetry-and-flow-sequences]]
- **File watch conflicts**: watch mtime+content hash. External change & app unchanged → reload immediately (hot reload). External change & app dirty → a banner to choose "reload / overwrite with my changes" (no auto merge, v1 last-writer-wins). Document that in agent collaboration workflows the division of labor, "the app touches only positions, the agent only structure", naturally avoids conflicts.

---

## 11. Working examples

### 11.1 (a) Minimal example — 8 nodes without positions + edges

```yaml
# yaml-language-server: $schema=./schema/archflow.schema.json
version: 1
meta: {title: Web service overview}

kinds:
  http:  {color: "#2563eb"}
  data:  {color: "#059669"}
  async: {color: "#d97706", dash: dashed}

nodes:
  - {id: user,   label: User, variant: external}
  - {id: cdn,    label: CDN}
  - {id: lb,     label: Load Balancer}
  - {id: web,    label: Web App}
  - {id: api,    label: API Server}
  - {id: worker, label: Worker}
  - {id: db,     label: PostgreSQL}
  - {id: cache,  label: Redis}

edges:
  - user -> cdn  : http
  - cdn -> lb    : http
  - lb -> web    : http
  - web -> api   : http
  - api -> db    : data
  - api -> cache : data
  - api -> worker : async | job queue
  - worker -> db : data
```

No positions or sizes at all → ELK layered (direction RIGHT) on the top-level free container (canvas) assigns the ranks user→…→db and places them. Icons are searched by autoById, such as `./icons/user.svg` (W301 if missing, rendered as a text card). **A finished diagram "with only the relationships defined mechanically" in 28 lines.**

### 11.2 (b) streaming platform excerpt — nested containers + row band + views

```yaml
version: 1
meta:
  title: Video streaming platform (example)
  updated: 2026-07-24

defaults:
  layout: {direction: RIGHT}

kinds:                       # excerpt of the prototype's 7 kinds: all user-defined
  proxy:  {label: Reverse proxy,  color: "#9aa3af"}
  auth:   {label: Session auth,   color: "#c0392b", dash: "6 5"}
  data:   {label: DB connection,  color: "#2563eb"}
  call:   {label: Caption call,       color: "#7c3aed"}
  cicd:   {label: CI/CD,          color: "#059669"}
  access: {label: User access,    color: "#0d9488"}

variants:
  ec2:     {extends: container, stroke: "#f59e0b", headerFill: "#fef3c7"}
  band:    {extends: band, fill: "#eef2ff"}
  service: {icon: docker}                       # variant-level default icon
  aws:     {stroke: "#ff9900"}

icons:
  aliases: {rds: aws/rds.svg, apigw: aws/apigw.svg, bedrock: aws/bedrock.svg}

nodes:
  # ── External ──────────────────────────
  - {id: user,   label: User, variant: external, position: [40, 470]}
  - {id: waf, label: WAF, sublabel: Edge firewall, variant: external, position: [210, 470]}

  # ── AWS production (top-level region box) ──────
  - id: cloud
    label: AWS production
    variant: band
    header: {place: outside}
    children:                                  # free mode (default): ELK auto layout between containers
      - id: app-server
        label: App server (EC2)
        variant: ec2
        children:
          - {id: nginx, label: nginx, sublabel: Reverse proxy, position: [280, 20]}
          - id: svcs                            # ← row band: manages order only, no positions
            label: Services (signed-in session)
            variant: band
            layout: {mode: row, gap: 20}
            tags: [svc]
            children:
              - {id: series, label: series, variant: service}
              - {id: channels,  variant: service}
              - {id: wishlist,     variant: service}
              - {id: clips,       variant: service}
          - id: signin
            label: signin
            sublabel: Sign-in · plan check
            endpoint: /auth/session
            variant: service
      - id: encoder-host
        label: encoder-1 (EC2)
        variant: ec2
        children:
          - {id: encoder, label: encoder, sublabel: Encoder (FFmpeg), variant: service}
      - {id: rds, label: PostgreSQL, sublabel: Amazon RDS, icon: rds, variant: aws}
      - id: live-captions
        label: Live captions (AWS managed)
        variant: band
        collapsed: false
        layout: {mode: column, gap: 28}         # automatic vertical stacking
        children:
          - {id: apigw,   label: API Gateway, sublabel: API Key · quota, variant: aws}
          - {id: lambda,  label: Lambda, sublabel: Caption job, variant: aws}
          - {id: caption, label: Transcribe, sublabel: Speech to text, variant: aws}

edges:
  - user -> waf          : access
  - waf -> signin        : access
  - signin -> svcs       : access            # ← a container (row band) is the endpoint
  - nginx -> svcs        : proxy
  - nginx -> signin      : proxy
  - nginx -> encoder     : proxy
  - svcs -> signin       : auth
  - encoder -> signin    : auth
  - svcs -> rds          : data
  - encoder -> rds       : data
  - svcs -> apigw        : call #caption
  - encoder -> apigw     : call #caption
  - apigw -> lambda      : call #caption
  - lambda -> caption    : call #caption

views:
  - {id: auth-view, label: Auth, match: {kinds: [auth]}, default: true}
  - id: caption-view
    label: Caption path
    match: {tags: [caption]}
    focus: highlight
    others: dim
  - id: overview
    label: Bird's-eye view
    match: {}                                  # everything in focus
    collapse: [live-captions, svcs]                 # saved collapse state: edges are lifted to the containers and merged
```

Demo points: only `nginx` has a manual position (parent-relative), the rest are auto-laid out / in the `svcs` row band the array order is the placement / the container `svcs` is an edge endpoint / when `live-captions` is collapsed in the `overview` view, `svcs -> apigw`, `encoder -> apigw` etc. are lifted to the `live-captions` box and identical (from,to,kind) are merged.

---

## 12. Implementation notes (boundaries with other agents)

| Deliverable | Content | Consumers |
|--------|------|--------|
| `schema/archflow.schema.json` | JSON Schema of §1–6 (draft 2020-12, `$defs`) | Validator, editor ($schema comment) |
| `src/model/normalized.ts` | `NormalizedModel` TS types: defaults injected and shorthand expanded | Renderer, ELK adapter, view engine |
| `src/io/document.ts` | `yaml` Document wrapper: load/save/setIn contract (§10) | UI editing, migrators |
| `src/validate/` | Ajv + semantic checks (E2xx/W3xx) + error formatter (§8.2) | CLI `archflow validate`, app panel |
| `src/migrate/` | Version chain (§9), fixture snapshot tests | CLI, file open path |

Testability: both normalization (YAML→NormalizedModel) and round trip (action→Document diff) can be verified with **string in/out snapshots**: pure function tests without a renderer. The verification catalog (§8.3) keeps one minimal reproducing YAML fixture per code as contract tests.
