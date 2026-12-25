/**
 * EdgeInspector — 선택한 엣지의 kind·label·tags·부착변(fromSide/toSide, R26)·라우팅 모드를 조절하는
 * 플로팅 패널(03-ux §8.2). 변경은 edge.set 패치 op 로 커밋되어 undo/YAML 왕복을 탄다.
 * 병합 엣지(mergedCount>1)는 sources 전체에 같은 값을 적용한다(한 히스토리 엔트리).
 *
 * **판정은 대상마다 따로 한다**([[edgeEdits]]) — 대표 하나로 하면 값이 갈린 병합 그룹에서 커밋이
 * 조용히 사라진다(백로그 #60, 아래 `commitField` 주석).
 */
import type { DocPatchOp, EdgeField, EdgeId, ResolvedEdge, RoutingMode, SideHint } from "@archflow/core";
import type { EditorSnapshot } from "../store/editorStore.js";
import {
  CommitInput,
  InspectorPanel,
  SegmentGroup,
  chipButton,
  muted,
  rowLabel,
  type SegmentOption,
} from "./inspectorShell.js";
import { autoAsAbsent, blankAsAbsent, inheritAsAbsent, type Projection } from "./inspectorEdits.js";
import {
  commonEdgeValue,
  defaultKindAsAbsent,
  edgeTagBuckets,
  planAddEdgeTag,
  planEdgeFieldForAll,
  planRemoveEdgeTag,
} from "./edgeEdits.js";
import { useCommitDraft } from "./inspectorDraft.js";
import { documentTags } from "./inspectorOptions.js";
import { TagEditor } from "./TagEditor.js";
import { KindPicker } from "./KindPicker.js";
import { kindOptions } from "./edgeCreation.js";

export interface EdgeInspectorProps {
  snapshot: EditorSnapshot;
  edgeId: EdgeId;
  onDispatch(ops: DocPatchOp[]): void;
  /** 선택 해제(✕) — 컬럼을 접는 것과는 다르다. */
  onDeselect(): void;
  /** 방향 반전(§8.2) — id 가 바뀌므로 선택을 옮기는 일까지 호출자가 한다. */
  onReverse?: () => void;
  /** 삭제(#54) — 병합 엣지는 `sources` 전체가 대상이라 라벨이 그 개수를 밝힌다. */
  onDelete?: () => void;
  deleteLabel?: string;
  deleteTitle?: string;
}

const EDGE_TAG_LIST_ID = "af-edge-tag-suggestions";

const SIDES: readonly SegmentOption<SideHint>[] = [
  { value: "auto", label: "Auto" },
  { value: "top", label: "Top" },
  { value: "right", label: "Right" },
  { value: "bottom", label: "Bottom" },
  { value: "left", label: "Left" },
];

/**
 * `기본값` 은 세그먼트에만 있는 센티널이다 — 문서에는 `routing` 필드를 **지우는** 것으로 나간다.
 *
 * 부착변의 `자동` 과 대비된다: `auto` 는 스키마에 있는 실제 값이라 문서에 적어도 유효하지만,
 * 라우팅에는 "kind 에 맡김" 을 뜻하는 값이 없어서 **부재만이** 그 의미다(01-schema §4.1 —
 * `routing` 기본값이 `kind 의 routing`).
 */
const ROUTINGS: readonly SegmentOption<RoutingMode | "inherit">[] = [
  { value: "inherit", label: "Default", title: "Leave it to the routing of the kind (removes the field)" },
  { value: "orthogonal", label: "Orthogonal" },
  { value: "straight", label: "Straight" },
  { value: "bezier", label: "Bezier" },
];

