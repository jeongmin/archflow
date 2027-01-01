/**
 * YAML Document round trip + applying DocPatchOps to the source (WP2, schema §10).
 *
 * Principle (§10 / P6): never deserialize to a JS object and re-serialize. An edit modifies **only
 * the target path in the source text**, minimal-invasively, preserving comments, key order, quotes
 * and flow/block style. It is implemented as **range-based string splicing** using the source offsets
 * (`.range`) that eemeli/yaml's Document (AST) provides for each node: untouched regions stay byte
 * for byte. A pure roundtrip goes through the CST (concrete syntax tree) to guarantee byte identity.
 */
import * as YAML from "yaml";
import { detectEol } from "./eol.js";
import { danglingAliases, extractAnchorGraph, nodeStartWithProps, type AnchorGraph } from "./anchors.js";
import { planAnchorWrite, type WriteTarget } from "./anchorwrite.js";
import {
  parseEdgeString,
  serializeEdgeString,
  edgeStringFieldSpan,
  reverseEdgeString,
  reverseEdgeDef,
  canonicalJson,
  deriveEdgeId,
  validate,
  KNOWN_KEYS,
  isValidInsertIndex,
  type DocPatchOp,
  type Diagnostic,
  type NodeDef,
  type EdgeDef,
  type ViewDef,
} from "@archflow/core";

type YamlDocument = YAML.Document;
type YNode = YAML.Node | YAML.Pair;

// ══════════════════════════════════════════════════════════════════
// Public API
// ══════════════════════════════════════════════════════════════════

/** Parse result: `data` is the plain value for core.validate, `doc` the Document (AST) for editing. */
export function parseDocument(source: string): { data: unknown; doc: YamlDocument } {
  const doc = YAML.parseDocument(source, { keepSourceTokens: true });
  return { data: doc.toJS(), doc };
}

/** Document → string (re-serializes the Document. Use roundtrip to preserve bytes). */
export function serialize(doc: YamlDocument): string {
  return doc.toString();
}

/**
 * Parse, then stringify as is: **byte-identical** (comments, key order, quotes and alignment spaces
 * preserved). Being a CST round trip, it has none of the flow reformatting loss of Document.toString.
 */
export function roundtrip(source: string): string {
  const tokens = Array.from(new YAML.Parser().parse(source));
  let out = "";
  for (const t of tokens) out += YAML.CST.stringify(t as Parameters<typeof YAML.CST.stringify>[0]);
  return out;
}

/**
 * Applies a list of DocPatchOps to the source minimal-invasively. Re-parses between ops (to avoid
 * stale offsets).
 *
 * Each op's result is read back, and **it throws if a YAML error appears that the input did not
 * have**. Range-based splicing can produce invalid edits depending on the notation (block/flow,
 * indentation, anchors, comments), and the lenient re-parse lets such corruption pass without
 * diagnostics: fail instead of returning a silently broken source. Errors the input already had are
 * subtracted as a baseline, so editing a broken document is not itself blocked.
 */
export function applyOpsToSource(source: string, ops: DocPatchOp[]): string {
  return applyOpsToSourceReported(source, ops).source;
}

/** What the edit did to the source: things the UI can report afterwards. */
export interface SourcePatchReport {
  /**
   * **Number of alias sites that had a literal put in by expansion.** Non-zero means this edit broke
   * YAML anchor sharing, a result the user cannot see on screen, so they must be told (ADR 0006
   * Phase 2).
   *
   * **Deleted** alias pairs are not counted: the user asked for that, so it is no surprise. That is why
   * io reports only "I expanded" instead of the store counting the drop in aliases in the graph.
   */
  expandedAliases: number;
}

export function applyOpsToSourceReported(
  source: string,
  ops: DocPatchOp[],
): { source: string; report: SourcePatchReport } {
  const baseline = yamlErrorCodes(source);
  const report: SourcePatchReport = { expandedAliases: 0 };
  let src = source;
  for (const op of ops) {
    const next = applyOneToSource(src, op, ops, report);
    const introduced = newErrorCodes(yamlErrorCodes(next), baseline);
    if (introduced.length > 0) {
      throw new SourcePatchError(`The patch would corrupt the source (${op.op}): ${introduced.join(", ")}`);
    }
    src = next;
  }
  return { source: src, report };
}

/** YAML error codes of a source, including the state where no value can be produced. */
function yamlErrorCodes(src: string): string[] {
  const doc = YAML.parseDocument(src, { keepSourceTokens: true });
  const codes = doc.errors.map((e) => e.code as string);
  try {
    doc.toJS();
  } catch {
    // Unresolved aliases and the like: not caught in errors, but the document cannot be read.
    codes.push("UNREADABLE");
  }
  return codes;
}

/** What is left of after once baseline is subtracted as a multiset (extra copies of a code count as new). */
function newErrorCodes(after: string[], baseline: string[]): string[] {
  const remaining = [...baseline];
  const introduced: string[] = [];
  for (const code of after) {
    const at = remaining.indexOf(code);
    if (at >= 0) remaining.splice(at, 1);
    else introduced.push(code);
  }
  return introduced;
}

/** A half-open range `[start, end)` of the source text. */
export interface SourceSpan {
  start: number;
  end: number;
}

/**
 * id → the source range its definition occupies. The source map used by selection sync (03-ux §2.2).
 *
 * Nodes cover both containers and leaves (recursing into descendants); edges are the `edges` items.
 * Edge keys are built by the same rule as `deriveEdgeId` (R26 `{from}->{to}~{n}`), so they line up
 * with the EdgeId of scene/model.
 *
 * The range uses **`value-end`** of `[start, value-end, node-end]` in `Node.range`: the third value
 * includes trailing comments and blank lines, and using it makes the highlight bleed into the next
 * item.
 */
export interface SourceMap {
  nodes: Map<string, SourceSpan>;
  edges: Map<string, SourceSpan>;
  /**
   * Nodes that cannot be edited directly in the source because the item is an **alias**
   * (`nodes: [*tpl]`), including descendants inside the alias.
   *
   * These nodes are in `nodes` too (the span is the alias site, backlog #57). Selection sync only has
   * to point at the alias site, but the writing side cannot write there: writing would change the
   * definition (`x-tpl:`). So the store's `writableNodes` subtracts this set from `nodes`.
   */
  aliasedNodes: Set<string>;
}

export function buildSourceMap(source: string): SourceMap {
  const nodes = new Map<string, SourceSpan>();
  const edges = new Map<string, SourceSpan>();
  const aliasedNodes = new Set<string>();
  let doc: YamlDocument;
  try {
    doc = YAML.parseDocument(source, { keepSourceTokens: true });
  } catch {
    return { nodes, edges, aliasedNodes }; // an empty map while the source is broken: only the highlight disappears
  }

  /**
   * `viaAlias` is the alias site when this sequence was reached **through an alias**.
   *
   * An alias item (`- *tpl`) resolves the definition to read id and children, but gives the **alias
   * site** as its span (backlog #57). Giving the definition site would highlight the `x-tpl:` line,
   * whereas what the user picked on the canvas is that place inside `nodes`. Descendants inside the
   * alias get the same alias site too: they have no place of their own in the source. When parent and
   * descendants share a span, `findSpanOwner` picks the parent, scanned first (exact tie rule).
   */
  const walk = (seq: unknown, viaAlias: SourceSpan | null): void => {
    if (!YAML.isSeq(seq)) return;
    for (const raw of seq.items) {
      let item: unknown = raw;
      let shared = viaAlias;
      if (YAML.isAlias(raw)) {
        const r = (raw as YAML.Node).range;
        if (!r) continue;
        item = raw.resolve(doc);
        shared ??= { start: r[0], end: r[1] };
      }
      if (!YAML.isMap(item)) continue;
      const id = getStr(item, "id");
      const r = (item as YAML.Node).range;
      const span = shared ?? (r ? { start: r[0], end: r[1] } : null);
      if (id && span) {
        nodes.set(id, span);
        if (shared) aliasedNodes.add(id);
      }
      const children = item.items.find((p) => keyName(p) === "children");
      if (children) walk(children.value, shared);
    }
  };
  walk(doc.get("nodes", true), null);

  for (const info of edgeInfos(doc)) {
    const r = (info.item as YAML.Node).range;
    if (r) edges.set(info.id, { start: r[0], end: r[1] });
  }
  return { nodes, edges, aliasedNodes };
}

/** Result of the reverse lookup of `buildSourceMap`. */
export interface SpanOwner {
  kind: "node" | "edge";
  id: string;
}

/**
 * Source position → the **innermost** definition enclosing it (03-ux §2.2, source → canvas).
 *
 * A container span wraps all its descendants, so a position inside a child belongs to both; picking
 * the narrower one implements "innermost". Node and edge spans do not overlap (edges are only under
 * `edges:`), so there is no equal-width contest between them.
 *
 * **Line specificity first, then character hit.** A span is a YAML **value range**, so the `- `
 * bullet, indentation and trailing comment fall outside it, while the highlight is **per line** (§2.2
 * requires "a background for the whole block"). Judging by characters only, the selection was cleared
 * the moment Home was pressed inside a highlighted line: measured in review on all 32 definitions of
 * the fixture, and on both Home and End for edges. So candidates are chosen like this:
 *
 * 1. **Eligibility**: definitions whose span's **line range** contains the position (wider than the
 *    character range: it attributes the bullet, indentation, line end and trailing comment to that
 *    line's definition).
 * 2. Narrow to **the smallest line range**. This is the core of "innermost": a parent container
 *    covers the descendant lines too, so it is always wider. (Checking the character hit first does
 *    not work: a child's bullet position is **inside** the parent's character range, so the parent
 *    wins. Measured: Home on `- id: svcs` gave `app-server`.)
 * 3. Within those, prefer a **character hit**, then the narrower character range. This step separates
 *    flow sequences with several siblings on one line (`children: [{id: aa}, {id: bb}]`).
 *
 * `end` is **exclusive**: a block node's end points past the newline, so a caret on the first
 * character of the next sibling does not pick up the previous item (in the highlight, the same
 * property showed up as bleeding into the sibling). A position belonging to no definition's lines
 * (`meta:`, `version:`, a blank line) is `null`, which the caller reads as deselect.
 */
export function findSpanOwner(map: SourceMap, pos: number, source: string): SpanOwner | null {
  let best: SpanOwner | null = null;
  let bestKey: [number, number, number] = [Infinity, Infinity, Infinity];

  const consider = (kind: "node" | "edge", id: string, span: SourceSpan): void => {
    const line = lineRangeOf(source, span);
    if (pos < line.start || pos >= line.end) return;
    const key: [number, number, number] = [
      line.end - line.start,
      pos >= span.start && pos < span.end ? 0 : 1,
      span.end - span.start,
    ];
    for (let i = 0; i < key.length; i++) {
      if (key[i]! < bestKey[i]!) break;
      if (key[i]! > bestKey[i]!) return;
      if (i === key.length - 1) return; // exact tie: keep the one scanned first (document order)
    }
    best = { kind, id };
    bestKey = key;
  };

  for (const [id, span] of map.nodes) consider("node", id, span);
  for (const [id, span] of map.edges) consider("edge", id, span);
  return best;
}

/** Widens the span to line boundaries: the end includes the newline, so an End-of-line caret fits too. */
function lineRangeOf(source: string, span: SourceSpan): SourceSpan {
  const start = source.lastIndexOf("\n", Math.max(0, span.start - 1)) + 1;
  // end is exclusive and on a block node points **past** the newline: step back one character to
  // catch the last line.
  const nl = source.indexOf("\n", Math.max(start, span.end - 1));
  return { start, end: nl === -1 ? source.length : nl + 1 };
}

/**
 * Checks a candidate source: where the edit pipeline (03-ux §2.1) asks "may I take this text as the
 * model?".
 *
 * Three layers are checked in order:
 * 1. The parse itself throws (cyclic alias etc.) → a single E000.
 * 2. YAML syntax errors (`doc.errors`) → E000 + the parser's `pos` as the span. **With broken syntax,
 *    schema validation is not run**: applying the schema to half-parsed data multiplies the errors
 *    into dozens (no version, no nodes, …) and buries the real cause.
 * 3. Schema and semantic validation (`core.validate`) + R4 tag loss detection → each diagnostic's
 *    `path` is resolved to a source range through the AST (`getIn(path).range`), the very conversion
 *    the `Diagnostic.path` comment anticipated.
 *
 * `ok` means "may this be committed?": a doc was produced and there are 0 diagnostics of severity
 * `error`. Warnings pass (the canvas pipeline does not block on warnings either).
 */
export interface SourceIssue {
  diagnostic: Diagnostic;
  /** Source range: null when it cannot be resolved (nothing parsed, or the path is unresolved). */
  span: SourceSpan | null;
}

export interface SourceCheck {
  ok: boolean;
  issues: SourceIssue[];
}

/** Suffix added when an error already in the baseline is downgraded to a warning. */
const PREEXISTING_NOTE = " (already present; does not block the change)";

export function checkSource(source: string, baselineSource?: string): SourceCheck {
  let ydoc: YamlDocument;
  let data: unknown;
  try {
    ydoc = YAML.parseDocument(source);
    data = ydoc.toJS();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      issues: [{ diagnostic: { code: "E000", severity: "error", message, path: [] }, span: null }],
    };
  }

  if (ydoc.errors.length > 0) {
    // Syntax errors the baseline (the currently committed source) **already had** are downgraded to
    // warnings, the same philosophy as the corruption guard (`applyOpsToSource`). Otherwise a file that
    // opens fine while carrying an error such as a duplicate key (the load path does not look at
    // `ydoc.errors`) becomes a document in which not even one character of a comment can be fixed from
    // the source panel (measured in review). Only **newly** introduced errors block the commit.
    const baseline = baselineSource === undefined ? [] : yamlErrorCodes(baselineSource);
    const budget = new Map<string, number>();
    for (const code of baseline) budget.set(code, (budget.get(code) ?? 0) + 1);

    let hasNew = false;
    const issues: SourceIssue[] = ydoc.errors.map((e) => {
      const left = budget.get(e.code as string) ?? 0;
      const preexisting = left > 0;
      if (preexisting) budget.set(e.code as string, left - 1);
      else hasNew = true;
      return {
        diagnostic: {
          code: "E000",
          severity: preexisting ? ("warning" as const) : ("error" as const),
          // Parser messages span several lines (code frame included), so take only the first: the span gives
          // the location.
          message: (e.message.split("\n")[0] ?? e.message) + (preexisting ? PREEXISTING_NOTE : ""),
          path: [],
        },
        span: spanForErrorPos(e.pos),
      };
    });
    if (hasNew) return { ok: false, issues };
    // All existing errors: go on to schema validation, carrying the warnings along.
    const rest = checkData(ydoc, data, source, baselineSource);
    return { ok: rest.ok, issues: [...issues, ...rest.issues] };
  }

  return checkData(ydoc, data, source, baselineSource);
}

/**
 * Counts, per code, the errors the baseline source **already had** (#55).
 *
 * A budget for **extending to semantic errors** the baseline downgrade that only syntax errors had.
 * Without it, a file that opens with a single E201 becomes **a document in which not even one
 * character of a comment can be fixed** from the source panel: exactly the failure mode already
 * fixed once on the syntax side (see the comment above). Counting the **number** per code matches the
 * syntax side too: comparing by path would misjudge a mere one-item shift as a "new error".
 */
