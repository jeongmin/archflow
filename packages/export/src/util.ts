/**
 * export 공용 유틸 — 결정적 문자열 직렬화 헬퍼. DOM/난수/타임스탬프 무의존.
 */
import type { ThemeDef } from "@archflow/core";
import { DEFAULT_THEME, normalizeDash } from "@archflow/core";

// 글자 폭 어림·여백·아이콘 치수는 core 가 소유한다 — 라벨 자동 폭(resolve)과 lint 가 같은 식을 쓴다.
export { estimateTextWidth, NODE_PAD, ICON_SIZE } from "@archflow/core";

/** scene 외곽 여백 기본값 (06-export §3 CompileOptions.padding 기본 24) */
export const DEFAULT_PADDING = 24;
/**
 * 컨테이너 inside 헤더 스트립 높이 — 스트립 rect·아이콘 중심·텍스트 baseline 용.
 *
 * > [!warning] `@archflow/layout` 의 `contentOffset` 과 **공유하지 말 것** — 값이 같아도 다른 양이다.
 * > 좌표계가 쓰는 값은 `headerHeight + padding.t`(기본 44)이고 이건 **렌더 치수**(28) 단독으로
 * > padding 과 무관하며 sublabel 가산도 하지 않는다. `contentOffset` 으로 바꾸면 스트립이 padding
 * > 만큼 커진다(= 동작 변경). 게다가 이 패키지는 layout 을 의존하지 않고, 추가하면 elkjs 가 들어와
 * > 06-export 의 "ELK 전부 미포함" 예산과 충돌한다. #35 에서 좌표계 2곳만 통합했다.
 */
export const HEADER_H = 28;

/** XML 텍스트 콘텐츠 이스케이프 */
export function escText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** XML 속성값(쌍따옴표) 이스케이프 */
export function escAttr(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 결정적 숫자 직렬화 — 소수 2자리 반올림, -0 제거 */
export function num(x: number): string {
  if (!Number.isFinite(x)) return "0";
  const r = Math.round(x * 100) / 100;
  return String(Object.is(r, -0) ? 0 : r);
}

/** 테마 오버라이드를 기본 테마 위에 병합 */
export function mergeTheme(theme?: ThemeDef): Required<ThemeDef> {
  return { ...DEFAULT_THEME, ...(theme ?? {}) };
}

/** SVG stroke-dasharray 문자열 ("" 이면 solid) */
export function dashArray(dash: string | undefined): string {
  return normalizeDash(dash);
}

/**
 * `<script type="application/json">` 안에 넣을 JSON 을 안전화 — `<` 를 전부
 * 유니코드 escape 로. `</script>`·`<!--` breakout 을 원천 차단하며 JSON.parse 시 원문 복원.
 */
export function jsonForScript(json: string): string {
  return json.replace(/</g, "\\u003c");
}

/** `<script type="text/plain">` 안의 원문(YAML 등) breakout 최소 방어 */
export function textForScript(text: string): string {
  return text.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
}
