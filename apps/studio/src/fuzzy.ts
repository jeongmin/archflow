/**
 * Fuzzy matching, shared by command, node and view search in the command palette (03-ux §6). When the
 * §5.4 search overlay arrives, it will use the same function (the spec says "same index as 5.4
 * search").
 *
 * ## Why no library
 *
 * §5.4 only says *"fuzzysort family"*. With dozens of commands and hundreds of nodes, the size is not
 * a performance issue, and what this app needs is **Hangul handling**, which libraries lack:
 *
 * - **Initial consonant search**: `ㅈㄹ` matches `정렬`. It is the fastest way to type a Korean command
 *   name.
 * - **Last character still composing**: so results don't flicker while the IME goes through `정려` to
 *   `정렬`, a last syllable without its final consonant matches syllables with the same initial
 *   consonant and vowel (`려` → `렬`).
 *
 * Scores are only for relative comparison. The absolute value means nothing.
 */

export interface FuzzyMatch {
  score: number;
  /** Positions of matched characters (in the original text), for bolding. Ascending. */
  indices: number[];
}

const SYLLABLE_BASE = 0xac00;
const SYLLABLE_LAST = 0xd7a3;
/** The 19 compatibility jamo initial consonants, in the same order as the Unicode syllable initial index. */
const CHOSEONG = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";

function isSyllable(code: number): boolean {
  return code >= SYLLABLE_BASE && code <= SYLLABLE_LAST;
}

/** Initial consonant of a syllable (compatibility jamo). `null` if not a syllable. */
export function choseongOf(ch: string): string | null {
  const code = ch.charCodeAt(0);
  if (!isSyllable(code)) return null;
  return CHOSEONG[Math.floor((code - SYLLABLE_BASE) / 588)] ?? null;
}

/**
 * Does query character `q` match text character `t`? Both are already lowercase.
 *
 * `composing` means `q` is **the last character of the query**: only that character may let a syllable
 * without a final consonant match one with it. Allowing this for middle characters would get too
 * broad, e.g. `가나` matching `각난`.
 */
function charMatches(q: string, t: string, composing: boolean): boolean {
  if (q === t) return true;
  if (CHOSEONG.includes(q)) return choseongOf(t) === q;
  if (!composing) return false;
  const qc = q.charCodeAt(0);
  const tc = t.charCodeAt(0);
  if (!isSyllable(qc) || !isSyllable(tc)) return false;
  const qOff = qc - SYLLABLE_BASE;
  // Only syllables without a final consonant (`final index 0`): one already typed must match exactly.
  return qOff % 28 === 0 && tc - SYLLABLE_BASE - ((tc - SYLLABLE_BASE) % 28) === qOff;
}

/** Is this position a "word start"? After a space or separator, or at the very beginning. */
function isWordStart(text: string, i: number): boolean {
  if (i === 0) return true;
  return /[\s\-_./·(:>›]/.test(text[i - 1]!);
}

/**
 * Returns score and positions if `query` matches `text`, otherwise `null`. An empty query matches
 * everything with score 0.
 *
 * Two tiers:
 * 1. **Contiguous substring** (including the initial consonant and composing rules): strongest.
 *    Higher the nearer the start and at a word start.
 * 2. **Order-preserving subsequence** (`ㅈㄹ`, `alg` → `align`): higher with longer contiguous runs
 *    and smaller gaps.
 *
 * Spaces in the query are ignored: `좌 정렬` and `좌정렬` must be the same (spacing in command names
 * is inconsistent).
 */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const q = query.toLowerCase().replace(/\s+/g, "");
  if (q.length === 0) return { score: 0, indices: [] };
  const t = text.toLowerCase();
  if (q.length > t.length) return null;

  const last = q.length - 1;
  const at = (qi: number, ti: number): boolean => charMatches(q[qi]!, t[ti]!, qi === last);

  // 1) contiguous substring
  for (let start = 0; start + q.length <= t.length; start++) {
    let ok = true;
    for (let k = 0; k < q.length; k++) {
      if (!at(k, start + k)) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    const indices = Array.from({ length: q.length }, (_, k) => start + k);
    const score =
      1000 +
      (start === 0 ? 300 : isWordStart(t, start) ? 150 : 0) -
      start * 2 -
      (t.length - q.length) * 0.5;
    return { score, indices };
  }

  // 2) subsequence: pick greedily from the front, but prefer a word start when one can be matched.
  //    Only if the later characters can still match after it, though; otherwise `pp` grabs the head of
  //    `panel` in `split panel` first and loses the second `p`.
  const canFinish = (qi: number, from: number): boolean => {
    let j = from;
    for (let k = qi; k < q.length; k++) {
      while (j < t.length && !at(k, j)) j++;
      if (j >= t.length) return false;
      j++;
    }
    return true;
  };
  const indices: number[] = [];
  let ti = 0;
  for (let qi = 0; qi < q.length; qi++) {
    let found = -1;
    let firstAny = -1;
    for (let j = ti; j < t.length; j++) {
      if (!at(qi, j)) continue;
      if (firstAny < 0) firstAny = j;
      const preferred = isWordStart(t, j) || (indices.length > 0 && j === indices[indices.length - 1]! + 1);
      if (preferred && canFinish(qi + 1, j + 1)) {
        found = j;
        break;
      }
    }
    if (found < 0) found = firstAny;
    if (found < 0) return null;
    indices.push(found);
    ti = found + 1;
  }
  let score = 500 - indices[0]! * 2 - (t.length - q.length) * 0.5;
  for (let k = 0; k < indices.length; k++) {
    const i = indices[k]!;
    if (isWordStart(t, i)) score += 30;
    if (k > 0) {
      const gap = i - indices[k - 1]! - 1;
      score += gap === 0 ? 20 : -Math.min(gap, 10) * 3;
    }
  }
  return { score, indices };
}
