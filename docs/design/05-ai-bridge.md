# archflow: AI/text authoring bridge, detailed design

> Goal: a pipeline where **quality diagrams are guaranteed even if a coding agent only edits the YAML file**.
> Scope: schema conventions, watching and hot reload, validation CLI, authoring contract document, determinism and merge rules, Phase 2 MCP, edge DSL.
> No implementation: the contract (types, error codes, state machines, file boundaries) is spelled out so that another agent can implement it from this document alone.

---

## 0. Overall architecture and package boundaries (basis for splitting parallel work)

Core principle: **make the whole "text → picture" pipeline a core of pure functions with no DOM, and make the app, CLI and MCP shells around that core**. This way (a) CLI validation results and app render results can never diverge, (b) several agents work in parallel per package without conflicts, and (c) snapshot testing is easy.

```
                ┌──────────────────────────────────────────────┐
 YAML text ────▶│  @archflow/core (pure, no DOM/React)          │──▶ LayoutedDoc (JSON with fixed coords)
                │  parse → desugar → validate → normalize      │
                │        → layout(ELK) → LayoutedDoc           │
                └──────────────────────────────────────────────┘
                     ▲               ▲                ▲
        ┌────────────┘        ┌──────┘         ┌──────┘
  @archflow/cli         @archflow/app      @archflow/mcp (Phase 2)
  (validate/fmt)        (React+RF render,  (stdio server,
                         watch/save/edit)   read/patch/validate)
```

| Package | Responsibility | Depends on | Parallel work ownership |
|---|---|---|---|
| `@archflow/schema` | JSON Schema file, TS types (`Doc`, `NodeDef`, `EdgeDef`…), edge DSL grammar definition | none | Agent A (contract owner, settles first) |
| `@archflow/core` | `parse` (yaml→CST+AST), `desugar` (DSL→object), `validate` (error list), `normalize` (inject defaults), `layout` (ELK call and merge rules), `patch` (document editing, including writing coordinates back) | schema, `yaml`, `elkjs` | Agents B and C (validate and layout are in different files, so they can be parallel) |
| `@archflow/cli` | `archflow validate / fmt / layout` | core | Agent D |
| `@archflow/app` | watching/hot reload, RF mapping, error overlay, alignment tools, saving | core | Agents E and F |
| `@archflow/mcp` | Phase 2 MCP server | core | Phase 2 |

**Three contract files are the whole interface**: ① the JSON Schema (`schema/archflow.schema.json`), ② the public function signatures of `core` (§0.1 below), ③ the error code table (§3.2). Agree on these three first and everything else is parallel.

### 0.1 core public API (implementation contract)

```ts
// @archflow/core: all pure functions. No file I/O (text in / objects out).
export function parseDoc(text: string, fileName?: string): ParseResult;
// ParseResult = { ok: true, doc: RawDoc, cst: yaml.Document } | { ok: false, errors: Diagnostic[] }
// why the cst is kept: line/column mapping + comment-preserving write-back (§5.3)

export function validateDoc(doc: RawDoc, cst?: yaml.Document): Diagnostic[];
// errors and warnings mixed, always in deterministic order sorted by (file, line, col, path)

export function normalizeDoc(doc: RawDoc): NormalDoc;
// inject defaults, desugar the DSL, build the id→node index. Call only after validate passes

export async function layoutDoc(doc: NormalDoc, opts?: LayoutOptions): Promise<LayoutedDoc>;
// includes the ELK call (async). Determinism rules are in §5. LayoutedDoc = absolute coords fixed for all nodes

export function applyPositions(cst: yaml.Document, positions: Record<string, XY>): string;
// when the UI writes coordinates back to YAML: keeps comments, key order and formatting (§5.3)

export interface Diagnostic {
  code: string;           // "AF1002"
  severity: "error" | "warning";
  message: string;        // one sentence for both people and agents
  file?: string; line?: number; col?: number;
  path: string;           // JSON Pointer: "/edges/3/from"
  hint?: string;          // suggested fix: 'did you mean "auth_portal"?'
}
```

---

## 1. Authoring-friendly YAML conventions

### 1.1 Design policy

The failure modes of agent authoring are well known: **making up coordinates, ID typos, inventing fields that do not exist, overturning the structure**. The conventions are designed to block these four at the source.

