/**
 * Validation in 2 stages (structural Ajv → semantic E2xx/W3xx). Returns the normalized ArchDoc and
 * diagnostics. path is an array of JSON Pointer segments (R34). io fills line/col by source mapping.
 */
import { Ajv2020 } from "ajv/dist/2020.js";
import type { ErrorObject } from "ajv";
import type {
  ArchDoc, Diagnostic, EdgeDef, NodeDef, ViewDef, VariantDef,
} from "./types.js";
import { SCHEMA, KNOWN_KEYS } from "./schema.js";
import { BUILTIN_VARIANTS, ID_RE } from "./constants.js";
import { parseEdgeString, serializeEdgeString } from "./edgestring.js";
import { suggest, ignoresChildPosition, isLayoutPlaced } from "./normalize.js";

const ajv = new Ajv2020({ strict: false, allErrors: true });
const ajvValidate = ajv.compile(SCHEMA);

type Path = (string | number)[];
const D = (
  code: string, severity: Diagnostic["severity"], message: string, path: Path,
  extra?: Partial<Diagnostic>,
): Diagnostic => ({ code, severity, message, path, ...extra });

/**
 * Values from the document **can have any shape, whatever the type declarations say**:
 * `validate(input: unknown)` is the contract, and the `as` casts in the normalization below do not
 * erase that fact (backlog #30). Pass leaves through these narrowing functions before touching them.
 *
 * **Leaves of the wrong type are skipped silently**, because the schema has already raised E101/E104
 * on that path (`node.variant`·`edge.from`/`to`/`kind`·`matcher.*`·`view.collapse`·`icons.inline`
 * are all typed in the schema). Raising E2xx on top piles up duplicate markers on one line and,
 * worse, gives **diagnostics that blame the wrong cause** such as `E206 from == to ("undefined")`
 * (with both `from`/`to` missing, `undefined === undefined` makes a self-loop: measured).
 *
 * Why throwing is the worst: the try/catch in `io.checkSource` collapses it into one E000
 * **without a position**, so the user cannot tell which line is at fault.
 */
const strOf = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const arrOf = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v : []);
const objOf = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

export function validate(input: unknown): { doc?: ArchDoc; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];

  // ── 0. Minimal shape ──────────────────────────
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    diagnostics.push(D("E000", "error", "The document root must be an object", []));
    return { diagnostics };
  }
  const raw = input as Record<string, unknown>;

  // ── 1. Structural validation (Ajv) ────────────
  if (!ajvValidate(raw)) {
    for (const e of (ajvValidate.errors ?? [])) diagnostics.push(mapAjvError(e));
  }

  // ── 2. Normalization (EdgeString parsing, tags/tuple) → ArchDoc ──
  // `edgeAt[i]` = **the position in the source `edges` array** of the normalized `doc.edges[i]`.
  // EdgeStrings that fail to parse and non-object items drop out in normalization and shift later
  // indexes, so diagnostic paths built from normalized indexes would make the sourcemap mark the
  // wrong line (#30-3).
  const edgeAt: number[] = [];
  const doc = normalizeDoc(raw, diagnostics, edgeAt);

  /**
   * Fatal structural error = **`version`/`nodes` itself** is missing or its type has collapsed →
   * semantic checks are skipped.
   *
   * Why the path **length of 1** is checked (#30): it used to look only at the first segment and treat
   * even **one leaf type error** such as `nodes[0].z` as fatal. So writing `z: "x"` on one node made
   * the duplicate id (E202), missing reference (E201) and ancestor↔descendant (E211) diagnostics
   * **vanish entirely** (measured): the user could not see the other errors until fixing that one typo.
   * A leaf type error marks only that leaf, and the rest is still checked.
   *
   * `strOf`/`arrOf`/`objOf` guarantee that the semantic checks below do not throw whatever shape a
   * leaf has: this narrowing and that guard are a pair. Reverting one means reverting both.
   */
  const fatal = diagnostics.some(
    (d) => d.severity === "error" && (d.code === "E101" || d.code === "E104") &&
      d.path.length === 1 && (d.path[0] === "version" || d.path[0] === "nodes"),
  );
  if (!fatal && doc) semanticChecks(doc, raw, diagnostics, edgeAt);

  return { doc, diagnostics };
}

