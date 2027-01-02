/**
 * archflow MCP server setup: four tools, instructions and document resources
 * (spec ai-feedback-loop §6). The stdio entry point is `server.ts`. They are split so that tests
 * can create a server without starting it.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { readDoc, version } from "@archflow/cli";
import type { DocFile } from "@archflow/cli";
import {
  diagramPatch,
  diagramRead,
  diagramRender,
  diagramWrite,
  patchInput,
  readInput,
  renderInput,
  writeInput,
} from "./tools.js";
import type { DocPatchOp } from "@archflow/core";

/**
 * Server instructions: a summary of AGENTS.md §0 (edit loop), §1 (no positions) and the EdgeString
 * quoting rule. The full text is in the resource `archflow://AGENTS.md`.
 */
export const INSTRUCTIONS = `Authoring tools for archflow diagrams (*.arch.yaml). The file is the source of truth, and ELK lays out anything without coordinates.

Editing loop (always follow it):
1. Read the structure with diagram_read (the default outline is the cheapest).
2. Edit. Use diagram_write (the full YAML) for new diagrams and large structural changes, and diagram_patch (a list of ops) when references need cleaning up, such as deleting, moving, or renaming a node.
3. Read the diagnostics that come back with the edit: diagram_write and diagram_patch lay the diagram out and report errors, W3xx and W4xx (label overflow, lines through boxes, crossings, label overlaps, and so on). Repeat 2 and 3 until there are 0 errors and every remaining W4xx is justified.
4. Use diagram_render when you need to look: it returns the picture (PNG), and checks one view with view. Without view the picture is the default view of the document if it has one (the result says so), and the diagnostics still cover everything: those of the whole document, and, marked with view, the layout defects that only the default view has; view: "all" shows everything. Look at least once before you finish, since reading order and crowding show only in the picture. The PNG is a still: an edge that flows (animated on its kind, style.animated on the edge, flow on the selected view) is drawn as its plain line, so read the YAML to check those.

Hard rule: never invent coordinates (the server rejects them mechanically).
- Do not write or compute new position or size values. Without coordinates, nodes are laid out automatically.
- Do not change or remove existing position or size values. A person placed them in the UI. They go away only when you delete the node or change its parent.
- Do not delete comments or reorder unrelated nodes and keys. With diagram_write, copy the original comments and coordinates as they are.
- Edit structure and meaning only: adding or removing nodes, hierarchy, edges, labels, tags, kinds, variants, views.

Diagnostics are grouped by code: {code, severity, view?, count, message, hint, items:[{path, detail, line}]}. detail is the part of the message written as … for that item. A group with view is about the picture of that view and is not a defect of the whole document. After a rejected diagram_patch the items have patchedText instead of line: path and that text are of the document the patch would have produced, not of the file.

EdgeString: each item in edges is one quoted line, "api -> db : data #tag | label". Without quotes, YAML reads ':' as a mapping and '#' as a comment, which changes the meaning. Spaces around the arrow (->, <->, --) are required. A kind must be declared in the top-level kinds.

Resources: archflow://AGENTS.md (full editing contract), archflow://docs/guide/yaml.md (syntax), archflow://schema/archflow.schema.json (JSON Schema).`;

const READ_DESC = `Reads an archflow diagram file. Call this before editing.
- outline (default, fewest tokens): an indented node tree (\`id  "label"  [variant]  (placed by hand)\`), one line per edge (the original EdgeString, with \`= id\` when the edge id is not obvious), and the names of kinds, variants, and views. Enough to understand the structure and find ids for diagram_patch.
- yaml: the full source. Get this when you will rewrite the whole file with diagram_write (keep comments and coordinates).
- normalized: the validated, normalized document as JSON, with validation diagnostics.
The outline does not show coordinate values; you do not need them.`;

const RENDER_DESC = `Validates, lays out, and renders a diagram, and returns diagnostics and stats as JSON (text) plus a PNG image.
Use it to look at the picture, and to check one view; diagram_write and diagram_patch already return the same diagnostics. Diagnostics are E* (errors, must be fixed), W3xx (syntax warnings), and W4xx (layout quality: W401 label overflow, W402 edge runs through a box, W403 edge crossings, W404 a label on a box, a title or another label, W405 edge without a label, W406 too many leaf boxes, W407 overlapping nodes, W408 a row/column order makes edges skip over siblings, W409 a line through another edge's label or a container title, W410 two lines on top of each other, W411 a color dark mode cannot convert, W412 a label that can be read as another edge's); follow each hint to fix them. They are grouped by code (count, shared message and hint, one item per occurrence). If there are validation errors, only diagnostics are returned, without an image. Without view, the diagnostics and stats are of the whole document (a group with view: <id> is a defect that only that default view has) and the picture is what a person sees on opening it: the default view if the document has one (the result then names it in view), or else everything. Use view to check and render one view, or view: "all" to see everything; an unknown view id is an error.`;

