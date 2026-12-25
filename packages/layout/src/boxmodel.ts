/**
 * boxmodel — 02-boxmodel §8(박스 해부학)과 §40(reparent 수학)의 **유일한 구현**.
 *
 * ```
 * border-box
 *  ├─ header band   : headerHeight(def)   ※ place === "outside" 면 내부 공간 미점유 → 0
 *  └─ content-box   : border-box − padding − headerH
 * ```
 *
 * 자식 `position` 은 **항상** content-box 기준이다(R10) — 그래서 헤더와 자식의 겹침이 규약이 아니라
 * **좌표계상 불가능**하다(I15). 이 파일 밖에 좌표계용 28/16 이 보이면 그것이 버그다.
 *
 * 헤더 높이는 **`@archflow/core` 의 `headerHeight`** 가 소유한다(#40) — 캔버스 렌더·export 렌더가 같은
 * 값을 써야 하고 그 둘은 이 패키지를 의존할 수 없기 때문이다(elkjs 가 따라 들어온다). 이 파일이
 * 더하는 것은 **좌표계 몫인 `padding.t`** 뿐이다.
 *
 * > [!note] #35 는 "렌더용 28 과 좌표용 44 는 다른 양이니 합치지 말라" 고 적었다 — 그때는 맞았다.
 * > 렌더러가 sublabel 가산을 무시하고 28 을 그렸기 때문이다. #40 이 그 미준수를 고쳐 셋이 같은 양을
 * > 쓰게 됐다. 남은 잔류는 `packages/react/src/hitModel.ts` 의 `headerHeight?` 뿐이고(프로덕션
 * > 호출자 0) 그것도 이제 core 의 함수로 채우는 것이 정답이다.
 *
 * 이 모듈은 `@archflow/core` 와 `./options.js`(**타입만**) 밖을 import 하지 않는다 — elkjs 를 스치지
 * 않으므로 나중에 `@archflow/core` 로 옮기고 싶어지면 파일 이동 + 인자 교체로 끝난다.
 */
import type { NodeDef, Vec2 } from "@archflow/core";
import { headerHeight, normalizePadding } from "@archflow/core";
import type { LayoutOptions } from "./options.js";

/** 4방향 확정 padding. `autoSize` 가 r/b 를 쓴다 — 패키지 내부 전용(`index.ts` 로 내보내지 않는다). */
export interface Sides {
  t: number;
  r: number;
  b: number;
  l: number;
}

/** 노드별 `layout.padding` 이 `opts.padding` 을 오버라이드한다(부분 지정 가능, `0` 은 유효값). */
export function paddingOf(def: Readonly<NodeDef>, opts: LayoutOptions): Sides {
  return normalizePadding(def.layout?.padding, opts.padding);
}

/**
 * content-box 원점(border-box 좌상단 기준 오프셋). outside 헤더는 내부 공간 미점유.
 *
 * `opts` 는 **그 좌표를 만든 layout 호출의 옵션 그대로**여야 한다
 * (`resolveOptions(toLayoutOptions(doc.defaults?.layout))`). 리터럴을 따로 조립하면 문서의
 * `defaults.layout.padding` 이 조용히 버려져 좌표가 `padding − 기본값` 만큼 어긋난다 —
 * **그것이 #35 결함의 본체였다**(studio 가 미러에서 padding 기본값 16을 하드코딩했다).
 * 그래서 기본값을 **일부러 주지 않는다**. 기본값이 있으면 그 실패 모드가 이 API 안에 그대로 남는다.
 *
 * `ResolvedNode` 가 아니라 `NodeDef` 를 받는다 — 팔레트가 방금 만든 `children: []` 컨테이너처럼
 * 아직 resolve 를 거치지 않은 def 에도 써야 한다. 반환값은 **반올림하지 않는다**(layout 이 절대좌표를
 * 할당하는 단계에서 R17 반올림을 한다).
 */
export function contentOffset(def: Readonly<NodeDef>, opts: LayoutOptions): Vec2 {
  const pad = paddingOf(def, opts);
  const place = def.header?.place ?? "inside";
  const hH = place === "outside" ? 0 : headerHeight(def);
  return { x: pad.l, y: hH + pad.t };
}

/**
 * 부모 박스 — `def` 와 **border-box 좌상단 절대좌표**만.
 *
 * `origin` 이 `Rect` 가 아니라 `Vec2` 인 것은 의도다: 이 계산은 부모의 w/h 를 읽어선 안 되고,
 * `Mod+G`(그룹으로 묶기)는 아직 rect 이 없는 부모(계산된 원점만 있는)를 다뤄야 한다.
 * `Rect` 는 구조적으로 대입되므로 `{ def, origin: parentScene.rect }` 가 그대로 통과한다.
 */
export interface ParentBox {
  readonly def: Readonly<NodeDef>;
  readonly origin: Vec2;
}

/**
 * 절대좌표 → 부모 content-box 상대좌표(02-boxmodel §40의 `newRel = childAbs − newParentAbs − contentOffset`).
 *
 * `parent === null` 은 최상위 = 절대좌표 그대로(반올림만). R17 대로 정수로 반올림한다 —
 * 문서에 쓰이는 값이므로 여기서 확정해야 소스 diff 가 안정적이다. **음수를 클램프하지 않는다**:
 * 부모 content-box 밖으로 나간 자식은 유효한 상태이고(부모 auto 크기가 흡수한다), 여기서 0으로
 * 자르면 드래그가 조용히 다른 곳에 커밋된다.
 */
export function toParentRelative(parent: ParentBox | null, absolute: Vec2, opts: LayoutOptions): Vec2 {
  if (parent === null) return { x: Math.round(absolute.x), y: Math.round(absolute.y) };
  const off = contentOffset(parent.def, opts);
  return {
    x: Math.round(absolute.x - parent.origin.x - off.x),
    y: Math.round(absolute.y - parent.origin.y - off.y),
  };
}
