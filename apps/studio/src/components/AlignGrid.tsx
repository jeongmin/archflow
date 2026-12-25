/**
 * Align and distribute button set: the toolbar of 03-ux §4.2 and the inspector grid of §1.5 are
 * **the same component** (§1.5:181 says *"align button grid (same icons as 4.2)"*).
 *
 * Availability is not decided again here: the single `alignScope` in [[alignment]] covers toolbar
 * enabling, the rejection message and the actual commit guard **all together**. With two copies you
 * get buttons that press but do nothing.
 *
 * Icons are characters. This repo has no icon set (the palette also gets by with emoji and
 * characters), and that beats adding SVG assets for 8 buttons; the tooltip names them and their
 * shortcuts.
 */
import type { CSSProperties } from "react";
import { INK, LINE, STATE, SURFACE } from "@archflow/core";
import type { ResolvedModel, Scene } from "@archflow/core";
import type { SelectionTarget } from "../selectionVisibility.js";
import { alignScope, describeForecast, forecastOverlap, type AlignOp } from "./alignment.js";

interface Item {
  op: AlignOp;
  glyph: string;
  name: string;
  key: string;
}

/** Exactly the §4.2 order: `[left][h-center][right] | [top][v-center][bottom] | [h-dist][v-dist]`. */
const ITEMS: readonly (Item | "gap")[] = [
  { op: "left", glyph: "⇤", name: "Align left", key: "Alt+A" },
  { op: "hcenter", glyph: "↔", name: "Align horizontal centers", key: "Alt+H" },
  { op: "right", glyph: "⇥", name: "Align right", key: "Alt+D" },
  "gap",
  { op: "top", glyph: "⇧", name: "Align top", key: "Alt+W" },
  { op: "vcenter", glyph: "↕", name: "Align vertical centers", key: "Alt+V" },
  { op: "bottom", glyph: "⇩", name: "Align bottom", key: "Alt+S" },
  "gap",
  { op: "distributeH", glyph: "⇹", name: "Distribute horizontally", key: "Alt+Shift+H" },
  { op: "distributeV", glyph: "⇳", name: "Distribute vertically", key: "Alt+Shift+V" },
];

/**
 * `warns` = this direction creates overlaps (#64). **It is not blocked**: overlap is a normal result
 * of alignment and is sometimes intended. Only the border color changes to catch the eye, and the
 * tooltip gives the reason (the text color stays, to distinguish it from the disabled gray: an amber
 * border reads as "possible, but careful").
 */
const btn = (enabled: boolean, warns = false): CSSProperties => ({
  width: 26,
  height: 24,
  padding: 0,
  fontSize: 13,
  lineHeight: "22px",
  textAlign: "center",
  border: `1px solid ${enabled && warns ? STATE.warn.line : LINE.border}`,
  borderRadius: 6,
  background: SURFACE.panel,
  color: enabled ? INK.strong : INK.faint,
  cursor: enabled ? "pointer" : "not-allowed",
  flex: "none",
});

export interface AlignGridProps {
  model: ResolvedModel | null;
  scene: Scene | null;
  targets: readonly SelectionTarget[];
  onAlign(op: AlignOp): void;
}

export function AlignGrid({ model, scene, targets, onAlign }: AlignGridProps) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
      {ITEMS.map((item, i) => {
        if (item === "gap") return <span key={`gap${i}`} style={{ width: 6, flex: "none" }} />;
        const scope = alignScope({ model, scene, targets, op: item.op });
        const enabled = scope.ok;
        /**
         * **Overlap forecast before the press** (#64). Alignment matches only one axis, so if the other stays
         * as is, elements pile up in a line, and the result differs drastically per button. Measured (8
         * minimal nodes): `left align` overlaps 21/28 pairs, `top align` 1/28. Without a forecast the user
         * learns by undoing after pressing.
         *
         * Not computed for disabled buttons: `forecastOverlap` filters rejections through the same
         * `alignScope` and gives 0 anyway, but showing the rejection message comes first, so it is not called.
         */
        const warn = enabled ? describeForecast(forecastOverlap({ model, scene, targets, op: item.op })) : null;
        return (
          <button
            key={item.op}
            type="button"
            disabled={!enabled}
            // **The tooltip says** why it is disabled: this app has no modals, and a gray button that does not
            // say why it cannot be pressed is the worst state (same lesson as #56). The overlap forecast goes in
            // the same place.
            title={
              enabled
                ? warn === null
                  ? `${item.name} (${item.key})`
                  : `${item.name} (${item.key})\n${warn}`
                : `${item.name} — ${scope.message}`
            }
            style={btn(enabled, warn !== null)}
            onClick={() => onAlign(item.op)}
          >
            {item.glyph}
          </button>
        );
      })}
    </div>
  );
}
