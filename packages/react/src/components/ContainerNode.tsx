/**
 * ContainerNode: the RF custom container node. All pure logic is in ../hitModel.js, and this
 * component is a thin wrapper that applies its result (pointerEventsFor) to the three DOM regions
 * (the option adopted in docs/design/spike-rf-hit.md). There is no jsdom, so rendering itself is
 * not unit tested.
 */
import { memo } from "react";
import type { NodeProps } from "@xyflow/react";
import type { ArchNode } from "../toReactFlow.js";
import { pointerEventsFor } from "../hitModel.js";
import { headerFlexAxes } from "../headerLayout.js";
import { borderWidth, boxBackground, boxShadow } from "../nodeLook.js";
import { ACCENT, HEADER_LINE_H, headerHeight, nodeSheen, paletteFor } from "@archflow/core";
import { FloatingHandles } from "./handles.js";
import { NodeResizeHandles } from "./resizer.js";
import { HighlightRing } from "./HighlightRing.js";
import { LeafContent, leafContentOf, squeezedText } from "./LeafContent.js";

/** The value recommended by the spike (≈8px ring). */
const BORDER_WIDTH = 8;
/**
 * The header band height uses **`headerHeight` from `@archflow/core`**: it must equal what layout
 * reserved in the coordinate system (backlog #40).
 *
 * > [!note] #35 left this constant with "it is render-only, do not merge it with the coordinate
 * > system", and that was right at the time. The reason was "no renderer draws a container
 * > sublabel", so the band (28) and the coordinate reservation (44) really were different
 * > quantities. #40 fixed that noncompliance: the band now draws the whole header, so the two
 * > values are **the same quantity**, and only the coordinate system adds `padding.t` to it.
 * >
 * > And keeping it in core means this package need not depend on `@archflow/layout`. That
 * > dependency would pull elkjs into the elk-free bundle, so it is still forbidden.
 */

/** Single-line truncation style of the header texts. `minWidth: 0` is required in flex. */
const clip: React.CSSProperties = {
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  maxWidth: "100%",
  minWidth: 0,
};

