/**
 * EdgeStrings written without quotes. YAML does not fail on most of them, it reads something else:
 * `- a -> b : k` becomes a mapping, and everything from ` #tag` on becomes a comment. Schema
 * validation of that data blames the wrong things (or nothing), so this looks at the source.
 */
import * as YAML from "yaml";
import { validate, type ArchDoc, type Diagnostic } from "@archflow/core";

export interface UnquotedEdge {
  /** Position within the `edges` array of the source. */
  index: number;
  /** The EdgeString that was meant: what the line says, to be quoted. */
  value: string;
  diagnostic: Diagnostic;
}

const ARROW_ANY = /<->|->|--/;
const ARROW_SPACED = /\s(<->|->|--)\s/;

/** The corrected list item, as a hint. */
function writeItAs(value: string): string {
  return `Write it as: - "${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** What `- a->b : k` meant includes the spaces around the arrow, which the syntax requires. */
function spaced(value: string): string {
  return ARROW_SPACED.test(value) ? value : value.replace(/\s*(<->|-+>)\s*/, (_, a: string) => (a === "<->" ? " <-> " : " -> "));
}

/**
 * The part of the rest of the line that YAML took for a comment but belongs to the edge: it starts
 * with a `#tag`. A `#` followed by a space after it is a real comment and stays outside.
 */
function lostTail(source: string, end: number): string {
  const newline = source.indexOf("\n", end);
  const rest = source.slice(end, newline < 0 ? source.length : newline).replace(/\r$/, "");
  if (!/^\s+#[A-Za-z0-9_-]/.test(rest)) return "";
  // Inside a label a single " # " may be text, so there only a comment set off by two spaces counts.
  const bar = rest.indexOf("|");
  const comment = bar < 0 ? /\s+#(?=\s|$)/.exec(rest) : /\s+#(?=\s|$)/.exec(rest.slice(0, bar)) ?? /\s{2,}#(?=\s|$)/.exec(rest);
  return (comment ? rest.slice(0, comment.index) : rest).trimEnd();
}

export function findUnquotedEdges(source: string): UnquotedEdge[] {
  const out: UnquotedEdge[] = [];
  const edges = YAML.parseDocument(source).get("edges", true);
  if (!YAML.isSeq(edges)) return out;
  edges.items.forEach((item, index) => {
    let start: number;
    let end: number;
    let mapping = false;
    if (YAML.isScalar(item)) {
      if (item.type !== "PLAIN" || typeof item.value !== "string" || !item.range) return;
      [start, end] = item.range;
    } else if (YAML.isMap(item)) {
      // An object edge has `from` and `to` keys; none of its keys holds an arrow.
      const pair = item.items[0];
      const key = pair?.key;
      if (!pair || !YAML.isScalar(key) || key.type !== "PLAIN" || !key.range) return;
      if (item.has("from") || item.has("to")) return;
      const name = String(key.value);
      if (name.startsWith("x-") || !ARROW_ANY.test(name)) return;
      mapping = true;
      start = key.range[0];
      end = YAML.isNode(pair.value) && pair.value.range ? pair.value.range[1] : key.range[2];
    } else {
      return;
    }
    const tail = lostTail(source, end);
    if (!mapping && tail === "") return;
    const written = (source.slice(start, end).trimEnd() + tail).replace(/\s*\r?\n\s*/g, " ");
    const value = mapping ? spaced(written) : written;
    const why = mapping
      ? `YAML reads ":" as a mapping${tail ? ' and "#" as a comment' : ""}, not as part of the edge`
      : 'YAML reads " #tag" as a comment, so the tag and what follows it are lost';
    out.push({
      index,
      value,
      diagnostic: {
        code: "E106",
        severity: "error",
        message: `Unquoted edge: ${why}; the line must be quoted`,
        path: ["edges", index],
        hint: writeItAs(value),
      },
    });
  });
  return out;
}

/**
 * `validate` for data parsed from `source`. An unquoted edge gives exactly one diagnostic: the rest
 * is validated as if the line had been quoted (so a kind used only there is not reported as unused),
 * and whatever else concerns that item is dropped until it is quoted.
 */
export function validateSource(source: string, data: unknown): { doc?: ArchDoc; diagnostics: Diagnostic[] } {
  const unquoted = findUnquotedEdges(source);
  const edges = (data as { edges?: unknown } | null)?.edges;
  if (unquoted.length === 0 || !Array.isArray(edges)) return validate(data);

  const meant = [...edges];
  for (const u of unquoted) meant[u.index] = u.value;
  const { doc, diagnostics } = validate({ ...(data as object), edges: meant });
  const broken = new Set<unknown>(unquoted.map((u) => u.index));
  const rest = diagnostics.filter((d) => !(d.path[0] === "edges" && broken.has(d.path[1])));
  return { ...(doc ? { doc } : {}), diagnostics: [...unquoted.map((u) => u.diagnostic), ...rest] };
}

/**
 * A hint for a YAML syntax error on an edge line: `- a -> b : k | note: x` does not even parse.
 * `offset` is where the parser gave up.
 */
export function unquotedEdgeHint(source: string, offset: number): string | undefined {
  const lineStart = source.lastIndexOf("\n", offset - 1) + 1;
  const newline = source.indexOf("\n", lineStart);
  const line = source.slice(lineStart, newline < 0 ? source.length : newline).replace(/\r$/, "");
  const m = /^\s*-\s+([^\s"'{[][^\s]*\s+(?:<->|->|--)\s+.*)$/.exec(line);
  return m ? writeItAs(m[1]!.trimEnd()) : undefined;
}
