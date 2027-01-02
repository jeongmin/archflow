# archflow `*.arch.yaml`: agent editing contract

The `*.arch.yaml` files in this repository (or a repository holding diagrams) are **the source of truth for archflow diagrams**.
People author the same document through the editor UI, and agents by editing this file directly.

> This document is **the contract that agents and scripts read**. The syntax explanation for people is in
> [`docs/guide/yaml.md`](docs/guide/yaml.md), and how to use the editor in
> [`docs/guide/editing.md`](docs/guide/editing.md).
> The source of truth for machine validation is [`schema/archflow.schema.json`](schema/archflow.schema.json).

---

## 0. Edit loop (follow it exactly)

```bash
# 1) Edit
# 2) Check: validation + auto layout + layout quality diagnostics (W4xx) + rendered image
archflow check path/to/diagram.arch.yaml --json --png /tmp/diagram.png
# 3) Repeat 1)~2) until errors (E) are 0 and the remaining W4xx are only intended ones
```

- `archflow` comes from the npm package: `npm i -g @anitoy/archflow`, or `npx @anitoy/archflow check …` without
  installing. In a clone of the Archflow repository, `npm run cli -- check …` runs the same CLI from source.
- `--theme dark|light` on `check` and `export` (and `theme` on `diagram_render`) draws the other mode without editing
  the file. Without it the picture follows `theme.mode`.
- Without `--view`, `check` diagnoses and counts the whole document, and the picture (`export`, `check --png`,
  `diagram_render`) is the one a person sees on opening it: the view with `default: true`, or everything if there is
  none. The output says when it drew the default view. `--view all` draws everything; `check --view <id>` diagnoses that
  view alone.
- A default view can have layout defects that the whole document does not have, mostly through `collapse` and `expand`.
  Without `--view` they come after the others, marked `[in view <id>]` (`view` in JSON). Fix them like the others, and
  look for them in the picture of that view. A `W403` marked this way counts every crossing of that view.
- `-` as the file reads stdin (`validate`, `check`, `export`, `fmt`). An unknown flag, an unknown `--view` or a
  missing flag value is an error, not ignored. `archflow <command> --help` lists the flags.
- **Open the PNG as an image.** W4xx only catches computable defects (overflow, run-through, crossing, overlap). Reading
  order and crowding can only be judged by looking at the picture.
- For a quick syntax-only check, `archflow validate <file> [--json] [--strict]` (no layout, synchronous).
- If the MCP server is connected, the loop is: edit with `diagram_write` or `diagram_patch`, read the diagnostics
  that come back with the result (validation and W4xx), and call `diagram_render` when you need to look at the
  picture or check one view ([`docs/guide/mcp.md`](docs/guide/mcp.md)). `archflow mcp` (or `archflow-mcp`) starts
  the server.

Each diagnostic in the `--json` output is `{ code, severity, message, path, hint?, line?, view? }`. `path` is a
JSON pointer path from the document root (array indices refer to **the source arrays**). `line` is the 1-based
line of that place in the source: the key for a map entry, the item for an array index, and the enclosing item
when the field itself is not written out (inside an EdgeString, or missing). It is absent when the path leads
nowhere, as for a YAML syntax error. `view` is there only on a defect of the default view that the whole document
does not have. The code list is in §6 below. **Fix W4xx by following
`hint`**: fixing them by writing coordinates is not the answer (§1).

Without `--json`, a code that repeats is written once with its count, one line per item and the shared hint; the
part of the message that differs is on the item line and shown as `…` in the heading.

**exit code**: `0` = passed · `1` = errors · `2` = warnings under `--strict`, or a usage error.

---

## 1. Absolute rule: do not create coordinates

| | |
|---|---|
| ❌ **Do not write or compute new `position` / `size`.** | Without coordinates ELK places nodes automatically. That is the default of this format. |
| ❌ **Do not modify or delete existing `position` / `size`.** | Those values are **the result of a person placing nodes in the UI**. The only exception is deleting the node itself. |
| ❌ **Do not reorder unrelated nodes or keys.** | This format preserves key order, comments and quoting style byte for byte. Keep the diff minimal. |
| ❌ **Do not delete comments.** | Comments are context left by people. |
| ✅ **Change only structure and meaning.** | Adding/removing nodes, hierarchy changes, edges, labels, `tags`, `kinds`, `views`. |

