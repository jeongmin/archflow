/**
 * The `Meta` section of the node inspector: tags chip input (03-ux §1.5).
 *
 * Tags are the selector views use to pick nodes (R18 `match.tags`): not a display label but **a value
 * that affects projection**, so edits show on the canvas right away (with a view on, a node enters or
 * leaves).
 *
 * They are unconstrained strings in the schema with no diagnostic, so there is no ground to block
 * free input. Instead, tags already used in the document are suggested to reduce new tags created by
 * typos ([[inspectorOptions]] `documentTags`).
 */
import type { ArchDoc, NodeDef, NodeField } from "@archflow/core";
import { rowLabel } from "./inspectorShell.js";
import { emptyAsAbsent, planCommit, type FieldCommitter } from "./inspectorEdits.js";
import { documentTags } from "./inspectorOptions.js";
import { TagEditor } from "./TagEditor.js";

const TAG_LIST_ID = "af-tag-suggestions";

export interface NodeMetaSectionProps {
  doc: ArchDoc | null;
  def: NodeDef;
  setField: FieldCommitter<NodeField>;
}

export function NodeMetaSection({ doc, def, setField }: NodeMetaSectionProps) {
  const tags = def.tags ?? [];

  /** Writes the whole tag list anew: `node.set` replaces the whole top-level key, no partial update. */
  const commitTags = (next: string[]) => setField("tags", planCommit(emptyAsAbsent<string>, def.tags, next));

  return (
    <>
      <div style={rowLabel}>tags</div>
      <TagEditor
        all={tags}
        onAdd={(tag) => commitTags([...tags, tag])}
        onRemove={(tag) => commitTags(tags.filter((t) => t !== tag))}
        suggestions={documentTags(doc)}
        listId={TAG_LIST_ID}
        emptyHint="The match.tags of a view selects nodes by this value"
      />
    </>
  );
}