export function EdgeInspector({
  snapshot,
  edgeId,
  onDispatch,
  onDeselect,
  onReverse,
  onDelete,
  deleteLabel,
  deleteTitle,
}: EdgeInspectorProps) {
  // 훅은 아래 조기 반환보다 앞에 둔다. 선택이 바뀌면 App 이 `key` 로 리마운트해 draft 를 비운다.
  const { draft, write, take } = useCommitDraft<"label">();
  const sceneEdge = snapshot.scene?.edges.find((e) => e.id === edgeId);
  const def = snapshot.model?.edges.find((e) => e.id === edgeId);
  if (!sceneEdge || !def) return null;
  /** 이 씬 엣지가 가리키는 **문서 엣지 전부**(병합이면 N개). 편집의 실제 대상이다. */
  const sources = sceneEdge.sources
    .map((id) => snapshot.model?.edges.find((e) => e.id === id))
    .filter((e): e is ResolvedEdge => e !== undefined);

  /**
   * 병합 엣지는 `sources` 전체에 같은 값을 적용한다 — 한 히스토리 엔트리.
   *
   * **`planCommit` 을 쓰지 않는다**(백로그 #60). 그것은 값 하나를 하나와 비교하는 함수라 병합
   * 그룹에서는 **대표 하나로만** 판정하게 되고, 값이 갈린 그룹에서 대표가 이미 그 값이면
   * `null` 을 돌려 **커밋이 아예 안 나갔다** — 나머지는 안 바뀌었는데 사용자는 무시된 걸 모른다
   * (실측: sources 가 `[a(top), b(auto)]` 일 때 `top` 을 골라도 op 0개). 반대쪽도 틀렸다:
   * `auto` 를 고르면 이미 `auto` 인 대상에도 op 를 냈다(2개 대신 1개여야 한다).
   *
   * 그래서 [[edgeEdits]] 의 `planEdgeFieldForAll` 로 **대상마다 따로 판정**한다 — 노드 다중 선택이
   * 쓰는 규칙과 같다(`multiEdits`). 병합이 아닌 엣지(sources 1개)에서는 결과가 예전과 동일하다.
   */
  const commitField = <In, Out>(
    field: EdgeField,
    read: (e: ResolvedEdge) => In | undefined,
    project: Projection<In, Out>,
    next: In | undefined,
  ): void => {
    const ops = planEdgeFieldForAll(sources, field, read, project, next);
    if (ops.length === 0) return; // 전원이 이미 그 값이다 — 팬텀 히스토리 금지
    onDispatch(ops);
  };

  const merged = sources.length > 1;
  const scope = merged ? `All ${sources.length} merged edges: ` : "";
  /** 병합 sources 의 label 이 갈리면 대표 값을 보여 주지 않는다 — 그것을 고치면 전원이 바뀌기 때문이다. */
  const label = commonEdgeValue(sources, (e) => e.label, blankAsAbsent);
  const tags = edgeTagBuckets(sources);
  const dispatchIfAny = (ops: DocPatchOp[]): void => {
    if (ops.length > 0) onDispatch(ops);
  };

  function commitLabel(): void {
    const raw = take("label");
    if (raw === undefined) return; // 손대지 않았거나 Esc 직후의 blur
    // 빈 문자열 = 필드 삭제(`blankAsAbsent`). 공백은 다듬지 않는다 — 노드 label 과 같은 규칙이다.
    commitField("label", (e) => e.label, blankAsAbsent, raw);
  }

  return (
    <InspectorPanel
      title={`${sceneEdge.from} → ${sceneEdge.to}`}
      badge={sceneEdge.mergedCount > 1 ? <span style={muted}>×{sceneEdge.mergedCount}</span> : undefined}
      subtitle={`kind: ${def.kind}${sceneEdge.label ? ` · ${sceneEdge.label}` : ""}`}
      onDeselect={onDeselect}
      onDelete={onDelete}
      deleteLabel={deleteLabel}
      deleteTitle={deleteTitle}
    >
      {/*
        kind(§8.2) — **문서가 정의한 것만** 고를 수 있다. 없는 kind 를 쓰면 `E203`(error)라서 다음
        로드에서 문서를 못 읽는다(실측). 그래서 목록은 `kindOptions(model)` 이 주는 것뿐이고,
        `planEdgeFieldForAll` 이 이미 그 값인 대상을 걸러 팬텀 히스토리를 막는다.

        `default` 는 **필드 삭제**로 나간다(`defaultKindAsAbsent`) — 문자열로 쓰면 io 가 소스에서
        그 표기를 지우고 core 는 남겨 **doc↔source 가 조용히 갈린다**(실측, 진단 0건). 그 투영이
        `kind` 의 #15 함정(실효값만 보여 "문서가 안 적었다" 를 모른다)도 함께 우회한다.
      */}
      {onReverse !== undefined && (
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 4 }}>
          <button
            type="button"
            style={chipButton}
            title={`Swaps source and target and their sides, and reverses the waypoint order${merged ? ` (all ${sources.length} merged edges)` : ""}`}
            onClick={onReverse}
          >
            ⇄ Reverse direction
          </button>
        </div>
      )}

      <div style={rowLabel}>kind</div>
      <KindPicker
        kinds={kindOptions(snapshot.model)}
        active={def.kind}
        onPick={(k) => commitField("kind", (e) => e.kind, defaultKindAsAbsent, k)}
        titlePrefix={sceneEdge.mergedCount > 1 ? `All ${sceneEdge.mergedCount} merged edges: ` : ""}
      />

      {/*
        label·tags(§8.2) — io 가 EdgeString 표기(`a -> b : kind #tag | label`)를 지키며 해당 구간만
        바꾼다(`inPlaceEdgeFieldEdit`). 둘 다 파생 id 에 들어가지 않아 커밋 뒤에도 선택이 산다(R26).
      */}
      <div style={rowLabel}>label</div>
      <CommitInput
        value={draft.label ?? (label.kind === "same" ? (label.value ?? "") : "")}
        placeholder={label.kind === "mixed" ? `Mixed; typing applies to all ${sources.length}` : "(none)"}
        onInput={(v) => write("label", v)}
        onCommit={commitLabel}
        onDiscard={() => write("label", undefined)}
      />

      <div style={rowLabel}>tags</div>
      <TagEditor
        all={tags.all}
        some={tags.some}
        onAdd={(tag) => dispatchIfAny(planAddEdgeTag(sources, tag))}
        onRemove={(tag) => dispatchIfAny(planRemoveEdgeTag(sources, tag))}
        suggestions={documentTags(snapshot.doc)}
        listId={EDGE_TAG_LIST_ID}
        scopeLabel={scope}
      />

      {/* "auto" 는 YAML 에서 필드 삭제로 표현한다(기본값 = 파일 최소화). resolve 가
          `fromSide ?? "auto"` 로 채우므로 문서 값은 "auto" 로 올라오고, 그것을 다시 골랐을 때
          no-op 이 되려면 **양쪽을 같은 투영으로** 비교해야 한다([[inspectorEdits]]). */}
      <div style={rowLabel}>Source side (fromSide)</div>
      <SegmentGroup
        options={SIDES}
        active={def.fromSide}
        onPick={(v) => commitField("fromSide", (e) => e.fromSide, autoAsAbsent, v)}
      />

      <div style={rowLabel}>Target side (toSide)</div>
      <SegmentGroup
        options={SIDES}
        active={def.toSide}
        onPick={(v) => commitField("toSide", (e) => e.toSide, autoAsAbsent, v)}
      />

      {/* `active` 는 **문서 값**(`def.routing`)이다 — `def.style.routing` 은 kind 기본값이 덮인 실효
          값이라 언제나 채워져 있어서 "문서가 안 적었다" 를 표현할 수 없다(그것이 #15 의 원인이었다). */}
      <div style={rowLabel}>
        Routing{" "}
        {def.routing === undefined && <span style={muted}>· kind default: {def.style.routing}</span>}
      </div>
      <SegmentGroup
        options={ROUTINGS}
        active={def.routing ?? "inherit"}
        onPick={(v) => commitField("routing", (e) => e.routing ?? "inherit", inheritAsAbsent<RoutingMode>, v)}
      />

      <div style={rowLabel}>Waypoints</div>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ flex: 1 }}>
          {def.waypoints.length > 0 ? `${def.waypoints.length}` : "None; drag the edge to add one"}
        </span>
        {def.waypoints.length > 0 && (
          <button
            style={chipButton}
            // waypoints 는 라우팅이 대표 엣지 것만 소비하므로 대표만 갱신(병합 sources 전파 불필요).
            // 버튼이 보이는 조건이 이미 `length > 0` 이라 값 동일 검사가 필요 없다.
            onClick={() => onDispatch([{ op: "edge.set", id: sceneEdge.id, field: "waypoints", value: undefined }])}
          >
            Remove all
          </button>
        )}
      </div>
    </InspectorPanel>
  );
}