function semanticErrorBudget(baselineSource: string | undefined): Map<string, number> {
  const budget = new Map<string, number>();
  if (baselineSource === undefined) return budget;
  try {
    const { diagnostics } = validate(YAML.parseDocument(baselineSource).toJS());
    for (const d of diagnostics) {
      if (d.severity !== "error") continue;
      budget.set(d.code, (budget.get(d.code) ?? 0) + 1);
    }
  } catch {
    // If the baseline does not even parse, the budget is 0: judge the candidate more strictly (the safe side).
  }
  return budget;
}

/** The second half of the check, after syntax passes: schema and semantic validation + R4 tag loss. */
function checkData(ydoc: YamlDocument, data: unknown, source: string, baselineSource?: string): SourceCheck {
  let doc: unknown;
  let diagnostics: Diagnostic[];
  try {
    ({ doc, diagnostics } = validate(data));
  } catch (err) {
    // validate is not defensive against half-typed states. Measured: TypeError on an object edge without
    // `to`, a scalar match.nodes and so on. Uncaught here, the edit pipeline dies with no indication
    // (unhandled rejection). It cannot give a position, so it only blocks the commit.
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      issues: [
        {
          diagnostic: {
            code: "E000",
            severity: "error",
            message: `Could not validate the document: ${message}`,
            path: [],
          },
          span: null,
        },
      ],
    };
  }
  // R4: the ` #tag` of an unquoted EdgeString is **silently lost** as a YAML comment. validate sees
  // only the parsed data, so it can only be caught here. The check runs on the **source text**
  // (Document.toString re-serializes, so quotes may differ). Same detector as the load path (studio load).
  const r4 = detectUnquotedEdgeTag(source);
  const all = [...diagnostics, ...r4];

  // Errors already in the baseline are downgraded to warnings: only **new** ones block the commit (#55).
  const budget = semanticErrorBudget(baselineSource);
  let hasNew = false;
  const issues = all.map((diagnostic) => {
    let shown = diagnostic;
    if (diagnostic.severity === "error") {
      const left = budget.get(diagnostic.code) ?? 0;
      if (left > 0) {
        budget.set(diagnostic.code, left - 1);
        // Even when downgraded it **must still be visible**: if it disappears the user loses what to fix.
        shown = { ...diagnostic, severity: "warning", message: diagnostic.message + PREEXISTING_NOTE };
      } else {
        hasNew = true;
      }
    }
    return { diagnostic: shown, span: spanForPath(ydoc, diagnostic.path) };
  });
  return { ok: doc !== undefined && !hasNew, issues };
}

/** Parser error `pos` (`[start, end]`, required by type but checked defensively) → span. An empty range is widened to 1 char. */
function spanForErrorPos(pos: unknown): SourceSpan | null {
  if (!Array.isArray(pos) || typeof pos[0] !== "number") return null;
  const start = pos[0];
  const end = typeof pos[1] === "number" ? pos[1] : start;
  return { start, end: Math.max(end, start + 1) };
}

/** Diagnostic `path` → source range. null when the path is not in the CST (e.g. created by normalization). */
function spanForPath(ydoc: YamlDocument, path: readonly (string | number)[]): SourceSpan | null {
  if (path.length === 0) return null;
  // Fall back in order: exact path → parent → …. validate's paths follow the normalized structure, so
  // the leaf may not exist in the source AST (e.g. a string shorthand normalized into an array).
  for (let n = path.length; n > 0; n--) {
    const node = ydoc.getIn(path.slice(0, n), true);
    if (YAML.isNode(node) && node.range) return { start: node.range[0], end: node.range[1] };
  }
  return null;
}

/**
 * R4: detects the case where ` #tag` in an unquoted EdgeString is lost as a YAML comment.
 * E.g. `- a -> b : k #tag` (no quotes) → error. `- "a -> b : k #tag"` → safe.
 */
export function detectUnquotedEdgeTag(source: string): Diagnostic[] {
  const out: Diagnostic[] = [];
  const doc = YAML.parseDocument(source, { keepSourceTokens: true });
  const edges = doc.get("edges", true);
  if (!YAML.isSeq(edges)) return out;
  edges.items.forEach((item, i) => {
    const range = (item as YAML.Node).range;
    if (!range) return;
    const raw = source.slice(range[0], range[2]).replace(/\r?\n$/, "");
    const trimmed = raw.trimStart();
    // A quoted EdgeString is safe: #tag stays inside the value.
    if (trimmed.startsWith('"') || trimmed.startsWith("'")) return;
    // Unquoted + ` #<tagchar>` → that `#…` is a tag lost as a YAML comment.
    if (/\s#[A-Za-z0-9_-]/.test(raw)) {
      out.push({
        code: "E106",
        severity: "error",
        message: 'The " #tag" in an unquoted EdgeString is lost as a YAML comment; wrap the edge in quotes',
        path: ["edges", i],
        hint: 'Example: `- "a -> b : kind #tag"` (quote the whole item)',
      });
    }
  });
  return out;
}

// ══════════════════════════════════════════════════════════════════
// Source splice infrastructure
// ══════════════════════════════════════════════════════════════════

interface Edit {
  start: number;
  end: number;
  text: string;
}

/** Applies non-overlapping edits from the back (largest offset first), so earlier offsets do not shift. */
function applyEdits(src: string, edits: Edit[]): string {
  const sorted = [...edits].sort((a, b) => b.start - a.start);
  let out = src;
  for (const e of sorted) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

function lineStartOf(src: string, offset: number): number {
  let i = offset;
  while (i > 0 && src[i - 1] !== "\n") i--;
  return i;
}

/** Number of consecutive spaces from the start of the line (= indent width). */
function leadingSpaces(src: string, lineStart: number): number {
  let i = lineStart;
  while (i < src.length && src[i] === " ") i++;
  return i - lineStart;
}

function columnOf(src: string, offset: number): number {
  return offset - lineStartOf(src, offset);
}

function pad(n: number): string {
  return " ".repeat(Math.max(0, n));
}

/** The line terminator (`\r\n`/`\n`) just before offset. Empty string if none. */
function trailingEol(src: string, end: number): string {
  if (src[end - 1] !== "\n") return "";
  return src[end - 2] === "\r" ? "\r\n" : "\n";
}

/**
 * Edit that replaces a node with a one-line flow value (keyless places such as sequence items).
 *
 * A block-style node includes its trailing line terminator in the range, so swapping in flow text
 * without a terminator glues the next sibling item onto the value line and breaks the document. The
 * original terminator is put back (CRLF preserved). Flow collections and plain or quoted scalars have
 * no terminator in the range, so they are unaffected.
 */
function replaceValueEdit(src: string, node: YNode, text: string): Edit {
  const r = requireRange(node);
  return { start: r[0], end: r[1], text: text + trailingEol(src, r[1]) };
}

/**
 * Edit that replaces the value of a map pair.
 *
 * If the value has width on the same line as the key, replace it in place (surrounding bytes are
 * preserved). The other two cases swap everything **from right after the colon** to the value end in
 * one go, so the value always lands on the key line (when the `blockBody` branch below, which
 * rewrites a block value as block, does not take it, i.e. when falling back to flow):
 *  - A block collection value starts on the line after the key. YAML allows a block sequence in the
 *    **same column** as the key (`- a` in the same column under `tags:`), and flow text placed there
 *    is not a valid mapping value. Pulling the value up to the key line makes it valid whatever the
 *    indentation style.
 *  - The value node of a valueless key (`layout:`) has width 0, so an in-place replacement sticks to
 *    the colon (`layout:{...}`).
 *
 * **For a width-0 value, only insert right after the colon** (backlog #11). When a valueless key has
 * an end-of-line comment (`label: # todo`), the range start of the null value the parser gives is at
 * the `#`, so pushing `end` to the end of that range eats the space between the colon and `#` and
 * **the comment is absorbed into the value**: `node.set label "L"` produces `label: L# todo`, read as
 * the value `"L# todo"` (0 YAML errors, passes the corruption guard, diverges in meaning from
 * `core.applyOps`). Insertion alone leaves the comment **in its original place with its original
 * spacing**.
 *
 * **Given `blockBody`, a block value is rewritten as block** (#51). That branch swaps only
 * `[valR[0], valR[1])`, so it **does not touch the key line at all**: whatever sat between the colon
 * and the value (an end-of-line comment `# hand-tuned value`, an anchor `&p`, a tag `!!map`) stays.
 * Their silent disappearance until now was the substance of #51 (measured: all three vanished, and
 * with 0 re-parse errors the corruption guard stayed silent). A flow value is replaced in place on
 * the same line, so it survived: the loss was an asymmetry of block values only.
 *
 * The end is **`valR[1]`** (not `valR[2]`). A following comment in the **same column** as the value
 * lies in `r1..r2` and survives today too (measured `[48,64,84]`), and a comment **deeper** than the
 * value lies inside `r0..r1` and is erased today too: this branch changes neither.
 */
function replacePairValueEdit(
  src: string,
  pair: YAML.Pair,
  text: string,
  /** Body lines to rewrite as block. `null` falls back to the existing flow path. */
  blockBody?: (col: number, step: number) => string[] | null,
): Edit {
  const keyR = requireRange(pair.key as YNode);
  const valR = pair.value ? requireRange(pair.value as YNode) : null;
  const sameLine = valR !== null && lineStartOf(src, keyR[0]) === lineStartOf(src, valR[0]);

  // ── Block preservation (#51). `sameLine` filters out both block scalars (`label: |-`) and alias
  // sites: in both the range starts on the key line (measured). A width-0 value (`position:`) is
  // excluded because it must stay under the #11 rule of inserting right after the colon.
  //
  // **These three are redundant with each other**: in a mutant sweep, removing any one of them
  // survives (the others cover each). The combination that really breaks the protection is `!sameLine`
  // + `!isAlias` + switching the decision source to `old`, **together**; then a block body lands in the
  // alias site and a test catches it. The failure path is quiet (a wrongly indented block gives 0
  // re-parse errors), so the redundancy is kept.
  if (blockBody !== undefined && valR !== null && !sameLine && valR[1] > valR[0] && !YAML.isAlias(pair.value)) {
    const col = columnOf(src, valR[0]);
    const keyCol = columnOf(src, keyR[0]);
    // The indent width is **the one this document used** (no 2-space assumption). In the notation where
    // a block sequence sits in the same column as its key the width is 0 and cannot be measured, so only
    // then it is 2.
    const lines = blockBody(col, col > keyCol ? col - keyCol : 2);
    if (lines !== null) {
      const eol = trailingEol(src, valR[1]);
      // With no newline at the end of the file (`eol === ""`), find the terminator between lines from the
      // whole document: this neither creates a new newline at the end of the file nor mixes LF into a CRLF
      // document (R32).
      const sep = eol === "" ? detectEol(src) : eol;
      // Line 0 is bare: the source already has the indentation before `valR[0]` (same as
      // `serializeSeqItem`).
      const body = lines.map((l, i) => (i === 0 ? l.slice(col) : l)).join(sep);
      return { start: valR[0], end: valR[1], text: body + eol };
    }
  }

  if (sameLine && valR[1] > valR[0]) {
    return { start: valR[0], end: valR[1], text: text + trailingEol(src, valR[1]) };
  }
  const colon = colonAfterKey(src, keyR);
  const zeroWidth = valR === null || valR[1] <= valR[0];
  const end = zeroWidth ? colon + 1 : Math.max(colon + 1, valR[1]);
  return { start: colon + 1, end, text: ` ${text}${trailingEol(src, end)}` };
}

/** Offset of the `:` after the key range. */
function colonAfterKey(src: string, keyR: readonly [number, number, number]): number {
  const colon = src.indexOf(":", keyR[1]);
  if (colon < 0) throw new SourcePatchError("Could not find ':' after the key");
  return colon;
}

class SourcePatchError extends Error {}

// ── Value serialization (flow inline) ──────────────────────────────

/** Any value → YAML flow inline string (position etc.). Uses JSON quoting when in doubt, for safety. */
function yamlFlow(v: unknown): string {
  if (v === null || v === undefined) return "null";
  const t = typeof v;
  if (t === "number") return Number.isFinite(v as number) ? String(v) : "null";
  if (t === "boolean") return String(v);
  if (t === "string") return plainOrQuoted(v as string);
  if (Array.isArray(v)) return "[" + v.map(yamlFlow).join(", ") + "]";
  if (t === "object") {
    const entries = Object.entries(v as Record<string, unknown>).filter(([, val]) => val !== undefined);
    return "{" + entries.map(([k, val]) => `${plainOrQuoted(k)}: ${yamlFlow(val)}`).join(", ") + "}";
  }
  return "null";
}

/**
 * `{x,y}` (vec2) or `{w,h}` (size) → a 2-element array in the order the schema defines. Anything else
 * gives `null`.
 *
 * Accepted **only with exactly two keys**: folding `{x, y, z}` into an array loses `z`. Accepting only
 * finite numbers is for the same reason (`yamlFlow` writes a non-finite number as `null`, so folding
 * into an array would give `[null, null]` and break the schema's `prefixItems: number`; that case is
 * left to the existing path).
 */
function numberPairOf(v: unknown): [number, number] | null {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).length !== 2) return null;
  for (const [a, b] of [
    ["x", "y"],
    ["w", "h"],
  ] as const) {
    const va = o[a];
    const vb = o[b];
    if (typeof va === "number" && typeof vb === "number" && Number.isFinite(va) && Number.isFinite(vb)) {
      return [va, vb];
    }
  }
  return null;
}

/** Is it written as a 2-element number sequence: `[280, 20]` or block `- 280 / - 20`. */
function isNumberPairSeq(n: unknown): boolean {
  return (
    YAML.isSeq(n) &&
    n.items.length === 2 &&
    n.items.every((it) => YAML.isScalar(it) && typeof it.value === "number")
  );
}

/**
 * Writes the new value **in the notation that was already there**. Falls back to `yamlFlow` when it
 * cannot be kept.
 *
 * What happened while this was missing (backlog #50): `yamlFlow` looks only at the shape of the JS
 * value, so **dragging once** on the canvas a node with the `position: [280, 20]` shorthand (the
 * second form of the schema's `vec2`) turned it into `position: {x: …, y: …}` and undo could not
 * restore it: a violation of P1 (minimal intrusion) and P6 (byte preservation), and the fixture had
 * three such nodes. The semantic equivalence property test looks only at doc equality, so it was
 * silent. The same defect was in `size: [w, h]` and in **each position inside a `waypoints` array**.
 *
 * To be clear about what is kept and what cannot be:
 * - **The collection kind is kept**: a position pair written as a sequence goes out as a sequence, a
 *   map as a map.
 * - **block/flow style is not kept here**: this function's contract is to return **one line**. Block
 *   is handled by `blockLines` (#51), and each of its leaves calls this function again.
 *
 * This file already applies the same principle elsewhere: *"if the sequence itself is flow, that is
 * the notation a person chose"* in `fillEmptySeqEdit`, and the EdgeString keep or downgrade in
 * `edgeStringIfExpressible`.
 */
