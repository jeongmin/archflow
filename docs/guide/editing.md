---
tags: [project/archflow, category/guide, type/manual]
created: 2026-08-06
updated: 2027-01-02
status: active
type: guide
summary: How to use the archflow editor: gestures, shortcuts and the model that mixes auto layout with manual placement. Only what is implemented is listed.
---

# Using the archflow editor

> This document covers **only what actually works today**. Features that are in the spec but not built yet
> are collected separately in §9. For the syntax see [`yaml.md`](yaml.md), for the agent rules see [`AGENTS.md`](../../AGENTS.md).

---

## 1. Getting started

Open <https://jeongmin.github.io/archflow/> in Chrome or Edge, or run `npm run dev` in a clone and open the address it prints
**in a browser window you launched yourself**.

> [!important] In background or hidden tabs the browser pauses `requestAnimationFrame`, so edges are not
> drawn. This is browser behavior, not a problem with the app.

The example document (`examples/shop.en.arch.yaml`) opens automatically. To open your own file, use **`Open file`**
in the top bar. After that, `Mod+S` saves straight back to that file. The example is not in a file yet, so its first save asks
where to put it. Browsers without local files (Safari, Firefox) download a copy on every save.
Turn on **Autosave** in Settings (⚙) to save 2 seconds after you stop editing. The first time after opening a file, the browser
asks for write permission, so you may have to press `Mod+S` yourself.

`Mod` = macOS `⌘` / Windows·Linux `Ctrl`.

---

## 2. The one model to know: auto layout and manual placement

This tool **draws a picture even without coordinates**. So placement has two states, and once you know this
one thing, everything else works the way you would expect.

| | `position` in the document | What decides the placement |
|---|---|---|
| **Auto** | absent | the engine (ELK) computes it every time |
| **Manual** | present | those coordinates, as written |

**The children of a container move as one block.** When you **drag a node once** inside a container,
the current positions of its siblings are recorded in the document at that moment. That way only the node you dragged moves
and the rest do not shift, just as in draw.io.

A banner appears once when that happens:

> Fixed 4 positions in the document so that nearby nodes stay in place · Mod+Z to undo

- A single **`Mod+Z`** reverts everything, including the fixed positions.
- The banner does not appear from the second drag on (the positions are already fixed).
- A box that was widened to fit a long label also gets its current `size` recorded, so it does not narrow when it is fixed.
  That size keeps following the label when you edit it, until you set a size yourself.
- **To go back to auto layout**: select the node and use **`Back to auto layout`** under `Placement` in the inspector; for a container, use
  **`Children with a fixed position: N · Clear all`**. The document becomes exactly what it was at the start.

> [!note] When you write YAML yourself, or an AI agent edits the file, **no coordinates are created**.
> The benefits of auto layout stay intact on the text side.

---

## 3. Working on the canvas

### Panning and zooming

| To do this | How |
|---|---|
| Pan the view | Drag empty space · `Space`+drag (works over nodes too) · middle- or right-button drag |
| Zoom | Wheel (zooms toward the cursor) · **`Mod`+wheel = slowly** |
| Theme | `Light / Dark / System` on the right of the status bar (also in Settings ⚙) |
| Zoom | Wheel · `Mod`+wheel (precise) · `+` / `−` at the bottom left |
| See everything | `Shift+1` · `⛶` at the bottom left · click `Zoom %` in the status bar |
| Zoom to the selection only | `Shift+2` (with nothing selected, shows everything) |
| Actual size (100%) | `Shift+0` |

> Changing the layout (`row`/`column`/`grid`) often pushes the result off screen. When that happens, `Shift+1` is
> the fastest way to recover.

The minimap at the bottom right collapses automatically when the canvas gets narrow (for example with the source panel open), so that it does not cover your work.

### Selection

| To do this | How |
|---|---|
| Select one | Click |
| Select several | `Shift`+click to toggle |
| Select an area | `Shift`+drag (rubber band) |
| Grab an inner node directly | `Alt`+click |
| Cycle through siblings | `Tab` / `Shift+Tab` |
| Select the parent | `Shift+Enter` |
| Everything in the current scope | `Mod+A` |
| Deselect | `Esc` |

> [!tip] A plain click grabs **the whole container**. To pick something nested inside, `Alt`+click it, or
> **double-click the container to enter it** (a path appears at the top left, and inside it a click selects the children).
> To leave, press `Esc` or click the path.

### Editing

| To do this | How |
|---|---|
| Move | Drag |
| Resize | Select, then drag a handle on the border |
| Change the parent | Drag onto another container (also works in the outline tree at the bottom left) |
| Edit a label | **Double-click** a leaf; `F2` (or `Enter`) for a container |
| Delete | `Delete` / `Backspace`: also cleans up descendants, edges and view references, and tells you how many |
| Duplicate | `Mod+D` · `Alt`+drag (the copy lands where you drop it) |
| Nudge | Arrows 1px · `Shift`+arrows 10px |
| Undo | `Mod+Z` / `Mod+Shift+Z` |

