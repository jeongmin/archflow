/**
 * 다중 선택 인스펙터 — 03-ux §1.5 의 `다중 (N개)` 행.
 *
 * 스펙이 그 칸에 적은 넷을 **다** 한다: 개수 표기 · 정렬 버튼 그리드 · 공통 속성 일괄 편집 ·
 * 그룹으로 묶기.
 *
 * 정렬 그리드는 [[AlignGrid]] 로, §4.2 의 플로팅 툴바와 **같은 컴포넌트**를 쓴다(§1.5:181 이
 * "4.2와 동일 아이콘" 을 요구한다). 묶기의 op 는 [[grouping]] 이 만든다(`node.wrap` 하나, #67).
 *
 * ## 일괄 편집은 **대상마다 따로 판정한다**
 *
 * `EdgeInspector` 는 병합 그룹에 값을 뿌릴 때 대표 하나로 `planCommit` 을 돌리는데, 값이 갈린
 * 그룹에서는 대표가 이미 그 값이면 커밋이 통째로 사라진다(백로그 #60). 그 선례를 베끼지 않고
 * [[multiEdits]] 의 순수 함수를 쓴다 — 이미 그 값인 대상만 건너뛰고 나머지는 나간다.
 */
import { useState } from "react";
import type { DocPatchOp, NodeDef } from "@archflow/core";
import type { EditorSnapshot } from "../store/editorStore.js";
import type { SelectionTarget } from "../selectionVisibility.js";
import { nodeIdsOf, edgeIdsOf } from "../selectionVisibility.js";
import { commonEdgeValue, edgeTargets } from "./edgeEdits.js";
import { KindPicker } from "./KindPicker.js";
import { kindOptions } from "./edgeCreation.js";
import { variantSelectOptions } from "./inspectorOptions.js";
import { commonValue, planAddTag, planFieldForAll, planRemoveTag, tagBuckets } from "./multiEdits.js";
import { chipButton, InspectorPanel, muted, rowLabel, textInput } from "./inspectorShell.js";
import { AlignGrid } from "./AlignGrid.js";
import { LayoutModeMenu } from "./LayoutModeMenu.js";
import { SpacingMenu } from "./SpacingMenu.js";
import type { SpacingAxis } from "./alignment.js";
import type { LayoutTarget } from "./layoutMode.js";
import type { AlignOp } from "./alignment.js";

/** 값이 갈렸음을 나타내는 select 센티널. 문서에 절대 나가지 않는다. */
const MIXED = " mixed";

export interface MultiInspectorProps {
  snapshot: EditorSnapshot;
  targets: readonly SelectionTarget[];
  onDispatch(ops: DocPatchOp[]): void;
  /** 목록에서 하나를 눌러 단일 선택으로 좁힌다. */
  onSelectOne(target: SelectionTarget): void;
  onDeselect(): void;
  onDelete(): void;
  deleteLabel: string;
  onAlign(op: AlignOp): void;
  onGroup(): void;
  /** 배치 변환(§4.3 · #63) — 툴바 드롭다운과 **같은 플래너**를 쓴다. */
  onPickLayoutMode(target: LayoutTarget): void;
  /** 간격 균등(§4.2 · #62) — 분산이 축퇴할 때의 구제책. */
  onEvenSpacing(axis: SpacingAxis, gap: number): void;
  /** 엣지 kind 일괄 변경(§8.2 · #60) — 정책은 [[edgeEdits]] 가 갖고 App 이 적용한다. */
  onPickEdgeKind(kind: string): void;
  /** 묶을 수 없으면 그 이유 — 버튼 비활성 + 툴팁. */
  groupRefusal: string | null;
}

