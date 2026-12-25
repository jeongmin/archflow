/**
 * 패널 스토어 계약 — 04-architecture §3.1.
 *
 * 특히 못박는 것: (a) 단축키가 **정확 일치 조회**라 `Mod+B` / `Mod+Alt+B` 가 서로를 가리지
 * 못한다(전에는 분기 순서에 의존했고 그 함정이 주석으로 남아 있었다), (b) 외부에서 `set` 으로
 * 접을 수 있다(§1.1 자동 접힘이 요구하는 것 — `toggle()` 만으로는 불가능했다),
 * (c) `useSyncExternalStore` 의 같은-참조 계약.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clampSourceFraction,
  getPanels,
  getSourceFraction,
  panelForShortcut,
  setPanel,
  setSourceFraction,
  setViewportNarrow,
  SOURCE_FRACTION,
  sourceFractionFromDrag,
  subscribePanels,
  togglePanel,
} from "./panels.js";

/** 테스트 간 격리 — 모듈 상태를 기본값으로 되돌린다. */
beforeEach(() => {
  setPanel("palette", true);
  setPanel("inspector", true);
  setPanel("source", false);
  setPanel("diagnostics", false);
  setViewportNarrow(false);
});

describe("panelForShortcut", () => {
  it("Mod+B 와 Mod+Alt+B 가 서로를 가리지 않는다", () => {
    expect(panelForShortcut("b", false)).toBe("palette");
    expect(panelForShortcut("b", true)).toBe("inspector");
  });

  it("대문자로 와도(Shift·CapsLock) 같은 패널", () => {
    expect(panelForShortcut("B", false)).toBe("palette");
    expect(panelForShortcut("B", true)).toBe("inspector");
  });

  it("Mod+\\ 는 소스 패널 — 소문자화해도 백슬래시는 그대로다", () => {
    expect(panelForShortcut("\\", false)).toBe("source");
  });

  // 한글 입력 소스가 켜져 있으면 물리 백슬래시 키가 `₩` 로 온다(macOS 2벌식) — 그대로 두면
  // `Mod+\` 가 조용히 죽는다. `e.code` 는 물리 키라 배열·입력소스와 무관하다.
  it("한글 입력 소스에서도 동작한다 — e.code 폴백", () => {
    expect(panelForShortcut("₩", false, "Backslash")).toBe("source");
    expect(panelForShortcut("ㅂ", false, "KeyB")).toBe("palette");
    expect(panelForShortcut("ㅂ", true, "KeyB")).toBe("inspector");
  });

  it("code 가 없어도(합성 이벤트) key 만으로 동작한다", () => {
    expect(panelForShortcut("b", false)).toBe("palette");
    expect(panelForShortcut("\\", false)).toBe("source");
  });

  it("code 폴백이 다른 키를 패널로 만들지 않는다", () => {
    expect(panelForShortcut("ㅅ", false, "KeyT")).toBeNull();
    expect(panelForShortcut("Dead", false, "KeyQ")).toBeNull();
  });

  // 표 조회로 바꾸면서 생긴 구멍: 평범한 객체 리터럴은 **상속 멤버**까지 해석한다.
  it("Object.prototype 멤버를 패널로 해석하지 않는다", () => {
    for (const key of ["constructor", "__proto__", "toString", "valueOf", "hasOwnProperty"]) {
      expect(panelForShortcut(key, false), key).toBeNull();
      expect(panelForShortcut(key, true), key).toBeNull();
    }
  });

  it("패널 단축키가 아니면 null — 다른 전역 단축키를 삼키지 않는다", () => {
    for (const key of ["s", "z", "k", "f", "d"]) {
      expect(panelForShortcut(key, false), key).toBeNull();
      expect(panelForShortcut(key, true), key).toBeNull();
    }
    // `Mod+Alt+\` 는 이제 패널이 아니다 — **의도한 동작 변경**이다. 전 판본은 `e.key === "\\"` 로
    // altKey 를 안 봐서 Mod+Alt+\ 도 소스 패널을 토글했는데, Windows 의 AltGr 는 ctrlKey+altKey 를
    // 함께 세우므로 백슬래시가 AltGr 인 배열(독일·북유럽·폴란드·체코·터키·브라질 ABNT2)에서는
    // **사용자가 그냥 백슬래시를 타이핑해도 소스 패널이 토글됐다**.
    expect(panelForShortcut("\\", true)).toBeNull();
  });
});

