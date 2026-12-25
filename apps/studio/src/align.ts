/**
 * 정렬 단축키 표 — 03-ux §6:723 (`Alt+A·H·D` / `Alt+W·V·S` / `Alt+Shift+H·V`).
 *
 * [[panels]] 의 `panelForShortcut` 을 그대로 베낀다. 분기로 쓰면 Shift 조합이 순서에 가려지는데
 * 그 함정이 저쪽에서 이미 한 번 있었고 주석으로 막혀 있다.
 */
import { normalizeKey } from "./keys.js";
import type { AlignOp } from "./components/alignment.js";

const ALIGN_SHORTCUTS: Record<string, AlignOp> = {
  a: "left",
  h: "hcenter",
  d: "right",
  w: "top",
  v: "vcenter",
  s: "bottom",
  "shift+h": "distributeH",
  "shift+v": "distributeV",
};

/**
 * `Alt` 조합이 정렬 동작인가. `Alt` 확인은 호출자 몫이다.
 *
 * `normalizeKey` 가 필수다 — macOS 에서 `Alt+A` 는 `e.key === "å"` 로 온다(Alt 가 특수문자
 * 조합키다). 물리 키(`e.code`)로 되돌린다. 한글 입력에서 자모가 오는 것과 같은 부류의 함정이고
 * 이 리포는 `Mod+\`·`E`·`H` 에서 이미 세 번 데였다([[keys]]).
 */
export function alignForShortcut(key: string, shift: boolean, code = ""): AlignOp | null {
  const combo = `${shift ? "shift+" : ""}${normalizeKey(key, code)}`;
  // `hasOwn` 이 필요하다 — 평범한 객체 리터럴 조회는 상속 멤버까지 해석해서
  // `alignForShortcut("constructor")` 가 값을 돌려준다(`panels.ts` 가 같은 구멍을 막았다).
  return Object.hasOwn(ALIGN_SHORTCUTS, combo) ? ALIGN_SHORTCUTS[combo]! : null;
}
