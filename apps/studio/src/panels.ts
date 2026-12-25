/**
 * 패널 접힘 상태 전용 초소형 스토어 — 04-architecture §3.1 이 `uiStore` 소관으로 규정한 그것.
 *
 * 전에는 App 지역 상태 3개(`usePersistentToggle` × palette/inspector/source) + Toolbar prop 6개 +
 * 키 분기 3개로 흩어져 있었다. 흩어짐이 실제로 비용을 냈다 — App 의 키 핸들러에 이런 주석이
 * 필요했다: *"Alt 를 먼저 봐야 한다 — 순서를 바꾸면 Mod+Alt+B 가 Mod+B 분기에 먼저 걸려
 * 인스펙터를 못 토글한다."* 키→패널이 **데이터**면 존재하지 않는 함정이다(아래 `PANEL_SHORTCUTS`).
 *
 * `canvasReadout.ts` 와 같은 패턴이다(모듈 스코프 상태 + `useSyncExternalStore`). 그 파일은
 * "RF 내부 값을 provider 밖에서 읽기" 를 풀고, 이 파일은 "여러 컴포넌트가 같은 UI 상태를 읽고
 * 쓰기" 를 푼다 — editorStore 에 올리면 패널을 접을 때마다 문서 스냅샷을 다시 굽는다.
 *
 * **왜 스토어여야 하는가**: §1.1 의 "1280 미만이면 팔레트 자동 접힘" 은 **사용자가 아닌 주체가
 * 값을 정하는** 요구다. `usePersistentToggle` 은 `toggle()` 만 노출해서 외부에서 "접어라" 를 시킬
 * 수 없었다(현재 값을 모르니 toggle 로 맞출 수도 없다). 지금은 그 제약을 별도 층으로 두고
 * 보이는 값을 **파생**시킨다(`setViewportNarrow`).
 *
 * 소스 패널 **폭**(§1.1 "드래그 리사이즈 28~60%, localStorage 유지")도 여기 산다(#87). 접힘과 달리
 * 파생할 제약이 없어 따로 둔다 — 맨 아래 「소스 패널 폭」 절.
 */

import { normalizeKey } from "./keys.js";

/**
 * 폭을 잡아먹는 컬럼 넷. 진단 패널도 여기 있다 — 구조적으로 패널이다(인스펙터와 형제 컬럼,
 * 320px 고정) 그리고 §1.1 의 좁은 폭 경고가 눌림의 공범으로 "인스펙터(304) + 진단(320)" 을
 * 명시한다. 밖에 두면 폭을 먹는 넷 중 하나만 접을 줄 아는 곳 밖에 남는다.
 */
export type PanelName = "palette" | "inspector" | "source" | "diagnostics";

export type PanelState = Readonly<Record<PanelName, boolean>>;

/**
 * localStorage 키 — 기존 키를 그대로 써서 이미 저장된 설정이 이어진다.
 *
 * **패널별 opt-in 이다**(total Record 가 아니다). 처음엔 전체를 덮는 Record 로 만들었는데, 그러면
 * 진단 패널을 넣는 순간 §1.6 이 요구하지 않은 영속이 강제로 딸려온다 — 03-ux 부록은 영속을
 * **항목별 성질**로 다룬다(선택=세션, 패널 폭=localStorage). 키가 없는 패널은 세션 전용이다.
 */
const STORAGE_KEYS: Partial<Readonly<Record<PanelName, string>>> = {
  palette: "af.paletteOpen",
  inspector: "af.inspectorOpen",
  source: "af.sourceOpen",
  // diagnostics: 세션 전용 — 진단은 지금 보는 문제이지 취향이 아니다(§1.6).
};

/** §1.1: 팔레트·인스펙터는 열린 채로, 소스 패널과 진단은 닫힌 채로 시작한다. */
const DEFAULTS: PanelState = { palette: true, inspector: true, source: false, diagnostics: false };

/**
 * `Mod+<키>` → 패널. **정확 일치 조회**라 분기 순서 함정이 없다(§1.1 · §2.1).
 * `alt+` 접두는 조합 자체를 다른 키로 만든다 — `b` 와 `alt+b` 는 서로 가려질 수 없다.
 */
