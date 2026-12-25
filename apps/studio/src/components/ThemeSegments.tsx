import { useSyncExternalStore } from "react";
import type { ThemeName } from "@archflow/core";
import { effectiveTheme, getTheme, setTheme, subscribeTheme } from "../theme.js";
import { seg, segRadius } from "./inspectorShell.js";

/** §1.2 테마 항목. 라벨은 짧은 우리말로 — 툴바의 `흐리게`·`접기/펼치기` 와 같은 결이다. */
const THEME_SEGMENTS: readonly { name: ThemeName; label: string; hint: string }[] = [
  { name: "light", label: "Light", hint: "Light theme" },
  { name: "dark", label: "Dark", hint: "Dark theme" },
  { name: "system", label: "System", hint: "Follow the OS setting" },
];

/**
 * 테마 전환(§1.2) — 상태바와 설정 기어가 함께 쓴다.
 *
 * **기어가 생긴 뒤에도 상태바에 남긴다.** 처음에는 드롭다운이었는데 켜고 끄는 데 두 번 클릭이 걸린다는
 * 사용자 지적으로 세그먼트가 됐다. 기어 안으로만 옮기면 그 두 번이 돌아온다.
 *
 * 두 칸(`밝게`/`어둡게`)으로 줄이면 클릭은 같지만 §1.2 가 요구하는 `시스템` 을 잃는다 — OS 를
 * 따르는 것이 기본값이라 그 자리를 없앨 수 없다.
 *
 * `aria-pressed` 로 현재 상태를 읽어 준다. 세그먼트는 시각적으로만 활성을 표시하므로 스크린리더가
 * 색을 못 본다.
 */
export function ThemeSegments() {
  const name = useSyncExternalStore(subscribeTheme, getTheme);
  return (
    <span
      role="group"
      aria-label="Theme"
      title={`Theme (drawing in ${effectiveTheme()} now)`}
      style={{ display: "inline-flex" }}
    >
      {THEME_SEGMENTS.map((item, i) => (
        <button
          key={item.name}
          type="button"
          aria-pressed={item.name === name}
          title={item.hint}
          onClick={() => setTheme(item.name)}
          style={{ ...seg(item.name === name, true), ...segRadius(i, THEME_SEGMENTS.length) }}
        >
          {item.label}
        </button>
      ))}
    </span>
  );
}
