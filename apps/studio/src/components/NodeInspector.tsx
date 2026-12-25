/**
 * NodeInspector — 선택한 노드의 속성을 편집하는 플로팅 패널(03-ux §1.5).
 *
 * 이 파일은 셸이다 — 노드 조회·가드와 **모든 편집이 지나가는 단일 커밋 지점**만 갖고, 실제 필드는
 * 섹션 컴포넌트가 그린다(`NodeIdentitySection` / `NodeAppearanceSection` / `NodeLayoutSection`(컨테이너
 * 전용) / `NodePlacementSection` / `NodeMetaSection`).
 * 섹션은 값이 아니라 `planCommit` 이 만든 **계획**을 넘긴다([[inspectorEdits]] 참조 — "값 동일 →
 * 커밋 안 함" 판단이 그쪽에 테스트와 함께 있다).
 *
 * **값 검증은 100% 인스펙터 책임이다.** `dispatch` 는 `validate` 를 다시 돌리지 않는다(`validate` 는
 * load·reload 전용) — 잘못된 값을 커밋해도 그 순간엔 진단도 없고 캔버스도 정상 갱신되므로 **사용자가
 * 깨진 파일을 만든 것을 알 방법이 없다**. 그 값은 파일에 저장되고 **다음 로드에서** error 가 나
 * scene 이 null 이 되며, 그 뒤로는 값을 되돌려도 진단이 재계산되지 않아 그 세션에서 회복되지 않는다
 * (실측: E204 를 만든 소스를 재로드 → scene=null → 값 복원 후에도 null 유지).
 *
 * 그래서 자유 입력은 **어떤 값을 넣어도 진단을 만들 수 없는 필드**로만 한정하고, 값 집합이 닫힌
 * 필드는 드롭다운·세그먼트로만 노출한다.
 *
 * id 변경은 `node.rename`(별도 op)이고 ID_RE·전역 중복 사전 검증이 필요해 제외 — 표시만.
 */
import { useState } from "react";
import { ignoresChildPosition } from "@archflow/core";
import type { DocPatchOp, LayoutMode, NodeField, NodeId, ResolvedModel } from "@archflow/core";
import type { EditorSnapshot } from "../store/editorStore.js";
import type { FieldCommitter } from "./inspectorEdits.js";
import { childBoundsOf } from "./nodeSizeBounds.js";
import { anchorBadge } from "./anchorBadge.js";
import { scopeSummaryOf, sharedFieldsOf } from "./anchorScope.js";
import { chipButton, InspectorPanel, muted, rowLabel, SegmentGroup } from "./inspectorShell.js";
import { NodeIdentitySection } from "./NodeIdentitySection.js";
import { NodeAppearanceSection } from "./NodeAppearanceSection.js";
import { NodePlacementSection } from "./NodePlacementSection.js";
import { NodeMetaSection } from "./NodeMetaSection.js";
import { NodeLayoutSection } from "./NodeLayoutSection.js";

export interface NodeInspectorProps {
  snapshot: EditorSnapshot;
  nodeId: NodeId;
  onDispatch(ops: DocPatchOp[]): void;
  onSelectNode(id: NodeId): void;
  /** 지금 보이는 접힘의 출처 — 스토어만 아는 세션·뷰 층을 셸이 전달한다. */
  collapseOrigin: "doc" | "view" | "session";
  onClearSessionCollapse(): void;
  /** 선택 해제(✕) — 컬럼을 접는 것과는 다르다. */
  onDeselect(): void;
  /** 삭제(#54) — 연쇄 계산은 App 이 플래너로 한다(라벨도 그쪽이 만든다). */
  onDelete?: () => void;
  deleteLabel?: string;
  deleteTitle?: string;
  /** 그룹 해제(#59) — 자식이 있는 컨테이너에만 준다. */
  onUngroup?: () => void;
  ungroupLabel?: string;
  /** 배치 변환(#63 · §4.3) — 정책은 [[layoutMode]] 가 갖고 App 이 적용한다. */
  onPickLayoutMode: (next: LayoutMode) => void;
  /** 자동배치로 되돌리기(#81-D) — 정책은 [[unbake]] 가 갖는다. */
  onUnbake: (scope: "self" | "children") => void;
  /** id 바꾸기(§1.5) — 판정·문구는 [[renameNode]] 가 갖고 App 이 적용한다. */
  onRename: (newId: string) => void;
}

