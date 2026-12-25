/**
 * Flex axis mapping of the container header: moves `header.align` to the property that fits the
 * direction (backlog #48).
 *
 * It was pulled out into a pure function because **it really was wrong here**. Adding the two
 * sublabel lines (#40) let `flexDirection` become `column`, and `justifyContent` was then left as
 * the constant `"center"`, which **killed `header.align` in row**: measured, all 4 fixture
 * containers had equal left and right space (centered although `start`). The trap is that changing
 * direction **swaps the roles** of the main and cross axes.
 *
 * `packages/react` has no component render testing (every test is a pure function), so keeping this
 * mapping inside the component would leave no way to catch a regression.
 */

/** The values `HeaderDef.align` takes. The schema closes it to three values. */
export type HeaderAlign = "start" | "center" | "end";

export interface HeaderFlexAxes {
  flexDirection: "row" | "column";
  /** Main-axis alignment. */
  justifyContent: "flex-start" | "center" | "flex-end";
  /** Cross-axis alignment. */
  alignItems: "flex-start" | "center" | "flex-end";
  /** Which side truncated text sticks to inside the span: with an ellipsis the span is 100% wide. */
  textAlign: "left" | "center" | "right";
}

/**
 * `align` is always the **horizontal** alignment intent. So in row the main axis (`justifyContent`)
 * takes it, in column the cross axis (`alignItems`) does, and the other axis is always centered.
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
