/**
 * 카메라 명령 셋(§9.1 · #79).
 *
 * 이 파일이 잠그는 것은 둘이다:
 * 1. **자판 배열 독립** — `Shift+1` 이 US 에서 `!` 로 오는 것을 `code` 로 되돌린다. 이 리포가
 *    `Mod+\`·`E`·`H`·`Alt+A` 에서 네 번 데인 자리라 판례를 테스트로 고정한다.
 * 2. **선택 bbox** — 노드와 엣지를 섞어 감싸는 사각형. 아웃라인 두 곳이 각자 계산하던 것을
 *    합쳤으므로, 합친 쪽이 양쪽 옛 동작을 다 하는지 본다.
 */
import { describe, expect, it } from "vitest";
import type { Scene } from "@archflow/core";
import { cameraForShortcut, nodeRect, selectionBounds } from "./camera.js";

describe("cameraForShortcut — 물리 키로 판정한다", () => {
  it("US 배열의 실제 이벤트 모양(`!`/`@`/`)` + Digit 코드)을 알아본다", () => {
    expect(cameraForShortcut("!", true, "Digit1")).toBe("fit");
    expect(cameraForShortcut("@", true, "Digit2")).toBe("zoomSelection");
    expect(cameraForShortcut(")", true, "Digit0")).toBe("reset");
  });

  it("code 가 없는 합성 이벤트도 받는다 — 자동화·구형 브라우저", () => {
    expect(cameraForShortcut("1", true)).toBe("fit");
    expect(cameraForShortcut("2", true)).toBe("zoomSelection");
    expect(cameraForShortcut("0", true)).toBe("reset");
  });

  it("배열이 달라 key 가 엉뚱해도 code 가 이긴다 — AZERTY 의 `&`", () => {
    expect(cameraForShortcut("&", true, "Digit1")).toBe("fit");
  });

  it("**Shift 없이는 아무것도 아니다** — 숫자 타이핑을 삼키지 않는다", () => {
    expect(cameraForShortcut("1", false, "Digit1")).toBeNull();
    expect(cameraForShortcut("2", false, "Digit2")).toBeNull();
    expect(cameraForShortcut("0", false, "Digit0")).toBeNull();
  });

  it("바인딩 없는 숫자는 null — 3~9 는 §5.3 hop 이 쓸 자리다", () => {
    for (const d of ["3", "4", "5", "6", "7", "8", "9"]) {
      expect(cameraForShortcut(d, true, `Digit${d}`), d).toBeNull();
    }
  });

  it("숫자패드는 잡지 않는다 — `Numpad1` 은 code 갈래에 없다", () => {
    expect(cameraForShortcut("1", true, "Numpad1")).toBe("fit"); // key 가 이미 숫자라 통과한다
    expect(cameraForShortcut("End", true, "Numpad1")).toBeNull(); // NumLock off = 방향키, 카메라 아님
  });

  it("상속 멤버를 값으로 오해하지 않는다", () => {
    expect(cameraForShortcut("constructor", false)).toBeNull();
    expect(cameraForShortcut("toString", true)).toBeNull();
  });

  it("letter 단축키를 가로채지 않는다 — `E`·`H` 는 그대로 남는다", () => {
    expect(cameraForShortcut("e", false, "KeyE")).toBeNull();
    expect(cameraForShortcut("h", true, "KeyH")).toBeNull();
  });
});

const scene = (): Scene =>
  ({
    nodes: [
      { id: "a", rect: { x: 0, y: 0, w: 100, h: 50 } },
      { id: "b", rect: { x: 200, y: 300, w: 60, h: 40 } },
    ],
    edges: [
      { id: "a->b~0", points: [{ x: 100, y: 25 }, { x: 150, y: 25 }, { x: 150, y: 320 }, { x: 200, y: 320 }] },
      { id: "empty~0", points: [] },
    ],
  }) as unknown as Scene;

describe("selectionBounds — 노드와 엣지를 함께 감싼다", () => {
  it("노드 하나면 그 사각형 그대로", () => {
    expect(selectionBounds(scene(), [{ kind: "node", id: "a" }])).toEqual({ x: 0, y: 0, w: 100, h: 50 });
  });

  it("노드 둘이면 합집합", () => {
    expect(
      selectionBounds(scene(), [
        { kind: "node", id: "a" },
        { kind: "node", id: "b" },
      ]),
    ).toEqual({ x: 0, y: 0, w: 260, h: 340 });
  });

  it("엣지는 점들의 bbox — 아웃라인 엣지 목록이 하던 계산과 같다", () => {
    expect(selectionBounds(scene(), [{ kind: "edge", id: "a->b~0" }])).toEqual({ x: 100, y: 25, w: 100, h: 295 });
  });

  it("**섞인 선택**도 하나로 감싼다 — 이것 때문에 두 계산을 합쳤다", () => {
    expect(
      selectionBounds(scene(), [
        { kind: "node", id: "a" },
        { kind: "edge", id: "a->b~0" },
      ]),
    ).toEqual({ x: 0, y: 0, w: 200, h: 320 });
  });

  it("씬에 없는 id 는 조용히 건너뛴다 — 그것만 있으면 null", () => {
    expect(selectionBounds(scene(), [{ kind: "node", id: "ghost" }])).toBeNull();
    expect(selectionBounds(scene(), [{ kind: "edge", id: "ghost~0" }])).toBeNull();
    // 살아 있는 것이 섞여 있으면 그것만 센다.
    expect(
      selectionBounds(scene(), [
        { kind: "node", id: "ghost" },
        { kind: "node", id: "b" },
      ]),
    ).toEqual({ x: 200, y: 300, w: 60, h: 40 });
  });

  it("점 없는 엣지는 무시한다 — 0 크기 사각형을 만들지 않는다", () => {
    expect(selectionBounds(scene(), [{ kind: "edge", id: "empty~0" }])).toBeNull();
  });

  /**
   * **빈 점 배열 가드가 지키는 것은 이 경우다** — 혼자 있으면 `minX === Infinity` 체크가 우연히
   * 막아 주지만, 살아 있는 것과 섞이면 `Math.max(...[])` 가 `-Infinity` 라 `maxX` 가 **NaN** 이
   * 되고 그대로 `fitBounds` 에 들어간다(뷰포트가 깨진다). mutant 스윕이 이 구멍을 드러냈다 —
   * "혼자 있는 빈 엣지" 테스트만으로는 가드를 지워도 아무도 안 울었다.
   */
  it("빈 엣지가 살아 있는 노드와 섞여도 NaN 이 새지 않는다", () => {
    const r = selectionBounds(scene(), [
      { kind: "node", id: "a" },
      { kind: "edge", id: "empty~0" },
    ]);
    expect(r).toEqual({ x: 0, y: 0, w: 100, h: 50 });
    expect(Number.isFinite(r!.w) && Number.isFinite(r!.h)).toBe(true);
  });

  it("빈 선택·씬 없음은 null — 호출자가 fit 으로 떨어지는 신호다", () => {
    expect(selectionBounds(scene(), [])).toBeNull();
    expect(selectionBounds(null, [{ kind: "node", id: "a" }])).toBeNull();
  });
});

describe("nodeRect", () => {
  it("찾으면 사각형, 없으면 null", () => {
    expect(nodeRect(scene(), "b")).toEqual({ x: 200, y: 300, w: 60, h: 40 });
    expect(nodeRect(scene(), "ghost")).toBeNull();
    expect(nodeRect(null, "a")).toBeNull();
  });
});