function styledValue(old: unknown, v: unknown): string {
  const pair = numberPairOf(v);
  if (pair !== null && isNumberPairSeq(old)) return `[${pair[0]}, ${pair[1]}]`;
  // Arrays recurse item by item: for cases where the notation is **inside**, such as
  // `waypoints: [[100, 200], …]`.
  if (Array.isArray(v) && YAML.isSeq(old)) {
    return "[" + v.map((item, i) => styledValue(old.items[i], item)).join(", ") + "]";
  }
  return yamlFlow(v);
}

/**
 * Is it a collection written as block: the parser gives `undefined` for block and `true` for flow
 * (`false` never comes).
 */
function isBlockCollection(n: unknown): n is YAML.YAMLMap | YAML.YAMLSeq {
  return (YAML.isMap(n) || YAML.isSeq(n)) && n.flow !== true;
}

/**
 * Rewrites a value written as block **as block**: an array of lines. `null` if it cannot or should
 * not (the caller then uses flow).
 *
 * The vertical counterpart of `styledValue` keeping the collection **kind** (#50 → #51). The notation
 * must be judged from **the node at the place being written** (`pair.value`): the `old` used by
 * `styledValue` is, for an alias, the resolved *definition* node, which knows nothing of the position
 * (measured: an alias pair has its value on the key line, so inserting several lines breaks at once).
 *
 * - `col`  = the column where this collection's content goes. Line 0 is returned indented too; the
 *   caller does the bare handling.
 * - `step` = indent width when going down one map level. It is **measured from the document**, so a
 *   4-space document stays 4-space. A sequence item is structurally `col + 2` because `- ` is exactly
 *   2 columns (whatever the document's taste).
 * - Leaves and flow branches are delegated to `styledValue` → the notation preservation of #50 holds
 *   all the way inside.
 * - **An empty collection gives `null`**: leaving just `tags:` parses as `null`, not `[]`.
 * - If there are more items than in the source, `old.items[i]` does not exist and they go out through
 *   `yamlFlow` (the same concession as the `waypoints` precedent).
 *
 * **Comments and anchors inside a block value cannot be kept**: it is impossible as long as the value
 * is re-serialized. Keeping them would require minimal edits per scalar position, breaking the
 * constraint that an `Edit` is one contiguous range. This is as it is now (they disappeared then too).
 */
function blockLines(old: unknown, v: unknown, col: number, step: number): string[] | null {
  if (!isBlockCollection(old)) return null;
  const p = pad(col);
  if (YAML.isMap(old)) {
    if (v === null || typeof v !== "object" || Array.isArray(v)) return null;
    const entries = Object.entries(v as Record<string, unknown>).filter(([, val]) => val !== undefined);
    if (entries.length === 0) return null;
    const out: string[] = [];
    for (const [k, val] of entries) {
      const oldChild = old.get(k, true);
      const sub = blockLines(oldChild, val, col + step, step);
      if (sub === null) out.push(`${p}${plainOrQuoted(k)}: ${styledValue(oldChild, val)}`);
      else out.push(`${p}${plainOrQuoted(k)}:`, ...sub);
    }
    return out;
  }
  // A position pair written as a sequence goes out as a sequence even when given `{x, y}`: the **same
  // rule** as `styledValue`.
  const asPair = numberPairOf(v);
  const items: readonly unknown[] | null = Array.isArray(v)
    ? v
    : asPair !== null && isNumberPairSeq(old)
      ? asPair
      : null;
  if (items === null || items.length === 0) return null;
  const out: string[] = [];
  for (const [i, item] of items.entries()) {
    const oldItem = old.items[i];
    const sub = blockLines(oldItem, item, col + 2, step);
    if (sub === null) out.push(`${p}- ${styledValue(oldItem, item)}`);
    else out.push(`${p}- ${sub[0]!.slice(col + 2)}`, ...sub.slice(1));
  }
  return out;
}

/**
 * Is it safe to write as plain (unquoted): **shared by keys and values**.
 *
 * ## Judged by round trip, not by regex
 *
 * `/^[A-Za-z][A-Za-z0-9_-]*$/` used to be checked first. That rule is **far narrower** than the plain
 * scalars YAML allows, so Hangul, spaces, parentheses and slashes were all quoted. Measured: of the
 * 32 `label`/`sublabel`/`endpoint` values the fixture writes unquoted, **25** would be quoted under
 * that rule (`리버스 프록시` · `AWS 운영망` · `앱 서버 (EC2)` · `/auth/session` …). The shipped label
 * editing (#66) was adding quotes to the line every time in a Korean document (backlog #84).
 *
 * So the only question is **whether writing the string as is and reading it back gives the same
 * string**. Neither a reserved word list nor an indicator list is maintained by hand: the path that
 * function's old comment described, *"even if PLAIN_RE is relaxed later, the judgment follows"*.
 *
 * ## Why ask for a **flow** position
 *
 * The plain scalar rules differ by position: `a, b`, `a [b]` and `a {b}` are valid as block values,
 * but inside a flow collection (`{k: a, b}`) `,`, `[]` and `{}` are delimiters and it breaks. The
 * result of this function is used in **both positions** (the same `yamlFlow` output goes after
 * `key: …` and inside `{…}`), so it **asks with the stricter flow**. Confirmed by measurement: every
 * string that passes in flow also passes in block (the converse does not hold).
 *
 * The only price is that strings like `a, b` are quoted in block positions too, and that is **the
 * same behavior as before**, so no case gets worse. This single rule was chosen over passing the
 * context as an argument.
 *
 * Key positions are safe under the same judgment (measured: `a b`, `a:b`, `한글키` and `a#b` go out
 * plain; `a,b`, `a: b`, `12`, `true` and `- a` go out quoted, and both re-parse to the original key).
 *
 * The standard is YAML 1.2 core: the version set by the document contract (schema §0) and the parser
 * default. A document with a `%YAML 1.1` directive is outside the contract (there `y`/`no` become
 * bools, but 1.1 also makes the `{x, y}` keys we write bools, which quoting cannot protect; detecting
 * and rejecting is the right response).
 *
 * No separate guards for special cases: the round trip already catches them. An empty string is read
 * as null from `{k: }`, so `!== ""`; multi-line text differs from the original because flow folds
 * newlines into spaces; and a value containing `}` breaks the parse. (A separate empty-string guard
 * existed, survived a mutant sweep and was removed.)
 */
function isPlainSafe(s: string): boolean {
  try {
    return (YAML.parse(`{k: ${s}}`) as { k?: unknown })?.k === s;
  } catch {
    return false; // parse failure = cannot be written as plain
  }
}
function plainOrQuoted(s: string): string {
  return isPlainSafe(s) ? s : JSON.stringify(s);
}

/** Node or view object → block YAML seq item (indented by dashIndent columns). Ends with a newline. */
function serializeSeqItem(value: unknown, dashIndent: number): string {
  const frag = YAML.stringify(value, { indent: 2 }).replace(/\n+$/, "");
  const lines = frag.split("\n");
  const p = pad(dashIndent);
  const rendered = lines.map((ln, i) => (i === 0 ? `${p}- ${ln}` : `${p}  ${ln}`));
  return rendered.join("\n") + "\n";
}

// ══════════════════════════════════════════════════════════════════
// AST traversal
// ══════════════════════════════════════════════════════════════════

function rootMap(doc: YamlDocument): YAML.YAMLMap {
  const c = doc.contents;
  if (!YAML.isMap(c)) throw new SourcePatchError("The document root is not a mapping");
  return c;
}

function getStr(map: YAML.YAMLMap, key: string): string | undefined {
  const v = map.get(key);
  return typeof v === "string" ? v : undefined;
}

function keyName(pair: YAML.Pair): string | undefined {
  const k = pair.key;
  return YAML.isScalar(k) ? String(k.value) : undefined;
}

function requireRange(node: YNode): [number, number, number] {
  const r = (node as YAML.Node).range;
  if (!r) throw new SourcePatchError("The node has no source range");
  return r as [number, number, number];
}

interface NodeLoc {
  map: YAML.YAMLMap;
  parentSeq: YAML.YAMLSeq;
  index: number;
  /** The pair whose value is parentSeq: that node's `children:` for descendants, top-level `nodes:` for the root. */
  ownerPair: YAML.Pair | null;
}

/** Recursively finds a node map by id (containers and leaves). Includes the parent seq, index and owning children pair. */
function findNodeLoc(nodesSeq: YAML.YAMLSeq, id: string, ownerPair: YAML.Pair | null = null): NodeLoc | null {
  for (let i = 0; i < nodesSeq.items.length; i++) {
    const it = nodesSeq.items[i];
    if (!YAML.isMap(it)) continue;
    if (getStr(it, "id") === id) return { map: it, parentSeq: nodesSeq, index: i, ownerPair };
    const chPair = it.items.find((p) => keyName(p) === "children");
    if (chPair && YAML.isSeq(chPair.value)) {
      const hit = findNodeLoc(chPair.value, id, chPair);
      if (hit) return hit;
    }
  }
  return null;
}

/** Finds a node by id from the top-level `nodes`. ownerPair is the top-level `nodes:` pair for a root node. */
function locateNode(doc: YamlDocument, id: string): NodeLoc | null {
  return findNodeLoc(nodesSeqOf(doc), id, pairOf(rootMap(doc), "nodes") ?? null);
}

function nodesSeqOf(doc: YamlDocument): YAML.YAMLSeq {
  const seq = doc.get("nodes", true);
  if (!YAML.isSeq(seq)) throw new SourcePatchError("There is no nodes sequence");
  return seq;
}

/** Item indentation (dash column) of the parent seq. Only when it has items. */
function seqItemIndent(src: string, seq: YAML.YAMLSeq): number {
  const first = seq.items[0];
  if (!first) return 0;
  const r = requireRange(first as YNode);
  const ls = lineStartOf(src, r[0]);
  return leadingSpaces(src, ls);
}

/** Insertion offset at the end of the sequence (after the last item). */
function seqAppendOffset(src: string, seq: YAML.YAMLSeq): number {
  const last = seq.items[seq.items.length - 1];
  if (!last) return requireRange(seq)[2];
  return requireRange(last as YNode)[2];
}

/** Start offset of a dash item's line (the basis for removal). */
function itemLineStart(src: string, item: YNode): number {
  return lineStartOf(src, requireRange(item)[0]);
}

/**
 * **Index insertion point**: **before the comment block preceding** the target item (backlog #38).
 *
 * In YAML a `#` comment on its own line before an item is that item's `commentBefore`. But the comment
 * line is **outside the item range**, so inserting with `itemLineStart` wedges between the comment and
 * its owner, and **the comment becomes the new item's**. The resulting YAML is valid, so both the
 * corruption guard (ADR 0005) and the diagnostics stay silent: on save the comment's meaning changes
 * silently.
 *
 * It scans consecutive **comment and blank lines** backwards, and if the run has at least one comment,
 * returns the start of the run. Blank lines are passed over too because `blank line + comment + item`
 * is one visual group: inserting inside it turns the blank line into the new item's top margin and
 * splits the group.
 *
 * **Without comments the behavior is unchanged** (a run of only blank lines is left alone): blank
 * lines carry no meaning, so there is no defect to fix, and touching them would shake existing byte
 * assertions.
 *
 * This function looks only at the insertion side. **Removal and move-source were deliberately not
 * made symmetric** (backlog #52): the parser cannot tell a section header (`# ── External ──`) from
 * an item description, so deleting it with the item would be an invisible data loss. Keeping it shows
 * in the diff and can be undone.
 */
function insertPointBefore(src: string, item: YNode): number {
  const at = itemLineStart(src, item);
  let run = at;
  let sawComment = false;
  while (run > 0) {
    const lineStart = lineStartOf(src, run - 1);
    const line = src.slice(lineStart, run - 1).trim(); // newline excluded. The `\r` of CRLF is eaten by trim
    if (line.startsWith("#")) sawComment = true;
    else if (line !== "") break;
    run = lineStart;
  }
  return sawComment ? run : at;
}

function pairOf(map: YAML.YAMLMap, key: string): YAML.Pair | undefined {
  return map.items.find((p) => keyName(p) === key);
}

/** Is it a pair whose value is an empty sequence (`key: []`) or null (`key:` / `key: ~`), with nowhere to append an item. */
function isEmptySeqPair(pair: YAML.Pair): boolean {
  const v = pair.value;
  if (YAML.isSeq(v)) return v.items.length === 0;
  return YAML.isScalar(v) && v.value === null;
}

/**
 * Edit that fills the first item into an empty sequence value.
 *
 * An empty sequence has no sibling item to derive indentation from, and appending after the value
 * puts the item in column 0. Treating it as "no key" and writing the key anew yields the same key
 * twice (DUPLICATE_KEY). Swapping out the value itself is the only correct edit.
 *
 * If `map` is flow, a block sequence cannot be used (`BLOCK_IN_FLOW`), so keep the style and fill
 * inline. If block, replace with a block sequence indented at key column + 2, and put the rest of the
 * key line (anchor `&a`, tag `!!seq`, end-of-line comment) back on the key line: left alone, it would
 * be pushed to the last line of the inserted item, and if that line is inside a block scalar the
 * comment text is absorbed into the string value.
 */
function fillEmptySeqEdit(
  src: string,
  map: YAML.YAMLMap,
  pair: YAML.Pair,
  items: unknown[],
  blockItem: (dashIndent: number) => string,
): Edit {
  // If the owning map is flow, block cannot be used; if the sequence itself is flow (`key: []`), that
  // is the notation a person chose.
  if (map.flow === true || (YAML.isSeq(pair.value) && pair.value.flow === true)) {
    return replacePairValueEdit(src, pair, yamlFlow(items));
  }

  const keyR = requireRange(pair.key as YNode);
  const colon = colonAfterKey(src, keyR);
  const valR = requireRange(pair.value as YNode);
  const nl = src.indexOf("\n", valR[1]);
  const lineEnd = nl < 0 ? src.length : nl;
  // Restore what is on the key line besides the value: anchor and tag before the value, comment after.
  // Whitespace is normalized (for a valueless key the parser puts the value range after the spaces, so
  // joining as is gives `children:# comment`).
  const props = src.slice(colon + 1, valR[0]).trim();
  const comment = src.slice(valR[1], lineEnd).trim();
  const eol = nl >= 0 && src[nl - 1] === "\r" ? "\r\n" : "\n";
  const body = blockItem(columnOf(src, keyR[0]) + 2).replace(/\r?\n$/, "");
  return {
    start: colon + 1,
    end: nl < 0 ? src.length : nl + 1,
    text: `${props ? ` ${props}` : ""}${comment ? `  ${comment}` : ""}${eol}${body}${nl < 0 ? "" : eol}`,
  };
}

// ══════════════════════════════════════════════════════════════════
// Edge id derivation (same rule as core.applyOps)
// ══════════════════════════════════════════════════════════════════

interface EdgeItemInfo {
  item: YNode;
  index: number;
  id: string;
  from: string;
  to: string;
  base: EdgeDef; // Parsed edge (common to string and object)
}

function readEdgeBase(item: YNode, doc: YamlDocument): EdgeDef | null {
  if (YAML.isScalar(item) && typeof item.value === "string") {
    const p = parseEdgeString(item.value);
    if ("error" in p) return null;
    return p.edge;
  }
  if (YAML.isMap(item)) {
    const obj = item.toJS(doc) as Record<string, unknown>;
    const from = typeof obj.from === "string" ? obj.from : undefined;
    const to = typeof obj.to === "string" ? obj.to : undefined;
    if (from === undefined || to === undefined) return null;
    return obj as unknown as EdgeDef;
  }
  return null;
}

