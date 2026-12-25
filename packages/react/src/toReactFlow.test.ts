import { describe, it, expect } from "vitest";
import { toReactFlow, zIndexFor } from "./toReactFlow.js";
import { makeNode, makeEdge, makeScene, KIND_STYLE } from "./testFixtures.js";

describe("toReactFlow — 노드 매핑", () => {
  it("노드/엣지 개수를 보존한다", () => {
    const scene = makeScene(
      [makeNode({ id: "a" }), makeNode({ id: "b" })],
      [makeEdge({ id: "a->b~0", from: "a", to: "b" })],
    );
    const { nodes, edges } = toReactFlow(scene);
    expect(nodes).toHaveLength(2);
    expect(edges).toHaveLength(1);
  });

  it("rect.x/y → position, rect.w/h → style(width/height)", () => {
    const scene = makeScene([makeNode({ id: "a", rect: { x: 12, y: 34, w: 160, h: 84 } })]);
    const { nodes } = toReactFlow(scene);
    const n = nodes[0]!;
    expect(n.position).toEqual({ x: 12, y: 34 });
    expect(n.style).toEqual({ width: 160, height: 84 });
    // RF 에 명시 치수를 직접 준다 → ResizeObserver 측정을 기다리지 않고 엣지가 마운트됨
    // (백그라운드/헤드리스 탭 렌더링 회귀 가드).
    expect(n.width).toBe(160);
    expect(n.height).toBe(84);
    expect(n.measured).toEqual({ width: 160, height: 84 });
  });

  it("isContainer → type:'container', 그 외 → type:'leaf'", () => {
    const scene = makeScene([
      makeNode({ id: "leaf1", isContainer: false }),
      makeNode({ id: "cont1", isContainer: true }),
    ]);
    const { nodes } = toReactFlow(scene);
    const leaf = nodes.find((n) => n.id === "leaf1")!;
    const cont = nodes.find((n) => n.id === "cont1")!;
    expect(leaf.type).toBe("leaf");
    expect(cont.type).toBe("container");
  });

  it("hidden scene node → RF node hidden:true", () => {
    const scene = makeScene([
      makeNode({ id: "visible", hidden: false }),
      makeNode({ id: "gone", hidden: true }),
    ]);
    const { nodes } = toReactFlow(scene);
    expect(nodes.find((n) => n.id === "visible")!.hidden).toBe(false);
    expect(nodes.find((n) => n.id === "gone")!.hidden).toBe(true);
  });

  it("data 는 SceneNode 필드(label/sublabel/collapsed/dimmed/highlighted/icon/endpoint/header/style)를 옮긴다", () => {
    const scene = makeScene([
      makeNode({
        id: "svc",
        label: "Service",
        sublabel: "sub",
        endpoint: ":8080",
        icon: "aws/rds",
        collapsed: false,
        dimmed: true,
        highlighted: true,
        isContainer: true,
        header: { show: true, place: "inside", align: "start" },
      }),
    ]);
    const { nodes } = toReactFlow(scene);
    const n = nodes[0]!;
    expect(n.data.label).toBe("Service");
    expect(n.data.sublabel).toBe("sub");
    expect(n.data.endpoint).toBe(":8080");
    expect(n.data.icon).toBe("aws/rds");
    expect(n.data.dimmed).toBe(true);
    expect(n.data.highlighted).toBe(true);
    expect(n.data.header).toEqual({ show: true, place: "inside", align: "start" });
    expect(n.data.style).toEqual(scene.nodes[0]!.style);
  });

  it("zIndexFor: 컨테이너는 depth, 리프는 1000+depth (컨테이너가 항상 리프보다 아래)", () => {
    expect(zIndexFor(true, 0)).toBe(0);
    expect(zIndexFor(true, 3)).toBe(3);
    expect(zIndexFor(false, 0)).toBe(1000);
    expect(zIndexFor(false, 3)).toBe(1003);
    expect(zIndexFor(true, 50)).toBeLessThan(zIndexFor(false, 0));
  });

  it("depth 는 parentId 체인으로 계산되어 zIndex 에 반영된다", () => {
    const scene = makeScene([
      makeNode({ id: "root", parentId: null, isContainer: true }),
      makeNode({ id: "mid", parentId: "root", isContainer: true }),
      makeNode({ id: "leaf", parentId: "mid", isContainer: false }),
    ]);
    const { nodes } = toReactFlow(scene);
    const root = nodes.find((n) => n.id === "root")!;
    const mid = nodes.find((n) => n.id === "mid")!;
    const leaf = nodes.find((n) => n.id === "leaf")!;
    expect(root.zIndex).toBe(0);
    expect(mid.zIndex).toBe(1);
    expect(leaf.zIndex).toBe(1002); // depth 2 + 1000
    expect(mid.zIndex!).toBeLessThan(leaf.zIndex!);
  });

  it("childCount: SceneNode 의 값을 그대로 옮긴다(자식이 Scene 에 없어도 — 문서에서 접은 컨테이너)", () => {
    const scene = makeScene([
      makeNode({ id: "cont", isContainer: true, collapsed: true, childCount: 2 }),
      makeNode({ id: "leafNoChildren", isContainer: false }),
    ]);
    const { nodes } = toReactFlow(scene);
    const cont = nodes.find((n) => n.id === "cont")!;
    const leaf = nodes.find((n) => n.id === "leafNoChildren")!;
    expect(cont.data.childCount).toBe(2);
    expect(leaf.data.childCount).toBeUndefined();
  });

  it("자식 없는 컨테이너는 childCount 를 생략한다", () => {
    const scene = makeScene([makeNode({ id: "emptyCont", isContainer: true })]);
    const { nodes } = toReactFlow(scene);
    expect(nodes[0]!.data.childCount).toBeUndefined();
  });
});

