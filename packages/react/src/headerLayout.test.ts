/**
 * Header axis mapping (backlog #48): is `header.align` moved to the property that fits the
 * direction?
 *
 * While this mapping lived inside the component it really was wrong: when the two sublabel lines
 * were added (#40), `justifyContent` was left as the constant `"center"`, which **killed
 * `header.align` in row** (measured: all 4 fixture containers had equal left and right space, i.e.
 * centered although `start`). Changing direction **swaps the roles of the main and cross axes**.
 */
import { describe, expect, it } from "vitest";
import { headerFlexAxes, type HeaderAlign } from "./headerLayout.js";

const ALIGNS: HeaderAlign[] = ["start", "center", "end"];
const H = { start: "flex-start", center: "center", end: "flex-end" } as const;

describe("headerFlexAxes", () => {
  it("one line (row): `align` sets the **main axis** and the cross axis is centered", () => {
    for (const a of ALIGNS) {
      const x = headerFlexAxes(a, false);
      expect(x.flexDirection, a).toBe("row");
      expect(x.justifyContent, a).toBe(H[a]); // ← in #40 this was the constant "center"
      expect(x.alignItems, a).toBe("center");
    }
  });

  it("two lines (column): `align` sets the **cross axis** and the main axis is centered", () => {
    for (const a of ALIGNS) {
      const x = headerFlexAxes(a, true);
      expect(x.flexDirection, a).toBe("column");
      expect(x.alignItems, a).toBe(H[a]);
      expect(x.justifyContent, a).toBe("center");
    }
  });

  // This invariant catches the regression: in any direction `align` must live on as **horizontal**
  // alignment.
  it("the horizontal alignment intent is preserved regardless of direction", () => {
    for (const a of ALIGNS) {
      const row = headerFlexAxes(a, false);
      const col = headerFlexAxes(a, true);
      // The main axis handles horizontal in row and the cross axis in column: the **values** of the
      // responsible property must be equal
      expect(row.justifyContent, a).toBe(col.alignItems);
    }
  });

  it("`start` and `end` give different results: freezing a constant would be caught here", () => {
    expect(headerFlexAxes("start", false).justifyContent).not.toBe(headerFlexAxes("end", false).justifyContent);
    expect(headerFlexAxes("start", true).alignItems).not.toBe(headerFlexAxes("end", true).alignItems);
  });

  it("textAlign is the side truncated text sticks to, mapped to CSS values", () => {
    expect(headerFlexAxes("start", false).textAlign).toBe("left");
    expect(headerFlexAxes("center", false).textAlign).toBe("center");
    expect(headerFlexAxes("end", false).textAlign).toBe("right");
    // Independent of direction, since it is alignment within the span
    expect(headerFlexAxes("end", true).textAlign).toBe("right");
  });
});
