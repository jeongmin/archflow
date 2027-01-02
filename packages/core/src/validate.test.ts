import { describe, it, expect } from "vitest";
import { validate } from "./validate.js";
import type { Diagnostic } from "./types.js";

const codes = (ds: Diagnostic[]) => ds.map((d) => d.code);
const has = (ds: Diagnostic[], code: string) => ds.some((d) => d.code === code);

describe("validate: valid documents", () => {
  it("a minimal document passes", () => {
    const { doc, diagnostics } = validate({ version: 1, nodes: [{ id: "a" }, { id: "b" }], edges: ["a -> b"] });
    expect(doc).toBeDefined();
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(doc!.edges).toEqual([{ from: "a", to: "b" }]);
  });
});

describe("validate: structural errors", () => {
  it("E101 missing version", () => {
    expect(has(validate({ nodes: [] }).diagnostics, "E101")).toBe(true);
  });
  it("E105 id pattern violation", () => {
    const { diagnostics } = validate({ version: 1, nodes: [{ id: "BadId" }] });
    expect(has(diagnostics, "E105")).toBe(true);
  });
  it("E101 grid without cols", () => {
    const { diagnostics } = validate({
      version: 1,
      nodes: [{ id: "g", layout: { mode: "grid" }, children: [{ id: "c1" }] }],
    });
    expect(has(diagnostics, "E101")).toBe(true);
  });
});

describe("validate: semantic errors", () => {
  it("E202 duplicate node id", () => {
    expect(has(validate({ version: 1, nodes: [{ id: "a" }, { id: "a" }] }).diagnostics, "E202")).toBe(true);
  });
  it("E201 edge to a missing reference + did-you-mean", () => {
    const { diagnostics } = validate({ version: 1, nodes: [{ id: "nginx" }, { id: "b" }], edges: ["nginx2 -> b"] });
    const e = diagnostics.find((d) => d.code === "E201");
    expect(e).toBeDefined();
    expect(e!.suggestions).toContain("nginx");
  });
  it("E206 from==to", () => {
    expect(has(validate({ version: 1, nodes: [{ id: "a" }], edges: ["a -> a"] }).diagnostics, "E206")).toBe(true);
  });
  it("E203 undefined kind", () => {
    expect(has(validate({ version: 1, nodes: [{ id: "a" }, { id: "b" }], edges: ["a -> b : nope"] }).diagnostics, "E203")).toBe(true);
  });
  it("E204 undefined variant", () => {
    expect(has(validate({ version: 1, nodes: [{ id: "a", variant: "ghost" }] }).diagnostics, "E204")).toBe(true);
  });
  it("shape: known values pass, an unknown one is E103 in a variant and in an inline style", () => {
    const ok = validate({
      version: 1, variants: { db: { extends: "storage", shape: "cylinder" } },
      nodes: [{ id: "a", variant: "db" }, { id: "b", variant: "storage" }, { id: "c", style: { shape: "rect" } }, { id: "d", variant: "decision" }, { id: "e", style: { shape: "diamond" } }],
    });
    expect(ok.diagnostics).toEqual([]);
    const bad = validate({
      version: 1, variants: { db: { shape: "disk" } },
      nodes: [{ id: "a", variant: "db" }, { id: "b", style: { shape: "disk" } }],
    }).diagnostics.filter((d) => d.code === "E103");
    expect(bad.map((d) => d.path)).toEqual(expect.arrayContaining([["variants", "db", "shape"], ["nodes", 1, "style", "shape"]]));
    expect(bad).toHaveLength(2);
    expect(bad[0]!.message).toContain("rect, cylinder, diamond");
  });
  it("W304 a cylinder or a diamond on a container, at the key that asks for it", () => {
    const children = [{ id: "x" }];
    const paths = (node: object, rest: object = {}) =>
      validate({ version: 1, nodes: [{ id: "g", children, ...node }], ...rest }).diagnostics
        .filter((d) => d.code === "W304").map((d) => d.path);
    expect(paths({ variant: "storage" })).toEqual([["nodes", 0, "variant"]]);
    expect(paths({ variant: "decision" })).toEqual([["nodes", 0, "variant"]]);
    expect(paths({ variant: "db" }, { variants: { db: { extends: "storage" } } })).toEqual([["nodes", 0, "variant"]]);
    expect(paths({ style: { shape: "cylinder" } })).toEqual([["nodes", 0, "style", "shape"]]);
    // An inline rect wins over the variant, and a document default is not written on the container.
    expect(paths({ variant: "storage", style: { shape: "rect" } })).toEqual([]);
    expect(paths({}, { defaults: { node: { variant: "storage" } } })).toEqual([]);
    // A cycle is reported as E210 and must not loop here.
    expect(paths({ variant: "a" }, { variants: { a: { extends: "b" }, b: { extends: "a" } } })).toEqual([]);
  });
  it("E207 view id all is reserved", () => {
    expect(has(validate({ version: 1, nodes: [{ id: "a" }], views: [{ id: "all" }] }).diagnostics, "E207")).toBe(true);
  });
  it("E208 2 default views", () => {
    const { diagnostics } = validate({
      version: 1, nodes: [{ id: "a" }],
      views: [{ id: "v1", default: true }, { id: "v2", default: true }],
    });
    expect(has(diagnostics, "E208")).toBe(true);
  });
  it("E210 variant extends cycle", () => {
    const { diagnostics } = validate({
      version: 1, variants: { x: { extends: "y" }, y: { extends: "x" } }, nodes: [{ id: "a", variant: "x" }],
    });
    expect(has(diagnostics, "E210")).toBe(true);
  });
  it("E211 ancestor↔descendant edge (R12)", () => {
    const { diagnostics } = validate({
      version: 1, nodes: [{ id: "p", children: [{ id: "c" }] }], edges: ["p -> c"],
    });
    expect(has(diagnostics, "E211")).toBe(true);
  });
  it("E102 unknown key promoted by did-you-mean (sublable→sublabel)", () => {
    const { diagnostics } = validate({ version: 1, nodes: [{ id: "a", sublable: "x" }] });
    const e = diagnostics.find((d) => d.code === "E102");
    expect(e).toBeDefined();
    expect(e!.suggestions).toContain("sublabel");
  });
  it("W102 an unknown key (no suggestion) is a warning", () => {
    const { diagnostics } = validate({ version: 1, nodes: [{ id: "a", zzzzzzz: 1 }] });
    expect(has(diagnostics, "W102")).toBe(true);
  });
});

