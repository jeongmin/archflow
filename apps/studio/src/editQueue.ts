/**
 * Serialization of planned edits, used by App's duplicate (`Mod+D`, `Alt+drag`) and keyboard nudge
 * (§4.4).
 *
 * ## Why it is needed
 *
 * Both features plan from the model and scene in `store.getState()`. But `dispatch` changes only the
 * document (`doc`) immediately; model and scene update only when the async layout (`recompute`) is
 * done. Input arriving in between plans from **the state before the previous edit was applied**.
 * Measured (2026-09-30, while verifying the wiring recovery):
 *
 * - Pressing an arrow key 3 times in a row moved only 1px: all three wrote the same old position + 1.
 * - Pressing `Mod+D` 2 times in a row: both issued the same copy id from the old model, and the document
 *   broke with E202 (duplicate id).
 *
 * Key auto-repeat while holding a key is exactly this condition. Common input was silently ignored or
 * broke the document.
 *
 * ## What it does
 *
 * 1. [[createEditQueue]]: lines jobs up. The next job plans after the previous job's dispatch has
 *    finished, **from the state at that time**.
 * 2. [[createNudgeCoalescer]]: merges nudge inputs that have not started yet into one. With only the
 *    queue, jobs pile up faster than layout while a key is held, and the node keeps moving long after
 *    release. Merging keeps at most one job waiting, so it stops as soon as you let go and still
 *    moves by everything you pressed.
 */
import type { NudgeDir } from "./nudge.js";
import type { SelectionTarget } from "./selectionVisibility.js";

export interface EditQueue {
  /**
   * Puts a job at the end of the queue. It starts **after** the previous one finishes; for that to
   * hold, the job must `await` its dispatch (otherwise the next job starts before layout).
   *
   * The returned Promise resolves when the job ends (even if it fails).
   */
  enqueue(job: () => Promise<unknown>): Promise<void>;
}

export function createEditQueue(onError: (err: unknown) => void = (err) => console.error(err)): EditQueue {
  let tail: Promise<void> = Promise.resolve();
  return {
    enqueue(job) {
      /**
       * Failures end here: if a rejection propagated down the queue, none of the later jobs would run.
       * Edit failures in the store do not throw but report with `false` and diagnostics, so only
       * programming errors reach this point. So they are surfaced through `onError`, not swallowed.
       */
      const run = tail.then(job).then(
        () => undefined,
        (err: unknown) => onError(err),
      );
      tail = run;
      return run;
    },
  };
}

export interface NudgeJob {
  dir: NudgeDir;
  /** Merged distance (px): used by free parents. */
  step: number;
  /** Merged input count: used for order steps in auto parents (one input is one slot, regardless of `Shift`). */
  times: number;
  /** Selection at input time. Compared **by content** when deciding whether to merge ([[sameTargets]]). */
  targets: readonly SelectionTarget[];
}

/**
 * Same targets? Compared **by content**, not by reference. App's `selection` is derived into a new
 * array whenever the scene changes (`pruneSelection`), so if an earlier move applies while the key is
 * held, the reference changes even though the targets are the same. Comparing by reference would cut
 * off merging each time and split the waiting work in two.
 */
export function sameTargets(a: readonly SelectionTarget[], b: readonly SelectionTarget[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x.kind !== y.kind || x.id !== y.id) return false;
  }
  return true;
}

/**
 * Creates the nudge input handler. The returned function takes one key input.
 *
 * If a waiting job that **has not started** has the same direction and targets, add to it. From the
 * moment a job starts, nothing is added: adding after it went into the plan would lose that input. A
 * different direction or target puts a new job at the end of the queue (no merging to cancel out:
 * → then ← is two moves, and the order matters).
 */
export function createNudgeCoalescer(
  queue: EditQueue,
  run: (job: Readonly<NudgeJob>) => Promise<unknown>,
): (dir: NudgeDir, step: number, targets: readonly SelectionTarget[]) => void {
  let waiting: NudgeJob | null = null;
  return (dir, step, targets) => {
    if (waiting !== null && waiting.dir === dir && sameTargets(waiting.targets, targets)) {
      waiting.step += step;
      waiting.times += 1;
      return;
    }
    const job: NudgeJob = { dir, step, times: 1, targets };
    waiting = job;
    void queue.enqueue(() => {
      if (waiting === job) waiting = null;
      return run(job);
    });
  };
}
