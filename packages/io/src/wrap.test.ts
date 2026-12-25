/**
 * io 소스 레벨 `node.wrap` / `node.unwrap` — 백로그 #67.
 *
 * 계약은 셋이다.
 * 1. **core 와 같은 문서**를 낸다(트리 비교). 빠른 경로든 합성 폴백이든.
 * 2. **원문을 들어 옮긴다** — 주석·flow 표기·컬럼 정렬이 남고, 묶인 항목 위의 주석은 그 항목을 따라간다.
 * 3. **연속 선택은 바이트로 왕복한다**(wrap → core 역연산 → 원래 바이트). 비연속은 트리로 왕복한다:
 *    역연산의 `node.move` 가 주석을 출발지에 남기는 규칙(#52 (a))은 이 항목이 바꾸지 않는다.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { applyOps, type ArchDoc, type DocPatchOp, type NodeDef } from "@archflow/core";
import { applyOpsToSource, parseDocument } from "./document.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(resolvePath(here, "../../../fixtures/platform.arch.yaml"), "utf-8");

const data = (src: string): ArchDoc => parseDocument(src).data as ArchDoc;

/** io 와 core 가 같은 문서를 내는지 보고, io 결과와 core 역연산을 돌려준다. */
function both(src: string, op: DocPatchOp): { out: string; inverse: DocPatchOp[] } {
  const core = applyOps(data(src), [op]);
  const out = applyOpsToSource(src, [op]);
  expect(data(out)).toEqual(core.doc);
  return { out, inverse: core.inverse };
}

const wrap = (ids: string[], container: NodeDef = { id: "g" }): DocPatchOp => ({ op: "node.wrap", ids, container });

describe("node.wrap — 원문 이전", () => {
  it("#67 의 재현: 묶인 항목 위의 주석이 그 항목을 따라 그룹 안으로 간다", () => {
    const src = ["version: 1", "nodes:", "  - {id: x}", "  # a 설명", "  - {id: a}", "  - {id: b}", "  - {id: c}", ""].join("\n");
    const { out } = both(src, wrap(["a", "b"], { id: "g", label: "그룹" } as NodeDef));
    expect(out).toBe(
      [
        "version: 1",
        "nodes:",
        "  - {id: x}",
        "  - id: g",
        "    label: 그룹",
        "    children:",
        "      # a 설명",
        "      - {id: a}",
        "      - {id: b}",
        "  - {id: c}",
        "",
      ].join("\n"),
    );
  });

  it("연속 선택은 바이트로 왕복한다 — 사이의 빈 줄·주석·줄끝 주석까지", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - {id: x}",
      "",
      "  # ── 구역 ──",
      "",
      "  # a 설명",
      "  - {id: a, label: A}     # 줄끝",
      "",
      "  # b 설명",
      "  - id: b",
      "    label: B",
      "    # b 안쪽 꼬리",
      "  # c 설명",
      "  - {id: c}",
      "edges: []",
      "",
    ].join("\n");
    const { out, inverse } = both(src, wrap(["a", "b"]));
    expect(out).toContain("      - {id: a, label: A}     # 줄끝");
    expect(out).toContain("        # b 안쪽 꼬리");
    // c 의 설명은 c 의 것이다 — 얕게 들여쓴 주석은 앞 항목의 꼬리가 아니다.
    expect(out).toMatch(/ {2}# c 설명\n {2}- \{id: c\}/);
    expect(applyOpsToSource(out, inverse)).toBe(src);
  });

  it("런 맨 앞의 빈 줄은 컨테이너 바깥에 남는다 — `children:` 바로 아래가 빈 줄로 시작하지 않는다", () => {
    const src = ["version: 1", "nodes:", "  - {id: x}", "", "  # a", "  - {id: a}", ""].join("\n");
    const { out } = both(src, wrap(["a"]));
    expect(out).toContain("  - {id: x}\n\n  - id: g\n    children:\n      # a\n      - {id: a}\n");
  });

  it("ids 순서가 자식 순서다 — 문서 순서와 달라도 각 항목이 자기 주석을 데려간다", () => {
    const src = ["version: 1", "nodes:", "  # a 설명", "  - {id: a}", "  # b 설명", "  - {id: b}", ""].join("\n");
    const { out, inverse } = both(src, wrap(["b", "a"]));
    expect(out).toContain("    children:\n      # b 설명\n      - {id: b}\n      # a 설명\n      - {id: a}\n");
    expect(data(applyOpsToSource(out, inverse))).toEqual(data(src));
  });

  it("비연속 형제 — core 와 같은 문서이고 역연산은 트리로 돌아온다(#68)", () => {
    const src = ["version: 1", "nodes:", "  - {id: p}", "  - {id: q}", "  # r 설명", "  - {id: r}", "  - {id: s}", ""].join("\n");
    const { out, inverse } = both(src, wrap(["p", "r"]));
    expect(out).toContain("    children:\n      - {id: p}\n      # r 설명\n      - {id: r}\n");
    expect(data(applyOpsToSource(out, inverse)).nodes.map((n) => n.id)).toEqual(["p", "q", "r", "s"]);
  });

  it("중첩된 형제 — 컨테이너가 부모의 children 안에 같은 들여쓰기로 들어간다", () => {
    const src = ["version: 1", "nodes:", "  - id: P", "    children:", "      - {id: a}", "      - {id: b}", ""].join("\n");
    const { out, inverse } = both(src, wrap(["a", "b"]));
    expect(out).toContain("      - id: g\n        children:\n          - {id: a}\n          - {id: b}\n");
    expect(applyOpsToSource(out, inverse)).toBe(src);
  });

  it("파일 끝에 개행이 없어도 구조가 깨지지 않는다", () => {
    const src = ["version: 1", "nodes:", "  - {id: a}", "  - {id: b}"].join("\n");
    both(src, wrap(["a", "b"]));
  });
});