// ── Ajv errors → catalog codes ──────────────────────
function mapAjvError(e: ErrorObject): Diagnostic {
  const path = pointerToArray(e.instancePath);
  switch (e.keyword) {
    case "required": {
      const miss = (e.params as { missingProperty: string }).missingProperty;
      return D("E101", "error", `Missing required field '${miss}'`, [...path, miss]);
    }
    case "enum": {
      const allowed = (e.params as { allowedValues: unknown[] }).allowedValues;
      return D("E103", "error", `Value not allowed; expected one of: ${allowed.join(", ")}`, path,
        { hint: `Allowed values: ${allowed.join(" | ")}` });
    }
    case "pattern":
      return D("E105", "error", "Invalid id; it must match ^[a-z][a-z0-9_-]{0,63}$ (lowercase kebab-case)", path,
        { hint: "Examples: signin, encoder-host" });
    case "type":
      return D("E104", "error", `Wrong type; expected ${(e.params as { type: string }).type}`, path);
    case "minimum":
    case "maximum":
      return D("E104", "error", `Out of range: ${e.message}`, path);
    default:
      return D("E104", "error", e.message ?? "Invalid structure", path);
  }
}

function pointerToArray(ptr: string): Path {
  if (!ptr) return [];
  return ptr.split("/").slice(1).map((seg) => {
    const s = seg.replace(/~1/g, "/").replace(/~0/g, "~");
    return /^\d+$/.test(s) ? Number(s) : s;
  });
}

// ── Normalization ─────────────────────────────────
function normalizeDoc(
  raw: Record<string, unknown>, diags: Diagnostic[], edgeAt: number[],
): ArchDoc | undefined {
  if (typeof raw.version !== "number") return undefined;
  const doc: ArchDoc = {
    version: raw.version as 1,
    nodes: arrOf(raw.nodes).map((n) => normalizeNode(n)),
  };
  if (raw.meta) doc.meta = raw.meta as ArchDoc["meta"];
  if (raw.defaults) doc.defaults = raw.defaults as ArchDoc["defaults"];
  if (raw.kinds) doc.kinds = raw.kinds as ArchDoc["kinds"];
  if (raw.variants) doc.variants = raw.variants as ArchDoc["variants"];
  if (raw.icons) doc.icons = raw.icons as ArchDoc["icons"];
  if (raw.theme) doc.theme = raw.theme as ArchDoc["theme"];
  if (typeof raw.legend === "boolean") doc.legend = raw.legend;
  // A non-array views is not carried over: Ajv already raised E104, and passing it on would make the
  // forEach of the semantic validation below throw, a crash instead of diagnostics (edges are filtered
  // below for the same reason).
  if (Array.isArray(raw.views)) doc.views = raw.views as ViewDef[];

  const edges: EdgeDef[] = [];
  arrOf(raw.edges).forEach((er, i) => {
    if (typeof er === "string") {
      const p = parseEdgeString(er);
      if ("error" in p) {
        diags.push(D("E106", "error", `EdgeString syntax error: ${p.error}`, ["edges", i],
          { hint: 'Format: "from -> to : kind #tag | label"' }));
      } else {
        edges.push(p.edge);
        edgeAt.push(i);
      }
    } else if (er && typeof er === "object" && !Array.isArray(er)) {
      edges.push(normalizeEdge(er as Record<string, unknown>));
      edgeAt.push(i);
    }
  });
  doc.edges = edges;
  return doc;
}

function normalizeNode(raw: unknown): NodeDef {
  // A non-object item **keeps its slot as an empty node** (not filtered out): shifting indexes would
  // make all diagnostics of the following siblings point at the wrong line. Ajv already raised E104
  // at this slot.
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {} as unknown as NodeDef;
  const n = raw as Record<string, unknown>;
  const node = { ...n } as unknown as NodeDef;
  if (typeof n.tags === "string") node.tags = [n.tags];
  if (Array.isArray(n.position)) node.position = { x: n.position[0] as number, y: n.position[1] as number };
  if (Array.isArray(n.size)) node.size = { w: n.size[0] as number, h: n.size[1] as number };
  if (Array.isArray(n.children)) node.children = n.children.map((c) => normalizeNode(c));
  return node;
}

