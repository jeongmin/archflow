/**
 * 앱 크롬 디자인 토큰 — **문서 테마와 다른 층이다.**
 *
 * ## 두 층을 가르는 선
 *
 * 이 리포에는 시각 상수가 원래 두 종류 있었는데 한쪽만 정본이 있었다.
 *
 * | 층 | 소유자 | 사용자가 바꿀 수 있나 | 어디에 나오나 |
 * |---|---|:---:|---|
 * | **문서 테마** | `DEFAULT_THEME`·`BUILTIN_VARIANTS`([[constants]]) | ✅ YAML `theme:` | 다이어그램 내용 — 캔버스·export 양쪽 |
 * | **앱 크롬**(이 파일) | 앱 | ❌ | 툴바·패널·인스펙터·상태바·오버레이 |
 *
 * 섞으면 안 된다: 사용자가 `theme.background` 를 바꿨다고 툴바 색이 따라 바뀌면 안 된다.
 * 반대로 크롬 토큰이 export SVG 에 새어 들어가도 안 된다(export 에는 툴바가 없다).
 *
 * ## 왜 core 인가
 *
 * 크롬 토큰을 쓰는 곳이 `apps/studio`(대부분)와 `packages/react`(선택 링·리사이즈 핸들)다. 앱은
 * 패키지가 의존할 수 없으므로 공유 자리가 필요하고, core 는 **이미 시각 상수를 소유한다**
 * (`DEFAULT_THEME`·`BUILTIN_VARIANTS`). 04-architecture 가 core 를 "순수 TS, DOM 금지" 로 규정한
 * 것과도 어긋나지 않는다 — 이 파일은 문자열 상수뿐이고 DOM 을 모른다.
 *
 * ## 값이 아니라 **역할**로 이름 짓는다
 *
 * 마이그레이션 전 실측: studio 에 하드코딩 hex **176개, 서로 다른 값 26개**. 대부분은 Tailwind
 * slate 램프를 손으로 쓴 것이라 값 자체는 나쁘지 않았다. 문제는 **같은 뜻에 두 값**이 붙은 자리다:
 *
 * - 강조 배경: `#eff6ff`(blue-50, 드롭 대상)와 `#eef2ff`(indigo-50, 활성 토글)
 * - 주의 램프: amber(`#fef3c7`/`#f59e0b`)와 orange(`#fff7ed`/`#f97316`) — 둘 다 "주의" 다
 * - 주의 테두리: 거기에 `#fcd34d` 가 셋째
 *
 * 역할 이름을 쓰면 그런 편차가 생길 자리가 없어진다. `surface.raised` 는 하나뿐이다.
 *
 * ## 두 벌로 내보낸다 — 리터럴과 `var()`
 *
 * | 내보내는 것 | 값 | 쓰는 곳 |
 * |---|---|---|
 * | `LIGHT` · `DARK` | 리터럴 hex | export SVG(CSS 변수를 해석 못 한다) · CSS 변수 생성 |
 * | `SURFACE`·`INK`·`LINE`·`ACCENT`·`STATE`·`FONT` | `var(--af-…)` 문자열 | **DOM 크롬 전부** |
 *
 * DOM 쪽이 `var()` 를 쓰는 것이 핵심이다. 리터럴을 직접 import 하면 그 값이 컴포넌트에 **굳어서**
 * 테마를 바꿀 수 없다 — 처음 마이그레이션이 그렇게 됐다가 다크 테마를 붙이는 순간 176곳이 라이트에
 * 고정돼 있는 것을 발견했다. 지금은 `:root` 의 변수를 갈아 끼우면 끝난다.
 *
 * `RADIUS` 만 숫자로 남는다 — `borderRadius: 6` 처럼 숫자를 요구하는 자리가 있어 `var()` 문자열로는
 * 못 쓴다. 테마가 모서리를 바꾸지도 않는다.
 */

/** 크롬 토큰의 모양. 라이트·다크가 같은 구조를 갖도록 강제한다. */
export interface ChromeTokens {
  surface: { canvas: string; panel: string; raised: string; sunken: string; overlay: string };
  ink: { strong: string; body: string; muted: string; faint: string; inverse: string };
  line: { hairline: string; border: string; onAccent: string };
  /** 위계 — 색이 아니라 **깊이**다. 실측: 그림자 8개 값이 3개 위계를 표현하고 있었다. */
  elevation: { low: string; mid: string; high: string };
  accent: { base: string; soft: string; wash: string; edge: string };
  state: {
    danger: { bg: string; line: string; text: string; strong: string };
    warn: { bg: string; line: string; text: string };
    ok: { text: string };
  };
  font: { ui: string; mono: string };
}


