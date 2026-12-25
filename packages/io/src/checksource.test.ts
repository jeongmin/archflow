/**
 * checkSource regression guard: the commit gate of the source editing pipeline (03-ux §2.1).
 *
 * Pins down three failure modes found in review: (1) validate throws on a half-typed state and the
 * pipeline dies silently, (2) the #tag of an unquoted EdgeString is committed after being lost with
 * no warning, (3) a file that opens with existing errors becomes a document in which not even one
 * character of a comment can be fixed from the panel.
 */
import { describe, expect, it } from "vitest";
import { checkSource } from "./document.js";

const errorsOf = (r: ReturnType<typeof checkSource>) =>
  r.issues.filter((i) => i.diagnostic.severity === "error");

describe("checkSource", () => {
  it("a valid document is ok", () => {
    const r = checkSource("version: 1\nnodes:\n  - {id: a}\n");
    expect(r.ok).toBe(true);
    expect(errorsOf(r)).toEqual([]);
  });

  it("reports a syntax error as E000 with the parser pos as the span", () => {
    const r = checkSource("version: 1\nnodes:\n  - {id: a\n");
    expect(r.ok).toBe(false);
    expect(r.issues[0]?.diagnostic.code).toBe("E000");
    expect(r.issues[0]?.span).not.toBeNull();
  });

  // validate is not defensive against half-typed states: for an object edge without `to`, suggest()
  // throws on undefined.length (measured). Uncaught here, the unhandled rejection freezes the banner
  // and markers.
  it("only blocks the commit, without throwing, on input that makes validate throw", () => {
    const midTyping = "version: 1\nnodes: [{id: a}]\nedges:\n  - from: a\n";
    const r = checkSource(midTyping);
    expect(r.ok).toBe(false);
    expect(errorsOf(r).length).toBeGreaterThan(0);
    // An unquoted EdgeString parsed as a map belongs to the same class
    const unquoted = "version: 1\nnodes: [{id: a}, {id: b}]\nedges:\n  - a -> b : default\n";
    expect(() => checkSource(unquoted)).not.toThrow();
    expect(checkSource(unquoted).ok).toBe(false);
  });

  // R4: the #tag in `- a -> b : k #tag` (unquoted) is parsed as a YAML comment and silently vanishes.
  it("catches the loss of an unquoted EdgeString's #tag before commit", () => {
    const src = 'version: 1\nnodes: [{id: a}, {id: b}]\nedges:\n  - a -> b #critical\n';
    const r = checkSource(src);
    expect(r.ok).toBe(false);
    expect(errorsOf(r).length).toBeGreaterThan(0);
  });

  it("downgrades a syntax error already in the baseline to a warning so it does not block editing", () => {
    // Duplicate key: it parses (the data is valid) and the load path lets it open. Comment edits must
    // not be blocked by this error too.
    const dup = "version: 1\nnodes:\n  - {id: a}\nmeta: {t: 1}\nmeta: {t: 2}\n";
    const edited = dup.replace("version: 1", "version: 1 # touched");
    const withBaseline = checkSource(edited, dup);
    expect(withBaseline.ok).toBe(true);
    expect(withBaseline.issues.some((i) => i.diagnostic.severity === "warning")).toBe(true);
    // Without a baseline (treated as a new document) the same input is blocked
    expect(checkSource(edited).ok).toBe(false);
  });

  it("blocks the commit on a **new** syntax error even when there are existing ones", () => {
    const dup = "version: 1\nnodes:\n  - {id: a}\nmeta: {t: 1}\nmeta: {t: 2}\n";
    const broken = dup + "x: [\n";
    const r = checkSource(broken, dup);
    expect(r.ok).toBe(false);
  });

  it("blocks an empty, comment-only or null document with E000 (without throwing)", () => {
    for (const src of ["", "# hi\n", "null\n"]) {
      const r = checkSource(src);
      expect(r.ok).toBe(false);
      expect(errorsOf(r)[0]?.diagnostic.code).toBe("E000");
    }
  });

  /**
   * #30 regression baseline. Inputs on which `validate` used to throw were caught by the try/catch in
   * `checkData` and flattened into a single E000 "Could not validate" **with no position**: the commit
   * was blocked, but the user could not tell which line was at fault. validate now reports them as
   * diagnostics, so **the gutter marker lands on that line**.
   */
  describe("gives inputs that used to make validate throw a diagnostic with a position (#30)", () => {
    const located = (src: string) => {
      const r = checkSource(src);
      expect(r.ok).toBe(false);
      const errs = errorsOf(r);
      expect(errs.length).toBeGreaterThan(0);
      // It must be a specific code rather than the flattened E000, and all of them must have a position
      expect(errs.some((e) => e.diagnostic.message.startsWith("Could not validate"))).toBe(false);
      for (const e of errs) expect(e.span, `${e.diagnostic.code} ${e.diagnostic.path.join("/")}`).not.toBeNull();
      return errs.map((e) => [e.diagnostic.code, src.slice(e.span!.start, e.span!.end)] as const);
    };

    it("object edge without `to`", () => {
      const marks = located("version: 1\nnodes: [{id: a}]\nedges:\n  - from: a\n");
      expect(marks.every(([, text]) => text.includes("from: a"))).toBe(true);
    });

    it("an unquoted EdgeString parsed as a map", () => {
      const marks = located("version: 1\nnodes: [{id: a}, {id: b}]\nedges:\n  - a -> b : default\n");
      expect(marks.every(([, text]) => text.includes("a -> b"))).toBe(true);
    });

    it("scalar match.nodes", () => {
      located("version: 1\nnodes: [{id: a}]\nviews:\n  - {id: v, match: {nodes: a}}\n");
    });

    it("null node and null view entry", () => {
      located("version: 1\nnodes:\n  - null\n  - {id: a}\nviews:\n  - null\n");
    });
  });

  /**
   * #30-3: the index in an edge semantic diagnostic must be **relative to the source array**. If an
   * EdgeString that failed to parse comes first, the index of a later edge shifts by one in the
   * normalized array, and a path built from that shifted index puts the marker on **the wrong line**
   * (the failed edge before it).
   */
  it("puts a later edge's marker on its own line even with an unparsable edge before it (#30-3)", () => {
    const src = 'version: 1\nnodes: [{id: a}, {id: b}]\nedges:\n  - "garbage"\n  - a -> nope\n';
    const r = checkSource(src);
    const e201 = errorsOf(r).find((e) => e.diagnostic.code === "E201")!;
    expect(e201).toBeDefined();
    expect(e201.diagnostic.path).toEqual(["edges", 1, "to"]);
    expect(src.slice(e201.span!.start, e201.span!.end)).toBe("a -> nope");
  });

  it("resolves the path of a schema violation to a span", () => {
    const src = "version: 1\nnodes:\n  - {id: a, variant: nope}\n";
    const r = checkSource(src);
    expect(r.ok).toBe(false);
    const err = errorsOf(r)[0]!;
    expect(err.span).not.toBeNull();
    expect(src.slice(err.span!.start, err.span!.end)).toContain("nope");
  });
});

