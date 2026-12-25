import { describe, it, expect } from "vitest";
import { validate } from "./validate.js";
import { resolve } from "./resolve.js";
import type { ArchDoc } from "./types.js";
import { AUTO_WIDTH_MAX } from "./text.js";

function build(input: unknown): ArchDoc {
  const { doc, diagnostics } = validate(input);
  const errs = diagnostics.filter((d) => d.severity === "error");
  if (errs.length) throw new Error("validate errors: " + JSON.stringify(errs));
  return doc!;
}

describe("resolve", () => {
  it("트리 인덱싱: parentId/depth/orderIndex/isContainer", () => {
    const m = resolve(build({
      version: 1,
      nodes: [{ id: "p", children: [{ id: "c1" }, { id: "c2" }] }, { id: "q" }],
    }));
    expect(m.rootIds).toEqual(["p", "q"]);
    expect(m.nodes.get("p")!.isContainer).toBe(true);
    expect(m.nodes.get("p")!.childIds).toEqual(["c1", "c2"]);
    expect(m.nodes.get("c2")!.parentId).toBe("p");
    expect(m.nodes.get("c2")!.depth).toBe(1);
    expect(m.nodes.get("c2")!.orderIndex).toBe(1);
    expect(m.nodes.get("q")!.isContainer).toBe(false);
  });

  it("EdgeId 파생 (R26) — 동일 pair 는 ~0 ~1", () => {
    const m = resolve(build({
      version: 1, nodes: [{ id: "a" }, { id: "b" }], edges: ["a -> b", "a -> b"],
    }));
    expect(m.edges.map((e) => e.id)).toEqual(["a->b~0", "a->b~1"]);
  });

  it("kinds: builtin default + 문서 kind 병합", () => {
    const m = resolve(build({
      version: 1, kinds: { http: { color: "#2563eb" } },
      nodes: [{ id: "a" }, { id: "b" }], edges: ["a -> b : http"],
    }));
    expect(m.kinds.get("default")!.arrowEnd).toBe("arrow");
    expect(m.kinds.get("http")!.color).toBe("#2563eb");
    expect(m.edges[0]!.style.color).toBe("#2563eb");
  });

  it("effectiveStyle: external variant → strokeDash dashed", () => {
    const m = resolve(build({ version: 1, nodes: [{ id: "u", variant: "external" }] }));
    expect(m.nodes.get("u")!.effectiveStyle.strokeDash).toBe("dashed");
  });

  it("variant extends 병합 (문서 variant extends builtin)", () => {
    const m = resolve(build({
      version: 1,
      variants: { ec2: { extends: "container", stroke: "#f59e0b" } },
      nodes: [{ id: "box", variant: "ec2", children: [{ id: "x" }] }],
    }));
    const s = m.nodes.get("box")!.effectiveStyle;
    expect(s.stroke).toBe("#f59e0b"); // own override
    expect(s.headerFill).toBe("#eef2ff"); // container 상속
  });

  it("docHash 안정성: 동일 입력 → 동일 해시", () => {
    const doc = build({ version: 1, nodes: [{ id: "a" }] });
    expect(resolve(doc).docHash).toBe(resolve(structuredClone(doc)).docHash);
  });
});

/**
 * `ResolvedEdge.routing` — **문서에 적힌** 오버라이드를 그대로 실어 준다(백로그 #15).
 *
 * `style.routing` 은 kind 기본값에 그것을 덮은 **실효 값**이라 언제나 채워져 있다. 그래서 그것만으로는
 * "문서가 이 필드를 적었는가" 를 되짚을 수 없고, 인스펙터가 `기본값으로`(= 필드 삭제) 칸을 제공할 수
 * 없었다. 두 값의 구분이 이 필드의 존재 이유다.
 */
describe("ResolvedEdge.routing — 문서 값과 실효 값의 구분 (#15)", () => {
  const edgeOf = (doc: unknown) => resolve(validate(doc).doc!).edges[0]!;

  it("문서가 적으면 그 값이 올라온다 — 그리고 실효 값도 같아진다", () => {
    const e = edgeOf({
      version: 1,
      kinds: { k: { routing: "orthogonal" } },
      nodes: [{ id: "a" }, { id: "b" }],
      edges: [{ from: "a", to: "b", kind: "k", routing: "bezier" }],
    });
    expect(e.routing).toBe("bezier");
    expect(e.style.routing).toBe("bezier");
  });

  it("문서가 안 적으면 `undefined` 다 — 실효 값은 kind 것으로 채워진다", () => {
    const e = edgeOf({
      version: 1,
      kinds: { k: { routing: "straight" } },
      nodes: [{ id: "a" }, { id: "b" }],
      edges: [{ from: "a", to: "b", kind: "k" }],
    });
    expect(e.routing).toBeUndefined();
    expect(e.style.routing).toBe("straight"); // 여기만 보면 "문서가 straight 를 적었다" 와 구분되지 않는다
  });

  it("kind 도 안 적으면 전역 기본값이 실효 값이 되고 문서 값은 여전히 부재다", () => {
    const e = edgeOf({ version: 1, nodes: [{ id: "a" }, { id: "b" }], edges: ["a -> b"] });
    expect(e.routing).toBeUndefined();
    expect(e.style.routing).toBe("orthogonal");
  });
});