/** 모서리 — 컨트롤과 패널이 같은 어휘를 쓰게. 테마가 바꾸지 않으므로 숫자 그대로다. */
export const RADIUS = { sm: 3, md: 6, lg: 8 } as const;

/**
 * 라이트 램프 — **리터럴**. CSS 변수의 생성 입력이고 export SVG 가 직접 쓴다.
 *
 * 마이그레이션 전 실측: studio 에 하드코딩 hex **176개, 서로 다른 값 26개**. 대부분 Tailwind slate
 * 램프를 손으로 쓴 것이라 값 자체는 나쁘지 않았다. 문제는 **같은 뜻에 두 값**이 붙은 자리였고,
 * 역할 이름으로 접으면서 아래 9건이 사라졌다:
 *
 * - 강조 배경: `#eff6ff`(blue-50) · `#eef2ff`(indigo-50) → `accent.soft`
 * - 주의 램프: amber(`#fef3c7`/`#f59e0b`) · orange(`#fff7ed`/`#f97316`) · `#fcd34d` → `state.warn`
 * - 주의 글자: `#92400e` · `#9a3412` → `state.warn.text`
 * - 중간 글자: `#334155` · `#475569` → `ink.body`/`ink.muted`
 * - 초록: `#15803d` · `#16a34a` → `state.ok.text`
 * - 위험 글자: `#b91c1c` · `#991b1b` → `state.danger.text`
 */
