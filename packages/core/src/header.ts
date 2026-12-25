/**
 * 헤더 밴드 높이 — 02-boxmodel §8 의 `headerH` 단일 구현(백로그 #40).
 *
 * ```
 * border-box
 *  ├─ header band   : headerHeight(node)   ← 이 파일
 *  └─ content-box   : border-box − padding − headerH
 * ```
 *
 * **core 에 두는 이유**: 이 값을 쓰는 곳이 세 부류이고 그들이 서로를 의존할 수 없다 —
 * 좌표계(`@archflow/layout` 의 `contentOffset`), 캔버스 렌더(`@archflow/react` 의 헤더 div),
 * export 렌더(`@archflow/export` 의 SVG 스트립). 뒤의 둘은 layout 을 의존하지 않고(그러면 elkjs 가
 * elk-free 번들로 들어온다), 셋 모두 core 를 의존한다. 그래서 여기가 유일하게 가능한 공통 자리다.
 *
 * > [!note] #35 는 "렌더용 28 과 좌표용 44 는 다른 양이니 합치지 말라" 고 적었다 — 그때는 맞았다
 * > 그 판단의 근거는 렌더러가 sublabel 가산을 **무시하고** 28 을 그린다는 사실이었다. #40 이 그
 * > 미준수를 고쳐 렌더 밴드가 헤더 전체를 그리게 되면서, 세 곳이 **같은 양**을 쓰게 됐다.
 * > 남는 차이는 좌표계가 여기에 `padding.t` 를 더한다는 것뿐이고 그것은 layout 이 소유한다.
 */

/** 헤더 1줄 높이. */
export const HEADER_LINE_H = 28;
/** `sublabel` 이 있을 때의 가산 — 02-boxmodel §8 의 "헤더가 2줄로 늘면". */
export const SUBLABEL_EXTRA_H = 16;

/**
 * 헤더 밴드 높이. `header.show === false` 면 0, `sublabel` 이 있으면 두 줄이다.
 *
 * `NodeDef`·`SceneNode`·RF 노드 data 가 모두 이 모양을 만족하므로 셋이 같은 함수를 쓴다.
 * `header.place` 는 **보지 않는다** — `outside` 는 헤더를 박스 위로 올릴 뿐 밴드 자체의 높이는
 * 같다. 내부 공간을 점유하지 않는다는 판단은 좌표계(`contentOffset`)의 몫이다.
 */
export function headerHeight(node: { sublabel?: string; header?: { show?: boolean } }): number {
  if (node.header?.show === false) return 0;
  return HEADER_LINE_H + (node.sublabel ? SUBLABEL_EXTRA_H : 0);
}
