import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { applyOps } from "./patch.js";
import type { ArchDoc, DocPatchOp } from "./types.js";

function base(): ArchDoc {
  return {
    version: 1,
    nodes: [
      { id: "a", children: [{ id: "a1" }, { id: "a2" }] },
      { id: "b" },
      { id: "c" },
    ],
    edges: [
      { from: "a1", to: "b" },
      { from: "a1", to: "b" },
      { from: "b", to: "c", kind: "x" },
    ],
    views: [{ id: "v1", collapse: ["a"] }, { id: "v2" }],
  };
}

/** op 적용 후 inverse 적용 → 원본과 동일해야 한다 (R35 항등 불변식). */
function identity(op: DocPatchOp) {
  const doc = base();
  const out = applyOps(doc, [op]);
  const back = applyOps(out.doc, out.inverse);
  expect(back.doc).toEqual(doc);
  return out;
}

describe("applyOps — inverse 항등 (13 op)", () => {
  it("node.add", () => identity({ op: "node.add", parentId: "a", index: 1, node: { id: "a3" } }));
  it("node.remove", () => identity({ op: "node.remove", id: "a2" }));
  it("node.move", () => identity({ op: "node.move", id: "a1", parentId: null, index: 0 }));
  it("node.set", () => identity({ op: "node.set", id: "b", field: "label", value: "B!" }));
  it("node.rename (엣지 참조 rewrite)", () => {
    const out = identity({ op: "node.rename", id: "a1", newId: "a1x" });
    expect(out.doc.edges!.filter((e) => e.from === "a1x")).toHaveLength(2);
  });
  it("node.wrap (형제 연속)", () => {
    const out = identity({ op: "node.wrap", ids: ["b", "c"], container: { id: "g" } });
    const g = out.doc.nodes.find((n) => n.id === "g")!;
    expect(g.children!.map((c) => c.id)).toEqual(["b", "c"]);
  });
  it("node.unwrap", () => {
    const out = identity({ op: "node.unwrap", id: "a" });
    expect(out.doc.nodes.map((n) => n.id)).toEqual(["a1", "a2", "b", "c"]);
  });
  it("edge.add", () => identity({ op: "edge.add", edge: { from: "a2", to: "c" }, index: 1 }));
  it("edge.remove", () => identity({ op: "edge.remove", id: "a1->b~1" }));
  it("edge.set", () => identity({ op: "edge.set", id: "b->c~0", field: "label", value: "hi" }));
  it("edge.reverse (평행 엣지 서수 재배치 + 부착변 존재 여부까지 교환)", () => {
    const out = identity({ op: "edge.reverse", id: "a1->b~0" });
    // 둘째 a1->b 가 서수 0 을 물려받고, 반전된 것은 b->a1~0 이 된다(#54 서수 함정).
    expect(out.inverse).toEqual([{ op: "edge.reverse", id: "b->a1~0" }]);
    expect(out.doc.edges![0]).toEqual({ from: "b", to: "a1" });
  });
  it("view.upsert (신규)", () => identity({ op: "view.upsert", view: { id: "v3", others: "hide" } }));
  it("view.upsert (기존 교체)", () => identity({ op: "view.upsert", view: { id: "v1", collapse: ["b"] } }));
  it("view.remove (마지막)", () => identity({ op: "view.remove", id: "v2" }));
});

describe("applyOps — node.rename 뷰 참조도 rewrite", () => {
  it("collapse 참조 변경", () => {
    const out = applyOps(base(), [{ op: "node.rename", id: "a", newId: "aa" }]);
    expect(out.doc.views![0]!.collapse).toEqual(["aa"]);
  });
});

describe("applyOps — 항등 property (node.set, ≥1000 runs)", () => {
  it("임의 필드/값 set 후 inverse 는 원복", () => {
    fc.assert(
      fc.property(
        fc.constantFrom<"label" | "sublabel" | "icon" | "endpoint">("label", "sublabel", "icon", "endpoint"),
        fc.oneof(fc.string(), fc.constant(undefined)),
        fc.constantFrom("a", "b", "c", "a1", "a2"),
        (field, value, id) => {
          const doc = base();
          const out = applyOps(doc, [{ op: "node.set", id, field, value }]);
          const back = applyOps(out.doc, out.inverse);
          expect(back.doc).toEqual(doc);
        },
      ),
      { numRuns: 1000 },
    );
  });
});