describe("node.wrap — 합성 폴백", () => {
  it("flow 시퀀스는 원문 이전이 안 되므로 기존 op 합성으로 간다 — 문서는 core 와 같다", () => {
    const src = ["version: 1", "nodes: [{id: a}, {id: b}, {id: c}]", ""].join("\n");
    const { out, inverse } = both(src, wrap(["a", "c"]));
    expect(out).not.toContain("-tmp");
    expect(data(applyOpsToSource(out, inverse))).toEqual(data(src));
  });
});

describe("node.wrap — core 와 같은 가드", () => {
  const src = ["version: 1", "nodes:", "  - {id: a}", "  - id: P", "    children:", "      - {id: b}", ""].join("\n");
  it.each([
    ["빈 목록", wrap([]), /Nothing to wrap/],
    ["중복", wrap(["a", "a"]), /duplicates/],
    ["없는 노드", wrap(["a", "zz"]), /No such node/],
    ["형제 아님", wrap(["a", "b"]), /siblings/],
    ["컨테이너 id 충돌", wrap(["a"], { id: "P" }), /container id already exists/],
  ] as const)("%s", (_name, op, msg) => {
    expect(() => applyOpsToSource(src, [op])).toThrow(msg);
  });

  it("별칭이 앵커 정의보다 앞에 놓이면 이유를 말하고 거부한다", () => {
    const anchored = ["version: 1", "nodes:", "  - {id: a, label: &L x}", "  - {id: b, label: *L}", ""].join("\n");
    expect(() => applyOpsToSource(anchored, [wrap(["b", "a"])])).toThrow(/Group: .*alias \*L/);
  });
});