describe("toReactFlow — 엣지 매핑", () => {
  it("source/target/type/hidden 매핑 + svgPath 재계산 없이 그대로 전달", () => {
    const scene = makeScene(
      [makeNode({ id: "a" }), makeNode({ id: "b" })],
      [
        makeEdge({
          id: "a->b~0",
          from: "a",
          to: "b",
          svgPath: "M 50 30 C 100 30, 100 30, 150 30",
          hidden: true,
        }),
      ],
    );
    const { edges } = toReactFlow(scene);
    const e = edges[0]!;
    expect(e.id).toBe("a->b~0");
    expect(e.source).toBe("a");
    expect(e.target).toBe("b");
    expect(e.type).toBe("floating");
    expect(e.hidden).toBe(true);
    // 문자 그대로 동일 — 어떤 재계산/파싱도 거치지 않는다(R29).
    expect(e.data!.svgPath).toBe("M 50 30 C 100 30, 100 30, 150 30");
  });

  it("edge data 는 points/style(Required<KindDef>)/label/sides/mergedCount/dimmed/highlighted 를 옮긴다", () => {
    const scene = makeScene(
      [makeNode({ id: "a" }), makeNode({ id: "b" })],
      [
        makeEdge({
          id: "e1",
          from: "a",
          to: "b",
          label: "calls",
          mergedCount: 3,
          dimmed: true,
          highlighted: true,
          sourceSide: "bottom",
          targetSide: "top",
        }),
      ],
    );
    const { edges } = toReactFlow(scene);
    const e = edges[0]!;
    expect(e.data!.style).toEqual(KIND_STYLE);
    expect(e.data!.label).toBe("calls");
    expect(e.data!.mergedCount).toBe(3);
    expect(e.data!.dimmed).toBe(true);
    expect(e.data!.highlighted).toBe(true);
    expect(e.data!.sourceSide).toBe("bottom");
    expect(e.data!.targetSide).toBe("top");
    expect(e.data!.points).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 10 },
    ]);
  });
});
