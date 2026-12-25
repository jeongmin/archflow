/**
 * Tag chip input, shared by the node meta section (03-ux §1.5) and the edge inspector (§8.2).
 *
 * This component **writes no values**. The caller decides what to commit: a node replaces the whole
 * list (`node.set tags`), and a merged edge is decided per target ([[edgeEdits]] `planAddEdgeTag`).
 * All that happens here is input cleanup (`cleanTag`), ignoring re-adding a tag already present, and
 * rendering two-tone chips.
 *
 * - `all`: tags every target has. ✕ removes them.
 * - `some`: tags only some have (only occurs on merged edges). Drawn dimmed; clicking **fills them
 *   in** for all targets. Removing is the direction that is hard to undo, so it is not on a single
 *   click (same rule as `MultiInspector`).
 */
import { ACCENT, INK } from "@archflow/core";
import { CommitInput, chipButton, muted } from "./inspectorShell.js";
import { useCommitDraft } from "./inspectorDraft.js";
import { cleanTag } from "./inspectorOptions.js";

export interface TagEditorProps {
  all: readonly string[];
  some?: readonly string[];
  onAdd(tag: string): void;
  onRemove(tag: string): void;
  /** Tags already used in the document, to cut down new tags made by typos. Ones already held are filtered out here. */
  suggestions: readonly string[];
  /** `<datalist>` id. Must differ if two editors can be on screen at once. */
  listId: string;
  /** Description shown under the input when there are no tags. */
  emptyHint?: string;
  /** Prefixed to the title of the chip ✕ and fill buttons: where a merged edge says "all N". */
  scopeLabel?: string;
}

const chip = {
  display: "inline-flex",
  alignItems: "center",
  gap: 3,
  background: ACCENT.soft,
  border: `1px solid ${ACCENT.edge}`,
  borderRadius: 999,
  padding: "1px 4px 1px 7px",
} as const;

const chipX = { border: "none", background: "none", cursor: "pointer", color: INK.muted, padding: 0 } as const;

export function TagEditor({ all, some = [], onAdd, onRemove, suggestions, listId, emptyHint, scopeLabel = "" }: TagEditorProps) {
  const { draft, write, take } = useCommitDraft<"add">();
  const hasAny = all.length + some.length > 0;

  function add(): void {
    const raw = take("add");
    if (raw === undefined) return;
    const tag = cleanTag(raw);
    // Silently ignore empty input and tags every target already has: committing would leave the value
    // unchanged and only pile up history. Tags in `some` are accepted: that means "fill in for all".
    if (tag === undefined || all.includes(tag)) return;
    onAdd(tag);
  }

  return (
    <>
      {hasAny && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 4 }}>
          {all.map((tag) => (
            <span key={tag} style={chip}>
              {tag}
              <button type="button" title={`${scopeLabel}remove ${tag}`} onClick={() => onRemove(tag)} style={chipX}>
                ✕
              </button>
            </span>
          ))}
          {some.map((tag) => (
            <span key={tag} style={{ ...chip, opacity: 0.55 }}>
              {tag}
              <button
                type="button"
                title={`On some only: click to add. ${scopeLabel}add ${tag}`}
                onClick={() => onAdd(tag)}
                style={chipX}
              >
                +
              </button>
            </span>
          ))}
        </div>
      )}
      <div style={{ display: "flex", gap: 4 }}>
        <div style={{ flex: 1 }}>
          <CommitInput
            value={draft.add ?? ""}
            placeholder={hasAny ? "Add a tag" : "(none) Add a tag"}
            listId={listId}
            onInput={(v) => write("add", v)}
            onCommit={add}
            onDiscard={() => write("add", undefined)}
          />
        </div>
        {/* Explicit add for mouse-only users. Goes through the same path as Enter. */}
        <button type="button" style={chipButton} disabled={!cleanTag(draft.add ?? "")} onClick={add}>
          Add
        </button>
      </div>
      <datalist id={listId}>
        {suggestions
          .filter((t) => !all.includes(t))
          .map((t) => (
            <option key={t} value={t} />
          ))}
      </datalist>
      {!hasAny && emptyHint && <div style={{ ...muted, marginTop: 2 }}>{emptyHint}</div>}
    </>
  );
}