> [!warning] Why coordinates belong to people
> This tool mixes auto and manual placement **per level**. If none of a container's children has
> coordinates, that level is entirely auto laid out, and once a person drags even once inside it, the whole level
> switches to manual (the editor records the sibling coordinates too). If an agent writes a single coordinate,
> the auto layout of that level **breaks unintentionally**.

---

## 2. Minimal valid document

```yaml
version: 1
nodes:
  - {id: api, label: API server}
```

Only `version` and `nodes` are required. A node requires only `id`.

---

## 3. Common edits

### Adding a node

Put it into the `children` array of the semantically right container, **at the position in the order you want it to appear**.
Array order is the placement order in `row`/`column`/`grid`, and it is also ELK's tie-break in `free`/auto layout.

```yaml
nodes:
  - id: zone-a
    label: Zone A
    layout: {mode: row, gap: 16}
    children:
      - {id: api, label: API server}
      - {id: db,  label: PostgreSQL, icon: aws/rds}   # ← add here
```

### Adding an edge

Add **one quoted line** at the end of the `edges:` array.

```yaml
edges:
  - "api -> db : data"
  - "user -> api : http #core | Login request"
```

Syntax: `<from> <arrow> <to> [: kind] [#tag ...] [| label]`

| Element | Rule |
|---|---|
| Arrow | `->` (one way) · `<->` (both ways) · `--` (no arrowhead). **Spaces required on both sides** |
| `: kind` | Only those declared in the top-level `kinds:`. `default` if omitted |
| `#tag` | Several allowed. View filters (`match.tags`) look at this value |
| `\| label` | Everything after it is the label |

> [!important] **Quotes are required.** Written as `- api -> db : data`, YAML reads `:` as a mapping separator
> and the meaning changes. With a `#tag`, it is cut off as a comment. `check`, `validate`, `export` and the MCP
> tools report such a line as `E106` with the corrected line in `hint`.
>
> The word after `:` is a **kind**, not a label as in Mermaid: write `"api -> db | query"`.

When you need something that cannot be expressed (`waypoints`, `fromSide`, `style` and so on), use the object form:

```yaml
edges:
  - {from: api, to: db, kind: data, fromSide: right}
```

### Drawing a decision

In a flow, draw the place where the way splits as `variant: decision`, a diamond. Write the question as its label,
and label **every outgoing line** with its answer:

```yaml
nodes:
  - {id: in-time, label: Within 30 days?, variant: decision}
  - {id: refund, label: Refund}
  - {id: reject, label: Reject the return}
edges:
  - "in-time -> refund | Yes"
  - "in-time -> reject | No"
```

- Keep the question short. It may take two lines, broken at a space, and a longer one widens the diamond up to 320px.
- Lines meet the diamond at its four corners, and each answer gets a corner of its own while there are free ones. Leave
  `fromSide`/`toSide` out.
- Up to three answers stay apart from the incoming line and from each other. More share a corner and report `W410`: split
  the question into two.
- Only a node without `children` can be a diamond (`W304`).

### Deleting a node

Delete the node, **all its descendants** and **every edge that references them**.
Also remove the remaining references in `views[].match.nodes` / `collapse` / `expand` (otherwise `E205`).

### Changing the hierarchy

Move the item between `children` arrays. **If that node has a `position`, delete it too**: coordinates
are relative to the parent, so with a different parent they mean a different spot.

---

## 4. Schema summary

For the full field table use [`docs/guide/yaml.md`](docs/guide/yaml.md), and the JSON Schema for machine validation.

```
root          version* · nodes* · meta · defaults · kinds · variants · icons · theme · legend · edges · views
node          id* · label · sublabel · variant · icon · endpoint · tags · href · notes
              position · size · z · header · layout · children · collapsed · style · badges · meta
edge          from* · to* · id · kind · tags · label · fromSide · toSide · waypoints · routing · style · meta
view          id* · label · default · match · others · focus · highlight · dimOpacity · flow · collapse · expand · notes
layout        mode(free|row|column|grid) · gap · padding · align · justify · cols
theme         mode(light|dark) · background · font · fontSize · edgeColor · dimOpacity · selectionColor
legend        true | false (absent: drawn when the lines shown differ by kind)
```

