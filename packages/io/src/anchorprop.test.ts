/**
 * Property tests on documents with anchors: ADR 0006 / backlog #56.
 *
 * Closes the blind spot that IMPLEMENTATION_STATUS had long listed as a remaining risk:
 * *"the fast-check properties do not generate anchors, so they cannot catch it."* The property in
 * `document.test.ts` uses one fixture (0 anchors), so it **never once walks** the anchor path.
 *
 * ## Contract
 *
 *   Every op is **(success ∧ core≡io)** or a **clear rejection**. "Succeeded but the two ledgers
 *   diverge" is forbidden.
 *
 * ## Why a table of expected values is needed
 *
 * Simply allowing rejection (`catch { return true }`) stays **green even if the guards retreat to
 * rejecting everything**: turning a branch that is handled today into a rejection tomorrow and
 * passing is the easiest self-deception. So the expected outcome is written per document, and checked
 * **statistically** at the end (a pile of rejections only is a failure).
 *
 * What is marked `diverges` is **Phase 2 (#9) territory**: editing an anchored value, io changes the
 * alias sites too while core changes one place. Phase 1 does not change the write policy, so that
 * divergence is **pinned as today's fact**. Phase 2 will flip this table.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { applyOps, hashValue, validate, type ArchDoc, type DocPatchOp } from "@archflow/core";
import { applyOpsToSource, parseDocument } from "./document.js";

type Outcome = "eq" | "diverge" | "refused";

interface Doc {
  src: string;
  why: string;
}

/**
 * Small anchor documents. Not fixture variations but **only the defect surfaces**: the fixtures have
 * block `nodes:`, so they never reach the flow insert and remove paths at all (measured).
 *
 * An unknown root key (`x-ref`) serves as the alias holder: it raises no `checkSource` diagnostics
 * and validate silently drops it, so it does not affect the hash on the core side (measured).
 */
const DOCS: Record<string, Doc> = {
  flowAnchorNoAlias: {
    src: "version: 1\nnodes: [&an {id: a}, {id: b}]\n",
    why: "#39 insertion hijack and the anchor left by flow removal. No alias, so everything must succeed",
  },
  flowAnchorAlias: {
    src: "version: 1\nnodes: [&an {id: a}, {id: b}]\nx-ref: *an\n",
    why: "the alias is outside: removals that touch that item are rejected, the rest succeed",
  },
  blockAnchorAlias: {
    src: "version: 1\nnodes:\n  - &an {id: a}\n  - {id: b}\nx-ref: *an\n",
    why: "block must follow the same rule as flow (block used to delete silently)",
  },
  keyAnchor: {
    src: "version: 1\nnodes: [{id: a, &k label: L, sublabel: S}, {id: b}]\n",
    why: "#53 key anchor: with no alias it must be removed with its anchor and leave no empty key",
  },
  keyAnchorAlias: {
    src: "version: 1\nnodes: [{id: a, &k label: L, sublabel: S}, {id: b}]\nx-ref: *k\n",
    why: "#53 rebinding: removing that field must be rejected",
  },
  innerAnchorBothInside: {
    src: "version: 1\nnodes:\n  - id: box\n    children:\n      - {id: a, label: &v L}\n      - {id: b, label: *v}\n",
    // Deleting a whole subtree is not over-rejected (`anchorguard.test.ts` pins that by bytes).
    // The property had found a wider fact here: value edits diverge too. **Phase 2 closed it**
    // (expand, then edit). Removing `allowDiverge` is the proof.
    why: "definition and alias in the same subtree: both removal and value edits must converge",
  },
  valueAnchorAlias: {
    src: "version: 1\nnodes: [{id: a, label: &v L}, {id: b, label: *v}]\n",
    // This was the core of #9. io replaced the anchor definition, changing the alias sites too, while
    // core changed only that node. The expand-then-edit of Phase 2 made the ledgers meet
    // (`anchorwrite.ts`).
    why: "#9: editing an anchored value. Zero divergences since Phase 2",
  },
  // Must converge even when the alias is somewhere **not editable** (kinds, meta, unknown root key):
  // expansion is a **byte copy** unrelated to core's op vocabulary, so reachability does not matter.
  unreachableAliasKinds: {
    src: "version: 1\nnodes: [{id: a, label: &v L}]\nkinds: {sync: {label: *v}}\n",
    why: "an alias no op can reach: it used to diverge silently (hash mismatch, 0 diagnostics)",
  },
  unreachableAliasMeta: {
    src: "version: 1\nnodes: [{id: a, style: &s {fill: red}}]\nmeta: {note: *s}\n",
    why: "map value + unreachable alias",
  },
  sameNodeTwoSites: {
    src: "version: 1\nnodes: [{id: a, label: &v L, sublabel: *v}, {id: b}]\n",
    why: "definition and alias **inside one node**: a document where only-this-node makes no sense",
  },
  seqShorthandAnchor: {
    src: "version: 1\nnodes: [{id: a, position: &p [10, 20]}, {id: b, position: *p}]\n",
    why: "both expansion and substitution must keep the sequence shorthand (the anchor-path version of #50)",
  },
  // Phase 1 handles all documents whose aliases point to **items or keys**: 0 divergences expected.
  // (`flowAnchorAlias`·`blockAnchorAlias`·`keyAnchorAlias` above are of that class.)
};

