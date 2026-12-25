/**
 * Policy for edits that **write to** an anchored value: ADR 0006 Phase 2 / backlog #9.
 *
 * The [[anchors]] graph built in Phase 1 unified the handling of edits that **delete or intercept**
 * an anchor. The other half is here: when an anchored value was **modified**, core (changes one place
 * in memory) and io (text, which reaches the alias sites too) diverged.
 *
 * ## There are only three verdicts
 *
 * | Plan | When | What io does |
 * |---|---|---|
 * | `expand` | The definition site is written and the batch does **not cover every** alias | Copy the old value's bytes into each alias site, then write normally → sharing is broken, matches core |
 * | `skip` | An alias site is written and the batch covers the definition and **all** aliases with the same value | Write nothing: the one definition op already changes that place → sharing is kept, matches core |
 * | `plain` | Everything else | Same as today |
 *
 * Why `skip` is needed: the ADR designed "[all shared places] = N-op fan-out", but **applied
 * literally, the anchor dies**. The value node range at an alias site is `*v` itself, so the
 * replacement overwrites it with a literal, and `&v` is left orphaned with zero aliases. The document
 * hashes match, so no check complains, but nothing is shared from the next edit on. Writing only the
 * definition gives the same document and keeps `*v` alive (measured).
 *
 * ## Expansion is a **byte copy**, not re-serialization
 *
 * The source bytes of the definition value go into the alias site as they are. The notation
 * (`[10, 20]` vs `{x: 10, y: 20}`) is preserved for free, `styledValue` is not involved and the
 * anchor token does not have to be touched. In exchange, **a multi-line value cannot be copied**:
 * putting it in an inline position breaks the indentation. Edits to such a definition are rejected.
 *
 * ## The anchor token stays
 *
 * After expansion `&v` is an orphan with zero aliases, but it is **entirely valid** (measured:
 * 0 diagnostics). Removing it would need a span helper that differs depending on whether the value is
 * on the same line or the next one (removing it unconditionally gives `BLOCK_AS_IMPLICIT_KEY`), and
 * it would throw away a name a person chose by hand. Following P6, we leave it alone.
 *
 * ## Why the verdict is recomputed for every op
 *
 * A plan made once at the start of the batch goes stale: when an earlier op changes the structure,
 * the sites shift (measured: a single `node.remove` moves the alias path from `nodes.2` to
 * `nodes.1`). So the plan is made from **the source just before that op**. Order independence comes
 * for free: in whatever order the ops arrive, each one sees only the facts at that moment.
 */
import { hashValue } from "@archflow/core";
import type { AnchorEntry, AnchorGraph } from "./anchors.js";

/** Structurally identical to `Edit` in `document.ts` (declared separately to avoid a dependency). */
export interface SourceEdit {
  start: number;
  end: number;
  text: string;
}

/** One write op of the batch, reduced to source coordinates. */
export interface WriteTarget {
  /** Range of the value node to be replaced. `null` for an op that creates a new key (no value to replace). */
  range: readonly [number, number] | null;
  /** The value to write. `undefined` = delete the field. */
  value: unknown;
}

export type AnchorWritePlan =
  | { kind: "plain" }
  | { kind: "skip" }
  | { kind: "expand"; edits: readonly SourceEdit[] };

const PLAIN: AnchorWritePlan = { kind: "plain" };
const SKIP: AnchorWritePlan = { kind: "skip" };

export class AnchorWriteError extends Error {}

const sameRange = (a: readonly [number, number], b: readonly [number, number] | null): boolean =>
  b !== null && a[0] === b[0] && a[1] === b[1];

/** Marker that separates "no op in the batch targets that place" from `undefined` (= delete intent). */
const UNWRITTEN = Symbol("unwritten");

