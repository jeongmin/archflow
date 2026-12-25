/**
 * 라벨 가로 넘침 — 백로그 #48 결정 (c): **렌더러에 맡긴다**.
 *
 * clip 은 export 에서 틀린 답이다 — 정적 SVG 에는 툴팁이 없어 **잘린 글자를 읽을 방법이 없다**.
 * 대신 `textLength` + `lengthAdjust="spacingAndGlyphs"` 로 렌더러가 주어진 폭에 **압축**한다.
 * 아무것도 잘리지 않고, 우리가 폰트를 재지 않으므로 결정성(같은 입력 → 같은 바이트)이 유지된다.
 *
 * 붙이는 판정만 우리가 한다 — `textLength` 는 **정확한** 폭을 강제하므로 짧은 라벨에 붙이면
 * 글자가 상자 가득 늘어난다. 그래서 상수표 어림으로 "넘치는가" 만 가른다.
 */
import { describe, expect, it } from "vitest";
import { toSvg } from "./svg.js";
import { estimateTextWidth } from "./util.js";
import type { Scene, SceneNode, StyleOverride, HeaderDef } from "@archflow/core";

/** `export.test.ts` 의 빌더와 같은 모양 — frozen 타입을 전부 채운다. */
const mkStyle = (): Required<StyleOverride> => ({
  fill: "#ffffff",
  stroke: "#b9c6da",
  strokeWidth: 1.5,
  strokeDash: "solid",
  radius: 8,
  textColor: "#1e293b",
  subColor: "#64748b",
  headerFill: "#eef2ff",
  opacity: 1,
  shadow: false,
  icon: "",
  defaultSize: { w: 160, h: 84 },
});

const node = (over: Partial<SceneNode>): SceneNode =>
  ({
    id: "n",
    parentId: null,
    label: "L",
    rect: { x: 0, y: 0, w: 160, h: 60 },
    isContainer: false,
    collapsed: false,
    style: mkStyle(),
    dimmed: false,
    hidden: false,
    highlighted: false,
    ...over,
  }) as SceneNode;

const header = (align: Required<HeaderDef>["align"] = "start"): Required<HeaderDef> => ({
  show: true,
  place: "inside",
  align,
});

const scene = (n: SceneNode): Scene => ({
  nodes: [n],
  edges: [],
  bounds: { x: 0, y: 0, w: 400, h: 200 },
  revision: 1,
});

const fits = (svg: string): string[] => [...svg.matchAll(/textLength="([\d.]+)"/g)].map((m) => m[1]!);

describe("estimateTextWidth — 상수표 어림", () => {
  it("한글·CJK 는 전각으로 센다 — 라틴 기준 균일 어림은 넘침을 놓친다", () => {
    // `0.6` 균일 어림이었다면 한글 5자를 39px 로 보지만 실제는 그 두 배에 가깝다.
    expect(estimateTextWidth("한글다섯자야", 13)).toBeCloseTo(6 * 13, 5);
    expect(estimateTextWidth("abcdef", 13)).toBeCloseTo(6 * 0.55 * 13, 5);
  });

  it("결정적이다 — 폰트도 환경도 안 본다", () => {
    expect(estimateTextWidth("AWS 운영망", 13)).toBe(estimateTextWidth("AWS 운영망", 13));
  });

  it("빈 문자열은 0", () => {
    expect(estimateTextWidth("", 13)).toBe(0);
  });
});

describe("넘치는 라벨만 압축한다", () => {
  it("짧은 라벨에는 textLength 가 붙지 않는다 — 붙이면 글자가 늘어난다", () => {
    expect(fits(toSvg(scene(node({ label: "짧음" }))))).toEqual([]);
  });

  it("긴 라벨에는 붙고, 값이 쓸 수 있는 폭이다", () => {
    const svg = toSvg(scene(node({ label: "아주아주아주아주아주 긴 라벨입니다 정말로" })));
    // 리프 가용 폭 = w - NODE_PAD*2 = 160 - 20
    expect(fits(svg)).toEqual(["140"]);
    expect(svg).toContain('lengthAdjust="spacingAndGlyphs"');
    // **잘리지 않는다** — 전문이 그대로 들어 있다
    expect(svg).toContain("아주아주아주아주아주 긴 라벨입니다 정말로");
  });

  it("컨테이너 헤더도 같다 — 이 항목의 본래 대상", () => {
    const c = node({
      id: "box",
      label: "아주 긴 컨테이너 헤더 라벨 — 밴드를 넘는다",
      isContainer: true,
      header: header(),
      rect: { x: 0, y: 0, w: 200, h: 120 },
    });
    const svg = toSvg(scene(c));
    // 가용 폭 = 아이콘 없는 start 정렬이므로 `boxX + boxW - NODE_PAD - (boxX + NODE_PAD)`
    // = 200 - 10 - 10. **양쪽 패딩을 다 빼야** 글자가 테두리에 닿지 않는다.
    expect(fits(svg)).toEqual(["180"]);
    expect(svg).toContain("아주 긴 컨테이너 헤더 라벨 — 밴드를 넘는다");
  });

  it("sublabel·endpoint 도 각각 판정한다", () => {
    const svg = toSvg(
      scene(node({ label: "짧음", sublabel: "이것은 매우 긴 서브라벨이라 상자를 넘어간다", endpoint: ":443" })),
    );
    // 라벨·endpoint 는 짧아 그대로, sublabel 만 압축
    expect(fits(svg)).toEqual(["140"]);
  });

  it("결정성 — 같은 씬을 두 번 그리면 바이트가 같다", () => {
    const s = scene(node({ label: "아주아주아주아주아주 긴 라벨입니다 정말로" }));
    expect(toSvg(s)).toBe(toSvg(s));
  });
});
