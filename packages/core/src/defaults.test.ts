/**
 * 배치 기본값 고정.
 *
 * ## 왜 이 테스트가 따로 있나
 *
 * 2026-09-17 에 `padding` 을 16 → 24 로 올렸더니 **31개 테스트가 한꺼번에 울었다.** 전부 기본값
 * 위에서 좌표를 하드코딩한 것이었고, 검증하려던 정책은 하나도 안 깨졌다. 그때 두 가지를 했다:
 *
 * 1. 그 테스트들이 기본값 대신 **명시값**을 쓰게 고쳤다(`layout(model, { padding: 16 })`).
 * 2. 기본값 자체는 **여기 한 곳**이 고정한다.
 *
 * 그래서 다음에 누가 기본값을 건드리면 이 파일만 운다. 31개가 우는 것과 1개가 우는 것은 신호의
 * 질이 다르다 — 전자는 "뭐가 깨졌는지" 를 묻게 만들고, 후자는 "의도한 변경인가" 를 묻게 만든다.
 *
 * ## 값의 근거
 *
 * 사용자 보고: *"컴포넌트들 간격이 너무 가깝고 전반적으로 렌더링 되었을 때 조화롭지 않고 답답한
 * 느낌"*. 실측이 출처를 짚었다 — 카드가 160×84 인데 컨테이너 안쪽 여백이 16 이었다.
 * 상세한 근거는 [[constants]] `DEFAULTS.layout` 의 표에 있다.
 */
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "./constants.js";

describe("DEFAULTS.layout — 배치 기본값", () => {
  it("네 값이 의도한 그대로다", () => {
    expect(DEFAULTS.layout).toEqual({
      direction: "RIGHT",
      nodeSpacing: 64,
      layerSpacing: 104,
      gap: 32,
      padding: 24,
    });
  });

  /**
   * 비율이 위계를 만든다. 하나만 키우면 묶음이 흩어져 보인다. 예컨대 `padding` 만 키우면
   * 컨테이너가 자식 사이보다 헐거워져 "무엇이 한 덩어리인지" 가 흐려진다.
   */
  it("위계가 유지된다 — 레이어 > 노드 > 자식 사이 > 안쪽 여백", () => {
    // `LayoutDef` 의 필드는 전부 선택적이고 `padding` 은 객체 형태도 받는다. 위 테스트가 값의
    // 형태를 이미 고정하므로, 여기서는 숫자임을 한 번 확인하고 대소 비교로 넘어간다.
    const num = (v: unknown, key: string): number => {
      expect(typeof v, key).toBe("number");
      return v as number;
    };
    const { layerSpacing, nodeSpacing, gap, padding } = DEFAULTS.layout;
    expect(num(layerSpacing, "layerSpacing")).toBeGreaterThan(num(nodeSpacing, "nodeSpacing"));
    expect(num(nodeSpacing, "nodeSpacing")).toBeGreaterThan(num(gap, "gap"));
    expect(num(gap, "gap")).toBeGreaterThan(num(padding, "padding"));
  });

  it("전부 8의 배수다 — 격자와 맞고 반쪽 픽셀이 안 생긴다", () => {
    for (const [k, v] of Object.entries(DEFAULTS.layout)) {
      if (typeof v === "number") expect(v % 8, k).toBe(0);
    }
  });
});