describe("node.unwrap", () => {
  it("컨테이너를 자식들로 치환한다 — 컨테이너 위의 주석은 남고, 뒤따르는 컨테이너 키는 함께 사라진다", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  # 그룹 설명",
      "  - id: g",
      "    children:",
      "      - {id: a}     # 에이",
      "      # b 설명",
      "      - {id: b}",
      "    position: {x: 1, y: 2}",
      "  - {id: c}",
      "",
    ].join("\n");
    const { out } = both(src, { op: "node.unwrap", id: "g" });
    expect(out).toBe(
      ["version: 1", "nodes:", "  # 그룹 설명", "  - {id: a}     # 에이", "  # b 설명", "  - {id: b}", "  - {id: c}", ""].join("\n"),
    );
  });

  it("자식이 없는 컨테이너는 그냥 사라진다", () => {
    const src = ["version: 1", "nodes:", "  - {id: g, children: []}", "  - {id: c}", ""].join("\n");
    both(src, { op: "node.unwrap", id: "g" });
  });

  it("flow 컨테이너는 합성으로 간다", () => {
    const src = ["version: 1", "nodes:", "  - {id: g, children: [{id: a}, {id: b}]}", "  - {id: c}", ""].join("\n");
    both(src, { op: "node.unwrap", id: "g" });
  });

  it("사라지는 컨테이너에 별칭된 앵커가 있으면 거부한다(합성의 제거 가드)", () => {
    const src = [
      "version: 1",
      "nodes:",
      "  - id: g",
      "    label: &L 그룹",
      "    children:",
      "      - {id: a}",
      "  - {id: c, label: *L}",
      "",
    ].join("\n");
    expect(() => applyOpsToSource(src, [{ op: "node.unwrap", id: "g" }])).toThrow(/anchor &L/);
  });
});

describe("픽스처", () => {
  it("cloud 안의 형제를 묶고 core 역연산으로 되돌리면 원래 바이트다", () => {
    const d = data(fixture);
    const prod = d.nodes.find((n) => n.id === "cloud")!;
    const kids = prod.children!.map((c) => c.id);
    // 이웃한 둘 — 연속 선택이라 바이트 왕복이 계약이다.
    const { out, inverse } = both(fixture, wrap([kids[0]!, kids[1]!], { id: "g", label: "그룹" } as NodeDef));
    expect(applyOpsToSource(out, inverse)).toBe(fixture);
  });

  it("모든 부모의 모든 이웃 쌍에서 core 와 같고 바이트로 왕복한다", () => {
    const d = data(fixture);
    const walk = (nodes: NodeDef[]): string[][] => {
      const pairs: string[][] = [];
      for (let i = 0; i + 1 < nodes.length; i++) pairs.push([nodes[i]!.id, nodes[i + 1]!.id]);
      for (const n of nodes) if (n.children) pairs.push(...walk(n.children));
      return pairs;
    };
    const pairs = walk(d.nodes);
    expect(pairs.length).toBeGreaterThan(5);
    for (const ids of pairs) {
      const { out, inverse } = both(fixture, wrap(ids, { id: "zz-group" }));
      expect(applyOpsToSource(out, inverse), ids.join(",")).toBe(fixture);
    }
  });
});

describe("property: 임의의 형제·주석·표기에서 core 와 같다", () => {
  /** 항목 하나 — flow 한 줄 또는 block 두 줄, 위에 주석이 있을 수도 있다. */
  const item = (id: string, block: boolean, comment: boolean, blank: boolean): string[] => [
    ...(blank ? [""] : []),
    ...(comment ? [`  # ${id} 설명`] : []),
    ...(block ? [`  - id: ${id}`, `    label: L${id}`] : [`  - {id: ${id}}`]),
  ];

  it("부분집합·순서를 임의로 골라도 io = core, 역연산은 트리로 원본, 연속·문서순이면 바이트로 원본 (≥300 runs)", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ block: fc.boolean(), comment: fc.boolean(), blank: fc.boolean() }), { minLength: 1, maxLength: 7 }),
        fc.infiniteStream(fc.nat()),
        (shapes, rnd) => {
          const ids = shapes.map((_, i) => `n${i}`);
          const src = ["version: 1", "nodes:", ...shapes.flatMap((s, i) => item(ids[i]!, s.block, s.comment, s.blank)), ""].join("\n");
          const it = rnd[Symbol.iterator]();
          const pick = ids.filter(() => it.next().value! % 2 === 0);
          if (pick.length === 0) pick.push(ids[0]!);
          const order = [...pick].sort(() => (it.next().value! % 2 === 0 ? 1 : -1));
          const { out, inverse } = both(src, wrap(order));
          const back = applyOpsToSource(out, inverse);
          expect(data(back)).toEqual(data(src));
          const idx = order.map((id) => ids.indexOf(id));
          const contiguousInOrder = idx.every((v, k) => k === 0 || v === idx[k - 1]! + 1);
          if (contiguousInOrder) expect(back).toBe(src);
        },
      ),
      { numRuns: 300 },
    );
  });
});
