/**
 * 키보드 단축키 공통 — 입력 소스·자판 배열에 독립적인 키 판정.
 *
 * `panels.ts` 안에 있던 것을 뺐다. 단일 문자 단축키가 하나 더 생기면서(§8.1 `E`) 같은 함정에
 * 두 번 걸릴 자리가 됐다 — 패널 토글의 세부가 아니라 **모든 맨키 단축키의 전제**다.
 */

/**
 * `e.key` 를 배열·입력소스에 독립적인 형태로 되돌린다.
 *
 * 한글 입력 소스가 켜져 있으면 물리 백슬래시 키가 **`₩`** 로 오고(macOS 2벌식) letter 키는
 * **자모**(`ㄷ` 등)로 온다 — 그러면 `Mod+\` 도 `E` 도 조용히 죽는다. `e.code` 는 **물리 키**라
 * 배열과 무관하므로, `e.key` 가 우리가 아는 모양이 아닐 때 그것으로 되돌린다.
 *
 * **숫자도 같은 부류다**(백로그 #79): `Shift+1` 은 US 배열에서 `e.key === "!"` 로 오고, AZERTY 는
 * 수식 없이도 `Digit1` 이 `&` 다. `Digit([0-9])` 를 그 숫자로 되돌려 카메라 단축키가 배열에
 * 독립이게 한다. letter 갈래보다 **먼저** 본다 — 두 정규식은 서로 겹치지 않으므로 순서가 동작을
 * 바꾸지는 않고, 읽는 사람에게 "code 로 되돌리는 갈래가 둘" 임을 나란히 보이려는 배치다.
 */
export function normalizeKey(key: string, code: string): string {
  const lower = key.toLowerCase();
  if (/^[a-z\\]$/.test(lower)) return lower; // 이미 아는 모양(라틴 letter 또는 백슬래시)
  if (code === "Backslash") return "\\";
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit !== null) return digit[1]!;
  const letter = /^Key([A-Z])$/.exec(code);
  return letter === null ? lower : letter[1]!.toLowerCase();
}

/**
 * 이 `Mod+키` 를 **편집 표면에 양보**해야 하나 (백로그 #66).
 *
 * ## 여기 있던 것은 두 벌이었고 하나는 너무 넓었다
 *
 * 예전 규칙은 이랬다:
 * - `INPUT`/`TEXTAREA` → **전부 양보**(핸들러 첫 줄에서 조기 반환)
 * - `contenteditable` → `z`·`a`·`g` **만** 양보
 *
 * 앞쪽이 너무 넓다. 실측: 인스펙터 라벨 칸에 포커스를 두고 `Mod+S` 를 누르면 앱이 **처리하지
 * 않는다**(`defaultPrevented: false`, 문서는 계속 dirty) — 실사용자에게는 그 순간 **브라우저의
 * 페이지 저장 대화상자**가 열린다. 그것은 contenteditable 분기의 주석이 *"전부 넘기면 에디터 포커스
 * 중 Cmd+S 가 스토어 저장 대신 브라우저 '페이지 저장' 대화상자를 연다"* 며 이미 경고해 둔 바로 그
 * 함정인데, 입력칸 쪽에서 그 교훈이 적용되지 않았다.
 *
 * 그래서 **표면 종류가 아니라 키로** 판정한다 — 편집기가 정당하게 소유하는 것만 넘긴다:
 * - `z`(되돌리기)·`Shift+Z`(다시 실행) — 타이핑 되돌리기는 문서 되돌리기가 아니다
 * - `a`(전체 선택) — 텍스트를 못 고르면 편집이 안 된다
 * - `g`(그룹) — 타이핑 중에 문서 **구조**가 바뀌면 안 된다
 *
 * 나머지(`s` 저장 · 패널 토글 · `.` 접기)는 **전역**이다. 저장은 어디서 눌러도 저장이어야 한다.
 *
 * `data-af-locked` 예외는 그대로다: 소스 패널이 잠기면 CM 은 readOnly 라 undo 를 처리하지 않으므로
 * 양보하면 `Mod+Z` 가 **죽은 키**가 된다. 그때는 스토어 undo 가 유일한 의미다.
 */
export function modKeyBelongsToEditor(target: EventTarget | null, key: string): boolean {
  const el = target as HTMLElement | null;
  if (el === null || typeof el.tagName !== "string") return false;
  const tag = el.tagName;
  const editable = tag === "INPUT" || tag === "TEXTAREA" || el.isContentEditable === true;
  if (!editable) return false;
  if (key !== "z" && key !== "a" && key !== "g") return false;
  // 잠긴 소스 패널의 `z` 는 넘기지 않는다 — CM 이 처리하지 못해 죽은 키가 된다.
  if (key === "z" && el.isContentEditable === true && el.closest?.("[data-af-locked]") != null) return false;
  return true;
}