/**
 * **Semantic errors are judged against the baseline too** (backlog #55). Syntax errors had a
 * downgrade (describe above), but schema and semantic errors did not, so **a file that opened with
 * E201 in it became a document in which not even one character of a comment could be fixed from the
 * source panel**: exactly the failure mode already fixed once for syntax errors.
 *
 * The dispatch revalidation of `#54` made this hole visible: the diagnostic now appears the moment an
 * invalid document is created, yet **the way to fix it** was blocked.
 */
describe("baseline downgrade of semantic errors (#55)", () => {
  // `nope` is a missing node: E201. This document opens but carries an error.
  const broken = 'version: 1\nnodes: [{id: a}]\nedges:\n  - "a -> nope"\n';

  it("does not block editing on a semantic error already in the baseline", () => {
    const edited = broken.replace("version: 1", "version: 1 # add a comment");
    const r = checkSource(edited, broken);
    expect(r.ok).toBe(true);
    // Even when downgraded it **must still be visible**: if it disappears the user loses what to fix
    const e201 = r.issues.find((i) => i.diagnostic.code === "E201");
    expect(e201?.diagnostic.severity).toBe("warning");
    expect(e201?.diagnostic.message).toContain("already present");
    expect(e201?.span).not.toBeNull();
  });

  it("blocks a **newly** introduced semantic error", () => {
    const worse = broken.replace('  - "a -> nope"', '  - "a -> nope"\n  - "a -> alsonope"');
    const r = checkSource(worse, broken);
    expect(r.ok).toBe(false);
    expect(r.issues.filter((i) => i.diagnostic.severity === "error").length).toBe(1);
  });

  it("behaves as before with a clean baseline: a single error blocks", () => {
    expect(checkSource(broken, "version: 1\nnodes: [{id: a}]\n").ok).toBe(false);
    expect(checkSource(broken).ok).toBe(false); // No baseline = new document
  });

  it("passes once errors are fixed: ok with budget left over as long as there is no new error", () => {
    const fixed = broken.replace("nope", "a");
    const r = checkSource(fixed, broken);
    // `a -> a` is a self-loop (E206): fixing one and creating another, so it is blocked
    expect(r.issues.some((i) => i.diagnostic.code === "E206")).toBe(true);
    // A real fix
    const good = 'version: 1\nnodes: [{id: a}, {id: nope}]\nedges:\n  - "a -> nope"\n';
    expect(checkSource(good, broken).ok).toBe(true);
    expect(checkSource(good, broken).issues.filter((i) => i.diagnostic.severity === "error")).toEqual([]);
  });

  it("downgrades only as many as there were when the same code appears several times", () => {
    const two = 'version: 1\nnodes: [{id: a}]\nedges:\n  - "a -> x"\n  - "a -> y"\n';
    const three = two.replace('  - "a -> y"', '  - "a -> y"\n  - "a -> z"');
    expect(checkSource(two, two).ok).toBe(true);
    expect(checkSource(three, two).ok).toBe(false);
  });
});
