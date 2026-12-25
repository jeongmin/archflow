/**
 * Source panel: the right docked panel to view and **edit** the YAML source of truth (03-ux §2.1).
 *
 * Edit pipeline: text change → 400ms debounce → `store.applySourceEdit` (parse + validate) → on success
 * replace the model (the camera is not touched, so it is kept); on failure **the candidate stays only in
 * the editor and the store remains in its last valid state**: the §2.1 rule that the canvas keeps the
 * previous state is implemented by store immutability, and save (Mod+S) cannot write an unopenable file
 * to disk.
 *
 * Diagnostics of a failed candidate are shown by lint (gutter marker + underline, §2.1). io.checkSource
 * resolves parser pos and diagnostic path to a source range for the location.
 *
 * Why CodeMirror is attached directly: the spec names it (§2.1 "CodeMirror 6"), and managing the
 * instance lifetime ourselves is simpler when it meshes with document replacement (opening a file) and
 * external change reload.
 *
 * > [!warning] This file depends on the invariant **"the store source has no `\r`"**. That invariant is
 * > established **not here but by `editorStore`** (#32: `toLf` at the disk entry point, `restoreEol` in
 * > `save`).
 * >
 * > CodeMirror folds both `\r\n` and a lone `\r` into `\n` when building the document. So if the store
 * > held CRLF, **the editor text would permanently differ from the store source**, and the four string
 * > equality checks this file relies on (candidate detection, the `syncCaret` reverse lookup guard, the
 * > `[source]` early return, the `appliedRef` own-commit skip) and the alignment of `buildSourceMap`
 * > spans ↔ caret offsets would all go silently wrong.
 * >
 * > So **do not add offset conversion or EOL normalization here**: that would be a double conversion and
 * > split ownership of the EOL policy. `EditorState.lineSeparator` is also the wrong answer: it does not
 * > change `doc.length`, so it solves none of the offset problems, and in mixed documents a lone LF gets
 * > stuck **inside** line text.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ACCENT, INK, LINE, STATE, SURFACE } from "@archflow/core";
import { Annotation, Compartment, EditorState, StateEffect, StateField, RangeSetBuilder, Transaction, type Extension } from "@codemirror/state";
import { Decoration, EditorView, keymap, lineNumbers, highlightActiveLine, type DecorationSet } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { foldGutter, syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { lintGutter, setDiagnostics, type Diagnostic as CmDiagnostic } from "@codemirror/lint";
import { yaml } from "@codemirror/lang-yaml";
import { buildSourceMap, findSpanOwner, type SourceCheck, type SourceMap, type SourceSpan } from "@archflow/io";
import type { SelectionTarget } from "../selectionVisibility.js";
import { highlightLines, scrollAnchor } from "./sourceHighlight.js";
import { chipButton } from "./inspectorShell.js";
import { minimalChange } from "./minimalChange.js";
import { SourceSplitter } from "./SourceSplitter.js";
import { getSourceFraction, subscribePanels } from "../panels.js";

/** §2.1: delay from text change to parsing. */
const APPLY_DEBOUNCE_MS = 400;

/** §2.2: delay from caret move to canvas selection. */
const CARET_DEBOUNCE_MS = 150;

// ── Selected block highlight (§2.2 canvas → source) ──────────────────────
// Uses line decorations: the spec asks to "highlight the **whole** YAML block's background + a bar in
// the selection color at the line's left", which a character range (mark) cannot paint into the margin.
const setSelectedSpans = StateEffect.define<readonly SourceSpan[]>();
const selectedLine = Decoration.line({ class: "af-src-selected" });

