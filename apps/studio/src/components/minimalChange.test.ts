/**
 * `minimalChange` 계약: 적용하면 정확히 `b` 가 되고, 한 군데 편집이면 그 자리만 가리킨다.
 *
 * 이 함수가 정확해야 CodeMirror 가 캐럿을 스스로 매핑한다 — 전문 교체로 되돌아가면 캐럿이
 * 0번으로 되감기고, 그걸 절대 오프셋으로 복원하던 코드가 CRLF 문서에서 앱을 죽였다.
 */
import { describe, expect, it } from "vitest";
import { minimalChange } from "./minimalChange.js";

/** 변경을 문자열에 적용한 결과. */
const apply = (a: string, c: ReturnType<typeof minimalChange>) =>
  c === null ? a : a.slice(0, c.from) + c.insert + a.slice(c.to);

describe("minimalChange", () => {
  it("같으면 null", () => {
    expect(minimalChange("abc", "abc")).toBeNull();
    expect(minimalChange("", "")).toBeNull();
  });

  it("한 군데 치환은 그 자리만 가리킨다", () => {
    const a = "version: 1\nlabel: crm\nvariant: service\n";
    const b = "version: 1\nlabel: CRM\nvariant: service\n";
    const c = minimalChange(a, b)!;
    expect(a.slice(c.from, c.to)).toBe("crm");
    expect(c.insert).toBe("CRM");
    expect(apply(a, c)).toBe(b);
  });

  it("삽입·삭제도 최소 구간", () => {
    const ins = minimalChange("ab", "aXb")!;
    expect(ins).toEqual({ from: 1, to: 1, insert: "X" });
    const del = minimalChange("aXb", "ab")!;
    expect(del).toEqual({ from: 1, to: 2, insert: "" });
  });

  it("양끝이 모두 다르면 전문 교체로 퇴화한다 — 그게 맞는 답이다", () => {
    const c = minimalChange("abc", "xyz")!;
    expect(c).toEqual({ from: 0, to: 3, insert: "xyz" });
  });

  it("반복 문자에서도 결과가 b 와 같다 (경계 탐색이 어긋나기 쉬운 입력)", () => {
    const pairs: ReadonlyArray<readonly [string, string]> = [
      ["aaaa", "aaa"],
      ["aaa", "aaaa"],
      ["abab", "abb"],
      ["", "abc"],
      ["abc", ""],
      ["\n\n\n", "\n\n"],
    ];
    for (const [a, b] of pairs) {
      const c = minimalChange(a, b);
      expect(apply(a, c), `${JSON.stringify(a)} → ${JSON.stringify(b)}`).toBe(b);
    }
  });

  it("CRLF ↔ LF 처럼 전 줄이 다른 경우도 결과가 b 와 같다", () => {
    const lf = "a\nb\nc\n";
    const crlf = "a\r\nb\r\nc\r\n";
    expect(apply(lf, minimalChange(lf, crlf))).toBe(crlf);
    expect(apply(crlf, minimalChange(crlf, lf))).toBe(lf);
  });

  it("무작위 입력 300건 — 적용 결과가 항상 b 이고 구간이 유효하다", () => {
    let seed = 12345;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n);
    const gen = () => Array.from({ length: rnd(12) }, () => "ab\n".charAt(rnd(3))).join("");
    for (let i = 0; i < 300; i++) {
      const a = gen();
      const b = gen();
      const c = minimalChange(a, b);
      if (c !== null) {
        expect(c.from).toBeGreaterThanOrEqual(0);
        expect(c.to).toBeGreaterThanOrEqual(c.from);
        expect(c.to).toBeLessThanOrEqual(a.length);
      }
      expect(apply(a, c), `${JSON.stringify(a)} → ${JSON.stringify(b)}`).toBe(b);
    }
  });
});