/**
 * `edge.add` 의 역연산은 **삽입된 항목의 실효 위치**로 만들어야 한다(백로그 #11 조사에서 실측).
 * 예전에는 `op.index` 를 그대로 써서 `splice` 가 클램프하는 정의역에서 `ids[at]` 이 `undefined` 가
 * 되고, 역연산이 `{op:"edge.remove", id: undefined}` 가 되어 **undo 가 영구히 실패했다**.
 * studio 는 실패한 undo 엔트리를 스택에 되돌리므로 `Mod+Z` 가 계속 막힌다.
 */
describe("applyOps — edge.add 의 역연산 (#11)", () => {
  const add = (index: number | undefined) =>
    applyOps(base(), [{ op: "edge.add", edge: { from: "b", to: "c" }, index }]);

  it("범위 안·끝·초과 전부 역연산이 원복한다", () => {
    // `99`(초과)가 이 가드의 핵심이다 — `splice` 가 끝으로 클램프하므로 `ids[op.index]` 는 없다.
    for (const index of [undefined, 0, 1, 3, 4, 99]) {
      const doc = base();
      const out = applyOps(doc, [{ op: "edge.add", edge: { from: "b", to: "c" }, index }]);
      expect(out.inverse[0]).toMatchObject({ op: "edge.remove" });
      expect((out.inverse[0] as { id?: string }).id, `index ${index}`).toBeDefined();
      const back = applyOps(out.doc, out.inverse);
      expect(back.doc, `index ${index}`).toEqual(doc);
    }
  });

  it("역연산이 지우는 것은 방금 넣은 그 엣지다 — 같은 쌍이 이미 있어도", () => {
    // `a1 -> b` 가 이미 둘 있어 파생 id 가 `~0`·`~1` 이다. 0 번에 넣으면 서수가 밀린다.
    const doc = base();
    const out = applyOps(doc, [{ op: "edge.add", edge: { from: "a1", to: "b", kind: "x" }, index: 0 }]);
    expect(applyOps(out.doc, out.inverse).doc).toEqual(doc);
  });

  it("index 초과에서도 forward 결과는 끝에 붙는다", () => {
    expect(add(99).doc.edges).toHaveLength(4);
    expect(add(99).doc.edges![3]).toEqual({ from: "b", to: "c" });
  });
});

/**
 * 삽입 `index` 의 정의역 — 0 이상의 정수 또는 생략(백로그 #11). 03-ux §1.3 이 "생산자 규율" 로
 * 적어 둔 계약을 **강제**로 바꿨다: 음수는 core 가 `splice(-1)` 로 뒤에서 세고 io 는 끝에 붙여
 * 진단 0건으로 doc↔source 가 어긋났고, 소수는 io 가 생 TypeError 를 던졌다.
 */
describe("applyOps — 삽입 index 정의역 (#11)", () => {
  const bad = [-1, -2, -99, 0.5, 1.5, NaN, Infinity, -Infinity];

  it("node.add 는 음수·소수를 거부한다", () => {
    for (const index of bad) {
      expect(() => applyOps(base(), [{ op: "node.add", parentId: "a", node: { id: "x" }, index }]),
        String(index)).toThrow(/integer of 0 or more/);
    }
  });

  it("node.move·edge.add 도 같다", () => {
    for (const index of bad) {
      expect(() => applyOps(base(), [{ op: "node.move", id: "a1", parentId: null, index }])).toThrow(/integer of 0 or more/);
      expect(() => applyOps(base(), [{ op: "edge.add", edge: { from: "b", to: "c" }, index }])).toThrow(/integer of 0 or more/);
    }
  });

  it("거부는 doc 을 건드리지 않는다 — applyOps 는 입력을 복제해 쓴다", () => {
    const doc = base();
    const snapshot = JSON.stringify(doc);
    expect(() => applyOps(doc, [{ op: "node.add", parentId: "a", node: { id: "x" }, index: -1 }])).toThrow();
    expect(JSON.stringify(doc)).toBe(snapshot);
  });

  it("합법 정의역은 그대로 통과한다", () => {
    for (const index of [undefined, 0, 1, 2, 99]) {
      expect(() => applyOps(base(), [{ op: "node.add", parentId: "a", node: { id: "x" }, index }])).not.toThrow();
    }
  });
});

