/**
 * `validate` has a **contract of accepting `unknown`**: it must not throw on any input and must
 * report through diagnostics (backlog #30). Throwing loses position information, and the caller
 * (`io.checkSource`) wraps it in try/catch and collapses it into a single position-less
 * `E000 "Could not validate the document"`, so the user cannot tell which line is at fault.
 *
 * Cases are **found by fuzzing**, not enumerated by hand. Hand enumeration covers only the shapes I
 * imagined, and the risk in this function is exactly "shapes I did not imagine". So this file is both
 * a regression guard and an exploration tool.
 *
 * The structure is made plausible and **the values adversarial**. Fully random JSON mostly drops out
 * early at the `version` check and never reaches the edge and view code; deep paths open only when
 * the schema's shape is imitated and arbitrary values go only into leaf positions.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { validate } from "./validate.js";

/** Adversarial values for leaf positions: create points where type assumptions break. */
const hostile = fc.oneof(
  fc.constant(null),
  fc.constant(undefined),
  fc.boolean(),
  fc.integer({ min: -5, max: 5 }),
  fc.double({ min: -2, max: 2, noNaN: false }),
  fc.string({ maxLength: 4 }),
  fc.constant(""),
  fc.array(fc.string({ maxLength: 2 }), { maxLength: 2 }),
  fc.array(fc.constant(null), { maxLength: 2 }),
  fc.dictionary(fc.string({ maxLength: 2 }), fc.string({ maxLength: 2 }), { maxKeys: 2 }),
  fc.constant({}),
  fc.constant([]),
);

/** May be absent, adversarial or plausible. */
const maybe = <T>(sane: fc.Arbitrary<T>): fc.Arbitrary<unknown> => fc.oneof(sane, hostile);

const ID = fc.constantFrom("a", "b", "c", "aa", "nope");

const nodeArb: fc.Arbitrary<unknown> = fc.record(
  {
    id: maybe(ID),
    label: maybe(fc.string({ maxLength: 3 })),
    variant: maybe(fc.constantFrom("default", "container", "band", "external", "zzz")),
    icon: maybe(fc.string({ maxLength: 3 })),
    badges: maybe(fc.array(fc.string({ maxLength: 2 }), { maxLength: 2 })),
    tags: maybe(fc.array(fc.string({ maxLength: 2 }), { maxLength: 2 })),
    position: maybe(fc.record({ x: fc.integer(), y: fc.integer() })),
    size: maybe(fc.constantFrom("auto")),
    layout: maybe(fc.record({ mode: fc.constantFrom("free", "row", "column", "grid") }, { requiredKeys: [] })),
    header: maybe(fc.record({ show: fc.boolean() }, { requiredKeys: [] })),
    collapsed: maybe(fc.boolean()),
    children: fc.constant(undefined), // recursion is added below
    style: maybe(fc.record({ fill: fc.string({ maxLength: 3 }) }, { requiredKeys: [] })),
    meta: maybe(fc.constant({})),
  },
  { requiredKeys: [] },
);

/** One level of children: `children` may be an adversarial value or an array of nodes. */
const nodeTreeArb: fc.Arbitrary<unknown> = fc.oneof(
  nodeArb,
  fc.record({ id: ID, children: maybe(fc.array(nodeArb, { maxLength: 2 })) }, { requiredKeys: ["id"] }),
);

const edgeArb: fc.Arbitrary<unknown> = fc.oneof(
  // string edges: parseable and unparseable ones
  fc.constantFrom("a -> b", "a->b", "a -> b : k", "garbage", "", "a -> ", " -> b", "a <-> b", "a -- b"),
  // an unquoted EdgeString parsed **as a map** (item 2 of backlog #30)
  fc.constant({ "a -> b": "default" }),
  fc.constant({ "a -> b : k": null }),
  // object edges: fields missing or adversarial
  fc.record(
    {
      id: maybe(fc.string({ maxLength: 3 })),
      from: maybe(ID),
      to: maybe(ID),
      kind: maybe(fc.constantFrom("default", "k")),
      tags: maybe(fc.array(fc.string({ maxLength: 2 }), { maxLength: 2 })),
      label: maybe(fc.string({ maxLength: 3 })),
      fromSide: maybe(fc.constantFrom("auto", "top")),
      toSide: maybe(fc.constantFrom("auto", "left")),
      waypoints: maybe(fc.array(fc.record({ x: fc.integer(), y: fc.integer() }), { maxLength: 2 })),
      routing: maybe(fc.constantFrom("orthogonal", "straight", "bezier")),
      style: maybe(fc.constant({})),
      meta: maybe(fc.constant({})),
    },
    { requiredKeys: [] },
  ),
  hostile,
);

const matcherArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.record(
    {
      kinds: maybe(fc.array(fc.string({ maxLength: 2 }), { maxLength: 2 })),
      tags: maybe(fc.array(fc.string({ maxLength: 2 }), { maxLength: 2 })),
      nodes: maybe(fc.array(fc.constantFrom("a", "b", "a*"), { maxLength: 2 })),
      variants: maybe(fc.array(fc.string({ maxLength: 2 }), { maxLength: 2 })),
      mode: maybe(fc.constantFrom("any", "all")),
    },
    { requiredKeys: [] },
  ),
  hostile,
);

const viewArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.record(
    {
      id: maybe(fc.constantFrom("v1", "all")),
      label: maybe(fc.string({ maxLength: 3 })),
      default: maybe(fc.boolean()),
      match: matcherArb,
      others: maybe(fc.constantFrom("dim", "hide")),
      focus: maybe(fc.constantFrom("highlight", "isolate")),
      collapse: maybe(fc.array(fc.constantFrom("a", "b"), { maxLength: 2 })),
      expand: maybe(fc.array(fc.constantFrom("a", "b"), { maxLength: 2 })),
    },
    { requiredKeys: [] },
  ),
  hostile,
);

const docArb: fc.Arbitrary<unknown> = fc.oneof(
  hostile,
  fc.record(
    {
      version: maybe(fc.constant(1)),
      meta: maybe(fc.constant({ title: "t" })),
      defaults: maybe(fc.constant({ layout: { direction: "RIGHT" } })),
      kinds: maybe(fc.dictionary(fc.constantFrom("k", "default"), fc.constant({ color: "#fff" }), { maxKeys: 2 })),
      variants: maybe(fc.dictionary(fc.constantFrom("v", "band"), fc.constant({}), { maxKeys: 2 })),
      // `inline` must be adversarial too: with only `{}` the throw from `Object.keys(null)` was missed
      // (a mutant sweep exposed the gap).
      icons: maybe(fc.record({ aliases: maybe(fc.constant({})), inline: maybe(fc.constant({ a: "<svg/>" })) },
        { requiredKeys: [] })),
      theme: maybe(fc.constant({})),
      nodes: fc.oneof(fc.array(nodeTreeArb, { maxLength: 3 }), hostile),
      edges: fc.oneof(fc.array(edgeArb, { maxLength: 3 }), hostile),
      views: fc.oneof(fc.array(viewArb, { maxLength: 2 }), hostile),
    },
    { requiredKeys: [] },
  ),
);

describe("validate: never throws on arbitrary input (#30)", () => {
  it("returns diagnostics without throwing, whatever the document shape", () => {
    fc.assert(
      fc.property(docArb, (raw) => {
        const r = validate(raw);
        // Contract: no throw + always a diagnostics array + if `doc` exists, at least version is a number.
        // (A document whose version is not 1 also gets a doc; Ajv's E103 is what blocks the commit.)
        expect(Array.isArray(r.diagnostics)).toBe(true);
        if (r.doc !== undefined) expect(typeof r.doc.version).toBe("number");
      }),
      { numRuns: 4000 },
    );
  });

  it("diagnostics always have code, severity and path, so a position can be given", () => {
    fc.assert(
      fc.property(docArb, (raw) => {
        for (const d of validate(raw).diagnostics) {
          expect(typeof d.code).toBe("string");
          expect(["error", "warning", "info"]).toContain(d.severity);
          expect(Array.isArray(d.path)).toBe(true);
          // path elements must be string keys or array indexes: the sourcemap uses them to find spans
          for (const seg of d.path) expect(["string", "number"]).toContain(typeof seg);
        }
      }),
      { numRuns: 2000 },
    );
  });

  /** The three inputs measured and recorded in backlog #30, pinned so fuzzing cannot miss them. */
  describe("inputs named by #30", () => {
    it("object edge without `to`: suggest(undefined) threw inside levenshtein", () => {
      expect(() => validate({ version: 1, nodes: [{ id: "a" }], edges: [{ from: "a" }] })).not.toThrow();
      const r = validate({ version: 1, nodes: [{ id: "a" }], edges: [{ from: "a" }] });
      expect(r.diagnostics.some((d) => d.severity === "error")).toBe(true);
    });

    it("an unquoted EdgeString parsed as a map", () => {
      expect(() => validate({ version: 1, nodes: [{ id: "a" }, { id: "b" }], edges: [{ "a -> b": "default" }] })).not.toThrow();
    });

    it("scalar `match.nodes`: forEach is not a function", () => {
      expect(() =>
        validate({ version: 1, nodes: [{ id: "a" }], views: [{ id: "v", match: { nodes: "a" } }] }),
      ).not.toThrow();
      expect(() =>
        validate({ version: 1, nodes: [{ id: "a" }], views: [{ id: "v", match: { kinds: 1, tags: true, variants: {} } }] }),
      ).not.toThrow();
    });

    it("`nodes` is not an array or has a null item", () => {
      for (const nodes of [null, "a", 1, {}, [null], [1], ["a"], [{ id: null }], [{ id: 1 }]]) {
        expect(() => validate({ version: 1, nodes }), JSON.stringify(nodes)).not.toThrow();
      }
    });

    it("`edges` or `views` is not an array or has a null item", () => {
      for (const v of [null, "a", 1, {}, [null], [1]]) {
        expect(() => validate({ version: 1, nodes: [{ id: "a" }], edges: v }), `edges ${JSON.stringify(v)}`).not.toThrow();
        expect(() => validate({ version: 1, nodes: [{ id: "a" }], views: v }), `views ${JSON.stringify(v)}`).not.toThrow();
      }
    });
  });
});
