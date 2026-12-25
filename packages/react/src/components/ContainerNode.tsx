/**
 * ContainerNode — RF 커스텀 컨테이너 노드. 순수 로직은 전부 ../hitModel.js 에 있고,
 * 이 컴포넌트는 그 결과(pointerEventsFor)를 3영역 DOM 에 그대로 반영하는 얇은 래퍼다
 * (docs/design/spike-rf-hit.md 채택안). jsdom 이 없어 렌더 자체는 단위테스트 대상이 아니다.
 */
import { memo } from "react";
import type { NodeProps } from "@xyflow/react";
import type { ArchNode } from "../toReactFlow.js";
import { pointerEventsFor } from "../hitModel.js";
import { headerFlexAxes } from "../headerLayout.js";
import { ACCENT, HEADER_LINE_H, headerHeight } from "@archflow/core";
import { FloatingHandles } from "./handles.js";
import { NodeResizeHandles } from "./resizer.js";

/** 스파이크 권장값(≈8px 링). */
const BORDER_WIDTH = 8;
/**
 * 헤더 밴드 높이는 **`@archflow/core` 의 `headerHeight`** 를 쓴다 — layout 이 좌표계에서 예약한 것과
 * 같은 값이어야 한다(백로그 #40).
 *
 * > [!note] #35 는 이 상수를 "렌더 전용이니 좌표계와 합치지 말라" 고 남겼다 — 그때는 맞았다
 * > 그 근거가 "컨테이너 sublabel 은 아무 렌더러도 그리지 않는다" 였고, 그래서 밴드(28)와 좌표계
 * > 예약분(44)이 실제로 다른 양이었다. #40 이 그 미준수를 고쳤다: 이제 밴드가 헤더 전체를 그리므로
 * > 두 값이 **같은 양**이고, 좌표계만 거기에 `padding.t` 를 더한다.
 * >
 * > 그리고 core 에 두면 이 패키지가 `@archflow/layout` 을 의존하지 않아도 된다 — 그 의존은 elkjs 를
 * > elk-free 번들로 끌고 오므로 여전히 금지다.
 */

/** 한 줄로 잘라 내는 공통 스타일 — `LeafNode` 의 라벨 처리와 같다. `minWidth: 0` 이 flex 안에서 필수다. */
const clip: React.CSSProperties = {
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  maxWidth: "100%",
  minWidth: 0,
};

