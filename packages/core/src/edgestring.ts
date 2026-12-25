/**
 * EdgeString shorthand parser/serializer (schema §4.2, R4).
 *   "from -> to"                     kind=default
 *   "from -> to : kind"
 *   "from -> to : kind #t1 #t2"
 *   "from -> to : kind | label"
 *   "from <-> to : kind"             both directions → arrowStart=arrow (R4)
 *   "from -- to"                     undirected → arrowEnd=none
 * EBNF: edge = id ws arrow ws id [ws ":" ws kind] {ws "#" tag} [ws "|" ws label]
 */
import type { EdgeDef, EdgeStyleOverride } from "./types.js";

export interface ParsedEdge {
  edge: EdgeDef;
  /** Source text (io preserves it as is on a round trip). */
  raw: string;
}

const ARROW_RE = /\s(<->|->|--)\s/;

export function parseEdgeString(raw: string): ParsedEdge | { error: string } {
  const s = raw.trim();
  const m = ARROW_RE.exec(s);
  if (!m) return { error: "no arrow (-> / <-> / --) found" };
  const arrow = m[1]!;
  const from = s.slice(0, m.index).trim();
  let rest = s.slice(m.index + m[0].length);

  // label (everything after |)
  let label: string | undefined;
  const barIdx = rest.indexOf("|");
  if (barIdx >= 0) {
    label = rest.slice(barIdx + 1).trim();
    rest = rest.slice(0, barIdx).trim();
  }

  // tags (#foo): extracted from the right
  const tags: string[] = [];
  rest = rest.replace(/#([A-Za-z0-9_-]+)/g, (_, t) => {
    tags.push(t);
    return "";
  }).trim();

  // kind (after :)
  let kind: string | undefined;
  let toPart = rest;
  const colonIdx = rest.indexOf(":");
  if (colonIdx >= 0) {
    kind = rest.slice(colonIdx + 1).trim() || undefined;
    toPart = rest.slice(0, colonIdx).trim();
  }
  const to = toPart.trim();

  if (!from) return { error: "the source node id is empty" };
  if (!to) return { error: "the target node id is empty" };

  const edge: EdgeDef = { from, to };
  if (kind) edge.kind = kind;
  if (tags.length) edge.tags = tags;
  if (label) edge.label = label;

  // normalize the arrow (R4)
  const style: EdgeStyleOverride = {};
  if (arrow === "<->") style.arrowStart = "arrow";
  if (arrow === "--") style.arrowEnd = "none";
  if (Object.keys(style).length) edge.style = style;

  return { edge, raw };
}

/** EdgeDef → canonical shorthand string (for fmt / edge creation). */
export function serializeEdgeString(e: EdgeDef): string {
  const bidir = e.style?.arrowStart === "arrow";
  const undirected = e.style?.arrowEnd === "none";
  const arrow = bidir ? "<->" : undirected ? "--" : "->";
  let s = `${e.from} ${arrow} ${e.to}`;
  if (e.kind && e.kind !== "default") s += ` : ${e.kind}`;
  for (const t of e.tags ?? []) s += ` #${t}`;
  if (e.label) s += ` | ${e.label}`;
  return s;
}

// ══════════════════════════════════════════════════════════════════
// In-place field replacement: preserves source spacing and alignment (backlog #60)
// ══════════════════════════════════════════════════════════════════

/**
 * Returns **the span of just one field** inside an EdgeString, so that the whole value is not
 * reserialized.
 *
 * ## Why it is needed
 *
 * For `edge.set kind`, io used to **rewrite the whole value** with `serializeEdgeString`, destroying
 * the alignment spaces of the source (measured: the colon column of 14 fixture edges went from 26 to
 * a scatter of 16–24, 72 bytes were permanently lost even after reverting, and `dirty` stayed set
 * after a full undo). Columns aligned by hand are exactly what P6 and §10.1 say to keep, and the
 * bulk change of #60 amplifies that loss 14 times.
 *
 * ## How determinism is guaranteed
 *
 * It **retraces exactly** the stripping order of `parseEdgeString` (arrow → label (first `|`) →
 * tags (`#`) → kind (first `:`)). If this function and the parser diverge it becomes a silent bug at
 * once, so **keep them in the same file**.
 *
 * It also **verifies itself**: it applies the computed edit, reads it again with `parseEdgeString`,
 * and returns it only after confirming that just the intended field changed and the rest is the
 * same. When unsure it returns `null`, and the caller falls back to the existing reserialization
 * (the same shape as *"fall back to opaque and reject"* in `anchors.ts`).
 *
 * ## When it returns `null`
 *
 * - **Tags split the field text apart**: `"a -> b : k1 #t k2"` · `"a -> b : #t k"`. The parser
 *   strips tags first, so the kind is `k1 k2`, which is **not a contiguous span** in the source.
 * - **The field is missing and must be inserted**: an insertion point and delimiter (` : `, ` | `)
 *   have to be created, so there is no alignment to preserve. Reserialization is the honest choice.
 * - **The field is deleted** (`next === undefined`): the delimiter goes too, so alignment cannot be
 *   kept even in principle.
 * - Self-verification fails (section above).
 *
 * Measured fallback rate: **0%** on two fixtures (110/110) and a valid-grammar fuzz (80,000/80,000).
 * Only an adversarial fuzz (an artificial distribution with tags stuck in arbitrary places) reaches
 * 32%: "a safety net that must exist but is almost never stepped on".
 *
 * @param raw The EdgeString value string (the YAML quotes **outside** it are the caller's concern).
 * @returns Offsets relative to `raw`. io adds quoting and escaping.
 */