1. **Coordinates are always optional**: an agent never has to write coordinates (not writing them is recommended). Missing coordinates are filled by the container `layout` or by ELK.
2. **Nesting is an inline tree**: nodes are written directly inside `children:`. The `parent:` back-reference style is not adopted. *Rationale*: with a tree structure circular nesting is syntactically impossible, and an agent can see in the file "where this node belongs". *Trade-off*: moving a node means cutting and moving its block → larger diffs. Acceptable (moves are rare).
3. **Globally unique IDs + flat references**: edges refer to a single id, not a `parent.child` path. Path references cause the accident where every edge breaks during a refactor (moving a node).
4. **Every enumerated value is extensible within the document but must be declared**: using a kind on an edge that is not in the `kinds:` registry is an error. This is how the validator catches an agent "inventing fields or values".

### 1.2 Schema (v1)

```yaml
# arch.yaml: the archflow source of truth. Comments are free to use (and preserved).
archflow: 1                       # (required) schema version. Integer.
meta:
  title: "platform operations network AS-IS"
  direction: RIGHT                # global ELK direction: RIGHT|DOWN (default RIGHT)

kinds:                            # edge kind registry (color/dash from a preset or custom)
  access: { label: "User access", color: "#0d9488" }
  auth:   { label: "Session auth", color: "#c0392b", dash: "6 5" }
  data:   { label: "DB connection",  preset: blue }      # preset palette so you need not pick colors
  call:   { label: "Caption call", preset: purple }
  cicd:   { label: "CI/CD",   preset: green }

nodes:
  - id: user                      # (required) ^[a-z][a-z0-9_]*$ , globally unique
    label: User                   # (required) display name
    icon: user                    # icon key (registry lookup) or path. Optional
    variant: ext                  # style preset. Optional (default: default)

  - id: ec2_ai3
    label: App server (EC2)
    variant: zone
    layout: { mode: column, gap: 24, padding: 28 }   # children auto-placed → no coordinates needed
    children:
      - id: nginx
        label: nginx
        sub: Reverse proxy
        icon: nginx
      - id: svcs
        label: Services (with SSO session auth)
        variant: band
        layout: { mode: row, gap: 16 }               # 7 services side by side, order = array order
        children:
          - { id: project_w, label: series, icon: docker }
          - { id: channels,  label: channels,  icon: docker }
          # ...
      - id: auth_portal
        label: signin
        sub: Auth IdP · session verification
        endpoint: /auth/session

  - id: encoder-host
    label: encoder-1 (EC2)
    variant: zone
    position: { x: 470, y: 820 }   # coordinates set by the UI. ELK leaves them alone if present (§5)
    children:
      - { id: encoder, label: encoder, sub: "Encoder (FFmpeg)", icon: docker }

edges:
  - user -> waf: access                    # DSL shorthand (§7): the recommended default form
  - waf -> auth_portal: access
  - { from: nginx, to: svcs, kind: proxy }    # object form: when extra fields are needed
  - svcs -> apigw: call #caption              # #tag
  - gitlab -> runner: cicd | image build      # after | = edge label

views:
  - { id: all, label: All }
  - { id: caption, label: Caption path, tags: [caption] }
  - { id: auth, label: Auth, kinds: [auth] }
```

### 1.3 Node field specification

| Field | Type | Required | Meaning in coordinate-free authoring |
|---|---|---|---|
| `id` | string `^[a-z][a-z0-9_]*$` | ✅ | Globally unique. Reference key for edges and groups |
| `label` | string | ✅ | Leaf card title / container header |
| `sub`, `endpoint`, `badges` | string / string[] | — | Additional display information |
| `icon` | string | — | Icon registry key (`nginx`, `aws/rds`). Unregistered key = warning + default icon |
| `variant` | string | — | Style preset (`zone`, `band`, `ext`…). Unregistered = warning |
| `layout` | `{mode, gap?, padding?, align?, justify?, cols?}` | — | With `mode: row\|column\|grid`, child coordinates are unnecessary and ignored. With `mode: free` or omitted, children use `position` or ELK |
| `children` | Node[] | — | Inline nesting. Container size is automatic from the children bbox |
| `position` | `{x, y}` (parent-relative) | — | **Agents do not write it.** Only for persisting UI placement results (§5) |
| `size` | `{w, h}` | — | Leaf default preset size. Containers are always auto |

