import { describe, it, expect } from "vitest";
import { moveSubtreeDelta } from "./moveSubtreeDelta.js";
import { makeNode, makeScene } from "./testFixtures.js";

describe("moveSubtreeDelta", () => {
  it("루트 + 모든 자손의 좌표를 delta 만큼 이동한다(손자 포함)", () => {
    const scene = makeScene([
      makeNode({ id: "root", parentId: null, rect: { x: 0, y: 0, w: 300, h: 300 } }),
      makeNode({ id: "child1", parentId: "root", rect: { x: 10, y: 10, w: 100, h: 50 } }),
      makeNode({ id: "child2", parentId: "root", rect: { x: 10, y: 100, w: 100, h: 50 } }),
      makeNode({ id: "grandchild", parentId: "child1", rect: { x: 20, y: 20, w: 40, h: 20 } }),
      makeNode({ id: "unrelated", parentId: null, rect: { x: 500, y: 500, w: 50, h: 50 } }),
    ]);

    const delta = moveSubtreeDelta(scene, "root", 15, -5);

    expect(delta.get("root")).toEqual({ x: 15, y: -5 });
    expect(delta.get("child1")).toEqual({ x: 25, y: 5 });
    expect(delta.get("child2")).toEqual({ x: 25, y: 95 });
    expect(delta.get("grandchild")).toEqual({ x: 35, y: 15 });
    // 서브트리 밖 노드는 결과에 없어야 한다.
    expect(delta.has("unrelated")).toBe(false);
    expect(delta.size).toBe(4);
  });

  it("리프(자식 없는 노드)를 드래그하면 자기 자신만 이동한다", () => {
    const scene = makeScene([
      makeNode({ id: "solo", rect: { x: 5, y: 5, w: 100, h: 50 } }),
      makeNode({ id: "other", rect: { x: 200, y: 200, w: 100, h: 50 } }),
    ]);
    const delta = moveSubtreeDelta(scene, "solo", 3, 4);
    expect(delta.size).toBe(1);
    expect(delta.get("solo")).toEqual({ x: 8, y: 9 });
  });

  it("존재하지 않는 rootId 는 빈 Map 을 반환한다", () => {
    const scene = makeScene([makeNode({ id: "a" })]);
    const delta = moveSubtreeDelta(scene, "does-not-exist", 10, 10);
    expect(delta.size).toBe(0);
  });

  it("dx=0, dy=0 이면 원래 좌표와 동일한 값을 낸다(항등 이동)", () => {
    const scene = makeScene([
      makeNode({ id: "root", rect: { x: 7, y: 9, w: 10, h: 10 } }),
      makeNode({ id: "child", parentId: "root", rect: { x: 1, y: 2, w: 5, h: 5 } }),
    ]);
    const delta = moveSubtreeDelta(scene, "root", 0, 0);
    expect(delta.get("root")).toEqual({ x: 7, y: 9 });
    expect(delta.get("child")).toEqual({ x: 1, y: 2 });
  });
});