export function edgeStringFieldSpan(
  raw: string,
  field: "kind" | "tags" | "label",
  next: string | readonly string[] | undefined,
): { start: number; end: number; text: string } | null {
  if (next === undefined) return null; // removal deletes the delimiter too: alignment cannot be preserved
  const m = ARROW_RE.exec(raw);
  if (m === null) return null;
  const afterArrow = m.index + m[0].length;

  const barIdx = raw.indexOf("|", afterArrow);
  const hasLabel = barIdx >= 0;

  if (field === "label") {
    if (!hasLabel) return null; // insertion
    const text = String(next);
    if (text.includes("|") || text.includes("\n")) return null; // would break the delimiters
    const span = trimmedSpan(raw, barIdx + 1, raw.length);
    return verified(raw, span.start, span.end, text, field, next);
  }

  // kind and tags are searched for in the section before the label.
  const zoneEnd = hasLabel ? barIdx : raw.length;
  const colonIdx = indexOfIn(raw, ":", afterArrow, zoneEnd);

  if (field === "kind") {
    if (colonIdx < 0) return null; // insertion
    const text = String(next);
    // A new value containing delimiter or tag characters changes the syntax: leave it to reserialization.
    if (/[:#|\s]/.test(text)) return null;
    const firstTag = firstTagIndex(raw, colonIdx + 1, zoneEnd);
    const kindEnd = firstTag < 0 ? zoneEnd : firstTag;
    const span = trimmedSpan(raw, colonIdx + 1, kindEnd);
    if (span.start === span.end) return null; // nothing after `:` (same as no kind) → insertion
    // When tags split the kind (`"a -> b : k1 #t k2"`), **`verified` catches it**: substituting there
    // makes the kind `"x  k2"`, which differs from the intended value (measured). A dedicated guard
    // (applying `tailIsOnlyTags` to kind too) was added and then removed: deleting it as a mutant broke
    // no test (self-verification already covers it), so it was **indistinguishable dead defense**. This
    // repo justifies keeping a guard by "removing it breaks things silently", and that did not hold.
    return verified(raw, span.start, span.end, text, field, next);
  }

  // tags: replace all tags as one chunk, only when the source tags are contiguous (nothing else between).
  const tagStart = firstTagIndex(raw, afterArrow, zoneEnd);
  if (tagStart < 0) return null; // insertion
  if (!tailIsOnlyTags(raw, tagStart, zoneEnd)) return null;
  const list = Array.isArray(next) ? next : [String(next)];
  if (list.length === 0) return null; // removing all = the delimiter disappears
  if (list.some((t) => !/^[A-Za-z0-9_-]+$/.test(t))) return null; // a tag the parser cannot read
  const span = trimmedSpan(raw, tagStart, zoneEnd);
  return verified(raw, span.start, span.end, list.map((t) => `#${t}`).join(" "), field, next);
}

/** Finds a character within `[from, to)`. `-1` if not found. */
function indexOfIn(s: string, needle: string, from: number, to: number): number {
  const i = s.indexOf(needle, from);
  return i < 0 || i >= to ? -1 : i;
}

/** Position of the first tag (`#`) in `[from, to)`. Counts only what the parser's tag regex would. */
function firstTagIndex(s: string, from: number, to: number): number {
  for (let i = from; i < to; i++) {
    if (s[i] === "#" && /[A-Za-z0-9_-]/.test(s[i + 1] ?? "")) return i;
  }
  return -1;
}

/** Whether `[from, to)` consists only of tags and whitespace. */
function tailIsOnlyTags(s: string, from: number, to: number): boolean {
  return s.slice(from, to).replace(/#[A-Za-z0-9_-]+/g, "").trim() === "";
}

/** The span of `[from, to)` with surrounding whitespace trimmed. `start === end` if empty. */
function trimmedSpan(s: string, from: number, to: number): { start: number; end: number } {
  let a = from;
  let b = to;
  while (a < b && /\s/.test(s[a]!)) a++;
  while (b > a && /\s/.test(s[b - 1]!)) b--;
  return { start: a, end: b };
}

/**
 * **Self-verification**: applies the computed edit, parses again and checks that only the intended
 * field changed.
 *
 * This function is the safety guarantee of this file. Wrong span arithmetic, or hitting a parser
 * asymmetry (for example, kind is **everything** after the first colon, so the kind of
 * `"a -> b : k : more"` is `"k : more"`), is filtered out here.
 */
function verified(
  raw: string,
  start: number,
  end: number,
  text: string,
  field: "kind" | "tags" | "label",
  next: string | readonly string[],
): { start: number; end: number; text: string } | null {
  const before = parseEdgeString(raw);
  if ("error" in before) return null;
  const after = parseEdgeString(raw.slice(0, start) + text + raw.slice(end));
  if ("error" in after) return null;
  const a = before.edge;
  const b = after.edge;
  // All the other fields must be the same.
  if (a.from !== b.from || a.to !== b.to) return null;
  if (JSON.stringify(a.style ?? null) !== JSON.stringify(b.style ?? null)) return null;
  const same = (x: unknown, y: unknown): boolean => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
  if (field !== "kind" && !same(a.kind, b.kind)) return null;
  if (field !== "tags" && !same(a.tags, b.tags)) return null;
  if (field !== "label" && !same(a.label, b.label)) return null;
  // The intended field must have the wanted value.
  const want = field === "tags" ? (Array.isArray(next) ? [...next] : [String(next)]) : String(next);
  const got = field === "kind" ? b.kind : field === "tags" ? b.tags : b.label;
  if (!same(got, want)) return null;
  return { start, end, text };
}

/**
 * Swaps the source and target ids of an EdgeString **in place**: direction reversal (03-ux §8.2,
 * backlog #85).
 *
 * Reversing by reserialization (`serializeEdgeString`) would lose column alignment made by hand (the
 * same loss `edgeStringFieldSpan` prevents for kind). So only the two id slots change, and the
 * columns are kept with spaces:
 *
 * - **Delimiter columns** (`:`·`#`·`|`) are always kept as long as the new ids fit. Swapping two ids
 *   keeps the total length, so an unaligned document (`a -> circle : k`) still becomes
 *   `circle -> a : k`.
 * - The **arrow column** is kept only when there are alignment spaces after the source id, so that
 *   spaces are not newly inserted into a document that had none.
 *
 * Example: `"user   -> circle   : access"` → `"circle -> user     : access"` (both columns kept)
 *
 * The arrow stays as it is. `<->` and `--` also have from/to swapped (symmetric, so the screen looks
 * the same but the derived id changes). If self-verification fails, returns `null`, and the caller
 * falls back to reserialization.
 */
export function reverseEdgeString(raw: string): string | null {
  const before = parseEdgeString(raw);
  if ("error" in before) return null;
  const m = ARROW_RE.exec(raw);
  if (m === null) return null;
  const lead = raw.length - raw.trimStart().length;
  const arrowStart = m.index; // the slot for the single space before the arrow
  const toStart = m.index + m[0].length;
  const barIdx = raw.indexOf("|", toStart);
  const zoneEnd = barIdx >= 0 ? barIdx : raw.length;
  const cands = [indexOfIn(raw, ":", toStart, zoneEnd), firstTagIndex(raw, toStart, zoneEnd), barIdx].filter(
    (i) => i >= 0,
  );
  const delim = cands.length > 0 ? Math.min(...cands) : -1;
  const { from, to } = before.edge;

  const fromRegion = raw.slice(lead, arrowStart);
  /**
   * The only evidence of arrow column alignment is **extra spaces after the source id**. Spaces after
   * the target id are evidence of delimiter columns and cannot be used: the fixture
   * (`"user -> circle       : access"`) aligns only `:` and not the arrow, and reading that as arrow
   * alignment too would create spaces that were not there (measured).
   *
   * The cost: in a document that aligns arrows too, when an id that fills the column moves to the
   * source slot, one line alone cannot tell whether it was aligned, so reversing back loses the arrow
   * column. Studio undo restores the source from before the edit instead of applying an inverse
   * operation (#74), so no bytes are lost on the user surface.
   */
  const aligned = fromRegion.length > fromRegion.trimEnd().length;
  const fromText = aligned ? to.padEnd(fromRegion.length) : to;
  const arrow = raw.slice(arrowStart, toStart);
  const head = raw.slice(0, lead) + fromText + arrow;
  let out: string;
  if (delim < 0) {
    // Nothing follows: there is no column to fill, so keep only the source's trailing spaces.
    out = head + from + raw.slice(toStart + to.length);
  } else {
    out = head + from.padEnd(Math.max(delim - head.length, from.length + 1)) + raw.slice(delim);
  }
  const after = parseEdgeString(out);
  if ("error" in after) return null;
  const a = before.edge;
  const b = after.edge;
  const same = (x: unknown, y: unknown): boolean => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
  if (b.from !== a.to || b.to !== a.from) return null;
  if (!same(a.kind, b.kind) || !same(a.tags, b.tags) || !same(a.label, b.label) || !same(a.style, b.style)) {
    return null;
  }
  return out;
}
