/**
 * `node.move` 같은 부모 순서 변경 — 원본 텍스트를 그대로 옮긴다(P1·P6, 백로그 #42).
 *
 * 재직렬화 폴백이 하던 손상: flow 한 줄 `- {id: a, label: A}` 가 block 여러 줄로 바뀌고 형제들은
 * flow 를 유지해 **스타일이 섞이고 주석이 사라진다**. 순서 변경은 드래그로 자주 일어나므로 그
 * 손상이 누적된다 — 그래서 이 경로만 텍스트 이전으로 바꿨다.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDocument, applyOpsToSource } from "./document.js";
import { validate, applyOps, type ArchDoc } from "@archflow/core";

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(resolvePath(here, "../../../fixtures/platform.arch.yaml"), "utf-8");

const move = (s: string, id: string, parentId: string | null, index?: number): string =>
  applyOpsToSource(s, [{ op: "node.move", id, parentId, index }]);

const childIds = (s: string, parent: string): string[] => {
  const doc = validate(parseDocument(s).data).doc!;
  const find = (nodes: readonly { id: string; children?: readonly unknown[] }[]): string[] | null => {
    for (const n of nodes) {
      if (n.id === parent) return ((n.children ?? []) as { id: string }[]).map((c) => c.id);
      const hit = n.children ? find(n.children as { id: string; children?: readonly unknown[] }[]) : null;
      if (hit) return hit;
    }
    return null;
  };
  return find(doc.nodes as never) ?? [];
};

/** core(메모리)와 io(소스)가 같은 순서를 내는가 — 이 op 의 계약이다. */
const coreOrder = (id: string, parentId: string | null, index?: number): string[] => {
  const base = validate(parseDocument(src).data).doc as ArchDoc;
  const next = applyOps(base, [{ op: "node.move", id, parentId, index }]).doc;
  const find = (nodes: readonly { id: string; children?: readonly unknown[] }[]): string[] | null => {
    for (const n of nodes) {
      if (n.id === "svcs") return ((n.children ?? []) as { id: string }[]).map((c) => c.id);
      const hit = n.children ? find(n.children as { id: string; children?: readonly unknown[] }[]) : null;
      if (hit) return hit;
    }
    return null;
  };
  return find(next.nodes as never) ?? [];
};