describe("resolve — 라벨 자동 폭", () => {
  const widthOf = (doc: unknown, id: string) => resolve(build(doc)).nodes.get(id)!.effectiveStyle.defaultSize;

  it("S1: 짧은 라벨은 기본 폭 160 을 유지한다", () => {
    expect(widthOf({ version: 1, nodes: [{ id: "a", label: "API" }] }, "a").w).toBe(160);
  });

  it("S2: 긴 라벨은 160 보다 큰 8의 배수로 넓어지고 높이는 그대로다", () => {
    const s = widthOf({ version: 1, nodes: [{ id: "b", label: "Amazon Bedrock Runtime" }] }, "b");
    expect(s.w).toBeGreaterThan(160);
    expect(s.w % 8).toBe(0);
    expect(s.w).toBeLessThanOrEqual(AUTO_WIDTH_MAX);
    expect(s.h).toBe(84);
  });

  it("S3: 아주 긴 라벨은 상한 320 에서 멈춘다", () => {
    expect(widthOf({ version: 1, nodes: [{ id: "c", label: "x".repeat(80) }] }, "c").w).toBe(320);
  });

  it("S4: 명시 size 가 있으면 건드리지 않는다", () => {
    const m = resolve(build({
      version: 1,
      nodes: [{ id: "d", label: "아주 아주 아주 아주 긴 라벨입니다 정말로", size: { w: 120, h: 60 } }],
    }));
    expect(m.nodes.get("d")!.def.size).toEqual({ w: 120, h: 60 });
    expect(m.nodes.get("d")!.effectiveStyle.defaultSize.w).toBe(160);
  });

  it("사람이 배치한(position 있는) 노드는 넓히지 않는다 — 고정 좌표의 이웃을 덮지 않게", () => {
    const doc = {
      version: 1,
      nodes: [
        { id: "a", label: "Payment Authorization Service", position: { x: 0, y: 0 } },
        { id: "b", label: "Payment Authorization Service" },
      ],
    };
    expect(widthOf(doc, "a").w).toBe(160);
    expect(widthOf(doc, "b").w).toBeGreaterThan(160);
  });

  it("S5: variant 기본 폭이 더 크면 줄이지 않는다", () => {
    const s = widthOf({
      version: 1,
      variants: { wide: { defaultSize: { w: 240, h: 84 } } },
      nodes: [{ id: "e", label: "짧음", variant: "wide" }],
    }, "e");
    expect(s.w).toBe(240);
  });

  it("variant 기본 폭이 상한보다 크면 그 값이 상한이다", () => {
    const s = widthOf({
      version: 1,
      variants: { huge: { defaultSize: { w: 400, h: 84 } } },
      nodes: [{ id: "f", label: "x".repeat(80), variant: "huge" }],
    }, "f");
    expect(s.w).toBe(400);
  });

  it("sublabel 이 더 길면 sublabel 기준으로 넓힌다", () => {
    const s = widthOf({ version: 1, nodes: [{ id: "g", label: "A", sublabel: "y".repeat(40) }] }, "g");
    expect(s.w).toBeGreaterThan(160);
  });

  it("한 노드의 폭이 같은 variant 의 다른 노드로 새지 않는다", () => {
    const m = resolve(build({
      version: 1,
      nodes: [{ id: "long", label: "x".repeat(80) }, { id: "short", label: "S" }],
    }));
    expect(m.nodes.get("long")!.effectiveStyle.defaultSize.w).toBe(320);
    expect(m.nodes.get("short")!.effectiveStyle.defaultSize.w).toBe(160);
  });

  it("collapsed 컨테이너 카드도 같은 규칙을 쓰고, 펼친 컨테이너는 건드리지 않는다", () => {
    const m = resolve(build({
      version: 1,
      nodes: [
        { id: "c1", label: "x".repeat(80), collapsed: true, children: [{ id: "k" }] },
        { id: "c2", label: "x".repeat(80), children: [{ id: "k2" }] },
      ],
    }));
    expect(m.nodes.get("c1")!.effectiveStyle.defaultSize.w).toBe(320);
    expect(m.nodes.get("c2")!.effectiveStyle.defaultSize.w).toBe(160);
  });
});