/**
 * `ResolvedNode` → **문서 path**(`["nodes", 0, "children", 1]`). 앵커 사이트의 path 와 같은
 * 좌표계여야 "이 노드가 그 앵커를 갖고 있는가" 를 맞출 수 있다 — 모델에는 문서 경로가 없어
 * 부모 사슬을 거슬러 `orderIndex` 로 복원한다.
 */
function docPathOf(model: ResolvedModel | null, id: NodeId): (string | number)[] {
  if (model === null) return [];
  const parts: (string | number)[] = [];
  for (let cur = model.nodes.get(id); cur !== undefined; cur = cur.parentId === null ? undefined : model.nodes.get(cur.parentId)) {
    parts.unshift(cur.orderIndex);
    if (cur.parentId === null) break;
    parts.unshift("children");
  }
  return ["nodes", ...parts];
}

export function NodeInspector({
  snapshot,
  nodeId,
  onDispatch,
  onSelectNode,
  onUnbake,
  onRename,
  collapseOrigin,
  onClearSessionCollapse,
  onDeselect,
  onDelete,
  deleteLabel,
  deleteTitle,
  onUngroup,
  ungroupLabel,
  onPickLayoutMode,
}: NodeInspectorProps) {
  /**
   * 앵커 공유 값의 **편집 범위**(ADR 0006 Phase 2). 기본은 `self` — 01-schema §7.3 이 v1 관례로
   * *"alias 가 걸린 값을 편집하는 순간 인라인 전개"* 를 적어 뒀고, 공유 유지가 예외다.
   *
   * 선택이 바뀌면 App 의 `key={selectedNodeId}` 가 리마운트하므로 다른 노드로 새지 않는다.
   */
  const [scope, setScope] = useState<"self" | "all">("self");

  const resolved = snapshot.model?.nodes.get(nodeId);
  const sceneNode = snapshot.scene?.nodes.find((n) => n.id === nodeId);
  if (!resolved || !sceneNode) return null;
  const def = resolved.def;

  const shared = sharedFieldsOf(snapshot.anchors, snapshot.doc, docPathOf(snapshot.model, nodeId));
  const summary = scopeSummaryOf(shared);
  // 팬아웃할 수 없는 앵커가 섞여 있으면 `all` 을 고를 수 없다 — 토글이 disabled 라도 이전에
  // 고른 값이 남아 있을 수 있으므로 **실효 범위**를 따로 센다.
  const effectiveScope = summary?.canFanOut === true ? scope : "self";

  const setField: FieldCommitter<NodeField> = (field, plan) => {
    if (plan === null) return;
    const self: DocPatchOp = { op: "node.set", id: nodeId, field, value: plan.value };
    const fanout = effectiveScope === "all" ? shared.get(field) : undefined;
    // 별칭 자리마다 같은 값을 실어 보낸다 — io 가 그 배치를 보고 정의 하나만 쓰고 별칭 op 는
    // 건너뛴다(`anchorwrite.ts`). 그래서 텍스트에는 `*alias` 가 남고 core 는 전부 갱신된다.
    onDispatch(
      fanout === undefined
        ? [self]
        : [self, ...fanout.targets.map((t): DocPatchOp => ({ op: "node.set", id: t.id, field: t.field, value: plan.value }))],
    );
  };

  // 부모 레이아웃에서 필요한 것은 두 스칼라뿐이다 — 자식 좌표가 무시되는지(W303, mode)와
  // 교차축 크기가 형제와 묶이는지(align: stretch).
  const parentId = resolved.parentId;
  const parentDef = parentId ? snapshot.model?.nodes.get(parentId)?.def : undefined;
  const parentLayout = parentDef?.layout?.mode;
  const parentAlign = parentDef?.layout?.align;

  /**
   * 직계 자식 중 좌표가 굳어 있는 수(#81-D) — `배치` 섹션의 "모두 지우기" 가 이 값으로 자기를
   * 감춘다. auto 부모의 자식 좌표는 애초에 무시되므로 세지 않는다(지워도 화면이 안 바뀐다).
   */
  const ownLayout = def.layout?.mode;
  const pinnedChildren = ignoresChildPosition(ownLayout)
    ? 0
    : resolved.childIds.filter((id) => snapshot.model?.nodes.get(id)?.def.position != null).length;

  // 컨테이너 크기의 하한 = 자식이 차지하는 크기(R16) — 리사이즈 핸들과 같은 함수를 쓴다.
  const childBounds = childBoundsOf(snapshot.scene?.nodes, nodeId, sceneNode);

  return (
    <InspectorPanel
      title={def.label ?? nodeId}
      badge={
        <>
          {sceneNode.isContainer ? <span style={muted}>Container</span> : undefined}
          {anchorBadge(snapshot.anchors, docPathOf(snapshot.model, nodeId))}
        </>
      }
      subtitle={`id: ${nodeId}`}
      onDeselect={onDeselect}
      onDelete={onDelete}
      deleteLabel={deleteLabel}
      deleteTitle={deleteTitle}
    >
      {summary !== null && (
        <>
          <div style={rowLabel}>Scope for shared values</div>
          <SegmentGroup<"self" | "all">
            options={[
              { value: "self", label: "This place only", title: "Stops sharing; the other places keep the old value as a literal" },
              {
                value: "all",
                label: `All ${summary.maxAliases} shared places`,
                title: summary.canFanOut
                  ? "Keeps the anchor and changes every place that refers to it"
                  : "Some of the shared places cannot be edited here, so they cannot all be changed",
                // **이 칸만** 끈다 — 그룹을 끄면 언제나 가능한 `이 자리만` 까지 죽어 보인다.
                disabled: !summary.canFanOut,
              },
            ]}
            active={effectiveScope}
            onPick={setScope}
          />
          {!summary.canFanOut && (
            <div style={muted}>
              Some aliases are in places that cannot be edited here (kinds, meta, edges, and so on); only this place changes and sharing stops
            </div>
          )}
        </>
      )}
      <NodeIdentitySection def={def} setField={setField} nodeId={nodeId} onRename={onRename} />
      <NodeAppearanceSection
        doc={snapshot.doc}
        def={def}
        sceneNode={sceneNode}
        childBounds={childBounds}
        parentLayout={parentLayout}
        parentAlign={parentAlign}
        setField={setField}
      />
      {/* 컨테이너 전용 — 리프에 layout 을 쓰면 W304(효과 없음)다. */}
      {sceneNode.isContainer && (
        <NodeLayoutSection
          def={def}
          collapsed={sceneNode.collapsed}
          collapseOrigin={collapseOrigin}
          onClearSessionCollapse={onClearSessionCollapse}
          onPickMode={onPickLayoutMode}
          setField={setField}
        />
      )}
      <NodePlacementSection
        def={def}
        parentId={parentId}
        parentLayout={parentLayout}
        onSelectNode={onSelectNode}
        onUnbake={onUnbake}
        pinnedChildren={pinnedChildren}
      />
      <NodeMetaSection doc={snapshot.doc} def={def} setField={setField} />
      {onUngroup !== undefined && (
        <button
          type="button"
          style={{ ...chipButton, width: "100%", marginTop: 8 }}
          // 라벨이 **누르기 전에** 연쇄를 밝힌다 — 모달이 없으므로(§4.2 의 경고 모달은 스펙에만 있다).
          title="Mod+Shift+G · children move up one level and edges pointing to this container are deleted"
          onClick={onUngroup}
        >
          {ungroupLabel ?? "Ungroup (Mod+Shift+G)"}
        </button>
      )}
    </InspectorPanel>
  );
}
