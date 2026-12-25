/**
 * 팔레트 탭B — 아웃라인(03-ux §1.3). 문서 계층 트리 + 재부모화 DnD + 엣지 목록.
 *
 * **캔버스에서 하기 어려운 조작의 대안 경로**가 존재 이유다(스펙 문구). 깊은 계층에서 컨테이너 사이로
 * 노드를 옮기려면 캔버스에서는 좁은 gap·헤더 밴드를 정확히 노려야 하는데(#37 이 그 제약을 문서화했다)
 * 트리에서는 행 사이에 놓으면 된다.
 *
 * 계산은 전부 `outline.ts`(순수)와 `reparent.ts`(정책)에 있고 이 파일은 **그리기와 이벤트**만 한다.
 * 트리 접기는 이 컴포넌트의 지역 상태다 — §5.2 가 *"아웃라인 트리의 접기와는 독립"* 이라고 못박는다.
 * 스토어의 `sessionCollapsed` 와 섞으면 트리를 접었을 뿐인데 다이어그램이 접힌다.
 *
 * DnD 는 HTML5 를 쓴다(팔레트 타일과 같은 수단). 포인터 이벤트로 직접 구현할 이유가 없다 —
 * 캔버스처럼 좌표를 변환할 필요가 없고, 행 사이 삽입선은 CSS 로 그린다.
 */