function ContainerNodeImpl({ data, selected }: NodeProps<ArchNode>) {
  const { style, label, sublabel, header, collapsed, childCount, dimmed, highlighted, resize, resizeHint } = data;
  const showHeader = header !== undefined && header.show !== false;
  /**
   * `place: "outside"` 는 헤더가 **박스 안쪽 공간을 점유하지 않는다**(R14). layout 이 이미 그렇게
   * 계산해(`contentOffset` 이 헤더 높이를 더하지 않아 첫 자식이 상단 padding 위치에 온다) 헤더를
   * 안쪽에 그리면 자식을 덮는다 — row 컨테이너에서 실측 14px 겹침. 박스 위로 올려 그린다.
   */
  const outside = header?.place === "outside";
  const opacity = dimmed ? Math.min(style.opacity, 0.35) : style.opacity;
  // 축 매핑은 순수 함수가 소유한다 — 방향이 바뀌면 주축/교차축의 역할이 서로 바뀌고, 그것을
  // 컴포넌트 안에서 손으로 쓰다가 #40 에서 틀렸다(row 의 `header.align` 이 죽었다).
  const axes = headerFlexAxes(header?.align ?? "start", sublabel !== undefined);
  /** layout 이 예약한 밴드 높이와 **같은 값** — 어긋나면 첫 자식을 덮거나 빈 띠가 남는다(#40). */
  const bandH = headerHeight(data);
  /**
   * 테두리 두께와 **안쪽** 모서리 반지름.
   *
   * 보더 프레임은 `box-sizing: border-box` 라 `style.radius` 가 바깥쪽 곡선이다. 그 안에 앉는
   * 것(헤더 밴드)은 `radius − strokeWidth` 를 써야 곡선이 하나로 읽힌다. `highlighted` 일 때
   * 테두리가 굵어지므로 그 값까지 같이 본다 — 프레임이 쓰는 식과 한 곳에서 계산한다.
   */
  const inset = highlighted ? style.strokeWidth + 1.5 : style.strokeWidth;
  const innerRadius = Math.max(0, style.radius - inset);

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        position: "relative",
        pointerEvents: "none", // 루트: 내부 빈 영역은 DOM 이 없어 pane 으로 자연 투과
        opacity,
      }}
    >
      <FloatingHandles />
      {/* 모서리만 — 변 그립은 보더 링(드래그 그립)과 겹친다. */}
      <NodeResizeHandles resize={resize} selected={selected} cornersOnly />
      {/* 보더 프레임: 얇은 링만 hit(auto), 내부는 채움 없이 fill(none) */}
      <div
        className="af-container-frame"
        // auto 크기 컨테이너는 핸들이 없다 — 스펙이 요구하는 안내를 네이티브 툴팁으로 준다(§3.2).
        title={resizeHint}
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: pointerEventsFor("border"),
          background: style.fill,
          border: `${inset}px solid ${style.stroke}`,
          borderRadius: style.radius,
          boxSizing: "border-box",
          // 선택 링(03-ux §3.1). 컨테이너는 보더 프레임에 입힌다 — 루트는 pointer-events:none 이라
          // 내부 빈 영역이 pane 으로 투과되어야 하고, 링도 프레임과 같은 자리에 있어야 자연스럽다.
          // 다중 선택은 **얇은 링**이다(§3.3) — 링 하나하나가 주장을 덜 하고 bbox 점선
          // 프레임이 묶음을 말한다. 단일은 그대로 2px.
          outline: selected ? `${data.multi === true ? 1 : 2}px solid ${ACCENT.base}` : undefined,
          outlineOffset: 1,
        }}
      />

      {showHeader && (
        <div
          className="af-container-header"
          style={{
            position: "absolute",
            /**
             * **테두리 안쪽에 앉힌다.**
             *
             * 보더 프레임과 이 헤더는 형제이고 둘 다 `absolute` 다. 예전에는 둘 다 같은 자리에서
             * 시작했는데, 프레임은 `border-box` 라 그 반지름이 **바깥쪽** 곡선이고 테두리 안쪽
             * 곡선은 `radius − strokeWidth` 다. 헤더가 바깥쪽 반지름을 그대로 쓰면 곡률이 다른
             * 곡선 둘이 `strokeWidth` 만큼 어긋난 채 겹쳐서, 모서리에 초승달 모양 틈이 남는다
             * (사용자 보고: *"타이틀 부분이랑 본문 부분의 위쪽에 라운드가 각각 있어서 안 예쁘다"*).
             *
             * `outside` 는 박스 **위로** 올리는 자유변이라 좌우만 들여쓰면 된다 — 위쪽은 붙을
             * 테두리가 없다.
             */
            top: outside ? -bandH : inset,
            left: inset,
            right: inset,
            height: bandH,
            pointerEvents: pointerEventsFor("header"), // 그립: 컨테이너 선택·드래그
            display: "flex",
            // sublabel 이 있으면 두 줄이다 — **축이 바뀌므로 정렬 속성도 자리를 바꾼다**.
            // `justify` 는 `header.align` 의 가로 정렬 의도이므로 row 에서는 주축(`justifyContent`),
            // column 에서는 교차축(`alignItems`)이 그것을 맡는다. 나머지 축은 언제나 중앙이다.
            //
            // #40 에서 column 을 넣으면서 `justifyContent` 를 상수 `"center"` 로 바꿔 **row 에서
            // `header.align` 이 죽었다**(실측: 픽스처 컨테이너 4개 전부 leftGap === rightGap).
            flexDirection: axes.flexDirection,
            justifyContent: axes.justifyContent,
            alignItems: axes.alignItems,
            // 라벨이 밴드를 넘지 못하게 한다 — 아래 span 의 ellipsis 가 1차 방어이고 이것이 최후 방어다.
            overflow: "hidden",
            padding: "0 10px",
            fontWeight: 600,
            color: style.textColor,
            background: style.headerFill,
            // 모서리 라운딩은 헤더가 박스에 붙는 쪽만 준다 — outside 는 위쪽이 자유변이다.
            // 값은 **안쪽** 반지름이다(위 `inset` 주석) — 바깥쪽을 쓰면 테두리와 어긋난다.
            borderTopLeftRadius: innerRadius,
            borderTopRightRadius: innerRadius,
            borderBottomLeftRadius: outside ? 0 : undefined,
            borderBottomRightRadius: outside ? 0 : undefined,
            boxSizing: "border-box",
          }}
        >
          {/*
            첫 줄은 정확히 HEADER_LINE_H 를 차지해야 sublabel 이 없을 때와 라벨 위치가 같다.

            **긴 라벨은 잘라 낸다**(백로그 #48) — `LeafNode` 가 리프 라벨에 하는 것과 같다. 안 하면
            긴 라벨이 줄바꿈해 밴드를 넘고 **첫 자식을 덮는다**(실측: scrollHeight 28 → 42, 자식 침범
            확인). §8 은 헤더/자식 겹침(S8-A)이 "좌표계상 불가능" 하다고 하는데, 좌표계는 밴드를
            비워 두지만 **렌더러가 텍스트를 밴드 밖으로 내보내면** 그 약속이 깨진다.
            가로로도 박스를 넘지 않게 되므로 export 경계 계산이 **구조적으로** 옳아진다(#41 의 세로 짝).
            전문은 `title` 로 남긴다 — 잘린 글자를 읽을 방법이 있어야 한다.
          */}
          <span style={{ ...clip, lineHeight: `${HEADER_LINE_H}px`, textAlign: axes.textAlign }} title={label}>
            {label}
          </span>
          {sublabel !== undefined && (
            <span
              className="af-container-sublabel"
              style={{ ...clip, lineHeight: 1, fontWeight: 400, fontSize: "0.85em", opacity: 0.75, textAlign: axes.textAlign }}
              title={sublabel}
            >
              {sublabel}
            </span>
          )}
        </div>
      )}

      {collapsed && childCount !== undefined && (
        <div
          className="af-container-badge"
          style={{
            position: "absolute",
            top: 6,
            right: 6,
            pointerEvents: "none",
            fontSize: 11,
            lineHeight: 1,
            padding: "2px 6px",
            borderRadius: 8,
            background: "rgba(0,0,0,0.55)",
            color: "#fff",
          }}
        >
          +{childCount}
        </div>
      )}
      {/* 내부(fill) 채움 영역: 이 컴포넌트는 별도 DOM 을 두지 않는다 — 자식 노드가 형제
          RF 노드로 상위 z 에서 그려지고, 빈 영역은 자연히 pane 클릭으로 투과된다. */}
    </div>
  );
}

export const ContainerNode = memo(ContainerNodeImpl);
