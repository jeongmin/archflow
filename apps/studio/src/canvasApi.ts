/**
 * Canvas command channel: the only window for pushing commands from **outside the
 * `ReactFlowProvider` to inside**.
 *
 * Until now only two channels crossed the provider boundary, and **both flowed only from inside to
 * outside**: `viewportCenterRef` (a center coordinate getter) used by palette click creation, and
 * `canvasReadout` (cursor and zoom push) that the status bar subscribes to. So there was no way to ask
 * "show me this node", and `setCenter`, `fitBounds` and `setViewport` were **never called anywhere**
 * in the repo.
 *
 * The outline target button and edge list clicks (03-ux §1.3 tab B) are its first consumers. Keeping
 * the existing getter and adding a separate command ref would make two copies of one concept, so they
 * are merged into **one API object**: several unimplemented consumers are waiting for the same path
 * (status bar `Zoom %` menu · fit on entering N-hop focus · search live preview · command palette `@`
 * jump · source caret → camera §2.2).
 */
import type { Rect, Vec2 } from "@archflow/core";

export interface CanvasApi {
  /** Center of the visible area (flow coordinates). Reads no DOM: computed from the RF store transform. */
  viewportCenter(): Vec2 | null;
  /**
   * Brings this rectangle on screen.
   *
   * - `"pan"` (default): centers it and **keeps the zoom**. The spec says "move the camera" (§1.3
   *   targets), and changing the zoom via fit would make it jump on every row scanned in a list.
   * - `"zoom"`: **also adjusts the zoom** so the rectangle fills the viewport (§9.1 `Shift+2` zoom to
   *   selection). Needed because panning cannot fit a target larger than the viewport (backlog #79).
   */
  focusRect(rect: Rect, mode?: "pan" | "zoom"): void;
  /** Fit so the whole document is visible: §9.1 `Shift+1`. RF handles hidden nodes and nodeOrigin. */
  fitAll(): void;
  /** Set zoom to 100%, keeping the screen center: §9.1 `Shift+0`. */
  resetZoom(): void;
}

/** Filled when Canvas mounts and cleared when it unmounts. `null` = no canvas yet. */
export type CanvasApiRef = { current: CanvasApi | null };