describe("node.move — 같은 부모 순서 변경은 서식을 보존한다", () => {
  // 픽스처의 `svcs` 자식 4개는 **정렬 공백이 들어간 flow 맵**이다:
  //   - {id: blog,  variant: service}
  // 재직렬화하면 그 공백과 flow 표기가 사라진다.
  it("옮긴 항목의 원문이 글자 그대로 살아남는다", () => {
    const line = src.split("\n").find((l) => l.includes("id: shop"))!;
    expect(line).toContain("{id: shop"); // 전제: flow 맵 한 줄이다
    const out = move(src, "shop", "svcs", 2);
    expect(out.split("\n").some((l) => l === line)).toBe(true);
  });

  it("형제들의 정렬 공백도 그대로다", () => {
    const out = move(src, "shop", "svcs", 2);
    for (const id of ["blog", "wiki", "chat"]) {
      const before = src.split("\n").find((l) => l.includes(`id: ${id}`))!;
      expect(out.split("\n").some((l) => l === before), id).toBe(true);
    }
  });

  it("순서가 core 와 일치한다 — index 는 제거 후 리스트 기준", () => {
    for (const [id, index] of [
      ["shop", 2],
      ["shop", 3],
      ["chat", 0],
      ["chat", 1],
      ["blog", 2],
    ] as [string, number][]) {
      const out = move(src, id, "svcs", index);
      expect(childIds(out, "svcs"), `${id}→${index}`).toEqual(coreOrder(id, "svcs", index));
    }
  });

  it("실제 순서 — move(shop, 2) 는 blog·wiki 뒤", () => {
    expect(childIds(move(src, "shop", "svcs", 2), "svcs")).toEqual([
      "blog",
      "wiki",
      "shop",
      "chat",
    ]);
  });

  it("index 생략은 맨 뒤", () => {
    expect(childIds(move(src, "shop", "svcs"), "svcs")).toEqual([
      "blog",
      "wiki",
      "chat",
      "shop",
    ]);
  });

  // 이것이 P6 의 핵심 — 되돌리면 **바이트가 같아야** 한다.
  it("왕복이 바이트 동일하다", () => {
    // shop 를 2로 옮기면 [blog, wiki, shop, chat].
    // 되돌리려면 제거 후 리스트 [blog, wiki, chat] 의 0번 앞 = index 0.
    const moved = move(src, "shop", "svcs", 2);
    expect(moved).not.toBe(src);
    expect(move(moved, "shop", "svcs", 0)).toBe(src);
  });

  it("제자리 이동은 바이트를 건드리지 않는다", () => {
    // shop 는 0번. 제거 후 리스트에서 0번 앞 = 제자리.
    expect(move(src, "shop", "svcs", 0)).toBe(src);
  });

  it("맨 앞 ↔ 맨 뒤 왕복도 바이트 동일", () => {
    const toEnd = move(src, "shop", "svcs", 3);
    expect(childIds(toEnd, "svcs")).toEqual(["blog", "wiki", "chat", "shop"]);
    expect(move(toEnd, "shop", "svcs", 0)).toBe(src);
  });

  it("자식이 1개면 무변경 — 옮길 곳이 없다", () => {
    // `crm-server` 은 자식 1개(crm)
    expect(move(src, "crm", "crm-server", 0)).toBe(src);
  });

  it("주석이 붙은 항목도 주석과 함께 옮겨진다", () => {
    const doc = `version: 1
meta: {title: t}
nodes:
  - id: p
    label: p
    layout: {mode: row}
    children:
      - {id: a, label: A}          # 첫째
      - {id: b, label: B}          # 둘째
      - {id: c, label: C}          # 셋째
`;
    const out = move(doc, "a", "p", 2);
    expect(childIds(out, "p")).toEqual(["b", "c", "a"]);
    // 주석이 **자기 항목과 함께** 갔다
    expect(out).toContain("- {id: a, label: A}          # 첫째");
    expect(out.indexOf("# 셋째")).toBeLessThan(out.indexOf("# 첫째"));
    // 왕복 바이트 동일
    expect(move(out, "a", "p", 0)).toBe(doc);
  });

  it("부모가 바뀌어도 순서는 옳다", () => {
    const out = move(src, "shop", "llm-path", 0);
    expect(childIds(out, "llm-path")[0]).toBe("shop");
    expect(childIds(out, "svcs")).toEqual(["blog", "wiki", "chat"]);
  });
});

/**
 * 부모 변경(reparent, #47) — dash 칸이 달라지므로 캡처한 텍스트를 **일괄 시프트**한다.
 *
 * 재직렬화 폴백이 하던 손상(실측): flow 한 줄이 block 3줄이 되고 **주석이 사라지고** 왕복해도
 * 복원되지 않았다(3667 → 3683 → 3695). reparent 는 드래그로 자주 일어나므로 손상이 누적된다.
 */
