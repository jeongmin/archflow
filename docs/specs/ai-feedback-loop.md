---
tags:
  - project/archflow
  - category/spec
  - feature/ai-bridge
  - feature/ai-bridge/feedback-loop
created: 2026-12-06
updated: 2026-12-06
status: completed
type: spec
summary: "Adds archflow check (W4xx layout diagnostics), headless PNG, automatic label width, an MCP server (read/render/write/patch), global bin commands, the archflow skill and corpus regression so that an AI can check the diagrams it draws"
---

# Spec: AI feedback loop — let the AI see its own diagrams and fix them

> Design: [[05-ai-bridge]] §3·§6 · Editing contract: `AGENTS.md`

## What we are building

1. **`archflow check`**: runs validation, layout and **layout quality diagnostics (W4xx)** in one go, and saves a rendered image with `--png`.
2. **Headless PNG**: converts SVG to PNG without a browser (`@resvg/resvg-js`). `export --png` is added too.
3. **Automatic label width**: a leaf with no explicit size widens to fit its label (up to a cap).
4. **MCP server `@archflow/mcp`**: four tools, `diagram_read`·`diagram_render`·`diagram_write`·`diagram_patch`. The write tools change the file only if the change passes the position-preservation guard and validation.
5. **Surrounding cleanup**: a global `archflow` command, a global `archflow` skill, a corpus regression script and a prompt list.

## Goal

Today the AI writes a `.arch.yaml` and only checks the syntax with `validate`. **Visual defects** such as label overflow, a line running through a box or edge crossings **show up only when a person opens the diagram**. Once this spec is done, the AI runs the following loop without a person.

```
AI writes YAML ─▶ archflow check --json --png out.png ─▶ W4xx diagnostics + PNG image
      ▲                                                        │
      └──── fix based on the diagnostic hints and the image ◀──┘
```

### Success criteria

