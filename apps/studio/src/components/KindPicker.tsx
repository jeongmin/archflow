/**
 * A group of kind selection chips: §8.2 *"inspector kind dropdown (**colour swatch**)"* and the kind
 * picking of the §8.1 connect tool.
 *
 * Extracted from the connect tool chips of `Palette`. The same shape was about to exist twice (the edge
 * inspector is the third consumer), and if the swatch, active mark and tooltip rules diverged, users
 * would see a different widget.
 *
 * **Chips, not a dropdown.** The spec says "dropdown", but this repo's kinds are defined by the document,
 * usually 5 to 7 (6 in the fixture), and the point is **picking at a glance** with colour swatches.
 * `<select>` cannot put colour into `<option>` and browsers mostly ignore per-item tooltips: §8.1 is
 * already implemented as chips, so this matches it. If items multiply, a collapsing form can be
 * considered then.
 *
 * `mixed` means the values differ in a multi-selection (`multiEdits.CommonValue`): no chip is active and
 * the label says so. Picking one in that state sends **that value to all**.
 */
import type { CSSProperties } from "react";
import { ACCENT, INK, LINE, SURFACE } from "@archflow/core";
import type { KindOption } from "./edgeCreation.js";

export interface KindPickerProps {
  kinds: readonly KindOption[];
  /** Current value. `"mixed"` = differs within the selection. `undefined` = nothing to show. */
  active: string | "mixed" | undefined;
  onPick(kind: string): void;
  /** Text to put before each chip's tooltip: the caller gives context (such as "these 3 edges "). */
  titlePrefix?: string;
}

const chip = (on: boolean): CSSProperties => ({
  display: "flex",
  alignItems: "center",
  gap: 5,
  padding: "3px 7px",
  borderRadius: 6,
  border: `1px solid ${on ? ACCENT.base : LINE.hairline}`,
  background: on ? ACCENT.soft : SURFACE.panel,
  cursor: "pointer",
  fontFamily: "inherit",
  fontSize: 11,
  color: INK.strong,
});

export function KindPicker({ kinds, active, onPick, titlePrefix }: KindPickerProps) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
      {kinds.map((k) => (
        <button
          key={k.name}
          type="button"
          title={`${titlePrefix ?? ""}${k.label === k.name ? k.name : `${k.name} — ${k.label}`}`}
          style={chip(active === k.name)}
          onClick={() => onPick(k.name)}
        >
          <span style={{ width: 14, height: 3, borderRadius: 2, background: k.color, flex: "0 0 auto" }} />
          {k.name}
        </button>
      ))}
    </div>
  );
}
