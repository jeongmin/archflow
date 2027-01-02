/**
 * Diagnostic `path` → 1-based line in the source. The CLI (`--json`) and the MCP server share this, so
 * that both point an agent at the same line.
 */
import * as YAML from "yaml";
import type { Diagnostic } from "@archflow/core";

/** The 1-based line holding `offset`. CRLF counts once, because only `\n` is counted. */
export function lineAt(source: string, offset: number): number {
  return source.slice(0, offset).split("\n").length;
}

/**
 * Where the deepest part of `path` that is in the source starts: the key for a map entry (so that
 * `["edges"]` is the `edges:` line, not the first item), the item for an array index. null when not
 * even the first segment is there.
 *
 * A path can end in something the source does not spell out (a missing required field, a field inside
 * an EdgeString or behind an alias), and then the enclosing item is the place.
 */
function offsetOfPath(ydoc: YAML.Document, path: Diagnostic["path"]): number | null {
  let node: unknown = ydoc.contents;
  let offset: number | null = null;
  for (const segment of path) {
    let at: unknown;
    let next: unknown;
    if (YAML.isMap(node)) {
      // The last of duplicate keys is the one whose value the data has.
      const pair = [...node.items].reverse().find(
        (p) => String(YAML.isScalar(p.key) ? p.key.value : p.key) === String(segment),
      );
      at = pair?.key;
      next = pair?.value;
    } else if (YAML.isSeq(node)) {
      at = next = node.items[Number(segment)];
    }
    if (!YAML.isNode(at) || !at.range) break;
    offset = at.range[0];
    node = next;
  }
  return offset;
}

/**
 * The diagnostics with `line` added wherever the path leads to a place in `source`. A diagnostic that
 * already has a line, or whose path leads nowhere, is returned as it is.
 */
export function withLines(source: string, diagnostics: readonly Diagnostic[]): Diagnostic[] {
  let ydoc: YAML.Document;
  try {
    ydoc = YAML.parseDocument(source);
  } catch {
    return [...diagnostics];
  }
  return diagnostics.map((d) => {
    if (d.line !== undefined) return d;
    const offset = offsetOfPath(ydoc, d.path);
    return offset === null ? d : { ...d, line: lineAt(source, offset) };
  });
}