export const LIGHT: ChromeTokens = {
  surface: {
    /** 캔버스 바닥. 03-ux §10 이 못 박은 값이다. */
    canvas: "#f7f8fa",
    /** 패널·카드·입력칸. */
    panel: "#ffffff",
    /** 호버·미묘한 들어올림. */
    raised: "#f8fafc",
    /** 가라앉은 면 — 단축키 칩·비활성 트랙. */
    sunken: "#f1f5f9",
    /**
     * 캔버스 **위에 뜨는** 반투명 패널 — 브레드크럼 알약, 모드 안내 칩.
     *
     * 반투명이라야 아래 다이어그램이 비쳐서 오버레이가 "떠 있다" 고 읽힌다. 불투명하게 하면 그
     * 자리의 노드가 사라진 것처럼 보인다. 다크에서는 흰색이 아니라 **패널색**을 흐린다 — 그전에는
     * `rgba(255,255,255,0.92)` 가 하드코딩돼 있어 다크에서 흰 알약이 됐을 자리다.
     */
    overlay: "rgba(255, 255, 255, 0.92)",
  },
  ink: {
    strong: "#0f172a",
    body: "#334155",
    /**
     * 캡션·읽기 전용 보조 설명.
     *
     * slate-500(`#64748b`)이었는데 흰 패널에서는 4.76 으로 AA 를 넘고 **약간 회색인 캔버스에서는
     * 4.478** 로 간신히 미달이었다(실측 — 대비 테스트가 잡았다). 표면이 둘이면 둘 다에서 통과해야
     * 한다. 한 단 진하게 내려 패널 5.10 · 캔버스 4.80 이 됐고 `body`(10.35)보다는 여전히 옅다.
     */
    muted: "#616f85",
    /**
     * 힌트·플레이스홀더.
     *
     * slate-400(`#94a3b8`)이었는데 흰 패널 대비 **2.56** 으로 UI 하한(3.0)에도 못 미쳤다(실측).
     * 힌트도 사람이 읽는 글자다. 패널 3.71 · 캔버스 3.49 로 올리면서 `muted`(4.76)보다는 여전히
     * 옅게 남겨 위계를 지켰다 — 그 창이 좁아서 값을 손으로 찾았다.
     */
    faint: "#788697",
    inverse: "#ffffff",
  },
  line: {
    /** 섹션 구분 — 있는 줄 모르게. */
    hairline: "#e2e8f0",
    /** 컨트롤 테두리 — 만질 수 있는 것의 윤곽. */
    border: "#cbd5e1",
    /** 강조로 채운 면 위의 실선 — 활성 팔레트 타일 테두리처럼. */
    onAccent: "rgba(255, 255, 255, 0.5)",
  },
  elevation: {
    /** 쉬고 있는 카드 — 있는 줄 모르게. */
    low: "0 1px 2px rgba(15, 23, 42, 0.06)",
    /** 들어올린 것 — 팔레트 타일 드래그, 툴바 버튼 호버. */
    mid: "0 2px 8px rgba(15, 23, 42, 0.12)",
    /** 떠 있는 것 — 드롭다운·메뉴. */
    high: "0 4px 12px rgba(15, 23, 42, 0.16)",
  },
  accent: {
    /** 03-ux §10 "뷰 칩 활성색" · §3.2 선택 링과 같은 값. */
    base: "#2563eb",
    soft: "#eff6ff",
    /** 선택된 행 배경 — `base` 의 8%. 반투명이라 아래 표면이 비친다. */
    wash: "rgba(37, 99, 235, 0.08)",
    edge: "#c7d2fe",
  },
  state: {
    danger: { bg: "#fef2f2", line: "#fca5a5", text: "#b91c1c", strong: "#dc2626" },
    warn: { bg: "#fef3c7", line: "#f59e0b", text: "#92400e" },
    ok: { text: "#15803d" },
  },
  font: {
    /**
     * 세 곳이 세 답을 내고 있었다: 앱 CSS 는 `Inter, Pretendard`(둘 다 없어서 조용히 폴백), export
     * SVG 는 `"Segoe UI", system-ui`, 스펙(§10 목업 지시서)은 Inter/Pretendard. 화면과 산출물의
     * 서체가 실제로 달랐다.
     *
     * **웹폰트는 싣지 않는다.** 04-architecture 가 "내부망 폴더 복사 배포" 를 규정했고 CDN 은 그
     * 환경에서 조용히 실패한다 — 고치려는 문제를 재발시킨다. 번들링은 한글 커버리지 때문에
     * 메가바이트가 붙는다(Inter 에는 한글이 없다).
     *
     * 그래서 **스택을 한글까지 명시**한다. 로컬에 Inter·Pretendard 가 있으면 쓰고, 없으면 OS 의 UI
     * 서체로 간다. 한글 폴백을 브라우저 기본에 맡기지 않는 것이 요점이다 — UI 문구가 한국어라 그
     * 자리가 본문이다.
     */
    ui: 'Inter, Pretendard, -apple-system, BlinkMacSystemFont, "Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif',
    /** id·좌표·엣지 문자열처럼 **글자 폭이 의미를 갖는** 자리용. */
    mono: 'ui-monospace, SFMono-Regular, "Cascadia Mono", Menlo, Consolas, monospace',
  },
};

/**
 * 다크 램프 — §1.2 설정 기어가 약속한 `테마(라이트/다크/시스템)` 의 절반.
 *
 * ## 반전이 아니다
 *
 * 라이트 값을 뒤집으면 안 된다. 어두운 배경에서는 같은 대비비가 더 세게 보이고, 흰 배경의 검정
 * 글자를 그대로 뒤집은 순수 흰 글자는 눈이 부신다.
 *
 * - 표면이 순수 검정이 아니다 — 바닥이 `#000` 이면 카드가 떠 보이지 않아 위계를 색으로만 만들어야
 *   한다. slate-950~900 대역에서 네 단을 잡았다.
 * - 글자 최상단은 `#e8eef6` 로 흰색보다 한 단 낮춘다.
 * - 강조를 **한 단 밝게** 올린다(`#2563eb` → `#60a5fa`). 어두운 배경에서 blue-600 은 가라앉아 링이
 *   안 보인다.
 * - 상태 램프는 `bg`/`text` 의 관계가 뒤집힌다 — 배경은 채도를 죽여 어둡게, 글자는 밝게.
 *
 * ## 문서 테마는 건드리지 않는다
 *
 * `DEFAULT_THEME`(다이어그램 내용)은 라이트 그대로다. 다이어그램은 사용자가 export 해서 문서·발표에
 * 넣는 산출물이고 그 배경색은 문서가 정한다(YAML `theme:`). 앱 크롬만 어두워진다 — Figma·draw.io 도
 * 캔버스 콘텐츠를 앱 테마에 따라 바꾸지 않는다.
 */