function edgeInfos(doc: YamlDocument): EdgeItemInfo[] {
  const seq = doc.get("edges", true);
  const out: EdgeItemInfo[] = [];
  if (!YAML.isSeq(seq)) return out;
  const counter = new Map<string, number>();
  seq.items.forEach((raw, index) => {
    const item = raw as YNode;
    const base = readEdgeBase(item, doc);
    if (!base) return;
    const key = `${base.from}->${base.to}`;
    const n = counter.get(key) ?? 0;
    counter.set(key, n + 1);
    const id = base.id ?? deriveEdgeId(base.from, base.to, n);
    out.push({ item, index, id, from: base.from, to: base.to, base });
  });
  return out;
}

// ══════════════════════════════════════════════════════════════════
// op → source edit
// ══════════════════════════════════════════════════════════════════

function applyOneToSource(
  src: string,
  op: DocPatchOp,
  batch: readonly DocPatchOp[],
  report: SourcePatchReport,
): string {
  // For ops that write to an anchored value, the policy depends on **the whole batch** (ADR 0006
  // Phase 2, `anchorwrite.ts`). Expansion is applied as a separate pass **before** the actual edits, so
  // that the ordinary path afterwards sees a document with no aliases at all, and in particular
  // deletion passes Phase 1's unresolved guard naturally.
  // With no `&` at all there is no anchor either: this path runs on every canvas drag, so skip the
  // extra parse.
  if ((op.op === "node.set" || op.op === "edge.set") && src.includes("&")) {
    const plan = planAnchorWrite(src, ...anchorWriteContext(src, op, batch));
    if (plan.kind === "skip") return src;
    if (plan.kind === "expand") {
      src = applyEdits(src, [...plan.edits]);
      report.expandedAliases += plan.edits.length;
    }
  }
  const { doc } = parseDocument(src);
  // The domain of the insertion index uses **the same predicate as core**: two interpreters each having
  // their own rule was the cause of the doc↔source divergence (backlog #11, see the comment on
  // `isValidInsertIndex`). Without blocking here, a decimal index surfaces as a raw `TypeError` from the
  // insertion point calculation and a negative one as a silent append.
  if ((op.op === "node.add" || op.op === "node.move" || op.op === "edge.add") && !isValidInsertIndex(op.index)) {
    throw new SourcePatchError(`${op.op} needs an index that is an integer of 0 or more: ${String(op.index)}`);
  }
  switch (op.op) {
    case "node.set":
      return applyEdits(src, [setNodeField(src, doc, op.id, op.field, op.value)]);
    case "node.add":
      return applyEdits(src, [addNode(src, doc, op.parentId, op.node, op.index)]);
    case "node.remove":
      return applyEdits(src, [removeNode(src, doc, op.id)]);
    case "node.move":
      return moveNode(src, op.id, op.parentId, op.index);
    case "node.rename":
      return applyEdits(src, renameNode(src, doc, op.id, op.newId));
    case "edge.add":
      return applyEdits(src, [addEdge(src, doc, op.edge, op.index)]);
    case "edge.remove":
      return applyEdits(src, [removeEdge(src, doc, op.id)]);
    case "edge.set":
      return applyEdits(src, [setEdgeField(src, doc, op.id, op.field, op.value)]);
    case "edge.reverse":
      return reverseEdge(src, doc, op.id);
    case "view.upsert":
      return upsertView(src, doc, op.view);
    case "view.remove":
      return applyEdits(src, [removeView(src, doc, op.id)]);
    case "node.wrap":
      return wrapNode(src, doc, op.ids, op.container);
    case "node.unwrap":
      return unwrapNode(src, doc, op.id);
  }
}

// ── Writing anchored values (ADR 0006 Phase 2) ─────────────────────

/**
 * Range of the value node that `node.set`/`edge.set` will **replace**. `null` for a key being created
 * or a missing target: with no value to erase, it cannot be an anchor site either.
 */
type SetOp = Extract<DocPatchOp, { op: "node.set" | "edge.set" }>;

function setValueRange(doc: YamlDocument, op: SetOp): readonly [number, number] | null {
  let map: YAML.YAMLMap | undefined;
  if (op.op === "node.set") {
    map = locateNode(doc, op.id)?.map;
  } else {
    const item = edgeInfos(doc).find((e) => e.id === op.id)?.item;
    /**
     * **For a scalar EdgeString, the item itself is the value node** (caught by measurement in backlog #60).
     *
     * It used to check only `isMap` and return `null` for scalars. Then `planAnchorWrite` immediately
     * became `plain` with `self.range === null`, so **the whole anchor write policy of ADR 0006 Phase 2
     * was bypassed**: changing the kind of `&shared "a -> b : call"` changed the alias site along with it,
     * and core (only the definition changed) and io (the alias changed too) **diverged silently, with 0
     * diagnostics and `expandedAliases: 0`** (measured: core `a->b:call`, io `a->b:auth`, so the screen
     * and the saved bytes differ). The "0 silent divergences" contract declared by #56 Phase 2 was open
     * only on the EdgeString surface.
     *
     * `setEdgeField` **replaces the whole item** of a scalar edge with `replaceValueEdit(src, item, …)`,
     * so the range to be replaced is also the item's range. Returning it as is matches the coordinates of
     * the definition and alias sites of the anchor graph, and the policy (expand or skip) works.
     */
    if (YAML.isScalar(item)) {
      const r = (item as YAML.Node).range;
      return r == null ? null : [r[0], r[1]];
    }
    if (YAML.isMap(item)) map = item;
  }
  if (map === undefined) return null;
  const value = map.items.find((p) => keyName(p) === op.field)?.value;
  const r = value == null ? null : (value as YAML.Node).range;
  return r == null ? null : [r[0], r[1]];
}

/**
 * What the anchor write plan of this op needs, freshly derived from the source at that moment (ADR
 * 0006 consumer contract).
 *
 * The point is to reduce **all** write ops of the batch against the same parse. "Does the batch cover
 * this alias too?" can only be answered by looking at the batch, and that is what separates [this place
 * only] (expand) from [all shared places] (skip).
 */
function anchorWriteContext(
  src: string,
  op: DocPatchOp,
  batch: readonly DocPatchOp[],
): [AnchorGraph, WriteTarget, WriteTarget[]] {
  const { doc } = parseDocument(src);
  const graph = extractAnchorGraph(doc, src);
  const targetOf = (o: DocPatchOp): WriteTarget | null =>
    o.op === "node.set" || o.op === "edge.set" ? { range: setValueRange(doc, o), value: o.value } : null;
  const self = targetOf(op) ?? { range: null, value: undefined };
  return [graph, self, batch.map(targetOf).filter((t): t is WriteTarget => t !== null)];
}

// ── node.set ───────────────────────────────────────────────────────

function setNodeField(
  src: string,
  doc: YamlDocument,
  id: string,
  field: string,
  value: unknown,
): Edit {
  const loc = locateNode(doc, id);
  if (!loc) throw new SourcePatchError(`No such node: ${id}`);
  return setMapField(src, doc, loc.map, field, value, KNOWN_KEYS.node);
}

/**
 * Position of this key in the canonical order table. `Infinity` (last) if not in the table.
 *
 * The SSOT of the order is `KNOWN_KEYS` (core). The same order already appears four times in the code
 * (schema declaration order, KNOWN_KEYS, the `NodeDef` interface, the table in 01-schema §3.1), so a
 * fifth would only add a drift point. `KNOWN_KEYS` was originally an allow list for did-you-mean, so
 * its new use as an order contract is tied to the schema declaration order by the SSOT guard in
 * `keyorder.test.ts`.
 */
const rankOf = (order: readonly string[] | undefined, key: string): number => {
  if (order === undefined) return Infinity;
  const i = order.indexOf(key);
  return i < 0 ? Infinity : i;
};

/**
 * One minimal edit that adds, replaces or deletes a key in a map.
 *
 * Given `order`, a **new key** is placed by the canonical order table (first bullet of §10.2: existing
 * keys are never reordered). Without it, as before: after the first pair for block, at the end for
 * flow.
 */
function setMapField(
  src: string,
  doc: YamlDocument,
  map: YAML.YAMLMap,
  field: string,
  value: unknown,
  order?: readonly string[],
): Edit {
  const pair = map.items.find((p) => keyName(p) === field);

  // delete
  if (value === undefined) {
    if (!pair) return { start: 0, end: 0, text: "" }; // no-op
    return removePair(src, doc, map, pair);
  }

  // Replace: if the key already exists this is the path even when the value is empty (`layout:`).
  // Letting it fall to the add path below writes the same key twice. **Keep the existing notation**
  // (`styledValue`, #50). The add path has no notation to keep, so plain `yamlFlow`.
  if (pair) {
    // An alias site (`position: *p`) does not know the notation by itself: the **definition node's**
    // notation must be checked so `[10, 20]` does not flip to `{x, y}` (the anchor path version of the
    // defect #50 fixed).
    const old = YAML.isAlias(pair.value) ? pair.value.resolve(doc) : pair.value;
    // Block notation is judged at **the place being written** (`pair.value`): for an alias, `old` is the
    // definition node somewhere else (#51).
    return replacePairValueEdit(src, pair, styledValue(old, value), (col, step) =>
      blockLines(pair.value, value, col, step),
    );
  }

  const valueText = yamlFlow(value);

  // add
  const rank = rankOf(order, field);
  if (map.flow === true) {
    // Insert **before** the first pair with a later rank. It goes at that pair's key offset, so the
    // alignment spaces in front stay attached to the new key
    // (`{id: a,   label: A,   variant: x, children: []}`) and are not touched.
    const after = map.items.find((p) => rankOf(order, keyName(p) ?? "") > rank);
    if (after !== undefined) {
      const at = requireRange(after.key as YNode)[0];
      return { start: at, end: at, text: `${field}: ${valueText}, ` };
    }
    const close = flowCloseOffset(src, map, "}");
    const sep = map.items.length > 0 ? ", " : "";
    return { start: close, end: close, text: `${sep}${field}: ${valueText}` };
  }
  // Block map: append a new line at **the value end of the anchor pair**.
  //
  // There is no branch for an empty block map: **it is unreachable** (#11 investigation). YAML has no
  // way to write an empty block map (`{}` is always `flow === true` and takes the branch above), and all
  // four callers of this function pass a node map found by `id` or an edge map with `from`/`to`, so
  // `items[0]` always exists. The old "empty block map, rare" branch was therefore dead code.
  const first = map.items[0];
  if (!first) throw new SourcePatchError(`Cannot add a key to an empty map: ${field}`);
  // Anchor = the last pair whose rank is **before or equal to** the new key. If none, clamp to the first
  // pair (a node always has `id` first, so this is not reached in practice).
  //
  // Why equal rank (`<=`) is included: all keys not in the order table have rank `Infinity`, so with `<`,
  // adding two unknown keys **puts the second before the first** (it goes after the last finite-rank
  // key). A mutant sweep exposed this. **Known** keys of equal rank never reach here: with the same name
  // they took the replace path above.
  //
  // **The key point is to append after the previous key rather than insert before the next key.**
  // Inserting before the next key's line moves the leading comment of that key above the new key, so
  // **the comment is reattributed to another key**: the defect backlog #38 is dealing with for sequence
  // items.
  let anchorPair = first;
  for (const p of map.items) {
    if (rankOf(order, keyName(p) ?? "") <= rank) anchorPair = p;
  }
  // Sibling keys share a column, so taking it from the first pair rather than the anchor gives the same
  // result (equivalence confirmed by mutant). The first pair always exists regardless of the anchor
  // calculation, so use it.
  const keyIndent = columnOf(src, requireRange(first.key as YNode)[0]);
  const anchor = (anchorPair.value ?? anchorPair.key) as YNode;
  const insOff = requireRange(anchor)[2];
  const prefix = insOff > 0 && src[insOff - 1] !== "\n" ? "\n" : "";
  return { start: insOff, end: insOff, text: `${prefix}${pad(keyIndent)}${field}: ${valueText}\n` };
}

/** Offset of a flow collection's closing bracket. */
function flowCloseOffset(src: string, node: YAML.YAMLMap | YAML.YAMLSeq, close: "}" | "]"): number {
  let i = requireRange(node)[1] - 1;
  while (i >= 0 && /\s/.test(src[i] ?? "")) i--;
  if (src[i] !== close) throw new SourcePatchError(`Could not find the closing \`${close}\` of the flow collection`);
  return i;
}

/** Pair deletion edit. Flow takes up to the separating `,`, block the whole line. */
/**
 * Span that takes **one separator** along when deleting an item or pair from a flow collection
 * (shared by `removeFlowSeqItem` and the flow branch of `removePair`: the logic the "duplication" of
 * backlog #11 pointed at).
 *
 * It eats the preceding `, `, or the following `,` for the first item. **The key is treating comments
 * like whitespace**: the scans used to be `/\s/`, stopped at `#` and broke the document in two ways:
 *
 * - With the separator on a line **after** a comment (`[{id: a} # note\n  , {id: b}]`), the comma was
 *   not found and stayed orphaned, `[ , {id: b}]` → `UNEXPECTED_TOKEN`.
 * - With a comment on the same line **after** the separator (`[{id: a}, # note\n  {id: b}]`), all the
 *   space after the separator was eaten, giving `[#`, and a YAML comment requires a preceding space,
 *   so `MISSING_CHAR`.
 *
 * The corruption guard (ADR 0005) catches it so the file is not damaged, but in the studio the op is
 * cancelled with only an E999, so **that node can be neither deleted nor moved**. Both symptoms are
 * pinned by `flowsep.test.ts`.
 *
 * When eating a separator, the comments in between are deleted too: they sit between the deleted item
 * and the separator, so they belong to that item. Keeping them would require splitting the span in two
 * (an `Edit` is one contiguous range), which would create a new #52 judgment of "where to move the
 * comment". Trailing comments are not touched (they are left orphaned but valid, and keeping them
 * matches the current choice of #52).
 */
function flowSeparatorSpan(src: string, start: number, end: number): { start: number; end: number } {
  // absorb the preceding ", "
  let b = start - 1;
  while (b >= 0 && /\s/.test(src[b] ?? "")) b--;
  if (src[b] === ",") return { start: b, end };

  // first item: absorb the following ",". Comments are skipped over.
  let f = end;
  for (;;) {
    while (f < src.length && /\s/.test(src[f] ?? "")) f++;
    if (src[f] !== "#") break;
    const nl = src.indexOf("\n", f);
    if (nl < 0) { f = src.length; break; }
    f = nl + 1;
  }
  if (src[f] !== ",") return { start, end };
  let e = f + 1;
  // Eat the space after the separator too, but **keep one column before a comment**.
  while (e < src.length && /[ \t]/.test(src[e] ?? "") && src[e + 1] !== "#") e++;
  return { start, end: e };
}

