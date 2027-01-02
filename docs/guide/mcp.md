---
tags: [project/archflow, category/guide, type/manual, feature/ai-bridge, feature/ai-bridge/feedback-loop]
created: 2026-12-06
updated: 2027-01-02
status: active
type: guide
summary: How to use the archflow MCP server (@anitoy/archflow on npm): the four tools diagram_read, render, write and patch, registering with Claude Code and Claude Desktop, and the cases the coordinate guard rejects
---

# archflow MCP server

The server offers four tools over MCP that let an AI read and edit `.arch.yaml` files and **look at the rendered picture itself**.
The file is the source of truth, so the server does not talk to the studio. If the studio is open, it picks up changes by watching the file.

> The editing rules agents must follow are in [`AGENTS.md`](../../AGENTS.md), and the syntax is in [`yaml.md`](yaml.md).
> The design rationale is in §6 of `docs/specs/ai-feedback-loop.md`.

---

## 1. Tools

Every tool's `file` must be an **absolute path** ending in `.arch.yaml`. Relative paths and other extensions are rejected.

| Tool | Input | What it does |
|---|---|---|
| `diagram_read` | `file`, `format?` = `outline` (default) · `yaml` · `normalized` | Reads the structure. outline shows a tree with one line per node, one line per edge (the source EdgeString) and only the names of kinds, variants and views, so it uses the fewest tokens. Coordinate values are not included; nodes are only marked `(placed by hand)` |
| `diagram_render` | `file`, `view?`, `image?` (default true), `theme?` = `light` · `dark` (default: the document's `theme.mode`) | Runs validation → auto layout → W4xx layout diagnostics and returns the diagnostics and statistics as JSON plus a **PNG image**. If there are validation errors, only diagnostics come back, with no image. Without `view`, diagnostics and stats are of the whole document (plus the [defects only its default view has](#defects-of-the-default-view)), and the picture is the one a person sees on opening it: the `default: true` view if there is one, named in `view` and `note` of the result, or else everything. `view: "all"` shows everything; another id checks and shows that view alone. A `view` the document does not define is an error that lists the views |
| `diagram_write` | `file`, `yaml`, `create?` | Writes the full YAML text and returns the diagnostics and stats of the result. For new diagrams or large structural changes. `create: true` is for new files only (rejected if the file exists); omitted, it only overwrites an existing file (rejected if there is none) |
| `diagram_patch` | `file`, `ops: DocPatchOp[]` | Applies a list of ops to the source text with minimal intrusion (comments, key order and quotes are preserved), and returns the diagnostics and stats of the result. For local edits that need reference cleanup, such as deleting, moving or renaming nodes |

### The editing loop

```
diagram_read ─▶ diagram_write / diagram_patch (apply + diagnostics)
                        ▲                  │
                        └── fix using hints┘      diagram_render (PNG), when you need to look
```

Edit, read the diagnostics that come back, and render when you need to look: reading order and crowding show only in the picture, and a view other than the default one is checked only by `diagram_render` with `view`.

### Diagnostics

All tools return diagnostics grouped by code and severity (and `view`, see below), so a repeated one does not repeat its message and hint:

```json
{"code":"W405","severity":"warning","count":2,"message":"Edge … has no label","hint":"Say what flows along it with a | label",
 "items":[{"path":["edges",0],"detail":"user -> waf"},{"path":["edges",1],"detail":"waf -> signin"}]}
```

| Field | Content |
|---|---|
| `code`, `severity`, `count`, `items` | Always present. `items` has `count` entries, in document order of discovery |
| `view` | Only on [defects of the default view](#defects-of-the-default-view) |
| `message` | The message. Where the messages of the items differ, the part that differs is `…` and each item gives it as `detail`. Absent when they share no wording; then `detail` is the whole message |
| `hint` | The hint all items share. Where hints differ, each item has its own `hint` |
| `items[].path` | Path from the document root, as in `check --json` |
| `items[].line` | 1-based line of that path in the source, as in `check --json`. Absent when the path leads nowhere. A YAML syntax error has no path, but the write tools still give its line. Never after a rejected `diagram_patch` |
| `items[].patchedText` | Instead of `line` after a rejected `diagram_patch`: the text of that line |
| `items[].detail`, `.hint`, `.suggestions` | Only where they apply |

After a rejected `diagram_write`, the lines count in the `yaml` that was sent. After a rejected `diagram_patch` there is no line number: the document the patch would have produced was never written, and a number would look like a line of the file, which is unchanged. Each item then gives the text of the line, cut after 200 characters, and `notes` says that `path` and this text are of that document:

```json
"items":[{"path":["edges",1,"to"],"patchedText":"- \"b -> ghost | x\""}]
```

#### Defects of the default view

A view draws other boxes and lines than the whole document when it has `collapse` or `expand`, so it can have layout defects of its own. When no `view` is named, those of the default view come after the diagnostics of the whole document, in groups with `view`, and `note` (`notes` in the write tools) says so:

```json
{"code":"W401","severity":"warning","view":"overview","count":1,"message":"Label \"Live captions\" is 38% wider than its box, so the text is squeezed", …}
```

- A defect that both have is given once, without `view`. Both have it when it is about the same two things in each other's way (`W402`, `W403`, `W404`, `W407`, `W409`, `W410`, `W412`), or the same place in the document (the other codes). An edge drawn to a collapsed card is still the edge it was.
- A diagnostic that lists several things is given as `view: "<id>"` would give it, as soon as one of them is new. So a `W403` with `view` counts every crossing of that view, and the number is not to be added to that of the whole document.
- They count as warnings, so `archflow check --strict` exits 2 on them. `stats` stays that of the whole document.

`diagram_render` counts items in `errors` and `warnings`. `diagram_write` and `diagram_patch` use `errorCount` and `warningCount`, since their `warnings` holds the remarks of the coordinate guard. A successful write also has `stats` (as in `diagram_render`). The diagnostics and `stats` of a write are those of `diagram_render` without `view`. `stats` is `null`, with the reason in `notes`, when the file still has errors it had before or when the layout check fails; the write stays applied either way.

### What the write tools have in common

- **They are transactional.** If the result has validation errors or trips the coordinate guard (§3), not a single byte of the file changes, and the diagnostics and violations are returned. An EdgeString without quotes is one such error (`E106`, with the corrected line). Errors that were already in the file are downgraded to warnings; only **newly introduced** errors block the write.
- **Line endings are preserved.** A CRLF file stays CRLF. A file with mixed line endings is normalized to the more common one, and the result's `notes` says so. The BOM is preserved too.
- If the file changed after it was read and before it is written (a person saved from the editor), it is not overwritten.

### What `diagram_patch` does for you

| Op you send | What the server adds |
|---|---|
| `node.remove` | **Always cascades.** An `edge.remove` for each edge that references the node or its descendants is added before it (in reverse document order), and a `view.upsert` that drops the id from the view's `match.nodes`, `collapse` and `expand` is added after it. Globs (`svc-*`) are left alone |
| `node.move`, `node.wrap` or `node.unwrap` that changes a parent | A `node.set` that removes the `position` of each node whose parent changed is added after it (coordinates are relative to the parent) |
| `node.set`, `node.add` or `node.wrap` that writes `position` or `size` | Rejected before it is applied |

The result's `appliedOps` holds the list of ops that were actually applied. A `node.set` without a `value` deletes the field.
An edge id is the explicit `id` if there is one, otherwise `from->to~n` (the nth edge of the same pair, counting from 0). outline writes ids that are not obvious as `= id`.

### resource

| URI | Content |
|---|---|
| `archflow://AGENTS.md` | The full agent editing contract |
| `archflow://docs/guide/yaml.md` | Syntax reference |
| `archflow://schema/archflow.schema.json` | JSON Schema |

The server `instructions` summarize the editing loop, the ban on coordinates and the EdgeString quoting rule.

---

## 2. Registration

The server is part of the npm package `@anitoy/archflow` and talks over stdio. `archflow mcp` and `archflow-mcp` start the same server.

### Claude Code

```bash
claude mcp add --scope user archflow -- npx -y @anitoy/archflow mcp
```

After `npm i -g @anitoy/archflow`, the command can be `archflow-mcp` instead of `npx -y @anitoy/archflow mcp`.

### Claude Desktop

`~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "archflow": {
      "command": "npx",
      "args": ["-y", "@anitoy/archflow", "mcp"]
    }
  }
}
```

Save, then restart Claude Desktop.

### From a clone of the repository

To run the server from source, register `bin/archflow-mcp` instead:

```bash
claude mcp add --scope user archflow -- /path/to/archflow/bin/archflow-mcp
```

`bin/archflow-mcp` finds the repository from its own real path and starts `packages/mcp/src/server.ts` with `node_modules/.bin/tsx`. You can run it from any directory.
To start it directly from the repository, run `npx tsx packages/mcp/src/server.ts` (stdout is reserved for JSON-RPC).

> [!tip] If the image does not show up
> `diagram_render` returns the PNG as `image` content. The scale (2x by default) is reduced so that the long side does not exceed 2400px.
> If your client does not support image content, pass `image: false` to get the diagnostics only.

> [!note] The picture is a still
> Edges that flow (`animated` on a kind, `style: {animated: true}` on an edge, `flow: true` on a view; see [yaml.md §4](yaml.md#flowing-edges)) are drawn as their plain line in the PNG. An agent cannot see the dots, so it checks those keys in the source: `diagram_read` with `format: "yaml"`, because the outline lists views by name only and marks an edge that has a style as `{style}` without its content. The keys are written like any other: `edge.set` with field `style`, `view.upsert` with `flow`, or `diagram_write`.

---

## 3. When the coordinate guard rejects a write

`diagram_write` and `diagram_patch` parse the source before and after the change and compare nodes matched **by id**.
Differences in notation such as `[10, 20]` ↔ `{x: 10, y: 20}` or `size: auto` ↔ omitted count as the same value.

| Case | Verdict |
|---|---|
| The `position`/`size` value of a node present on both sides differs (including removal) | **Rejected.** It is allowed, though, if the parent changed and the new side has no `position` (AGENTS.md §3, changing the hierarchy) |
| A `position`/`size` that did not exist before appears (including on new nodes) | **Rejected** |
| A node disappeared | Allowed (its coordinates go with it) |
| A comment in the old source is gone from the new one | Written, and noted in `warnings` (it can disappear legitimately when a node is deleted) |
| The parent changed but the same `position` remains | Written, and noted in `warnings` (the coordinates are relative to the old parent, so they are better removed) |

`node.rename` in `diagram_patch` compares nodes with the old id matched to the new one, so renaming a node that has coordinates is not rejected.
Renaming with `diagram_write` looks like "a node disappeared + a new node with coordinates" and is rejected. Use patch to rename.

Edge `waypoints` are not treated as coordinate fields.

---

## Related Documents

- [[ai-feedback-loop]]: the spec of this server (§6)
- [[05-ai-bridge]]: the original CLI and MCP design
- [[backlog]]: #43 (EOL) and #54 (delete cascade) were closed in this server
- [[yaml]]: syntax reference
- [[editing]]: how to use the editor (for people)