function ContainerNodeImpl({ data, selected }: NodeProps<ArchNode>) {
  const { style, theme, label, sublabel, header, collapsed, childCount, dimmed, resize, resizeHint } = data;
  const badge = paletteFor(theme.mode).canvasBadge;
  const showHeader = header !== undefined && header.show !== false;
  /**
   * With `place: "outside"` the header **takes no space inside the box** (R14). layout already computes
   * it that way (`contentOffset` adds no header height, so the first child sits at the top padding),
   * so drawing the header inside would cover the children (a 14px overlap measured in a row
   * container). It is drawn above the box.
   */
  const outside = header?.place === "outside";
  const opacity = dimmed ? theme.dimOpacity : style.opacity;
  // A pure function owns the axis mapping: changing direction swaps the roles of the main and cross
  // axes, and writing that by hand in the component went wrong in #40 (`header.align` died for row).
  const axes = headerFlexAxes(header?.align ?? "start", sublabel !== undefined);
  /** The **same value** as the band height layout reserved: a mismatch covers the first child (#40). */
  const bandH = headerHeight(data);
  /**
   * Border thickness and the **inner** corner radius.
   *
   * The border frame is `box-sizing: border-box`, so `style.radius` is the outer curve. What sits
   * inside it (the header band) must use `radius − strokeWidth` for the curves to read as one. The
   * border gets thicker when `highlighted`, so that value is considered too: it is computed in one
   * place with the same formula the frame uses.
   */
  const inset = borderWidth(data);
  const innerRadius = Math.max(0, style.radius - inset);
  // A collapsed container has no header: it is a card, and the exporter sets its text as on a leaf.
  const card = collapsed ? leafContentOf(data) : undefined;
  // The tooltip of the card has the lines that are squeezed, and the resize notice under them.
  const tooltip = [card && squeezedText(data, card), resizeHint].filter(Boolean).join("\n") || undefined;

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        position: "relative",
        pointerEvents: "none", // Root: the empty inner area has no DOM, so it naturally passes through to the pane
        opacity,
        fontFamily: theme.font,
      }}
    >
      <HighlightRing data={data} />
      <FloatingHandles />
      {/* Corners only: side grips would overlap the border ring (the drag grip). */}
      <NodeResizeHandles resize={resize} selected={selected} cornersOnly />
      {/* Border frame: only a thin ring takes hits (auto); the inside is unfilled (fill is none) */}
      <div
        className="af-container-frame"
        // Auto-sized containers have no handles: the notice the spec requires is a native tooltip (§3.2).
        title={tooltip}
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: pointerEventsFor("border"),
          // A collapsed container is a card, and has the sheen of one.
          background: boxBackground(style.fill, nodeSheen(data, theme)),
          border: `${inset}px solid ${style.stroke}`,
          borderRadius: style.radius,
          boxSizing: "border-box",
          boxShadow: boxShadow(data, theme.mode),
          // Selection ring (03-ux §3.1). Containers put it on the border frame: the root is
          // pointer-events:none so the empty inside passes through to the pane, and the ring also looks
          // natural in the same place as the frame.
          // Multi-selection uses a **thin ring** (§3.3): each ring claims less and the dashed bbox frame
          // says what the group is. Single selection stays 2px.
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
             * **Seats it inside the border.**
             *
             * The border frame and this header are siblings, both `absolute`. Before, both started at the same
             * spot, but the frame is `border-box`, so its radius is the **outer** curve while the curve inside
             * the border is `radius − strokeWidth`. With the header using the outer radius as is, two curves of
             * different curvature overlapped, offset by `strokeWidth`, leaving a crescent-shaped gap at the
             * corners (user report: *"the title part and the body part each have their own rounded top, and it
             * looks bad"*).
             *
             * `outside` is the free side raised **above** the box, so only left and right need insetting: there
             * is no border to attach to at the top.
             */
            top: outside ? -bandH : inset,
            left: inset,
            right: inset,
            height: bandH,
            pointerEvents: pointerEventsFor("header"), // Grip: selects and drags the container
            display: "flex",
            // With a sublabel there are two lines: **the axes change, so the alignment properties swap too**.
            // `justify` carries the horizontal intent of `header.align`, so in row the main axis
            // (`justifyContent`) takes it and in column the cross axis (`alignItems`) does. The other axis is
            // always centered.
            //
            // When column was added in #40, `justifyContent` was changed to the constant `"center"`, which
            // **killed `header.align` in row** (measured: leftGap === rightGap in all 4 fixture containers).
            flexDirection: axes.flexDirection,
            justifyContent: axes.justifyContent,
            alignItems: axes.alignItems,
            // Keeps the label from spilling over the band: the ellipsis on the span below is the first line of
            // defense and this is the last.
            overflow: "hidden",
            padding: "0 10px",
            // The sizes and colors of the exporter.
            fontSize: theme.fontSize,
            fontWeight: 600,
            color: style.textColor,
            background: style.headerFill,
            // Only the side where the header meets the box is rounded: for outside, the top is the free side.
            // The value is the **inner** radius (see the `inset` comment above); the outer one would not match
            // the border.
            borderTopLeftRadius: innerRadius,
            borderTopRightRadius: innerRadius,
            borderBottomLeftRadius: outside ? 0 : undefined,
            borderBottomRightRadius: outside ? 0 : undefined,
            boxSizing: "border-box",
          }}
        >
          {/*
            The first line must take exactly HEADER_LINE_H so the label sits where it does without a sublabel.

            **Long labels are truncated** (backlog #48). Without it a long
            label wraps, spills over the band and **covers the first child** (measured: scrollHeight 28 → 42,
            intrusion into the child confirmed). §8 says header/child overlap (S8-A) is "impossible in the
            coordinate system", but that promise breaks if the coordinates leave the band empty and **the
            renderer pushes text outside the band**.
            It also no longer exceeds the box horizontally, so export bounds computation is **structurally**
            correct (the vertical counterpart of #41).
            The full text stays in `title`: there must be a way to read the cut-off characters.
          */}
          <span style={{ ...clip, lineHeight: `${HEADER_LINE_H}px`, textAlign: axes.textAlign }} title={label}>
            {label}
          </span>
          {sublabel !== undefined && (
            <span
              className="af-container-sublabel"
              style={{
                ...clip,
                lineHeight: 1,
                fontWeight: 400,
                fontSize: theme.fontSize - 2,
                color: style.subColor,
                textAlign: axes.textAlign,
              }}
              title={sublabel}
            >
              {sublabel}
            </span>
          )}
        </div>
      )}

      {/* Over the frame, and takes no pointer events: the card is still gripped through the text. */}
      {card && <LeafContent data={data} content={card} />}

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
            background: badge.fill,
            color: badge.text,
          }}
        >
          +{childCount}
        </div>
      )}
      {/* The inner (fill) area: this component adds no separate DOM for it. Child nodes are drawn as
          sibling RF nodes at a higher z, and empty space naturally passes through as pane clicks. */}
    </div>
  );
}

export const ContainerNode = memo(ContainerNodeImpl);