function normalizeEdge(e: Record<string, unknown>): EdgeDef {
  const edge = { ...e } as unknown as EdgeDef;
  if (typeof e.tags === "string") edge.tags = [e.tags];
  if (Array.isArray(e.waypoints)) {
    edge.waypoints = (e.waypoints as unknown[]).map((w) =>
      Array.isArray(w) ? { x: w[0] as number, y: w[1] as number } : (w as { x: number; y: number }),
    );
  }
  return edge;
}

// ── Semantic validation ───────────────────────────
function semanticChecks(
  doc: ArchDoc, raw: Record<string, unknown>, diags: Diagnostic[], edgeAt: number[],
): void {
  // Index nodes + duplicates (E202) + position on row/grid children (W303) + leaf layout/header (W304)
  const idFirstPath = new Map<string, Path>();
  const allIds = new Set<string>();
  const ancestorsOf = new Map<string, Set<string>>();
  const isContainer = new Map<string, boolean>();
  /** Nodes whose place layout decides: used for the W308 (waypoints ignored) decision (#65). */
  const layoutPlaced = new Set<string>();

  const walk = (nodes: readonly NodeDef[], path: Path, parentLayoutMode: string | undefined, ancestry: string[]) => {
    nodes.forEach((n, i) => {
      const np: Path = [...path, i];
      const id = strOf(n.id);
      if (id !== undefined) {
        if (allIds.has(id)) {
          const first = idFirstPath.get(id)!;
          diags.push(D("E202", "error", `Duplicate node id "${id}"`, [...np, "id"],
            { hint: `First defined at: ${first.join("/")}` }));
        } else {
          allIds.add(id);
          idFirstPath.set(id, np);
          ancestorsOf.set(id, new Set(ancestry));
        }
      }
      const hasChildren = Array.isArray(n.children) && n.children.length > 0;
      // If the id is not a string (schema required/type violation), nothing can reference this node.
      // This guard **does not change observable behavior** (lookup keys are always strings, so an
      // undefined key is never read; confirmed by a mutant sweep). It is type honesty, so as not to push
      // `id!` into a `Map<string, …>`. For the same reason `ancestry` below holds only strings.
      if (id !== undefined) isContainer.set(id, hasChildren);

      if (ignoresChildPosition(parentLayoutMode) && n.position) {
        diags.push(D("W303", "warning", `position is ignored on children of a ${parentLayoutMode} layout`, [...np, "position"]));
      }
      // Without `position`, or under an auto parent, ELK decides the place, and absolute waypoints on that
      // node drift with every re-layout (the coordinate system rationale in §4.1 states that trade-off).
      if (id !== undefined && isLayoutPlaced(n.position != null, parentLayoutMode)) layoutPlaced.add(id);
      if (!hasChildren && (n.layout || n.header)) {
        diags.push(D("W304", "warning", "layout/header has no effect on a leaf node", np));
      }
      /**
       * **A field that is declared but read by no one** (W309, backlog #18).
       *
       * `badges` is in the schema, the type, `KNOWN_KEYS` and the `node.set` field union, so it **passes
       * validation cleanly but is rendered nowhere**: `SceneNode` has no such field, so neither the canvas
       * nor export can see it. Whether a person or an agent (05-ai-bridge) writes it in, it silently
       * disappears.
       *
       * No render path was built because 03-ux §1.5 already recorded that decision: *"badges are
       * deliberately excluded … add them when there is a render path"*. No spec puts this in v1 scope (not
       * one line in the include/exclude lists of 00-DESIGN §3, R1~R40 or the acceptance criteria of
       * 09-verification), 02-boxmodel **reserves no geometry** (header height looks only at `sublabel`),
       * and the `PlacedBadge` used by 06-export is defined nowhere in the repo. It differs from cases like
       * sublabel (#40), where the evidence came from four directions: here the only evidence is one row of
       * a field table, and the same document withdrew it itself.
       *
       * So it is neither built nor deleted: **the silence is removed**. Deleting it from the schema would
       * be a breaking change needing the versioning of §9, and this repo already reports "written but has
       * no effect" with a W code (W302·W303·W304).
       */
      if (Array.isArray(n.badges) && n.badges.length > 0) {
        diags.push(
          D("W309", "warning", "badges are not rendered yet; the value is kept but does not appear on the canvas or in exports", [
            ...np,
            "badges",
          ]),
        );
      }
      // unknown keys
      checkUnknownKeys(n as unknown as Record<string, unknown>, KNOWN_KEYS.node, np, diags, "node");

      if (hasChildren) {
        walk(n.children!, [...np, "children"], strOf(objOf(n.layout).mode) ?? "free",
          id === undefined ? ancestry : [...ancestry, id]);
      }
    });
  };
  // `doc.nodes` is the array `normalizeDoc` built just above (the invariant is proven within this
  // file): wrapping it in `arrOf` would falsely signal that "it may not be an array". The fields
  // **inside** a node, on the other hand, are user input spread as is, so they go through narrowing.
  walk(doc.nodes, ["nodes"], undefined, []);

  // set of kinds/variants definitions
  const kindSet = new Set<string>(["default", ...Object.keys(objOf(doc.kinds))]);
  // BUILTIN_VARIANTS is the single source of the built-in list. Duplicating it here as literals would
  // mean that adding a built-in variant leaves validation unaware while resolve and the inspector know
  // it, raising a bogus E204.
  const variantSet = new Set<string>([...Object.keys(BUILTIN_VARIANTS), ...Object.keys(objOf(doc.variants))]);
  const usedKinds = new Set<string>();
  const usedVariants = new Set<string>();

  // variant extends cycle (E210)
  detectVariantCycles(objOf(doc.variants) as Record<string, VariantDef>, diags);

  /** `shape` of a variant along its `extends` chain. `seen` guards against a cycle (E210 reports it). */
  const variantDefs: Record<string, unknown> = { ...BUILTIN_VARIANTS, ...objOf(doc.variants) };
  const shapeOfVariant = (name: string | undefined, seen = new Set<string>()): unknown => {
    if (name === undefined || seen.has(name)) return undefined;
    seen.add(name);
    const def = objOf(variantDefs[name]);
    return def.shape ?? shapeOfVariant(strOf(def.extends), seen);
  };

  // node variant reference (E204) + shape on a container (W304)
  const walk2 = (nodes: readonly NodeDef[], path: Path) => {
    nodes.forEach((n, i) => {
      const np: Path = [...path, i];
      const variant = strOf(n.variant);
      if (variant !== undefined && variant !== "") {
        usedVariants.add(variant);
        if (!variantSet.has(variant)) {
          diags.push(D("E204", "error", `Undefined variant "${variant}"`, [...np, "variant"],
            { suggestions: suggest(variant, [...variantSet]), hint: `Defined variants: ${[...variantSet].join(", ")}` }));
        }
      }
      // The mirror image of layout/header on a leaf: written, but without effect on this kind of node.
      // Only what the node itself says counts: a `defaults.node.variant` is not written on the container.
      const ownShape = objOf(n.style).shape;
      const shape = ownShape ?? shapeOfVariant(variant);
      if (arrOf(n.children).length > 0 && (shape === "cylinder" || shape === "diamond")) {
        diags.push(D("W304", "warning", `shape has no effect on a container; only leaf nodes are drawn as a ${shape}`,
          ownShape !== undefined ? [...np, "style", "shape"] : [...np, "variant"]));
      }
      walk2(arrOf(n.children) as NodeDef[], [...np, "children"]);
    });
  };
  walk2(doc.nodes, ["nodes"]);

  // edge checks (E201/E203/E206 + ancestor↔descendant E211[R12])
  arrOf(doc.edges).forEach((edge, i) => {
    const e = edge as EdgeDef;
    // Build the path from the source index: normalized indexes shift after parse failures (#30-3).
    const at = edgeAt[i] ?? i;
    const ep: Path = ["edges", at];
    const from = strOf(e.from);
    const to = strOf(e.to);
    for (const [end, val] of [["from", from], ["to", to]] as const) {
      // Not a string (including missing): the schema already raised E101/E104, so do not add another.
      if (val !== undefined && !allIds.has(val)) {
        diags.push(D("E201", "error", `Unknown node id "${val}"`, [...ep, end],
          { suggestions: suggest(val, [...allIds]), hint: "edges.from/to must be a nodes[].id (containers included)" }));
      }
    }
    if (from !== undefined && from === to) diags.push(D("E206", "error", `Self-loop: from == to ("${from}")`, ep));
    const kind = strOf(e.kind ?? "default");
    if (kind !== undefined) {
      usedKinds.add(kind);
      if (!kindSet.has(kind)) {
        // `"a -> b : query"` is how Mermaid writes a label; here the word after `:` is a kind.
        const written = arrOf(raw.edges)[at];
        const asLabel = typeof written === "string" && e.label === undefined
          ? `. A label goes after "|", not after ":": "${serializeEdgeString({ ...e, kind: "default", label: kind })}"`
          : "";
        diags.push(D("E203", "error", `Undefined kind "${kind}"`, [...ep, "kind"],
          { suggestions: suggest(kind, [...kindSet]), hint: `Defined kinds: ${[...kindSet].join(", ")}${asLabel}` }));
      }
    }
    // ancestor↔descendant (R12 = error)
    if (from !== undefined && to !== undefined && allIds.has(from) && allIds.has(to)) {
      if (ancestorsOf.get(to)?.has(from) || ancestorsOf.get(from)?.has(to)) {
        diags.push(D("E211", "error", `Edge between a container and its own descendant (${from} ↔ ${to}); routing is undefined when one contains the other [R12]`, ep));
      }
    }
    /**
     * **W308: waypoints of an auto-placed endpoint are ignored** (§8.3 catalog · #65).
     *
     * `waypoints` are absolute coordinates (§4.1). When layout decides an endpoint's place, they drift
     * with every re-layout, so the scene **actually ignores them** (`compileEdges`), and this warning
     * reports that. Warning without ignoring would make the message false, and ignoring without warning
     * leads to *"why are my waypoints not working"* (the symptom ADR 0002 recorded).
     *
     * Cases that become invalid through a lift (collapse, manual hide) are **not diagnosed here**: that
     * results from session and view state, not from the document, so it does not fit a document warning
     * that shows on every open (the scene ignores them in that case too).
     */
    if (Array.isArray(e.waypoints) && e.waypoints.length > 0) {
      const loose = [from, to].filter((v) => v !== undefined && layoutPlaced.has(v));
      if (loose.length > 0) {
        diags.push(D("W308", "warning",
          `waypoints ignored because auto layout places the endpoint (${loose.join(", ")}); they apply once that node has a position`,
          [...ep, "waypoints"]));
      }
    }
    // Check unknown keys only if the source was an object: an EdgeString has only the parser's keys.
    const rawEdge = arrOf(raw.edges)[at];
    if (rawEdge !== null && typeof rawEdge === "object") {
      checkUnknownKeys(e as unknown as Record<string, unknown>, KNOWN_KEYS.edge, ep, diags, "edge");
    }
  });

  // view checks (E205/E208 + collapse on a leaf W307)
  let defaultCount = 0;
  arrOf(doc.views).forEach((view, i) => {
    const vp: Path = ["views", i];
    // Skip non-object view items: the schema raised E104. views normalize 1:1, so indexes do not shift.
    if (view === null || typeof view !== "object" || Array.isArray(view)) return;
    const v = view as ViewDef;
    if (v.id === "all") diags.push(D("E207", "error", 'View id "all" is reserved [R21]', [...vp, "id"]));
    /**
     * `highlight` → `focus` deprecation (#83 · §8.4). `compile` still reads it, so this warning asks to
     * fix the **notation, not the behavior**. If `focus` is also present, say that it is the canonical
     * one: when the two fields say opposite things, which one won must not go unsaid.
     */
    if (v.highlight !== undefined) {
      diags.push(D("W305", "warning",
        v.focus === undefined
          ? 'highlight is deprecated; use focus: "highlight"'
          : 'highlight is deprecated and focus is also set; focus takes precedence',
        [...vp, "highlight"]));
    }
    if (v.default) defaultCount++;
    // match refs
    const match = objOf(v.match);
    arrOf(match.nodes).forEach((selRaw, j) => {
      const sel = strOf(selRaw);
      if (sel === undefined) return;
      const isGlob = sel.includes("*");
      const matched = isGlob ? [...allIds].some((id) => globMatch(sel, id)) : allIds.has(sel);
      if (!matched) {
        // A glob with 0 matches is **W310**. It used to borrow W305, but W305 in the catalog is
        // "use of a deprecated field" (§8.3), and #83 started using it with that meaning.
        diags.push(D(isGlob ? "W310" : "E205", isGlob ? "warning" : "error",
          isGlob ? `View match glob matches no nodes: "${sel}"` : `View match refers to an unknown node: "${sel}"`, [...vp, "match", "nodes", j],
          isGlob ? {} : { suggestions: suggest(sel, [...allIds]) }));
      }
    });
    arrOf(match.kinds).forEach((kRaw, j) => {
      const k = strOf(kRaw);
      if (k === undefined) return;
      if (!kindSet.has(k)) diags.push(D("E205", "error", `View match refers to an unknown kind: "${k}"`, [...vp, "match", "kinds", j],
        { suggestions: suggest(k, [...kindSet]) }));
    });
    arrOf(match.variants).forEach((vaRaw, j) => {
      const va = strOf(vaRaw);
      if (va === undefined) return;
      if (!variantSet.has(va)) diags.push(D("E205", "error", `View match refers to an unknown variant: "${va}"`, [...vp, "match", "variants", j]));
    });
    arrOf(v.collapse).forEach((idRaw, j) => {
      const id = strOf(idRaw);
      if (id === undefined) return;
      if (allIds.has(id) && isContainer.get(id) === false) {
        diags.push(D("W307", "warning", `view.collapse target "${id}" is a leaf, not a container`, [...vp, "collapse", j]));
      } else if (!allIds.has(id)) {
        diags.push(D("E205", "error", `view.collapse refers to an unknown node: "${id}"`, [...vp, "collapse", j]));
      }
    });
    checkUnknownKeys(v as unknown as Record<string, unknown>, KNOWN_KEYS.view, vp, diags, "view");
  });
  if (defaultCount > 1) diags.push(D("E208", "error", `${defaultCount} views have default: true (at most 1 allowed)`, ["views"]));

  // unused kind/variant (W302)
  for (const k of Object.keys(objOf(doc.kinds))) {
    if (!usedKinds.has(k)) diags.push(D("W302", "warning", `Unused kind "${k}"`, ["kinds", k]));
  }
  for (const va of Object.keys(objOf(doc.variants))) {
    if (!usedVariants.has(va)) diags.push(D("W302", "warning", `Unused variant "${va}"`, ["variants", va]));
  }

  // Declared but unrendered fields (W309): there is one more like `badges`: `icons.inline` exists only
  // in the type and schema with 0 consumers, so inline SVG in a document is not used by icon lookup.
  if (Object.keys(objOf(objOf(doc.icons).inline)).length > 0) {
    diags.push(
      D("W309", "warning", "icons.inline is not used yet; inline SVGs are not considered when resolving icons", [
        "icons",
        "inline",
      ]),
    );
  }

  // top-level unknown keys
  checkUnknownKeys(raw, KNOWN_KEYS.root, [], diags, "root");
}

