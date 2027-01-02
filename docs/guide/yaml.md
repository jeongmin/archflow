---
tags: [project/archflow, category/guide, type/reference]
created: 2026-08-06
updated: 2027-01-02
status: active
type: guide
summary: archflow `.arch.yaml` syntax reference, organized around examples per field. For people writing files, not a spec (01-schema).
---

# Writing archflow YAML

One `.arch.yaml` file is one diagram. **You do not have to write coordinates**: list the relationships and the
engine (ELK) takes care of the placement.

> This document is for **people who read and write these files**.
> For the normative contract see [`docs/design/01-schema.md`](../design/01-schema.md), for machine validation
> [`schema/archflow.schema.json`](../../schema/archflow.schema.json),
> and for the agent editing rules [`AGENTS.md`](../../AGENTS.md).
> How to operate the editor is in [`editing.md`](editing.md).

---

## 1. The smallest document

```yaml
version: 1
nodes:
  - {id: api, label: API server}
```

Only `version` and `nodes` are required, and the only required field of a node is `id`.

A slightly more practical minimal example:

```yaml
version: 1
nodes:
  - {id: user, label: User, variant: external}
  - {id: api,  label: API server}
  - {id: db,   label: PostgreSQL, icon: aws/rds}
edges:
  - "user -> api : http"
  - "api -> db : data"
```

---

## 2. Nodes

### Commonly used fields

```yaml
- id: encoder                        # required. Starts with a lowercase letter; lowercase, digits, _ and - only. Globally unique
  label: encoder                     # shown large on screen
  sublabel: Encoder (FFmpeg)        # small, below the label
  endpoint: /auth/session        # one monospace line at the very bottom
  variant: service               # style preset name
  icon: docker                   # icon (pack key or alias)
  tags: [core, auth]             # values view filters look at. A single string works too
  notes: Handles session checks  # memo for the document (not shown on screen)
  href: https://wishlist/encoder         # click-through link in exported SVG/HTML
```

### Nesting: containers

Give a node `children` and it becomes a container. There is no depth limit.

```yaml
- id: cloud
  label: AWS production
  variant: container
  children:
    - {id: rds, label: PostgreSQL, icon: aws/rds}
    - id: app-server
      label: App server (EC2)
      children:
        - {id: nginx, label: nginx}
```

### Placement: `layout`

Only meaningful on containers.

```yaml
layout:
  mode: row       # free (default) | row | column | grid
  gap: 16         # spacing between children. {x: 16, y: 24} sets each axis separately
  padding: 16     # inner padding. {top, right, bottom, left} also works
  align: start    # cross-axis alignment: start | center | end | stretch
  justify: start  # main-axis distribution: start | center | end | space-between (fixed size only)
  cols: 3         # required for grid
```

| mode | How children are placed | A child's `position` |
|---|---|---|
| `free` (default) | At its position if it has one, otherwise ELK places it | **Used** |
| `row` | Horizontally, in array order | **Ignored** (`W303`) |
| `column` | Vertically, in array order | **Ignored** |
| `grid` | Wraps every `cols` items | **Ignored** |

> [!tip] In `row`/`column`/`grid`, **array order is screen order**. To change the order, move items
> within the array, not their positions.

### Position and size: you rarely write them

```yaml
position: {x: 280, y: 20}   # [280, 20] also works (both are valid, your notation is preserved)
size: {w: 200, h: 120}      # [200, 120] or "auto" (default)
```

**You will almost never write these by hand.** Without them nodes are placed automatically, and
dragging in the editor records them for you. To go back to auto layout, delete the line or click
`Back to auto layout` in the inspector.

### Collapsing

```yaml
collapsed: true    # hide children and show a small card (the default stored in the document)
```

Collapsing with `Mod+.` in the editor is **session state** and is not written to the file. The field
above is "the default the document sets".

---

## 3. Edges

### String shorthand (recommended)

```yaml
edges:
  - "user -> api : http"
  - "api <-> cache : data"
  - "api -- legacy"
  - "svcs -> rds : data #core | session lookup"
```

Syntax: `<from> <arrow> <to> [: kind] [#tag ...] [| label]`

