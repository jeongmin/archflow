/**
 * boxmodel: numeric unit tests of the coordinate system contract (02-boxmodel §8 · §40).
 *
 * These are **synchronous, pure** tests that do not go through ELK. Why they are needed: until now
 * coordinate accuracy was checked only by **inequalities** in fixture integration tests
 * (`Math.abs(a-b) < 2`) and by differences in the layout goldens, so no test failed even when the
 * offset was entirely wrong in documents whose default padding was not 16 (backlog #35).
 *
 * `opts` **must be built with `resolveOptions(...)`**: assembling a literal by hand bypasses the
 * default chain (`DEFAULTS.layout.padding`) and creates, inside the test, the very "second source
 * of truth" that this ticket is meant to remove.
 */
import { describe, expect, it } from "vitest";
import type { NodeDef } from "@archflow/core";
import { contentOffset, toParentRelative } from "./boxmodel.js";
import { headerHeight, normalizePadding } from "@archflow/core";
import { resolveOptions } from "./options.js";

/** A def declared as a container: `contentOffset` only matters for containers (0 children is ok). */
const box = (extra: Partial<NodeDef> = {}): Readonly<NodeDef> => ({ id: "box", children: [], ...extra });

/**
 * **The padding is stated explicitly.** This section verifies the *logic* of `contentOffset`
 * (adding the header height, handling `outside`), not the padding default. With the default, every
 * change to that value (16 → 24 on 2026-09-17) would fail a pile of unrelated tests. The default
 * itself is pinned in one place, `defaults.test.ts`.
 */
const DEFAULT = resolveOptions({ padding: 16 });
const PAD40 = resolveOptions({ padding: 40 });

describe("contentOffset: header band", () => {
  it("default: padding 16 + one header line 28 → (16, 44)", () => {
    expect(contentOffset(box(), DEFAULT)).toEqual({ x: 16, y: 44 });
  });

  it("a sublabel grows the header by 16 → (16, 60)", () => {
    expect(contentOffset(box({ sublabel: "sub" }), DEFAULT)).toEqual({ x: 16, y: 60 });
  });

  it("header.show: false → no header share, padding only → (16, 16)", () => {
    expect(contentOffset(box({ header: { show: false } }), DEFAULT)).toEqual({ x: 16, y: 16 });
  });

  it("header.place: outside takes no inner space → (16, 16)", () => {
    expect(contentOffset(box({ header: { place: "outside" } }), DEFAULT)).toEqual({ x: 16, y: 16 });
  });

  it("outside takes precedence over the sublabel addition: with both, the header share is 0", () => {
    expect(contentOffset(box({ sublabel: "sub", header: { place: "outside" } }), DEFAULT)).toEqual({
      x: 16,
      y: 16,
    });
  });
});

describe("contentOffset: where padding comes from", () => {
  it("uses the padding from the document defaults (padding 40 → (40, 68))", () => {
    expect(contentOffset(box(), PAD40)).toEqual({ x: 40, y: 68 });
  });

  // This one case is the detector for the #35 defect: hardcoding 16 anywhere makes both results equal.
  it("the same def with different opts must give **different results**", () => {
    const def = box();
    expect(contentOffset(def, DEFAULT)).not.toEqual(contentOffset(def, PAD40));
  });

  it("per-node layout.padding overrides opts (opts 40 + node 8 → (8, 36))", () => {
    expect(contentOffset(box({ layout: { padding: 8 } }), PAD40)).toEqual({ x: 8, y: 36 });
  });

  it("node padding 0 is a valid value and is not treated as unset (opts 40 → (0, 28))", () => {
    expect(contentOffset(box({ layout: { padding: 0 } }), PAD40)).toEqual({ x: 0, y: 28 });
  });

  it("a partial per-side node padding fills only the unset axis from opts (opts 40 + {left: 8} → (8, 68))", () => {
    expect(contentOffset(box({ layout: { padding: { left: 8 } } }), PAD40)).toEqual({ x: 8, y: 68 });
  });

  it("a partial per-side opts padding leaves unset axes at the default 16 (opts {top: 40} → (16, 68))", () => {
    expect(contentOffset(box(), resolveOptions({ padding: { top: 40 } }))).toEqual({ x: 16, y: 68 });
  });
});