export function MultiInspector({
  snapshot,
  targets,
  onDispatch,
  onSelectOne,
  onDeselect,
  onDelete,
  deleteLabel,
  onAlign,
  onGroup,
  onPickLayoutMode,
  onEvenSpacing,
  onPickEdgeKind,
  groupRefusal,
}: MultiInspectorProps) {
  const [tagDraft, setTagDraft] = useState("");

  const nodeIds = nodeIdsOf(targets);
  const edgeIds = edgeIdsOf(targets);
  const defs = nodeIds
    .map((id) => snapshot.model?.nodes.get(id)?.def)
    .filter((d): d is NodeDef => d !== undefined);

  const variant = commonValue(defs, (d) => d.variant, (v) => v);
  const variantValue = variant.kind === "mixed" ? MIXED : (variant.value ?? "");
  const variantList = variantSelectOptions(snapshot.doc, variant.kind === "mixed" ? undefined : variant.value);
  const tags = tagBuckets(defs);

  /**
   * 엣지 일괄 편집 대상 — **문서 엣지**다(§4.4 병합 때문에 선택 개수와 다를 수 있다).
   * 정책은 [[edgeEdits]] 가 갖는다: 씬 엣지의 `sources` 를 펼치고 대상마다 따로 판정한다.
   */
  const edges = edgeTargets({ model: snapshot.model, scene: snapshot.scene, targets });
  const edgeKind = commonEdgeValue(edges, (e) => e.kind, (v) => v);

  const commit = (ops: DocPatchOp[]): void => {
    // 빈 op 열은 보내지 않는다 — `dispatch` 가 false 를 돌려주고 히스토리도 안 쌓이지만,
    // 호출부가 성공을 전제하면 거짓 알림이 붙는다(#54 에서 배운 것).
    if (ops.length > 0) onDispatch(ops);
  };

  const addTag = (): void => {
    const t = tagDraft.trim();
    if (t === "") return;
    setTagDraft("");
    commit(planAddTag(defs, t));
  };

  const summary = [nodeIds.length > 0 ? `노드 ${nodeIds.length}개` : null, edgeIds.length > 0 ? `선 ${edgeIds.length}개` : null]
    .filter((x): x is string => x !== null)
    .join(" · ");

  return (
    <InspectorPanel
      title={`${targets.length}개 선택됨`}
      subtitle={summary}
      onDeselect={onDeselect}
      onDelete={onDelete}
      deleteLabel={deleteLabel}
      deleteTitle="Delete · 선택 전체와 그 자손·연결된 엣지가 함께 지워집니다"
    >
      {/* 무엇을 골랐는지 — 다중에서는 캔버스 링만으로 헷갈린다. 누르면 그 하나로 좁힌다. */}
      <div style={rowLabel}>선택 목록</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 8 }}>
        {targets.map((t) => (
          <button
            key={`${t.kind}:${t.id}`}
            type="button"
            style={{ ...chipButton, fontSize: 11 }}
            title={`${t.kind === "node" ? "노드" : "엣지"} ${t.id} — 눌러서 이것만 선택`}
            onClick={() => onSelectOne(t)}
          >
            {t.id}
          </button>
        ))}
      </div>

      <div style={rowLabel}>정렬·분산</div>
      <AlignGrid model={snapshot.model} scene={snapshot.scene} targets={targets} onAlign={onAlign} />

      {/* §4.2 의 두 드롭다운 — 툴바와 같은 플래너를 쓴다(§1.5 가 같은 도구를 인스펙터에도 둔다). */}
      <div style={{ ...rowLabel, marginTop: 6 }}>간격 · 배치</div>
      <div style={{ display: "flex", gap: 6 }}>
        <SpacingMenu
          model={snapshot.model}
          scene={snapshot.scene}
          targets={targets}
          onApply={onEvenSpacing}
        />
        <LayoutModeMenu
          model={snapshot.model}
          scene={snapshot.scene}
          targets={targets}
          onPick={onPickLayoutMode}
        />
      </div>

      <button
        type="button"
        style={{ ...chipButton, width: "100%", marginTop: 6, ...(groupRefusal !== null ? { opacity: 0.5, cursor: "not-allowed" } : null) }}
        disabled={groupRefusal !== null}
        title={groupRefusal ?? "선택을 감싸는 free 컨테이너를 만든다 (Mod+G)"}
        onClick={onGroup}
      >
        그룹으로 묶기 (Mod+G)
      </button>

      {/*
        엣지 kind 일괄 변경(§8.2 *"다중 엣지 선택 시 인스펙터에서 kind 일괄 변경 가능"*).
        노드·엣지 혼합 선택이면 **둘 다** 보여 준다 — §3.1 이 그 조합을 허용하므로 한쪽을 숨기면
        고른 것의 절반을 편집할 수 없다.
      */}
      {edges.length > 0 && (
        <>
          <div style={rowLabel}>
            선 kind
            {edges.length !== edgeIds.length && <span style={muted}> (문서 {edges.length}개 — 병합 포함)</span>}
          </div>
          <KindPicker
            kinds={kindOptions(snapshot.model)}
            active={edgeKind.kind === "mixed" ? "mixed" : edgeKind.value}
            onPick={(k) => onPickEdgeKind(k)}
            titlePrefix={`선 ${edges.length}개를 `}
          />
          {edgeKind.kind === "mixed" && <div style={muted}>지금은 kind 가 갈려 있습니다 — 하나를 고르면 전부 그 값이 됩니다</div>}
        </>
      )}

      {defs.length === 0 ? (
        <div style={muted}>선만 골랐습니다 — 위 kind 외의 일괄 편집은 노드 속성만 지원합니다.</div>
      ) : (
        <>
          <div style={rowLabel}>variant{nodeIds.length !== defs.length ? " (노드만)" : ""}</div>
          <select
            style={textInput}
            value={variantValue}
            onChange={(e) => {
              if (e.target.value === MIXED) return; // 센티널은 되돌아갈 수 없다
              commit(planFieldForAll(defs, "variant", (d) => d.variant, (v) => v, e.target.value || undefined));
            }}
          >
            {variant.kind === "mixed" && (
              <option value={MIXED} disabled>
                혼합
              </option>
            )}
            <option value="">(기본)</option>
            {variantList.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>

          <div style={rowLabel}>tags</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
            {tags.all.map((t) => (
              <button
                key={t}
                type="button"
                style={{ ...chipButton, fontSize: 11 }}
                title={`전원이 가진 태그 — 누르면 ${defs.length}개 전부에서 제거`}
                onClick={() => commit(planRemoveTag(defs, t))}
              >
                {t} ✕
              </button>
            ))}
            {tags.some.map((t) => (
              // 일부만 가진 태그는 **채우는 것이 기본**이다 — 지우는 쪽은 되돌리기 어려운 방향이라
              // 한 번의 클릭에 걸지 않는다.
              <button
                key={t}
                type="button"
                style={{ ...chipButton, fontSize: 11, opacity: 0.55 }}
                title={`일부만 가진 태그 — 누르면 ${defs.length}개 전부에 추가`}
                onClick={() => commit(planAddTag(defs, t))}
              >
                {t} +
              </button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 4, marginTop: 4 }}>
            <input
              style={{ ...textInput, flex: 1, minWidth: 0 }}
              value={tagDraft}
              placeholder="태그 추가 — 전원에게"
              onChange={(e) => setTagDraft(e.target.value)}
              onKeyDown={(e) => {
                // IME 조합 중 Enter 는 "조합 확정" 이지 커밋이 아니다(단일 인스펙터와 같은 가드).
                if (e.key === "Enter" && !e.nativeEvent.isComposing) addTag();
              }}
            />
            <button type="button" style={chipButton} onClick={addTag}>
              추가
            </button>
          </div>
        </>
      )}

    </InspectorPanel>
  );
}
