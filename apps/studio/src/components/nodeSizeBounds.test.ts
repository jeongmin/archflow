/**
 * 크기 하한 회귀 가드.
 *
 * 이 값들이 **두 입력 경로**(인스펙터 w·h 입력, 리사이즈 핸들 드래그)에 공유된다 — 갈라지면 한쪽으로
 * 들어온 값이 다른 쪽의 규칙을 우회한다. size 에는 진단이 없어 UI 가 유일한 방어선이라 특히 중요하다.
 */
import { describe, expect, it } from "vitest";
import type { SceneNode } from "@archflow/core";
import { MIN_SIDE, childBoundsOf, clampSize, minSizeOf } from "./nodeSizeBounds.js";

function node(over: Partial<SceneNode> & Pick<SceneNode, "id">): SceneNode {
  return {
    parentId: null,
    rect: { x: 0, y: 0, w: 100, h: 100 },
    isContainer: false,
    collapsed: false,
    style: {} as SceneNode["style"],
    label: over.id,
    dimmed: false,
    hidden: false,
    highlighted: false,
    ...over,
  };
}

describe("childBoundsOf", () => {
  const box = node({ id: "box", isContainer: true, rect: { x: 100, y: 200, w: 500, h: 300 } });

  it("직계 자식이 차지하는 크기를 컨테이너 원점 기준으로 낸다", () => {
    const kids = [
      node({ id: "a", parentId: "box", rect: { x: 120, y: 220, w: 160, h: 84 } }),
      node({ id: "b", parentId: "box", rect: { x: 300, y: 220, w: 160, h: 84 } }),
    ];
    // 오른쪽 끝 = 300+160-100 = 360, 아래 끝 = 220+84-200 = 104
    expect(childBoundsOf([box, ...kids], "box", box)).toEqual({ w: 360, h: 104 });
  });

  it("손자는 세지 않는다 — 직계 자식만(손자는 자식 안에 있다)", () => {
    const kids = [
      node({ id: "a", parentId: "box", rect: { x: 120, y: 220, w: 160, h: 84 } }),
      node({ id: "deep", parentId: "a", rect: { x: 130, y: 230, w: 4000, h: 4000 } }),
    ];
    expect(childBoundsOf([box, ...kids], "box", box)).toEqual({ w: 180, h: 104 });
  });

  it("리프·접힘·자식 없음은 하한이 없다", () => {
    const leaf = node({ id: "leaf" });
    expect(childBoundsOf([leaf], "leaf", leaf)).toBeUndefined();
    // 접힌 컨테이너: 자식 rect 는 펼쳤을 때 좌표고 컨테이너 rect 는 축소 카드라 좌표계가 어긋난다
    const shut = node({ id: "shut", isContainer: true, collapsed: true });
    expect(childBoundsOf([shut, node({ id: "k", parentId: "shut" })], "shut", shut)).toBeUndefined();
    expect(childBoundsOf([box], "box", box)).toBeUndefined();
  });

  it("소수 rect 는 올림한다 — 하한이 자식보다 작아지면 R16 이 깨진다", () => {
    const kid = node({ id: "a", parentId: "box", rect: { x: 100.2, y: 200, w: 160.6, h: 84.4 } });
    expect(childBoundsOf([box, kid], "box", box)).toEqual({ w: 161, h: 85 });
  });
});

describe("minSizeOf / clampSize", () => {
  it("자식 bbox 가 있으면 그것이 하한, 없으면 MIN_SIDE", () => {
    expect(minSizeOf({ w: 360, h: 104 })).toEqual({ w: 360, h: 104 });
    expect(minSizeOf(undefined)).toEqual({ w: MIN_SIDE, h: MIN_SIDE });
  });

  it("하한은 **양축에** 걸린다 — 한 축만 검사하면 반대 축이 그대로 통과한다", () => {
    expect(clampSize({ w: 4, h: 4 }, { w: 8, h: 8 })).toEqual({ w: 8, h: 8 });
    expect(clampSize({ w: 500, h: 4 }, { w: 8, h: 8 })).toEqual({ w: 500, h: 8 });
    expect(clampSize({ w: 4, h: 500 }, { w: 8, h: 8 })).toEqual({ w: 8, h: 500 });
  });

  it("0·음수를 막는다 — 스키마에 minimum 이 없어 그대로 rect 로 나간다", () => {
    expect(clampSize({ w: 0, h: -10 }, { w: 8, h: 8 })).toEqual({ w: 8, h: 8 });
  });

  it("하한 이상은 그대로 통과한다", () => {
    expect(clampSize({ w: 200, h: 120 }, { w: 8, h: 8 })).toEqual({ w: 200, h: 120 });
  });
});
