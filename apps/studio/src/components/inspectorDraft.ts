/**
 * Local draft while typing: the commit timing device shared by the inspector's text and number inputs.
 *
 * Wiring the def value straight to the input's value makes the input revert, because model is recomputed
 * on every render. So a local draft is used while typing and committed on blur or Enter (03-ux §1.5).
 *
 * Why the draft is **kept twice, in a ref and in state**, is why this file exists: the `blur()` called by
 * the Enter and Esc handlers dispatches focusout **synchronously**, so the same render's `onBlur` →
 * commit re-enters before React flushes setState. With state alone the re-entry sees the old draft of a
 * stale closure and (a) Esc commits the value it meant to discard, (b) Enter sends the same op twice and
 * makes 2 history entries (one undo is swallowed). `take` empties the ref synchronously before dispatch,
 * turning the re-entry into a no-op.
 */
import { useRef, useState } from "react";

export interface CommitDraft<K extends string> {
  /** For rendering: untouched keys are absent (just show the document value). */
  draft: Partial<Record<K, string>>;
  /** Applies input. `undefined` discards the draft (= back to the document value, Esc). */
  write(key: K, value: string | undefined): void;
  /** Reads the draft and **empties it synchronously**. `undefined` if untouched. Call before commit. */
  take(key: K): string | undefined;
}

export function useCommitDraft<K extends string>(): CommitDraft<K> {
  const pending = useRef<Partial<Record<K, string>>>({});
  const [draft, setDraft] = useState<Partial<Record<K, string>>>({});

  function write(key: K, value: string | undefined): void {
    const next = { ...pending.current };
    if (value === undefined) delete next[key];
    else next[key] = value;
    pending.current = next;
    setDraft(next);
  }

  function take(key: K): string | undefined {
    const value = pending.current[key];
    if (value === undefined) return undefined; // Untouched, or this commit was already handled
    write(key, undefined);
    return value;
  }

  return { draft, write, take };
}
