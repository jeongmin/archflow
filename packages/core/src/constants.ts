import type { Defaults, KindDef, VariantDef, ThemeDef } from "./types.js";
import { LIGHT } from "./tokens.js";

/** [R3] 노드/뷰 id 패턴 */
export const ID_RE = /^[a-z][a-z0-9_-]{0,63}$/;

/**
 * 문서 테마 기본값 — 사용자가 YAML `theme:` 로 덮어쓸 수 있는 값들이다. 앱 크롬 토큰은 다른
 * 층이다([[tokens]] 머리 주석의 표 참조). **리터럴 램프를 참조한다** — export SVG 는 CSS 변수를
 * 해석할 수 없다.
 *
 * 세 값이 크롬·스펙과 어긋나 있었고 그 차이가 **사용자에게 보였다**(디자인 시스템 정리, 2026-08-13):
 *
 * | | 이전 | 지금 | 근거 |
 * |---|---|---|---|
 * | `background` | `#f8fafc` | `LIGHT.surface.canvas` (`#f7f8fa`) | 03-ux §10 이 캔버스 배경으로 못 박은 값. 화면은 그것을 쓰고 export 만 달랐다 |
 * | `font` | `"Segoe UI", system-ui` | `LIGHT.font.ui` | 화면과 export 의 서체가 서로 달랐다 |
 * | `selectionColor` | `#3b82f6` | `LIGHT.accent.base` (`#2563eb`) | 03-ux §3.2·§10 이 선택·활성색으로 못 박은 값 |
 *
 * > [!warning] `selectionColor` 는 **이름이 틀렸다**
 * > export 가 이 값을 쓰는 자리는 선택이 아니라 **강조 링**(`focus: highlight`, §5.1)이다 — 선택은
 * > 세션 상태라 export 에 나오지 않는다. 이름을 고치려면 문서 필드라 W305 디프리케이션 사이클이
 * > 필요하다(#83 과 같은 절차). 이번에는 값만 맞추고 이름은 백로그로 넘겼다.
 */
export const DEFAULT_THEME: Required<ThemeDef> = {
  background: LIGHT.surface.canvas,
  font: LIGHT.font.ui,
  fontSize: 13,
  edgeColor: "#6b7280",
  dimOpacity: 0.15,
  selectionColor: LIGHT.accent.base,
};

export const DEFAULTS: Required<Defaults> = {
  node: { variant: "default" },
  edge: { kind: "default", routing: "orthogonal" },
  /**
   * 배치 기본값.
   *
   * 2026-09-17 에 네 값을 함께 키웠다. 사용자 보고: *"컴포넌트들 간격이 너무 가깝고 전반적으로
   * 렌더링 되었을 때 조화롭지 않고 답답한 느낌"*. 실측이 그 느낌의 출처를 짚었다 — 카드가
   * 160×84 인데 컨테이너 안쪽 여백이 **16** 이었다. 카드 높이의 5분의 1도 안 되는 여백이라
   * 카드가 벽에 눌린 것처럼 보인다.
   *
   * | | 이전 | 지금 | 근거 |
   * |---|---|---|---|
   * | `padding` | 16 | **24** | 카드 높이(84)의 약 3.5분의 1. 8의 배수라 격자와도 맞는다 |
   * | `gap` | 24 | **32** | 형제 사이가 컨테이너 벽보다 넉넉해야 묶음이 하나로 읽힌다 |
   * | `nodeSpacing` | 48 | **64** | 같은 레이어의 이웃. 카드 폭(160)의 0.4배 |
   * | `layerSpacing` | 80 | **104** | 엣지가 지나는 길이라 노드 사이보다 넓어야 한다 |
   *
   * 비율을 유지한 채 함께 키운 것이 요점이다. 하나만 키우면 위계가 무너진다 — 예컨대 `padding`
   * 만 키우면 컨테이너가 자식보다 헐거워져 묶음이 흩어져 보인다.
   */
  layout: {
    direction: "RIGHT",
    nodeSpacing: 64,
    layerSpacing: 104,
    gap: 32,
    padding: 24,
  },
};

/** 내장 kind 1종 [R5] */
export const BUILTIN_KINDS: Record<string, Required<KindDef>> = {
  default: {
    label: "default",
    color: "#6b7280",
    dash: "solid",
    width: 1.5,
    arrowStart: "none",
    arrowEnd: "arrow",
    routing: "orthogonal",
    animated: false,
  },
};

/** 내장 variant 4종 (오버라이드 가능) */
export const BUILTIN_VARIANTS: Record<string, VariantDef> = {
  default: {},
  container: { fill: "rgba(255,255,255,0.55)", stroke: "#b9c6da", headerFill: "#eef2ff" },
  band: { fill: "#eef2ff", opacity: 0.5 },
  external: { strokeDash: "dashed" },
};

/** [R15] 리프 auto / collapsed 카드 기본 크기 */
export const DEFAULT_NODE_SIZE = { w: 160, h: 84 } as const;
