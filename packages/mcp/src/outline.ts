/**
 * The outline format of `diagram_read`: shows the document structure **while saving tokens**.
 *
 * The full YAML carries styles, kinds definitions and comments, which is longer than an AI needs to
 * grasp the structure. The outline gives one line per node (indentation = hierarchy), one line per
 * edge (the source EdgeString) and a list of names that can be referenced.
 * Position values are not included: an AI has no reason to see them (AGENTS.md §1), and a
 * "placed by hand" mark is enough to be careful when touching that node.
 */
import { parse } from "yaml";
import { serializeEdgeString } from "@archflow/core";
import type { EdgeDef } from "@archflow/core";
import { edgeRefs, isObj } from "./edges.js";

const INDENT = "  ";

export function buildOutline(source: string, fileLabel?: string): string {
  let data: unknown;
  try {
    data = parse(source);
  } catch (e) {
    return `Could not parse YAML: ${(e as Error).message}\nRead the source with format: "yaml".`;
  }
  const doc = isObj(data) ? data : {};
  const lines: string[] = [];

  const title = isObj(doc.meta) && typeof doc.meta.title === "string" ? doc.meta.title : undefined;
  const head = [fileLabel, title === undefined ? undefined : JSON.stringify(title)].filter((s) => s !== undefined);
  if (head.length > 0) lines.push(`# ${head.join(" — ")}`);

  const nodeLines: string[] = [];
  let count = 0;
  const walk = (list: unknown, depth: number): void => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      if (!isObj(raw)) continue;
      count++;
      nodeLines.push(INDENT.repeat(depth) + nodeLine(raw));
      walk(raw.children, depth + 1);
    }
  };
  walk(doc.nodes, 0);
  lines.push(`nodes (${count}):`, ...nodeLines);

  const edges = Array.isArray(doc.edges) ? doc.edges : [];
  lines.push(`edges (${edges.length}):`, ...edgeLines(edges));

  const kinds = isObj(doc.kinds) ? Object.keys(doc.kinds) : [];
  const variants = isObj(doc.variants) ? Object.keys(doc.variants) : [];
  const views = Array.isArray(doc.views)
    ? doc.views.filter(isObj).map((v) => `${String(v.id)}${v.default === true ? " (default)" : ""}`)
    : [];
  lines.push(`kinds: ${list(kinds)}`, `variants: ${list(variants)}`, `views: ${list(views)}`);
  if (typeof doc.legend === "boolean") lines.push(`legend: ${doc.legend}`);
  return lines.join("\n") + "\n";
}

/** `id  "label"  [variant]  (placed by hand)`: absent fields are omitted. */
function nodeLine(n: Record<string, unknown>): string {
  const parts = [typeof n.id === "string" ? n.id : "(no id)"];
  if (typeof n.label === "string") parts.push(JSON.stringify(n.label));
  if (typeof n.variant === "string") parts.push(`[${n.variant}]`);
  const sized = n.size != null && n.size !== "auto";
  if (n.position != null || sized) parts.push("(placed by hand)");
  return parts.join("  ");
}

/**
 * One line per edge. String edges are shown as written; object edges are converted to EdgeString,
 * with the keys EdgeString cannot hold appended as `{…}`. `diagram_patch` needs the id for
 * `edge.remove`/`edge.set`, so `= id` is written only when it is not obvious (an explicit id, or the
 * second or later of the same pair).
 */
function edgeLines(edges: unknown[]): string[] {
  const refs = new Map(edgeRefs(edges).map((r) => [r.index, r]));
  return edges.map((item, index) => {
    let line: string;
    if (typeof item === "string") {
      line = JSON.stringify(item.trim());
    } else if (isObj(item) && typeof item.from === "string" && typeof item.to === "string") {
      const extra = Object.keys(item).filter((k) => !["id", "from", "to", "kind", "tags", "label"].includes(k));
      line = JSON.stringify(serializeEdgeString(item as unknown as EdgeDef)) + (extra.length > 0 ? `  {${extra.join(", ")}}` : "");
    } else {
      return `(unreadable edge) ${JSON.stringify(item)}`;
    }
    const ref = refs.get(index);
    if (ref !== undefined && (ref.explicit || ref.ordinal > 0)) line += `  = ${ref.id}`;
    return line;
  });
}

function list(xs: string[]): string {
  return xs.length === 0 ? "(none)" : xs.join(", ");
}

