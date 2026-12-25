import { describe, it, expect } from "vitest";
import { toReactFlow, zIndexFor } from "./toReactFlow.js";
import { makeNode, makeEdge, makeScene, KIND_STYLE } from "./testFixtures.js";

describe("toReactFlow: node mapping", () => {
  it("preserves the node and edge counts", () => {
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
    // Gives RF explicit dimensions → edges mount without waiting for ResizeObserver measurement
    // (regression guard for rendering in background and headless tabs).
    expect(n.width).toBe(160);
    expect(n.height).toBe(84);
    expect(n.measured).toEqual({ width: 160, height: 84 });
  });

  it("isContainer → type:'container', otherwise → type:'leaf'", () => {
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

  it("data carries SceneNode fields (label/sublabel/collapsed/dimmed/highlighted/icon/endpoint/header/style)", () => {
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

  it("zIndexFor: containers get depth, leaves 1000+depth (containers are always below leaves)", () => {
    expect(zIndexFor(true, 0)).toBe(0);
    expect(zIndexFor(true, 3)).toBe(3);
    expect(zIndexFor(false, 0)).toBe(1000);
    expect(zIndexFor(false, 3)).toBe(1003);
    expect(zIndexFor(true, 50)).toBeLessThan(zIndexFor(false, 0));
  });

  it("depth is computed from the parentId chain and reflected in zIndex", () => {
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

  it("childCount: carries the SceneNode value (even if children are not in the Scene: collapsed)", () => {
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

  it("a container with no children omits childCount", () => {
    const scene = makeScene([makeNode({ id: "emptyCont", isContainer: true })]);
    const { nodes } = toReactFlow(scene);
    expect(nodes[0]!.data.childCount).toBeUndefined();
  });
});

describe("toReactFlow: edge mapping", () => {
  it("maps source/target/type/hidden and passes svgPath through without recomputing", () => {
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
    // Literally identical: it goes through no recomputation or parsing (R29).
    expect(e.data!.svgPath).toBe("M 50 30 C 100 30, 100 30, 150 30");
  });

  it("edge data carries points/style(Required<KindDef>)/label/sides/mergedCount/dimmed/highlighted", () => {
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

  it("edge data copies `flows`, and a change of `flows` alone reaches it", () => {
    const nodes = [makeNode({ id: "a" }), makeNode({ id: "b" })];
    const edge = { id: "e1", from: "a", to: "b" };
    const still = toReactFlow(makeScene(nodes, [makeEdge(edge)])).edges[0]!;
    const flowing = toReactFlow(makeScene(nodes, [makeEdge({ ...edge, flows: true })])).edges[0]!;
    expect(still.data!.flows).toBe(false);
    expect(flowing.data!.flows).toBe(true);
    // FloatingEdge is memoised on its props, so the data object itself has to be a new one.
    expect(flowing.data).not.toBe(still.data);
  });
});