describe("validate: fixtures", () => {
  it("minimal/platform have 0 errors", async () => {
    const { readFileSync } = await import("node:fs");
    const { parse } = await import("yaml");
    for (const f of ["minimal", "platform"]) {
      const raw = parse(readFileSync(new URL(`../../../fixtures/${f}.arch.yaml`, import.meta.url), "utf8"));
      const { diagnostics } = validate(raw);
      const errs = diagnostics.filter((d) => d.severity === "error");
      expect({ f, errs }).toEqual({ f, errs: [] });
    }
  });
});

// ══════════════════════════════════════════════════════════════════
describe("validate: malformed input does not crash it", () => {
  // Ajv raises E104, but semanticChecks keeps running, so passing a non-array collection through
  // as is makes forEach throw: a crash instead of diagnostics.
  for (const key of ["views", "edges", "nodes"]) {
    for (const bad of [{}, "nope", 3] as unknown[]) {
      it(`${key}: ${JSON.stringify(bad)} is reported as diagnostics without throwing`, () => {
        const raw: Record<string, unknown> = { version: 1, nodes: [{ id: "a" }] };
        raw[key] = bad;
        const { diagnostics } = validate(raw);
        expect(diagnostics.some((d) => d.severity === "error")).toBe(true);
      });
    }
  }
});