export const DARK: ChromeTokens = {
  surface: {
    canvas: "#0b1120",
    panel: "#111a2b",
    raised: "#1a2537",
    sunken: "#0e1626",
    overlay: "rgba(17, 26, 43, 0.92)",
  },
  // `faint` 는 라이트와 같은 이유로 올렸다(패널 3.56 → 4.58). 다크는 여유가 있어 AA 까지 갔다.
  ink: { strong: "#e8eef6", body: "#c3cedd", muted: "#8b9bb0", faint: "#75849b", inverse: "#0b1120" },
  line: { hairline: "#1e2b3f", border: "#33415a", onAccent: "rgba(11, 17, 32, 0.45)" },
  /**
   * 다크의 그림자는 **더 세다.** 어두운 바닥에서 12% 검정은 안 보인다 — 위계가 사라지면 패널이
   * 캔버스에 붙어 보인다(다크 램프를 순수 검정으로 잡지 않은 것과 같은 이유다).
   */
  elevation: {
    low: "0 1px 2px rgba(0, 0, 0, 0.35)",
    mid: "0 2px 8px rgba(0, 0, 0, 0.45)",
    high: "0 6px 18px rgba(0, 0, 0, 0.55)",
  },
  accent: { base: "#60a5fa", soft: "#152740", wash: "rgba(96, 165, 250, 0.14)", edge: "#2d4a73" },
  state: {
    danger: { bg: "#2a1416", line: "#7f2226", text: "#fca5a5", strong: "#f87171" },
    warn: { bg: "#2a2110", line: "#7a5a12", text: "#fcd34d" },
    ok: { text: "#5ec98a" },
  },
  font: LIGHT.font,
};

/** 앱 테마 이름 — `system` 은 OS 설정을 따른다(§1.2 설정 기어). */
export type ThemeName = "light" | "dark" | "system";

/** 이름 → 리터럴 램프. `system` 은 호출자가 `prefers-color-scheme` 을 풀어서 넘긴다. */
export function chromeFor(name: Exclude<ThemeName, "system">): ChromeTokens {
  return name === "dark" ? DARK : LIGHT;
}

/**
 * 같은 구조를 `var(--af-…)` 문자열로 — **DOM 크롬이 쓰는 것**.
 *
 * 이름을 라이트 램프에서 기계적으로 만든다. 손으로 적으면 토큰을 추가할 때 한쪽만 늘어난다.
 */
/**
 * 카멜케이스 키 → 케밥 CSS 변수 이름. `onAccent` → `on-accent`.
 *
 * 생성(여기)과 주입([[cssVars]])이 **같은 함수를 써야 한다** — 한쪽만 케밥이면 컴포넌트가 참조하는
 * 이름과 `:root` 에 심긴 이름이 어긋나 색이 통째로 사라진다(가드 테스트가 이 실수를 잡았다).
 */
export function cssVarName(prefix: string, key: string): string {
  return `${prefix}-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
}

function varsLike(shape: ChromeTokens, prefix = "--af"): ChromeTokens {
  const walk = (obj: Record<string, unknown>, path: string): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      const name = cssVarName(path, k);
      out[k] = typeof v === "object" && v !== null ? walk(v as Record<string, unknown>, name) : `var(${name})`;
    }
    return out;
  };
  return walk(shape as unknown as Record<string, unknown>, prefix) as unknown as ChromeTokens;
}

const V = varsLike(LIGHT);

/** 앱 표면 — 아래에서 위로. 값은 `var()` 라 테마 스왑이 `:root` 에서 끝난다. */
export const SURFACE = V.surface;
/** 글자 — 진한 것부터. */
export const INK = V.ink;
/** 경계 — 굵기가 아니라 **세기**로 가른다. */
export const LINE = V.line;
/** 강조 — 선택·활성·포커스. */
export const ACCENT = V.accent;
/** 상태 — 위험·주의·정상. 각 램프가 `bg`/`line`/`text` 를 갖춰 배너·칩·인라인 경고가 같은 어휘를 쓴다. */
export const STATE = V.state;
/** 위계 — 색이 아니라 깊이. `boxShadow` 에 그대로 넣는다. */
export const ELEVATION = V.elevation;
/** 서체. */
export const FONT = V.font;

/** 크롬 토큰 전체(리터럴) — CSS 변수 생성과 가드 테스트가 이것을 순회한다. */
export const CHROME = LIGHT;
