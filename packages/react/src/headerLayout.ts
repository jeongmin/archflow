/**
 * 컨테이너 헤더의 flex 축 매핑 — `header.align` 을 방향에 맞는 속성으로 옮긴다(백로그 #48).
 *
 * 순수 함수로 뺀 이유는 **여기서 실제로 틀렸기 때문**이다. sublabel 두 줄을 넣으면서(#40)
 * `flexDirection` 을 `column` 으로 바꿀 수 있게 했는데, 그때 `justifyContent` 를 상수 `"center"` 로
 * 두어 **row 에서 `header.align` 이 죽었다** — 실측으로 픽스처 컨테이너 4개 전부 좌우 여백이 같아졌다
 * (즉 `start` 인데 중앙 정렬). 방향이 바뀌면 주축과 교차축의 **역할이 서로 바뀐다**는 것이 함정이다.
 *
 * `packages/react` 에는 컴포넌트 렌더 테스트 기반이 없어서(모든 테스트가 순수 함수다) 이 매핑을
 * 컴포넌트 안에 두면 회귀를 잡을 방법이 없다.
 */

/** `HeaderDef.align` 이 취하는 값. 스키마가 세 값으로 닫아 둔다. */
export type HeaderAlign = "start" | "center" | "end";

export interface HeaderFlexAxes {
  flexDirection: "row" | "column";
  /** 주축 정렬. */
  justifyContent: "flex-start" | "center" | "flex-end";
  /** 교차축 정렬. */
  alignItems: "flex-start" | "center" | "flex-end";
  /** 잘린 텍스트가 span 안에서 어느 쪽에 붙는가 — ellipsis 가 걸리면 span 이 100% 폭이 된다. */
  textAlign: "left" | "center" | "right";
}

/**
 * `align` 은 언제나 **가로** 정렬 의도다. 그래서 row 에서는 주축(`justifyContent`)이, column 에서는
 * 교차축(`alignItems`)이 그것을 맡고, 나머지 축은 항상 중앙이다.
 */
export function headerFlexAxes(align: HeaderAlign, hasSublabel: boolean): HeaderFlexAxes {
  const horizontal = align === "center" ? "center" : align === "end" ? "flex-end" : "flex-start";
  return {
    flexDirection: hasSublabel ? "column" : "row",
    justifyContent: hasSublabel ? "center" : horizontal,
    alignItems: hasSublabel ? horizontal : "center",
    textAlign: align === "center" ? "center" : align === "end" ? "right" : "left",
  };
}