function removePair(src: string, doc: YamlDocument, map: YAML.YAMLMap, pair: YAML.Pair): Edit {
  const keyR = requireRange(pair.key as YNode);
  const valR = pair.value ? requireRange(pair.value as YNode) : keyR;
  /**
   * Unified rule (ADR 0006): deleting a pair removes **the anchor on either key or value**. If aliases
   * remain outside, reject. If not, delete the anchor token along with it below (#53).
   *
   * Without this guard the corruption guard catches it afterwards as `UNREADABLE`, and that message does
   * not say **why**. "A rejection that states its reason" is a goal of this ADR as much as "no silent
   * divergence".
   */
  const graph = extractAnchorGraph(doc, src);
  if (graph.entries.length > 0) {
    const from = YAML.isNode(pair.key) ? nodeStartWithProps(src, pair.key) : keyR[0];
    assertNoDanglingAliases(src, graph, from, valR[1], "Remove field");
  }
  if (map.flow === true) {
    /**
     * Removes "key: value" and one adjacent separator. **Starts from the key's props** (#53).
     *
     * A key anchor is outside the key range, so deleting from `keyR[0]` leaves it behind: deleting label
     * in `{id: a, &k label: L}` gives `{id: a, &k }`, which **creates a `""` key that was not there**
     * (E102), and if another pair follows, `&k` **rebinds to that pair** and the resolved value of `*k`
     * silently changes (0 diagnostics). A value anchor is already inside the span, so nothing to do.
     */
    const from = YAML.isNode(pair.key) ? nodeStartWithProps(src, pair.key) : keyR[0];
    return { ...flowSeparatorSpan(src, from, valR[1]), text: "" };
  }
  // block: from the line start to the value end (newline included)
  const ls = lineStartOf(src, keyR[0]);
  return { start: ls, end: valR[2], text: "" };
}

// ── node.add ───────────────────────────────────────────────────────

function addNode(
  src: string,
  doc: YamlDocument,
  parentId: string | null,
  node: NodeDef,
  index?: number,
): Edit {
  if (parentId === null) {
    const root = rootMap(doc);
    const rootPair = pairOf(root, "nodes");
    if (rootPair && isEmptySeqPair(rootPair)) {
      return fillEmptySeqEdit(src, root, rootPair, [node], (i) => serializeSeqItem(node, i));
    }
    return insertSeqItem(src, nodesSeqOf(doc), node, index);
  }
  const loc = locateNode(doc, parentId);
  if (!loc) throw new SourcePatchError(`No such parent node: ${parentId}`);
  const chPair = pairOf(loc.map, "children");
  // There is no children key at all: a block key cannot be attached to a flow map, so go through the
  // flow path of setMapField.
  if (!chPair) {
    if (loc.map.flow === true) return setMapField(src, doc, loc.map, "children", [node]);
    return addChildrenKey(src, loc.map, node);
  }
  // The children key exists but is empty: writing the key anew would give a duplicate key.
  if (isEmptySeqPair(chPair)) {
    return fillEmptySeqEdit(src, loc.map, chPair, [node], (i) => serializeSeqItem(node, i));
  }
  if (!YAML.isSeq(chPair.value)) throw new SourcePatchError(`children is not a sequence: ${parentId}`);
  return insertSeqItem(src, chPair.value, node, index);
}

/** Creates children + the first child on a **block** parent that has no children key at all. */
function addChildrenKey(src: string, parent: YAML.YAMLMap, node: NodeDef): Edit {
  const first = parent.items[0];
  const keyIndent = first ? columnOf(src, requireRange(first.key as YNode)[0]) : columnOf(src, requireRange(parent)[0]);
  const r = requireRange(parent);
  const insOff = r[2];
  const prefix = insOff > 0 && src[insOff - 1] !== "\n" ? "\n" : "";
  const item = serializeSeqItem(node, keyIndent + 2);
  return { start: insOff, end: insOff, text: `${prefix}${pad(keyIndent)}children:\n${item}` };
}

/** Inserts a node or edge item into a seq at the index position (at the end if none). */
function insertSeqItem(src: string, seq: YAML.YAMLSeq, value: unknown, index?: number): Edit {
  // A block dash item cannot be appended to a flow sequence: keep the style and insert inline.
  if (seq.flow === true) return insertFlowSeqItem(src, seq, yamlFlow(value), index);
  const dashIndent = seqItemIndent(src, seq);
  const text = serializeSeqItem(value, dashIndent);
  if (index !== undefined && index >= 0 && index < seq.items.length) {
    const sibling = seq.items[index] as YNode;
    const at = insertPointBefore(src, sibling);
    return { start: at, end: at, text };
  }
  const at = seqAppendOffset(src, seq);
  const prefix = at > 0 && src[at - 1] !== "\n" ? "\n" : "";
  return { start: at, end: at, text: prefix + text };
}

// ── node.remove ────────────────────────────────────────────────────

function removeNode(src: string, doc: YamlDocument, id: string): Edit {
  const loc = locateNode(doc, id);
  if (!loc) throw new SourcePatchError(`No such node: ${id}`);
  return nodeRemovalEdit(src, doc, loc);
}

/**
 * Node removal edit. When removing a container's **only child**, replaces with `children: []` instead
 * of leaving an empty `children:` (→ parsed as null), to match the meaning of core.applyOps (keeps an
 * empty array).
 */
function nodeRemovalEdit(src: string, doc: YamlDocument, loc: NodeLoc, guard: RemovalGuard = "remove"): Edit {
  return removeSeqItemEdit(src, doc, loc.parentSeq, loc.map, loc.ownerPair, guard);
}

/**
 * The **reason** an item is being removed: what the anchor guard should block differs by reason
 * (backlog #70).
 *
 * - `remove`: really deletes. An anchor whose aliases remain outside is not deleted (ADR 0006 unified
 *   rule).
 * - `relocate`: the first half of a move that lifts the source text. The anchor token moves along, so
 *   "deleting it leaves the alias unresolved" is false. The real danger of a move (an alias placed
 *   before its definition) is checked **after** the move by `assertAliasesAfterAnchors`.
 * - `move-reserialize`: a move that rewrites because the source text cannot be moved.
 *   Re-serialization loses anchors, so the guard runs as is, but the message must say "move", not
 *   "remove".
 */
type RemovalGuard = "remove" | "relocate" | "move-reserialize";

/**
 * Edit that removes one item from a sequence.
 *
 * For the only item, replaces the whole value with `[]`: deleting just the line leaves a key without a
 * value, like `edges:`, which is not the array the schema expects (E104) and also differs in meaning
 * from `core.applyOps` (keeps an empty array). A flow sequence cannot be deleted line by line, so only
 * the item and one separator are removed.
 */
/**
 * **Unified anchor rule** (ADR 0006): the single judgment shared by six places.
 *
 *   > An anchor definition whose aliases remain **outside** the edit span is neither deleted nor replaced.
 *
 * Each place used to have its own rule: a flow sequence item was **rejected outright** if it merely had
 * an anchor, a block sequence item was **silently deleted**, and a map pair **left the anchor behind**,
 * creating a `""` key that was not there. In one document there was even the inconsistency of being
 * rejected with 2 items but deleted with 1 (the 1-item path is intercepted by `emptySeqValueEdit`).
 *
 * The judgment covers **every anchor inside the span**: not only that of the item being deleted but
 * those of its **descendants and keys**. When a whole subtree is deleted, an inner `label: &a L`
 * aliased from outside is broken too (measured).
 *
 * Why `graph` is derived here instead of taken as an argument: within an op batch the source changes
 * with every op, so **a graph built outside is always stale** (the ADR's caller contract).
 */
function assertNoDanglingAliases(src: string, graph: AnchorGraph, start: number, end: number, what: string): void {
  const hits = danglingAliases(graph, start, end);
  if (hits.length === 0) return;
  const first = hits[0]!;
  const where = first.site.path.length > 0 ? ` (${first.site.path.join("/")})` : "";
  throw new SourcePatchError(
    `${what}: removing anchor &${first.name} would leave alias *${first.name}${where} unresolved` +
      `; remove the alias first`,
  );
}

/** Is there an **opaque** anchor (token not pinned down) in this span: if so, do not move the bytes. */
function opaqueAnchorIn(graph: AnchorGraph, start: number, end: number): string | null {
  for (const e of graph.entries) {
    if (e.token !== null) continue;
    if (e.definition.range[0] >= start && e.definition.range[1] <= end) return e.name;
  }
  return null;
}

function removeSeqItemEdit(
  src: string,
  doc: YamlDocument,
  seq: YAML.YAMLSeq,
  item: YNode,
  ownerPair: YAML.Pair | null,
  guard: RemovalGuard = "remove",
): Edit {
  /**
   * The guard sits **before the three branches**: the 1-item branch (`emptySeqValueEdit`) intercepts
   * first, so a guard inside each branch would still let that path silently delete the anchor
   * (measured).
   *
   * The span is "the place this item occupies": from the line start for block, from the item range for
   * flow. An anchor token in front of it is included: a token left behind rebinds to the next item.
   */
  const graph = guard === "relocate" ? null : extractAnchorGraph(doc, src);
  if (graph !== null && graph.entries.length > 0) {
    /**
     * The judged range is **the item's own range**, not the byte span actually deleted (from the line
     * start for block). Two reasons:
     *
     * 1. A block sequence's range **starts at the `-` of the first item**. Widening to the line start pulls
     *    that `-` in and misjudges that **the sequence's own anchor** (the `&nl` in `nodes: &nl`) "gets
     *    deleted". In fact the only-item path (`emptySeqValueEdit`) **puts that anchor back**.
     * 2. The only danger is "an anchor attached to this item (and its descendants)". A definition falling
     *    inside the item range is exactly that condition, and an inner `label: &a L` of the subtree is
     *    caught the same way.
     */
    const r = requireRange(item);
    if (guard === "move-reserialize") {
      const hit = danglingAliases(graph, r[0], r[1])[0];
      if (hit !== undefined) {
        throw new SourcePatchError(
          `Move: the source text cannot be moved here as is, and rewriting the item would drop anchor &${hit.name}, ` +
            `leaving alias *${hit.name} unresolved; move it in the source instead`,
        );
      }
    } else {
      assertNoDanglingAliases(src, graph, r[0], r[1], "Remove item");
    }
    const opaque = opaqueAnchorIn(graph, r[0], r[1]);
    if (opaque !== null) {
      throw new SourcePatchError(`Remove item: could not interpret the notation of anchor &${opaque}; remove it in the source instead`);
    }
  }
  if (seq.items.length === 1 && ownerPair) return emptySeqValueEdit(src, ownerPair);
  if (seq.flow === true) return removeFlowSeqItem(src, seq, item);
  return removeSeqItem(src, item);
}

/**
 * Edit that empties a sequence value to `[]`.
 *
 * Restores what was between the colon and the value: losing an anchor (`&a`) leaves an alias (`*a`)
 * elsewhere unresolved and the re-parse **fails with an exception**, and an end-of-line comment on the
 * key is a notation the fixture really uses. The anchor and tag go before the value and the comment
 * after it so that each keeps its role.
 */
function emptySeqValueEdit(src: string, pair: YAML.Pair): Edit {
  const keyR = requireRange(pair.key as YNode);
  const valR = requireRange(pair.value as YNode);
  const eol = trailingEol(src, valR[1]);
  if (lineStartOf(src, keyR[0]) === lineStartOf(src, valR[0])) {
    return { start: valR[0], end: valR[1], text: `[]${eol}` };
  }
  const colon = colonAfterKey(src, keyR);
  const between = src.slice(colon + 1, valR[0]);
  const hash = between.indexOf("#");
  const props = (hash < 0 ? between : between.slice(0, hash)).trim(); // anchor and tag
  const comment = hash < 0 ? "" : between.slice(hash).replace(/\s+$/, ""); // end-of-line comment of the key
  const text = `${props ? ` ${props}` : ""} []${comment ? `  ${comment}` : ""}${eol}`;
  return { start: colon + 1, end: valR[1], text };
}

/**
 * Removes an item + one separating `,` from a flow sequence. The span calculation is shared with
 * `removePair`.
 *
 * **The props (anchor, tag) are included in the span**: they are outside the range, so left alone they
 * remain and **rebind to the next item**. An anchor changes what an alias means and a tag changes the
 * type (measured: deleting x in `[!!map {id: x}, {id: y}]` gives `[!!map {id: y}]`). Both results are
 * valid YAML, so the corruption guard and the diagnostics stay silent.
 *
 * It used to be **rejected outright** when there was an anchor or tag. Now only the case where aliases
 * remain outside is filtered by the unified guard of `removeSeqItemEdit`; the rest is deleted, props
 * and all.
 */
function removeFlowSeqItem(src: string, seq: YAML.YAMLSeq, item: YNode): Edit {
  const r = requireRange(item);
  const from = YAML.isNode(item) ? nodeStartWithProps(src, item) : r[0];
  return { ...flowSeparatorSpan(src, from, r[1]), text: "" };
}

/**
 * Removes the whole line of a seq item (node or edge): block sequences only.
 *
 * The end is not `range[2]` but a **line boundary** (`itemChunk`). A block map's `range[2]` also eats
 * following shallower comments (the next sibling's description or a top-level section comment), so
 * they were deleted along with it and even the indentation of the next sibling's line was cut off
 * (measured: deleting a container whose last child has a trailing comment removed `# c description`
 * and pushed `- {id: c}` to column 0). The front still starts at the item line: the #52 decision to
 * keep the comment above is unchanged.
 */
function removeSeqItem(src: string, item: YNode): Edit {
  const start = itemLineStart(src, item);
  return { start, end: itemChunk(src, item, leadingSpaces(src, start)).end, text: "" };
}

/**
 * Inserts an inline item into a flow sequence (before the index, if given).
 *
 * Append goes not before the closing `]` but at **the end of the last item**. If `]` is on its own
 * line (multi-line flow notation), the new item lands in that column, violates the flow
 * continuation-line indent rule and is silently lost. Keeping it on the same line as the last item is
 * always valid, whatever the notation. YAML allows a trailing comma (`[a,]`), so if one is there
 * already no separator is added.
 */
function insertFlowSeqItem(src: string, seq: YAML.YAMLSeq, text: string, index?: number): Edit {
  if (index !== undefined && index >= 0 && index < seq.items.length) {
    /**
     * The insertion point is **before the props** of the target item (#39).
     *
     * Inserting at `range[0]`, the anchor and tag are outside the range, so **the new item steals them**:
     * inserting at index 0 into `[&x one, two]` gives `[&x NEW, one, two]` and `*x` points at `NEW`
     * (measured). The result is valid YAML, so both the corruption guard and the diagnostics stay silent.
     * Moreover its inverse is the removal of an anchored item, which hit the old rejection, so **`Mod+Z`
     * was a dead end**.
     *
     * Block sequence insertion goes through `insertPointBefore`→`itemLineStart`, so it is **already before
     * the anchor**. Not touched.
     */
    const target = seq.items[index] as YNode;
    const at = YAML.isNode(target) ? nodeStartWithProps(src, target) : requireRange(target)[0];
    return { start: at, end: at, text: `${text}, ` };
  }
  const close = flowCloseOffset(src, seq, "]");
  const last = seq.items[seq.items.length - 1];
  if (!last) return { start: close, end: close, text };
  const itemEnd = requireRange(last as YNode)[1];
  const comma = src.slice(itemEnd, close).indexOf(",");
  if (comma >= 0) {
    const at = itemEnd + comma + 1; // after the trailing comma
    return { start: at, end: at, text: ` ${text}` };
  }
  return { start: itemEnd, end: itemEnd, text: `, ${text}` };
}

// ── node.move ──────────────────────────────────────────────────────