**The minimum fields an agent must supply are just two: `id` + `label`.** Everything else has a default: "write little and still get something plausible" is half of the quality guarantee.

### 1.4 Common mistakes and defenses (promoted to validation rules)

| Mistake | Defense | Code (§3.2) |
|---|---|---|
| Duplicate ID (copy-paste without changing the id) | Error + show **the lines of both locations** | AF1001 |
| Edge refers to a missing node (typo) | Error + `did you mean` from candidates within Levenshtein distance ≤2 | AF1002 |
| Circular nesting | Syntactically impossible with an inline tree. But putting the same node object in two places via YAML anchor/alias is caught as a duplicate ID (AF1001). Using an alias at all is warned about | AF1101 |
| Reference to an unregistered kind/variant/icon/view | kind is an error (color and legend membership unknown), variant/icon are warning+fallback | AF1003/AF12xx |
| `position` on a child of a row/grid container | warning "ignored: array order is placement order" | AF1201 |
| Edge to itself or between ancestor and descendant | error (self), warning (containment edge, usually a mistake) | AF1004/AF1202 |
| Field typos such as `positon`, `lable` | JSON Schema `additionalProperties: false` + similar field suggestion | AF1005 |
| Only some nodes in a free container have position | Works normally (§5 merge), but the state is reported as info | AF1301 |

---

## 2. File watching / hot reload pipeline

Because the runtime form is "static SPA + File System Access API", **there are two watch paths**. Both ultimately converge on a single in-app event, `docSourceChanged(text)`, and share the rest of the pipeline (parse → validate → apply).

### 2.1 Path A: dev mode (vite plugin)

The main path for app developers, power users and agent collaboration. A custom plugin `archflowHotDoc()` in `vite.config.ts`:

```ts
// design sketch: implementation contract
function archflowHotDoc(opts: { docs: string[] /* glob */ }): Plugin {
  // 1) configureServer: watch the docs glob with chokidar (vite's built-in watcher can be reused)
  // 2) on change: fs.readFile → server.ws.send({ type: 'custom',
  //      event: 'archflow:doc-update', data: { file, text, mtime } })
  // 3) do not trigger an HMR full reload: keep the YAML outside the module graph and
  //    have the app receive it only via import.meta.hot.on('archflow:doc-update', ...)
}
```

- Why the YAML is not imported with `?raw`: vite HMR could swap the module → spread to remounting the React tree, and the RF viewport (zoom/pan) state would jump. With a custom event **only the data is replaced while zoom and selection are kept**.
- Initial load: served by a `GET /__archflow/doc?file=...` middleware.

### 2.2 Path B: static SPA (File System Access API)

Browser limitation: `FileSystemFileHandle` has no change event. Responses:

1. **Default: mtime polling.** `handle.getFile()` returns a fresh `File` on every call, so comparing `file.lastModified` is cheap. Interval **700ms** (a compromise between perceived immediacy and CPU; configurable 300–2000ms).
2. **Progressive improvement: `FileSystemObserver`** (Chromium 129+, not yet a standard). Feature-detect with `if ('FileSystemObserver' in self)` and use it instead of polling when present. Abstract the interface as `DocWatcher` so the two implementations can be swapped:

```ts
interface DocWatcher {              // app-internal contract, shared by paths A/B/observer
  start(onChange: (text: string, source: FileRef) => void): void;
  stop(): void;
}
```

3. If the mtime changed, read the text and **compare a content hash (xxhash/FNV)**: a mere touch is ignored.
4. Permissions: when reusing a handle after a page reload, use the `queryPermission`/`requestPermission` flow + persist the handle in IndexedDB (a button to restore once through a user gesture).

### 2.3 Common pipeline: debounce and state machine

Saves by editors and agents may not be atomic (partial writes, temp file rename). A state machine guards against that:

```
          text received
IDLE ──────────────▶ DEBOUNCING (250ms, reset on every new text)
                          │ timer expires
                          ▼
                      PARSING ── parse fail ──▶ SOFT-ERROR (600ms grace)
                          │                        │ received again within grace → DEBOUNCING
                          │ parse ok               │ grace expires → show ERROR-OVERLAY
                          ▼                        │   (the last-good render stays)
                     VALIDATING ── errors ──▶ ERROR-OVERLAY (immediately, no grace)
                          │ ok (warnings allowed)
                          ▼
                   LAYOUT → APPLY (swap RF data, keep viewport) → IDLE
```

- **250ms debounce**: prevents rendering intermediate states while an agent makes several Edits in a row.
- **600ms SOFT-ERROR grace**: prevents momentary YAML syntax errors from partial writes from flickering in the overlay. Only syntax errors get the grace period. Validation errors (schema/reference) mean "a finished file is wrong", so they are shown immediately.
- **Keep last-good**: when parsing or validation fails, the canvas keeps rendering the last good `LayoutedDoc`. It never drops to a blank screen.

### 2.4 Error overlay UX

- A banner fixed at the bottom over the canvas (not a modal covering the canvas ❌: it sits on top of a dimmed last-good).
- Content: `arch.yaml:37:9  AF1002  edge references unknown node "auth_potal" — did you mean "auth_portal"?`, **the same format as the CLI** (§3.3). Matching the string a person sees with the string an agent sees supports the workflow of "copy the on-screen error as is and hand it to the agent".
- Multiple errors are a scrolling list (at most 20 shown + "n more"). Clicking one highlights the node if it exists on the canvas.
- Cleared automatically on the next good parse. The banner shows the time of last-good ("showing the state from 2 minutes ago").

---

## 3. `archflow validate`: an agent-friendly validation CLI

### 3.1 Command design

```
archflow validate <file...> [--format human|compact|json] [--strict] [--rule +AF1301,-AF1201]
archflow fmt <file...> [--check]        # standard format (2-space indent, normalized key order). Keeps comments
archflow layout <file> [--write]        # precompute ELK coordinates (--write merges them into the YAML, §5)
```

- Implementation: a single Node binary (`npx archflow` / a devDependency of the repo). **It calls `parseDoc→validateDoc` of `@archflow/core` directly**, so its verdict cannot differ from the app's.
- Exit codes: `0` pass / `1` errors exist / `2` warnings exist under `--strict` / `3` file access failure. They are the branch criteria for agent loops.

### 3.2 Error code scheme

| Range | Category | Examples |
|---|---|---|
| AF0xx | File/YAML syntax | AF001 YAML_SYNTAX, AF002 UNSUPPORTED_VERSION |
| AF10xx | Structural errors (always error) | AF1001 DUPLICATE_ID, AF1002 UNKNOWN_REF, AF1003 UNKNOWN_KIND, AF1004 SELF_EDGE, AF1005 UNKNOWN_FIELD |
| AF11xx | Nesting/graph | AF1101 YAML_ALIAS_NODE, AF1102 EMPTY_CONTAINER |
| AF12xx | Layout warnings | AF1201 POSITION_IGNORED_IN_AUTO, AF1202 EDGE_TO_ANCESTOR, AF1203 OVERLAP_IN_FREE |
| AF13xx | info/hints | AF1301 PARTIAL_PINNING |

Codes are an **immutable contract** (documents, tests and agent prompts refer to them). Message wording may change, codes stay.

### 3.3 Output format: easy to fix in a loop

**`--format compact`** (the recommended default for agents): 1 error = 1 line, `file:line:col code message — hint`

```
arch.yaml:37:9 AF1002 error: edge "/edges/3/from" references unknown node "auth_potal" — did you mean "auth_portal"?
arch.yaml:12:3 AF1001 error: duplicate id "nginx" (first defined at arch.yaml:8:3)
arch.yaml:52:5 AF1201 warning: position on "channels" ignored — parent "svcs" uses layout.mode=row
✖ 2 errors, 1 warning
```

**`--format json`**: `{"ok":false,"errors":[Diagnostic...],"summary":{...}}`, with the Diagnostic schema of §0.1 as is. Parsing rule: only JSON on stdout, logs on stderr.

