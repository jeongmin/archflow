/**
 * `edge.reverse` 의 소스 편집 — 03-ux §8.2 방향 반전 (백로그 #85).
 *
 * 오라클 셋:
 * 1. **바이트** — 반전은 표기를 바꾸지 않는다. 문자열 엣지는 정렬 컬럼까지, 객체 엣지는 인용·키 순서까지.
 * 2. **core 와 일치** — `applyOps` 결과와 io 결과의 정준 해시가 같아야 한다(스튜디오가 매 dispatch
 *    마다 검사하는 그 조건). 어긋나면 화면과 저장 바이트가 갈린다.
 * 3. **왕복** — 반전한 엣지를 다시 반전하면(역연산) 원래 바이트로 돌아온다.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { applyOps, hashValue, reverseEdgeString, validate, type ArchDoc } from "@archflow/core";
import { applyOpsToSource, parseDocument } from "./document.js";

const HEAD = ["version: 1", "kinds:", "  access: {}", "  k: {}", "  x: {}", "  y: {}", "nodes:", "  - {id: user}", "  - {id: circle}", "  - {id: a}", "  - {id: bb}", "edges:"];
const docOf = (...edges: string[]) => [...HEAD, ...edges, ""].join("\n");

/** io 와 core 를 함께 돌려 결과 소스를 돌려준다 — 둘이 갈리면 실패. */
function reverse(src: string, id: string): string {
  const next = applyOpsToSource(src, [{ op: "edge.reverse", id }]);
  const io = validate(parseDocument(next).data);
  expect(io.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const base = validate(parseDocument(src).data).doc as ArchDoc;
  const core = validate(applyOps(base, [{ op: "edge.reverse", id }]).doc).doc;
  expect(hashValue(io.doc)).toBe(hashValue(core));
  return next;
}

describe("reverseEdgeString — 제자리 교체", () => {
  it("정렬 컬럼을 지킨다", () => {
    expect(reverseEdgeString("user   -> circle   : access")).toBe("circle -> user     : access");
  });
  it("kind 없이 태그·라벨만 있어도 된다", () => {
    expect(reverseEdgeString("a -> bb #web | 라벨")).toBe("bb -> a #web | 라벨");
  });
  it("뒤에 아무것도 없으면 패딩하지 않는다", () => {
    expect(reverseEdgeString("a -> bb")).toBe("bb -> a");
  });
  it("정렬하지 않은 문서에는 공백을 끼워 넣지 않는다 — 길이 합이 같아 구분자 컬럼이 저절로 맞는다", () => {
    expect(reverseEdgeString("a -> circle : k")).toBe("circle -> a : k");
    expect(reverseEdgeString("circle -> a : k")).toBe("a -> circle : k");
  });
  it("`:` 만 맞춘 문서(픽스처의 표기)는 `:` 컬럼만 지키고 화살표 앞에 공백을 만들지 않는다", () => {
    expect(reverseEdgeString("user -> circle       : access")).toBe("circle -> user       : access");
    expect(reverseEdgeString("circle -> user       : access")).toBe("user -> circle       : access");
  });
  it("알려진 한계: 화살표까지 맞춘 문서에서 꽉 찬 id 가 출발 자리로 오면 되돌릴 때 화살표 컬럼을 잃는다", () => {
    const once = reverseEdgeString("user   -> circle   : access")!;
    expect(once).toBe("circle -> user     : access");
    // 한 줄만 보면 `circle` 이 화살표 컬럼을 꽉 채운 것인지 정렬이 없는 것인지 구분할 수 없다.
    expect(reverseEdgeString(once)).toBe("user -> circle     : access");
  });
  it("양방향·무방향 화살표는 그대로 둔다", () => {
    expect(reverseEdgeString("a <-> bb : k")).toBe("bb <-> a : k");
    expect(reverseEdgeString("a -- bb")).toBe("bb -- a");
  });
  it("property: 두 번 반전하면 의미가 원래대로", () => {
    const id = fc.stringMatching(/^[a-z][a-z0-9-]{0,8}$/);
    const pad = fc.stringMatching(/^ {0,4}$/);
    fc.assert(
      fc.property(id, id, pad, pad, fc.constantFrom("", " : k", " : k #t", " #t | L", " | L"), (f, t, p1, p2, tail) => {
        fc.pre(f !== t);
        const raw = `${f}${p1} -> ${t}${tail ? p2 : ""}${tail}`;
        const once = reverseEdgeString(raw);
        expect(once).not.toBeNull();
        const twice = reverseEdgeString(once!);
        expect(twice).not.toBeNull();
        // 폭이 늘어날 수는 있지만 의미(공백 정규화)는 같아야 한다.
        expect(twice!.replace(/\s+/g, " ")).toBe(raw.replace(/\s+/g, " "));
      }),
    );
  });
});

describe("edge.reverse — io 소스 편집", () => {
  it("문자열 엣지: 따옴표·정렬·주석을 그대로 두고 두 id 만 바꾼다", () => {
    const src = docOf("  # 로그인", '  - "user -> circle   : access"  # SSO', '  - "a -> bb          : access"');
    const out = reverse(src, "user->circle~0");
    expect(out).toBe(docOf("  # 로그인", '  - "circle -> user   : access"  # SSO', '  - "a -> bb          : access"'));
    expect(reverse(out, "circle->user~0")).toBe(src);
  });

  it("비인용 문자열 엣지도 된다", () => {
    const src = docOf("  - a -> bb");
    expect(reverse(src, "a->bb~0")).toBe(docOf("  - bb -> a"));
  });

  it("객체 엣지: from/to·부착변 값을 맞바꾸고, 하나뿐인 부착변은 키 이름을 바꾼다", () => {
    const src = docOf("  - {from: a, to: bb, fromSide: top, toSide: left}", "  - {from: user, to: circle, fromSide: right}");
    const once = reverse(reverse(src, "a->bb~0"), "user->circle~0");
    expect(once).toBe(
      docOf("  - {from: bb, to: a, fromSide: left, toSide: top}", "  - {from: circle, to: user, toSide: right}"),
    );
    expect(reverse(reverse(once, "bb->a~0"), "circle->user~0")).toBe(src);
  });

  it("객체 엣지: waypoints 순서를 뒤집는다 — 블록 표기도 유지", () => {
    const src = docOf(
      "  - from: a",
      "    to: bb",
      "    waypoints:",
      "      - {x: 10, y: 20}",
      "      - {x: 30, y: 40}",
    );
    const out = reverse(src, "a->bb~0");
    expect(parseDocument(out).data).toMatchObject({
      edges: [{ from: "bb", to: "a", waypoints: [{ x: 30, y: 40 }, { x: 10, y: 20 }] }],
    });
    expect(out).toContain("  - from: bb\n    to: a\n    waypoints:\n");
    expect(reverse(out, "bb->a~0")).toBe(src);
  });

  it("평행 엣지: 반전된 것만 새 쌍으로 가고 남은 것이 서수 0 을 물려받는다", () => {
    const src = docOf('  - "a -> bb : x"', '  - "a -> bb : y"');
    const out = reverse(src, "a->bb~0");
    expect(out).toBe(docOf('  - "bb -> a : x"', '  - "a -> bb : y"'));
  });

  it("앵커가 걸린 엣지는 거부한다 — 공유 값을 바꾸면 core 와 갈린다", () => {
    const src = docOf("  - &e {from: a, to: bb}");
    expect(() => applyOpsToSource(src, [{ op: "edge.reverse", id: "a->bb~0" }])).toThrow(/anchor/);
  });
});

describe("edge.reverse — 실제 픽스처 전수", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const name of ["platform.arch.yaml", "aws-reference.arch.yaml"]) {
    const path = resolvePath(here, "../../../fixtures", name);
    if (!existsSync(path)) continue;
    it(`${name}: 모든 엣지를 반전 → core 와 일치, 다시 반전 → 원래 바이트`, () => {
      const src = readFileSync(path, "utf-8");
      const doc = validate(parseDocument(src).data).doc as ArchDoc;
      const ids = applyOps(doc, []).doc.edges!.map((_, i) => i);
      expect(ids.length).toBeGreaterThan(0);
      for (const i of ids) {
        const before = validate(parseDocument(src).data).doc!;
        const id = edgeIdAt(before, i);
        const once = reverse(src, id);
        const after = validate(parseDocument(once).data).doc!;
        expect(reverse(once, edgeIdAt(after, i)), id).toBe(src);
      }
    });
  }
});

/** 문서의 i 번째 엣지 id — 파생 규칙(R26)을 core 와 같은 방식으로 센다. */
function edgeIdAt(doc: ArchDoc, i: number): string {
  const seen = new Map<string, number>();
  let out = "";
  (doc.edges ?? []).forEach((e, k) => {
    const key = `${e.from}->${e.to}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    if (k === i) out = e.id ?? `${key}~${n}`;
  });
  return out;
}
