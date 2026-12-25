/**
 * `normalizeKey` — 맨키 단축키가 **입력 소스에 죽지 않는가**.
 *
 * `panels.test.ts` 가 `panelForShortcut` 을 통해 이미 이 함수를 태우지만, 이제 호출자가 둘이다:
 * 패널 토글(`Mod+B` · `Mod+\`)과 연결 도구(`E`, §8.1). 후자는 컴포넌트 안이라 유닛 테스트가
 * 없으므로 **그 키를 여기서 직접 고정한다** — 한글 소스에서 `E` 는 `ㄷ` 로 온다.
 */
import { describe, expect, it } from "vitest";
import { modKeyBelongsToEditor, normalizeKey } from "./keys.js";

describe("normalizeKey", () => {
  it("라틴 letter·백슬래시는 그대로(소문자화)", () => {
    expect(normalizeKey("E", "KeyE")).toBe("e");
    expect(normalizeKey("b", "KeyB")).toBe("b");
    expect(normalizeKey("\\", "Backslash")).toBe("\\");
  });

  it("한글 입력 소스 — 자모가 와도 물리 키로 되돌린다", () => {
    expect(normalizeKey("ㄷ", "KeyE")).toBe("e"); // 연결 도구(§8.1)
    expect(normalizeKey("ㅂ", "KeyB")).toBe("b");
    expect(normalizeKey("₩", "Backslash")).toBe("\\");
  });

  it("code 가 없어도(합성 이벤트) key 로 동작한다", () => {
    expect(normalizeKey("e", "")).toBe("e");
    expect(normalizeKey("ㄷ", "")).toBe("ㄷ"); // 되돌릴 근거가 없으면 그대로 — 단축키에 안 걸린다
  });

  it("letter·digit 가 아닌 code 는 만들어내지 않는다", () => {
    expect(normalizeKey("Escape", "Escape")).toBe("escape");
    expect(normalizeKey("Tab", "Tab")).toBe("tab");
    expect(normalizeKey("Dead", "Quote")).toBe("dead");
  });

  /**
   * **숫자는 code 로 되돌린다**(#79 에서 넓혔다) — 카메라 셋(`Shift+1`/`2`/`0`)이 US 에서
   * `!`/`@`/`)` 로 오기 때문이다. 예전 계약은 letter 만 되돌렸고, 이 절이 그것을 바꾼 자리다.
   *
   * 대가를 하나 안다: `Dead`+`Digit1` 처럼 **숫자 자리에 데드키가 오는 배열**에서도 `1` 로 읽힌다.
   * 남겨 둔 이유는 (a) 데드키는 보통 AltGr 조합인데 호출자가 `altKey` 에서 이미 조기 반환하고,
   * (b) 카메라는 문서를 안 바꾸는 세션 동작이라 오인식의 대가가 화면 이동 한 번이기 때문이다.
   */
  it("숫자는 배열과 무관하게 그 숫자로 — `Shift+1` 이 `!` 로 와도", () => {
    expect(normalizeKey("!", "Digit1")).toBe("1"); // US
    expect(normalizeKey("&", "Digit1")).toBe("1"); // AZERTY (수식 없이도 `&`)
    expect(normalizeKey("0", "Digit0")).toBe("0");
    expect(normalizeKey("1", "")).toBe("1"); // code 없는 합성 이벤트
  });

  it("`e.key` 가 이미 라틴이면 code 를 **보지 않는다** — 물리 키가 달라도 key 가 정본이다", () => {
    // Dvorak 등 재배치 배열: 물리 KeyD 를 눌러 `e` 가 나오면 사용자가 본 것은 `e` 다
    expect(normalizeKey("e", "KeyD")).toBe("e");
  });

  it("`Mod+.`(collapse 토글, §5.2·#71)의 `.` 이 그대로 통과한다", () => {
    // 이 함수는 letter 가 아닌 키를 손대지 않는다 — App 의 `key === "."` 분기가 그것에 의존한다.
    expect(normalizeKey(".", "Period")).toBe(".");
    // 한글 소스에서도 `.` 는 자모가 아니라 그대로 온다(모음·자음 자리가 아니다).
    expect(normalizeKey(".", "")).toBe(".");
    // `Mod+Shift+.` 은 `>` 라 그 분기에 걸리지 않는다 — unshifted 전용이라는 계약.
    expect(normalizeKey(">", "Period")).toBe(">");
  });
});

describe("modKeyBelongsToEditor — 표면이 아니라 **키**로 양보한다 (#66)", () => {
  const el = (tag: string, opts: { editable?: boolean; locked?: boolean } = {}): EventTarget =>
    ({
      tagName: tag,
      isContentEditable: opts.editable === true,
      closest: (sel: string) => (opts.locked === true && sel === "[data-af-locked]" ? {} : null),
    }) as unknown as EventTarget;

  it("입력칸에 undo·전체선택·그룹만 넘긴다", () => {
    const input = el("INPUT");
    for (const k of ["z", "a", "g"]) expect(modKeyBelongsToEditor(input, k)).toBe(true);
  });

  it("**저장은 넘기지 않는다** — 이것이 #66 이 고친 결함이다", () => {
    // 실측: 인스펙터 라벨 칸에서 Mod+S 가 앱에 닿지 않아 브라우저 페이지 저장 대화상자가 열렸다.
    expect(modKeyBelongsToEditor(el("INPUT"), "s")).toBe(false);
    expect(modKeyBelongsToEditor(el("DIV", { editable: true }), "s")).toBe(false);
  });

  it("패널 토글·접기도 전역이다", () => {
    for (const k of ["b", "\\", "."]) expect(modKeyBelongsToEditor(el("INPUT"), k)).toBe(false);
  });

  it("편집 표면이 아니면 아무것도 넘기지 않는다", () => {
    for (const k of ["z", "a", "g", "s"]) expect(modKeyBelongsToEditor(el("DIV"), k)).toBe(false);
    for (const k of ["z", "a", "g", "s"]) expect(modKeyBelongsToEditor(el("BUTTON"), k)).toBe(false);
  });

  it("TEXTAREA·contenteditable 도 입력칸과 같다", () => {
    expect(modKeyBelongsToEditor(el("TEXTAREA"), "z")).toBe(true);
    expect(modKeyBelongsToEditor(el("DIV", { editable: true }), "z")).toBe(true);
  });

  it("**잠긴 소스 패널의 z 는 넘기지 않는다** — CM 이 readOnly 라 죽은 키가 된다", () => {
    expect(modKeyBelongsToEditor(el("DIV", { editable: true, locked: true }), "z")).toBe(false);
    // 잠금 예외는 `z` 에만 걸린다 — 읽기 전용이어도 텍스트 선택·복사는 되어야 한다.
    expect(modKeyBelongsToEditor(el("DIV", { editable: true, locked: true }), "a")).toBe(true);
  });

  it("잠금은 **입력칸에는 무관하다** — 인스펙터 입력이 잠길 일이 없다", () => {
    expect(modKeyBelongsToEditor(el("INPUT", { locked: true }), "z")).toBe(true);
  });

  it("null·이상한 타깃에 던지지 않는다", () => {
    expect(modKeyBelongsToEditor(null, "z")).toBe(false);
    expect(modKeyBelongsToEditor({} as EventTarget, "z")).toBe(false);
  });
});
