/**
 * **Browser surface** of unsaved work: 03-ux §7.2.
 *
 * Inside the app there are already three dirty indicators (top bar file name `●`, status bar `Unsaved`,
 * source panel header). What was missing are the two **surfaces the browser knows**:
 *
 * 1. **Tab title**: the only place to notice dirty from another tab. It is currently fixed to
 *    `archflow studio` in `index.html`, so not even the file name shows.
 * 2. **`beforeunload` guard**: measured, the whole repo has **0** `beforeunload`. Closing or reloading
 *    the tab while unsaved **loses it without any warning**. Autosave and crash snapshots are not
 *    implemented (the other two items of §7.2), so this is the only safety net now.
 *
 * The decision itself is just `snapshot.dirty`: that field already sums three things (uncommitted source
 * candidate, doc hash, source string). So what this file decides is the **text**, and text is worth
 * testing.
 */

/** Dirty indicator: the same character goes before the top bar file name (§7.2 writes it as `●`). */
const DOT = "●";

const APP_NAME = "archflow";

/**
 * Tab title, in the form `● shop.arch.yaml — archflow` (§7.2).
 *
 * The file name goes **first** because a narrow browser tab cuts off the end: with many tabs the app name
 * is the same everywhere and only the file name differs. `●` goes even further forward, so it survives
 * however narrow the tab is.
 *
 * If the file name is empty (the port does not know it yet), only the app name is used, to avoid debris
 * like `● — archflow`.
 */
export function documentTitle(fileName: string, dirty: boolean): string {
  const name = fileName.trim();
  if (name === "") return dirty ? `${DOT} ${APP_NAME}` : APP_NAME;
  return `${dirty ? `${DOT} ` : ""}${name} — ${APP_NAME}`;
}