const PANEL_SHORTCUTS: Readonly<Record<string, PanelName>> = {
  b: "palette",
  "alt+b": "inspector",
  "\\": "source",
};

/**
 * 눌린 키가 패널 토글인가. `Mod` 확인은 호출자 몫이다(다른 전역 단축키와 같은 게이트를 쓴다).
 * `code` 는 배열 독립 폴백이다([[keys]] 의 `normalizeKey`).
 */
export function panelForShortcut(key: string, alt: boolean, code = ""): PanelName | null {
  const combo = `${alt ? "alt+" : ""}${normalizeKey(key, code)}`;
  // `hasOwn` 이 필요하다 — 평범한 객체 리터럴 조회는 상속 멤버까지 해석해서
  // `panelForShortcut("constructor")` 가 `Object` 를 돌려준다(표 조회로 바꾸며 생긴 구멍).
  return Object.hasOwn(PANEL_SHORTCUTS, combo) ? PANEL_SHORTCUTS[combo]! : null;
}

function read(name: PanelName): boolean {
  const key = STORAGE_KEYS[name];
  if (key === undefined) return DEFAULTS[name]; // 세션 전용 패널
  try {
    const raw = globalThis.localStorage?.getItem(key);
    // `"1"`/`"0"` 만 인정한다 — 못 알아보는 값(구 포맷·손상)은 **기본값**으로 떨어져야 한다.
    // `raw === "1"` 만 쓰면 그런 값이 전부 "닫힘" 이 되어 기본값이 열림인 패널이 조용히 닫힌다.
    if (raw === "1") return true;
    if (raw === "0") return false;
    return DEFAULTS[name];
  } catch {
    // 사파리 프라이빗 모드 등에서 접근 자체가 던진다 — 기본값으로 조용히 동작한다.
    return DEFAULTS[name];
  }
}

/**
 * HMR 이 이 모듈을 갈아끼우면 모듈 스코프 상태가 재초기화된다 — localStorage 에 없는
 * **세션 전용** 값(진단 패널)은 그때 조용히 리셋된다(`panels.ts` 를 저장할 때마다 열려 있던
 * 진단 패널이 닫힌다). 개발 중에만 생기는 일이지만 이 저장소는 HMR 함정으로 오진한 이력이
 * 있어서(CodeMirror 확장 집합) 명시적으로 이어붙인다. 프로덕션 번들에는 이 분기가 없다.
 */
const hot = (import.meta as { hot?: { data: Record<string, unknown> } }).hot;

/**
 * §1.1: **최소 지원 해상도 1280×800. 그 미만이면 팔레트 자동 접힘.**
 *
 * 이건 사용자 취향이 아니라 **레이아웃 제약**이다 — 그래서 저장값(사용자 의도)을 덮지 않고
 * 별도 층으로 둔다. 화면에 보이는 값은 둘의 **파생**이다:
 *
 *   보이는 값 = 사용자 의도 && !(좁음 && 자동접힘 대상 && 사용자가 제약을 무시함)
 *
 * 왜 파생인가: 앞선 판본은 `setPanel(name, false, {persist: false})` 로 화면만 접었다. 그 방식도
 * **호출자가 임계값 진입 에지에서만 발화하면** 옳게 동작한다(리뷰가 실측했다). 하지만 (a) 넓어질
 * 때 되돌아오지 않고 — 창을 잠깐 좁혔다 넓히면 사용자가 닫지도 않은 팔레트가 사라진 채 남는다 —
 * (b) 정확성이 **호출자의 에지 가드**라는 구현 디테일에 걸린다. 나중에 누가 평범한 resize 리스너를
 * 쓰면 조용히 깨진다. 파생으로 두면 스토어가 그 성질을 **강제**한다.
 */
const AUTO_COLLAPSE: ReadonlySet<PanelName> = new Set(["palette"]);

/** §1.1 이 규정한 최소 지원 폭. 이 **미만**이 "좁음" 이다. */
export const MIN_SUPPORTED_WIDTH = 1280;