function moveNode(src: string, id: string, parentId: string | null, index?: number): string {
  const { doc } = parseDocument(src);
  const loc = locateNode(doc, id);
  if (!loc) throw new SourcePatchError(`No such node: ${id}`);

  // A move **lifts the source text as is** (P1·P6). Re-serializing destroys the formatting. Measured:
  // a one-line flow `- {id: a, label: A}          # first` became several block lines, **the comment
  // disappeared** and a round trip did not restore it. Moves happen often by dragging, so the damage
  // accumulates.
  const relocated = relocateNode(src, doc, loc, parentId, index);
  if (relocated !== null) {
    if (relocated !== src) assertAliasesAfterAnchors(relocated, id);
    return relocated;
  }

  // Re-serialize only when transferring the text does not work (flow sequence, empty target sequence,
  // not enough indentation).
  const moved = loc.map.toJS(doc) as NodeDef;
  const removed = applyEdits(src, [nodeRemovalEdit(src, doc, loc, "move-reserialize")]);
  const { doc: doc2 } = parseDocument(removed);
  return applyEdits(removed, [addNode(removed, doc2, parentId, moved, index)]);
}

/**
 * Changes the position of an item's **source text as is**: both within the same parent (reordering,
 * #42) and into another parent (reparent, #47). `null` if the conditions are not met (the caller
 * falls back to re-serialization).
 *
 * A different parent means a different dash column, so the captured text is **shifted as a whole**. In
 * a block sequence item the continuation lines are indented more than the dash, so a uniform shift
 * preserves the structure (block scalar content is relatively indented too, so moving it along is
 * right). With the same parent the shift is 0: a pure transfer.
 *
 * `index` is relative to the list **after removal**, per the `node.move` contract (core and io
 * confirmed to agree by measurement).
 */
function relocateNode(
  src: string,
  doc: YamlDocument,
  loc: NodeLoc,
  parentId: string | null,
  index?: number,
): string | null {
  if (loc.parentSeq.flow === true) return null; // the source is flow: a line-based transfer does not work
  const targetSeq = targetChildSeq(doc, parentId);
  if (targetSeq === null || targetSeq.flow === true) return null;
  const sameSeq = targetSeq === loc.parentSeq;
  // An empty target sequence has no dash column and no insertion point: send it to the empty sequence
  // filling path of `addNode`.
  if (targetSeq.items.length === 0) return null;

  const items = loc.parentSeq.items as YNode[];
  if (sameSeq && items.length <= 1) return src; // it has no sibling but itself: nowhere to move

  const from = loc.index;
  const captured = src.slice(itemLineStart(src, items[from]!), requireRange(items[from]!)[2]);
  const shift = seqItemIndent(src, targetSeq) - seqItemIndent(src, loc.parentSeq);
  const text = shiftIndent(captured, shift);
  if (text === null) return null; // not enough space to outdent: risk of corruption, go to the fallback

  if (sameSeq) {
    const after = items.filter((_, i) => i !== from);
    const to = index === undefined ? after.length : Math.max(0, Math.min(index, after.length));
    if (to === from) return src; // same place: do not touch the bytes
  }

  // Remove → re-parse → insert the source text at `index` of the target sequence. No offsets are
  // computed by hand. The anchor token is in the captured text and moves along, so the removal guard is
  // not run (#70).
  const removed = applyEdits(src, [nodeRemovalEdit(src, doc, loc, "relocate")]);
  // In the intermediate state the anchor definition is missing and aliases may not resolve (the
  // defining node is being moved). Read only the structure without producing values (no `toJS`):
  // putting the text back resolves them, and if not, `assertAliasesAfterAnchors` will say so.
  const doc2 = YAML.parseDocument(removed, { keepSourceTokens: true });
  const seq2 = targetChildSeq(doc2, parentId);
  if (seq2 === null || seq2.items.length === 0) return null; // emptied by the removal (only item of the same parent)
  const items2 = seq2.items as YNode[];
  const to = index === undefined ? items2.length : Math.max(0, Math.min(index, items2.length));
  const at = to >= items2.length ? requireRange(items2[items2.length - 1]!)[2] : insertPointBefore(removed, items2[to]!);
  return applyEdits(removed, [{ start: at, end: at, text }]);
}

/**
 * After a move, does **every alias come after its own anchor definition** (YAML requires the
 * definition to come first).
 *
 * This is the only anchor risk of a source text move (backlog #70). A move used to go through the
 * removal guard as is, so merely moving a node with an anchor definition into another container was
 * rejected with "deleting it leaves the alias unresolved", while moving an alias before its definition
 * made the corruption guard emit just `UNREADABLE` with no reason.
 *
 * The judgment is by offset order. With several anchors of the same name, it resolves if at least one
 * precedes the alias (rebinding that changes which one it binds to is not checked; that only happens
 * in a document that defines the same name twice).
 */
function assertAliasesAfterAnchors(src: string, movedId: string, verb = "Move"): void {
  const doc = YAML.parseDocument(src, { keepSourceTokens: true });
  const anchors = new Map<string, number>(); // name → earliest definition offset
  const aliases: { name: string; at: number }[] = [];
  const noteAnchor = (n: YAML.Node): void => {
    if (n.anchor && n.range) anchors.set(n.anchor, Math.min(anchors.get(n.anchor) ?? Infinity, n.range[0]));
  };
  YAML.visit(doc, {
    Alias: (_k, a) => {
      const r = (a as YAML.Node).range;
      if (r) aliases.push({ name: a.source, at: r[0] });
    },
    Node: (_k, n) => noteAnchor(n),
    Pair: (_k, p) => {
      if (YAML.isNode(p.key)) noteAnchor(p.key);
    },
  });
  for (const a of aliases) {
    const def = anchors.get(a.name);
    if (def === undefined || def > a.at) {
      throw new SourcePatchError(
        `${verb}: moving ${movedId} there would put alias *${a.name} before the definition of anchor &${a.name}` +
          `; YAML requires the anchor to be defined first`,
      );
    }
  }
}

/** That parent's child sequence (`nodes:` for the root). `null` if missing or not a sequence. */
function targetChildSeq(doc: YamlDocument, parentId: string | null): YAML.YAMLSeq | null {
  if (parentId === null) {
    const v = pairOf(rootMap(doc), "nodes")?.value;
    return YAML.isSeq(v) ? v : null;
  }
  const loc = locateNode(doc, parentId);
  if (!loc) return null;
  const v = pairOf(loc.map, "children")?.value;
  return YAML.isSeq(v) ? v : null;
}

/**
 * Shifts the indentation of the captured item text by `shift` columns. `null` if some line has not
 * enough space to outdent: cutting by force breaks the YAML structure, so the fallback is better.
 */
function shiftIndent(text: string, shift: number): string | null {
  if (shift === 0) return text;
  // **Blank lines are detected with `trim()`.** `split("\n")` leaves the trailing `\r` in a CRLF
  // source, so a blank line in CRLF is `"\r"`, not `""`. Seen as a line with content, its leading
  // space is only 1 column (= `\r`), short of the outdent width, so this function returns `null`, the
  // caller falls back to re-serialization and **loses comments and blank lines** (measured: moving a
  // node with a blank line in a CRLF file lost the comment and produced mixed EOL. The same op was
  // intact with LF).
  //
  // Indentation means nothing on a blank line, so **pass it through as is**: the trailing `\r` survives
  // too, keeping the EOL, and no trailing spaces appear on blank lines when indenting further.
  const isBlank = (l: string): boolean => l.trim() === "";
  const lines = text.split("\n");
  if (shift > 0) {
    const pad = " ".repeat(shift);
    return lines.map((l) => (isBlank(l) ? l : pad + l)).join("\n");
  }
  const cut = -shift;
  const out: string[] = [];
  for (const l of lines) {
    if (isBlank(l)) {
      out.push(l);
      continue;
    }
    if (l.length - l.trimStart().length < cut) return null;
    out.push(l.slice(cut));
  }
  return out.join("\n");
}

// ── node.rename ────────────────────────────────────────────────────

function renameNode(src: string, doc: YamlDocument, id: string, newId: string): Edit[] {
  const loc = locateNode(doc, id);
  if (!loc) throw new SourcePatchError(`No such node: ${id}`);
  if (locateNode(doc, newId)) throw new SourcePatchError(`The id already exists: ${newId}`);
  const edits: Edit[] = [];

  // 1) replace the node id value
  const idPair = loc.map.items.find((p) => keyName(p) === "id");
  if (idPair && idPair.value) {
    edits.push(replaceValueEdit(src, idPair.value as YNode, plainOrQuoted(newId)));
  }

  // 2) rewrite edge from/to
  for (const info of edgeInfos(doc)) {
    if (info.from !== id && info.to !== id) continue;
    const next: EdgeDef = { ...info.base };
    if (next.from === id) next.from = newId;
    if (next.to === id) next.to = newId;
    const item = info.item;
    if (YAML.isScalar(item)) {
      edits.push(replaceValueEdit(src, item, JSON.stringify(serializeEdgeString(next))));
    } else if (YAML.isMap(item)) {
      if (info.from === id) edits.push(setMapField(src, doc, item, "from", newId));
      if (info.to === id) edits.push(setMapField(src, doc, item, "to", newId));
    }
  }

  // 3) rewrite view collapse/expand/match.nodes
  const views = doc.get("views", true);
  if (YAML.isSeq(views)) {
    for (const v of views.items) {
      if (!YAML.isMap(v)) continue;
      for (const listKey of ["collapse", "expand"] as const) {
        const seq = v.get(listKey, true);
        if (YAML.isSeq(seq)) edits.push(...rewriteScalarSeq(src, seq, id, newId));
      }
      const match = v.get("match", true);
      if (YAML.isMap(match)) {
        const nodesSel = match.get("nodes", true);
        if (YAML.isSeq(nodesSel)) edits.push(...rewriteScalarSeq(src, nodesSel, id, newId));
      }
    }
  }
  return edits;
}

function rewriteScalarSeq(src: string, seq: YAML.YAMLSeq, from: string, to: string): Edit[] {
  const edits: Edit[] = [];
  for (const it of seq.items) {
    if (YAML.isScalar(it) && it.value === from) {
      edits.push(replaceValueEdit(src, it as YNode, plainOrQuoted(to)));
    }
  }
  return edits;
}

// ── edge.add / remove / set ────────────────────────────────────────

function addEdge(src: string, doc: YamlDocument, edge: EdgeDef, index?: number): Edit {
  const str = serializeEdgeString(edge);
  const quoted = JSON.stringify(str); // R4: always quote so #tag is not lost
  const edgeItem = (dashIndent: number): string => `${pad(dashIndent)}- ${quoted}\n`;
  const root = rootMap(doc);
  const edgesPair = pairOf(root, "edges");
  if (edgesPair && isEmptySeqPair(edgesPair)) {
    // The edges key exists but is empty: writing the key anew would give a duplicate key.
    return fillEmptySeqEdit(src, root, edgesPair, [str], edgeItem);
  }
  // Empty sequences were handled above, so a seq reaching here has items.
  const seq = edgesPair?.value;
  if (YAML.isSeq(seq)) {
    // A block dash item cannot be appended to a flow sequence: keep the style and insert inline.
    if (seq.flow === true) return insertFlowSeqItem(src, seq, quoted, index);
    const text = edgeItem(seqItemIndent(src, seq));
    if (index !== undefined && index >= 0 && index < seq.items.length) {
      const sibling = seq.items[index] as YNode;
      const at = insertPointBefore(src, sibling);
      return { start: at, end: at, text };
    }
    const at = seqAppendOffset(src, seq);
    const prefix = at > 0 && src[at - 1] !== "\n" ? "\n" : "";
    return { start: at, end: at, text: prefix + text };
  }
  // no edges key → create at the end of the document
  const rootEnd = requireRange(rootMap(doc))[2];
  const insOff = Math.min(rootEnd, src.length);
  const prefix = insOff > 0 && src[insOff - 1] !== "\n" ? "\n" : "";
  return { start: insOff, end: insOff, text: `${prefix}edges:\n  - ${quoted}\n` };
}

function removeEdge(src: string, doc: YamlDocument, id: string): Edit {
  const info = edgeInfos(doc).find((e) => e.id === id);
  if (!info) throw new SourcePatchError(`No such edge: ${id}`);
  const pair = pairOf(rootMap(doc), "edges");
  const seq = pair?.value;
  if (!YAML.isSeq(seq)) throw new SourcePatchError("There is no edges sequence");
  return removeSeqItemEdit(src, doc, seq, info.item, pair ?? null);
}

/** Set of fields expressible in EdgeString syntax (§10). Any other field requires object notation. */
const EDGE_STRING_FIELDS = new Set(["from", "to", "kind", "tags", "label"]);

/** The string if the result of the change round-trips losslessly as EdgeString, else null. */
function edgeStringIfExpressible(next: Record<string, unknown>): string | null {
  if (!Object.keys(next).every((k) => EDGE_STRING_FIELDS.has(k))) return null;
  const s = serializeEdgeString(next as unknown as EdgeDef);
  const p = parseEdgeString(s);
  if ("error" in p) return null;
  const norm = (e: Record<string, unknown>) => ({
    from: e.from,
    to: e.to,
    kind: e.kind ?? "default",
    tags: e.tags ?? [],
    label: e.label ?? null,
  });
  return JSON.stringify(norm(p.edge as unknown as Record<string, unknown>)) === JSON.stringify(norm(next))
    ? s
    : null;
}

/**
 * Does this item hold **something that cannot move to string notation**: comments, anchors, tags.
 *
 * §10.1 conditions the downgrade of an object edge on *"the mirror of promotion: downgrade to string
 * notation … **only when a lossless round trip is confirmed**"*, but `edgeStringIfExpressible` checked
 * **only field expressibility** and did not count comments. So it replaced the whole item with a
 * string and the comments inside silently vanished: 0 diagnostics, and the corruption guard stayed
 * silent since the YAML was valid. **Two shipped buttons take that path today**: "Remove all"
 * waypoints in the edge inspector and removing the last waypoint by double-click (measured in the
 * backlog #11 investigation).
 *
 * So it does not downgrade and keeps object notation: this implements the condition of §10.1
 * literally, and does not create a new #52 judgment about where to move the comment (because it is
 * not moved). The price is an object edge left in non-canonical notation, a result the same sentence
 * already allows.
 */
function hasUnportableTrivia(node: YNode): boolean {
  let found = false;
  const check = (n: { comment?: string | null; commentBefore?: string | null; anchor?: string; tag?: string }): void => {
    if (n.comment || n.commentBefore || n.anchor || n.tag) found = true;
  };
  check(node as YAML.Node);
  YAML.visit(node as YAML.Node, {
    Node: (_k, n) => { check(n); },
    Pair: (_k, p) => {
      if (p.key !== null && typeof p.key === "object") check(p.key as YAML.Node);
      if (p.value !== null && typeof p.value === "object") check(p.value as YAML.Node);
    },
  });
  return found;
}

