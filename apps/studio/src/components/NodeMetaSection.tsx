/**
 * 노드 인스펙터 `메타` 섹션 — tags 칩 인풋(03-ux §1.5).
 *
 * tags 는 뷰가 노드를 고르는 선택자다(R18 `match.tags`) — 표시용 라벨이 아니라 **투영에 영향을
 * 주는 값**이라 편집 결과가 캔버스에 바로 보인다(뷰가 켜져 있으면 노드가 들어오거나 빠진다).
 *
 * 스키마상 제약 없는 문자열이라 진단이 없어 자유 입력을 막을 근거가 없다. 대신 문서에 이미 쓰인
 * 태그를 제안해 오타로 새 태그가 생기는 것을 줄인다([[inspectorOptions]] `documentTags`).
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

  /** 태그 목록 전체를 새로 쓴다 — `node.set` 은 최상위 키를 통째 교체하므로 부분 갱신이 없다. */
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
