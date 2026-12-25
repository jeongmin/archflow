/**
 * 앱 테마 상태 — 03-ux §1.2 `설정 기어 | 테마(라이트/다크/시스템)`.
 *
 * ## `panels.ts` 와 같은 관례를 따른다
 *
 * 모듈 스코프 스토어 + `useSyncExternalStore`. React 트리 어디서든(상태바·설정 기어) 읽어야
 * 하는데 그 둘에 공통 조상 컨텍스트가 없다. `getSnapshot` 이 값이 안 바뀌었으면 **같은 참조**를
 * 돌려줘야 하므로(계약) 변경이 있을 때만 새로 굽는다.
 *
 * ## localStorage 에 남긴다
 *
 * 테마는 사람의 취향이고 세션마다 다시 고르게 하면 안 된다. 문서가 아니라 **사용자** 상태라
 * dirty 를 만들지 않는다(§10.1 이 뷰 상태에 대해 정한 것과 같은 결).
 */
import { installCssVars, resolveTheme } from "./cssVars.js";
import type { ThemeName } from "@archflow/core";

const KEY = "af.theme";
const NAMES: readonly ThemeName[] = ["light", "dark", "system"];

let current: ThemeName = "system";
const listeners = new Set<() => void>();

/** 저장된 값을 읽는다. 없거나 망가졌으면 `system` — OS 를 따르는 것이 가장 덜 놀랍다. */
export function loadTheme(): ThemeName {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw !== null && (NAMES as readonly string[]).includes(raw)) current = raw as ThemeName;
  } catch {
    // 사생활 보호 모드·차단 설정에서 던진다. 기본값으로 간다.
  }
  return current;
}

export function getTheme(): ThemeName {
  return current;
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 고른 테마를 적용·저장·통지한다. */
export function setTheme(name: ThemeName): void {
  if (name === current) return;
  current = name;
  installCssVars(name);
  try {
    localStorage.setItem(KEY, name);
  } catch {
    // 저장이 안 되면 이 세션에만 적용된다 — 기능을 막을 이유는 아니다.
  }
  for (const l of listeners) l();
}

/**
 * OS 설정이 바뀌면 `system` 일 때만 따라간다.
 *
 * 리스너를 **항상** 달아 둔다 — `system` 으로 나중에 전환할 수 있으므로 그때 다시 등록하는 것보다
 * 안에서 분기하는 편이 상태가 하나 적다. 앱 수명과 같이 가는 리스너 하나다.
 */
export function watchSystemTheme(): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  const onChange = (): void => {
    if (current !== "system") return;
    installCssVars("system");
    for (const l of listeners) l();
  };
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/** 지금 실제로 그려지고 있는 것 — `system` 을 푼 값. 상태바 표시에 쓴다. */
export function effectiveTheme(): Exclude<ThemeName, "system"> {
  return resolveTheme(current);
}