| # | Criterion | How it is judged |
|---|---|---|
| S1 | `archflow check <file> --json --png <out>` writes the diagnostics JSON to stdout and a PNG file to disk. It works without a browser or a dev server | CLI e2e tests + manual run |
| S2 | Korean labels appear in the PNG without tofu (□) | Manual: open the generated PNG with the Read tool and check |
| S3 | For each code in the "W4xx diagnostics table" below, a fixture that deliberately contains the defect produces that code, and a fixture without the defect does not | Unit tests |
| S4 | On a leaf with no `size`·`defaultSize`, the label `"Amazon Bedrock Runtime"` renders without compression (`textLength`) | Unit test (no `textLength` on that label in the SVG) |
| S5 | MCP `diagram_write`·`diagram_patch` reject input that changes existing `position`/`size` or creates new ones, and the file bytes stay the same | Unit tests |
| S6 | Deleting a node with MCP `diagram_patch` also deletes the edges and view references that point to the node and its descendants, and the result passes validation | Unit tests |
| S7 | Applying `diagram_patch`/`diagram_write` to a CRLF file keeps the result in CRLF (resolves #43) | Unit tests |
| S8 | `archflow check <relative path>` works from any directory | Manual run |
| S9 | `npm run eval:corpus -- <directories...>` prints a table of W4xx counts per file and marks files that differ from the baseline | Manual run |
| S10 | `npm run verify` passes | CI command |

### Non-goals

- Adding new ops for semantic patches. MCP exposes only the existing `DocPatchOp`.
- Improving the edge routing or layout algorithms themselves. W4xx **only reports**, it does not fix.
- Changing the studio UI (such as showing W4xx in the diagnostics panel). W4xx is computed only in the CLI and MCP.
- An evaluation harness that runs agents automatically and scores them. A person runs the prompt list.
- Adding `info` to `Severity`. W4xx are `warning` too.
- Implementing rendering for `badges`·`icons.inline` (covered by W309).

## Terminology

| Term | Meaning |
|---|---|
| **check** | The `archflow check` command. Runs in the order validate → resolve → layout → route → compile → lint |
| **lint** | The pure function `lintScene` that computes W4xx diagnostics from a Scene |
| **Visible node/edge** | One with `hidden === false` in the Scene |
| **Leaf box** | A visible node with `isContainer === false` or `collapsed === true` |
| **Position fields** | A node's `position`·`size`. An edge's `waypoints` are not included |
| **Position guard** | The step where an MCP write tool checks for changes to position fields before applying |

## Design

### Constants (this table is the only definition)

| Name | Value | Rationale |
|---|---|---|
| `AUTO_WIDTH_MAX` | 320 | 2x the default width of 160. Longer labels are compressed and reported with W401 |
| `NODE_PAD` | 10 (`packages/core/src/text.ts`) | The renderer's usable leaf width is `w - NODE_PAD*2`. Automatic width and W401 must use the same formula for S4 to hold |
| `LINT_RECT_INSET` | 2 | A line that grazes a box border is not counted as running through it |
| `LINT_MAX_LEAVES` | 12 | The "about seven boxes" of visuals.md, with some headroom |
| `LINT_MAX_LIST` | 10 | Maximum number of items listed in one diagnostic message |
| `PNG_SCALE` | 2 | Same as the default of export PNG (`packages/export/src/png.ts`) |

### 1. Move the label width estimate to core

- Move `estimateTextWidth(s, fontSize)`·`NODE_PAD`·`ICON_SIZE` to `packages/core/src/text.ts` (new) and export them from core's `index.ts`. export's `util.ts` re-exports the three. The estimate formula does not change (font weight is ignored), so the export snapshots do not change.

### 2. Automatic label width (core `resolve`)

**Rule**: if a node is a leaf and has no `size`, set the node's `effectiveStyle.defaultSize.w` to the following value.

```
need = max(estimateTextWidth(label, fontSize), estimateTextWidth(sublabel ?? "", fontSize - 2)) + NODE_PAD * 2
w    = clamp(ceil(need / 8) * 8, variantDefaultW, max(variantDefaultW, AUTO_WIDTH_MAX))
```

- `variantDefaultW` is the existing `defaultSize.w` set by the variant chain (default 160). **Automatic width only widens, never narrows.**
- Round up to a multiple of 8 to fit the grid. The height does not change.
- The card of a collapsed container follows the same rule (`scene/nodes.ts` reads `defaultSize`, so deciding it in resolve carries through).
- `fontSize` is `doc.theme.fontSize ?? DEFAULT_THEME.fontSize`.
- A node with a `position` is not widened: its neighbors are fixed too, and a wider box would cover them. When the editor pins a widened leaf, it writes the current width into the document as `size`, so the box keeps its width (`apps/studio/src/store/pinnedSize.ts`). While the size equals the automatic one, editing the label in the editor updates it. Going back to auto layout removes that `size` along with the position.

**Scenarios**

| Input | Result |
|---|---|
| `{id: a, label: API}` | w = 160 (the label is short, so the default stays) |
| `{id: b, label: Amazon Bedrock Runtime}` | w = a multiple of 8 greater than 160, no `textLength` on this label in the SVG |
| `{id: c, label: <80 Latin characters>}` | w = 320, `textLength` present in the SVG, check raises W401 |
| `{id: d, label: long label, size: {w: 120, h: 60}}` | w = 120 unchanged (the explicit size wins) |
| variant `wide: {defaultSize: {w: 240, h: 84}}` + short label | w = 240 (not narrowed) |

> [!warning] Existing diagrams change
> Leaves with long labels get wider, so the layout and export golden snapshots and the existing renders in `docs/work/diagrams/` change. Put the snapshot update in the same commit as this change, and check that the nodes in the changed snapshots **only got wider**.

### 3. Layout quality diagnostics `lintScene` (`packages/scene/src/lint.ts`)

```ts
export interface LintContext {
  /** Node id → JSON pointer path in the document. [] if none */
  nodePath(id: NodeId): (string | number)[];
  /** Original edge id → JSON pointer path in the document. [] if none */
  edgePath(id: EdgeId): (string | number)[];
  fontSize: number;
}
export function lintScene(scene: Scene, ctx: LintContext): Diagnostic[];
```

- It is a pure function. The same input gives the same array in the same order (sorted by code → path).
- It looks only at visible nodes and edges. Lifted and merged edges (`mergedCount > 1`) count as one. The path uses `sources[0]`.
- The check side builds the path calculators (`nodePath`·`edgePath`) from the document. Indexes refer to the arrays of the source text (the same convention as AGENTS.md §0).

#### W4xx diagnostics table

| Code | Condition | Target path | Example message | hint |
|---|---|---|---|---|
| `W401` | The estimated width of a label (or sublabel) on a leaf box without a header exceeds `rect.w - NODE_PAD*2` (that is, `text()` in svg.ts adds `textLength`) | Node | `Label "…" is 37% wider than its box, so the text is squeezed` | `Shorten the label or use a variant with a larger defaultSize` |
| `W402` | A segment of an edge polyline passes inside a leaf box (the rectangle shrunk by `LINT_RECT_INSET`). The edge's own from/to and their ancestors are excluded | Edge | `Edge api -> db runs through node cache` | `Set fromSide/toSide, or change the node order or grouping` |
| `W403` | Segments of two different edges cross at a point that is not an endpoint. Raised once for the whole document | `["edges"]` | `4 edge crossings: a -> b × c -> d, …` (at most `LINT_MAX_LIST` pairs) | `Put the endpoints of the crossing edges in the same container (reordering top-level nodes usually has no effect because the layers stay the same)` |
| `W404` | An edge label box (the same formula as the background rectangle drawn by svg.ts) overlaps a leaf box or another edge label box | Edge | `Edge label "…" overlaps node db` | `Shorten the label or increase layerSpacing` |
| `W405` | An edge has no label | Edge | `Edge a -> b has no label` | `Say what flows along it with a \| label` |
| `W406` | The number of leaf boxes exceeds `LINT_MAX_LEAVES` | `["nodes"]` | `17 leaf boxes are too many for one diagram` | `Group them into containers or split the diagram with views` |
| `W407` | The rectangles of two nodes that are not ancestor and descendant overlap (caused by manual positions) | The later node | `Node b overlaps node a` | `Reposition it in the editor (coordinates belong to people, not agents)` |
| `W408` | In a container whose `layout.mode` is row/column, edges lifted to siblings skip over other siblings (array positions differ by 2 or more) and those edges account for `LINT_FIXED_ORDER_MIN_CROSSINGS` (2) or more crossings. Needs the model, so it is raised only when `LintContext.model` is present | That container's `layout` | `The row order of flow makes 4 edges skip over siblings: server ↔ ext ×4 (skips data)` | If some order has 0 skipping edges, that order (the one with the fewest edges running against the flow); otherwise, for row, remove `mode`, and for column, raise no warning (for vertical diagrams that stack steps, removing mode made them harder to read even though crossings went down: 3 measured cases). Both add "(leave it as is if the order stands for tiers or steps)" |

- Segment crossing and run-through checks assume axis-aligned orthogonal polylines, but must also work correctly for diagonal segments using the general segment intersection formula.
- Add W4xx to the diagnostic code table in AGENTS.md §6 and to `schema/archflow.schema.json` (if it has a list of codes).

### 4. Headless PNG (`packages/cli/src/png.ts`)

```ts
export async function svgToPng(svg: string, opts?: { scale?: number; background?: string }): Promise<Uint8Array>;
```

- Add `@resvg/resvg-js` as a dependency of the cli package only. Do not put it in the export package (keeps the bundle budget and browser compatibility of 06-export).
- `fitTo: {mode: "zoom", value: scale}`, `font: {loadSystemFonts: true, defaultFontFamily: <a system font with Hangul>}`. If resvg finds nothing from the theme font stack (`Inter, Pretendard, …, "Apple SD Gothic Neo", sans-serif`), it falls back to the default font, so the default font is `Apple SD Gothic Neo` on macOS and `Noto Sans CJK KR` elsewhere.
- The default `background` is the theme background. A transparent PNG is hard for an AI to read.

### 5. CLI

| Command | Behavior | exit |
|---|---|---|
| `archflow check <file> [--json] [--strict] [--view id] [--png out.png]` | If validate has errors, prints only those diagnostics and stops. Otherwise renders, then prints the `lintScene` results merged with the validate warnings. With `--png`, writes the PNG and prints its path to stderr | Same rules as validate (0/1/2). With `--strict`, W4xx fail too |
| `archflow export … --png out.png` | Adds PNG output to the existing `--svg`·`--html` | Same as before |

- Export `runCheck(source, opts): Promise<CheckResult>` from `packages/cli/src/index.ts` as a programmatic API. MCP uses it.

```ts
export interface CheckResult {
  diagnostics: Diagnostic[];   // validate + W4xx, sorted
  exitCode: 0 | 1 | 2;
  scene?: Scene;
  svg?: string;
  stats?: { nodes: number; leaves: number; edges: number; bounds: Rect };
}
```

### 6. MCP server (`packages/mcp`)

A stdio server using `@modelcontextprotocol/sdk`. The file is the source of truth, so it does not talk to the app (the studio picks up changes by watching the file).

**Common rules**

- `file` must be an absolute path ending in `.arch.yaml`. Otherwise it is rejected.
- The server `instructions` include AGENTS.md §1 (no positions) and a summary of the editing loop. The schema (`schema/archflow.schema.json`) and `docs/guide/yaml.md` are exposed as resources.
- Write tools are transactional. If the applied result produces a validation error or trips the position guard, they **do not change the file** and return the diagnostics.
- Write tools read the original file's EOL with `readEolInfo`, process it internally as LF, and write it back after restoring with `restoreEol`. A mixed-EOL file is unified to its dominant EOL, and the result says so.

**Tools**

| Tool | Input | Output |
|---|---|---|
| `diagram_read` | `{file, format?: "outline" \| "yaml" \| "normalized"}` default `outline` | outline: the node tree (id, label, variant, children), the list of edge strings, and the names of kinds, variants and views. Positions appear only as a "manually placed" mark |
| `diagram_render` | `{file, view?, image?: boolean}` default `image: true` | Text content: the `CheckResult` diagnostics and stats JSON. Image content: PNG (base64, `image/png`) |
| `diagram_write` | `{file, yaml, create?: boolean}` | Whether it was applied, diagnostics, list of position guard violations. Without `create` a missing file is rejected; with `create` an existing file is rejected |
| `diagram_patch` | `{file, ops: DocPatchOp[]}` | Whether it was applied, diagnostics, list of ops actually applied (including expanded cascades) |

**Position guard** (shared by write and patch, `packages/mcp/src/guard.ts`)

The old and new documents are matched by node id and compared.

| Case | Verdict |
|---|---|
| A node present in both has a `position`/`size` that differs under deep comparison | Rejected. Allowed, however, if its parent changed and the new side **has no** `position` (AGENTS.md §3 "hierarchy changes") |
| A `position`/`size` that did not exist before has appeared (including on new nodes) | Rejected |
| A node disappeared | Allowed (its position disappears with it) |
| A comment line in the old source text is missing from the new source text | Not rejected; recorded as a warning in the result (deleting a node can legitimately remove it) |

**Op expansion in `diagram_patch`**

- If `node.set`/`node.add` tries to write `position`·`size`, it is rejected before the guard.
- If `node.move` changes the parent, a `node.set` op that removes the node's `position` is appended.
- `node.remove` **always cascades** (decision #54): an `edge.remove` is prepended for every edge that references the node or its descendants, and a `view.upsert` that removes those ids from the views' `match.nodes`·`collapse`·`expand` is appended. Reason: without the cascade the result is always rejected with E201/E205, so a flag would be pointless.
- The expanded list of ops is passed to `applyOpsToSourceReported`. io applies them to the text, and MCP does no string manipulation.

> [!note] Design Decision — close #43 at the consumer boundary
> Backlog #43 had noted a proposal to add EOL wrapping at the entry and exit of `applyOpsToSource`, but that would break byte identity for mixed-EOL input and widen the healing exception of #32 to every patch. This spec puts the wrapping **on the MCP (disk consumer) side**. It is the same structure as the studio's `editorStore` folding to LF at the disk boundary (#32 "LF only inside the app"), so io keeps receiving only LF. Backlog #43 is closed on this basis.

### 7. Global commands

- `bin/archflow`·`bin/archflow-mcp` (shell scripts, executable). They derive the repository location from the script's own real path (following symlinks) and run each entry point with `node_modules/.bin/tsx`. They do not change the caller's working directory.
- Create the symlink `~/.local/bin/archflow` → `bin/archflow`.
- Register MCP in Claude Code's user scope under the name `archflow` (`claude mcp add --scope user archflow -- <repo>/bin/archflow-mcp`). Put a Claude desktop configuration example in `docs/guide/mcp.md`.

### 8. Corpus regression and prompt list

- `tooling/eval-corpus.mjs`: runs `runCheck` on every `*.arch.yaml` in the directories given as arguments (default `examples/`·`fixtures/`) and prints a `file · E · W3xx · W401 … W407` table. It compares against `evals/corpus-baseline.json` and marks cells whose counts went up. `--update` writes the baseline. The baseline is keyed by file basename.
- Real work diagrams outside the repository are **not copied into the repository**. Pass their paths as arguments to run them.
- Add the `npm run eval:corpus` script to the root `package.json`.
- `evals/prompts.md`: 8 fixed prompts for an AI to draw from scratch, and the items to record for each result (whether validate passed on the first try, W4xx count, number of revisions, human score 1–5).

### 9. Skill and documentation

- Global skill `~/.claude/skills/archflow/SKILL.md`: when to use it, a starter skeleton, the check loop, pitfalls, and the difference between having MCP and not. Trim `references/visuals.md` §3 of the writing skill to point to this skill.
- Change the editing loop in `AGENTS.md` §0 to `check --json --png` and add W4xx to §6.
- Update the CLI section of `README.md`, `docs/guide/mcp.md` (new), `docs/backlog.md` (close #43 and #54, update the MCP row) and `IMPLEMENTATION_STATUS.md`.

## Implementation Steps

Subagents do the implementation. File ownership is split so that two tracks never edit the same file at the same time.

- [x] **Step 0 (main)**: move `estimateTextWidth`·`NODE_PAD`·`ICON_SIZE` (§1)
  - Files: `packages/core/src/text.ts`, `packages/core/src/index.ts`, `packages/export/src/util.ts`, `packages/export/src/svg.ts`
  - Verification: `npm run verify` passes, export snapshots unchanged
- [x] **Step 1a — track A (automatic width)**: §2
  - Files: `packages/core/src/resolve.ts` (+ tests), golden snapshots
  - Verification: S4, the 5 rows of the scenario table as tests
- [x] **Step 1b — track B (lint)**: §3
  - Files: `packages/scene/src/lint.ts`, `lint.test.ts`, `packages/scene/src/index.ts`
  - Verification: S3
- [x] **Step 1c — track C (PNG)**: §4
  - Files: `packages/cli/src/png.ts` (+ tests), `packages/cli/package.json`, `package-lock.json`
  - Verification: S2
- [x] **Step 2 (main)**: CLI `check`·`export --png`·`runCheck` (§5), path calculators
  - Files: `packages/cli/src/cli.ts`, `index.ts`, `render.ts`, `cli.test.ts`
  - Verification: S1
- [x] **Step 3a — track D (MCP)**: §6
  - Files: `packages/mcp/**`, `package-lock.json`
  - Verification: S5·S6·S7
- [x] **Step 3b — track E (bin, corpus)**: §7·§8
  - Files: `bin/**`, `tooling/eval-corpus.mjs`, `evals/**`, root `package.json`
  - Verification: S8·S9
- [x] **Step 4 (main)**: §9 docs and skill, MCP registration, `npm run verify`
  - Verification: S10
- [x] **Step 5 (main)**: `/code-review` → `/simplify`

## Impact Scope

### Modified
- `packages/core/src/{resolve,index}.ts` — automatic width, exposes the text estimate
- `packages/export/src/{util,svg}.ts` — take the estimate and padding from core
- `packages/scene/src/index.ts` — exposes `lintScene`
- `packages/cli/src/{cli,index,render}.ts`, `packages/cli/package.json` — check and PNG
- Root `package.json`, `package-lock.json`, `AGENTS.md`, `README.md`, `docs/backlog.md`, `IMPLEMENTATION_STATUS.md`
- `~/.claude/skills/writing/references/visuals.md` — delegates §3 to the archflow skill

### Added
- `packages/core/src/text.ts`, `packages/scene/src/lint.ts`, `packages/cli/src/png.ts`
- The whole `packages/mcp/` package
- `bin/archflow`, `bin/archflow-mcp`, `tooling/eval-corpus.mjs`, `evals/prompts.md`, `evals/corpus-baseline.json`
- `docs/guide/mcp.md`, `~/.claude/skills/archflow/SKILL.md`

## Verification Methods

### Automated Tests
- [x] The 5 automatic width scenarios (§2 table)
- [x] Positive and negative fixtures for each of W401–W407
- [x] `lintScene` determinism: the same input 2 times → the same array
- [x] `svgToPng`: PNG signature bytes, size = bounds × scale
- [x] `runCheck`: lint does not run on a validate error, `--strict` exit code
- [x] The four cases of the position guard table
- [x] patch: `node.remove` cascade, position removed when `node.move` changes the parent, position-writing ops rejected
- [x] CRLF round trip (write and patch)

### Manual Verification
- [x] Run `archflow check --png` on `examples/platform.arch.yaml`, open the PNG and check that Korean text, icons and edges are visible
- [x] Check the table for 11 real work diagrams with `npm run eval:corpus -- <folder of diagrams outside the repository>`
- [x] Check that MCP `diagram_render` returns an image in Claude Code

## Design Decisions

### Chosen Approach

- **lint computes from the Scene.** The Scene is the only layer where positions are final, and the export SVG is drawn from the Scene too, so "what the diagnostics saw" and "the picture" never diverge. It is not put in validate (synchronous, before layout) because layout is asynchronous and heavy.
- **Automatic width is decided in resolve.** layout, scene and export all read `effectiveStyle.defaultSize`, so deciding it in one place makes all three layers use the same value.
- **PNG is a cli-only dependency.** resvg is a native module, so putting it in the browser-facing export package would break the studio build.
- **MCP has both `diagram_write` (full text) and `diagram_patch` (ops).** Large structural changes are easier as full YAML, and edits that need reference cleanup, such as deleting one node, are safer as ops. Both go through the same position guard.

### Alternatives Considered

- **Open a bridge port in the studio (browser) and take a screenshot**: the tool dies when the app is off (already rejected in 05-ai-bridge §6.2).
- **Capture the standalone HTML with Playwright**: needs a browser install and is slow. resvg needs only a one-time native install.
- **Only warn about label overflow**: the user chose automatic width. With warnings only, the AI would have to create a variant every time.
- **Add `info` to `Severity`**: that would change the studio, schema and formatter too. W405 and W406 stay warnings, and the AI runs check without `--strict`.

## Open questions

None. If a decision becomes necessary during implementation, write it in this section.

## Related Documents

- [[05-ai-bridge]] — original CLI and MCP design
- [[06-export]] — SVG/PNG rendering contract, determinism
- [[backlog]] — #43 (EOL), #54 (delete cascade)
- [[IMPLEMENTATION_STATUS]]