import { memo, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from "react";
import { ACCENT, INK, LINE, STATE, SURFACE } from "@archflow/core";
import { getIconDataUri } from "@archflow/icons";
import type { NodeId, Rect } from "@archflow/core";
import { muted, rowLabel } from "./inspectorShell.js";
import {
  allContainers,
  edgeRows,
  outlineRows,
  resolveDrop,
  withAncestorsExpanded,
  zoneAt,
  type DropZone,
  type EdgeRow,
  type OutlineRow,
} from "./outline.js";
import { planReparent } from "./reparent.js";
import { isOutside } from "./insertionIndex.js";
import type { CanvasApiRef } from "../canvasApi.js";
import { nodeRect, selectionBounds } from "../camera.js";
import type { EditorSnapshot, EditorStore } from "../store/editorStore.js";
import type { SelectionTarget } from "../selectionVisibility.js";
import { visibleTarget } from "../selectionVisibility.js";

/** 행 높이 — 들여쓰기·삽입선·스크롤 계산이 모두 이 값을 기준으로 한다. */
const ROW_H = 24;
const INDENT = 12;

/** 이 MIME 이 있으면 아웃라인 행 드래그다 — 팔레트 타일 드래그와 구분한다. */
const OUTLINE_DND_MIME = "application/x-archflow-outline-node";

export interface OutlineTabProps {
  store: EditorStore;
  snapshot: EditorSnapshot;
  selection: readonly SelectionTarget[];
  /** `additive` = `Mod/Shift` 클릭(토글, §1.3 · §3.1). */
  onSelect(next: SelectionTarget, additive?: boolean): void;
  canvasApiRef: CanvasApiRef;
}

export function OutlineTab({ store, snapshot, selection, onSelect, canvasApiRef }: OutlineTabProps) {
  const model = snapshot.model;
  const scene = snapshot.scene;
  /** 트리 확장 상태 — 지역(스토어에 넣지 않는다, §5.2). */
  const [expanded, setExpanded] = useState<ReadonlySet<NodeId>>(() => new Set());
  /**
   * 드래그 중인 행 — **상태와 ref 를 함께** 둔다. 상태는 그리기용(끌던 행 흐리게, 최상위 존 펼치기)이고
   * **판정은 ref 가** 한다: `dragover` 는 `dataTransfer.getData` 를 읽을 수 없고(브라우저가 비운다)
   * dragstart 가 만든 **상태 갱신은 아직 적용되지 않았을 수 있다**. 상태로 판정했을 때 실제로
   * 무엇이 깨졌는지: 끌고 있는 것을 몰라 대상 행 자신을 넣고 물어보게 되어, **놓을 수 있는 행이
   * 빨간 거부로 보였다**(실측). ref 는 렌더를 기다리지 않으므로 그 창이 없다.
   */
  const [drag, setDrag] = useState<{ id: NodeId } | null>(null);
  const dragIdRef = useRef<NodeId | null>(null);
  const [over, setOver] = useState<{ rowId: NodeId | null; zone: DropZone; ok: boolean } | null>(null);

  /**
   * **처음 본 컨테이너는 펼친 상태로 시작한다.** "첫 로드에 전부 펼치기" 로는 부족했다 — 파일을 열면
   * 스토어가 교체되지만 이 컴포넌트는 언마운트되지 않아 새 문서의 컨테이너가 전부 접힌 채 나오고,
   * 팔레트로 방금 만든 컨테이너도 닫힌 채 나온다. 반대로 문서 변경마다 다시 펼치면 사용자가 접어 둔
   * 것이 타이핑 한 번에 되살아난다. "본 적 있는가" 를 기준으로 하면 셋이 동시에 옳다.
   */
  const seen = useRef<Set<NodeId>>(new Set());
  useEffect(() => {
    const fresh: NodeId[] = [];
    for (const id of allContainers(model)) if (!seen.current.has(id)) fresh.push(id);
    if (fresh.length === 0) return;
    for (const id of fresh) seen.current.add(id);
    setExpanded((cur) => {
      const next = new Set(cur);
      for (const id of fresh) next.add(id);
      return next;
    });
  }, [model]);

  // 다중 선택 — 행 하이라이트는 집합으로, 조상 자동 펼침은 **전원**에 대해 돈다.
  const selectedNodeIds = useMemo(
    () => new Set(selection.filter((t) => t.kind === "node").map((t) => t.id)),
    [selection],
  );
  const selectedEdgeIds = useMemo(
    () => new Set(selection.filter((t) => t.kind === "edge").map((t) => t.id)),
    [selection],
  );
  const selectedNodeId = selectedNodeIds.size === 1 ? [...selectedNodeIds][0]! : null;
  /**
   * 캔버스에서 선택이 들어오면 그 행이 보여야 한다 — 조상이 접혀 있으면 행 자체가 없다.
   *
   * deps 에 `model` 을 **넣지 않는다**. `resolve` 는 매번 새 객체를 돌려주므로(memo 없음) 문서가
   * 바뀔 때마다 이 effect 가 다시 돌고, 그러면 **사용자가 접어 둔 조상이 편집 한 번마다 다시
   * 펼쳐진다**(👁 토글도 `recompute` 를 거치므로 같은 경로다). 모델은 ref 로 읽어 최신 값을 쓰면서
   * 재실행 트리거에서는 뺀다 — 이 effect 가 반응해야 하는 것은 **선택 변화** 하나다.
   */
  const modelRef = useRef(model);
  modelRef.current = model;
  // 선택 **전원**의 조상을 펼친다 — 다중 선택에서 하나만 펼치면 나머지 행이 안 보인다.
  const expandKey = [...selectedNodeIds].join(",");
  useEffect(() => {
    if (expandKey === "") return;
    setExpanded((cur) => {
      let next = cur;
      for (const id of expandKey.split(",")) next = withAncestorsExpanded(modelRef.current, next, id);
      return next;
    });
  }, [expandKey]);

  const rows = useMemo(
    () =>
      outlineRows({
        model,
        scene,
        expanded,
        ...(snapshot.viewState.hidden === undefined ? {} : { manualHidden: snapshot.viewState.hidden }),
      }),
    [model, scene, expanded, snapshot.viewState.hidden],
  );
  const edges = useMemo(() => edgeRows(model, scene), [model, scene]);

  function focusNode(id: NodeId): void {
    const r = nodeRect(scene, id);
    if (r !== null) canvasApiRef.current?.focusRect(r);
  }

  /**
   * `dragId` 는 **`DataTransfer` 에서** 온다 — React 상태(`drag`)가 아니다. 상태로 읽으면 dragstart 가
   * 만든 상태 갱신이 적용된 뒤에야 drop 이 옳게 동작하는데, 그 순서를 보장하는 것은 사람 손의 속도뿐이다
   * (합성 이벤트로 한 틱에 재현하면 `drag` 가 아직 `null` 이라 드롭이 조용히 사라진다 — 실측으로 잡았다).
   * 팔레트 드롭도 같은 이유로 `getData` 를 정본으로 쓴다. `dragover` 에서는 브라우저가 `getData` 를
   * 비우므로 그때만 상태를 쓴다(미리보기라 틀려도 커밋에 영향이 없다).
   */
  function commitDrop(dragId: NodeId, rowId: NodeId | null, zone: DropZone): void {
    dragIdRef.current = null;
    setDrag(null);
    setOver(null);
    if (dragId === "") return;
    const target = resolveDrop({ model, dragId, rowId, zone });
    if (target === null) return;
    const cur = nodeRect(scene, dragId);
    const plan = planReparent({
      model,
      // bake(#81) — 아웃라인 DnD 도 free 부모에 좌표를 쓰므로 캔버스와 같은 계약을 따른다.
      scene: snapshot.scene,
      writable: snapshot.writableNodes,
      nodeId: dragId,
      parentId: target.parentId,
      index: target.index,
      // 보존할 좌표는 **지금 있는 자리**다 — 캔버스는 마우스가 놓인 자리를 주지만 트리에는 좌표가
      // 없다. 같은 계약의 다른 앵커일 뿐이고, 그래서 free 부모로 옮겨도 화면 위치가 유지된다.
      anchor: cur === null ? null : { x: cur.x, y: cur.y },
      toRelativeIn: (parentId, absolute) => store.toRelativePositionIn(parentId, absolute),
    });
    if (!plan.ok) return; // 사이클·정의역 — `resolveDrop` 이 이미 걸렀으므로 도달하기 어렵다
    void store.dispatch(plan.ops);
  }

  if (model === null) return <div style={{ ...muted, lineHeight: 1.6 }}>Loading the document…</div>;

  return (
    <div>
      <div style={{ ...rowLabel, marginTop: 0 }}>Hierarchy {rows.length > 0 && <span style={muted}>({rows.length})</span>}</div>
      <div
        aria-label="Document hierarchy"
        /**
         * 트리를 벗어나면 예고를 지운다. 없으면 마지막 삽입선이 그대로 남고, 드롭 핸들러가 없는
         * 자리에서 놓아 아무 일도 안 일어나는데 화면은 여전히 "여기 꽂힌다" 고 말한다.
         * `dragleave` 는 **자식 요소로 들어갈 때도** 발화하므로 relatedTarget 을 믿지 않고 포인터가
         * 실제로 이 사각형을 벗어났는지로 판정한다 — 캔버스 팔레트 드롭이 쓰는 그 가드다.
         */
        onDragLeave={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          if (isOutside({ x: r.left, y: r.top, w: r.width, h: r.height }, { x: e.clientX, y: e.clientY })) setOver(null);
        }}
      >
        {rows.map((row) => (
          <Row
            key={row.id}
            row={row}
            selected={selectedNodeIds.has(row.id)}
            dragging={drag?.id === row.id}
            over={over?.rowId === row.id ? over : null}
            onSelect={(additive) => {
              // 엣지 행과 **같은 좁히기**를 쓴다. 생 id 를 보내면 안 보이는 노드(접힌 자손·숨김)에서
              // 상태바만 "노드 1개 선택" 이고 인스펙터는 백지, 캔버스에 링도 없는 유령 선택이 된다
              // (App 이 `pruneSelection` 으로 걸러내므로). 좁히면 보이는 조상이 대신 선택된다.
              const narrowed = visibleTarget(snapshot.doc, scene, { kind: "node", id: row.id });
              if (narrowed !== null) onSelect(narrowed, additive);
            }}
            onToggleExpand={() =>
              setExpanded((cur) => {
                const next = new Set(cur);
                if (!next.delete(row.id)) next.add(row.id);
                return next;
              })
            }
            onToggleHidden={() => void store.toggleHidden(row.id)}
            onFocus={() => focusNode(row.id)}
            onDragStart={() => {
              dragIdRef.current = row.id;
              setDrag({ id: row.id });
            }}
            onDragEnd={() => {
              dragIdRef.current = null;
              setDrag(null);
              setOver(null);
            }}
            onDragOverRow={(zone) => {
              const dragId = dragIdRef.current;
              // 무엇을 끌고 있는지 모르면 **아무 예고도 하지 않는다** — 대상 행 자신을 넣어 물어보면
              // 언제나 사이클로 판정되어 놓을 수 있는 행이 거부로 보인다.
              if (dragId === null) return;
              setOver({ rowId: row.id, zone, ok: resolveDrop({ model, dragId, rowId: row.id, zone }) !== null });
            }}
            onDropRow={(zone, dragId) => commitDrop(dragId, row.id, zone)}
            active={drag !== null}
          />
        ))}
      </div>

      {/* 트리 아래 빈 영역 = 최상위 끝. 이것이 없으면 컨테이너 밖으로 꺼낼 자리가 없다. */}
      <div
        data-testid="outline-root-dropzone"
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(OUTLINE_DND_MIME)) return;
          e.preventDefault();
          setOver({ rowId: null, zone: "into", ok: true });
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes(OUTLINE_DND_MIME)) return;
          e.preventDefault();
          commitDrop(e.dataTransfer.getData(OUTLINE_DND_MIME), null, "into");
        }}
        style={{
          height: drag === null ? 8 : 28,
          margin: "2px 0 0",
          borderRadius: 4,
          border: drag === null ? undefined : `1px dashed ${over?.rowId === null ? ACCENT.base : LINE.border}`,
          background: drag !== null && over?.rowId === null ? ACCENT.soft : undefined,
          fontSize: 10,
          color: INK.muted,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {drag !== null && "Move to the top level"}
      </div>

      <div style={rowLabel}>
        Edges <span style={muted}>({edges.length})</span>
      </div>
      {edges.length === 0 ? (
        <div style={{ ...muted, lineHeight: 1.6 }}>No edges.</div>
      ) : (
        <div>
          {edges.map((e) => (
            <EdgeRowView
              key={e.id}
              row={e}
              selected={selectedEdgeIds.has(e.id)}
              onPick={(additive) => {
                // 문서 id 를 그대로 선택하면 병합·승격된 엣지에서 **유령 선택**이 된다(상태바만
                // "선 1개", 인스펙터 백지). 씬 id 공간으로 좁힌다 — SourcePanel 이 쓰는 그 함수다.
                const narrowed = visibleTarget(snapshot.doc, scene, { kind: "edge", id: e.id });
                if (narrowed === null) return;
                onSelect(narrowed, additive);
                const r = selectionBounds(scene, [narrowed]);
                if (r !== null) {
                  canvasApiRef.current?.focusRect(r);
                }
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

interface RowProps {
  row: OutlineRow;
  selected: boolean;
  dragging: boolean;
  over: { zone: DropZone; ok: boolean } | null;
  active: boolean;
  /** `additive` = `Mod/Shift` 클릭 — 토글 선택(§1.3:124). */
  onSelect(additive: boolean): void;
  onToggleExpand(): void;
  onToggleHidden(): void;
  onFocus(): void;
  onDragStart(): void;
  onDragEnd(): void;
  onDragOverRow(zone: DropZone): void;
  onDropRow(zone: DropZone, dragId: NodeId): void;
}

function RowImpl({
  row,
  selected,
  dragging,
  over,
  active,
  onSelect,
  onToggleExpand,
  onToggleHidden,
  onFocus,
  onDragStart,
  onDragEnd,
  onDragOverRow,
  onDropRow,
}: RowProps) {
  /** 포인터가 행 안에서 어디인지 → 구간. 펼쳐진 컨테이너는 아래 띠를 `into` 로 흡수한다. */
  const zoneOf = (e: ReactDragEvent): DropZone => {
    const r = e.currentTarget.getBoundingClientRect();
    const ratio = r.height === 0 ? 0.5 : (e.clientY - r.top) / r.height;
    return zoneAt(ratio, {
      canAcceptInto: row.container,
      suppressAfter: row.container && row.expanded && row.childCount > 0,
    });
  };

  const lineColor = over?.ok === false ? STATE.danger.strong : ACCENT.base;
  return (
    <div
      className="af-outline-row"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(OUTLINE_DND_MIME, row.id);
        e.dataTransfer.setData("text/plain", row.id); // 일부 브라우저는 커스텀 MIME 만으로 시작하지 않는다
        e.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(OUTLINE_DND_MIME)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        onDragOverRow(zoneOf(e));
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes(OUTLINE_DND_MIME)) return;
        e.preventDefault();
        onDropRow(zoneOf(e), e.dataTransfer.getData(OUTLINE_DND_MIME));
      }}
      style={{
        position: "relative",
        display: "flex",
        alignItems: "center",
        gap: 4,
        height: ROW_H,
        paddingLeft: 2 + row.depth * INDENT,
        paddingRight: 2,
        borderRadius: 4,
        cursor: active ? "grabbing" : "grab",
        opacity: dragging ? 0.4 : row.hidden ? 0.45 : 1,
        // 선택 표시는 소스 패널의 선택 블록과 **같은 언어**다(8% 틴트 + 좌측 2px 바).
        background: selected ? ACCENT.wash : over?.zone === "into" ? ACCENT.soft : undefined,
        boxShadow: selected
          ? `inset 2px 0 0 0 ${ACCENT.base}`
          : over?.zone === "into"
            ? `inset 0 0 0 1px ${lineColor}`
            : undefined,
      }}
    >
      {/* 삽입선 — 행의 위/아래 변에 얹는다. 절대 배치라 행 높이를 바꾸지 않는다(레이아웃 점프 없음). */}
      {(over?.zone === "before" || over?.zone === "after") && (
        <div
          data-testid="outline-insert-line"
          style={{
            position: "absolute",
            left: 2 + row.depth * INDENT,
            right: 2,
            [over.zone === "before" ? "top" : "bottom"]: -1,
            height: 2,
            background: lineColor,
            pointerEvents: "none",
          }}
        />
      )}

      {/* 접기 삼각형 — 컨테이너만. 자리는 리프도 차지해 라벨이 들쭉날쭉해지지 않게 한다. */}
      {row.container ? (
        <button
          type="button"
          aria-label={`${row.label} ${row.expanded ? "Collapse" : "Expand"}`}
          aria-expanded={row.expanded}
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpand();
          }}
          style={{
            flex: "0 0 auto",
            width: 14,
            height: 14,
            padding: 0,
            border: "none",
            background: "none",
            cursor: "pointer",
            color: INK.muted,
            fontSize: 9,
            lineHeight: "14px",
          }}
        >
          {row.expanded ? "▼" : "▶"}
        </button>
      ) : (
        <span style={{ flex: "0 0 auto", width: 14 }} />
      )}

      <NodeIcon icon={row.icon} container={row.container} />

      <button
        type="button"
        onClick={(e) => onSelect(e.shiftKey || e.metaKey || e.ctrlKey)}
        aria-current={selected}
        title={`${row.label} (${row.id})`}
        style={{
          flex: 1,
          minWidth: 0,
          display: "flex",
          alignItems: "baseline",
          gap: 4,
          border: "none",
          background: "none",
          padding: 0,
          cursor: "pointer",
          fontFamily: "inherit",
          fontSize: 12,
          textAlign: "left",
          color: INK.strong,
        }}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.label}</span>
        {row.label !== row.id && (
          <span style={{ flex: "0 0 auto", fontSize: 10, color: INK.muted }}>({row.id})</span>
        )}
      </button>

      {/* 호버 시에만 나타나는 액션 — `:hover` 는 인라인으로 표현할 수 없어 styles.css 가 맡는다.
          수동 숨김 중이면 항상 보인다(그러지 않으면 되돌릴 방법을 찾을 수 없다). */}
      <span className={row.manuallyHidden ? "af-outline-actions af-outline-actions-pinned" : "af-outline-actions"}>
        <IconButton
          label={row.manuallyHidden ? "Unhide" : "Hide"}
          onClick={onToggleHidden}
          active={row.manuallyHidden}
        >
          {row.manuallyHidden ? "🚫" : "👁"}
        </IconButton>
        <IconButton label="Show on canvas" onClick={onFocus}>
          ◎
        </IconButton>
      </span>
    </div>
  );
}

const Row = memo(RowImpl);

/** 12px 아이콘(§1.3). 미등록 키·아이콘 없음은 회색 글리프로 — 자리를 비우면 라벨이 어긋난다. */
function NodeIcon({ icon, container }: { icon?: string; container: boolean }) {
  const uri = icon === undefined ? "" : getIconDataUri(icon);
  if (uri !== "") {
    return <img src={uri} alt="" width={12} height={12} style={{ flex: "0 0 auto", objectFit: "contain" }} />;
  }
  return (
    <span
      aria-hidden
      style={{
        flex: "0 0 auto",
        width: 12,
        height: 12,
        borderRadius: 2,
        border: `1px solid ${container ? INK.faint : LINE.border}`,
        background: container ? "transparent" : SURFACE.sunken,
      }}
    />
  );
}

function IconButton({
  label,
  onClick,
  active,
  children,
}: {
  label: string;
  onClick(): void;
  active?: boolean;
  children: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      style={{
        width: 18,
        height: 18,
        padding: 0,
        border: "none",
        borderRadius: 3,
        background: active === true ? ACCENT.soft : "none",
        cursor: "pointer",
        fontSize: 10,
        lineHeight: "18px",
        color: INK.muted,
      }}
    >
      {children}
    </button>
  );
}

/** 엣지 행 — §1.3 "평면 리스트: `from → to · kind`". */
function EdgeRowView({ row, selected, onPick }: { row: EdgeRow; selected: boolean; onPick(additive: boolean): void }) {
  return (
    <button
      type="button"
      aria-current={selected}
      onClick={(e) => onPick(e.shiftKey || e.metaKey || e.ctrlKey)}
      title={row.visible ? `${row.from} → ${row.to} · ${row.kind}` : "This edge is not on screen right now (merged, promoted, or hidden)"}
      style={{
        width: "100%",
        display: "flex",
        alignItems: "center",
        gap: 6,
        height: ROW_H,
        padding: "0 2px",
        border: "none",
        borderRadius: 4,
        background: selected ? ACCENT.wash : "none",
        boxShadow: selected ? `inset 2px 0 0 0 ${ACCENT.base}` : undefined,
        cursor: "pointer",
        fontFamily: "inherit",
        fontSize: 11,
        textAlign: "left",
        color: INK.strong,
        opacity: row.visible ? 1 : 0.45,
      }}
      className="af-outline-row"
    >
      <span style={{ flex: "0 0 auto", width: 14, height: 3, borderRadius: 2, background: row.color }} />
      <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {row.from} → {row.to}
      </span>
      <span style={{ flex: "0 0 auto", fontSize: 10, color: INK.muted }}>{row.kind}</span>
    </button>
  );
}
