/**
 * Alignment shortcut table: 03-ux §6:723 (`Alt+A·H·D` / `Alt+W·V·S` / `Alt+Shift+H·V`).
 *
 * Copies `panelForShortcut` of [[panels]] as is. Written as branches, the Shift combination gets
 * shadowed by ordering, a trap that already happened once there and is noted in a comment.
 */
import { normalizeKey } from "./keys.js";
import type { AlignOp } from "./components/alignment.js";

const ALIGN_SHORTCUTS: Record<string, AlignOp> = {
  a: "left",
  h: "hcenter",
  d: "right",
  w: "top",
  v: "vcenter",
  s: "bottom",
  "shift+h": "distributeH",
  "shift+v": "distributeV",
};

/**
 * Whether an `Alt` combination is an alignment action. Checking `Alt` is the caller's job.
 *
 * `normalizeKey` is required: on macOS `Alt+A` arrives as `e.key === "å"` (Alt is a special
 * character modifier). It maps back to the physical key (`e.code`). This is the same class of trap as
 * a jamo arriving under Korean input, and this repo has been burned three times already with
 * `Mod+\`, `E` and `H` ([[keys]]).
 */
export function alignForShortcut(key: string, shift: boolean, code = ""): AlignOp | null {
  const combo = `${shift ? "shift+" : ""}${normalizeKey(key, code)}`;
  // `hasOwn` is needed: a plain object literal lookup also resolves inherited members, so
  // `alignForShortcut("constructor")` would return a value (`panels.ts` closed the same hole).
  return Object.hasOwn(ALIGN_SHORTCUTS, combo) ? ALIGN_SHORTCUTS[combo]! : null;
}
