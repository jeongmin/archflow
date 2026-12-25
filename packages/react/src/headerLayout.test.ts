/**
 * 헤더 축 매핑(백로그 #48) — `header.align` 이 방향에 맞는 속성으로 옮겨지는가.
 *
 * 이 매핑이 컴포넌트 안에 있던 동안 실제로 틀렸다: sublabel 두 줄을 넣으면서(#40) `justifyContent` 를
 * 상수 `"center"` 로 두어 **row 에서 `header.align` 이 죽었다**(실측: 픽스처 컨테이너 4개 전부 좌우
 * 여백이 같아졌다 = `start` 인데 중앙). 방향이 바뀌면 **주축과 교차축의 역할이 서로 바뀐다**.
 */
import { describe, expect, it } from "vitest";
import { headerFlexAxes, type HeaderAlign } from "./headerLayout.js";

const ALIGNS: HeaderAlign[] = ["start", "center", "end"];
const H = { start: "flex-start", center: "center", end: "flex-end" } as const;

describe("headerFlexAxes", () => {
  it("한 줄(row): `align` 이 **주축**을 정하고 교차축은 중앙", () => {
    for (const a of ALIGNS) {
      const x = headerFlexAxes(a, false);
      expect(x.flexDirection, a).toBe("row");
      expect(x.justifyContent, a).toBe(H[a]); // ← #40 에서 여기가 상수 "center" 였다
      expect(x.alignItems, a).toBe("center");
    }
  });

  it("두 줄(column): `align` 이 **교차축**을 정하고 주축은 중앙", () => {
    for (const a of ALIGNS) {
      const x = headerFlexAxes(a, true);
      expect(x.flexDirection, a).toBe("column");
      expect(x.alignItems, a).toBe(H[a]);
      expect(x.justifyContent, a).toBe("center");
    }
  });

  // 이 불변식이 회귀를 잡는다 — 어느 방향이든 `align` 은 **가로** 정렬로 살아 있어야 한다.
  it("가로 정렬 의도는 방향과 무관하게 보존된다", () => {
    for (const a of ALIGNS) {
      const row = headerFlexAxes(a, false);
      const col = headerFlexAxes(a, true);
      // row 는 주축, column 은 교차축이 가로를 담당한다 — 담당 속성의 **값이 같아야** 한다
      expect(row.justifyContent, a).toBe(col.alignItems);
    }
  });

  it("`start` 와 `end` 는 서로 다른 결과를 낸다 — 상수로 굳으면 여기서 걸린다", () => {
    expect(headerFlexAxes("start", false).justifyContent).not.toBe(headerFlexAxes("end", false).justifyContent);
    expect(headerFlexAxes("start", true).alignItems).not.toBe(headerFlexAxes("end", true).alignItems);
  });

  it("textAlign 은 잘린 텍스트가 붙을 쪽 — CSS 값으로 매핑한다", () => {
    expect(headerFlexAxes("start", false).textAlign).toBe("left");
    expect(headerFlexAxes("center", false).textAlign).toBe("center");
    expect(headerFlexAxes("end", false).textAlign).toBe("right");
    // 방향과 무관하다 — span 안에서의 정렬이므로
    expect(headerFlexAxes("end", true).textAlign).toBe("right");
  });
});