- **Give every kind a readable `label`**: the legend under the picture shows it, and the kind name stands
  in without one. Leave `legend` out unless the reader asks for it always (`true`) or never (`false`).
- **id pattern**: `^[a-z][a-z0-9_-]{0,63}$`: starts with a lowercase letter; lowercase, digits, `_`, `-`. Globally unique.
- **`view.id: all` is reserved** (`E207`). `all` is the implicit view of everything.
- **Ancestor↔descendant edges are forbidden** (`E211`): in a containment relationship there is no defined place to draw the line.
- `grid` mode needs `cols`.
- **Colors are always light-theme colors**, also under `theme: {mode: dark}`: dark mode converts every one. Do not write dark
  counterparts yourself, and write colors as `#rrggbb` or `rgb()`/`rgba()` (`W411`).

---

## 5. Fields that are not rendered (do not use them)

The values are preserved but do not appear on screen or in export (`W309`):

- `node.badges`
- `icons.inline`

---

## 6. Diagnostic codes

| Code | Meaning |
|---|---|
| `E000` | YAML parse failure |
| `E101` | Missing required field |
| `E102` / `W102` | Unknown key (the list of valid keys comes with it) |
| `E103` | enum violation |
| `E104` | Type mismatch |
| `E105` | id pattern violation |
| `E106` | EdgeString syntax error, or an EdgeString written without quotes |
| `E201` | `from`/`to` of an edge is a node that does not exist |
| `E202` | Duplicate node id |
| `E203` / `E204` | Reference to an undefined `kind` / `variant` |
| `E205` | Node/kind/variant referenced by a view does not exist |
| `E206` | `from == to` (self edge) |
| `E207` | `view.id` is the reserved `all` |
| `E208` | Two or more views with `default: true` |
| `E210` | `variant.extends` cycle |
| `E211` | Ancestor↔descendant edge |
| `W302` | Declared but unused kind/variant |
| `W303` | `position` of a child of `row`/`column`/`grid`: ignored |
| `W304` | `layout`/`header` on a leaf node, or `shape: cylinder` or `diamond` on a container |
| `W305` | Deprecated field |
| `W307` | `view.collapse` target is a leaf |
| `W308` | `waypoints` on an edge whose place is decided by auto layout: ignored |
| `W309` | Field that is declared but not rendered |
| `W401` | A leaf label is wider than its box (in a diamond, than the room between its sides), so the text is compressed |
| `W402` | An edge runs through another node box |
| `W403` | Edges cross each other (one per document, and one for the default view if other edges cross there) |
| `W404` | An edge label overlaps a node or another edge label, or covers the title of a container |
| `W405` | An edge has no label |
| `W406` | Too many leaf boxes (more than 12) |
| `W407` | Two nodes that are not ancestor and descendant overlap (manual coordinates) |
| `W408` | Because of row/column order, an edge skips over a sibling and creates a crossing: the hint suggests an order to change or releasing `mode` |
| `W409` | A line runs through the label of another edge, or through the title of a container |
| `W410` | Two lines run on top of each other along a straight stretch (the shared trunk of lines bundled into one target does not count) |
| `W411` | `theme.mode: dark` cannot convert a color (a name, `hsl()`, `var()`): the node or line keeps its light colors |
| `W412` | An edge label can be read as the label of another edge: it lies on a trunk shared with that edge, touches its line or label, or is as near to that line as to its own |

---

## 7. While a person is editing

If the editor is open, it detects file changes and rereads automatically. If the person has unsaved edits,
a conflict banner appears and they pick one of three (`Load the version on disk` / `Keep my changes` / **`Merge positions only`**).

`Merge positions only` takes **structure from the file and coordinates from the editor**. If the agent has changed a node's parent
in that case, that node's coordinates are **discarded** (they are relative to the old parent, so under the new parent they would mean a different spot).
So structural changes are applied safely.