describe("패널 상태", () => {
  it("toggle 이 값을 뒤집는다", () => {
    expect(getPanels().palette).toBe(true);
    togglePanel("palette");
    expect(getPanels().palette).toBe(false);
    togglePanel("palette");
    expect(getPanels().palette).toBe(true);
  });

  // §1.1 "1280 미만이면 팔레트 자동 접힘" 은 사용자가 아닌 주체가 값을 정하는 요구다.
  // `toggle()` 만 있으면 현재 값을 모르는 호출자가 "접어라" 를 시킬 수 없었다.
  it("외부에서 값을 **지정**할 수 있다 — 멱등이다", () => {
    setPanel("palette", false);
    expect(getPanels().palette).toBe(false);
    setPanel("palette", false); // 같은 값 재지정
    expect(getPanels().palette).toBe(false);
    setPanel("palette", true);
    expect(getPanels().palette).toBe(true);
  });

  it("한 패널을 바꿔도 다른 패널은 그대로다", () => {
    setPanel("source", true);
    expect(getPanels()).toEqual({ palette: true, inspector: true, source: true, diagnostics: false });
  });

  it("useSyncExternalStore 계약: 값이 안 바뀌면 **같은 참조**", () => {
    const before = getPanels();
    setPanel("palette", true); // 이미 true — no-op 이어야 한다
    expect(getPanels()).toBe(before);
    togglePanel("palette");
    expect(getPanels()).not.toBe(before);
  });

  it("변경 시에만 구독자에게 알린다", () => {
    const listener = vi.fn();
    const unsubscribe = subscribePanels(listener);
    setPanel("source", true);
    expect(listener).toHaveBeenCalledTimes(1);
    setPanel("source", true); // 같은 값 → 알림 없음
    expect(listener).toHaveBeenCalledTimes(1);
    togglePanel("source");
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    togglePanel("source");
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

/**
 * 영속 계층은 **가짜 저장소를 주입해야** 검증된다.
 *
 * 처음엔 `globalThis.localStorage?.getItem(k) ?? "1"` 로 단정했는데, studio 테스트 환경은
 * `environment: "node"` 라 `localStorage` 가 아예 없다 — optional chain 이 undefined 를 내고
 * `?? "1"` 이 그것을 덮어서 **두 단정문이 `"1" === "1"` 로 붕괴했다**. 즉 `persist` 분기를 통째로
 * 지워도 통과하는 테스트였다(리뷰가 mutant 3개로 증명). #36 의 핵심 계약이 무커버리지였다.
 *
 * `panels.ts` 는 모듈 로드 시 저장값을 읽으므로, stub 을 먼저 세우고 **동적 import** 해야
 * 초기화 경로까지 덮인다.
 */
/**
 * §1.1 자동 접힘 — 네 전환을 전부 못 박는다. 이게 파생 모델을 쓰는 이유다: 앞선 판본
 * (`setPanel(..., {persist:false})`)도 **호출자가 진입 에지에서만 발화하면** 옳게 동작했지만,
 * (a) 넓어질 때 되돌아오지 않고 (b) 정확성이 호출자의 에지 가드에 걸렸다.
 */
describe("좁은 폭 자동 접힘 (§1.1)", () => {
  it("좁아지면 팔레트가 접히고, 넓어지면 되돌아온다", () => {
    expect(getPanels().palette).toBe(true);
    setViewportNarrow(true);
    expect(getPanels().palette).toBe(false);
    setViewportNarrow(false);
    expect(getPanels().palette, "제약이 풀리면 사용자 의도로 돌아온다").toBe(true);
  });

  it("자동 접힘 대상은 팔레트뿐이다 — 스펙이 그것만 규정한다", () => {
    setPanel("source", true);
    setViewportNarrow(true);
    expect(getPanels().inspector).toBe(true);
    expect(getPanels().source).toBe(true);
  });

  it("좁은 폭에서 사용자가 열면 열린다 — 제약보다 사용자가 우선", () => {
    setViewportNarrow(true);
    expect(getPanels().palette).toBe(false);
    togglePanel("palette");
    expect(getPanels().palette).toBe(true);
  });

  // 여기가 앞선 판본이 호출자 규율에 의존했던 지점이다 — 이제 스토어가 강제한다.
  it("사용자가 연 뒤에는 resize 가 몇 번 와도 다시 접히지 않는다", () => {
    setViewportNarrow(true);
    togglePanel("palette");
    for (let i = 0; i < 5; i++) setViewportNarrow(true); // 평범한 resize 리스너 흉내
    expect(getPanels().palette).toBe(true);
  });

  it("좁은 폭에서 사용자가 닫은 것도 존중한다", () => {
    setViewportNarrow(true);
    togglePanel("palette"); // 열기
    togglePanel("palette"); // 다시 닫기
    expect(getPanels().palette).toBe(false);
    setViewportNarrow(false);
    expect(getPanels().palette, "사용자가 닫았으니 넓어져도 닫힌 채").toBe(false);
  });

  it("좁은 폭에 **다시** 진입하면 제약이 다시 적용된다", () => {
    setViewportNarrow(true);
    togglePanel("palette"); // 이번엔 무시했다
    setViewportNarrow(false); // 넓어짐
    expect(getPanels().palette).toBe(true);
    setViewportNarrow(true); // 다시 좁아짐 → 지난번 면제는 만료
    expect(getPanels().palette).toBe(false);
  });

  it("같은 값 재지정은 알림을 만들지 않는다 — resize 연발에 리렌더가 늘지 않는다", () => {
    const listener = vi.fn();
    const un = subscribePanels(listener);
    setViewportNarrow(true);
    expect(listener).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 10; i++) setViewportNarrow(true);
    expect(listener).toHaveBeenCalledTimes(1);
    un();
  });
});

describe("localStorage 영속 (가짜 저장소 주입)", () => {
  interface Fake {
    store: Map<string, string>;
    getItem(k: string): string | null;
    setItem(k: string, v: string): void;
    throwOnGet?: boolean;
    throwOnSet?: boolean;
  }

  function makeFake(initial: Record<string, string> = {}): Fake {
    const store = new Map(Object.entries(initial));
    return {
      store,
      getItem(k) {
        if (this.throwOnGet === true) throw new Error("SecurityError");
        return store.get(k) ?? null;
      },
      setItem(k, v) {
        if (this.throwOnSet === true) throw new Error("QuotaExceededError");
        store.set(k, v);
      },
    };
  }

  /** stub 을 세운 뒤 모듈을 새로 불러온다 — 초기화 읽기까지 덮기 위해. */
  async function freshPanels(fake: Fake) {
    vi.resetModules();
    vi.stubGlobal("localStorage", fake);
    return await import("./panels.js");
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("저장된 값을 읽어 초기 상태를 만든다", async () => {
    const fake = makeFake({ "af.paletteOpen": "0", "af.sourceOpen": "1" });
    const m = await freshPanels(fake);
    // 저장값이 있으면 그것, 없으면 기본값(inspector 는 저장값 없음 → true)
    expect(m.getPanels()).toEqual({ palette: false, inspector: true, source: true, diagnostics: false });
  });

  it("토글이 값을 저장한다", async () => {
    const fake = makeFake();
    const m = await freshPanels(fake);
    m.togglePanel("source"); // false → true
    expect(fake.store.get("af.sourceOpen")).toBe("1");
    m.togglePanel("source");
    expect(fake.store.get("af.sourceOpen")).toBe("0");
  });

  // §1.1 자동 접힘은 **레이아웃 제약**이라 저장된 사용자 취향을 쓰지 않는다.
  it("좁은 폭 자동 접힘이 저장값을 건드리지 않는다", async () => {
    const fake = makeFake({ "af.paletteOpen": "1" }); // 사용자 의도 = 열림
    const m = await freshPanels(fake);
    expect(m.getPanels().palette).toBe(true);

    m.setViewportNarrow(true);
    expect(m.getPanels().palette).toBe(false); // 화면은 접혔다
    expect(fake.store.get("af.paletteOpen")).toBe("1"); // **저장값은 그대로**

    // 그래서 다음 세션에는(넓은 화면) 사용자 의도대로 열린 채 시작한다
    const m2 = await freshPanels(fake);
    expect(m2.getPanels().palette).toBe(true);
  });

  it("사용자 조작은 저장한다", async () => {
    const fake = makeFake({ "af.paletteOpen": "1" });
    const m = await freshPanels(fake);
    m.setPanel("palette", false); // 사용자가 닫았다
    expect(fake.store.get("af.paletteOpen")).toBe("0");
  });

  it("좁은 폭에서 사용자가 연 것도 저장한다 — 다음 세션에 남는다", async () => {
    const fake = makeFake({ "af.paletteOpen": "0" });
    const m = await freshPanels(fake);
    m.setViewportNarrow(true);
    m.togglePanel("palette"); // 좁은 폭에서 직접 열었다
    expect(m.getPanels().palette).toBe(true);
    expect(fake.store.get("af.paletteOpen")).toBe("1");
  });

  it("읽기가 던져도(사파리 프라이빗 모드) 기본값으로 동작한다", async () => {
    const fake = makeFake();
    fake.throwOnGet = true;
    const m = await freshPanels(fake);
    expect(m.getPanels()).toEqual({ palette: true, inspector: true, source: false, diagnostics: false });
  });

  // 영속이 **패널별 opt-in** 이라는 계약 — total Record 로 두면 진단 패널을 넣는 순간
  // §1.6 이 요구하지 않은 localStorage 유지가 강제로 딸려온다.
  it("진단 패널은 세션 전용이다 — 저장하지 않는다", async () => {
    const fake = makeFake();
    const m = await freshPanels(fake);
    m.togglePanel("diagnostics");
    expect(m.getPanels().diagnostics).toBe(true);
    expect([...fake.store.keys()], "진단은 어떤 키도 쓰지 않는다").toEqual([]);

    // 다음 세션에는 다시 닫힌 채로 시작한다
    const m2 = await freshPanels(fake);
    expect(m2.getPanels().diagnostics).toBe(false);
  });

  // `raw === "1"` 만 쓰면 못 알아보는 값이 전부 "닫힘" 이 되어, 기본값이 열림인 패널이
  // 조용히 닫힌다(구 포맷·손상된 값). 인정하는 값은 `"1"`/`"0"` 뿐이고 나머지는 기본값이다.
  it("못 알아보는 저장값은 기본값으로 떨어진다", async () => {
    const fake = makeFake({ "af.paletteOpen": "true", "af.sourceOpen": "yes", "af.inspectorOpen": "" });
    const m = await freshPanels(fake);
    // 기본값: palette=true, inspector=true, source=false
    expect(m.getPanels()).toEqual({ palette: true, inspector: true, source: false, diagnostics: false });
  });

  it("쓰기가 던져도 이 세션 동안은 동작한다", async () => {
    const fake = makeFake();
    fake.throwOnSet = true;
    const m = await freshPanels(fake);
    expect(() => m.togglePanel("source")).not.toThrow();
    expect(m.getPanels().source).toBe(true); // 화면은 바뀐다
  });
});

describe("소스 패널 폭 (§1.1 · #87)", () => {
  afterEach(() => setSourceFraction(SOURCE_FRACTION.default));

  it("28~60% 로 접는다", () => {
    expect(clampSourceFraction(0.1)).toBe(0.28);
    expect(clampSourceFraction(0.9)).toBe(0.6);
    expect(clampSourceFraction(0.45)).toBe(0.45);
  });

  it("숫자가 아니면 범위 끝이 아니라 기본값 — 손상된 저장값이 패널을 60% 로 열면 안 된다", () => {
    expect(clampSourceFraction(Number.NaN)).toBe(0.4);
    expect(clampSourceFraction(Number.POSITIVE_INFINITY)).toBe(0.4);
    expect(clampSourceFraction(Number("abc"))).toBe(0.4);
  });

  it("소수 셋째 자리로 반올림한다", () => {
    expect(clampSourceFraction(0.123456 + 0.3)).toBe(0.423);
  });

  it("분리선을 왼쪽으로 끌면 넓어진다 — 셀 폭 대비 이동 거리만큼", () => {
    expect(sourceFractionFromDrag({ startFraction: 0.4, startX: 600, x: 500, cellWidth: 1000 })).toBe(0.5);
    expect(sourceFractionFromDrag({ startFraction: 0.4, startX: 600, x: 700, cellWidth: 1000 })).toBe(0.3);
  });

  it("출발점 기준이라 범위 밖까지 끌었다 돌아오면 포인터와 다시 만난다", () => {
    const at = (x: number) => sourceFractionFromDrag({ startFraction: 0.4, startX: 600, x, cellWidth: 1000 });
    expect(at(100)).toBe(0.6); // 범위 끝에 붙는다
    expect(at(550)).toBe(0.45); // 되돌아오면 누적 손실 없이 포인터 자리
  });

  it("셀 폭이 0 이면 출발값을 그대로 쓴다", () => {
    expect(sourceFractionFromDrag({ startFraction: 0.5, startX: 0, x: -100, cellWidth: 0 })).toBe(0.5);
  });

  it("set 은 범위로 접고, 값이 바뀔 때만 알린다", () => {
    const fn = vi.fn();
    const off = subscribePanels(fn);
    setSourceFraction(0.9);
    expect(getSourceFraction()).toBe(0.6);
    expect(fn).toHaveBeenCalledTimes(1);
    setSourceFraction(0.7); // 접으면 같은 값
    expect(fn).toHaveBeenCalledTimes(1);
    off();
  });
});
