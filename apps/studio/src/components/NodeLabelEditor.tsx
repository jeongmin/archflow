/**
 * **In-place editor** for node labels: 03-ux §3.1 *"on a leaf, enter inline label editing"*
 * (backlog #66).
 *
 * ## Why an overlay (not inside the node component)
 *
 * Node rendering belongs to `packages/react` and editing is **the studio's job**. An edit mode inside
 * the node component would force the renderer package to know studio state and commit policy, which
 * breaks the layer separation this repo has consistently kept. So it is overlaid on the node rect via
 * `ViewportPortal` (same place and coordinate system as `MultiSelectFrame` and `DragHintOverlay`).
 *
 * **`zIndex` is required.** `ViewportPortal` is `z-index: auto`, so left alone it lands **under all
 * nodes**. In #63 the alignment toolbar fell into that trap, a real browser caught it, and
 * `zIndex: 5000` got past it. The editor must receive clicks and typing, so it uses the same value.
 *
 * ## Commit rules are **exactly** the inspector's
 *
 * The commit input of `inspectorShell` already has this contract: `Enter` = commit + blur, `Esc` =
 * cancel + blur, `blur` = commit, `Enter` ignored during IME composition. Two copies would create
 * differences that "work in the inspector but not in in-place editing".
 *
 * `blur` being **commit rather than cancel** matches the measured record in the spec: §2.2 says
 * *"after editing a label, clicking the `encoder` line without Enter **commits** and the selection
 * follows"*.
 *
 * This input handles `Esc` **as its own**, because the #77 chain yields to editing surfaces
 * (`yieldsToEditor`). This component is the first real subject of that contract.
 */
import { useEffect, useRef, useState } from "react";
import { ACCENT, ELEVATION, INK, SURFACE } from "@archflow/core";
import { ViewportPortal } from "@xyflow/react";
import type { Rect } from "@archflow/core";

export interface NodeLabelEditorProps {
  /** Absolute (flow) rect of the edit target: where to overlay on the node. */
  rect: Rect;
  /** Starting value. If empty, the placeholder shows the id. */
  initial: string;
  /** The id used as placeholder: shows in advance that clearing the label displays this. */
  idHint: string;
  onCommit(next: string): void;
  onCancel(): void;
}

/** Placed at the top of the card: the leaf card label is there, and for containers the header band. */
const H = 26;

export function NodeLabelEditor({ rect, initial, idHint, onCommit, onCancel }: NodeLabelEditorProps) {
  const [draft, setDraft] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  /** Commit or cancel fires **only once**: `Enter` triggers blur, and a second commit sends two ops. */
  const done = useRef(false);

  // Select all as soon as it opens: the user came to rename, so typing must overwrite the old value
  // (like name editing in Figma). `autoFocus` is unreliable under StrictMode double mount, so call it
  // directly.
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    el.focus();
    el.select();
  }, []);

  const finish = (commit: boolean): void => {
    if (done.current) return;
    done.current = true;
    if (commit) onCommit(draft);
    else onCancel();
  };

  return (
    <ViewportPortal>
      <div
        data-testid="label-editor"
        className="nopan nodrag nowheel"
        style={{
          position: "absolute",
          transform: `translate(${rect.x}px, ${rect.y}px)`,
          width: rect.w,
          zIndex: 5000, // ViewportPortal is z-index: auto; without this it lands under the nodes (the lesson of #63)
        }}
      >
        <input
          ref={ref}
          data-testid="label-editor-input"
          value={draft}
          placeholder={idHint}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => finish(true)}
          onKeyDown={(e) => {
            // Enter during IME composition confirms the composition, it is not a commit (same as the inspector).
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              finish(true);
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              // This input **owns** `Esc` (#77): the chain yields to editing surfaces.
              e.preventDefault();
              e.stopPropagation();
              finish(false);
              e.currentTarget.blur();
            }
          }}
          style={{
            width: "100%",
            height: H,
            boxSizing: "border-box",
            padding: "2px 6px",
            border: `2px solid ${ACCENT.base}`,
            borderRadius: 4,
            background: SURFACE.panel,
            color: INK.strong,
            fontFamily: "inherit",
            fontSize: 12,
            fontWeight: 600,
            outline: "none",
            boxShadow: ELEVATION.mid,
          }}
        />
      </div>
    </ViewportPortal>
  );
}