function detectVariantCycles(variants: Record<string, VariantDef>, diags: Diagnostic[]): void {
  for (const start of Object.keys(variants)) {
    const seen = new Set<string>();
    let cur: string | undefined = start;
    const chain: string[] = [];
    while (cur && variants[cur]) {
      if (seen.has(cur)) {
        diags.push(D("E210", "error", `Circular variant extends: ${[...chain, cur].join(" → ")}`, ["variants", start]));
        break;
      }
      seen.add(cur);
      chain.push(cur);
      cur = strOf(objOf(variants[cur]).extends);
    }
  }
}

function checkUnknownKeys(
  obj: Record<string, unknown>, known: readonly string[], path: Path,
  diags: Diagnostic[], _kind: string,
): void {
  for (const key of Object.keys(obj)) {
    if (key === "meta" || key.startsWith("x-") || key.startsWith("_")) continue;
    if ((known as readonly string[]).includes(key)) continue;
    const near = suggest(key, known as string[], 2);
    if (near.length > 0) {
      diags.push(D("E102", "error", `Unknown key "${key}"; did you mean "${near[0]}"?`, [...path, key],
        { suggestions: near }));
    } else {
      diags.push(D("W102", "warning", `Unknown key "${key}"`, [...path, key],
        { hint: `Valid keys: ${known.join(", ")}` }));
    }
  }
}

/** Simple glob matching (`*` only). */
export function globMatch(pattern: string, value: string): boolean {
  const re = new RegExp("^" + pattern.split("*").map(escapeRe).join(".*") + "$");
  return re.test(value);
}
function escapeRe(s: string): string {
  return s.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}
