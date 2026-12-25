/**
 * boxmodel — 좌표계 계약의 수치 단위 테스트(02-boxmodel §8 · §40).
 *
 * ELK 를 타지 않는 **동기 순수** 테스트다. 이게 필요한 이유: 지금까지 좌표 정확성이 픽스처 통합
 * 테스트의 **부등호**(`Math.abs(a-b) < 2`)와 layout 골든의 차이값으로만 검증됐고, 그래서 padding
 * 기본값이 16이 아닌 문서에서 offset 이 통째로 어긋나도 아무 테스트가 울지 않았다(백로그 #35).
 *
 * `opts` 는 **반드시 `resolveOptions(...)` 로 만든다** — 리터럴을 손으로 조립하면 기본값 사슬
 * (`DEFAULTS.layout.padding`)을 우회해, 이 티켓이 없애려는 "두 번째 진실" 이 테스트 안에 생긴다.
 */
import { describe, expect, it } from "vitest";
import type { NodeDef } from "@archflow/core";
import { contentOffset, toParentRelative } from "./boxmodel.js";
import { headerHeight, normalizePadding } from "@archflow/core";
import { resolveOptions } from "./options.js";

/** 컨테이너로 선언된 def — `contentOffset` 은 컨테이너에만 의미가 있다(자식 0개도 유효). */
const box = (extra: Partial<NodeDef> = {}): Readonly<NodeDef> => ({ id: "box", children: [], ...extra });

/**
 * **padding 을 명시한다.** 이 절이 검증하는 것은 `contentOffset` 의 *로직*(헤더 높이 가산,
 * `outside` 처리)이지 padding 기본값이 아니다. 기본값을 쓰면 그 값이 바뀔 때마다(2026-09-17 에
 * 16 → 24) 무관한 테스트가 무더기로 운다 — 기본값 자체는 `defaults.test.ts` 한 곳이 고정한다.
 */
const DEFAULT = resolveOptions({ padding: 16 });
const PAD40 = resolveOptions({ padding: 40 });

describe("contentOffset — 헤더 밴드", () => {
  it("기본: padding 16 + 헤더 1줄 28 → (16, 44)", () => {
    expect(contentOffset(box(), DEFAULT)).toEqual({ x: 16, y: 44 });
  });

  it("sublabel 은 헤더를 16 늘린다 → (16, 60)", () => {
    expect(contentOffset(box({ sublabel: "보조" }), DEFAULT)).toEqual({ x: 16, y: 60 });
  });

  it("header.show: false → 헤더분 0, padding 만 → (16, 16)", () => {
    expect(contentOffset(box({ header: { show: false } }), DEFAULT)).toEqual({ x: 16, y: 16 });
  });

  it("header.place: outside 는 내부 공간을 점유하지 않는다 → (16, 16)", () => {
    expect(contentOffset(box({ header: { place: "outside" } }), DEFAULT)).toEqual({ x: 16, y: 16 });
  });

  it("outside 가 sublabel 가산보다 우선한다 — 둘 다 있어도 헤더분 0", () => {
    expect(contentOffset(box({ sublabel: "보조", header: { place: "outside" } }), DEFAULT)).toEqual({
      x: 16,
      y: 16,
    });
  });
});

describe("contentOffset — padding 출처", () => {
  it("문서 defaults 의 padding 을 쓴다 (padding 40 → (40, 68))", () => {
    expect(contentOffset(box(), PAD40)).toEqual({ x: 40, y: 68 });
  });

  // 이 한 건이 #35 결함의 탐지기다 — 어딘가 16을 하드코딩하면 두 결과가 같아진다.
  it("같은 def 를 다른 opts 로 부르면 **다른 결과**여야 한다", () => {
    const def = box();
    expect(contentOffset(def, DEFAULT)).not.toEqual(contentOffset(def, PAD40));
  });

  it("노드별 layout.padding 이 opts 를 오버라이드한다 (opts 40 + 노드 8 → (8, 36))", () => {
    expect(contentOffset(box({ layout: { padding: 8 } }), PAD40)).toEqual({ x: 8, y: 36 });
  });

  it("노드 padding 0 은 유효값이다 — 미지정으로 취급되지 않는다 (opts 40 → (0, 28))", () => {
    expect(contentOffset(box({ layout: { padding: 0 } }), PAD40)).toEqual({ x: 0, y: 28 });
  });

  it("노드 padding 이 방향별 부분 객체면 미지정 축만 opts 로 채운다 (opts 40 + {left: 8} → (8, 68))", () => {
    expect(contentOffset(box({ layout: { padding: { left: 8 } } }), PAD40)).toEqual({ x: 8, y: 68 });
  });

  it("opts padding 이 방향별 부분 객체면 미지정 축은 기본값 16 (opts {top: 40} → (16, 68))", () => {
    expect(contentOffset(box(), resolveOptions({ padding: { top: 40 } }))).toEqual({ x: 16, y: 68 });
  });
});

