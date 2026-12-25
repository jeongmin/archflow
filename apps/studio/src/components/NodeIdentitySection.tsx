/**
 * 노드 인스펙터 `식별` 섹션 — 자유 텍스트 필드(03-ux §1.5).
 *
 * 이 필드들만 자유 입력인 이유는 스키마상 제약 없는 문자열이라 어떤 값을 넣어도 진단을 만들 수
 * 없다는 것이다. 값 집합이 닫힌 필드는 드롭다운·세그먼트로만 노출한다.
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
  /** 이 노드의 현재 id — `id` 칸의 표시값이자 rename 의 출발점. */
  nodeId: NodeId;
  /** id 커밋. 판정·거부 문구는 App 의 `renameSelectedNode` 가 맡는다(§1.5 · `planRename`). */
  onRename(newId: string): void;
}

export function NodeIdentitySection({ def, setField, nodeId, onRename }: NodeIdentitySectionProps) {
  // draft 는 **선택이 바뀔 때 버려져야** 한다 — 그 보장은 이 컴포넌트가 아니라 App 이 한다
  // (`<NodeInspector key={selectedNodeId}>` 리마운트). 여기서 def 를 감시해 draft 를 버리지 않는
  // 이유는, 외부 파일 변경으로 def 가 바뀌는 것과 선택 변경을 구분할 수 없기 때문이다.
  const { draft, write, take } = useCommitDraft<TextField>();
  // id 는 다른 셋과 **커밋 경로가 다르다**(`node.set` 이 아니라 `node.rename`) — draft 도 따로 둔다.
  const id = useCommitDraft<"id">();

  function commit(field: TextField): void {
    const next = take(field);
    if (next === undefined) return;
    // 빈 문자열 = 필드 삭제. 문서가 `label: ""` 처럼 그 기본값을 명시해 둔 경우까지 no-op 이
    // 되도록 양쪽을 같은 투영으로 비교한다([[inspectorEdits]]).
    setField(field, planCommit(blankAsAbsent, def[field], next));
  }

  return (
    <>
      {/*
        **id 는 맨 위다.** 값이 아니라 이 노드가 무엇인지를 정하는 이름이고, 엣지 문자열·뷰 목록이
        전부 이것을 가리킨다. 바꾸면 io 가 그 참조를 함께 고친다(`renameNode`).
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
