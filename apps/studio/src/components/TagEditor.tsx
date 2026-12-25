/**
 * 태그 칩 입력 — 노드 `메타` 섹션(03-ux §1.5)과 엣지 인스펙터(§8.2)가 함께 쓴다.
 *
 * 이 컴포넌트는 **값을 쓰지 않는다**. 무엇을 커밋할지는 호출자가 정한다: 노드는 목록을 통째로
 * 교체하고(`node.set tags`), 병합 엣지는 대상마다 따로 판정한다([[edgeEdits]] `planAddEdgeTag`).
 * 여기서 하는 일은 입력 정리(`cleanTag`), 이미 가진 태그의 재추가 무시, 두 톤 칩 렌더뿐이다.
 *
 * - `all`: 대상 전원이 가진 태그. ✕ 로 뺀다.
 * - `some`: 일부만 가진 태그(병합 엣지에서만 생긴다). 흐리게 그리고, 누르면 전원에게 **채운다**.
 *   지우는 쪽은 되돌리기 어려운 방향이라 한 번의 클릭에 걸지 않는다(`MultiInspector` 와 같은 규칙).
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
  /** 문서에 이미 쓰인 태그 — 오타로 새 태그가 생기는 것을 줄인다. 이미 가진 것은 여기서 거른다. */
  suggestions: readonly string[];
  /** `<datalist>` id. 한 화면에 두 편집기가 동시에 뜰 수 있으면 서로 달라야 한다. */
  listId: string;
  /** 태그가 하나도 없을 때 입력 아래에 보이는 설명. */
  emptyHint?: string;
  /** 칩 ✕·채우기 버튼의 title 앞에 붙는다 — 병합 엣지가 "N개 전부" 를 밝히는 자리. */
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
    // 빈 입력·전원이 이미 가진 태그는 조용히 무시한다 — 커밋하면 값은 그대로인데 히스토리만 쌓인다.
    // `some` 에 있는 태그는 받는다: 그것은 "전원에게 채우기" 다.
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
        {/* 마우스만 쓰는 사용자를 위한 명시적 추가. Enter 와 같은 경로를 탄다. */}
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
