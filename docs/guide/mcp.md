---
tags: [project/archflow, category/guide, type/manual, feature/ai-bridge, feature/ai-bridge/feedback-loop]
created: 2026-12-06
updated: 2026-12-06
status: active
type: guide
summary: How to use the archflow MCP server (@archflow/mcp): the four tools diagram_read, render, write and patch, registering with Claude Code and Claude Desktop, and the cases the coordinate guard rejects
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
| `diagram_render` | `file`, `view?`, `image?` (default true), `theme?` = `light` · `dark` (default: the document's `theme.mode`) | Runs validation → auto layout → W4xx layout diagnostics and returns the diagnostics and statistics as JSON plus a **PNG image**. If there are validation errors, only diagnostics come back, with no image |
| `diagram_write` | `file`, `yaml`, `create?` | Writes the full YAML text. For new diagrams or large structural changes. `create: true` is for new files only (rejected if the file exists); omitted, it only overwrites an existing file (rejected if there is none) |
| `diagram_patch` | `file`, `ops: DocPatchOp[]` | Applies a list of ops to the source text with minimal intrusion (comments, key order and quotes are preserved). For local edits that need reference cleanup, such as deleting, moving or renaming nodes |

### The editing loop

```
diagram_read ─▶ diagram_write / diagram_patch ─▶ diagram_render (diagnostics + PNG)
                        ▲                                  │
                        └──── fix using hints and picture ◀┘
```

### What the write tools have in common

- **They are transactional.** If the result has validation errors or trips the coordinate guard (§3), not a single byte of the file changes, and the diagnostics and violations are returned. Errors that were already in the file are downgraded to warnings; only **newly introduced** errors block the write.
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

### Claude Code

```bash
claude mcp add --scope user archflow -- /path/to/archflow/bin/archflow-mcp
```

`bin/archflow-mcp` finds the repository from its own real path and starts `packages/mcp/src/server.ts` with `node_modules/.bin/tsx`. You can run it from any directory.
To start it directly from the repository, run `npx tsx packages/mcp/src/server.ts` (stdout is reserved for JSON-RPC).

### Claude Desktop

`~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "archflow": {
      "command": "/path/to/archflow/bin/archflow-mcp",
      "args": []
    }
  }
}
```

Save, then restart Claude Desktop.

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