const selectionField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    // Once the document changes (source swap or typing), old positions mean nothing: clear spans too.
    if (tr.docChanged) deco = Decoration.none;
    for (const e of tr.effects) {
      if (!e.is(setSelectedSpans)) continue;
      const doc = tr.state.doc;
      // **A pure function computes the lines** (`highlightLines`): sorting and deduping here would make
      // CodeMirror throw on multi-selection (reverse add) or stack decorations (container⊇descendant).
      const lines = highlightLines(e.value, { length: doc.length, lineAt: (o: number) => doc.lineAt(o).number });
      const b = new RangeSetBuilder<Decoration>();
      for (const n of lines) b.add(doc.line(n).from, doc.line(n).from, selectedLine);
      deco = b.finish();
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/**
 * Marks the store→editor sync transaction. updateListener uses it to tell "our replacement" from "a
 * user edit": a userEvent allowlist misses commands that set no userEvent, such as defaultKeymap's
 * toggleComment (Mod-/), so editor and store silently diverge (measured in review).
 */
const storeSync = Annotation.define<boolean>();

/** For the lock toggle: a reconfigurable **write lock** switch (reading and cursor stay unlocked). */
const editability = new Compartment();

/**
 * Lock (read-only) extension. **Three layers**, each blocking something different: an earlier commit
 * recorded the rationale of this structure wrongly, and review corrected it by producing dist.
 *
 * 1. **`EditorState.readOnly`**: blocks input handling (typing, paste, cut, IME, drop) and **commands
 *    that check readOnly**. `undo`/`redo` are caught here too (`cmd(side, selection)` →
 *    `if (!selection && state.readOnly) return false` in `commands/dist`). It was once written that "undo
 *    does not check the facet", which was **false**: the document change observed then was not a CM undo
 *    but toolbar (store) undo reverting the source and arriving via sync (misattribution).
 *    `editable` is **not turned off**: removing contenteditable loses focus, killing the keyboard half of
 *    §2.2 and the native caret (that caret is drawn by the browser, not CM, so `drawSelection()` could
 *    not draw it instead: `.cm-cursor` is not in the DOM without that extension).
 * 2. **`transactionFilter`**: drops transactions that change the document (only our sync transaction
 *    passes). This layer **enforces** the lock invariant ("while locked the only document change is store
 *    sync") even for programmatic dispatch that does not check readOnly. But **history escapes this
 *    layer**: `pop` creates the transaction with `filter: false` (the only place in all of
 *    `@codemirror/*` using this escape hatch), and `state/dist` does not run filterTransaction on such a
 *    spec at all.
 * 3. **Removing the history keymap** (added only when unlocked): blocks at the entrance the hole that 2
 *    cannot catch. It really leaked: `Mod-u` (`undoSelection`) is `cmd(0, true)`, so the `!selection`
 *    condition is false and it **passes the readOnly gate**, and that transaction passes the filter with
 *    `filter: false` too. Measured: lock after editing without changing the selection, then `Mod+U`:
 *    document 3673 → 3670 (edit lost). With even one selection change in between, `pop` takes the
 *    selection-only branch and does not leak, so it did not reproduce on the first attempt that gave
 *    focus with a real click.
 *
 * Cancellation **does not desync the DOM and document**: `@codemirror/view` filters DOM-originated
 * changes by readOnly **before** making a transaction (`DOMChange`, "Ignore changes when the editor is
 * read-only"), and if `state` is still unchanged, `view.update([])` redraws the view from state ("The
 * view wasn't updated but DOM/selection changes were seen. Reset the view.").
 *
 * `data-af-locked` is read by App's global shortcut guard: while locked, `Mod+Z` must not be yielded to
 * CM but sent to store undo (CM is readOnly and does not handle it, so yielding would make it a **dead
 * key**).
 */
function editableExt(locked: boolean): Extension {
  if (!locked) return [keymap.of(historyKeymap)];
  return [
    EditorState.readOnly.of(true),
    EditorState.transactionFilter.of((tr) =>
      tr.docChanged && tr.annotation(storeSync) !== true ? [] : tr,
    ),
    EditorView.contentAttributes.of({ "data-af-locked": "true" }),
  ];
}

const BASE: Extension = [
  lineNumbers(),
  foldGutter(),
  lintGutter(),
  highlightActiveLine(),
  history(),
  // historyKeymap is not here: the lock compartment adds it only when unlocked (item 3 above).
  keymap.of(defaultKeymap),
  syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
  yaml(),
  selectionField,
  EditorView.theme({
    "&": { height: "100%", fontSize: "12px" },
    ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", lineHeight: "1.5" },
    "&.cm-focused": { outline: "none" },
    // 8% tint of the selection color + a selection color bar at the line's left (§2.2).
    ".af-src-selected": {
      backgroundColor: ACCENT.wash,
      boxShadow: `inset 2px 0 0 0 ${ACCENT.base}`,
    },
  }),
];

/** Check result → CodeMirror lint diagnostics. Ranges past the end are cut (may drift mid-edit). */
function toCmDiagnostics(check: SourceCheck, docLength: number): CmDiagnostic[] {
  return check.issues.map(({ diagnostic, span }) => {
    const from = Math.max(0, Math.min(span?.start ?? 0, docLength));
    const to = Math.max(from, Math.min(span?.end ?? from + 1, docLength));
    return {
      from,
      to,
      severity: diagnostic.severity === "error" ? "error" : "warning",
      message: `${diagnostic.code}: ${diagnostic.message}${diagnostic.hint ? ` — ${diagnostic.hint}` : ""}`,
    };
  });
}

export interface SourcePanelProps {
  source: string;
  fileName: string;
  dirty: boolean;
  /** Selected targets: highlight their definition blocks and scroll to the first line (§2.2). */
  /** The whole selection that **passed the guard** (§2.2: highlight all, scroll to the first only). */
  selection: readonly SelectionTarget[];
  /** Attempt to commit an edit: the store's `applySourceEdit`. The store is unchanged on failure. */
  onApply(source: string): Promise<SourceCheck>;
  /**
   * Tells App the error count of the candidate source (canvas yellow banner + status bar count, §2.1).
   * `null` = no candidate (editor == store) or no errors.
   */
  onIssueCount(count: number | null): void;
  /**
   * Whether an uncommitted candidate (editor ≠ store) exists: added into the store's dirty. Without it,
   * while the candidate is broken YAML the store is clean, so an agent's external file change reloads
   * automatically without the §2.3 conflict banner and **destroys all the typing being repaired without
   * warning** (measured in review: the exact mirror hole of R32).
   */
  onCandidate(active: boolean): void;
  /**
   * **Narrows the reverse-looked-up definition to what the canvas can show** (a collapsed descendant → its
   * container, and so on). The panel calls it directly so duplicate suppression compares correctly:
   * matching the pre-narrowing value against the post-narrowing selection always fails inside a collapsed
   * subtree and reselects every 150ms.
   */
  narrowTarget(target: { kind: "node" | "edge"; id: string } | null): { kind: "node" | "edge"; id: string } | null;
  /**
   * Innermost definition around the caret → canvas selection (§2.2 source → canvas). Already passed
   * through `narrowTarget`. `null` means deselect (the caret is in no definition's lines, such as
   * `meta:`).
   */
  onSelectFromSource(target: { kind: "node" | "edge"; id: string } | null): void;
  onClose(): void;
}

export function SourcePanel({
  source,
  fileName,
  dirty,
  selection,
  onApply,
  onIssueCount,
  onCandidate,
  narrowTarget,
  onSelectFromSource,
  onClose,
}: SourcePanelProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const fraction = useSyncExternalStore(subscribePanels, getSourceFraction);
  // §2.1 `Read-only lock`: off by default (editable). Session-local, "to prevent mistakes in demos".
  const [locked, setLocked] = useState(false);
  const [errorCount, setErrorCount] = useState<number | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Callbacks go through a ref: updateListener is attached once at editor creation, so capturing the
  // props closure directly would use the first render's (stale) function forever.
  const applyRef = useRef(onApply);
  applyRef.current = onApply;
  const issueRef = useRef(onIssueCount);
  issueRef.current = onIssueCount;
  const candidateRef = useRef(onCandidate);
  candidateRef.current = onCandidate;
  /** Latest store source: used by updateListener (mount closure) to decide whether it is a candidate. */
  const sourceRef = useRef(source);
  sourceRef.current = source;
  /** Text applyNow just committed: the store change coming back from it does not overwrite the editor. */
  const appliedRef = useRef<string | null>(null);
  const lockedRef = useRef(false);
  const selectRef = useRef(onSelectFromSource);
  selectRef.current = onSelectFromSource;
  const narrowRef = useRef(narrowTarget);
  narrowRef.current = narrowTarget;
  /**
   * Is this a selection **my own caret** just made? One-shot. Pinning the scroll suppression in the
   * selection state (`origin`) would make a caret-picked target permanently "do not scroll", so closing
   * and reopening the panel would draw the highlight off screen and the §2.2 "scroll to the first line"
   * would never happen.
   */
  const selfSelectRef = useRef(false);
  /** Current selection: comparison basis to avoid reselecting the same target and re-rendering App. */
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const caretTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * Whether a caret reverse lookup was postponed because of a candidate. It is handled when a new map
   * arrives after commit: reverse looking up merely because the map changed on mount or external reload
   * would, on opening the panel, find the caret (position 0) in no definition and **silently clear the
   * canvas selection**.
   */
  const pendingCaretRef = useRef(false);

  // The source map is rebuilt only when the source changes: no reason to reparse on selection change.
  const sourceMap = useMemo(() => buildSourceMap(source), [source]);
  /** Latest source map for caret reverse lookup: read by updateListener (mount closure). */
  const mapRef = useRef(sourceMap);
  mapRef.current = sourceMap;
  /** Last drawn selection spans, for restoring the highlight after an edit (see applyNow below). */
  /** Scroll basis (source minimum): read by the scroll effect below. */
  const spanRef = useRef<SourceSpan | null>(null);
  /** Full list for restoring the highlight: put back after typing clears the decorations. */
  const spansRef = useRef<readonly SourceSpan[]>([]);

  /** Tries to commit the current editor content. Success clears lint and banner; failure fills them. */
  async function applyNow(): Promise<void> {
    const view = viewRef.current;
    if (!view || lockedRef.current) return; // Closes the window where a timer already queued commits after locking
    const text = view.state.doc.toString();
    // Mark in advance so the editor is not overwritten when this commit returns as a store change (after
    // the await, the React effect may run first). On failure the store does not change, so leftover is
    // harmless.
    appliedRef.current = text;
    let check: SourceCheck;
    try {
      check = await applyRef.current(text);
    } catch (err) {
      // Even with the checkSource guard, something in the pipeline may throw. If not caught here it vanishes
      // as an unhandled rejection and banner, markers and count freeze (a silent death mode review caught).
      const message = err instanceof Error ? err.message : String(err);
      check = {
        ok: false,
        issues: [{ diagnostic: { code: "E999", severity: "error", message, path: [] }, span: null }],
      };
    }
    // If more was typed during the await, this result is stale: the next debounce returns with new text.
    // Stops a late success from removing the marks of a newer broken candidate.
    if (view.state.doc.toString() !== text) return;
    const errors = check.issues.filter((i) => i.diagnostic.severity === "error").length;
    // Show warnings even on success: the commit happened, but the user should know.
    view.dispatch(setDiagnostics(view.state, toCmDiagnostics(check, view.state.doc.length)));
    setErrorCount(check.ok ? null : errors);
    issueRef.current(check.ok ? null : errors);
    // If committed, editor == store (candidate gone); on failure the candidate remains.
    candidateRef.current(!check.ok);
    // Restore the selection highlight: typing (docChanged) clears the decorations, but if the edit
    // **returns exactly to the store text** (editor undo etc.), the source does not change and the
    // selection effect does not rerun (measured: the highlight disappeared for good). When committed, the
    // effect overwrites it right away with the new sourceMap (idempotent).
    if (check.ok && spansRef.current.length > 0) view.dispatch({ effects: setSelectedSpans.of(spansRef.current) });
  }

  /**
   * Caret → canvas selection (§2.2). Does nothing for the same target, to avoid re-rendering App on
   * every keystroke (the caret moves with each key).
   */
  function syncCaret(): void {
    const view = viewRef.current;
    if (!view) return;
    const text = view.state.doc.toString();
    // With an uncommitted candidate, spans are off from the caret (the map is for the store source):
    // looking up now picks the wrong node. Only leave a mark to retry when a new map arrives after commit.
    if (text !== sourceRef.current) {
      pendingCaretRef.current = true;
      return;
    }
    pendingCaretRef.current = false;
    // Do the narrowing here too: the comparison basis (App's selection) is narrowed, so both must be in the
    // same domain. Comparing the pre-narrowing value never matches inside a collapsed subtree and
    // reselects every time.
    const next = narrowRef.current(findSpanOwner(mapRef.current, view.state.selection.main.head, text));
    // The reverse direction (caret → canvas) is inherently **single**: there is only one caret. So it is
    // "the same" and skipped only when the current selection is exactly that one. Moving the caret during
    // multi-selection narrows to single, which matches the meaning of pointing at one spot in the source.
    const list = selectionRef.current;
    const cur = list.length === 1 ? list[0]! : null;
    if ((next?.kind ?? null) === (cur?.kind ?? null) && (next?.id ?? null) === (cur?.id ?? null)) return;
    selfSelectRef.current = true;
    selectRef.current(next);
  }

  function scheduleCaretSync(): void {
    if (caretTimerRef.current !== null) clearTimeout(caretTimerRef.current);
    caretTimerRef.current = setTimeout(() => {
      caretTimerRef.current = null;
      syncCaret();
    }, CARET_DEBOUNCE_MS);
  }

  function scheduleApply(): void {
    if (debounceRef.current !== null) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      void applyNow();
    }, APPLY_DEBOUNCE_MS);
  }

  // Create the editor only once: source changes are inserted as transactions by the effect below.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const view = new EditorView({
      state: EditorState.create({
        doc: source,
        extensions: [
          BASE,
          editability.of(editableExt(false)),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged && !update.selectionSet) return;
            // The store→editor sync (effect below) carries the storeSync annotation: everything else counts as a
            // user edit. A userEvent allowlist misses commands without userEvent such as toggleComment (Mod-/), so
            // editor and store silently diverge (measured in review).
            // Replacing the document moves the caret too, so this filter also breaks the §2.2 reverse loop.
            if (update.transactions.some((tr) => tr.annotation(storeSync) === true)) return;
            if (update.docChanged) {
              // Announce the candidate at once (no debounce wait): an external file change arriving within this
              // 400ms window must count as dirty and go through the conflict banner.
              candidateRef.current(update.state.doc.toString() !== sourceRef.current);
              scheduleApply();
            }
            scheduleCaretSync(); // Typing is a caret move too (§2.2)
          }),
        ],
      }),
      parent: host,
    });
    viewRef.current = view;
    return () => {
      if (debounceRef.current !== null) clearTimeout(debounceRef.current);
      if (caretTimerRef.current !== null) clearTimeout(caretTimerRef.current);
      // Closing the panel discards the candidate: clear the ghost banner and release the dirty sum.
      issueRef.current(null);
      candidateRef.current(false);
      view.destroy();
      viewRef.current = null;
    };
    // Once on mount. The initial doc is the source at that time; the effect below follows from there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Lock toggle → reconfigure editability. Locking keeps the unapplied candidate, cancels its commit.
  useEffect(() => {
    lockedRef.current = locked;
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: editability.reconfigure(editableExt(locked)) });
    if (locked && debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
  }, [locked]);

  // Mirrors the store source: canvas edits, undo and external reloads come through here.
  // If the store changes while editing (editor ≠ store), **the store wins** (P1: source is the truth).
  // But a candidate counts as dirty (onCandidate), so external changes come through the conflict banner:
  // a replacement reaching here is only one the user chose or made.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.state.doc.toString() === source) return;
    // Do not overwrite if this is the text I just committed: during the commit's async window (ELK ~120ms)
    // this replacement would revert all keystrokes typed since (measured in review). That typing's
    // debounce is still alive, so the next commit follows.
    if (source === appliedRef.current) {
      // **A one-shot guard.** If not cleared, when the store source later equals this text again (undo etc.)
      // the replacement is skipped and the editor shows stale content indefinitely (review finding).
      appliedRef.current = null;
      return;
    }
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    // **Change only the minimal contiguous range.** With full replacement (`from: 0, to: length`), CM
    // cannot map the caret and rewinds it to 0, so it had to be restored by absolute offset, that clamp
    // created an anchor outside the document on CRLF documents and crashed the app, and that danger led to
    // cancelling even the in-flight caret timer, swallowing §2.2 clicks: the root of the chain was full
    // replacement. With a minimal range CM **maps the caret itself**, so neither restore code nor timer
    // cancellation is needed.
    const change = minimalChange(view.state.doc.toString(), source);
    if (change === null) return; // Duplicates the early return above but narrows the type
    view.dispatch({
      changes: change,
      // storeSync: stops updateListener from mistaking this replacement for a user edit and recommitting it.
      // addToHistory:false: if this stayed in CM undo history, one Cmd+Z in the editor would revive the text
      // from **before** the external reload, committed 400ms later (measured in review).
      annotations: [storeSync.of(true), Transaction.addToHistory.of(false)],
    });
    view.dispatch(setDiagnostics(view.state, []));
    setErrorCount(null);
    issueRef.current(null);
    candidateRef.current(false);
    // The caret timer is **left alone**. It was once cancelled here, which swallowed §2.2 on a normal path
    // (measured in review): clicking another node line in the source while editing an inspector label made
    // that one action cause both (1) the caret timer scheduling and (2) a blur commit (17~22ms), and the
    // commit killed the timer, so **the definition the user clicked was not selected**. The minimal range
    // replacement maps the caret, so the timer firing after the replacement is right: `syncCaret` does not
    // hold the offset from scheduling time but rereads `selection.main.head` at firing time against the new
    // sourceMap. On an auto reload where the caret did not move, the `next === cur` early return applies,
    // so the §2.3 "keep the selection" comes for free.
  }, [source]);

  /**
   * Selection → highlight the block and scroll to its first line (§2.2).
   *
   * `sourceMap` is in the dependencies too: when the source changes (edit, undo, external reload) the
   * ranges move, so even the same selection has to be recomputed. Replacing the document clears the
   * decorations, and they are filled in again here.
   */
  // Highlighting and scrolling are **separate**. The highlight must be redrawn at the new ranges
  // whenever the source changes (sourceMap recomputed), but if scrolling followed, **the viewport
  // would be dragged to the selected block on every successful commit (400ms)**: edit elsewhere with a
  // selection still active and the screen leaves the caret each time you pause typing (review
  // finding). Scroll only at the moment the selection actually changes.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const spans = selection
      .map((t) => (t.kind === "node" ? sourceMap.nodes : sourceMap.edges).get(t.id))
      .filter((sp): sp is SourceSpan => sp !== undefined);
    // Scroll to the item that comes **first in the source**. Going by selection order would jump
    // somewhere odd when an item added later with Shift is off screen.
    spansRef.current = spans;
    spanRef.current = scrollAnchor(spans);
    view.dispatch({ effects: setSelectedSpans.of(spans) });
  }, [selection, sourceMap]);

  // Handle the reverse caret lookup that was deferred because of a candidate, once the map has been
  // updated (right after the commit).
  useEffect(() => {
    if (pendingCaretRef.current) syncCaret();
  }, [sourceMap]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // If **my own caret** made this selection, don't scroll (breaks the spec's origin:'sync' loop).
    // Otherwise every time you put the caret in the middle of a block, it rewinds to the first line and
    // you cannot edit further down.
    // Consume the flag first: if the early return below leaves it set, it leaks into the next selection.
    if (selfSelectRef.current) {
      selfSelectRef.current = false;
      return;
    }
    const view = viewRef.current;
    const span = spanRef.current; // The effect above runs first by declaration order, so this is always current
    if (!view || !span) return;
    // The spec asks to "scroll to the first line (top 1/3 of the viewport)". CodeMirror has no
    // proportional margin, so approximate it with y:"start" plus a margin. The scroll runs in CM's
    // measure phase (rAF), so it **does not fire in a hidden tab** (rAF is paused in the automation
    // panel: the same ENVIRONMENT-BLOCKED class as RF edge mounting). The highlight is applied
    // synchronously on dispatch and is unaffected.
    view.dispatch({
      effects: EditorView.scrollIntoView(Math.min(span.start, view.state.doc.length), { y: "start", yMargin: 48 }),
    });
  }, [selection]);

  return (
    <div
      style={{
        // §1.1 width (default 40%, drag 28~60%: [[panels]] `SOURCE_FRACTION`). **It may shrink**
        // (shrink 1): in a narrow window the canvas minimum width (App `CANVAS_MIN_WIDTH`) wins and this
        // panel gives way. The stored value is unchanged, so widening the window restores the original
        // ratio. Same rule as the palette auto-collapse: "keep the intent, derive only the visible value".
        flex: `0 1 ${fraction * 100}%`,
        position: "relative",
        minWidth: 0,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        borderLeft: `1px solid ${LINE.border}`,
        background: SURFACE.panel,
      }}
    >
      <SourceSplitter />
      <div
        style={{
          flex: "0 0 auto",
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "4px 8px",
          borderBottom: `1px solid ${LINE.hairline}`,
          background: SURFACE.raised,
          fontSize: 11,
          color: INK.muted,
        }}
      >
        <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {dirty ? "● " : ""}
          {fileName}
        </span>
        {errorCount !== null && (
          <span style={{ color: STATE.danger.text }} title="The change was not committed; the canvas shows the last valid state">
            Errors {errorCount}
          </span>
        )}
        {/* §2.1 `Apply to canvas`: manual retry when auto apply fails. Does not wait for the debounce. */}
        <button type="button" style={chipButton} disabled={locked} onClick={() => void applyNow()}>
          Apply to canvas
        </button>
        {/* §2.1 read-only lock (off by default): prevents mistakes during agent demos. */}
        <button
          type="button"
          style={{ ...chipButton, background: locked ? ACCENT.soft : SURFACE.panel }}
          onClick={() => setLocked((v) => !v)}
          title="Read-only lock: blocks typing while on (reading, moving the cursor, and selection sync still work)"
        >
          {locked ? "Unlock" : "Lock"}
        </button>
        <button
          type="button"
          onClick={onClose}
          title="Close the source panel (Mod+\)"
          style={{ border: "none", background: "none", cursor: "pointer", fontSize: 13, color: INK.muted, padding: 0 }}
        >
          ✕
        </button>
      </div>
      <div ref={hostRef} style={{ flex: 1, minHeight: 0, overflow: "hidden" }} />
    </div>
  );
}
