# Archflow

English | [한국어](README.ko.md)

**Diagrams you and your AI agent edit together.**

Archflow keeps an architecture or flow diagram in a single YAML file that you and an AI agent can take turns editing without undoing each other's work. You describe the boxes and how they connect, and the engine places them. When an agent draws the diagram, `archflow check` finds crossings and overlaps and tells the agent how to fix them. An agent that edits through the MCP tools cannot change the positions you set by hand in the editor.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/shop-dark.en.png">
  <img alt="Online store order flow: customer requests pass through the API gateway and order service, then on to billing, data storage, and async notifications" src="docs/assets/readme/shop.en.png">
</picture>

The source is [`examples/shop.en.arch.yaml`](examples/shop.en.arch.yaml), and it contains no coordinates. These are most of its edges:

```yaml
edges:
  - "web -> gateway : req | Place order"
  - "gateway -> order : req | Create"
  - "order -> pay : req | Charge"
  - "pay -> pg : req | Authorize"
  - "order -> db : data | Save order"
  - "order -> queue : event | Order placed"
  - "queue -> worker : event | Consume"
  - "worker -> mail : req | Confirmation"
```

Try it without installing anything (Node.js 20 or later):

```bash
npx @anitoy/archflow check my.arch.yaml --png out.png                 # check a diagram and render it
claude mcp add --scope user archflow -- npx -y @anitoy/archflow mcp   # or give the tools to Claude Code
```

## Why Archflow

| | |
|---|---|
| **No coordinates to write** | Describe the relationships and the ELK engine does the layout. Boxes inside a group are placed with their connections outside the group in mind, so lines between groups tangle less. |
| **Lines and labels stay readable** | Lines that would run on top of each other are drawn apart, and a label that would cover a box or be struck through by another line moves to a free spot next to its own line. |
| **AI draws it, then fixes it** | `archflow check` reports text overflow, lines running through boxes, crossings, label overlaps, and lines on top of each other as diagnostic codes (W401–W412), each with a hint. It can also render a PNG, so the agent can look at the result and revise. A mistake in the writing comes back with the corrected line. |
| **Your layout stays yours** | Drag a box in the editor and only that box moves; its neighbors are pinned in place. The MCP editing tools reject any edit that changes or invents coordinates. |
| **One document, many views** | Define `views` such as "Payment path" or "Async processing" to highlight one part of the diagram and dim the rest. |
| **Lines that show direction** | Mark a line type `animated: true`, or a view `flow: true`, and dots travel along those lines in the editor, the SVG and the HTML. PNG, print and "reduce motion" keep the plain line. |
| **Plain text, easy to review** | Review changes with git diff. Edits made in the editor preserve your comments and key order. |
| **Export anywhere** | Export to SVG, PNG, or a standalone HTML viewer with pan and zoom. The HTML is a single file that makes no external requests. |
| **Light and dark from one file** | Add `theme: {mode: dark}`, or pass `--theme dark` when you export, and the same document is drawn on a dark background. You keep writing light colors and the renderer derives the dark ones. The pictures on this page are exported both ways and follow your GitHub theme. |

## AI draws, `check` corrects

The diagram above did not come out that way on the first try. The first draft put the notification worker inside the order backend, so the line from the event queue had to double back to the left and tangled with the others.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/shop-first-draft-dark.en.png">
  <img alt="First draft: the notification worker sits inside the backend, and lines cross each other" src="docs/assets/readme/shop-first-draft.en.png">
</picture>

This is what `check` reports for that draft:

```text
$ archflow check shop.arch.yaml --png shop.png
W403  W edges  3 edge crossings: pay -> pg × order -> db, pay -> pg × order -> queue, pay -> pg × queue -> worker
      ↳ Put the endpoints of the crossing edges in the same container (reordering top-level nodes usually has no effect because the layers stay the same)

0 error, 1 warning
```

Following the hint, we grouped the event queue with the notification worker, and the payment service with the payment processor. That brought the crossings down to zero and produced the diagram at the top, still without writing a single coordinate.

Mistakes in the writing come back with the fix as well. An edge without quotes, or a label written after `:` where the line type goes, is reported together with the line rewritten:

