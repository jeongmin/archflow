/**
 * 디자인 토큰 드리프트 가드.
 *
 * `schema.sync.test.ts` 가 core SCHEMA ↔ 루트 JSON 을 강제하는 것과 같은 장치다. 이 리포는 값이
 * 두 곳에 적히면 한쪽만 고쳐지는 것을 반복해서 겪었다(#83 · #84 · 진단 카탈로그 · Alt 재배정).
 * 토큰은 정의상 여러 곳이 참조하는 값이라 가드가 없으면 같은 일이 또 생긴다.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { chromeFor, DARK, LIGHT } from "@archflow/core";
import { cssVarPairs, resolveTheme } from "./cssVars.js";

const here = dirname(fileURLToPath(import.meta.url));

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

describe("라이트·다크 램프가 같은 구조다", () => {
  it("키 집합이 정확히 같다 — 한쪽에만 토큰이 늘면 그 자리가 테마에서 빈다", () => {
    const keys = (o: unknown, p = ""): string[] =>
      typeof o === "object" && o !== null
        ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}.${k}`))
        : [p];
    expect(keys(DARK).sort()).toEqual(keys(LIGHT).sort());
  });

  it("모든 값이 비지 않은 문자열이다", () => {
    for (const [name, pairs] of [
      ["light", cssVarPairs(LIGHT)],
      ["dark", cssVarPairs(DARK)],
    ] as const) {
      for (const [k, v] of pairs) expect(v.trim(), `${name} ${k}`).not.toBe("");
    }
  });

  it("**다크가 라이트의 복사가 아니다** — 색은 전부 다르고 서체는 공유한다", () => {
    const color = (pairs: [string, string][]) => pairs.filter(([k]) => !k.startsWith("--af-font"));
    const l = new Map(color(cssVarPairs(LIGHT)));
    for (const [k, v] of color(cssVarPairs(DARK))) expect(v, k).not.toBe(l.get(k));
    // 서체는 테마와 무관하다 — 두 램프가 같은 값을 공유해야 한다.
    expect(DARK.font).toEqual(LIGHT.font);
  });

  it("chromeFor 가 이름을 램프로 옮긴다", () => {
    expect(chromeFor("light")).toBe(LIGHT);
    expect(chromeFor("dark")).toBe(DARK);
  });
});

describe("CSS 변수 이름", () => {
  it("전부 `--af-` 로 시작하고 중첩이 하이픈으로 평면화된다", () => {
    const names = cssVarPairs(LIGHT).map(([k]) => k);
    for (const n of names) expect(n).toMatch(/^--af(-[a-z]+)+$/);
    expect(names).toContain("--af-surface-canvas");
    expect(names).toContain("--af-state-danger-bg");
    expect(names).toContain("--af-font-ui");
  });

  it("이름이 중복되지 않는다", () => {
    const names = cssVarPairs(LIGHT).map(([k]) => k);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("resolveTheme", () => {
  it("light·dark 는 그대로", () => {
    expect(resolveTheme("light")).toBe("light");
    expect(resolveTheme("dark")).toBe("dark");
  });

  it("matchMedia 가 없으면 system 은 light — 구형·비브라우저 방어", () => {
    // 이 테스트 환경(vitest node)에는 window 가 없다. 그 경로를 그대로 태운다.
    expect(resolveTheme("system")).toBe("light");
  });
});

/**
 * **하드코딩 hex 가 다시 늘어나면 여기서 막는다.**
 *
 * 마이그레이션 전 실측 176개(서로 다른 값 26개)를 0으로 만들었다. 예외는 `styles.css` 의 FOUC
 * 폴백 셋뿐이고 그것은 아래 절이 따로 잠근다.
 */
