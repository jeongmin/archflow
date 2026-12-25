/**
 * 키보드 미세 이동 — 03-ux §4.4.
 *
 * 스펙 문장이 초안 자기수정을 담고 있다: *"화살표 = 1px, Shift+화살표 = 스냅 간격(기본 8px)×2 =
 * 16px 이동... **아니, 단순화: 화살표 1px / Shift+화살표 10px**. row/column 자식에선 화살표 =
 * 순서 앞뒤 이동."* 뒤쪽이 확정 독법이다.
 *
 * [[align]]·[[camera]] 와 같은 표 조회다 — 분기로 쓰면 Shift 조합이 순서에 가려지고, 그 함정이 이
 * 리포에서 이미 실물이 됐다.
 */
import { normalizeKey } from "./keys.js";

export type NudgeDir = "left" | "right" | "up" | "down";

/** §4.4 — 화살표 1px, Shift 는 10px. */
export const NUDGE_STEP = 1;
export const NUDGE_STEP_SHIFT = 10;

const DIRS: Record<string, NudgeDir> = {
  arrowleft: "left",
  arrowright: "right",
  arrowup: "up",
  arrowdown: "down",
};

/**
 * 이 키가 미세 이동인가. 수식키(Mod·Alt) 부재 확인은 호출자 몫이다 — [[align]] 과 같은 계약이다.
 *
 * 화살표는 letter·digit 이 아니라 배열·입력소스와 무관하지만, `normalizeKey` 를 통과시켜 두면
 * 이 리포의 단축키 판정이 **전부 한 함수를 지난다**(대소문자 처리도 거기서 한 번에 된다).
 */
export function nudgeForShortcut(key: string, shift: boolean, code = ""): { dir: NudgeDir; step: number } | null {
  const k = normalizeKey(key, code);
  if (!Object.hasOwn(DIRS, k)) return null;
  return { dir: DIRS[k]!, step: shift ? NUDGE_STEP_SHIFT : NUDGE_STEP };
}

/** 방향 → 좌표 델타(부호). y 는 화면 아래가 +다. */
export function deltaOf(dir: NudgeDir, step: number): { dx: number; dy: number } {
  switch (dir) {
    case "left":
      return { dx: -step, dy: 0 };
    case "right":
      return { dx: step, dy: 0 };
    case "up":
      return { dx: 0, dy: -step };
    case "down":
      return { dx: 0, dy: step };
  }
}
