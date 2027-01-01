import { describe, it, expect } from "vitest";
import { edgeStringFieldSpan, parseEdgeString, serializeEdgeString } from "./edgestring.js";

const ok = (s: string) => {
  const p = parseEdgeString(s);
  if ("error" in p) throw new Error(p.error);
  return p.edge;
};

describe("parseEdgeString", () => {
  it("bare", () => {
    expect(ok("a -> b")).toEqual({ from: "a", to: "b" });
  });
  it("kind", () => {
    expect(ok("a -> b : http")).toEqual({ from: "a", to: "b", kind: "http" });
  });
  it("kind + tags + label", () => {
    expect(ok("svcs -> apigw : call #caption #x | Caption call")).toEqual({
      from: "svcs", to: "apigw", kind: "call", tags: ["caption", "x"], label: "Caption call",
    });
  });
  it("bidirectional normalizes arrowStart", () => {
    expect(ok("a <-> b : sync").style).toEqual({ arrowStart: "arrow" });
  });
  it("undirected normalizes arrowEnd none", () => {
    expect(ok("a -- b").style).toEqual({ arrowEnd: "none" });
  });
  it("errors on missing arrow", () => {
    expect("error" in parseEdgeString("a b")).toBe(true);
  });
});

describe("serializeEdgeString roundtrip", () => {
  it("reproduces canonical form", () => {
    for (const s of ["a -> b", "a -> b : http", "svcs -> apigw : call #caption | Caption call", "a <-> b : sync"]) {
      expect(serializeEdgeString(ok(s))).toBe(s);
    }
  });
});

// ══════════════════════════════════════════════════════════════════
// edgeStringFieldSpan: in-place field replacement (backlog #60)
// ══════════════════════════════════════════════════════════════════

describe("edgeStringFieldSpan: a minimal span that preserves source spacing", () => {
  /** The string after applying the span. `null` means fallback (reserialization). */
  const apply = (raw: string, field: "kind" | "tags" | "label", next: string | readonly string[] | undefined) => {
    const s = edgeStringFieldSpan(raw, field, next);
    return s === null ? null : raw.slice(0, s.start) + s.text + raw.slice(s.end);
  };

  it("**leaves alignment spaces as they are**, the reason this function exists", () => {
    expect(apply("user -> circle       : access", "kind", "data")).toBe("user -> circle       : data");
    expect(apply("svcs -> apigw        : call #caption", "kind", "auth")).toBe("svcs -> apigw        : auth #caption");
  });

  it("stays accurate with no spaces or many spaces around delimiters", () => {
    expect(apply("a -> b:kind", "kind", "x")).toBe("a -> b:x");
    expect(apply("a -> b :  kind  ", "kind", "x")).toBe("a -> b :  x  ");
  });

  it("works with the other arrows too", () => {
    expect(apply("a <-> b : kind", "kind", "x")).toBe("a <-> b : x");
    expect(apply("a -- b : kind", "kind", "x")).toBe("a -- b : x");
  });

  it("changes only the kind when there is a label, unfooled by colons or # in the label", () => {
    expect(apply("a -> b : kind | label: colon #hash", "kind", "x")).toBe("a -> b : x | label: colon #hash");
    expect(apply("a -> b : kind #t1 #t2 | L", "kind", "x")).toBe("a -> b : x #t1 #t2 | L");
  });

  it("replacing the label preserves spacing too", () => {
    expect(apply("a -> b : k |   old label  ", "label", "new label")).toBe("a -> b : k |   new label  ");
  });

  it("replacing tags changes only the tag chunk", () => {
    expect(apply("a -> b : k   #t1 #t2  ", "tags", ["x", "y"])).toBe("a -> b : k   #x #y  ");
  });

  describe("returns `null` when unsure, and the caller falls back to reserialization", () => {
    it("tags split the kind apart and **self-verification catches it**", () => {
      // The parser strips tags first, so the kind is `k1 k2`. Substituting at that spot makes the kind
      // `"x  k2"`, which differs from the intended value, and the "did the intended field get the wanted
      // value" check in `verified` rejects it.
      expect(edgeStringFieldSpan("a -> b : k1 #t k2", "kind", "x")).toBeNull();
      expect(edgeStringFieldSpan("a -> b : #t k", "kind", "x")).toBeNull();
    });

    it("it would pass without self-verification (proof that the check is the only line of defense)", () => {
      // The span for the input above is `k1`, and the substituted result `"a -> b : x #t k2"`
      // **parses successfully**. A syntax check alone cannot catch it: the values must be compared.
      const parsed = parseEdgeString("a -> b : x #t k2");
      expect("error" in parsed).toBe(false);
      if (!("error" in parsed)) expect(parsed.edge.kind).toBe("x  k2"); // not the intended "x"
    });

    it("a missing field **must be inserted**: a delimiter is created, so there is no alignment to keep", () => {
      expect(edgeStringFieldSpan("a -> b", "kind", "x")).toBeNull();
      expect(edgeStringFieldSpan("a -> b : k", "label", "L")).toBeNull();
      expect(edgeStringFieldSpan("a -> b : k", "tags", ["t"])).toBeNull();
    });

    it("**removal** takes the delimiter with it, so alignment cannot be preserved even in principle", () => {
      expect(edgeStringFieldSpan("a -> b : k", "kind", undefined)).toBeNull();
    });

    it("rejects a new value that contains syntax characters", () => {
      for (const bad of ["a b", "a:b", "a#b", "a|b"]) {
        expect(edgeStringFieldSpan("a -> b : k", "kind", bad), bad).toBeNull();
      }
      expect(edgeStringFieldSpan("a -> b : k | L", "label", "has|pipe")).toBeNull();
      expect(edgeStringFieldSpan("a -> b #t", "tags", ["has spaces"])).toBeNull();
    });

    it("rejects input without an arrow", () => {
      expect(edgeStringFieldSpan("just a string", "kind", "x")).toBeNull();
    });
  });

  it("**self-verification filters out parser asymmetry**: kind is everything after the first colon", () => {
    // `parseEdgeString` reads the kind of `"a -> b : k : more"` as `"k : more"`. Putting `x` there
    // makes the kind `x`, which matches the intent and passes, because the span covers the whole thing.
    expect(apply("a -> b : k : more", "kind", "x")).toBe("a -> b : x");
  });

  it("reading the replaced result back shows only the intended field changed (exhaustive check)", () => {
    const cases = [
      "a -> b : k",
      "a -> b : k #t1",
      "a -> b : k #t1 #t2 | label",
      "user -> circle       : access",
      "a <-> b : k | L",
    ];
    for (const raw of cases) {
      const before = parseEdgeString(raw);
      if ("error" in before) throw new Error(raw);
      const next = apply(raw, "kind", "zzz");
      expect(next, raw).not.toBeNull();
      const after = parseEdgeString(next!);
      if ("error" in after) throw new Error(next!);
      expect(after.edge.kind, raw).toBe("zzz");
      expect(after.edge.from, raw).toBe(before.edge.from);
      expect(after.edge.to, raw).toBe(before.edge.to);
      expect(after.edge.tags ?? [], raw).toEqual(before.edge.tags ?? []);
      expect(after.edge.label ?? null, raw).toBe(before.edge.label ?? null);
    }
  });
});