interface Internal {
  /** 사용자 의도 — localStorage 에 남는 쪽(키가 있는 패널만). */
  intent: PanelState;
  /** 지금 뷰포트가 최소 지원 폭 미만인가. 세션 전용. */
  narrow: boolean;
  /** 좁은 폭에서 사용자가 직접 열고 닫은 패널 — 제약보다 사용자가 우선한다. 세션 전용. */
  override: Readonly<Record<PanelName, boolean>>;
}

const NO_OVERRIDE: Internal["override"] = {
  palette: false,
  inspector: false,
  source: false,
  diagnostics: false,
};

let internal: Internal = (hot?.data.panels as Internal | undefined) ?? {
  intent: {
    palette: read("palette"),
    inspector: read("inspector"),
    source: read("source"),
    diagnostics: read("diagnostics"),
  },
  narrow: false,
  override: NO_OVERRIDE,
};

function derive(st: Internal): PanelState {
  const of = (name: PanelName): boolean =>
    st.intent[name] && !(st.narrow && AUTO_COLLAPSE.has(name) && !st.override[name]);
  return {
    palette: of("palette"),
    inspector: of("inspector"),
    source: of("source"),
    diagnostics: of("diagnostics"),
  };
}

let effective: PanelState = derive(internal);

const listeners = new Set<() => void>();