/**
 * The value the batch **ultimately** writes to this range: if written several times,
 * **the last one wins**.
 *
 * Ops are applied one at a time in array order (core does the same). So "is there an op somewhere in
 * the batch that writes this value here?" is the wrong question: if a later op writes the same place
 * **again**, the value that actually remains is that later op's. Picking any op with `some()` cannot
 * tell an intermediate value from the final one and misjudges the fan-out (measured: in
 * `set(a,X) → set(box,…) → set(a,Y) → set(b,X) → set(b,Z)` the old check said "there is an op
 * writing X to a and one writing X to b", mistook the first a-write for a fan-out and skipped it.
 * But a's **final value is Y**, so core ended up with a=Y·b=Z while io dragged b to Y through the
 * anchor: a silent divergence, caught by a property test after 20000+ runs).
 */
function finalValueAt(batch: readonly WriteTarget[], at: readonly [number, number]): unknown {
  let result: unknown = UNWRITTEN;
  for (const t of batch) if (sameRange(at, t.range)) result = t.value;
  return result;
}

/**
 * Will **the definition and all aliases converge on the same value** when this batch ends, i.e. did
 * the user pick "all N shared places"? This looks at **the final result of the whole batch**, not at
 * the value the current op writes (see `finalValueAt` above).
 *
 * If even one is not written or ends with a different value, it is not a fan-out. Mistaking a partial
 * fan-out for a fan-out makes the missing sites change along with the anchor and diverge from core,
 * a divergence that used to happen silently with 0 diagnostics.
 */
function isFullFanout(entry: AnchorEntry, batch: readonly WriteTarget[]): boolean {
  const defFinal = finalValueAt(batch, entry.definition.range);
  // **Deletion cannot ride the fan-out.** Skipping the alias ops would leave those aliases unresolved
  // the moment the definition is deleted, and the document could not be read. So the definition site of
  // a deletion is always `expand`: after the old value is put into the alias sites, the definition pair
  // disappears anchor and all (that is where the fix for #53 lives), and the alias delete ops in the
  // same batch remove the remaining literals. This way both orders meet at the same result:
  //   definition first → expand, then remove → the alias op removes the remaining `label: L`
  //   alias first → remove the alias pair → at the definition op there are 0 aliases, a plain removal
  // Previously the first order failed the whole batch with SourcePatchError (Phase 1's unresolved guard).
  if (defFinal === UNWRITTEN || defFinal === undefined) return false;
  const want = hashValue(defFinal);
  return entry.aliases.every((a) => {
    const aliasFinal = finalValueAt(batch, a.range);
    return aliasFinal !== UNWRITTEN && aliasFinal !== undefined && hashValue(aliasFinal) === want;
  });
}

/** Edits that copy the definition value's **bytes as they are** into each alias site. */
function expansionEdits(src: string, entry: AnchorEntry): readonly SourceEdit[] {
  const [from, to] = entry.definition.range;
  const text = src.slice(from, to);
  if (text.includes("\n")) {
    const where = entry.aliases.map((a) => a.path.join("/")).join(", ");
    throw new AnchorWriteError(
      `The value of anchor &${entry.name} spans several lines and cannot be expanded where its aliases are (${where}); ` +
        `write the value on one line or remove the aliases first`,
    );
  }
  return entry.aliases.map((a) => ({ start: a.range[0], end: a.range[1], text }));
}

/**
 * How to handle this write op.
 *
 * `self` must be in `batch` (the fan-out check counts itself too).
 */
export function planAnchorWrite(
  src: string,
  graph: AnchorGraph,
  self: WriteTarget,
  batch: readonly WriteTarget[],
): AnchorWritePlan {
  if (self.range === null || graph.entries.length === 0) return PLAIN;

  const definedHere = graph.entries.find((e) => sameRange(e.definition.range, self.range));
  if (definedHere !== undefined) {
    if (definedHere.aliases.length === 0) return PLAIN; // nothing is shared
    if (isFullFanout(definedHere, batch)) return PLAIN;
    return { kind: "expand", edits: expansionEdits(src, definedHere) };
  }

  const aliasHere = graph.entries.find((e) => e.aliases.some((a) => sameRange(a.range, self.range)));
  if (aliasHere !== undefined && isFullFanout(aliasHere, batch)) return SKIP;
  return PLAIN;
}