```text
$ archflow check shop.arch.yaml
E106  E edges.0  Unquoted edge: YAML reads ":" as a mapping, not as part of the edge; the line must be quoted
      ↳ Write it as: - "order -> db : data | Save order"
E203  E edges.1.kind  Undefined kind "Order placed"
      ↳ Defined kinds: default, data. A label goes after "|", not after ":": "order -> queue | Order placed"

2 error, 0 warning
```

Add `--json` to get the same diagnostics as JSON with their line numbers, and `--png` to save the rendered image, so an agent can use both to decide its next edit. In MCP clients such as Claude, `diagram_write` and `diagram_patch` return these diagnostics with every edit, and `diagram_render` adds the picture.

## One document, different views

Once a view is defined, switch to it from the view chips in the editor or with the `--view` option. This is the same document rendered with the "Payment path" view:

```yaml
views:
  - id: payment
    label: Payment path
    match: {nodes: [web, app, gateway, order, pay, pg]}
    focus: highlight
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/shop-view-payment-dark.en.png">
  <img alt="Payment path view: only the path from the customer to the payment processor is highlighted, and the rest is dimmed" src="docs/assets/readme/shop-view-payment.en.png">
</picture>

Views change what you see, not the diagram's structure. You can build an overview with collapsed containers (`collapse`) the same way.

## Getting started

You need Node.js 20 or later.

### CLI

The CLI and the MCP server are on npm as [`@anitoy/archflow`](https://www.npmjs.com/package/@anitoy/archflow), so you do not need to clone anything.

```bash
npx @anitoy/archflow check my.arch.yaml      # run without installing
npm i -g @anitoy/archflow                    # or install the archflow and archflow-mcp commands
```

```bash
archflow check  my.arch.yaml --json --png out.png              # validate, lay out, diagnose, render PNG
archflow export my.arch.yaml --svg out.svg --html out.html     # export (--png and --view also work; --no-motion for stills; --theme dark|light|both)
archflow export my.arch.yaml --png out.png --theme both        # out.png, out-dark.png and the <picture> element for a README
archflow fmt    my.arch.yaml --write                           # format, keeping comments
archflow validate my.arch.yaml                                 # check the document without laying it out
cat my.arch.yaml | archflow check -                            # - reads stdin
archflow check --help                                          # flags, an example and exit codes of a command
```

An unknown flag or view is an error rather than ignored, and a diagnostic that repeats is printed once with the items it applies to (`--json` keeps one entry per item).

### AI agents (MCP)

Register the server with Claude Code:

```bash
claude mcp add --scope user archflow -- npx -y @anitoy/archflow mcp
```

This adds four tools: `diagram_read`, `diagram_render` (diagnostics and PNG), `diagram_write` (whole document), and `diagram_patch` (partial edits). Both write tools return the diagnostics of the result, so `diagram_render` is needed only to look at the picture. See [`docs/guide/mcp.md`](docs/guide/mcp.md) for Claude Desktop setup and details on each tool.

### Editor and development

**Open the editor at <https://jeongmin.github.io/archflow/>.** There is nothing to install, and your diagrams stay on your computer: the page has no server and sends nothing. Click `Open file` in the top bar to open an `.arch.yaml` file, or start from the example, and press `Mod+S` to save. `Mod` is Cmd on macOS and Ctrl elsewhere.

Opening and saving local files directly requires Chrome, Edge or another Chromium-based browser on a computer. In other browsers you can edit the example or paste your YAML into `Source`, and saving downloads a copy.

To work on Archflow itself, or to run the editor locally, clone the repository (the editor is not part of the npm package):

```bash
git clone https://github.com/jeongmin/archflow.git
cd archflow
npm install
npm run dev
```

Open the address shown in the terminal (`http://localhost:5173` by default).

In a clone, `npm run cli --` runs the CLI from source. To use your clone as the `archflow` command, link `bin/archflow` into a directory on your PATH, and register `bin/archflow-mcp` as the MCP server:

```bash
ln -s "$PWD/bin/archflow" ~/.local/bin/archflow
claude mcp add --scope user archflow -- "$PWD/bin/archflow-mcp"
```

## The smallest useful document

```yaml
version: 1
nodes:
  - {id: user, label: User, variant: external}
  - {id: api,  label: API server}
  - {id: db,   label: PostgreSQL, variant: storage}
edges:
  - "user -> api : | request"
  - "api -> db : | query"
```