export function subscribePanels(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * `useSyncExternalStore` 계약: 값이 안 바뀌었으면 **같은 참조**를 돌려줘야 한다(안 그러면 매 렌더
 * 재구독 + 경고). 그래서 아래 `commit` 이 파생값이 실제로 달라졌을 때만 새 객체를 내놓는다.
 */
export function getPanels(): PanelState {
  return effective;
}

/** 내부 상태를 바꾸고, **보이는 값이 달라졌을 때만** 새 참조 + 알림. */
function commit(next: Internal): void {
  internal = next;
  if (hot !== undefined) hot.data.panels = internal;
  const nextEffective = derive(next);
  const same = (Object.keys(nextEffective) as PanelName[]).every((k) => nextEffective[k] === effective[k]);
  if (same) return;
  effective = nextEffective;
  for (const l of listeners) l();
}

/**
 * 사용자 조작. **보이는 값**을 기준으로 뒤집고, 좁은 폭이면 제약을 무시했다고 기록한다 —
 * 안 그러면 좁은 폭에서 툴바 버튼이 아무 일도 안 하는 것처럼 보인다(파생값이 제약에 다시 눌린다).
 */
export function setPanel(name: PanelName, open: boolean): void {
  if (effective[name] === open && internal.intent[name] === open) return;
  const key = STORAGE_KEYS[name];
  if (key !== undefined) {
    try {
      globalThis.localStorage?.setItem(key, open ? "1" : "0");
    } catch {
      // 저장 실패는 무시 — 이 세션 동안은 동작하고 다음 세션에 기본값으로 돌아간다.
    }
  }
  commit({
    ...internal,
    intent: { ...internal.intent, [name]: open },
    override: internal.narrow ? { ...internal.override, [name]: true } : internal.override,
  });
}

/**
 * 뷰포트가 최소 지원 폭 미만인지 알린다(§1.1). **사용자 설정을 쓰지 않는다** — 창을 잠깐 좁혔다고
 * 저장된 취향이 지워지면 안 된다.
 *
 * 좁아질 때 override 를 지운다 — 제약이 매 진입마다 다시 적용돼야 한다(사용자가 지난번에 무시한
 * 것이 영구 면제가 되면 그 창 크기에서 다시 눌리는 일이 없어진다). 같은 값 재지정은 no-op 이라
 * resize 가 연발해도 리렌더가 늘지 않는다.
 */
export function setViewportNarrow(narrow: boolean): void {
  if (internal.narrow === narrow) return;
  commit({ ...internal, narrow, override: narrow ? NO_OVERRIDE : internal.override });
}

export function togglePanel(name: PanelName): void {
  setPanel(name, !effective[name]);
}

/**
 * 패널을 **명시적으로** 열거나 닫는다(토글이 아니다).
 *
 * 그룹으로 묶은 직후 인스펙터를 열어 라벨을 바로 고치게 하는 데 쓴다(#59) — 스펙의 "라벨 인라인
 * 편집 즉시 진입" 대체안이다. 이미 열려 있으면 아무 일도 하지 않으므로 토글로 대신할 수 없다.
 */
export function setPanelOpen(name: PanelName, open: boolean): void {
  if (effective[name] === open) return;
  setPanel(name, open);
}

// ── 소스 패널 폭 (§1.1 · #87) ─────────────────────────────────────

/**
 * §1.1: 소스 패널은 캔버스 영역의 **기본 40%, 드래그로 28~60%**. 값은 캔버스 셀(캔버스 + 소스 패널)
 * 폭에 대한 비율이다 — 픽셀로 저장하면 창 크기를 바꿨을 때 스펙의 범위를 벗어난다.
 */
export const SOURCE_FRACTION = { min: 0.28, max: 0.6, default: 0.4 } as const;

const SOURCE_FRACTION_KEY = "af.sourceFraction";

/**
 * 범위로 접는다. 숫자가 아닌 값(손상된 저장값·`NaN`)은 **기본값**이다 — 범위 끝으로 접으면 손상된
 * 저장값 하나가 패널을 60% 로 연다. 소수 셋째 자리에서 반올림해 저장값이 픽셀 노이즈를 들고 다니지 않게 한다.
 */
export function clampSourceFraction(f: number): number {
  if (!Number.isFinite(f)) return SOURCE_FRACTION.default;
  const clamped = Math.min(SOURCE_FRACTION.max, Math.max(SOURCE_FRACTION.min, f));
  return Math.round(clamped * 1000) / 1000;
}

/**
 * 분리선 드래그 → 새 비율. 분리선은 소스 패널의 **왼쪽 변**이라 왼쪽으로 끌수록 넓어진다.
 *
 * 출발점 기준으로 계산한다(프레임마다 누적하지 않는다). 누적하면 범위 끝에 닿은 뒤 더 끈 거리가
 * 버려져, 되돌아올 때 분리선이 포인터보다 먼저 움직인다.
 */
export function sourceFractionFromDrag(args: {
  startFraction: number;
  startX: number;
  x: number;
  /** 캔버스 셀 폭(px). 0 이하면 비율을 정할 수 없으니 출발값을 그대로 쓴다. */
  cellWidth: number;
}): number {
  const { startFraction, startX, x, cellWidth } = args;
  if (!(cellWidth > 0)) return clampSourceFraction(startFraction);
  return clampSourceFraction(startFraction + (startX - x) / cellWidth);
}

function readSourceFraction(): number {
  try {
    const raw = globalThis.localStorage?.getItem(SOURCE_FRACTION_KEY);
    return raw == null ? SOURCE_FRACTION.default : clampSourceFraction(Number(raw));
  } catch {
    return SOURCE_FRACTION.default;
  }
}

let sourceFraction: number = (hot?.data.sourceFraction as number | undefined) ?? readSourceFraction();

/** `useSyncExternalStore(subscribePanels, getSourceFraction)` 로 읽는다 — 원시값이라 같은-참조 계약이 자동이다. */
export function getSourceFraction(): number {
  return sourceFraction;
}

/**
 * 폭을 바꾼다. **`persist` 는 드래그가 끝날 때만** 켠다 — 프레임마다 localStorage 에 쓰면 동기 I/O 가
 * 드래그를 끊고, 중간값은 아무도 다시 읽지 않는다.
 */
export function setSourceFraction(f: number, opts: { persist?: boolean } = {}): void {
  const next = clampSourceFraction(f);
  if (opts.persist) {
    try {
      globalThis.localStorage?.setItem(SOURCE_FRACTION_KEY, String(next));
    } catch {
      // 저장 실패는 무시 — 이 세션 동안은 동작한다.
    }
  }
  if (next === sourceFraction) return;
  sourceFraction = next;
  if (hot !== undefined) hot.data.sourceFraction = next;
  for (const l of listeners) l();
}
