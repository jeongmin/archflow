/**
 * The **sole owner** of the line ending (EOL) policy: backlog #32.
 *
 * Problem: when CodeMirror creates a document it folds **both** `\r\n` and a lone `\r` into `\n`. So
 * opening a CRLF file makes the editor text permanently differ from the file bytes, and all code using
 * the string identity of the two as its criterion is silently wrong (5 measured defects: see
 * IMPLEMENTATION_STATUS).
 *
 * Solution (option B, the VS Code `files.eol` way): **only LF exists inside the app.** When coming in
 * from disk, `detectEol` splits the EOL off as a document property and `toLf` folds it. Only on the
 * way out does `restoreEol` put it back. Then "editor text == store source" is true again, those
 * defects disappear **all at once**, and the disk bytes are preserved (P6).
 *
 * Why LF is the internal standard: there is no choice. CodeMirror **does not allow** `\r` into the doc
 * (the insert string of a `ChangeSet` is split by the same rule). So the internal standard must be LF.
 */

/** Supported line endings. See the `restoreEol` comment for why a lone `\r` (classic Mac) is included. */
export type Eol = "\n" | "\r\n" | "\r";

/**
 * Terminator recognition regex. **It must be the same set as CodeMirror's `DefaultSplit`
 * (`/\r\n?|\n/`)**: that is why this module exists. `toLf` must give character for character the same
 * result as CodeMirror's document creation for the invariant "store source == editor doc" to hold. If
 * this equality breaks, the dirty candidate returns to permanently true, so `sourceEol.test.ts`
 * **calls CodeMirror directly** to check equivalence.
 */
const TERMINATOR = /\r\n|\r|\n/g;

/**
 * Dominant line ending. **LF is the default and non-LF requires a majority of all terminators.**
 *
 * The majority rule is used because it has no tie branch and is deterministic. In the common case
 * without a lone `\r` (`cr === 0`) it is exactly the same as VS Code's `crlf > lf ? CRLF : LF`.
 *
 * "The first line ending wins" was not adopted: deleting the first line would flip the whole file's
 * EOL.
 */
export function detectEol(raw: string): Eol {
  let crlf = 0;
  let lf = 0;
  let cr = 0;
  TERMINATOR.lastIndex = 0;
  for (let m = TERMINATOR.exec(raw); m !== null; m = TERMINATOR.exec(raw)) {
    if (m[0] === "\r\n") crlf++;
    else if (m[0] === "\r") cr++;
    else lf++;
  }
  if (crlf > lf + cr) return "\r\n";
  if (cr > lf + crlf) return "\r";
  return "\n"; // 0 terminators and ties all land here
}

/** All terminators to LF. Idempotent, and returns the original when there is no `\r` (no cost on the common path). */
export function toLf(text: string): string {
  return text.indexOf("\r") === -1 ? text : text.replace(TERMINATOR, "\n");
}

/**
 * Restores LF text to the given EOL. Returns the original if `eol === "\n"`.
 *
 * For pure files **`restoreEol(toLf(raw), detectEol(raw)) === raw`** holds: this is all of P6 (byte
 * preservation). It intentionally does not hold only for mixed line ending files, which are then
 * **healed** to the dominant EOL (backlog #32 has the reasoning).
 *
 * Why a lone `\r` is among the supported ones: without it, a CR file's store source stays folded to LF
 * and on save **destroys bytes that are preserved today**. One more detection bucket is far cheaper.
 */
export function restoreEol(text: string, eol: Eol): string {
  if (eol === "\n") return text;
  return text.replace(/\n/g, eol);
}

/**
 * The EOL properties of those disk bytes, **bundled as one value** (backlog #46 plumbing).
 *
 * `eol` and `mixed` describe exactly **the same subject**: *"the disk bytes the current buffer came
 * from"*. Carried separately, the update points split and only one side moves, and then the display
 * lies silently: measured, that happened in **5 transitions** including conflict resolution and reload
 * undo. Bundling makes divergence impossible. (For the same reason `layoutCache` is a
 * `{hash, result, opts}` bundle: the #35 defect was that separation.)
 */
export interface EolInfo {
  readonly eol: Eol;
  /** Were those bytes not EOL-pure = saving unifies them to the dominant EOL. */
  readonly mixed: boolean;
}

/**
 * Reads the EOL properties from disk bytes. The test is **the round trip expression as is**:
 * `restoreEol(toLf(raw), eol) !== raw` is exactly equivalent to "saving changes the bytes", and that
 * equality is all of P6 (see the `restoreEol` comment above).
 *
 * Do not change it to a counting formula (comparing terminator counts): a value coming from two places
 * can diverge, and then the reason this file is the sole owner of the EOL rules is gone.
 */
export function readEolInfo(raw: string): EolInfo {
  const eol = detectEol(raw);
  return { eol, mixed: restoreEol(toLf(raw), eol) !== raw };
}