function setEdgeField(src: string, doc: YamlDocument, id: string, field: string, value: unknown): Edit {
  const info = edgeInfos(doc).find((e) => e.id === id);
  if (!info) throw new SourcePatchError(`No such edge: ${id}`);
  const item = info.item;
  const next: Record<string, unknown> = { ...info.base };
  delete next.id;
  if (value === undefined) delete next[field];
  else next[field] = value;

  if (YAML.isMap(item)) {
    /**
     * **Downgrade** of an object edge → string notation. Implements the condition of §10.1 literally
     * (backlog #76, decision (a)):
     *
     * > *"**Removing a field that EdgeString cannot express** from an object edge … when `waypoints`/`style`
     * > etc. are deleted and only `from/to/kind/tags/label` remain, return it to the string, which is the
     * > canonical notation (only when a lossless round trip is confirmed)"*
     *
     * **Downgrade is triggered by removal: value edits leave the notation alone.** It used to ignore what
     * had been done and looked only at **the resulting set of fields**. So changing `kind` once on an edge
     * whose map notation was chosen by hand turned the whole item into a one-line string (measured):
     *
     *     - {from: a, to: b, kind: auth, label: "session"}   →   - "a -> b : data | session"
     *
     * In a document where the table header says `(everything else unchanged)` and §10.2 cites diff
     * stability twice, that is excessive; moreover **undo restores the value and the parent but not the
     * notation** (the same class of loss as #74). There was no precedent for that conflict, so #76 was
     * raised and decided as (a).
     *
     * Downgrade only when both conditions hold:
     * 1. The field this op touched **cannot be expressed in EdgeString** (`waypoints`, `style`,
     *    `fromSide` etc.). Deleting an expressible field (`label` etc.) is not the trigger the spec means.
     * 2. All remaining fields are expressible (`edgeStringIfExpressible`) and the item has no comment,
     *    anchor or tag (`hasUnportableTrivia`: the lossless round trip condition, the loss measured in
     *    backlog #11).
     *
     * **`value === undefined` (is it a removal) is not checked separately.** If a value is *put* into an
     * inexpressible field, that key remains in `next` and `edgeStringIfExpressible` gives `null` anyway,
     * so the "removal" condition is already included in the expressibility check below. Writing it twice
     * creates a place where only one side gets fixed, and mutant verification confirmed that deleting that
     * clause breaks no test (the same judgment as `verified` in #60).
     */
    const fieldIsUnportable = !EDGE_STRING_FIELDS.has(field);
    const demoted =
      fieldIsUnportable && !hasUnportableTrivia(item) ? edgeStringIfExpressible(next) : null;
    if (demoted !== null) return replaceValueEdit(src, item, JSON.stringify(demoted));
    // Otherwise, a minimal edit of just that key: the notation stays as the person chose it.
    return setMapField(src, doc, item, field, value, KNOWN_KEYS.edge);
  }
  // String edge: keep the string if it is still expressible after the change, otherwise promote to an
  // object (flow map) (§10)
  const asString = edgeStringIfExpressible(next);
  // **Try in-place replacement first** (backlog #60): re-serializing the whole value loses the
  // alignment spaces a person set. A shape it cannot be sure of returns `null` and falls back to the
  // re-serialization below.
  if (asString !== null && YAML.isScalar(item)) {
    const inPlace = inPlaceEdgeFieldEdit(src, item, field, value);
    if (inPlace !== null) return inPlace;
  }
  const text = asString !== null ? JSON.stringify(asString) : yamlFlow(next);
  return replaceValueEdit(src, item, text);
}

/**
 * Minimal edit that changes **just one field** inside an EdgeString scalar, leaving the source
 * alignment and spaces as they are.
 *
 * Confidence is built in three steps; if any step is unsure, it returns `null` and the caller falls
 * back to re-serialization (the same discipline as *"retreat to opaque and reject"* in `anchors.ts`:
 * never cut bytes at a wrong offset).
 *
 * 1. **Fix the value offset**: where the value starts differs per quoting style. With escapes or line
 *    folding the source slice differs from the parsed value, so reject (the span arithmetic would be
 *    off).
 * 2. **Fix the span**: `edgeStringFieldSpan` (core) traces back the parser's stripping order. It even
 *    verifies itself, so value-level meaning is already guaranteed here.
 * 3. **Re-parse afterwards**: YAML-level traps remain. In an unquoted scalar a `#` after a space is a
 *    **comment**, so the label or tag is silently cut off (measured: changing the label of
 *    `- a -> b:k | label` to `series #item` gives 0 YAML errors but the value becomes `series`). Return
 *    only after re-parsing the edited source and confirming **the item is still the same edge and the
 *    intended value survived**.
 *
 * > [!note] A mutant sweep confirmed this defense **as layers**: individual removals mask each other
 * > Removing the quote offset check of `1)` or the YAML error check of `3)` on its own broke no test,
 * > because another layer catches the same input (a wrong offset is filtered by the after-the-fact
 * > re-parse, and vice versa). So they are **kept**: neither logically contains the other, and they
 * > are cheap preconditions that each block a different failure on inputs not enumerated (single-quote
 * > `''`, block scalars, flow sequences). `anchors.ts` follows the same discipline with *"if the name
 * > found differs from `node.anchor`, retreat to opaque and reject"*: **never cut bytes at a wrong
 * > offset.** By contrast, the tag-only guard that was in `edgeStringFieldSpan` was **logically
 * > contained** in the self-verification and was removed (see the comment in that file). The
 * > criterion is "does removing it break silently".
 */
function inPlaceEdgeFieldEdit(
  src: string,
  item: YAML.Scalar,
  field: string,
  value: unknown,
): Edit | null {
  if (field !== "kind" && field !== "tags" && field !== "label") return null;
  if (typeof item.value !== "string") return null;
  const raw = item.value;
  const r = (item as YAML.Node).range;
  if (r == null) return null;

  // ── 1) value offset
  let valueStart: number;
  const style = item.type;
  if (style === "QUOTE_DOUBLE" || style === "QUOTE_SINGLE") {
    // Only when the inside of the quotes equals the value **character for character**: escapes shift the
    // offset.
    if (src.slice(r[0] + 1, r[1] - 1) !== raw) return null;
    valueStart = r[0] + 1;
  } else if (style === "PLAIN") {
    if (src.slice(r[0], r[0] + raw.length) !== raw) return null;
    valueStart = r[0];
  } else {
    return null; // BLOCK_LITERAL/BLOCK_FOLDED: newlines are mixed in, so the span cannot be trusted
  }

  // ── 2) span
  const span = edgeStringFieldSpan(raw, field, value as string | readonly string[] | undefined);
  if (span === null) return null;
  // Escape the new text in the host quoting style. The old path was `JSON.stringify(whole)` and avoided
  // this problem for free, so omitting it is a regression.
  let text = span.text;
  if (style === "QUOTE_DOUBLE") text = JSON.stringify(text).slice(1, -1);
  else if (style === "QUOTE_SINGLE") {
    if (text.includes("\n")) return null;
    text = text.replace(/'/g, "''");
  }
  const edit: Edit = { start: valueStart + span.start, end: valueStart + span.end, text };

  // ── 3) re-parse afterwards: is this item still the same edge
  const patched = src.slice(0, edit.start) + edit.text + src.slice(edit.end);
  let check: { data: unknown; doc: YamlDocument };
  try {
    check = parseDocument(patched);
  } catch {
    return null;
  }
  if (check.doc.errors.length > 0) return null;
  const before = parseEdgeString(raw);
  if ("error" in before) return null;
  const found = edgeInfos(check.doc).find((e) => e.from === before.edge.from && e.to === before.edge.to);
  if (found === undefined || !YAML.isScalar(found.item)) return null;
  const reparsed = parseEdgeString(String(found.item.value));
  if ("error" in reparsed) return null;
  /**
   * **Did the intended value survive**: even having got this far, YAML can eat the value.
   *
   * In an unquoted scalar `#` is a **comment**: changing the label of `- a -> b:k | L` to `has#hash`
   * passes with no syntax error, but the value is cut to `a -> b:k | has` and the label becomes `has`
   * (measured). Looking only at the three above (0 errors, still a scalar, parses) cannot catch that
   * loss.
   */
  const got = field === "kind" ? reparsed.edge.kind : field === "tags" ? reparsed.edge.tags : reparsed.edge.label;
  const want = field === "tags" ? (Array.isArray(value) ? [...(value as string[])] : value) : value;
  if (JSON.stringify(got ?? null) !== JSON.stringify(want ?? null)) return null;
  return edit;
}

// ── edge.reverse ───────────────────────────────────────────────────

/** Is there an anchor or alias inside the item: if so, a swap edit would touch shared values or break order. */
function hasAnchorOrAlias(node: YNode): boolean {
  let found = Boolean((node as YAML.Node).anchor) || YAML.isAlias(node);
  YAML.visit(node as YAML.Node, {
    Alias: () => {
      found = true;
      return YAML.visit.BREAK;
    },
    Node: (_k, n) => {
      if (n.anchor) {
        found = true;
        return YAML.visit.BREAK;
      }
      return undefined;
    },
  });
  return found;
}

/**
 * Source edit for reversing direction (03-ux §8.2, backlog #85): swaps **only the places**, without
 * changing the notation.
 *
 * - String edge: `reverseEdgeString` (core) swaps the two id places at their original widths. If
 *   unsure, falls back to re-serialization (the same order as `setEdgeField`).
 * - Object edge: swaps the **source text pieces** of the `from` and `to` values. The quoting style
 *   moves along. For `fromSide`/`toSide`, swaps the values if both exist and renames the key if only
 *   one does (the same result as core `reverseEdgeDef` swapping presence too). For `waypoints`,
 *   re-parses and then writes the reversed list with `setEdgeField`.
 *
 * Items involving anchors or aliases are rejected. Changing an anchor definition changes the alias
 * sites too, while core changes only this item, so doc↔source diverge (the "silent divergence" ADR
 * 0006 blocks). An alias item (`- *e`) is not seen by `edgeInfos` in the first place and ends as
 * "no such edge".
 */
function reverseEdge(src: string, doc: YamlDocument, id: string): string {
  const info = edgeInfos(doc).find((e) => e.id === id);
  if (!info) throw new SourcePatchError(`No such edge: ${id}`);
  const item = info.item;
  if (hasAnchorOrAlias(item)) {
    throw new SourcePatchError(`An edge with an anchor or alias cannot be reversed: ${id}`);
  }
  const want = structuredClone(info.base) as EdgeDef;
  delete want.id;
  reverseEdgeDef(want);

  let out: string;
  if (YAML.isScalar(item)) {
    const inPlace = inPlaceReverseEdit(src, item);
    if (inPlace !== null) out = applyEdits(src, [inPlace]);
    else {
      const asString = edgeStringIfExpressible(want as unknown as Record<string, unknown>);
      out = applyEdits(src, [replaceValueEdit(src, item, asString !== null ? JSON.stringify(asString) : yamlFlow(want))]);
    }
  } else if (YAML.isMap(item)) {
    out = applyEdits(src, swapMapEndpoints(src, item));
    if (want.waypoints !== undefined && want.waypoints.length > 1) {
      const { doc: d2 } = parseDocument(out);
      const moved = edgeInfos(d2).find((e) => e.index === info.index);
      if (!moved) throw new SourcePatchError(`Could not find the edge after reversing it: ${id}`);
      out = applyEdits(out, [setEdgeField(out, d2, moved.id, "waypoints", want.waypoints)]);
    }
  } else {
    throw new SourcePatchError(`This edge notation cannot be reversed: ${id}`);
  }

  // Check afterwards: did the edge in the same place become the intended definition. If not, emit no
  // bytes.
  const { doc: after } = parseDocument(out);
  const got = edgeInfos(after).find((e) => e.index === info.index)?.base;
  const norm = (e: EdgeDef | undefined) => {
    if (e === undefined) return null;
    const c = { ...e } as Record<string, unknown>;
    delete c.id;
    return canonicalJson(c);
  };
  if (norm(got) !== norm(want)) throw new SourcePatchError(`Reversing the edge did not match the source: ${id}`);
  return out;
}

/** Swaps the two id places of an EdgeString scalar in place. `null` if unsure (same discipline as `inPlaceEdgeFieldEdit`). */
function inPlaceReverseEdit(src: string, item: YAML.Scalar): Edit | null {
  if (typeof item.value !== "string") return null;
  const raw = item.value;
  const r = (item as YAML.Node).range;
  if (r == null) return null;
  const style = item.type;
  let valueStart: number;
  if (style === "QUOTE_DOUBLE" || style === "QUOTE_SINGLE") {
    if (src.slice(r[0] + 1, r[1] - 1) !== raw) return null;
    valueStart = r[0] + 1;
  } else if (style === "PLAIN") {
    if (src.slice(r[0], r[0] + raw.length) !== raw) return null;
    valueStart = r[0];
  } else {
    return null;
  }
  const next = reverseEdgeString(raw);
  if (next === null) return null;
  let text = next;
  if (style === "QUOTE_DOUBLE") text = JSON.stringify(text).slice(1, -1);
  else if (style === "QUOTE_SINGLE") text = text.replace(/'/g, "''");
  return { start: valueStart, end: valueStart + raw.length, text };
}

/** Edits that swap the `from`/`to` (and `fromSide`/`toSide`) places of an object edge. */
function swapMapEndpoints(src: string, map: YAML.YAMLMap): Edit[] {
  const pair = (k: string) => map.items.find((p) => keyName(p) === k);
  const slice = (n: unknown): { start: number; end: number; text: string } => {
    const r = requireRange(n as YNode);
    return { start: r[0], end: r[1], text: src.slice(r[0], r[1]) };
  };
  const swapValues = (a: string, b: string): Edit[] => {
    const va = slice(pair(a)!.value);
    const vb = slice(pair(b)!.value);
    return [
      { start: va.start, end: va.end, text: vb.text },
      { start: vb.start, end: vb.end, text: va.text },
    ];
  };
  const edits = swapValues("from", "to");
  const fs = pair("fromSide");
  const ts = pair("toSide");
  if (fs && ts) edits.push(...swapValues("fromSide", "toSide"));
  else if (fs || ts) {
    const [p, from, to] = fs ? [fs, "fromSide", "toSide"] : [ts!, "toSide", "fromSide"];
    const k = slice(p.key);
    edits.push({ start: k.start, end: k.end, text: k.text.replace(from, to) });
  }
  return edits;
}

// ── view.upsert / remove ───────────────────────────────────────────

/**
 * Are two values equal: a deep comparison independent of key order. It is **the test for not touching
 * unchanged fields**.
 *
 * A `JSON.stringify` comparison is not enough: `{kinds: [a], mode: any}` and `{mode: any, kinds: [a]}`
 * are the same view but different strings. Emitting an edit for that difference rewrites the bytes of
 * an unchanged field.
 */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  }
  const ka = Object.keys(a as object).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b as object).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/**
 * Modifies an existing view item **field by field**, without rewriting the whole item (backlog #80).
 *
 * ## Why rewriting the whole item was a problem
 *
 * `serializeSeqItem` does not look at the source notation at all. So a `view.upsert` that changed **not
 * one character** of the values rewrote the shipped fixture (measured): the one-line flow view
 * `- {id: auth-view, label: Auth, match: {kinds: [auth]}, default: true}` **blew up into a 6-line
 * block** (101 lines → 106 lines), and in a view already in block style the inner
 * `match: {tags: [caption]}` burst into 3 lines. End-of-line comments inside the item vanished too.
 *
 * ## Why it was not fixed until now, and what changed
 *
 * `comments.test.ts` locked this behavior as **the pinned status quo** and listed three reasons. Two
 * were closed:
 * - Field granularity **preserves** anchors and so runs into #9 (doc↔source semantic divergence on
 *   anchored value replacement) → **#9 was closed by #56 Phase 2.** `planAnchorWrite` (ADR 0006
 *   Phase 2) now holds that policy.
 * - The judgment to turn comment "loss" into "staleness" was #52, undecided → **#52 was settled as
 *   (a) keep the current behavior.**
 *
 * The third point ("core replaces the whole thing via `structuredClone`, so field granularity
 * redefines the op's meaning") is still live, and the answer is **it is no contract violation if the
 * resulting document is the same**: the loop below deletes keys that exist only in the source and adds
 * keys that exist only in the new value, so the doc result is identical to whole replacement (a test
 * pins this with `hashValue`).
 *
 * ## Why re-parse on every edit
 *
 * When **adding**, `setMapField` appends a line at the value end of the anchor pair. Adding two fields
 * at once, two edits aim at the same offset and the order becomes unstable. For the same reason as
 * `applyOpsToSourceReported`, which re-parses between ops, it is re-read per field here too: a view has
 * at most 11 fields, so the cost is negligible.
 */
