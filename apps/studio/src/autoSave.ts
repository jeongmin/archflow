/**
 * The **when** of autosave: 03-ux §7.2 *"save after 2 seconds idle + dirty"*. **What and how** to
 * write belongs to the store's `autoSave()` (disk comparison, conflict and error decisions).
 *
 * Idle means **the document source stays unchanged for 2 seconds**. Pointer movement and selection
 * do not postpone it, or saving would be deferred forever while the user looks around the canvas.
 */
import type { AutoSaveResult } from "./store/editorStore.js";

export const AUTO_SAVE_IDLE_MS = 2000;

/** Save target: only as much of the store as is used. */
export interface AutoSaveTarget {
  autoSave(): Promise<AutoSaveResult>;
}

export interface AutoSaver {
  /** Call on every state change. If the source is unchanged, the running clock is not touched. */
  update(s: { enabled: boolean; ready: boolean; source: string; target: AutoSaveTarget }): void;
  stop(): void;
}

export function createAutoSaver(onFail: (error: unknown) => void): AutoSaver {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let armed: { source: string; target: AutoSaveTarget } | null = null;
  /**
   * The source that failed to write. It is not retried with the same content: the cause of the failure
   * (document error, permissions) is still there 2 seconds later, so without this the same notice
   * would repeat every 2 seconds.
   */
  let failed: { source: string; target: AutoSaveTarget } | null = null;

  const same = (a: typeof armed, b: { source: string; target: AutoSaveTarget }): boolean =>
    a !== null && a.source === b.source && a.target === b.target;

  const stop = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    armed = null;
  };

  return {
    stop,
    update({ enabled, ready, source, target }) {
      const job = { source, target };
      if (!enabled) failed = null; // Turning it off and on means "try again"
      if (!enabled || !ready || same(failed, job)) return stop();
      if (same(armed, job)) return;
      stop();
      armed = job;
      timer = setTimeout(() => {
        timer = null;
        armed = null;
        const giveUp = (): void => {
          failed = job;
          if (same(armed, job)) stop(); // A clock re-armed with the same source by a state change before the save finished
        };
        target.autoSave().then(
          (r) => {
            if (r === "refused") giveUp();
            else failed = null;
          },
          (e: unknown) => {
            giveUp();
            onFail(e);
          },
        );
      }, AUTO_SAVE_IDLE_MS);
    },
  };
}
