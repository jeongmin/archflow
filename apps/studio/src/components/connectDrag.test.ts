import { describe, expect, it } from "vitest";
import { resolve, validate } from "@archflow/core";
import { escapeStep } from "../escape.js";
import { connectEscapeState, dragTarget, passedThreshold, PORT_MIN_SIDE, portPoints, wheelKindStep } from "./connectDrag.js";

const rect = { x: 100, y: 50, w: 200, h: 80 };

describe("portPoints — 네 변 가운데 (§8.1 · #49)", () => {
  it("상·우·하·좌 변의 중점에 놓인다", () => {
    expect(portPoints(rect, 1)).toEqual([
      { side: "top", at: { x: 200, y: 50 } },
      { side: "right", at: { x: 300, y: 90 } },
      { side: "bottom", at: { x: 200, y: 130 } },
      { side: "left", at: { x: 100, y: 90 } },
    ]);
  });

  it("화면에서 짧은 변이 하한보다 작으면 없다 — 점이 노드를 덮는다", () => {
    expect(portPoints(rect, PORT_MIN_SIDE / 80)).toHaveLength(4);
    expect(portPoints(rect, PORT_MIN_SIDE / 80 - 0.01)).toEqual([]);
  });
});

describe("passedThreshold", () => {
  it("3px 은 클릭, 4px 부터 드래그", () => {
    expect(passedThreshold({ x: 0, y: 0 }, { x: 3, y: 0 })).toBe(false);
    expect(passedThreshold({ x: 0, y: 0 }, { x: 0, y: -4 })).toBe(true);
  });
});

describe("wheelKindStep — 드래그 중 휠 순환", () => {
  it("마우스 휠 한 칸은 한 번 넘긴다", () => {
    expect(wheelKindStep(0, 100)).toEqual({ acc: 0, step: 1 });
    expect(wheelKindStep(0, -100)).toEqual({ acc: 0, step: -1 });
  });

  it("큰 델타도 한 칸만 넘긴다", () => {
    expect(wheelKindStep(0, 900).step).toBe(1);
  });

  it("트랙패드의 잔 델타는 모아서 한 번", () => {
    let acc = 0;
    const steps: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = wheelKindStep(acc, 20);
      acc = r.acc;
      steps.push(r.step);
    }
    expect(steps).toEqual([0, 0, 1, 0, 0, 1]);
  });

  it("방향을 바꾸면 쌓인 것을 버린다", () => {
    expect(wheelKindStep(50, -20)).toEqual({ acc: -20, step: 0 });
  });
});

describe("connectEscapeState — 드래그 중 Esc", () => {
  const esc = (connect: Parameters<typeof connectEscapeState>[0]) =>
    escapeStep({ overlays: 0, connect: connectEscapeState(connect), selection: 1, inContext: false, focusMode: false });

  it("드래그는 한 번에 끝난다 — 도구가 켜진 채 남지 않는다", () => {
    expect(esc({ source: "a", kind: "default", drag: true })).toBe("connect-off");
  });

  it("연결 도구는 두 단계 그대로다(소스 취소 → 종료)", () => {
    expect(esc({ source: "a", kind: "default" })).toBe("connect-source");
    expect(esc({ source: null, kind: "default" })).toBe("connect-off");
    expect(esc(null)).toBe("deselect");
  });
});

describe("dragTarget — 놓을 수 있는 노드인가", () => {
  const { doc } = validate({
    version: 1,
    nodes: [{ id: "box", children: [{ id: "inner", children: [{ id: "a" }, { id: "b" }] }] }, { id: "c" }],
  });
  const model = resolve(doc!);

  it("자기 자신과 자기를 감싼 컨테이너는 빈 공간이다", () => {
    expect(dragTarget(model, "a", "a")).toBeNull();
    expect(dragTarget(model, "a", "inner")).toBeNull();
    expect(dragTarget(model, "a", "box")).toBeNull();
    expect(dragTarget(model, "a", null)).toBeNull();
  });

  it("형제·남의 노드는 대상이다", () => {
    expect(dragTarget(model, "a", "b")).toBe("b");
    expect(dragTarget(model, "a", "c")).toBe("c");
  });

  it("컨테이너에서 자기 자식으로 끌면 대상으로 남겨 거부 사유를 보인다", () => {
    expect(dragTarget(model, "box", "a")).toBe("a");
  });
});
