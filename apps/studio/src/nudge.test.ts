/**
 * 미세 이동 키 판정(§4.4). [[align]]·[[camera]] 와 같은 표 조회다.
 */
import { describe, expect, it } from "vitest";
import { deltaOf, NUDGE_STEP, NUDGE_STEP_SHIFT, nudgeForShortcut } from "./nudge.js";

describe("nudgeForShortcut", () => {
  it("네 방향을 알아본다 — 맨 화살표는 1px", () => {
    for (const [key, dir] of [["ArrowLeft", "left"], ["ArrowRight", "right"], ["ArrowUp", "up"], ["ArrowDown", "down"]] as const) {
      expect(nudgeForShortcut(key, false), key).toEqual({ dir, step: NUDGE_STEP });
    }
  });

  it("Shift 는 10px — 스펙이 초안 자기수정 뒤에 확정한 값이다", () => {
    expect(nudgeForShortcut("ArrowLeft", true)).toEqual({ dir: "left", step: NUDGE_STEP_SHIFT });
    expect(NUDGE_STEP_SHIFT).toBe(10);
  });

  it("화살표가 아니면 null — 다른 맨키 단축키를 가로채지 않는다", () => {
    for (const k of ["e", "h", "Enter", "Tab", "Delete", "F2", "1", "Escape"]) {
      expect(nudgeForShortcut(k, false), k).toBeNull();
      expect(nudgeForShortcut(k, true), k).toBeNull();
    }
  });

  it("상속 멤버를 값으로 오해하지 않는다", () => {
    expect(nudgeForShortcut("constructor", false)).toBeNull();
    expect(nudgeForShortcut("toString", true)).toBeNull();
  });

  it("대소문자에 무관하다 — normalizeKey 를 지나므로", () => {
    expect(nudgeForShortcut("arrowleft", false)).toEqual({ dir: "left", step: NUDGE_STEP });
  });
});

describe("deltaOf — y 는 화면 아래가 +다", () => {
  it("네 방향", () => {
    expect(deltaOf("left", 3)).toEqual({ dx: -3, dy: 0 });
    expect(deltaOf("right", 3)).toEqual({ dx: 3, dy: 0 });
    expect(deltaOf("up", 3)).toEqual({ dx: 0, dy: -3 });
    expect(deltaOf("down", 3)).toEqual({ dx: 0, dy: 3 });
  });

  it("왕복하면 제자리 — 부호가 짝이다", () => {
    for (const [a, b] of [["left", "right"], ["up", "down"]] as const) {
      const p = deltaOf(a, 7);
      const q = deltaOf(b, 7);
      expect({ dx: p.dx + q.dx, dy: p.dy + q.dy }).toEqual({ dx: 0, dy: 0 });
    }
  });
});