describe("studio 에 하드코딩 색이 없다", () => {
  const files = walk(here).filter((f) => !/\.test\.tsx?$/.test(f) && !f.endsWith("tokens.ts"));

  it("소스 어디에도 hex 리터럴이 없다", () => {
    const offenders: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, "utf-8");
      for (const line of src.split("\n")) {
        // 주석은 뺀다 — 문서에 옛 값을 인용하는 자리가 있다(왜 바꿨는지 적으려면 필요하다).
        const code = line.replace(/\/\/.*$/, "").replace(/^\s*\*.*$/, "");
        const hit = /#[0-9a-fA-F]{3,8}\b/.exec(code);
        if (hit !== null) offenders.push(`${f.slice(here.length + 1)}: ${hit[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("`rgba(` 리터럴도 없다 — 반투명도 토큰이다", () => {
    const offenders: string[] = [];
    for (const f of files) {
      for (const line of readFileSync(f, "utf-8").split("\n")) {
        const code = line.replace(/\/\/.*$/, "").replace(/^\s*\*.*$/, "");
        // 그림자는 예외다 — 색이 아니라 깊이 표현이고 토큰 어휘에 없다(아래 주석 참조).
        if (/rgba\(/.test(code) && !/boxShadow|box-shadow|shadow/.test(line)) offenders.push(`${f.slice(here.length + 1)}: ${code.trim()}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

/**
 * **대비 하한.** 램프를 만질 때 이 테스트가 없으면 조용히 읽을 수 없는 글자가 생긴다 — 실측으로
 * 라이트의 `ink.faint` 가 slate-400 이었을 때 흰 패널 대비 **2.56** 이었다(UI 하한 3.0 미달).
 *
 * 기준은 WCAG 2.1: 본문 글자 4.5, 큰 글자·UI 요소 3.0. 힌트(`faint`)는 작은 글자라 4.5 를 노리고
 * 싶지만 `muted`(4.76)보다 옅어야 하는 제약이 있어 라이트에서는 3.0 하한만 요구한다.
 */
describe("대비 하한 (WCAG 2.1)", () => {
  const lin = (c: number): number => {
    const x = c / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  const lum = (hex: string): number => {
    const h = hex.replace("#", "");
    const n = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16));
    return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
  };
  const ratio = (a: string, b: string): number => {
    const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (hi! + 0.05) / (lo! + 0.05);
  };

  for (const [name, T] of [["라이트", LIGHT], ["다크", DARK]] as const) {
    describe(name, () => {
      it("본문·중간·보조 글자는 두 표면 모두에서 AA(4.5) 이상", () => {
        for (const surface of [T.surface.panel, T.surface.canvas]) {
          for (const ink of [T.ink.strong, T.ink.body, T.ink.muted]) {
            expect(ratio(ink, surface), `${ink} on ${surface}`).toBeGreaterThanOrEqual(4.5);
          }
        }
      });

      it("힌트 글자는 UI 하한(3.0) 이상 — 그리고 보조보다 **옅다**(위계)", () => {
        for (const surface of [T.surface.panel, T.surface.canvas]) {
          expect(ratio(T.ink.faint, surface), `faint on ${surface}`).toBeGreaterThanOrEqual(3);
          expect(ratio(T.ink.faint, surface)).toBeLessThan(ratio(T.ink.muted, surface));
        }
      });

      it("강조 위 글자와 강조색 자체가 AA 이상", () => {
        expect(ratio(T.ink.inverse, T.accent.base)).toBeGreaterThanOrEqual(4.5);
        expect(ratio(T.accent.base, T.surface.panel)).toBeGreaterThanOrEqual(4.5);
      });

      it("상태 램프의 글자가 자기 배경에서 AA 이상", () => {
        expect(ratio(T.state.danger.text, T.state.danger.bg)).toBeGreaterThanOrEqual(4.5);
        expect(ratio(T.state.warn.text, T.state.warn.bg)).toBeGreaterThanOrEqual(4.5);
        expect(ratio(T.state.ok.text, T.surface.panel)).toBeGreaterThanOrEqual(4.5);
      });
    });
  }
});

describe("styles.css 의 FOUC 폴백이 토큰과 같다", () => {
  const css = readFileSync(resolvePath(here, "styles.css"), "utf-8");

  /**
   * 모듈 스크립트는 defer 라 CSS 가 먼저 적용되고 그 순간 `--af-*` 가 없다. `body` 의 세 값만
   * 폴백을 함께 적는데, 값을 두 번 적는 것은 드리프트의 씨앗이므로 여기서 강제한다.
   */
  it("본문 글자·캔버스 배경 폴백이 라이트 램프와 일치한다", () => {
    expect(css).toContain(`var(--af-ink-strong, ${LIGHT.ink.strong})`);
    expect(css).toContain(`var(--af-surface-canvas, ${LIGHT.surface.canvas})`);
  });

  it("서체 폴백이 라이트 램프와 일치한다", () => {
    // CSS 는 줄바꿈·들여쓰기가 섞이므로 공백을 접어서 비교한다.
    const flat = css.replace(/\s+/g, " ");
    expect(flat).toContain(`var( --af-font-ui, ${LIGHT.font.ui} )`.replace(/\s+/g, " "));
  });

  it("그 셋 말고는 css 에 hex 가 없다", () => {
    const hexes = css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(hexes.sort()).toEqual([LIGHT.ink.strong, LIGHT.surface.canvas].sort());
  });
});