describe("node.move — 부모 변경도 서식을 보존한다", () => {
  it("원문 한 줄이 들여쓰기만 바뀌어 살아남는다", () => {
    // svcs 자식은 14칸 dash, llm-path 자식은 10칸 dash → 4칸 내어쓰기
    const out = move(src, "shop", "llm-path", 0);
    const orig = src.split("\n").find((l) => l.includes("id: shop"))!;
    const moved = out.split("\n").find((l) => l.includes("id: shop"))!;
    expect(orig.trim()).toBe(moved.trim()); // 내용은 글자 그대로
    expect(moved).toContain("{id: shop"); // flow 표기 유지
    expect(moved.length).toBeLessThan(orig.length); // 들여쓰기만 줄었다
  });

  it("주석이 함께 옮겨진다 — 폴백은 이것을 잃었다", () => {
    const doc = `version: 1
meta: {title: t}
nodes:
  - id: p
    label: p
    layout: {mode: row}
    children:
      - {id: a, label: A}          # 첫째
      - {id: b, label: B}
  - id: q
    label: q
    children:
      - {id: z, label: Z}
`;
    const out = move(doc, "a", "q", 0);
    expect(childIds(out, "q")).toEqual(["a", "z"]);
    expect(childIds(out, "p")).toEqual(["b"]);
    expect(out).toContain("# 첫째");
  });

  it("들여쓰기가 깊어지는 방향도 된다 — 그리고 왕복이 바이트 동일하다", () => {
    const doc = `version: 1
meta: {title: t}
nodes:
  - {id: top, label: TOP}          # 최상위
  - id: p
    label: p
    children:
      - {id: a, label: A}
`;
    // top(4칸) → p 의 children(6칸) 으로: 2칸 더 들여쓰기
    const into = move(doc, "top", "p", 0);
    expect(childIds(into, "p")).toEqual(["top", "a"]);
    expect(into).toContain("# 최상위");
    expect(into.split("\n").find((l) => l.includes("id: top"))).toBe("      - {id: top, label: TOP}          # 최상위");
    // 되돌리면 원본 바이트 — 최상위 리스트의 0번으로
    expect(move(into, "top", null, 0)).toBe(doc);
  });

  /**
   * CRLF 소스에서 **빈 줄이 있는 노드**를 옮기는 경우(#43 정찰이 잡은 내 결함).
   *
   * `split("\n")` 은 CRLF 에서 줄 끝 `\r` 을 남기므로 빈 줄이 `""` 가 아니라 `"\r"` 이다. 그것을
   * 내용 있는 줄로 보면 선행 공백이 1칸뿐이라 내어쓰기 폭에 미달해 `shiftIndent` 가 폴백을
   * 유발하고, **주석과 빈 줄을 잃으면서 혼합 EOL 까지 생겼다**. LF 에서는 같은 op 가 온전했다.
   */
  describe("CRLF 소스의 빈 줄 (#43 정찰이 잡은 결함)", () => {
    const LF_DOC = `version: 1
meta: {title: t}
nodes:
  - id: p
    label: p
    children:
      - id: c1
        label: C1

        variant: service          # 주석과 위의 빈 줄
      - {id: c2, label: C2}
`;
    const CRLF_DOC = LF_DOC.replace(/\n/g, "\r\n");
    const loneLf = (s: string): number => (s.match(/(?<!\r)\n/g) ?? []).length;

    it("내어쓰기(자식 → 루트)에서 주석과 빈 줄이 산다 — LF·CRLF 동일", () => {
      for (const [name, doc] of [
        ["LF", LF_DOC],
        ["CRLF", CRLF_DOC],
      ] as [string, string][]) {
        const out = move(doc, "c1", null, 0);
        expect(out, name).toContain("# 주석과 위의 빈 줄");
        expect(childIds(out, "p"), name).toEqual(["c2"]);
      }
    });

    it("CRLF 는 CRLF 로 남는다 — 폴백이 혼합 EOL 을 만들지 않는다", () => {
      const out = move(CRLF_DOC, "c1", null, 0);
      expect(loneLf(out)).toBe(0);
    });

    it("들여쓰기(루트 → 자식) 방향도 같다 — 빈 줄에 후행 공백을 붙이지 않는다", () => {
      const doc = `version: 1
meta: {title: t}
nodes:
  - id: top
    label: TOP

    variant: service          # 빈 줄 위
  - id: p
    label: p
    children:
      - {id: a, label: A}
`.replace(/\n/g, "\r\n");
      const out = move(doc, "top", "p", 0);
      expect(childIds(out, "p")).toEqual(["top", "a"]);
      expect(out).toContain("# 빈 줄 위");
      expect(loneLf(out)).toBe(0);
      // 빈 줄은 그대로 통과한다 — 들여쓰기를 붙이면 후행 공백이 된다
      expect(out).not.toMatch(/[ \t]+\r\n/);
    });
  });

  it("대상이 빈 시퀀스면 재직렬화 폴백이다 — dash 칸도 삽입점도 없다", () => {
    const doc = `version: 1
meta: {title: t}
nodes:
  - id: p
    label: p
    children:
      - {id: a, label: A}
  - id: q
    label: q
    children: []
`;
    const out = move(doc, "a", "q", 0);
    expect(childIds(out, "q")).toEqual(["a"]); // 기능은 옳다
    expect(childIds(out, "p")).toEqual([]);
  });
});
