/**
 * LeafNode — RF 커스텀 리프 노드. 순수 렌더 래퍼(포맷팅/판정 로직 없음, 전부 Scene 이 확정).
 * jsdom 이 없어 렌더 자체는 단위테스트 대상이 아니다(설계 의도).
 */
import { memo } from "react";
import { ACCENT } from "@archflow/core";
import type { NodeProps } from "@xyflow/react";
import { getIconDataUri } from "@archflow/icons";
import type { ArchNode } from "../toReactFlow.js";
import { FloatingHandles } from "./handles.js";
import { NodeResizeHandles } from "./resizer.js";

function LeafNodeImpl({ data, selected }: NodeProps<ArchNode>) {
  const { style, label, sublabel, endpoint, icon, dimmed, highlighted, resize } = data;
  const opacity = dimmed ? Math.min(style.opacity, 0.4) : style.opacity;

  return (
    <div
      className="af-leaf"
      style={{
        width: "100%",
        height: "100%",
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        gap: 2,
        padding: "8px 12px",
        background: style.fill,
        border: `${highlighted ? style.strokeWidth + 1.5 : style.strokeWidth}px solid ${style.stroke}`,
        borderRadius: style.radius,
        boxShadow: highlighted
          ? `0 0 0 3px ${style.stroke}55`
          : style.shadow
            ? "0 1px 4px rgba(0,0,0,.15)"
            : undefined,
        opacity,
        color: style.textColor,
        overflow: "hidden",
        // 선택 링(03-ux §3.2) — outline 은 레이아웃에 영향이 없어 highlighted 의 boxShadow 와 겹쳐도
        // 카드 크기가 흔들리지 않는다.
        // 다중 선택은 **얇은 링**이다(§3.3) — 링 하나하나가 주장을 덜 하고 bbox 점선
        // 프레임이 묶음을 말한다. 단일은 그대로 2px.
        outline: selected ? `${data.multi === true ? 1 : 2}px solid ${ACCENT.base}` : undefined,
        outlineOffset: 1,
      }}
    >
      <FloatingHandles />
      <NodeResizeHandles resize={resize} selected={selected} />
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        {icon &&
          (getIconDataUri(icon) ? (
            <img
              className="af-leaf-icon"
              src={getIconDataUri(icon)}
              alt=""
              width={16}
              height={16}
              style={{ flex: "0 0 auto", objectFit: "contain" }}
            />
          ) : (
            <span
              className="af-leaf-icon"
              style={{ width: 16, height: 16, background: "rgba(0,0,0,0.12)", borderRadius: 3, flex: "0 0 auto" }}
            />
          ))}
        <span
          style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
        >
          {label}
        </span>
      </div>
      {sublabel && <span style={{ color: style.subColor, fontSize: 12 }}>{sublabel}</span>}
      {endpoint && (
        <span style={{ fontFamily: "monospace", fontSize: 11, color: style.subColor }}>{endpoint}</span>
      )}
    </div>
  );
}

export const LeafNode = memo(LeafNodeImpl);
