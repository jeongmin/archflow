/**
 * `Esc` priority chain: 03-ux §3.3 *"① close an open overlay (palette/search/modal) → ② cancel inline
 * editing → ③ clear selection → ④ leave one context level → ⑤ leave focus mode.
 * **Consume only one at a time**"* (backlog #77).
 *
 * ## This is a bug fix, not a new feature
 *
 * That rule was **broken**. There were four `Esc` consumers and **0 keyboard `stopPropagation` calls
 * in the whole repo** (measured). So one press was consumed by two or more. Repro: select 2 nodes →
 * `E` (connect tool) → open `Layout ▾` → `Esc` = **the menu closes and the connect tool turns off**,
 * because each dropdown added its own `window` listener and nobody stopped the event.
 *
 * So the structure was inverted: overlays **do not add listeners but report "opened"**
 * (`pushOverlay`), and `App` takes the key with **one capture-phase listener**, runs only the one step
 * `escapeStep` picks, and stops the event.
 *
 * ## Why a pure function
 *
 * This repo has **no DOM test environment** (vitest `environment: "node"`). If the priority were
 * written as if-else inside a listener, nobody could enforce the order, which is how this defect
 * arose in the first place. So the decision is a pure function from state to action, and the listener
 * **only executes** the result (the same style as `planAlign`/`escapeStep`).
 *
 * ## ② inline editing is not in this chain: the editing surface owns its `Esc`
 *
 * When focus is in `INPUT`/`TEXTAREA`/`contenteditable`, the chain **yields** (a guard in the
 * executor). The element's own handler runs first (even with a capture listener, we just return), and
 * that is step ②: the inspector's commit inputs already work this way (`inspectorShell`). The cost is
 * that **inputs inside an overlay must handle their own `Esc`** (number fields in `SpacingMenu` = close
 * the menu). That makes "who owns it" visible in code and keeps the chain from guessing when it may
 * throw away someone else's draft.
 */

/** How one overlay closes itself. */
type Closer = () => void;

/**
 * Stack of open overlays: **LIFO**. The one opened later closes first (the natural order for nested
 * menus and modals).
 *
 * A module-scope store, the same convention as `panels.ts`: registration has to work from anywhere in
 * the React tree (toolbar, inspector, canvas overlays), and those three have no common ancestor
 * context.
 */
const stack: { id: number; close: Closer }[] = [];
let seq = 0;

/**
 * Reports "I am open". Call the return value as a cleanup to unregister (use it directly as the
 * `useEffect` return).
 *
 * The caller (the hook) is responsible for not registering the same overlay twice: call it once while
 * `open` is true.
 */
export function pushOverlay(close: Closer): () => void {
  const id = ++seq;
  stack.push({ id, close });
  return () => {
    const at = stack.findIndex((o) => o.id === id);
    if (at >= 0) stack.splice(at, 1);
  };
}

/** Number of overlays open now: input to `escapeStep`. */
export function overlayCount(): number {
  return stack.length;
}

/** Closes the most recently opened overlay. Does nothing if there is none. */
export function closeTopOverlay(): boolean {
  const top = stack[stack.length - 1];
  if (top === undefined) return false;
  top.close();
  return true;
}

/** Test only: empties the module-scope stack. */
export function resetOverlaysForTest(): void {
  stack.length = 0;
}

export interface EscapeState {
  /** Number of open overlays (`overlayCount()`). */
  overlays: number;
  /**
   * Connect tool (§8.1). `off` = off, `armed` = a source is set, `idle` = on but no source.
   *
   * **This step is not in the spec's 5-step list.** The tool is neither an overlay nor inline editing,
   * but "I want out of this mode now" is the most common intent of `Esc`, so it sits between ② and ③,
   * before clearing the selection (while the mode is on the selection is secondary, and the tool's hint
   * chip is on screen, so you can see what was consumed).
   */
  connect: "off" | "armed" | "idle";
  /** Number of selected elements. */
  selection: number;
  /** Whether we are inside a context other than the root (§3.3 ④). */
  inContext: boolean;
  /**
   * Whether we are in focus mode (§5.3, ⑤).
   *
   * **Today it is always `false`**: no code sets `viewState.focus` (the `F` key and focus badge are not
   * implemented). The branch is in place because the order is the contract: when something starts
   * setting it, only one line at the call site should change, not this file.
   */
  focusMode: boolean;
}

export type EscapeAction =
  | "overlay"
  | "connect-source"
  | "connect-off"
  | "deselect"
  | "exit-context"
  | "exit-focus"
  | "none";

/**
 * **What one `Esc` consumes.** Returns exactly one: this function is the source of truth for the
 * priority.
 *
 * `none` means "nothing to consume", and then the executor does **not** stop the event (does not block
 * the default behavior of the browser, CM and others).
 */
export function escapeStep(s: EscapeState): EscapeAction {
  if (s.overlays > 0) return "overlay"; // ①
  // ② Canceling inline editing belongs to the editing surface: see the file header comment.
  if (s.connect === "armed") return "connect-source";
  if (s.connect === "idle") return "connect-off";
  if (s.selection > 0) return "deselect"; // ③
  if (s.inContext) return "exit-context"; // ④
  if (s.focusMode) return "exit-focus"; // ⑤
  return "none";
}

/**
 * Should the chain **yield** for this event? The editing surface owns its `Esc` (②).
 *
 * `App`'s existing bare-key handler already uses the same guard
 * (`tag === "INPUT" || … || isContentEditable`). It is extracted here because the chain runs in the
 * **capture phase**, ahead of element handlers: without the guard, pressing `Esc` while editing a
 * value in the inspector would clear the selection instead of restoring the draft.
 */
export function yieldsToEditor(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (el === null || typeof el.tagName !== "string") return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true;
}