// The core invariant of #40: the band the renderer draws and the header share the coordinate
// system reserves must be **the same amount**. If they diverge, a smaller one leaves an empty strip
// and a larger one covers the first child. The renderer uses `headerHeight` directly, and the
// coordinate system only adds `padding.t` to it. This pins that relationship.
describe("relationship between contentOffset and headerHeight (#40)", () => {
  const cases: [string, Partial<NodeDef>][] = [
    ["default", {}],
    ["sublabel", { sublabel: "sub" }],
    ["header.show false", { header: { show: false } }],
    ["sublabel + show false", { sublabel: "sub", header: { show: false } }],
  ];
  for (const [name, extra] of cases) {
    it(`contentOffset.y === headerHeight + padding.t — ${name}`, () => {
      const def = box(extra);
      for (const opts of [DEFAULT, PAD40, resolveOptions({ padding: { top: 7 } })]) {
        const padTop = normalizePadding(def.layout?.padding, opts.padding).t;
        expect(contentOffset(def, opts).y, name).toBe(headerHeight(def) + padTop);
      }
    });
  }

  it("only the outside header is an exception: the band height is the same, coordinates count it as 0", () => {
    const def = box({ sublabel: "sub", header: { place: "outside" } });
    expect(headerHeight(def)).toBe(44); // The render draws 44 (raised above the box)
    expect(contentOffset(def, DEFAULT).y).toBe(16); // The coordinate system subtracts no inner space = padding only
  });
});

describe("toParentRelative: the §40 inverse transform", () => {
  it("with no parent (top level) keeps the absolute position, only rounding it (R17)", () => {
    expect(toParentRelative(null, { x: 12.4, y: 34.6 }, DEFAULT)).toEqual({ x: 12, y: 35 });
  });

  it("subtracts parent origin and content offset: §40 `newRel = childAbs − newParentAbs − contentOffset`", () => {
    const parent = { def: box(), origin: { x: 100, y: 100 } };
    // 100 + 16 + 10 = 126, 100 + 44 + 20 = 164 → the inverse gives (10, 20)
    expect(toParentRelative(parent, { x: 126, y: 164 }, DEFAULT)).toEqual({ x: 10, y: 20 });
  });

  it("the same absolute position yields a different relative position when opts differ", () => {
    const parent = { def: box(), origin: { x: 100, y: 100 } };
    const abs = { x: 150, y: 188 };
    expect(toParentRelative(parent, abs, PAD40)).toEqual({ x: 10, y: 20 });
    expect(toParentRelative(parent, abs, DEFAULT)).toEqual({ x: 34, y: 44 });
  });

  it("does not clamp negatives: a child outside the content-box is a valid state", () => {
    const parent = { def: box(), origin: { x: 100, y: 100 } };
    expect(toParentRelative(parent, { x: 100, y: 100 }, DEFAULT)).toEqual({ x: -16, y: -44 });
  });

  it("rounds the result to integers, settled here because the value is written to the document (R17)", () => {
    const parent = { def: box(), origin: { x: 0.4, y: 0.4 } };
    const r = toParentRelative(parent, { x: 20.6, y: 50.6 }, DEFAULT);
    expect(Number.isInteger(r.x) && Number.isInteger(r.y)).toBe(true);
    expect(r).toEqual({ x: 4, y: 6 }); // 20.6−0.4−16 = 4.2 → 4, 50.6−0.4−44 = 6.2 → 6
  });

  it("a `Rect` can be passed directly as origin (structural assignment)", () => {
    const rect = { x: 100, y: 100, w: 300, h: 200 };
    expect(toParentRelative({ def: box(), origin: rect }, { x: 126, y: 164 }, DEFAULT)).toEqual({
      x: 10,
      y: 20,
    });
  });
});