function upsertViewFields(src: string, viewId: string, next: Record<string, unknown>): string {
  let out = src;
  for (const field of viewFieldsToTouch(src, viewId, next)) {
    const { data, doc } = parseDocument(out);
    const map = findViewMap(doc, viewId);
    // Unreachable: the caller finds and passes it, and `id` is filtered by `sameValue` and does not
    // change. Still, stopping quietly with `break` would emit a **half-edited source**, so throw (the
    // corruption guard cancels the op).
    if (map === undefined) throw new SourcePatchError(`No such view: ${viewId}`);
    const cur = (findViewData(data, viewId) ?? {})[field];
    const want = next[field];
    if (sameValue(cur, want)) continue; // **Unchanged fields: do not touch their bytes**
    out = applyEdits(out, [setMapField(out, doc, map, field, want, KNOWN_KEYS.view)]);
  }
  return out;
}

/** Fields to touch = (keys in the source) ∪ (keys of the new value). Only in the former: delete; only in the latter: add. */
function viewFieldsToTouch(src: string, viewId: string, next: Record<string, unknown>): string[] {
  const map = findViewMap(parseDocument(src).doc, viewId);
  const existing = map === undefined ? [] : map.items.map((p) => keyName(p) ?? "").filter((k) => k !== "");
  const wanted = Object.keys(next).filter((k) => next[k] !== undefined);
  return [...new Set([...existing, ...wanted])];
}

function findViewMap(doc: YamlDocument, viewId: string): YAML.YAMLMap | undefined {
  const seq = pairOf(rootMap(doc), "views")?.value;
  if (!YAML.isSeq(seq)) return undefined;
  return seq.items.find((v) => YAML.isMap(v) && getStr(v, "id") === viewId) as YAML.YAMLMap | undefined;
}

function findViewData(data: unknown, viewId: string): Record<string, unknown> | undefined {
  const views = (data as { views?: unknown })?.views;
  if (!Array.isArray(views)) return undefined;
  return views.find((v) => (v as { id?: unknown })?.id === viewId) as Record<string, unknown> | undefined;
}

function upsertView(src: string, doc: YamlDocument, view: ViewDef): string {
  const root = rootMap(doc);
  const viewsPair = pairOf(root, "views");
  if (viewsPair && isEmptySeqPair(viewsPair)) {
    // The views key exists but is empty: writing the key anew would give a duplicate key.
    return applyEdits(src, [fillEmptySeqEdit(src, root, viewsPair, [view], (i) => serializeSeqItem(view, i))]);
  }
  // Empty sequences were handled above, so a seq reaching here has items.
  const views = viewsPair?.value;
  if (YAML.isSeq(views)) {
    const idx = views.items.findIndex((v) => YAML.isMap(v) && getStr(v, "id") === view.id);
    if (idx >= 0) {
      // **Existing items are modified field by field** (#80): flow or block, the source notation stays.
      return upsertViewFields(src, view.id, view as unknown as Record<string, unknown>);
    }
    return applyEdits(src, [insertSeqItem(src, views, view)]);
  }
  // no views key → create at the end of the document. There is no source to keep, so re-serialization
  // is right.
  const rootEnd = requireRange(rootMap(doc))[2];
  const insOff = Math.min(rootEnd, src.length);
  const prefix = insOff > 0 && src[insOff - 1] !== "\n" ? "\n" : "";
  return applyEdits(src, [{ start: insOff, end: insOff, text: `${prefix}views:\n${serializeSeqItem(view, 2)}` }]);
}

function removeView(src: string, doc: YamlDocument, id: string): Edit {
  const pair = pairOf(rootMap(doc), "views");
  const views = pair?.value;
  if (!YAML.isSeq(views)) throw new SourcePatchError("There is no views sequence");
  const target = views.items.find((v) => YAML.isMap(v) && getStr(v, "id") === id);
  if (!target) throw new SourcePatchError(`No such view: ${id}`);
  return removeSeqItemEdit(src, doc, views, target as YNode, pair ?? null);
}

// ── node.wrap / unwrap (backlog #67) ──────────────────────────────
//
// Both **lift the source text**, for the same reason as `relocateNode` (re-serialization erases
// comments, flow notation and column alignment). For notations where a source transfer does not work
// (flow sequence, flow container, not enough space to outdent) they drop to a composition of the
// existing ops. The composition inherits each op's existing guards and fallbacks, so cases the fast
// path finds hard to judge can be left to it.
//
// **Comments follow their items.** In the old composition (`node.add` + `node.move` × n), because a
// move leaves comments at the source (#52 (a)), a comment above a grouped item was pushed below the
// group block and remained as if describing the next sibling. Here each item's "own share" is cut and
// moved with it (`itemChunk`). The rule differs from a move because in grouping the comment and its
// owner go **side by side to the same place**: section header or item description, it is still right
// above that item, and no bytes disappear.

/**
 * An item's **own share**: the comment run above + the body + trailing comments indented deeper than
 * the body.
 *
 * Why `range[2]` is not used (measured): a block map item's `range[2]` eats **up to the next item's
 * description comment and that line's indentation** (it ends at `- id: b ... # c description\n  `).
 * So the boundary is cut by indentation directly.
 *
 * - Above: comment lines indented at or below the dash column belong to this item (the same test as
 *   `insertPointBefore` of #38, plus an indentation condition). Blank lines at the head of the run are
 *   left out: including them would start right under `children:` with a blank line. Blank lines **in
 *   the middle** of the run are between comments, so they go along.
 * - Below: every line indented **deeper** than the dash column belongs to this item. Comments too, so a
 *   deep comment follows as an inner tail and a shallow one stays as the next item's description.
 *
 * The end is always a line start (except at the end of a file whose last line has no newline).
 */
function itemChunk(src: string, item: YNode, dashCol: number): { start: number; end: number } {
  const r = requireRange(item);
  const lineStart = itemLineStart(src, item);
  let start = lineStart;
  let run = lineStart;
  while (run > 0) {
    const ls = lineStartOf(src, run - 1);
    const line = src.slice(ls, run - 1);
    const t = line.trim();
    if (t.startsWith("#")) {
      if (leadingSpaces(src, ls) > dashCol) break; // the trailing comment inside the previous item
      start = ls;
    } else if (t !== "") break;
    run = ls;
  }
  // Below is cut **by lines only**: every line indented deeper than the dash column belongs to this item
  // (body continuation lines, block scalar content, inner trailing comments). `range[1]` is not trusted
  // either: with a trailing comment after the last item of a child seq, the container's `range[1]` ends
  // in the middle of the next sibling's line (measured). A blank line goes along only when a deeper line
  // follows it (a blank line inside a block scalar).
  let end = lineEndAfter(src, Math.max(r[0], lineStart));
  let probe = end;
  while (probe < src.length) {
    const next = lineEndAfter(src, probe);
    if (src.slice(probe, next).trim() === "") {
      probe = next;
      continue;
    }
    if (leadingSpaces(src, probe) <= dashCol) break;
    end = next;
    probe = next;
  }
  return { start, end };
}

/** End of the line containing `at` (after the newline). End of file if there is no newline. */
function lineEndAfter(src: string, at: number): number {
  const nl = src.indexOf("\n", at);
  return nl < 0 ? src.length : nl + 1;
}

/** Joins source pieces, adding a newline to a piece cut at the end of the file without one. */
function joinChunks(chunks: readonly string[]): string {
  return chunks.map((c) => (c.endsWith("\n") ? c : `${c}\n`)).join("");
}

/** That node's parent id (`null` for the root). `undefined` if there is no such node. */
function parentIdOf(seq: YAML.YAMLSeq, id: string, parent: string | null = null): string | null | undefined {
  for (const it of seq.items) {
    if (!YAML.isMap(it)) continue;
    if (getStr(it, "id") === id) return parent;
    const ch = pairOf(it, "children")?.value;
    if (YAML.isSeq(ch)) {
      const hit = parentIdOf(ch, id, getStr(it, "id") ?? null);
      if (hit !== undefined) return hit;
    }
  }
  return undefined;
}

/**
 * `node.wrap`: checks the same guards as core first (empty list, duplicates, missing node, not
 * siblings, container id conflict). The container goes into **the first item's position (document
 * order)**, and the children are ordered as in `ids` (core contract).
 */
function wrapNode(src: string, doc: YamlDocument, ids: readonly string[], container: NodeDef): string {
  if (ids.length === 0) throw new SourcePatchError("Nothing to wrap");
  if (new Set(ids).size !== ids.length) throw new SourcePatchError("The ids to wrap contain duplicates");
  if (locateNode(doc, container.id)) throw new SourcePatchError(`The container id already exists: ${container.id}`);
  const locs = ids.map((id) => {
    const loc = locateNode(doc, id);
    if (!loc) throw new SourcePatchError(`No such node: ${id}`);
    return loc;
  });
  const seq = locs[0]!.parentSeq;
  if (locs.some((l) => l.parentSeq !== seq)) throw new SourcePatchError("The nodes to wrap must be siblings");
  const { children: _drop, ...head } = container;

  const inPlace = wrapInPlace(src, seq, locs, head);
  if (inPlace !== null) {
    assertAliasesAfterAnchors(inPlace, ids.join(", "), "Group");
    return inPlace;
  }
  // Composition fallback: keep a placeholder child (moving into an empty container drops the move to
  // re-serialization, `grouping.ts`).
  const parentId = parentIdOf(nodesSeqOf(doc), ids[0]!) ?? null;
  let tmp = `${container.id}-tmp`;
  while (locateNode(doc, tmp)) tmp = `${tmp}_`;
  const insertAt = Math.min(...locs.map((l) => l.index));
  return applyOpsToSource(src, [
    { op: "node.add", parentId, index: insertAt, node: { ...head, children: [{ id: tmp }] } as NodeDef },
    ...ids.map((id): DocPatchOp => ({ op: "node.move", id, parentId: container.id })),
    { op: "node.remove", id: tmp },
  ]);
}

/**
 * Source transfer path. `null` if it does not work.
 *
 * When two items adjacent in document order are grouped together, the later item's share starts **at
 * the end of the earlier one**: all blank lines and comments between them follow. So the share of a
 * contiguous selection is one section of the source, and ungrouping (`unwrapInPlace`) returns the
 * same bytes to the same place.
 */
function wrapInPlace(src: string, seq: YAML.YAMLSeq, locs: readonly NodeLoc[], head: Omit<NodeDef, "children">): string | null {
  if (seq.flow === true) return null;
  const items = seq.items as YNode[];
  const dash = seqItemIndent(src, seq);
  const wrapped = new Set(locs.map((l) => l.index));
  const chunkAt = new Map<number, { start: number; end: number }>();
  for (const i of [...wrapped].sort((a, b) => a - b)) {
    const own = itemChunk(src, items[i]!, dash);
    const prev = chunkAt.get(i - 1);
    chunkAt.set(i, prev ? { start: prev.end, end: own.end } : own);
  }
  // The container's keys are at dash + 2 columns and the child dash at key column + 2 (same convention
  // as `addChildrenKey`), hence +4.
  const shift = 4;
  const children: string[] = [];
  for (const l of locs) {
    const c = chunkAt.get(l.index)!;
    const text = shiftIndent(joinChunks([src.slice(c.start, c.end)]), shift);
    if (text === null) return null;
    children.push(text);
  }
  const block = `${serializeSeqItem(head, dash)}${pad(dash + 2)}children:\n${children.join("")}`;
  const first = Math.min(...wrapped);
  const edits: Edit[] = [...chunkAt].map(([i, c]) => ({ start: c.start, end: c.end, text: i === first ? block : "" }));
  return applyEdits(src, edits);
}

/**
 * `node.unwrap`: replaces the container with its children (order kept). The comment above the
 * container stays in place, and the container's other keys disappear with it (core discards that
 * definition too and carries it only in the inverse op).
 */
function unwrapNode(src: string, doc: YamlDocument, id: string): string {
  const loc = locateNode(doc, id);
  if (!loc) throw new SourcePatchError(`No such node: ${id}`);
  const inPlace = unwrapInPlace(src, doc, loc);
  if (inPlace !== null) return inPlace;
  // Composition fallback: lift the children one by one in front of the container's position, then delete
  // the empty container.
  const parentId = parentIdOf(nodesSeqOf(doc), id) ?? null;
  const ch = pairOf(loc.map, "children")?.value;
  const childIds = YAML.isSeq(ch) ? ch.items.filter(YAML.isMap).map((m) => getStr(m, "id")!) : [];
  return applyOpsToSource(src, [
    ...childIds.map((cid, i): DocPatchOp => ({ op: "node.move", id: cid, parentId, index: loc.index + i })),
    { op: "node.remove", id },
  ]);
}

function unwrapInPlace(src: string, doc: YamlDocument, loc: NodeLoc): string | null {
  if (loc.parentSeq.flow === true || loc.map.flow === true) return null;
  const chPair = pairOf(loc.map, "children");
  const ch = chPair?.value;
  if (!YAML.isSeq(ch) || ch.flow === true || ch.items.length === 0) return null;
  const dash = seqItemIndent(src, loc.parentSeq);
  const childDash = seqItemIndent(src, ch);
  const items = ch.items as YNode[];
  const outer = itemChunk(src, loc.map, dash);
  // If `children` is the last key, lift up to the end of the container's share (including
  // container-level comments after the children). Otherwise the following keys are container data and
  // are discarded with it.
  const isLast = loc.map.items[loc.map.items.length - 1] === chPair;
  const liftStart = itemChunk(src, items[0]!, childDash).start;
  const liftEnd = isLast ? outer.end : itemChunk(src, items[items.length - 1]!, childDash).end;
  // If the disappearing part (container head, other keys) has an anchor, send it to the composition:
  // the guard of `node.remove` judges whether aliases remain and states the reason.
  const graph = extractAnchorGraph(doc, src);
  const ownStart = itemLineStart(src, loc.map);
  if (graph.entries.some((e) => e.definition.range[0] >= ownStart && e.definition.range[0] < outer.end && (e.definition.range[0] < liftStart || e.definition.range[0] >= liftEnd))) {
    return null;
  }
  const lifted = shiftIndent(joinChunks([src.slice(liftStart, liftEnd)]), dash - childDash);
  if (lifted === null) return null;
  return applyEdits(src, [{ start: ownStart, end: outer.end, text: lifted }]);
}