Agent-friendly principles:
1. **Deterministic order**: sorted by (file, line, col, code). Same input = same output, diffable.
2. **Everything at once**: do not stop at the first error (except syntax errors). Minimizes loop iterations.
3. **Include path (JSON Pointer)**: even if line numbers have drifted (the agent just edited), the location can be found again by structure.
4. **A hint is an actionable sentence**: not "this is wrong" but "change it to this". For an unregistered kind, list the valid kinds in the hint.
5. Getting line/column: the CST `range` of the `yaml` (eemeli) package + LineCounter. Errors inside a desugared DSL string are converted as the string's start column + the DSL parser's local offset (§7).

---

## 4. Draft repository contract document (inserted into the diagram repository's `AGENTS.md` / `CLAUDE.md`)

The block below is provided as is. v1 scope includes `archflow init` generating this document in the repository (the tool distributes the contract document, which prevents document drift).

````markdown
## archflow diagram editing guide (required reading for agents)

> [!warning] The draft that was here **has moved to the source of truth**: [`AGENTS.md`](../../AGENTS.md)
> The draft disagreed with the implementation in six places (measured, 2026-08-06): the top-level key is not `archflow: 1` but
> **`version: 1`** · ids are not snake case but **`^[a-z][a-z0-9_-]{0,63}$`** · the edge shorthand
> **requires quotes** (`- "a -> b : kind"`: without them YAML reads `:` as a mapping and `#tag` is cut off
> as a comment) · `kinds` has no `preset` field · diagnostic codes are not `AF1005` but **`E102`/`W102`** ·
> the CLI flags are not `--format compact` but **`--json` / `--strict`**.
>
> For the contract document that goes into a diagram repository, copy `AGENTS.md` as it is. That file holds only
> values measured from the code, and the diagnostic code table is maintained together with §8.3 of `01-schema.md`.

---

## 5. Guaranteeing determinism: same text, same picture

### 5.1 Three determinism principles

| Principle | Rule | Rationale |
|---|---|---|
| **Input order = placement order** | The node/edge order of the ELK input graph is the YAML array order as is. row/column/grid also follow array order | ELK layered has tie-breaks that depend on input order; fixing the order makes it deterministic |
| **Fixed options** | Hard-code the ELK option set as constants in code and tag it with a version: `elk.algorithm=layered`, `elk.direction=meta.direction`, `crossingMinimization.semiInteractive=true`, `nodePlacement.strategy=BRANDES_KOEPF`, fixed `spacing.*` values, `considerModelOrder.strategy=NODES_AND_EDGES` | Removes the risk of option defaults changing with the elkjs version |
| **Pinned engine version** | Pin `elkjs` to an exact version (`"elkjs": "0.x.y"` without a caret) + record `LayoutedDoc.layoutFingerprint = hash(elk version+options+schema version)` | If render results change, the fingerprint identifies the cause |

Random-seed style options (`randomSeed`) are not used by layered, but are fixed to `1` defensively.

### 5.2 Coordinate merge rules: "coordinates set by the UI" × "structural edits by the agent"

Core scenario: a person arranges things nicely in the UI (`position` is persisted in the YAML) → an agent adds 3 nodes → the existing arrangement must not collapse on reload.

**Rules (in priority order):**

1. **A node with `position` is pinned.** No auto placement moves it.
2. **Children of a row/column/grid container** are always placed by the container (position ignored, AF1201 warning). A new child slots naturally into its array-order position: **inside an auto-layout container there is no merge problem at all.** This is the real reason the agent guide recommends layout containers.
3. **Nodes without coordinates in a free scope (the top-level canvas, `mode: free` containers)**:
   - All nodes in the scope lack coordinates → one pure ELK run (fully deterministic).
   - Only some have coordinates (partial pinning) → **ELK semi-interactive mode**: give pinned nodes the `org.eclipse.elk.position` hint + `crossingMinimization.semiInteractive=true`, `cycleBreaking.strategy=INTERACTIVE`, `layering.strategy=INTERACTIVE_LAYERING` (layers are estimated from the pinned coordinates). In the result, **the coordinates of pinned nodes are forcibly overwritten with the original values rather than ELK's output**, because ELK only "respects" hints and may push them. Only the new nodes settle into empty spots.
   - If ELK places a new node overlapping a pinned node under partial pinning, finish with post-processing (simple AABB overlap removal: push directionally to the nearest non-overlapping position).
