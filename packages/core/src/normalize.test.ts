import { describe, it, expect } from "vitest";
import {
  isValidId, deriveEdgeId, normalizeDash, normalizeTags,
  normalizePadding, normalizeVec2, normalizeSize, levenshtein, suggest,
} from "./normalize.js";

describe("id", () => {
  it("accepts kebab lowercase [R3]", () => {
    expect(isValidId("sso")).toBe(true);
    expect(isValidId("crm-server")).toBe(true);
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

  // 문서 키는 top/right/bottom/left(01-schema §2 + 스키마 $defs.padding), 내부 계산은 {t,r,b,l}.
  // 이전 구현은 문서 키가 아니라 내부 키를 읽어 **스키마대로 쓴 패딩이 조용히 무시**됐다.
  it("문서 표기(top/right/bottom/left)를 내부 {t,r,b,l} 로 접는다", () => {
    expect(normalizePadding({ top: 5, right: 6, bottom: 7, left: 8 })).toEqual({ t: 5, r: 6, b: 7, l: 8 });
  });

  it("부분 지정된 방향만 fallback 으로 채운다 (스펙: 부분 지정 가능)", () => {
    expect(normalizePadding({ top: 40 }, 12)).toEqual({ t: 40, r: 12, b: 12, l: 12 });
    expect(normalizePadding({ left: 0 }, 12)).toEqual({ t: 12, r: 12, b: 12, l: 0 }); // 0 은 유효값
  });

  // defaults.layout.padding 이 객체일 수 있다 — number 로만 받으면 그 기본값이 통째로 버려진다.
  it("fallback 자체가 객체여도 접힌다", () => {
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
    expect(suggest("nginx2", ["nginx", "sso", "crm"])).toEqual(["nginx"]);
    expect(suggest("sublable", ["sublabel", "label", "notes"])).toEqual(["sublabel"]);
  });
});
