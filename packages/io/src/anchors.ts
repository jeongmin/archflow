/**
 * Anchor graph: the only place that knows "how many aliases this anchor has, and where" (ADR 0006,
 * backlog #56).
 *
 * ## Why it is needed
 *
 * YAML anchors (`&a`) and aliases (`*a`) are like Excel's `=A1` references. This editor keeps two
 * ledgers: core (memory) and io (text). In edits touching anchored values, **the two ledgers say
 * different things**: core's `node.set` changes one node, but if io replaces the anchor
 * **definition**, every alias site changes.
 *
 * Until then anchor handling had grown ad hoc rules wherever it collided, six sets of them, and they
 * contradicted each other: in the same document, removal was **rejected** if a flow sequence had 2
 * items but **silently done** if it had 1. There was one root cause: **nobody knew how many aliases
 * there were.** Knowing that turns six rules into one:
 *
 *   > An anchor definition whose alias remains **outside** the edit span is neither deleted nor
 *   > replaced.
 *
 * ## Why io owns it
 *
 * An anchor is a **source representation** concept with byte offsets, and core does not know bytes
 * (01-schema §7.3: "anchors are expanded at parse time, so they are unrelated to the schema"). No
 * anchor concept goes into core.
 *
 * ## Why a side table: reference sharing cannot be relied on
 *
 * `toJS()` gives aliases as **the same JS object** (measured). So it is tempting to decide "same
 * reference means alias", but `structuredClone` (applyOps), field assignment and a JSON round trip
 * **silently break** that sharing. It is an invisible invariant, written nowhere in the types as
 * "this value may be shared", the kind that has burned this repo repeatedly. Extract it explicitly
 * and carry it explicitly.
 */
import * as YAML from "yaml";

type YamlDocument = YAML.Document;

/** A place with an anchor definition or an alias. */
export interface AnchorSite {
  /** **Same coordinates** as diagnostic `path` (R34): `["nodes", 0, "style"]`. Used by sourcemap. */
  path: readonly (string | number)[];
  /** The node range `[start, end)` at that place. */
  range: readonly [number, number];
}

export interface AnchorEntry {
  name: string;
  definition: AnchorSite;
  /**
   * The span of the `&name` **token itself**. It is **outside** the node range, so it has to be kept
   * separately: this is exactly the mechanism of #39 (an insert hijacks the anchor) and #53 (a removal
   * leaves the anchor and creates a `""` key).
   *
   * `null` = **opaque**. The token could not be pinned down (irregular notation). Edits involving that
   * anchor are rejected conservatively: bytes are not moved in ignorance.
   */
  token: readonly [number, number] | null;
  /** The `*name` sites, in document order. */
  aliases: readonly AnchorSite[];
}

export interface AnchorGraph {
  /**
   * Anchor definitions, **in document order**. Unresolved aliases (a `*x` without a definition) belong
   * to the parser and the corruption guard, so they are not here.
   *
   * This is **not** a map keyed by name: defining the same name twice makes YAML raise neither error
   * nor warning (measured), and an alias binds to **the nearest definition before it**. With a map, one
   * definition silently vanishes and the "does deleting this definition orphan an alias" verdict is
   * wrong: deleting the first definition would pass despite cutting off the aliases in between.
   */
  entries: readonly AnchorEntry[];
  /** Length of the source it was derived from: cheaply catches the mistake of using a stale graph. */
  sourceLength: number;
}

const EMPTY: AnchorGraph = { entries: [], sourceLength: -1 };

/** Graph of a document with no anchors at all (shared, no allocation). */
export function emptyAnchorGraph(): AnchorGraph {
  return EMPTY;
}

/**
 * A copy of `[from, to)` with comments overwritten by spaces.
 *
 * **Skipping comments after running into them is not enough**: if **the last token** of a comment is
 * a `&x` of the same name, the backward scan picks that one inside the comment first
 * (`- &x # ref &x`). Inserting or removing at that offset yields **valid YAML**, so the corruption guard stays
 * silent and the new item is eaten by the comment and silently disappears (measured). So comments are
 * erased **before** scanning.
 *
 * `#` can be part of an anchor **name** (`&a#b` is valid: only whitespace and `,[]{}` end a name), so
 * only a **`#` preceded by whitespace** counts as a comment. No quotes can occur in the props area,
 * so quote state tracking is unnecessary.
 */
function maskComments(src: string, from: number, to: number): string {
  const buf = src.split("");
  let i = from;
  while (i < to) {
    if (src[i] === "#" && (i === 0 || /\s/.test(src[i - 1] ?? ""))) {
      while (i < to && src[i] !== "\n") buf[i++] = " ";
    } else i++;
  }
  return buf.join("");
}

