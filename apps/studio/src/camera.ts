/**
 * The three camera commands: the camera row of 03-ux §9.1 (backlog #79).
 *
 * `Shift+1` zoom to fit · `Shift+2` zoom to selection · `Shift+0` 100%.
 *
 * ## Why panning alone is not enough
 *
 * The only camera path that existed was `canvasApi.focusRect`, which is a **pan that keeps the zoom**
 * (the rule for §1.3 outline targets: the zoom must not jump while scanning rows in a list). If the
 * target is larger than the viewport, panning does not bring it in.
 *
 * **Measured** (platform, `cloud` free→row, 435px pane with the source panel open): the converted
 * result is 138% of the pane width, so **6** of the 18 nodes **disappear from the screen entirely**
 * (`encoder-host`, `encoder`, `live-captions`, `apigw`, `lambda`, `caption`). #73 left this behavior and did not
 * touch the camera because §4.3 does not require it; what is needed is not a conversion-only
 * exception but these three commands.
 *
 * ## A spot where keyboard layout matters
 *
 * On a US layout `Shift+1` arrives as **`e.key === "!"`** (`code === "Digit1"`). Looking only at
 * `e.key` fails: `Mod+\`, `E`, `H` and `Alt+A` were burned four times by the same class of problem,
 * which is why [[keys]] `normalizeKey` exists. With a `Digit([0-9])` branch added there, **this file
 * looks only at physical keys**.
 */
import type { NodeId, Rect, Scene } from "@archflow/core";
import { normalizeKey } from "./keys.js";
import type { SelectionTarget } from "./selectionVisibility.js";

export type CameraCommand = "fit" | "zoomSelection" | "reset";

const CAMERA_SHORTCUTS: Record<string, CameraCommand> = {
  "shift+1": "fit",
  "shift+2": "zoomSelection",
  "shift+0": "reset",
};

/**
 * Is this `Shift` combination a camera command? Checking that there is no modifier besides `Shift` is
 * the caller's job (same contract as [[align]] `alignForShortcut`).
 *
 * `hasOwn` is needed: a plain object literal lookup also resolves inherited members, so
 * `cameraForShortcut("constructor")` would return a value ([[panels]] closed the same hole).
 */
export function cameraForShortcut(key: string, shift: boolean, code = ""): CameraCommand | null {
  const combo = `${shift ? "shift+" : ""}${normalizeKey(key, code)}`;
  return Object.hasOwn(CAMERA_SHORTCUTS, combo) ? CAMERA_SHORTCUTS[combo]! : null;
}

/**
 * Rectangle enclosing the selection (flow coordinates). `null` if the selection is empty or has only
 * ids missing from the scene.
 *
 * **Nodes and edges are counted together.** The outline did the same computation separately for
 * targets (node `rect`) and the edge list (bbox of the points); a multi-selection can mix the two, so
 * they are merged into one function.
 *
 * Hidden nodes need no special care: the selection only contains what passed App's `pruneSelection`
 * (StatusBar receives the same value), and ids missing from the scene are filtered out here.
 */
export function selectionBounds(scene: Scene | null, selection: readonly SelectionTarget[]): Rect | null {
  if (scene === null) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const grow = (x: number, y: number, w: number, h: number): void => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  };
  for (const t of selection) {
    if (t.kind === "node") {
      const r = nodeRect(scene, t.id);
      if (r !== null) grow(r.x, r.y, r.w, r.h);
    } else {
      const pts = scene.edges.find((e) => e.id === t.id)?.points;
      if (pts === undefined || pts.length === 0) continue;
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      grow(Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    }
  }
  return minX === Infinity ? null : { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** Rectangle of this node in the scene. The `rectOf` used by outline targets was moved up here. */
export function nodeRect(scene: Scene | null, id: NodeId): Rect | null {
  return scene?.nodes.find((n) => n.id === id)?.rect ?? null;
}
