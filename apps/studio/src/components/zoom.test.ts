/**
 * 휠 줌(§9.1) — 감도 곡선과 커서 앵커링.
 *
 * 잠그는 계약:
 * 1. **대칭** — 확대했다 같은 양을 축소하면 정확히 제자리(d3 기본값은 1.0007 로 어긋났다).
 * 2. **비율 불변** — 어느 배율에서든 한 틱의 *비율*이 같다.
 * 3. **커서를 붙잡는다** — 줌 전후로 포인터 아래 flow 좌표가 같다.
 * 4. **한계에서 안 민다** — min/max 에 붙으면 translate 도 안 건드린다.
 */
import { describe, expect, it } from "vitest";
import { anchoredViewport, zoomFactor, zoomModeOf, ZOOM_K, type Viewport } from "./zoom.js";

describe("감도 곡선", () => {
  it("기본은 한 틱(deltaY 100)에 5% — 예전 15% 의 1/3", () => {
    expect(zoomFactor(-100)).toBeCloseTo(1.05, 6);
    expect(zoomFactor(100)).toBeCloseTo(1 / 1.05, 6);
  });

  it("`Mod` 는 1.5% — 정밀 줌(§9.1)", () => {
    expect(zoomFactor(-100, "precise")).toBeCloseTo(1.015, 6);
    expect(ZOOM_K.precise).toBeLessThan(ZOOM_K.normal);
  });

  it("핀치는 10% — 연속 제스처라 틱당은 작게", () => {
    expect(zoomFactor(-100, "pinch")).toBeCloseTo(1.1, 6);
  });

  it("**대칭이다** — 확대 뒤 같은 양 축소하면 정확히 1", () => {
    for (const mode of ["normal", "precise", "pinch"] as const) {
      for (const d of [1, 37, 100, 480]) {
        expect(zoomFactor(-d, mode) * zoomFactor(d, mode), `${mode} ${d}`).toBeCloseTo(1, 12);
      }
    }
  });

  it("**비율 불변** — 배율이 얼마든 한 틱의 비율이 같다", () => {
    const f = zoomFactor(-100);
    for (const z of [0.2, 1, 1.9]) expect((z * f) / z).toBeCloseTo(f, 12);
  });

  it("델타가 0이면 배율이 1 — 아무 일도 없다", () => {
    expect(zoomFactor(0)).toBe(1);
  });

  it("델타가 클수록 더 많이 움직인다(단조)", () => {
    expect(zoomFactor(-200)).toBeGreaterThan(zoomFactor(-100));
    expect(zoomFactor(200)).toBeLessThan(zoomFactor(100));
  });
});

describe("zoomModeOf — 수식키 판정", () => {
  it("맨 휠은 normal", () => {
    expect(zoomModeOf({ ctrlKey: false, metaKey: false })).toBe("normal");
  });

  it("macOS 의 Mod(metaKey)는 precise", () => {
    expect(zoomModeOf({ ctrlKey: false, metaKey: true })).toBe("precise");
  });

  /**
   * Windows 는 Mod 가 `ctrlKey` 라 **트랙패드 핀치와 겹친다**. 겹칠 때 `precise` 를 택하는 것이
   * 의도적 선택이다 — 사용자가 누른 수식키가 우연한 제스처보다 우선이고, 핀치가 정밀해지는 것은
   * 나빠지는 방향이 아니다.
   */
  it("ctrlKey 는 precise — 핀치와 겹치지만 그쪽을 택한다", () => {
    expect(zoomModeOf({ ctrlKey: true, metaKey: false })).toBe("precise");
  });

  it("둘 다 눌려도 precise", () => {
    expect(zoomModeOf({ ctrlKey: true, metaKey: true })).toBe("precise");
  });
});

describe("anchoredViewport — 커서를 붙잡는다", () => {
  const vp: Viewport = { x: 100, y: 50, zoom: 1 };
  const flowUnder = (v: Viewport, p: { x: number; y: number }) => ({
    x: (p.x - v.x) / v.zoom,
    y: (p.y - v.y) / v.zoom,
  });

  it("포인터 아래 flow 좌표가 줌 전후로 같다", () => {
    const p = { x: 400, y: 300 };
    for (const f of [1.05, 0.95, 1.5, 0.4]) {
      const next = anchoredViewport(vp, f, p, 0.1, 2);
      expect(flowUnder(next, p).x).toBeCloseTo(flowUnder(vp, p).x, 9);
      expect(flowUnder(next, p).y).toBeCloseTo(flowUnder(vp, p).y, 9);
    }
  });

  it("원점(0,0)에서도 성립한다", () => {
    const p = { x: 0, y: 0 };
    const next = anchoredViewport(vp, 1.05, p, 0.1, 2);
    expect(flowUnder(next, p)).toEqual(flowUnder(vp, p));
  });

  it("배율이 곱해진다", () => {
    expect(anchoredViewport(vp, 1.05, { x: 0, y: 0 }, 0.1, 2).zoom).toBeCloseTo(1.05, 9);
  });

  it("min·max 를 넘지 않는다", () => {
    expect(anchoredViewport({ ...vp, zoom: 1.9 }, 2, { x: 0, y: 0 }, 0.1, 2).zoom).toBe(2);
    expect(anchoredViewport({ ...vp, zoom: 0.15 }, 0.1, { x: 0, y: 0 }, 0.1, 2).zoom).toBe(0.1);
  });

  /**
   * **한계에 붙어 있으면 뷰포트를 통째로 그대로 돌려준다.** 배율만 자르고 translate 를 계산하면
   * 커서 보정이 남아 화면이 옆으로 민다 — 한계에서 계속 굴릴 때 다이어그램이 흘러가 버린다.
   */
  it("한계에 붙어 있으면 translate 도 안 건드린다", () => {
    const atMax: Viewport = { x: 100, y: 50, zoom: 2 };
    expect(anchoredViewport(atMax, 1.05, { x: 400, y: 300 }, 0.1, 2)).toBe(atMax);
    const atMin: Viewport = { x: 100, y: 50, zoom: 0.1 };
    expect(anchoredViewport(atMin, 0.95, { x: 400, y: 300 }, 0.1, 2)).toBe(atMin);
  });

  it("자른 뒤 보정한다 — 한계로 잘린 배율에서도 커서가 맞는다", () => {
    const p = { x: 400, y: 300 };
    const from: Viewport = { x: 100, y: 50, zoom: 1.9 };
    const next = anchoredViewport(from, 1.5, p, 0.1, 2); // 2.85 → 2 로 잘림
    expect(next.zoom).toBe(2);
    expect(flowUnder(next, p).x).toBeCloseTo(flowUnder(from, p).x, 9);
  });
});
