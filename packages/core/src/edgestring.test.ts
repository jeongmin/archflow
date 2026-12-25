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
    expect(ok("svcs -> apigw : call #bedrock #x | LLM 호출")).toEqual({
      from: "svcs", to: "apigw", kind: "call", tags: ["bedrock", "x"], label: "LLM 호출",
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
    for (const s of ["a -> b", "a -> b : http", "svcs -> apigw : call #bedrock | LLM 호출", "a <-> b : sync"]) {
      expect(serializeEdgeString(ok(s))).toBe(s);
    }
  });
});

// ══════════════════════════════════════════════════════════════════
// edgeStringFieldSpan — 제자리 필드 교체 (백로그 #60)
// ══════════════════════════════════════════════════════════════════

describe("edgeStringFieldSpan — 원문 공백을 보존하는 최소 스팬", () => {
  /** 스팬을 적용한 결과 문자열. `null` 이면 폴백(재직렬화)이라는 뜻. */
  const apply = (raw: string, field: "kind" | "tags" | "label", next: string | readonly string[] | undefined) => {
    const s = edgeStringFieldSpan(raw, field, next);
    return s === null ? null : raw.slice(0, s.start) + s.text + raw.slice(s.end);
  };

  it("**정렬 공백을 그대로 둔다** — 이 함수의 존재 이유", () => {
    expect(apply("user -> circle       : access", "kind", "data")).toBe("user -> circle       : data");
    expect(apply("svcs -> apigw        : call #bedrock", "kind", "auth")).toBe("svcs -> apigw        : auth #bedrock");
  });

  it("구분자 공백이 없거나 많아도 정확하다", () => {
    expect(apply("a -> b:kind", "kind", "x")).toBe("a -> b:x");
    expect(apply("a -> b :  kind  ", "kind", "x")).toBe("a -> b :  x  ");
  });

  it("다른 화살표에서도 된다", () => {
    expect(apply("a <-> b : kind", "kind", "x")).toBe("a <-> b : x");
    expect(apply("a -- b : kind", "kind", "x")).toBe("a -- b : x");
  });

  it("label 이 있어도 kind 만 바꾼다 — label 안의 콜론·# 에 속지 않는다", () => {
    expect(apply("a -> b : kind | 라벨: 콜론 #샵", "kind", "x")).toBe("a -> b : x | 라벨: 콜론 #샵");
    expect(apply("a -> b : kind #t1 #t2 | L", "kind", "x")).toBe("a -> b : x #t1 #t2 | L");
  });

  it("label 교체도 공백을 보존한다", () => {
    expect(apply("a -> b : k |   옛 라벨  ", "label", "새 라벨")).toBe("a -> b : k |   새 라벨  ");
  });

  it("tags 교체는 태그 덩어리만 바꾼다", () => {
    expect(apply("a -> b : k   #t1 #t2  ", "tags", ["x", "y"])).toBe("a -> b : k   #x #y  ");
  });

  describe("확신할 수 없으면 `null` — 호출자가 재직렬화로 후퇴한다", () => {
    it("태그가 kind 를 갈라 놓았다 — **자기검증이 잡는다**", () => {
      // 파서는 태그를 먼저 벗기므로 kind 가 `k1 k2` 다. 그 자리를 치환하면 kind 가 `"x  k2"` 가
      // 되어 의도한 값과 다르고, `verified` 의 "의도한 필드가 원하는 값이 됐는가" 검사가 거부한다.
      expect(edgeStringFieldSpan("a -> b : k1 #t k2", "kind", "x")).toBeNull();
      expect(edgeStringFieldSpan("a -> b : #t k", "kind", "x")).toBeNull();
    });

    it("자기검증이 없으면 통과해 버린다 (그 검사가 유일한 방어선이라는 증거)", () => {
      // 위 입력의 스팬은 `k1` 이고, 치환 결과 `"a -> b : x #t k2"` 는 **파싱은 성공한다**.
      // 즉 문법 검사만으로는 못 잡는다 — 값 비교가 필요하다.
      const parsed = parseEdgeString("a -> b : x #t k2");
      expect("error" in parsed).toBe(false);
      if (!("error" in parsed)) expect(parsed.edge.kind).toBe("x  k2"); // 의도한 "x" 가 아니다
    });

    it("그 필드가 없어 **새로 넣어야** 한다 — 구분자를 만들어야 하므로 보존할 정렬이 없다", () => {
      expect(edgeStringFieldSpan("a -> b", "kind", "x")).toBeNull();
      expect(edgeStringFieldSpan("a -> b : k", "label", "L")).toBeNull();
      expect(edgeStringFieldSpan("a -> b : k", "tags", ["t"])).toBeNull();
    });

    it("**제거**는 구분자까지 사라진다 — 정렬 보존이 원리적으로 불가능하다", () => {
      expect(edgeStringFieldSpan("a -> b : k", "kind", undefined)).toBeNull();
    });

    it("새 값이 문법 문자를 담으면 거부한다", () => {
      for (const bad of ["a b", "a:b", "a#b", "a|b"]) {
        expect(edgeStringFieldSpan("a -> b : k", "kind", bad), bad).toBeNull();
      }
      expect(edgeStringFieldSpan("a -> b : k | L", "label", "파이프|포함")).toBeNull();
      expect(edgeStringFieldSpan("a -> b #t", "tags", ["공백 포함"])).toBeNull();
    });

    it("화살표가 없으면 거부", () => {
      expect(edgeStringFieldSpan("그냥 문자열", "kind", "x")).toBeNull();
    });
  });

  it("**자기검증이 파서 비대칭을 걸러 낸다** — kind 는 첫 콜론 뒤 전부다", () => {
    // `parseEdgeString` 은 `"a -> b : k : more"` 의 kind 를 `"k : more"` 로 읽는다. 그 자리에
    // `x` 를 넣으면 kind 가 `x` 가 되므로 의도와 맞고 통과한다 — 스팬이 전체를 덮기 때문이다.
    expect(apply("a -> b : k : more", "kind", "x")).toBe("a -> b : x");
  });

  it("교체 결과를 되읽으면 의도한 필드만 바뀐다 (전수 확인)", () => {
    const cases = [
      "a -> b : k",
      "a -> b : k #t1",
      "a -> b : k #t1 #t2 | 라벨",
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