/**
 * Finds the span of the `&name` token by scanning backward **before** the node range.
 *
 * Using `srcToken.props` was tried, but it is `undefined` at node level (measured on 16 kinds). Only
 * whitespace, newlines, tags and comments can come between the range and the anchor, so it skips
 * those going backward. A forward tokenizer cannot be used: verbatim tags (`!<tag:e.com,1:t>`)
 * contain `,`·`:`, and the anchor of a block map's first key is **outside** the container range, so
 * no left boundary can be set.
 *
 * **`null` (opaque) if the name found differs from `node.anchor`**: the scanner got confused, and
 * rejecting conservatively is better than cutting bytes at a wrong offset. This self-check is the
 * safety net for irregular notations (the only opaque case measured: `m: &mm\n  &k key: v`, where
 * the map range starts after the first key anchor, so `&k` is met first).
 */
/**
 * Walks the **props tokens** (anchor `&x`, tag `!!str`) before the node range from the back.
 *
 * The two can come in either order (`&x !!str` and `!!str &x` are both valid), with comments and
 * newlines in between. The walk stops at anything that is not a prop.
 */
function scanProps(src: string, node: YAML.Node): { anchor: [number, number] | null; earliest: number } | null {
  if (node.range == null) return null;
  const at = node.range[0];
  // 512 chars is plenty for tags, comments and indentation. Beyond that it is irregular: opaque.
  const floor = Math.max(0, at - 512);
  const v = maskComments(src, floor, at);
  let anchor: [number, number] | null = null;
  let earliest = at;
  let i = at;
  while (i > floor) {
    while (i > floor && /\s/.test(v[i - 1] ?? "")) i--;
    let j = i;
    // Up to the token start. Only **whitespace and `,[]{}` end** an anchor name (measured, sweep of 33
    // characters), so stop at that set. Looking at whitespace only, `[` in `[&x one]` gets swallowed.
    while (j > floor && !/[\s[\]{},]/.test(v[j - 1] ?? "")) j--;
    if (j === i) break;
    const head = v[j] ?? "";
    if (head !== "&" && head !== "!") break; // not a prop: stop here
    /**
     * Token boundary: **double defense**. The token scan above already stops at `[\s[\]{},]`, so
     * `before` here is effectively always in that set, and when a mutant sweep removed this check
     * **no test failed** (= unreachable today). It is kept because if the stop set of the scan is
     * narrowed later, this becomes the only defense. `,`·`[`·`{` are contexts flow notation really uses
     * and must not be left out (`[&x one]`, `[one,&x two]` with no space after the comma, `{&k a: 1}`),
     * and `?` is for explicit keys (`? &k key`).
     */
    const before = j === 0 ? "\n" : (v[j - 1] ?? "\n");
    if (!/[\s[{,\-:?]/.test(before)) break;
    if (head === "&") anchor = [j, i];
    earliest = j;
    i = j;
  }
  return { anchor, earliest };
}

export function anchorTokenSpan(src: string, node: YAML.Node): readonly [number, number] | null {
  const name = node.anchor;
  if (name === undefined) return null;
  const props = scanProps(src, node);
  if (props?.anchor == null) return null;
  // **Self-check**: a different name means the scanner got confused. Fall back to opaque.
  return src.slice(props.anchor[0], props.anchor[1]) === `&${name}` ? props.anchor : null;
}

/**
 * **Start of the space this node occupies**: before its props (anchor, tag) if any, else the range
 * start.
 *
 * Leaving props behind when deleting an item **rebinds them to the next item**. An anchor changes
 * what aliases mean, and a tag changes the type (measured: deleting x from
 * `[!!map {id: x}, {id: y}]` gives `[!!map {id: y}]`, so y inherits the tag). Both results are valid
 * YAML, so it is a quiet change that neither the corruption guard nor diagnostics report.
 */
export function nodeStartWithProps(src: string, node: YAML.Node): number {
  const props = scanProps(src, node);
  return props?.earliest ?? node.range?.[0] ?? 0;
}

/**
 * Converts the `(key, path)` of `YAML.visit` into diagnostic `path` coordinates.
 *
 * The visit path mixes containers and Pairs, as in `Document > YAMLMap > Pair > YAMLSeq …`. What we
 * want is `["nodes", 0, "style"]`, so **a Pair folds into one key name and a sequence into one
 * index**. If a key is not a scalar (complex key), no path can be built for that branch: `null`.
 */
function pathOf(key: unknown, path: readonly unknown[]): (string | number)[] | null {
  const out: (string | number)[] = [];
  for (let i = 1; i < path.length; i++) {
    const parent = path[i - 1];
    const cur = path[i];
    if (YAML.isPair(cur)) continue; // The Pair itself creates no coordinate: resolved as the key in the next step
    if (YAML.isPair(parent)) {
      const k = (parent as YAML.Pair).key;
      if (!YAML.isScalar(k) || typeof k.value !== "string") return null;
      out.push(k.value);
    } else if (YAML.isSeq(parent)) {
      const idx = (parent as YAML.YAMLSeq).items.indexOf(cur as never);
      if (idx < 0) return null;
      out.push(idx);
    }
  }
  // The last step: the key if the visited node is a Pair value, the index if it is a sequence item.
  const last = path[path.length - 1];
  if (YAML.isPair(last)) {
    const k = (last as YAML.Pair).key;
    if (!YAML.isScalar(k) || typeof k.value !== "string") return null;
    out.push(k.value);
  } else if (typeof key === "number") {
    out.push(key);
  }
  return out;
}

const rangeOf = (n: YAML.Node): readonly [number, number] | null =>
  n.range == null ? null : [n.range[0], n.range[1]];

/**
 * Extracts anchors and aliases from a document in one pass.
 *
 * **Caller contract**: each io op must extract anew from **the `ydoc` it has just parsed**. Within an
 * op batch the source changes with every op, so a graph built outside is always stale. The store, on
 * the other hand, extracts once from the committed source and carries it in the snapshot
 * (read-only).
 */
export function extractAnchorGraph(doc: YamlDocument, source: string): AnchorGraph {
  const defs: { name: string; site: AnchorSite; token: readonly [number, number] | null }[] = [];
  const aliases: { name: string; site: AnchorSite }[] = [];

  YAML.visit(doc, {
    Node(key, node, path) {
      if (node.anchor === undefined) return;
      const range = rangeOf(node);
      const p = pathOf(key, path);
      if (range === null || p === null) return;
      defs.push({ name: node.anchor, site: { path: p, range }, token: anchorTokenSpan(source, node) });
    },
    Alias(key, node, path) {
      const range = rangeOf(node);
      const p = pathOf(key, path);
      if (range === null || p === null) return;
      aliases.push({ name: node.source, site: { path: p, range } });
    },
  });
  if (defs.length === 0) return EMPTY;

  // An alias binds to the **nearest same-name definition before it** (measured:
  // `&x 1 / *x / &x 2 / *x` → the first alias is 1, the second 2). The anchor token position is the real start of the
  // definition, so compare by it, substituting the value range when opaque (token unknown).
  const startOf = (d: (typeof defs)[number]): number => d.token?.[0] ?? d.site.range[0];
  const bucket = new Map<number, AnchorSite[]>();
  for (const a of aliases) {
    let best = -1;
    let bestAt = -1;
    defs.forEach((d, i) => {
      if (d.name !== a.name) return;
      const at = startOf(d);
      if (at < a.site.range[0] && at > bestAt) {
        best = i;
        bestAt = at;
      }
    });
    if (best < 0) continue; // no preceding definition = unresolved: the parser and corruption guard own it
    const list = bucket.get(best) ?? [];
    list.push(a.site);
    bucket.set(best, list);
  }

  const entries: AnchorEntry[] = defs.map((d, i) => ({
    name: d.name,
    definition: d.site,
    token: d.token,
    aliases: bucket.get(i) ?? [],
  }));
  return { entries, sourceLength: source.length };
}

/**
 * Does this edit span swallow an anchor definition **while an alias remains outside the span**: the
 * single predicate of the six guards.
 *
 * `[start, end)` is the section to be deleted or replaced. If the definition is inside and an alias
 * outside, after the edit that alias either loses the definition it resolves to (→ parser error) or
 * rebinds to the wrong one (→ **silent change of meaning**). The latter is the dangerous one: the
 * corruption guard lets valid YAML through.
 *
 * If definition and alias are **both** inside the span, the whole thing disappears, so it is safe
 * (subtree deletion is that case).
 */
export function danglingAliases(
  graph: AnchorGraph,
  start: number,
  end: number,
): readonly { name: string; site: AnchorSite }[] {
  const out: { name: string; site: AnchorSite }[] = [];
  for (const e of graph.entries) {
    const defInside = e.definition.range[0] >= start && e.definition.range[1] <= end;
    // If the token is in the span, the definition stops being an anchor: the alias is left unresolved.
    const tokenInside = e.token !== null && e.token[0] >= start && e.token[1] <= end;
    if (!defInside && !tokenInside) continue;
    for (const site of e.aliases) {
      if (site.range[0] >= start && site.range[1] <= end) continue; // disappear together
      out.push({ name: e.name, site });
    }
  }
  return out;
}

/** If the node at this offset has an anchor token, the offset before the token; otherwise as is. */
export function anchorAwareStart(graph: AnchorGraph, nodeStart: number): number {
  for (const e of graph.entries) {
    if (e.definition.range[0] === nodeStart && e.token !== null) return e.token[0];
  }
  return nodeStart;
}

/** The anchor entry on this node range, if any. Used by opacity checks and span extension. */
export function anchorAt(graph: AnchorGraph, nodeStart: number): AnchorEntry | null {
  for (const e of graph.entries) {
    if (e.definition.range[0] === nodeStart) return e;
  }
  return null;
}