const baseOf = (src: string): ArchDoc => {
  const doc = validate(parseDocument(src).data).doc;
  if (!doc) throw new Error(`the base document is invalid: ${src}`);
  return doc;
};

/** Classifies the result of one op list into one of three. */
function outcomeOf(src: string, base: ArchDoc, ops: DocPatchOp[]): { outcome: Outcome; message?: string } {
  let out: string;
  try {
    out = applyOpsToSource(src, ops);
  } catch (err) {
    return { outcome: "refused", message: err instanceof Error ? err.message : String(err) };
  }
  let a: string;
  try {
    a = hashValue(validate(applyOps(base, ops).doc).doc);
  } catch (err) {
    // An op list core rejected (missing node etc.): io should throw too, but it is not compared here.
    return { outcome: "refused", message: err instanceof Error ? err.message : String(err) };
  }
  const docB = validate(parseDocument(out).data).doc;
  if (!docB) return { outcome: "diverge", message: "the io result is not a valid document" };
  return { outcome: hashValue(docB) === a ? "eq" : "diverge" };
}

/** The node ids of the document: for picking op targets. */
const idsOf = (base: ArchDoc): string[] => {
  const out: string[] = [];
  const walk = (ns: readonly { id: string; children?: readonly never[] }[]): void => {
    for (const n of ns) {
      out.push(n.id);
      if (n.children) walk(n.children);
    }
  };
  walk(base.nodes as never);
  return out;
};

const cmdArb = fc.record({
  t: fc.integer({ min: 0, max: 7 }),
  i: fc.nat({ max: 100 }),
  j: fc.nat({ max: 3 }),
  x: fc.integer({ min: -50, max: 300 }),
});
type Cmd = { t: number; i: number; j: number; x: number };

/**
 * Builds the op list. `node.set field=undefined` (t=3) and `node.add index` (t=1) are the key: the
 * former is the only command that walks the **pair removal path** (#53), and the latter the **middle
 * insert path** (#39).
 */
function buildOps(base: ArchDoc, seeds: Cmd[]): DocPatchOp[] {
  const ids = idsOf(base);
  if (ids.length === 0) return [];
  const pick = (n: number): string => ids[n % ids.length]!;
  const ops: DocPatchOp[] = [];
  let counter = 0;
  for (const c of seeds) {
    switch (c.t) {
      case 0:
        ops.push({ op: "node.set", id: pick(c.i), field: "position", value: { x: c.x, y: c.x } });
        break;
      case 1:
        ops.push({ op: "node.add", parentId: null, node: { id: `gen-${counter++}` }, index: c.j });
        break;
      case 2:
        ops.push({ op: "node.remove", id: pick(c.i) });
        break;
      case 3:
        // field deletion: the only command that walks `removePair` (#53)
        ops.push({ op: "node.set", id: pick(c.i), field: (["label", "sublabel"] as const)[c.j % 2]!, value: undefined });
        break;
      case 4:
        // Widen value replacement to **several fields**: the anchor write policy covers all, not just label.
        ops.push({ op: "node.set", id: pick(c.i), field: "style", value: { fill: `#${c.j}0${c.j}0${c.j}0` } });
        break;
      case 5:
        ops.push({ op: "node.set", id: pick(c.i), field: "size", value: { w: 100 + c.j, h: 50 + c.j } });
        break;
      case 6:
        // **fan-out**: the same value to several nodes in one batch, so the property walks [share all].
        for (const id of ids) ops.push({ op: "node.set", id, field: "label", value: `SHARED${c.x}` });
        break;
      default:
        ops.push({ op: "node.set", id: pick(c.i), field: "label", value: `L${c.x}` });
    }
  }
  return ops;
}

describe("anchor document property: success means core≡io, otherwise a clear rejection (#56)", () => {
  for (const [name, doc] of Object.entries(DOCS)) {
    it(`${name} — ${doc.why}`, () => {
      const base = baseOf(doc.src);
      const stats: Record<Outcome, number> = { eq: 0, diverge: 0, refused: 0 };
      const diverged: string[] = [];

      fc.assert(
        fc.property(fc.array(cmdArb, { minLength: 1, maxLength: 6 }), (seeds) => {
          const ops = buildOps(base, seeds as Cmd[]);
          if (ops.length === 0) return true;
          const r = outcomeOf(doc.src, base, ops);
          stats[r.outcome]++;
          if (r.outcome === "diverge") diverged.push(JSON.stringify(ops));
          // **No silent divergence.** In Phase 1 there were two `allowDiverge` exceptions. Phase 2 closed
          // them, so the exception itself was removed (left in, it would be a hideout for the next defect).
          return r.outcome !== "diverge";
        }),
        { numRuns: 300 },
      );

      // If the guards retreat to rejecting everything, the property above is green: this blocks that.
      expect(stats.eq, `${name}: no successful case at all (is the guard rejecting too much?) ${JSON.stringify(stats)}`).toBeGreaterThan(0);
      expect(diverged, `${name}`).toEqual([]);
    });
  }

  it("the original repro of #9 now converges (tells us if it diverges again)", () => {
    // In Phase 1 this assertion was `toBe("diverge")` (pinning the fact of the day). Phase 2 flipped it.
    const doc = DOCS.valueAnchorAlias!;
    const base = baseOf(doc.src);
    const r = outcomeOf(doc.src, base, [{ op: "node.set", id: "a", field: "label", value: "CHANGED" }]);
    expect(r.outcome).toBe("eq");
  });
});