| Part | Meaning |
|---|---|
| `->` | One direction (default) |
| `<->` | Both directions: arrowheads at both ends |
| `--` | No arrowhead |
| `: kind` | Name of the line style. `default` if omitted |
| `#tag` | Tag. You can have several. View filters use them |
| `\| label` | Everything after this is the label on the line |

> [!warning] **The quotes are required.**
> `- api -> db : data` (unquoted) makes YAML read `:` as a mapping, which means something entirely
> different. `#tag` gets cut off as a comment. There must be **spaces** around the arrow.

### Object form

Use it only when you need something the string form cannot express.

```yaml
edges:
  - from: api
    to: db
    kind: data
    label: session lookup
    fromSide: right      # auto (default) | top | right | bottom | left
    toSide: left
    routing: orthogonal                  # orthogonal (default) | straight | bezier
    waypoints: [[300, 200], [300, 400]]  # waypoints set by hand (absolute coordinates)
```

When you give a string edge one of these values in the editor, **only that edge** is promoted to an
object, and it goes back to a string once you remove the value.

`style` overrides the line style of one edge on top of its kind: `color`, `dash`, `width`, `arrowStart`,
`arrowEnd` and `animated` ([§4](#4-line-styles-kinds)). The string form has no syntax for it, so write
the object form:

```yaml
edges:
  - {from: user, to: api, kind: auth, style: {animated: false}}  # the kind flows, this edge does not
  - {from: api, to: db, kind: data, style: {animated: true}}     # this one flows
```

> [!note] `waypoints` are valid **only when both end nodes have a position**. An auto-placed node
> drifts away from the waypoints every time it is laid out again, so they are ignored and `W308` is
> raised. When you create waypoints in the editor, it also pins the positions they need.

### Containers as endpoints

You can use a container id directly in `from`/`to`. The line attaches to the box border.
**However, you cannot connect an ancestor to its descendant** (`E211`): containment leaves no room to
draw a line.

---

## 4. Line styles: `kinds`

```yaml
kinds:
  http:  {label: HTTP,   color: "#2563eb"}
  data:  {label: DB connection, color: "#059669", dash: dashed}
  auth:  {label: Session auth, color: "#dc2626", width: 2, animated: true}
```

| Field | Value |
|---|---|
| `label` | Name shown in the [legend](#the-legend) and inspector |
| `color` | CSS color string |
| `dash` | `solid` · `dashed` · `dotted` and so on |
| `width` | Line width |
| `arrowStart` / `arrowEnd` | Arrowhead shape |
| `routing` | Default routing for this kind |
| `animated` | `true`: dots travel along the line, from `from` to `to` (below). Default `false` |

The only built-in kind is `default`; the document defines the rest. Using an undeclared kind gives
`E203`.

A kind without `color` draws in `theme.edgeColor` (default `#566275`), and one without `width` draws
1.75 wide. An edge label is a white tag whose outline and text take the line's color. The tag is
computed from hex and `rgb()`/`rgba()` colors; with any other color string it uses the default line
color. Write hex if the file goes through the PNG export, whose rasterizer does not know every color
name.

### The legend

When the lines of a picture look different from each other by their kinds, a legend under the picture
says what each one is: a short line in the look of the kind, followed by its `label` (the kind name if it
has none), in the order of `kinds`. You do not write anything for it:

```yaml
kinds:
  req:   {label: Request, color: "#2563eb", width: 2}
  data:  {label: Data,    color: "#059669"}
  event: {label: Event,   color: "#7c3aed", dash: dashed}
```

| `legend` (top-level key) | Result |
|---|---|
| absent | Drawn when the lines shown have two or more different looks by kind (color, dash, width, arrowheads) |
| `legend: true` | Drawn even for a single kind |
| `legend: false` | Never drawn |

- Only kinds with a line in the picture are listed. A view that dims keeps the legend as it is; one with
  `others: hide` lists what is still shown.
- Lines without a kind count as one of the looks, and get an entry only if the document gives that kind a
  label: `kinds: {default: {label: Link}}`.
- An entry shows the look of the kind. A `style` on one edge is not listed, and an animated kind is drawn
  as its plain line.
- The legend is part of the picture: the canvas, SVG, PNG and HTML show it in the same place. Boxes and
  lines stay where they are, the picture grows to hold it, and long lists wrap to more rows.

### Flowing edges

An edge flows when dots travel along it. The line under them keeps its colour, width and dash, and the
dots always run from `from` to `to`, also on `<->` and `--` edges. Three things turn it on:

- `animated: true` on the kind: every edge of that kind
- `style: {animated: true}` on one edge; `false` switches the kind's flow off for that edge
- `flow: true` on a view ([§6](#6-views-several-perspectives-on-one-diagram)): the selected view's
  edges, including one with `animated: false`

| Where | Dots |
|---|---|
| Studio canvas, exported SVG and standalone HTML | Move |
| PNG, print, "reduce motion" turned on, a viewer that does not animate SVG | None: the plain line |

`archflow export --no-motion` writes the SVG and HTML without the dots, for a slide or a document that
should not move.

An edge that a view dims does not flow.

---

## 5. Box styles: `variants`

```yaml
variants:
  ec2:     {extends: container, stroke: "#f59e0b"}
  service: {icon: docker}
  aws:     {stroke: "#ff9900"}
```

There are six built-in variants:

| Name | Use |
|---|---|
| `default` | Plain box |
| `container` | For containers: translucent background and a pale outline |
| `band` | Faint tint without an outline: marks out an area |
| `external` | External system: dashed border, filled with the canvas color, no shadow |
| `storage` | Cylinder: database, cache, or other storage |
| `decision` | Diamond: a question in a flow, with one line out per answer |

Inherit with `extends` (a cycle is `E210`). Available keys: `fill` `stroke` `strokeWidth` `strokeDash`
`radius` `textColor` `subColor` `headerFill` `opacity` `shadow` `icon` `defaultSize` `shape`.

`headerFill` colors the header strip of a container; without it the strip is not drawn. An outline is
1.5 wide when you set `stroke`, unless you also set `strokeWidth`; the default outlines are thinner.

Boxes have a soft shadow. `shadow: true` makes it stronger and `shadow: false` removes it. Containers
never have one.

`shape` is `rect` (default), `cylinder` or `diamond`. The last two ignore `radius`. A node with
`children` is always a rectangle, so another shape there reports `W304`. A cylinder changes only how
the box is drawn: size, placement and lines stay the same.

### Decisions

```yaml
nodes:
  - {id: in-time, label: Within 30 days?, variant: decision}
edges:
  - "in-time -> refund | Yes"
  - "in-time -> reject | No"
```

A diamond has less room for text than a box, and its lines can only end at its corners. So two things
differ from the other shapes:

- **Text** sits in the middle. A label that does not fit on one line takes two, broken at a space. If that
  is not enough, a diamond without a size of its own gets wider, up to 320px. What still does not fit is
  squeezed and reported as `W401`. A `sublabel` and an `endpoint` go below the label and an icon above it,
  all in the same small space: one of them is usually the limit.
- **Lines** meet the diamond at its top, right, bottom or left corner. Each outgoing line gets its own
  corner and the incoming one another, as long as there are free corners. Beyond that, incoming lines are
  the first to share a corner, then outgoing ones. Answers that share a corner start as one line, which
  `W410` reports: with more than three answers, split the question.

`fromSide` and `toSide` pick a corner by hand. The same goes for `straight` and `bezier` lines, lines with
`waypoints` and nodes you placed yourself: every line ends at a corner.

---

## 6. Views: several perspectives on one diagram

```yaml
views:
  - {id: auth-view, label: Auth, match: {kinds: [auth]}, default: true}
  - id: caption-view
    label: Caption path
    match: {tags: [caption]}
    focus: highlight  # normal | highlight
    others: dim       # dim (default) | hide
    flow: true        # the selected edges flow while this view is open
  - id: overview
    label: Overview
    match: {}                   # everything in focus
    collapse: [live-captions, svcs]  # containers kept collapsed in this view
```

| Field | Meaning |
|---|---|
| `match` | What to select: `kinds` · `tags` · `nodes` · `variants`, `mode: any` (default)\|`all` |
| `others` | `dim` (faded, default) or `hide` (hidden) for whatever is not selected. Switching between them never moves a line |
| `focus` | `highlight` emphasizes the selection |
| `dimOpacity` | How faded the dimmed parts are in this view, `0` to `1`. Without it, [`theme.dimOpacity`](#theme-colors-and-text-of-the-whole-picture) |
| `flow` | `true` makes every selected edge flow while this view is open ([Flowing edges](#flowing-edges)). With an empty `match`, every edge |
| `collapse` / `expand` | Containers to collapse or expand in this view only |
| `default: true` | Open the document in this view (only one, `E208`). It is also the picture of `archflow export`, `check --png` and the MCP tool `diagram_render` when no view is named |

> `id: all` is a **reserved word** (`E207`): the toolbar's `All` occupies that slot.

`--view <id>` (`view` in `diagram_render`) draws another view, and `--view all` draws everything. Naming no view
changes the picture only: `archflow check` and the MCP tools still diagnose the whole document, so a defect in a part
that the default view hides is reported. A view with `collapse` or `expand` can also have defects of its own. Those of
the default view are added, marked with the view (`[in view <id>]`, or `view` in JSON); for another view use
`check --view <id>`, which diagnoses what that one view draws.

---

## 7. Document defaults

```yaml
defaults:
  layout: {direction: RIGHT, nodeSpacing: 48, layerSpacing: 80}
  node:   {variant: default}
  edge:   {kind: default, routing: orthogonal, bundle: true}
```

`direction` is the flow direction of auto layout: `RIGHT` (default) · `DOWN` · `LEFT` · `UP`.
`nodeSpacing` (default 64) is the space between boxes at the same step of the flow. Boxes that
nothing in their group connects sit closer together (32), unless you set `nodeSpacing`.

`edge.bundle` (default `true`) **merges incoming lines**. Among lines of the same kind going into the
same target, those whose source boxes sit together on the same side of the target are gathered into
one trunk at a junction just before the box and enter it with a single arrowhead. The edges remain
separate, so selection and labels work as before, and labels sit on the branches before the junction.
Lines are not merged in these cases:

- lines whose `routing` is not `orthogonal`, or that have `waypoints`
- lines that differ in kind or style, or in dimmed or highlighted state in a view
- two-way lines (`<->`)
- lines whose merged branch would pass through another box, or run on top of another line or a source
  box border
- cases where the merged picture would cross other lines more often
- lines whose label would have no free place of its own before the junction: on the trunk, nobody could
  tell which of the merged lines it belongs to (lines that all have the same label still merge)

If you don't like the result, turn it off with `bundle: false`.

Lines that are not merged are kept apart: where two would run on top of each other, the one written later
in the document moves beside the other. A line that would run through the title of a container moves aside
too, if it can without a new bend or crossing; otherwise `check` reports `W409`, and `header: {align: end}`
on that container usually solves it. Lines with `waypoints`, and `straight` or `bezier` lines, stay
where they are.

Labels sit in the middle of their line. One that would lie on a box, a container title or another label,
or that another line would cross or touch, moves along its line, or right beside it. If there is no such
place, a line that is in the way moves aside if it can. `check` reports the labels that stay covered (`W404`),
crossed (`W409`) or next to another line or label that they could belong to (`W412`). If the gap between two boxes
is narrower than the label, it goes just above or below them; a shorter label or a larger `layerSpacing`
(or `gap` in a container) brings it back onto the line. There is no key for the position of a label.

### Theme: colors and text of the whole picture

```yaml
theme:
  mode: dark                 # light (default) | dark
  background: "#f7f8fa"      # the canvas; external boxes take the same color
  edgeColor: "#566275"       # lines whose kind sets no color
  selectionColor: "#2563eb"  # ring of highlighted boxes, and count badges
  dimOpacity: 0.15           # what a view dims (0.3 in dark mode)
  fontSize: 13
  font: Inter, sans-serif
```

The values above are the defaults, except `mode` and `font`. Every field is optional.

`mode: dark` draws the whole picture on a dark background. **Keep writing light-theme colors**: each color
in the document, and each default, is converted by the role it plays (background, box, outline, header,
text, line). The hue stays, so a red line is still red. There is no separate dark color to set, and
switching the mode back gives the light picture unchanged. The size and place of everything stay the same.
The mode belongs to the document: the `Light / Dark / System` setting of the editor does not change it.
To render the other mode once, without editing the file, pass `--theme dark` or `--theme light` to
`archflow export` or `archflow check`, or `theme` to the MCP tool `diagram_render`:

```bash
archflow export my.arch.yaml --png dark.png --theme dark
```

`export --theme both` writes the two modes in one run, for a page that follows the reader's theme. It
needs an output flag (`--png`, `--svg` or `--html`). For each one, the light file goes to the path as given
and the dark one to the same path with `-dark` before its last extension. With `--png` or `--svg` it also
prints the `<picture>` element to paste into a README, with `meta.title` as the `alt` (the PNG when both
were written):

```text
$ archflow export my.arch.yaml --png out.png --theme both
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="out-dark.png">
  <img alt="Order flow" src="out.png">
</picture>
export ok — nodes 2, edges 1
```

The conversion reads hex and `rgb()`/`rgba()`. A box with any other color (`red`, `hsl()`, `var()`) is
left in its light colors as a whole, a line keeps its color, and `check` reports `W411`.

Text that is lighter than its box, such as white on `#2563eb`, stays light in dark mode. All other text
turns from dark to light.

---

## 8. Icons

```yaml
icons:
  aliases: {rds: aws/rds, apigw: aws/apigw}  # short name → pack key
  autoById: true                             # infer the icon from the id
nodes:
  - {id: db, icon: rds}      # alias
  - {id: q,  icon: aws/sqs}  # pack key directly
```

`icons.inline` is in the schema but **is not consumed yet** (`W309`).

---

## 9. Comments and anchors

Comments are **preserved byte for byte**: dragging and editing in the editor never removes them.

```yaml
nodes:
  # ── External ────────────────────────
  - {id: user, label: User}       # login entry point
```

YAML anchors work too:

```yaml
x-common: &svc {variant: service, tags: [core]}
nodes:
  - {id: a, label: A, <<: *svc}
```

> [!warning] Using an alias for a **whole** item (`nodes: [*tpl]`) is valid, but the editor cannot
> change that node's position. If you plan to drag that node in the editor, write it out in full.

---

## 10. Validation

```bash
npm run cli -- validate my.arch.yaml
npm run cli -- validate my.arch.yaml --json      # for scripts
npm run cli -- validate my.arch.yaml --strict    # treat warnings as failures too
```

If you are using the editor, the middle of the status bar shows `✓ Schema valid` or
`N warnings · M errors` live, and clicking it lets you jump from the problem list to the line.

Ones you will run into often:

| Code | What it means | How to fix it |
|---|---|---|
| `E106` | Edge string syntax error | Check the spaces around the arrow and the quotes |
| `E201` | An edge points to a node that does not exist | A typo: see the did-you-mean in the message |
| `E203` | An undeclared kind is used | Add it to `kinds:` |
| `E211` | An ancestor is connected to its descendant | Delete that edge or move one end outside |
| `W303` | A child of `row`/`column`/`grid` has a position | Delete the position; it is ignored anyway |
| `W304` | `layout`/`header` on a box without children, or `shape: cylinder` or `diamond` on one with children | Delete it; it has no effect there |
| `W308` | Waypoints on an auto-placed node | Give the node a `position` or delete the waypoints |
| `W409` | A line runs through a label or a container title | Another `fromSide`/`toSide` for one of the edges; for a title also `header: {align: end}` |
| `W411` | Dark mode cannot convert a color | Write it as `#rrggbb` or `rgb()` |
| `W412` | An edge label can be read as the label of another edge | Another `fromSide`/`toSide` for one of the edges, or a shorter label |

For the full list, see [`AGENTS.md` §6](../../AGENTS.md) or [`01-schema.md` §8.3](../design/01-schema.md).

---

## Related Documents

- [[editing]] — how to use the editor (gestures, shortcuts, the auto layout model)
- [[01-schema]] — normative spec (implementation contract)
- [[05-ai-bridge]] — design of the agent integration