Dragging inside a `row`/`column`/`grid` container changes the **order, not the coordinates** (like a Figma Auto
Layout frame). **The arrow keys behave the same way**: inside a `row`, ←/→ change the order and ↑/↓ do
nothing (because there is no place to go in that direction).

Duplicating copies **exactly what is selected**: duplicating a container brings everything inside it along, and the id
gets a number appended, like `nginx-2`. Edges are not duplicated (there is no way to know where the copy should be
connected).

#### Dragging snaps things into line (smart guides)

When you drag a node inside a free-layout container, a **red line** appears the moment it lines up with a sibling, and the node
**snaps** there. There are six alignment references: left, center, right, and top, middle, bottom.

When you drag a node in between two siblings, it makes **the gaps on both sides equal** and shows the value in a red label (such as `20`).

With no sibling to line up with, the node snaps to an **8px grid** when you drop it. Resizing works the same way. Click `Snap 8px` in the status bar to turn it off,
and choose the grid size among 4, 8 and 16px in Settings (⚙).

- To put something exactly where you want it, drag while **holding `Mod` (⌘/Ctrl)**: snapping is turned off for that moment.
  The same key also **keeps the parent**: passing over another container leaves the node in its current parent.
  One sentence to remember: **while you hold `Mod`, the app does not help.**
- The guides do not appear inside `row`/`column`/`grid` containers, because there the order changes,
  not the coordinates.
- They are also off while you are moving a node into another container (the siblings at the destination are not settled yet).

### Creating

From the palette on the left, **drag and drop to create a node at that spot**, or **click to create it at the center of the screen**.
Drop it on a container and it becomes a child of that container.
It offers an empty node, a **Decision** (a diamond, for a question in a flow) and four kinds of container.

To create an edge, hover over a node, **drag one of the blue dots** that appear at the middle of its four sides, and drop it on another node. While
dragging, change the edge kind with the wheel or `Tab`; drop on empty space to cancel.

To create several in a row, use the **Connect tool** (`E`, or the button at the bottom of the palette): click the source node, then the target node.
Press `Esc` to cancel.

---

## 4. Arranging tools

Select **two or more** nodes and a toolbar appears above the selection.

| Button | What it does |
|---|---|
| 6 alignments | Left, horizontal center, right / top, vertical center, bottom |
| 2 distributions | Even horizontally or vertically |
| `Spacing ▾` | Type a gap to space nodes evenly: the way out when distribution cannot work (the total width exceeds the range) |
| `Layout ▾` | Convert a container with `To row`, `To column`, `To grid` or `To free layout` |
| `Group` | Wrap the selection in a new container |

Shortcuts: `Alt+A/H/D` (left, center, right) · `Alt+W/V/S` (top, middle, bottom) · `Alt+Shift+H/V` (distribute) ·
`Mod+G` / `Mod+Shift+G` (group, ungroup).

> If an alignment would cause overlap, a tooltip warns you **before you click**.

On a **layout conversion** (`To row` and so on), the children fly to their new places over 200ms, an animation added so you can see
what happened. With "Reduce motion" turned on in your system settings, they move instantly.

---

## 5. Seeing: views, collapse, hide

The **view chips** in the top bar (`All` `Auth` `Caption path` …) are perspectives defined by the document. Click one and whatever
is unrelated is dimmed or hidden. **The file does not change.**

| To do this | How |
|---|---|
| Switch between dimming and hiding | The `Dim` / `Hide` toggle in the top bar |
| Collapse or expand a container | Select it, then `Mod+.` · `Alt`+double-click · `Collapse/expand` in the top bar |
| Hide individual items | Select, then `H` |
| Show everything hidden | `Shift+H` |

Collapsing and hiding are **session state** and are not written to the file (the status bar still says `Saved`). To make them stick in the document,
use `collapsed: true` in the YAML or `collapse:` in a view.

### Command palette (`Mod+K`)

Type a command name to run it. Hangul initial-consonant search works too (`ㅈㄹ` matches `정렬`). Start with a symbol to search for other things.

| Input | What it does |
|---|---|
| Command name | Runs the command. Commands that are not available right now appear dimmed; press Enter and the reason shows on the line below |
| `@` + node name, id, sublabel, endpoint or tag | Selects that node and moves the view to it. If it is inside a collapsed container, selects that container |
| `:` + view name | Switches the view |

`Collapse all` · `Expand all` · `Select all with the same variant` · `Select all with the same tag` · `Select all connected nodes`
are currently available only in the palette. `Even horizontal/vertical spacing…` asks for one more input, the gap (px).

---

## 6. Inspector (right side)

What you can edit after selecting a node:

- **id**: the name of this node. Changing it **also updates the references in edges and views**. Only lowercase kebab case is allowed
  (`web-proxy` ○, `Web Proxy` ×), and you cannot change it to an id that already exists. If a change is refused, you are told why