// #40 의 핵심 불변식 — 렌더가 그리는 밴드와 좌표계가 예약하는 헤더분이 **같은 양**이어야 한다.
// 이게 갈리면 작으면 빈 띠가 남고 크면 첫 자식을 덮는다. 렌더러는 `headerHeight` 를 직접 쓰고,
// 좌표계는 여기에 `padding.t` 만 더한다 — 그 관계를 못박아 둔다.
describe("contentOffset 과 headerHeight 의 관계 (#40)", () => {
  const cases: [string, Partial<NodeDef>][] = [
    ["기본", {}],
    ["sublabel", { sublabel: "보조" }],
    ["header.show false", { header: { show: false } }],
    ["sublabel + show false", { sublabel: "보조", header: { show: false } }],
  ];
  for (const [name, extra] of cases) {
    it(`contentOffset.y === headerHeight + padding.t — ${name}`, () => {
      const def = box(extra);
      for (const opts of [DEFAULT, PAD40, resolveOptions({ padding: { top: 7 } })]) {
        const padTop = normalizePadding(def.layout?.padding, opts.padding).t;
        expect(contentOffset(def, opts).y, name).toBe(headerHeight(def) + padTop);
      }
    });
  }

  it("outside 헤더만 예외다 — 밴드 높이는 같고 좌표계만 0으로 본다", () => {
    const def = box({ sublabel: "보조", header: { place: "outside" } });
    expect(headerHeight(def)).toBe(44); // 렌더는 44 를 그린다(박스 위로 올려서)
    expect(contentOffset(def, DEFAULT).y).toBe(16); // 좌표계는 내부 공간을 안 뺀다 = padding 만
  });
});

describe("toParentRelative — §40 역변환", () => {
  it("부모 없음(최상위)은 절대좌표 그대로, 반올림만 (R17)", () => {
    expect(toParentRelative(null, { x: 12.4, y: 34.6 }, DEFAULT)).toEqual({ x: 12, y: 35 });
  });

  it("부모 원점과 content offset 을 뺀다 — §40 `newRel = childAbs − newParentAbs − contentOffset`", () => {
    const parent = { def: box(), origin: { x: 100, y: 100 } };
    // 100 + 16 + 10 = 126, 100 + 44 + 20 = 164 → 역변환하면 (10, 20)
    expect(toParentRelative(parent, { x: 126, y: 164 }, DEFAULT)).toEqual({ x: 10, y: 20 });
  });

  it("같은 절대좌표라도 opts 가 다르면 다른 상대좌표가 나온다", () => {
    const parent = { def: box(), origin: { x: 100, y: 100 } };
    const abs = { x: 150, y: 188 };
    expect(toParentRelative(parent, abs, PAD40)).toEqual({ x: 10, y: 20 });
    expect(toParentRelative(parent, abs, DEFAULT)).toEqual({ x: 34, y: 44 });
  });

  it("음수를 클램프하지 않는다 — content-box 밖 자식은 유효한 상태다", () => {
    const parent = { def: box(), origin: { x: 100, y: 100 } };
    expect(toParentRelative(parent, { x: 100, y: 100 }, DEFAULT)).toEqual({ x: -16, y: -44 });
  });

  it("결과를 정수로 반올림한다 — 문서에 쓰이는 값이므로 여기서 확정한다 (R17)", () => {
    const parent = { def: box(), origin: { x: 0.4, y: 0.4 } };
    const r = toParentRelative(parent, { x: 20.6, y: 50.6 }, DEFAULT);
    expect(Number.isInteger(r.x) && Number.isInteger(r.y)).toBe(true);
    expect(r).toEqual({ x: 4, y: 6 }); // 20.6−0.4−16 = 4.2 → 4, 50.6−0.4−44 = 6.2 → 6
  });

  it("`Rect` 를 origin 으로 그대로 넘길 수 있다 (구조적 대입)", () => {
    const rect = { x: 100, y: 100, w: 300, h: 200 };
    expect(toParentRelative({ def: box(), origin: rect }, { x: 126, y: 164 }, DEFAULT)).toEqual({
      x: 10,
      y: 20,
    });
  });
});