4. **Coordinates of a deleted node** disappear together with the node block (this is why there is no separate coordinate store and only the node's inline `position` is used: orphan coordinates cannot exist).

| Situation | Behavior |
|---|---|
| No node has coordinates (pure agent authoring) | Full ELK placement: a finished picture from text alone |
| Every node pinned (a person placed everything) | ELK does not run, coordinates used as is |
| Mixed | Pinned nodes stay + only new nodes get semi-interactive placement |
| An agent changes the children structure of a pinned node | The container is auto-sized, so only the bbox is recomputed and the anchor (position) is kept |

### 5.3 Writing coordinates back (UI → YAML): keeping comments and formatting

- Dragging a node in the UI inserts or updates only the `position` key with a **CST-level partial edit**. It must be a CST edit, not regeneration by serialization (`dump`), to keep comments, key order and quoting style.
  - **The diff is not "one line"** (corrected after backlog #81): the **first** drag at an auto-placed level also records where the siblings are now (bake). Otherwise a single coordinate changes the ELK input and everything else gets rearranged (measured: a 20px drag → 11 siblings, up to 902px). The measured diff is **4 to 5 lines on the first drag and 1 line afterwards**. A banner reports how many were pinned, and a single `Mod+Z` reverts everything.
  - The text path (agent file edits and the source panel) **does not use absolute coordinates**: an auto-placed document stays auto-placed.
- **No automatic write-back.** Coordinates computed by ELK are not baked into the file on every reload, because the pure text workflow must stay "without coordinates" for agent diffs to be clean. Write-back happens only on an explicit user action (the save button, a node's "pin" action, `archflow layout --write`).
- Coordinate values snap to integers (1px grid), removing diff noise from float tails.

### 5.4 Concurrent edit conflicts

When the app is about to save and the file mtime/hash differs from what the app last read (an agent edited in between), do not overwrite; show a "The file on disk has changed: Load the version on disk / Merge positions only" dialog. "Merge positions only" = re-parse the latest disk version and reapply `applyPositions` to that CST (structure follows disk, coordinates follow the UI, matching each side's ownership).

---

## 6. Phase 2: MCP server design (design only, ahead of time)

Since the file is the source of truth, the MCP server is only **a convenience layer for editing files**: no real-time socket to the app is needed, because file watching (§2) propagates changes automatically. A stdio MCP server reusing `@archflow/core`.

### 6.1 Tool list

| Tool | Input | Output | Notes |
|---|---|---|---|
| `diagram_read` | `{file, format: "yaml"\|"normalized"\|"outline"}` | source text / NormalDoc JSON / tree summary (to save tokens: id, label, nesting, edge counts only) | outline is the default: saves agent context on large diagrams |
| `diagram_patch` | `{file, ops: PatchOp[]}`: `add_node{parent?, index?, node}`, `update_node{id, set}`, `remove_node{id, cascade?}`, `move_node{id, newParent, index}`, `add_edge{from,to,kind,...}`, `remove_edge{match}` | apply result + new validation report | Semantic operations (not JSON Patch ❌: it is easier to guarantee referential integrity than with line-based edits). Validate before applying; on error **the file is unchanged + Diagnostics are returned** (transaction) |
| `diagram_validate` | `{file}` | `Diagnostic[]` (schema of §0.1) | Same core as the CLI |
| `diagram_screenshot` | `{file, view?, format: "svg"\|"png"}` | image | Headless render (§6.2). Completes the loop where an agent checks the result of its own edits by eye |

### 6.2 diagram_screenshot implementation route

- An app-dependent approach (a local bridge port in the running app) ❌: the tool dies when the app is closed.
- Adopted: **reuse the standalone HTML export path**: core `layoutDoc` → static SVG string generator (shared with the export feature) → return the SVG as is, rasterize PNG with `resvg-js` (native, no browser). The export renderer is designed as a pure function that takes only core output (LayoutedDoc), so it renders without React Flow. This decision ties the export feature and MCP screenshots into one piece of code.

### 6.3 App side: built-in prompt panel + diff preview

- **Prompt panel**: no Caption calls (the no-key principle stays). It fills templates such as "add a node" or "insert a cache layer behind this group" with the context of the currently selected node (id and structure outline) and **copies to the clipboard** → the user pastes into their own agent. A summary of the §4 contract is appended at the bottom of the template automatically.
- **Diff preview**: when a file change is detected, a banner summarizes the **structural diff** between the last-good NormalDoc and the new NormalDoc (lists of added/removed/changed nodes and edges, "+3 nodes, +2 edges under svcs"), and new elements are highlighted on the canvas for 2 seconds. There is no approve/reject gate (the file is the source of truth and git is already a safety net), only display.

---

## 7. Edge DSL shorthand (recommended for adoption)

### 7.1 Grammar

As an element of the `edges:` array, **a string is DSL and a map is object form**: the YAML type distinguishes them, so there is no ambiguity.

```
edge-dsl := ID ws? arrow ws? ID (":" ws? KIND)? ("#" TAG)* ("|" LABEL)?
arrow    := "->" | "<-" | "<->"
```

Example: `svcs -> apigw: call #caption | Caption call`. `<-` desugars by swapping from/to, and `<->` to `bidirectional: true`. When kind is omitted, `defaults.edgeKind` is used (only if declared), otherwise AF1003.

### 7.2 Trade-offs and verdict

| Item | Advantage | Disadvantage | Mitigation |
|---|---|---|---|
| Expressiveness | 30 edges are 30 lines: ideal for agent generation, review and diffs. Ties directly to the vision of "define only the relationships, mechanically" | Cannot carry extra fields (waypoint, style override) | When needed, write just that edge in object form: mixing is allowed |
| Validation | — | JSON Schema cannot look inside strings | Put desugar **before** validate and run schema+reference validation on the desugared output. DSL syntax errors get a dedicated code AF010 + an exact col from the string start column+local offset |
| Tool support | — | No editor YAML LSP autocomplete | Irrelevant for agent authoring (the §4 contract supplies the grammar); people edit in the UI |
| Parser cost | About one regular expression | A second grammar to maintain | Fix the grammar in `@archflow/schema` (no-extension principle: waypoint and the like stay object form forever) |

**Verdict: adopt.** However, a DSL on the node side (nested shorthand such as `a: [b, c]`) is **not adopted**: nodes have many fields, so shorthand gains little and only adds grammar complexity. The DSL is limited to edges.

---

## 8. Test strategy (by layer)

| Target | Method |
|---|---|
| schema | Table of valid/invalid YAML fixtures (list of expected error codes per case), covering every mistake in §1.4 |
| core.validate | fixture → `Diagnostic[]` snapshot. Includes order determinism |
| core.layout | **Determinism golden test**: run the same input twice → `LayoutedDoc` deep equal + commit a coordinate snapshot file (diff shows the impact on an elkjs upgrade). Partial pin merge has a "pinned coordinates unchanged" property test |
| core.applyPositions | Round trip preserving comments and key order: source → inject coordinates → check the text diff is only position lines |
| cli | Process-execution e2e: exit code + `--format json` schema validation |
| app watching | Unit-test the state machine (§2.3) transitions with a mock `DocWatcher`, simulating a partial write (syntactically broken text → valid text 200ms later → confirm the overlay is not shown) |

---

## 9. Proposed implementation order (parallel tracks)

1. **T0 (serial, about half a day)**: `@archflow/schema`: settle the JSON Schema + TS types + Diagnostic/error code table + edge DSL grammar. Once this deliverable is merged, everything below is parallel.
2. **T1a**: core parse/desugar/validate (+fixture tests), a prerequisite of the CLI.
3. **T1b**: core layout (ELK option constants, merge rules, golden tests), no file overlap with T1a.
4. **T1c**: app watch pipeline + error overlay (can be developed ahead against a mocked core).
5. **T2**: CLI (after T1a), applyPositions/saving (after T1a), replacing the RF mapping (after T1b), `archflow init`+AGENTS.md template (possible right after T0).
6. **T3 (Phase 2)**: MCP server, SVG export renderer (→ screenshot), prompt panel.

2 decisions left open (to confirm before implementation): ① whether the key→file mapping of the icon registry goes in the schema or in app settings (recommended: app settings + only keys in the document, for document portability), ② whether node hide/collapse state in `views` is persisted in the document or kept as session state (recommended: session state in v1; decide on persisting it together with the design of the complexity management features).
