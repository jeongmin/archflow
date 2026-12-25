/**
 * The `Identity` section of the node inspector: free text fields (03-ux §1.5).
 *
 * Only these fields take free input because they are unconstrained strings in the schema, so no value
 * can produce a diagnostic. Fields with a closed set of values are exposed only as dropdowns or
 * segments.
 */
import type { NodeDef, NodeField, NodeId } from "@archflow/core";
import { CommitInput, muted, rowLabel } from "./inspectorShell.js";
import { useCommitDraft } from "./inspectorDraft.js";
import { blankAsAbsent, planCommit, type FieldCommitter } from "./inspectorEdits.js";

const TEXT_FIELDS = [
  { field: "label", label: "label", placeholder: "(shows the id)" },
  { field: "sublabel", label: "sublabel", placeholder: "(none)" },
  { field: "endpoint", label: "endpoint", placeholder: "(none)" },
] as const;

type TextField = (typeof TEXT_FIELDS)[number]["field"];

export interface NodeIdentitySectionProps {
  def: NodeDef;
  setField: FieldCommitter<NodeField>;
  /** The current id of this node: the value shown in the `id` field and the start point of rename. */
  nodeId: NodeId;
  /** id commit. App's `renameSelectedNode` owns the check and rejection text (§1.5, `planRename`). */
  onRename(newId: string): void;
}

export function NodeIdentitySection({ def, setField, nodeId, onRename }: NodeIdentitySectionProps) {
  // The draft **must be discarded when the selection changes**. App, not this component, guarantees
  // that (`<NodeInspector key={selectedNodeId}>` remount). We do not watch def here to discard the
  // draft, because a def change from an external file edit cannot be told apart from a selection
  // change.
  const { draft, write, take } = useCommitDraft<TextField>();
  // id has a **different commit path** from the other three (`node.rename`, not `node.set`), so it
  // also keeps its own draft.
  const id = useCommitDraft<"id">();

  function commit(field: TextField): void {
    const next = take(field);
    if (next === undefined) return;
    // Empty string = delete the field. Both sides are compared through the same projection so that it is
    // a no-op even when the document spells out that default, such as `label: ""` ([[inspectorEdits]]).
    setField(field, planCommit(blankAsAbsent, def[field], next));
  }

  return (
    <>
      {/*
        **id is at the top.** It is not a value but the name that defines what this node is, and edge
        strings and view lists all point to it. When it changes, io updates those references too
        (`renameNode`).
      */}
      <div>
        <div style={rowLabel}>id</div>
        <CommitInput
          value={id.draft.id ?? nodeId}
          onInput={(v) => id.write("id", v)}
          onCommit={() => {
            const next = id.take("id");
            if (next !== undefined) onRename(next);
          }}
          onDiscard={() => id.write("id", undefined)}
        />
        <div style={{ ...muted, marginTop: 2 }}>Lowercase kebab-case; references in edges and views change too</div>
      </div>
      {TEXT_FIELDS.map(({ field, label, placeholder }) => (
        <div key={field}>
          <div style={rowLabel}>{label}</div>
          <CommitInput
            value={draft[field] ?? def[field] ?? ""}
            placeholder={placeholder}
            onInput={(v) => write(field, v)}
            onCommit={() => commit(field)}
            onDiscard={() => write(field, undefined)}
          />
        </div>
      ))}
    </>
  );
}