Use `children` to put boxes in a group, `kinds` to define line types (color, dash, width, flow animation), and `variants` to define box styles. Five styles are built in: `container` and `band` for groups, `external` for systems you do not own (dashed), `storage` for databases and caches (a cylinder), and `decision` for a question with more than one way out (a diamond). When the lines are of different kinds, a legend under the picture names them; `legend: false` leaves it out. Set the flow direction and spacing with, for example, `defaults.layout: {direction: DOWN, nodeSpacing: 48}`. The full syntax, with examples, is in [`docs/guide/yaml.md`](docs/guide/yaml.md).

## In the editor

- **Move:** drag a box and only that box moves. The first drag also pins its neighbors. A single `Mod+Z` undoes both, and `Back to auto layout` in the inspector returns to the engine's layout.
- **Connect and arrange:** drag from a dot on a box's edge to draw a line. The toolbar has align, distribute, and spacing tools, and switches between row, column, and grid layouts.
- **Edit the source:** open the source panel with `Mod+\`. Changes to the YAML appear on the canvas, and selecting something on the canvas highlights its lines.
- **Find anything:** press `Mod+K` for the command palette. Type a command name to run it, `@` to jump to a box, or `:` to switch views.
- **Work alongside an agent:** when an agent changes the file, the editor reloads it. If that conflicts with your unsaved edits, you can keep the version on disk, keep yours, or take the structure from disk and the positions from yours.

All gestures and shortcuts are in [`docs/guide/editing.md`](docs/guide/editing.md).

## What `check` finds

| Code | Problem |
|---|---|
| `W401` | A label is wider than its box, so the text is squeezed |
| `W402` | A line runs through another box |
| `W403` | Lines cross |
| `W404` | A line's label overlaps a box, another label or the title of a group |
| `W405` | A line has no label |
| `W406` | The diagram has more than 12 leaf boxes |
| `W407` | Two unrelated boxes overlap because of manually set positions |
| `W408` | A fixed row or column order forces lines around the groups in between, causing crossings |
| `W409` | A line runs through another line's label or the title of a group, so the text is hard to read |
| `W410` | Two lines run on top of each other, so you cannot tell which goes where |
| `W411` | Dark mode cannot convert a color, so the box or line keeps its light colors |
| `W412` | A label can be read as the label of another line |

Each diagnostic comes with a hint and a path to the relevant part of the document. Errors (`E`) and the remaining warnings are listed in [`AGENTS.md`](AGENTS.md).

## Documentation

| If you are | Read |
|---|---|
| Writing YAML by hand | [`docs/guide/yaml.md`](docs/guide/yaml.md) |
| Using the editor | [`docs/guide/editing.md`](docs/guide/editing.md) |
| Building an agent or script | [`AGENTS.md`](AGENTS.md) (editing contract), [`docs/guide/mcp.md`](docs/guide/mcp.md), [`schema/archflow.schema.json`](schema/archflow.schema.json) |
| Working on Archflow itself | [`docs/design/00-DESIGN.md`](docs/design/00-DESIGN.md), [`IMPLEMENTATION_STATUS.md`](IMPLEMENTATION_STATUS.md) |

## Development

Archflow is an npm workspaces monorepo. The engine (`core`, `io`, `layout`, `routing`, `scene`, and `export` under `packages/`) is tested without a browser. The editor is in `apps/studio`, the CLI in `packages/cli`, and the MCP server in `packages/mcp`. `packages/archflow` bundles the last two into the npm package.

```bash
npm run verify          # type check, unit tests, contract checks
npm run verify:build    # build the editor
npm run eval:corpus     # compare diagnostic counts for the example diagrams against the baseline
npm run verify:pack     # pack the npm package, install it elsewhere and run it (needs the network)
```

If you change the layout engine, run `npm run eval:corpus` to make sure crossings and overlaps have not increased. CI runs all four commands on Linux for every push to `main` and every pull request.

The pictures in this README are regenerated with `npm run docs:pictures`; on macOS, `npm run docs:pictures -- --check` tells whether the committed ones are still up to date.

## License

[MIT](LICENSE). The bundled AWS architecture icons and brand logos are covered by their own terms; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
