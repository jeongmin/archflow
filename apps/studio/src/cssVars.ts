/**
 * 크롬 토큰 → CSS 커스텀 프로퍼티.
 *
 * 정본은 [[tokens]] 의 리터럴 램프(`LIGHT`·`DARK`)다. DOM 크롬은 `var(--af-…)` 문자열을 쓰므로
 * (`INK.strong` 등이 그 문자열이다) **여기서 `:root` 를 갈아 끼우면 테마가 바뀐다** — 컴포넌트를
 * 한 줄도 안 고친다. 처음 마이그레이션은 리터럴을 직접 import 했다가 176곳이 라이트에 굳는 것을
 * 발견해 이 구조로 바꿨다.
 *
 * 왜 CSS 를 정본으로 삼지 않았나: `packages/export` 가 SVG 문자열을 만들어 커스텀 프로퍼티를
 * 해석할 수 없다. 리터럴이 필요한 소비자가 있으면 TS 가 정본이어야 한다.
 */
import { chromeFor, cssVarName, type ChromeTokens, type ThemeName } from "@archflow/core";

/**
 * `--af-surface-canvas` 처럼 평면화한다 — CSS 에는 중첩이 없다.
 *
 * 이름은 [[tokens]] `cssVarName` 이 만든다 — 컴포넌트가 참조하는 이름과 여기서 심는 이름이 **같은
 * 함수**에서 나와야 한다. 카멜케이스를 한쪽만 접었다가 색이 통째로 사라진 적이 있다.
 */
function flatten(obj: Record<string, unknown>, prefix: string, out: [string, string][]): void {
  for (const [k, v] of Object.entries(obj)) {
    const name = cssVarName(prefix, k);
    if (typeof v === "object" && v !== null) flatten(v as Record<string, unknown>, name, out);
    else out.push([name, String(v)]);
  }
}

/** 램프를 `--af-*` 쌍으로. 가드 테스트가 이 목록으로 이름 집합을 검사한다. */
export function cssVarPairs(theme: ChromeTokens): [string, string][] {
  const out: [string, string][] = [];
  flatten(theme as unknown as Record<string, unknown>, "--af", out);
  return out;
}

/** `system` 을 실제 값으로 푼다. `matchMedia` 가 없는 환경(구형·비브라우저)은 라이트다. */
export function resolveTheme(name: ThemeName): Exclude<ThemeName, "system"> {
  if (name !== "system") return name;
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/**
 * `:root` 에 주입한다. 앱 부팅에서 한 번, 테마가 바뀔 때마다 다시 부른다.
 *
 * `color-scheme` 도 함께 세운다 — 그게 없으면 스크롤바·기본 폼 컨트롤이 라이트로 남아 어두운
 * 화면에 흰 막대가 뜬다.
 */
export function installCssVars(name: ThemeName = "light", root: HTMLElement = document.documentElement): void {
  const resolved = resolveTheme(name);
  for (const [k, v] of cssVarPairs(chromeFor(resolved))) root.style.setProperty(k, v);
  root.style.colorScheme = resolved;
}
