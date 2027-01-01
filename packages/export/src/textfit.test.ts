/**
 * Horizontal label overflow: backlog #48 decision (c): **leave it to the renderer**.
 *
 * clip is the wrong answer in export: static SVG has no tooltip, so **there is no way to read clipped
 * text**. Instead, `textLength` + `lengthAdjust="spacingAndGlyphs"` lets the renderer **compress** it
 * into the given width. Nothing is cut off, and since we do not measure fonts, determinism (same
 * input → same bytes) holds.
 *
 * We only decide whether to add it: `textLength` forces an **exact** width, so adding it to a short
 * label stretches the text to fill the box. So the constant-table estimate only settles "does it
 * overflow".
 */
import { describe, expect, it } from "vitest";
import { toSvg } from "./svg.js";
import { estimateTextWidth } from "./util.js";
import { DEFAULT_THEME } from "@archflow/core";
import type { Scene, SceneNode, StyleOverride, HeaderDef } from "@archflow/core";

/** Same shape as the builder in `export.test.ts`: fills in all of the frozen types. */
const mkStyle = (): Required<StyleOverride> => ({
  shape: "rect",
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
  theme: DEFAULT_THEME,
});

const fits = (svg: string): string[] => [...svg.matchAll(/textLength="([\d.]+)"/g)].map((m) => m[1]!);

describe("estimateTextWidth: constant-table estimate", () => {
  it("counts Hangul/CJK as full-width, since a uniform Latin estimate misses overflow", () => {
    // A uniform `0.6` estimate would see 5 Hangul characters as 39px; the real width is nearly twice.
    expect(estimateTextWidth("한글다섯자야", 13)).toBeCloseTo(6 * 13, 5);
    expect(estimateTextWidth("abcdef", 13)).toBeCloseTo(6 * 0.55 * 13, 5);
  });

  it("is deterministic: looks at neither fonts nor environment", () => {
    expect(estimateTextWidth("AWS 운영망", 13)).toBe(estimateTextWidth("AWS 운영망", 13));
  });

  it("an empty string is 0", () => {
    expect(estimateTextWidth("", 13)).toBe(0);
  });
});

describe("only overflowing labels are compressed", () => {
  it("a short label gets no textLength, which would stretch the text", () => {
    expect(fits(toSvg(scene(node({ label: "짧음" }))))).toEqual([]);
  });

  it("a long label gets it, with the usable width as the value", () => {
    const svg = toSvg(scene(node({ label: "아주아주아주아주아주 긴 라벨입니다 정말로" })));
    // usable leaf width = w - NODE_PAD*2 = 160 - 20
    expect(fits(svg)).toEqual(["140"]);
    expect(svg).toContain('lengthAdjust="spacingAndGlyphs"');
    // **Not clipped**: the full text is there
    expect(svg).toContain("아주아주아주아주아주 긴 라벨입니다 정말로");
  });

  it("the same for container headers, the original target of this item", () => {
    const c = node({
      id: "box",
      label: "아주 긴 컨테이너 헤더 라벨 — 밴드를 넘는다",
      isContainer: true,
      header: header(),
      rect: { x: 0, y: 0, w: 200, h: 120 },
    });
    const svg = toSvg(scene(c));
    // Usable width: start alignment without an icon, so `boxX + boxW - NODE_PAD - (boxX + NODE_PAD)`
    // = 200 - 10 - 10. **Both paddings must be subtracted** or text touches the border.
    expect(fits(svg)).toEqual(["180"]);
    expect(svg).toContain("아주 긴 컨테이너 헤더 라벨 — 밴드를 넘는다");
  });

  it("sublabel and endpoint are judged separately", () => {
    const svg = toSvg(
      scene(node({ label: "짧음", sublabel: "이것은 매우 긴 서브라벨이라 상자를 넘어간다", endpoint: ":443" })),
    );
    // label and endpoint are short and stay as they are; only the sublabel is compressed
    expect(fits(svg)).toEqual(["140"]);
  });

  it("determinism: drawing the same scene twice gives the same bytes", () => {
    const s = scene(node({ label: "아주아주아주아주아주 긴 라벨입니다 정말로" }));
    expect(toSvg(s)).toBe(toSvg(s));
  });
});