describe("reverseEdgeDef — 대합(두 번 = 원래)", () => {
  it("fromSide 만 있으면 toSide 로 옮겨 간다 — auto 를 새로 만들지 않는다", async () => {
    const { reverseEdgeDef } = await import("./patch.js");
    const e = { from: "a", to: "b", fromSide: "top" as const, waypoints: [{ x: 1, y: 1 }, { x: 2, y: 2 }] };
    reverseEdgeDef(e);
    expect(e).toEqual({ from: "b", to: "a", toSide: "top", waypoints: [{ x: 2, y: 2 }, { x: 1, y: 1 }] });
  });
  it("property: 두 번 반전하면 원래 정의", async () => {
    const { reverseEdgeDef } = await import("./patch.js");
    const side = fc.option(fc.constantFrom("auto", "top", "right", "bottom", "left" as const), { nil: undefined });
    fc.assert(
      fc.property(side, side, fc.option(fc.array(fc.record({ x: fc.integer(), y: fc.integer() })), { nil: undefined }), (fs, ts, wp) => {
        const e: Record<string, unknown> = { from: "a", to: "b" };
        if (fs !== undefined) e.fromSide = fs;
        if (ts !== undefined) e.toSide = ts;
        if (wp !== undefined) e.waypoints = wp;
        const orig = structuredClone(e);
        reverseEdgeDef(e as never);
        reverseEdgeDef(e as never);
        expect(e).toEqual(orig);
      }),
    );
  });
});

describe("node.wrap — 비연속 형제·ids 순서의 역연산 (#68)", () => {
  const flat = (ids: string[]): ArchDoc => ({ version: 1, nodes: ids.map((id) => ({ id })) });
  const order = (d: ArchDoc) => d.nodes.map((n) => n.id);

  it("[p,q,r,s] 에서 p·r 을 감쌌다 되돌리면 [p,q,r,s] 다 — 예전엔 [p,r,q,s]", () => {
    const doc = flat(["p", "q", "r", "s"]);
    const out = applyOps(doc, [{ op: "node.wrap", ids: ["p", "r"], container: { id: "g" } }]);
    expect(order(out.doc)).toEqual(["g", "q", "s"]);
    expect(out.doc.nodes[0]!.children!.map((c) => c.id)).toEqual(["p", "r"]);
    expect(applyOps(out.doc, out.inverse).doc).toEqual(doc);
  });

  it("ids 를 문서 순서와 거꾸로 줘도 컨테이너 안은 ids 순서이고, 되돌리면 문서 순서다", () => {
    const doc = flat(["a", "b", "c"]);
    const out = applyOps(doc, [{ op: "node.wrap", ids: ["c", "a"], container: { id: "g" } }]);
    expect(out.doc.nodes[0]!.children!.map((c) => c.id)).toEqual(["c", "a"]);
    expect(applyOps(out.doc, out.inverse).doc).toEqual(doc);
  });

  it("연속이고 문서 순서면 역연산은 unwrap 하나뿐이다", () => {
    const out = applyOps(flat(["a", "b", "c"]), [{ op: "node.wrap", ids: ["b", "c"], container: { id: "g" } }]);
    expect(out.inverse).toEqual([{ op: "node.unwrap", id: "g" }]);
  });

  it("중복 id 는 거부한다 — 같은 노드가 두 번 복제된다", () => {
    expect(() => applyOps(flat(["a", "b"]), [{ op: "node.wrap", ids: ["a", "a"], container: { id: "g" } }])).toThrow(
      /duplicates/,
    );
  });

  it("중첩된 형제에서도 같다 — 부모 아래의 순서가 돌아온다", () => {
    const doc: ArchDoc = { version: 1, nodes: [{ id: "x" }, { id: "P", children: flat(["p", "q", "r", "s"]).nodes }] };
    const out = applyOps(doc, [{ op: "node.wrap", ids: ["s", "q"], container: { id: "g" } }]);
    expect(applyOps(out.doc, out.inverse).doc).toEqual(doc);
  });

  it("property: 임의의 형제 부분집합을 임의 순서로 감싸고 되돌리면 원본이다 (≥1000 runs)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 9 }).chain((n) =>
          fc.tuple(
            fc.constant(n),
            fc.shuffledSubarray(
              Array.from({ length: n }, (_, i) => `n${i}`),
              { minLength: 1 },
            ),
          ),
        ),
        ([n, ids]) => {
          const doc = flat(Array.from({ length: n }, (_, i) => `n${i}`));
          const out = applyOps(doc, [{ op: "node.wrap", ids, container: { id: "g" } }]);
          expect(out.doc.nodes.find((x) => x.id === "g")!.children!.map((c) => c.id)).toEqual(ids);
          expect(applyOps(out.doc, out.inverse).doc).toEqual(doc);
          // 이동 수는 많아야 감싼 노드 수다.
          expect(out.inverse.length - 1).toBeLessThanOrEqual(ids.length);
        },
      ),
      { numRuns: 1000 },
    );
  });
});