const WRITE_DESC = `Writes a file from its full YAML. Use it to create a diagram (create: true) or for large structural changes that touch many nodes and edges at once. For local edits that need references cleaned up, such as deleting or moving one node, diagram_patch is safer.
Transactional: if the result has validation errors or trips the coordinate guard (changing or removing an existing position/size, or writing a new one), the file is left unchanged and the diagnostics and violations are returned. To edit an existing file, get the source with diagram_read format:"yaml" and keep its comments and coordinates. The server preserves the original line endings (such as CRLF). The result of a write carries the diagnostics (validation and W4xx layout, grouped by code) and stats of the written diagram, so no render call is needed to check it; call diagram_render to see the picture.`;

const PATCH_DESC = `Applies a list of DocPatchOps to a file with minimal changes (comments, key order, and quotes are preserved). Use it for local edits: deleting, moving, or renaming a node, changing one field such as label or kind, adding or removing an edge.
What the server does for you: node.remove always cascades, removing the edges that refer to the node or its descendants and the references in match.nodes, collapse, and expand of views. A node.move (or wrap/unwrap) that changes the parent clears that node's position. Ops that write position or size are rejected.
An edge id is its explicit id, or from->to~n (the nth edge of the same pair, from 0); find it in the diagram_read outline. If any op fails, all of them are canceled and the file stays as it was. If the result is rejected, each diagnostic gives the offending line of the document the patch would have produced as patchedText, and no line number. appliedOps in the result holds the expanded ops. The result also carries the diagnostics (validation and W4xx layout, grouped by code) and stats of the patched diagram; call diagram_render to see the picture.`;

interface DocResource {
  name: string;
  uri: string;
  rel: DocFile;
  mimeType: string;
  description: string;
}

const RESOURCES: DocResource[] = [
  {
    name: "agents-contract",
    uri: "archflow://AGENTS.md",
    rel: "AGENTS.md",
    mimeType: "text/markdown",
    description: "The full editing contract for agents: editing loop, no-coordinates rule, common edits, diagnostic codes",
  },
  {
    name: "yaml-guide",
    uri: "archflow://docs/guide/yaml.md",
    rel: "docs/guide/yaml.md",
    mimeType: "text/markdown",
    description: ".arch.yaml syntax reference with an example for each field",
  },
  {
    name: "json-schema",
    uri: "archflow://schema/archflow.schema.json",
    rel: "schema/archflow.schema.json",
    mimeType: "application/json",
    description: "JSON Schema for .arch.yaml (the source of truth for machine validation)",
  },
];

export function createServer(): McpServer {
  const server = new McpServer({ name: "archflow", version: version() }, { instructions: INSTRUCTIONS });

  server.registerTool(
    "diagram_read",
    { title: "Read diagram", description: READ_DESC, inputSchema: readInput, annotations: { readOnlyHint: true } },
    (args) => diagramRead(args),
  );
  server.registerTool(
    "diagram_render",
    {
      title: "Render and diagnose diagram",
      description: RENDER_DESC,
      inputSchema: renderInput,
      annotations: { readOnlyHint: true },
    },
    (args) => diagramRender(args),
  );
  server.registerTool(
    "diagram_write",
    {
      title: "Write full diagram",
      description: WRITE_DESC,
      inputSchema: writeInput,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    (args) => diagramWrite(args),
  );
  server.registerTool(
    "diagram_patch",
    {
      title: "Patch diagram with ops",
      description: PATCH_DESC,
      inputSchema: patchInput,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    // A zod-validated op has the same shape as DocPatchOp (a subset without the position fields).
    (args) => diagramPatch({ file: args.file, ops: args.ops as DocPatchOp[] }),
  );

  for (const r of RESOURCES) {
    server.registerResource(r.name, r.uri, { mimeType: r.mimeType, description: r.description }, async (uri) => ({
      contents: [{ uri: uri.href, mimeType: r.mimeType, text: readDoc(r.rel) }],
    }));
  }
  return server;
}
