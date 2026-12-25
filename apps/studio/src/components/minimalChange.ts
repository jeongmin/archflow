/**
 * The **minimal contiguous range** change from `a` → `b`. `null` if they are equal.
 *
 * The store→editor sync uses this (03-ux §2.1). With full replacement (`from: 0, to: length`),
 * CodeMirror cannot map the caret, so it **rewinds to position 0**, and trying to restore it by
 * absolute offset created an anchor outside the document on CRLF documents and crashed the app
 * (measured in review). With a minimal range CM maps the caret itself, so no restore code is needed:
 * that whole chain disappears.
 *
 * It is a simple approach that only trims the common prefix and suffix. Real changes on this path are
 * usually **one contiguous edit** (io edits the source with range-based splices), and then it is
 * exactly minimal. If both ends differ, it naturally degrades to full replacement, which is the right
 * answer in that case (the file was replaced wholesale from outside).
 *
 * Even if a cut falls on a surrogate pair boundary, the result string equals `b` by definition: it is
 * `a[0,start) + b[start,endB) + a[endA,)`, where the front is the common prefix and the back is the
 * common suffix.
 */
export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

export function minimalChange(a: string, b: string): TextChange | null {
  if (a === b) return null;
  const max = Math.min(a.length, b.length);
  let start = 0;
  while (start < max && a.charCodeAt(start) === b.charCodeAt(start)) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a.charCodeAt(endA - 1) === b.charCodeAt(endB - 1)) {
    endA--;
    endB--;
  }
  return { from: start, to: endA, insert: b.slice(start, endB) };
}
