/**
 * `Esc` 우선순위 체인(§3.3 · #77) — **순서가 계약이다.**
 *
 * 이 결함이 처음 생긴 이유가 "우선순위가 리스너 안 if-else 로 흩어져 아무도 안 지켰다" 이므로,
 * 여기서는 각 단계가 **자기보다 낮은 단계를 가린다**는 것을 쌍마다 확인한다.
 */
import { describe, it, expect, beforeEach } from "vitest";
import {
  closeTopOverlay,
  escapeStep,
  overlayCount,
  pushOverlay,
  resetOverlaysForTest,
  yieldsToEditor,
  type EscapeState,
} from "./escape.js";

/** 아무것도 소비할 것이 없는 바닥 상태. */
const IDLE: EscapeState = { overlays: 0, connect: "off", selection: 0, inContext: false, focusMode: false };

describe("escapeStep — 정확히 한 단계", () => {
  it("바닥 상태에서는 아무것도 소비하지 않는다", () => {
    expect(escapeStep(IDLE)).toBe("none");
  });

  it("① 오버레이가 최우선 — 나머지가 전부 켜져 있어도 오버레이다", () => {
    expect(
      escapeStep({ overlays: 1, connect: "armed", selection: 3, inContext: true, focusMode: true }),
    ).toBe("overlay");
  });

  it("연결 도구는 2단계 — 소스가 찍혀 있으면 소스만 취소한다", () => {
    expect(escapeStep({ ...IDLE, connect: "armed" })).toBe("connect-source");
    expect(escapeStep({ ...IDLE, connect: "idle" })).toBe("connect-off");
  });

  it("모드가 선택 해제보다 먼저다", () => {
    expect(escapeStep({ ...IDLE, connect: "idle", selection: 2 })).toBe("connect-off");
  });

  it("③ 선택 해제가 ④ 컨텍스트 탈출보다 먼저다 — 이것이 '하나씩' 의 핵심", () => {
    expect(escapeStep({ ...IDLE, selection: 1, inContext: true })).toBe("deselect");
  });

  it("선택이 비면 그때 컨텍스트를 나온다", () => {
    expect(escapeStep({ ...IDLE, selection: 0, inContext: true })).toBe("exit-context");
  });

  it("⑤ 포커스 모드는 마지막 — 컨텍스트가 남아 있으면 그것이 먼저다", () => {
    expect(escapeStep({ ...IDLE, inContext: true, focusMode: true })).toBe("exit-context");
    expect(escapeStep({ ...IDLE, focusMode: true })).toBe("exit-focus");
  });

  it("두 번 눌러 두 단계 — 선택 해제 후 컨텍스트 탈출(실브라우저 시나리오)", () => {
    const s1: EscapeState = { ...IDLE, selection: 4, inContext: true };
    expect(escapeStep(s1)).toBe("deselect");
    const s2: EscapeState = { ...s1, selection: 0 };
    expect(escapeStep(s2)).toBe("exit-context");
    const s3: EscapeState = { ...s2, inContext: false };
    expect(escapeStep(s3)).toBe("none");
  });

  it("**회귀 고정** — 오버레이가 열려 있으면 연결 도구를 끄지 않는다", () => {
    // 이것이 #77 의 그 버그다: `배치 ▾` 를 열어 둔 채 Esc 를 누르면 메뉴가 닫히면서 도구도 꺼졌다.
    expect(escapeStep({ ...IDLE, overlays: 1, connect: "idle" })).toBe("overlay");
  });
});

describe("오버레이 스택 — LIFO", () => {
  beforeEach(resetOverlaysForTest);

  it("등록/해제가 수를 맞춘다", () => {
    expect(overlayCount()).toBe(0);
    const off1 = pushOverlay(() => {});
    const off2 = pushOverlay(() => {});
    expect(overlayCount()).toBe(2);
    off1();
    expect(overlayCount()).toBe(1);
    off2();
    expect(overlayCount()).toBe(0);
  });

  it("나중에 열린 것이 먼저 닫힌다", () => {
    const closed: string[] = [];
    pushOverlay(() => closed.push("first"));
    pushOverlay(() => closed.push("second"));
    expect(closeTopOverlay()).toBe(true);
    expect(closed).toEqual(["second"]);
  });

  it("닫아도 등록은 남는다 — 해제는 소유자(useEffect 정리)의 몫이다", () => {
    // 닫기 콜백이 setState 를 부르고, 그 결과 effect 정리가 등록을 푼다. 여기서 함께 지우면
    // 정리 시점에 이미 없는 것을 지우려 해 인덱스가 어긋난다.
    pushOverlay(() => {});
    closeTopOverlay();
    expect(overlayCount()).toBe(1);
  });

  it("빈 스택에서 닫으면 false — 던지지 않는다", () => {
    expect(closeTopOverlay()).toBe(false);
  });

  it("해제 함수를 두 번 불러도 남의 등록을 지우지 않는다", () => {
    const off1 = pushOverlay(() => {});
    off1();
    const off2 = pushOverlay(() => {});
    off1(); // 이미 없다 — 무해해야 한다
    expect(overlayCount()).toBe(1);
    off2();
    expect(overlayCount()).toBe(0);
  });
});

describe("yieldsToEditor — ② 는 편집 표면이 소유한다", () => {
  const el = (tag: string, editable = false): EventTarget =>
    ({ tagName: tag, isContentEditable: editable }) as unknown as EventTarget;

  it("입력 계열에는 양보한다", () => {
    for (const tag of ["INPUT", "TEXTAREA", "SELECT"]) expect(yieldsToEditor(el(tag))).toBe(true);
  });

  it("contenteditable(소스 패널 CodeMirror)에도 양보한다", () => {
    expect(yieldsToEditor(el("DIV", true))).toBe(true);
  });

  it("평범한 요소에는 양보하지 않는다", () => {
    expect(yieldsToEditor(el("DIV"))).toBe(false);
    expect(yieldsToEditor(el("BUTTON"))).toBe(false);
  });

  it("null·이상한 타깃에 던지지 않는다", () => {
    expect(yieldsToEditor(null)).toBe(false);
    expect(yieldsToEditor({} as EventTarget)).toBe(false);
  });
});