/**
 * W309: **a field that is declared but not rendered** (backlog #18).
 *
 * `badges` is in the schema, the type, `KNOWN_KEYS` and the `node.set` field union, so it passed
 * validation cleanly, but `SceneNode` has no such field, so neither the canvas nor export could show
 * it: written in, it **silently disappeared**. Instead of building a render path (03-ux §1.5 had
 * already decided "add it when there is a render path"), the silence was removed. `icons.inline` is
 * the second field of this class.
 */
/**
 * W305: `view.highlight` deprecation (#83 · §8.4 deprecation cycle).
 *
 * The spec (§5.1), the JSON Schema and the fixtures use `focus`, but the reading side (`compile`)
 * looked only at `highlight`. So `focus: highlight` in the shipped fixtures **did nothing**, and
 * since the schema allowed both, **no diagnostic appeared either**. `focus` is now canonical and the
 * old name is only still read, and W305 says so.
 *
 * W305 was listed in the catalog as "use of a deprecated field" but had **never been used**, and the
 * code borrowed the number for a view match glob with 0 matches. The glob moved to W310 to match the
 * catalog.
 */
describe("W305: view.highlight is deprecated", () => {
  const w305 = (view: Record<string, unknown>): Diagnostic[] =>
    validate({ version: 1, nodes: [{ id: "a" }], views: [{ id: "v", ...view }] }).diagnostics.filter(
      (d) => d.code === "W305",
    );

  it("using highlight warns, but is not an error (it is still read)", () => {
    const r = validate({ version: 1, nodes: [{ id: "a" }], views: [{ id: "v", highlight: true }] });
    expect(r.doc).not.toBeNull();
    expect(r.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const w = r.diagnostics.filter((d) => d.code === "W305");
    expect(w).toHaveLength(1);
    expect(w[0]!.path).toEqual(["views", 0, "highlight"]);
    expect(w[0]!.message).toContain('focus: "highlight"');
  });

  it("**`highlight: false` warns too**: the field is deprecated, not the value", () => {
    expect(w305({ highlight: false })).toHaveLength(1);
  });

  it("using only focus is silent: the canonical form is not nagged", () => {
    expect(w305({ focus: "highlight" })).toEqual([]);
    expect(w305({ focus: "normal" })).toEqual([]);
    expect(w305({})).toEqual([]);
  });

  it("when both are present, it **says which one wins**", () => {
    const w = w305({ focus: "normal", highlight: true });
    expect(w).toHaveLength(1);
    expect(w[0]!.message).toContain("focus takes precedence");
  });
});

/**
 * W310: a view match glob with 0 matches (split off from W305 in #83).
 *
 * A missing **name** is E205 (error), but a glob is a warning: it may be a selector someone wrote
 * with the future in mind, and so the deletion planner leaves globs alone too (`deletion.ts`).
 */
describe("W310: a view match glob with 0 matches", () => {
  const codes = (sel: string): string[] =>
    validate({ version: 1, nodes: [{ id: "a" }], views: [{ id: "v", match: { nodes: [sel] } }] }).diagnostics.map(
      (d) => d.code,
    );

  it("a glob with 0 matches is warning W310", () => {
    expect(codes("zzz-*")).toContain("W310");
    expect(codes("zzz-*")).not.toContain("E205");
  });

  it("a glob that matches is silent", () => {
    expect(codes("a*")).not.toContain("W310");
  });

  it("a missing name that is not a glob is still error E205", () => {
    expect(codes("zzz")).toContain("E205");
    expect(codes("zzz")).not.toContain("W310");
  });
});

describe("W309: declared fields that are not rendered", () => {
  const w309 = (doc: unknown): Diagnostic[] =>
    validate(doc).diagnostics.filter((d) => d.code === "W309");

  it("using badges warns, and it is **not an error** (the value is preserved)", () => {
    const r = validate({ version: 1, nodes: [{ id: "a", badges: ["PII"] }] });
    expect(r.doc).not.toBeNull();
    expect(r.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const w = r.diagnostics.filter((d) => d.code === "W309");
    expect(w).toHaveLength(1);
    expect(w[0]!.path).toEqual(["nodes", 0, "badges"]);
  });

  it("the same for badges in object notation", () => {
    expect(w309({ version: 1, nodes: [{ id: "a", badges: [{ text: "PII", color: "#f00" }] }] })).toHaveLength(1);
  });

  it("an empty or absent array does not warn: those who did not use it are not nagged", () => {
    expect(w309({ version: 1, nodes: [{ id: "a", badges: [] }] })).toEqual([]);
    expect(w309({ version: 1, nodes: [{ id: "a" }] })).toEqual([]);
  });

  it("the path is correct on descendant nodes too", () => {
    const w = w309({ version: 1, nodes: [{ id: "p", children: [{ id: "c", badges: ["x"] }] }] });
    expect(w).toHaveLength(1);
    expect(w[0]!.path).toEqual(["nodes", 0, "children", 0, "badges"]);
  });

  it("`icons.inline` warns with the same code: the second field with 0 consumers", () => {
    const w = w309({ version: 1, nodes: [{ id: "a" }], icons: { inline: { foo: "<svg/>" } } });
    expect(w).toHaveLength(1);
    expect(w[0]!.path).toEqual(["icons", "inline"]);
  });

  it("`icons.aliases` is consumed, so it does not warn", () => {
    expect(w309({ version: 1, nodes: [{ id: "a" }], icons: { aliases: { rds: "aws/rds.svg" } } })).toEqual([]);
    expect(w309({ version: 1, nodes: [{ id: "a" }], icons: { inline: {} } })).toEqual([]);
  });

  it("using both fields gives two diagnostics: they are independent", () => {
    const w = w309({
      version: 1,
      nodes: [{ id: "a", badges: ["x"] }],
      icons: { inline: { foo: "<svg/>" } },
    });
    expect(w.map((d) => d.path)).toEqual([["nodes", 0, "badges"], ["icons", "inline"]]);
  });
});

/**
 * #30: `validate(input: unknown)` has a **contract of not throwing**. The not-throwing itself is
 * guarded by a property in `validate.fuzz.test.ts`; here we pin **what it must say and must not say
 * instead of throwing**: a mutant sweep showed that without these assertions, no test fails when the
 * guards are reverted.
 */
describe("validate: leaves of the wrong type (#30)", () => {
  it("no self-loop (E206) on an edge without from/to, a diagnostic that blames the wrong cause", () => {
    // Before: `undefined === undefined`, so `from == to ("undefined")` appeared.
    const ds = validate({ version: 1, nodes: [{ id: "a" }], edges: [{}] }).diagnostics;
    expect(has(ds, "E206")).toBe(false);
    expect(has(ds, "E201")).toBe(false); // nor "unknown node id undefined"
    expect(has(ds, "E101")).toBe(true);  // the schema reports the missing from/to
  });

  it("the same for an edge missing one side: only the present side is checked", () => {
    const ds = validate({ version: 1, nodes: [{ id: "a" }], edges: [{ from: "nope" }] }).diagnostics;
    expect(ds.filter((d) => d.code === "E201").map((d) => d.path)).toEqual([["edges", 0, "from"]]);
  });

  it("no extra E204/E203 for a non-string variant or kind: the schema already raised E104", () => {
    const v = validate({ version: 1, nodes: [{ id: "a", variant: 7 }] }).diagnostics;
    expect(has(v, "E204")).toBe(false);
    expect(has(v, "E104")).toBe(true);
    const k = validate({ version: 1, nodes: [{ id: "a" }, { id: "b" }], edges: [{ from: "a", to: "b", kind: 7 }] }).diagnostics;
    expect(has(k, "E203")).toBe(false);
    expect(has(k, "E104")).toBe(true);
  });

  it("no unused warning (W302) from kinds/variants that are not objects", () => {
    // Before: `Object.keys("ab")` → ["0","1"] → ghost warnings such as unused kind "0"
    const ds = validate({ version: 1, nodes: [{ id: "a" }], kinds: "ab", variants: "cd" }).diagnostics;
    expect(has(ds, "W302")).toBe(false);
    expect(has(ds, "E104")).toBe(true);
    // The other direction too: E203 must not be missed by taking string indexes ("0", "1") as kinds
    const k = validate({
      version: 1, nodes: [{ id: "a" }, { id: "b" }], kinds: "ab", edges: [{ from: "a", to: "b", kind: "0" }],
    }).diagnostics;
    expect(has(k, "E203")).toBe(true);
  });

  it("no ghost unknown keys (\"0\", \"1\") for an edge item written as an array", () => {
    const ds = validate({ version: 1, nodes: [{ id: "a" }], edges: [["a", "b"]] }).diagnostics;
    expect(has(ds, "E102")).toBe(false);
    expect(has(ds, "W102")).toBe(false);
    expect(has(ds, "E104")).toBe(true);
  });

  it("a non-object node item keeps its slot, so the paths of later siblings do not shift", () => {
    const ds = validate({ version: 1, nodes: [null, { id: "a" }, { id: "a" }] }).diagnostics;
    // the duplicate id must be reported at the 3rd one (index 2)
    expect(ds.filter((d) => d.code === "E202").map((d) => d.path)).toEqual([["nodes", 2, "id"]]);
  });

  it("a scalar match/collapse only produces diagnostics", () => {
    const ds = validate({
      version: 1, nodes: [{ id: "a" }],
      views: [{ id: "v", match: { nodes: "a", kinds: 1, variants: {} }, collapse: "a" }],
    }).diagnostics;
    expect(has(ds, "E104")).toBe(true);
    expect(has(ds, "E205")).toBe(false);
  });
});

/**
 * #30: the defect where one wrongly typed leaf **turned off all semantic checks**. `fatal` looked
 * only at the first path segment and treated `nodes[0].z` as "nodes collapsed" too.
 */
describe("validate: a leaf error does not turn off the other checks (#30)", () => {
  it("duplicate id (E202) is still reported despite an unrelated leaf type error", () => {
    const ds = validate({ version: 1, nodes: [{ id: "a", z: "x" }, { id: "a" }] }).diagnostics;
    expect(has(ds, "E104")).toBe(true);
    expect(has(ds, "E202")).toBe(true);
  });

  it("missing references (E201) and ancestor↔descendant (E211) survive too", () => {
    const ds = validate({
      version: 1,
      nodes: [{ id: "p", z: "x", children: [{ id: "c" }] }],
      edges: ["p -> nope", "p -> c"],
    }).diagnostics;
    expect(has(ds, "E201")).toBe(true);
    expect(has(ds, "E211")).toBe(true);
  });

  it("semantic checks are still skipped when `nodes` or `version` **itself** collapses", () => {
    const ds = validate({ version: 1, nodes: "not-an-array" }).diagnostics;
    expect(codes(ds)).toEqual(["E104"]);
    expect(validate({ version: "1", nodes: [{ id: "a" }, { id: "a" }] }).diagnostics.some(
      (d) => d.code === "E202")).toBe(false);
  });
});

describe("edge flow keys", () => {
  const view = (extra: Record<string, unknown>) =>
    validate({ version: 1, nodes: [{ id: "a" }], views: [{ id: "v", ...extra }] });

  it("`flow: true` on a view and `style.animated` on an edge validate without diagnostics", () => {
    expect(view({ flow: true }).diagnostics).toEqual([]);
    const edge = validate({
      version: 1, nodes: [{ id: "a" }, { id: "b" }],
      edges: [{ from: "a", to: "b", style: { animated: false } }],
    });
    expect(edge.diagnostics).toEqual([]);
  });

  it("a misspelt `flows` gets the unknown-key diagnostic", () => {
    const e = view({ flows: true }).diagnostics.find((d) => d.code === "E102");
    expect(e?.path).toEqual(["views", 0, "flows"]);
    expect(e?.suggestions).toContain("flow");
  });

  it("a non-boolean `flow` is a type error", () => {
    expect(has(view({ flow: "yes" }).diagnostics, "E104")).toBe(true);
  });
});