- **label · sublabel · endpoint**: text
- **variant**: style preset
- **Icon**: `Auto` / `None` / `Custom`
- **Size**: `Auto` / `Custom` (enter w and h). `Auto` **removes** the field
- **Layout**: `Free`, `Row`, `Column` or `Grid` for containers
- **Collapse default**: `Expanded` / `Collapsed` (this one is written to the file)
- **Placement**: parent and coordinates. `Back to auto layout` / `Clear all` (child coordinates)
- **tags**: the values view filters look at
- **Ungroup** · **Delete**

Select an edge to change its `kind`, label, attachment sides (`fromSide`/`toSide`), routing style and waypoints.
Select several to change shared values at once.

**Waypoints**: select an edge and dots appear on the line. Drag them to shape the route by hand; the coordinates needed
for that are fixed automatically along with it (a banner tells you). Double-click a dot to remove it.

---

## 7. Source panel (`Mod+\`)

The YAML source opens on the right. **It works both ways**: when you work on the canvas, the corresponding line is highlighted,
and when you edit the text, the canvas updates 0.4 seconds later. To have the canvas follow your cursor as you move it, turn on
**Camera follows source cursor** in Settings (⚙).

- While the syntax is broken, **the canvas keeps the last good state** and a yellow banner appears.
- `Apply to canvas` applies changes immediately; `Lock` makes the panel read-only.
- The middle of the status bar shows `✓ Schema valid` or `N warnings · M errors`; click it to jump from the list of problems
  to the matching line.

---

## 8. Export and collaboration

Download with **`SVG`** / **`HTML`** in the top bar. The HTML is a **self-contained static viewer** (pan and zoom built in, zero external
requests), so it opens in any browser with a double-click.

You can also do this from the CLI:

```bash
npm run cli -- validate my.arch.yaml
npm run cli -- fmt my.arch.yaml --write
npm run cli -- export my.arch.yaml --svg out.svg --html out.html   # --theme dark|light overrides theme.mode
```

`npm run cli -- --help` lists the commands, and `<command> --help` the flags of one. A file of `-` reads stdin.
An unknown flag or view is an error. The `check` command also reports the layout problems (W4xx); agents that
edit through MCP get them back with every edit ([`mcp.md`](mcp.md)).

**When an AI agent edits the same file**: the editor detects the file change and reloads it automatically.
If you had unsaved edits, a conflict banner appears and you pick one of three: `Load the version on disk` / `Keep my changes` /
`Merge positions only` (structure from the file, coordinates from you). If the agent changed a node's parent, that node's coordinates
are discarded (they were relative to the old parent, so they would mean something else at the new place). You are told how many were discarded.

---

## 9. Not available yet

These are in the spec but **do not work yet**. Do not spend time looking for them.

- Search (`Mod+F`) · filter bar (to find a node, use `@` in the command palette)
- N-hop focus mode (`F`, `1`/`2`/`3`)
- Global auto layout preview (§4.5)
- UI for creating and editing views (view **switching** and deletion work)
- Icon catalog · variant preset browser
- Display of node badges · inline SVG icons
- Crash recovery snapshots (closing a tab with unsaved changes **does show a warning**)

---

## 10. Shortcut summary

| | |
|---|---|
| `?` | Shortcut sheet |
| `Mod+K` | Command palette (`@` go to node · `:` switch view) |
| `Mod+S` | Save |
| `Mod+Z` / `Mod+Shift+Z` | Undo / redo |
| `Mod+A` | Select everything in the current scope |
| `Mod+G` / `Mod+Shift+G` | Group / ungroup |
| `Mod+.` | Toggle collapse |
| `Mod+\` | Source panel |
| `Mod+B` / `Mod+Alt+B` | Collapse the palette / inspector |
| `E` | Connect tool |
| `H` / `Shift+H` | Hide / show all |
| `F2`, `Enter` | Edit label |
| `Shift+Enter` | Select parent |
| `Tab` / `Shift+Tab` | Cycle through siblings |
| `Delete`, `Backspace` | Delete |
| `Esc` | Cancel, in order: overlay → connect tool → deselect → leave context |
| `Alt+A·H·D` / `Alt+W·V·S` | Align (left, center, right / top, middle, bottom) |
| `Alt+Shift+H` / `Alt+Shift+V` | Distribute horizontally / vertically |
| `Mod`+drag | Turn off snapping and reparenting (no help from the app) |
| `Mod+D` / `Alt`+drag | Duplicate |
| Arrows / `Shift`+arrows | Move 1px / 10px (changes order inside auto layout) |
| `Space`+drag | Pan |
| `Shift`+drag | Rubber band selection |
| `Alt`+click | Select an inner node directly |
| `Alt`+double-click | Toggle collapse |
| `Shift+1` / `Shift+2` / `Shift+0` | Zoom to fit / zoom to selection / 100% |

---

## Related Documents

- [[yaml]]: syntax reference
- [[AGENTS]]: agent editing contract
- [[03-ux]]: UX spec (implementation contract, including what is not built)
