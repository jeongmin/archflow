import { describe, it, expect } from "vitest";
import {
  isValidId, deriveEdgeId, normalizeDash, normalizeTags,
  normalizePadding, normalizeVec2, normalizeSize, levenshtein, suggest,
} from "./normalize.js";

describe("id", () => {
  it("accepts kebab lowercase [R3]", () => {
    expect(isValidId("signin")).toBe(true);
    expect(isValidId("encoder-host")).toBe(true);
  });
  it("rejects uppercase / leading digit / bad chars", () => {
    expect(isValidId("AiPortal")).toBe(false);
    expect(isValidId("1node")).toBe(false);
    expect(isValidId("ai.portal")).toBe(false);
    expect(isValidId("a".repeat(65))).toBe(false);
  });
});

describe("deriveEdgeId [R26]", () => {
  it("formats {from}->{to}~{n}", () => {
    expect(deriveEdgeId("svcs", "apigw", 0)).toBe("svcs->apigw~0");
  });
});

describe("normalizeDash", () => {
  it("maps named to dasharray", () => {
    expect(normalizeDash("solid")).toBe("");
    expect(normalizeDash(undefined)).toBe("");
    expect(normalizeDash("dashed")).toBe("6 5");
    expect(normalizeDash("dotted")).toBe("2 4");
    expect(normalizeDash("3 3")).toBe("3 3");
  });
});

describe("normalizeTags", () => {
  it("scalar → array, array passthrough, undefined → []", () => {
    expect(normalizeTags("svc")).toEqual(["svc"]);
    expect(normalizeTags(["a", "b"])).toEqual(["a", "b"]);
    expect(normalizeTags(undefined)).toEqual([]);
  });
});

describe("normalizePadding", () => {
  it("number → 4-way, undefined → fallback", () => {
    expect(normalizePadding(10)).toEqual({ t: 10, r: 10, b: 10, l: 10 });
    expect(normalizePadding(undefined, 16)).toEqual({ t: 16, r: 16, b: 16, l: 16 });
  });

  // The document keys are top/right/bottom/left (01-schema §2 + schema $defs.padding), internal
  // calculations use {t,r,b,l}. An earlier implementation read the internal keys instead of the
  // document keys, so **padding written according to the schema was silently ignored**.
  it("folds the document notation (top/right/bottom/left) into the internal {t,r,b,l}", () => {
    expect(normalizePadding({ top: 5, right: 6, bottom: 7, left: 8 })).toEqual({ t: 5, r: 6, b: 7, l: 8 });
  });

  it("fills only the unspecified sides from the fallback (spec: partial values are allowed)", () => {
    expect(normalizePadding({ top: 40 }, 12)).toEqual({ t: 40, r: 12, b: 12, l: 12 });
    expect(normalizePadding({ left: 0 }, 12)).toEqual({ t: 12, r: 12, b: 12, l: 0 }); // 0 is a valid value
  });

  // defaults.layout.padding can be an object; accepting only a number would discard that whole default.
  it("folds a fallback that is itself an object", () => {
    expect(normalizePadding(undefined, { top: 1, left: 2 })).toEqual({ t: 1, r: 16, b: 16, l: 2 });
    expect(normalizePadding({ right: 9 }, { top: 1 })).toEqual({ t: 1, r: 9, b: 16, l: 16 });
  });
});

describe("normalizeVec2 / normalizeSize", () => {
  it("tuple → object", () => {
    expect(normalizeVec2([40, 470])).toEqual({ x: 40, y: 470 });
    expect(normalizeVec2({ x: 1, y: 2 })).toEqual({ x: 1, y: 2 });
    expect(normalizeVec2(undefined)).toBeUndefined();
  });
  it("size auto → undefined", () => {
    expect(normalizeSize("auto")).toBeUndefined();
    expect(normalizeSize([160, 84])).toEqual({ w: 160, h: 84 });
  });
});

describe("levenshtein / suggest (did-you-mean)", () => {
  it("distance", () => {
    expect(levenshtein("sublable", "sublabel")).toBe(2);
    expect(levenshtein("auth_potal", "auth_portal")).toBe(1);
  });
  it("suggests close candidates sorted", () => {
    expect(suggest("nginx2", ["nginx", "signin", "encoder"])).toEqual(["nginx"]);
    expect(suggest("sublable", ["sublabel", "label", "notes"])).toEqual(["sublabel"]);
  });
});
