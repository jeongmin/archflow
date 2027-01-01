/**
 * Multi-selection → list of source highlight lines (03-ux §2.2 "multi-selection highlights all").
 *
 * There are two reasons it is a pure function, and **both are measured traps**:
 *
 * 1. **CodeMirror enforces sorting.** Calling `RangeSetBuilder.add` in reverse order throws:
 *    *"Ranges must be added sorted by 'from' position and 'startSide'"*. Selection order is the order
 *    the user picked, unrelated to source order, so a plain map **kills the editor** depending on click
 *    order.
 * 2. **Spans contain each other.** A container span wraps its descendants' spans entirely (of the 18
 *    fixture node spans, **30 containment pairs**). Adding the same line twice does not throw, but
 *    decorations silently stack twice: the background darkens and one layer remains on removal.
 *
 * So "flatten to a set of line numbers → sort → dedupe" is done here in one go, and the editor only
 * consumes the result in order.
 */
import type { SourceSpan } from "@archflow/io";

/** Minimal contract CodeMirror `Text` already meets; kept narrow so tests can build it by hand. */
export interface LineIndex {
  /** Document length (character count). Used to clamp spans. */
  length: number;
  /** Offset → the line number (1-based) that offset belongs to. */
  lineAt(offset: number): number;
}

/**
 * **Line numbers** to highlight: ascending, no duplicates.
 *
 * `span.end` is an **exclusive** end, and a block node's end points **after** the newline. Used as is,
 * the next line is caught and the highlight **bleeds into the next sibling** (measured: selecting `svcs`
 * also painted the sibling `signin`). Step back one character to get the last line.
 */
export function highlightLines(spans: readonly SourceSpan[], doc: LineIndex): number[] {
  const out = new Set<number>();
  for (const span of spans) {
    const from = Math.max(0, Math.min(span.start, doc.length));
    const to = Math.max(from, Math.min(span.end, doc.length));
    const first = doc.lineAt(from);
    const last = doc.lineAt(Math.max(from, to - 1));
    for (let n = first; n <= last; n++) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * Scroll target: **the earliest span in the source** (§2.2 "scroll to the first item only").
 *
 * Reading "first item" as selection order would jump somewhere odd when something added later with
 * Shift is off screen. Source order is the "top" the user expects.
 */
export function scrollAnchor(spans: readonly SourceSpan[]): SourceSpan | null {
  let best: SourceSpan | null = null;
  for (const s of spans) if (best === null || s.start < best.start) best = s;
  return best;
}
