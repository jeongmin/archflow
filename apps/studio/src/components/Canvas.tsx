import { type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactElement, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ACCENT, ELEVATION, INK, LINE, STATE, SURFACE } from "@archflow/core";
import type { SelectionTarget } from "../selectionVisibility.js";
import { AlignGrid } from "./AlignGrid.js";
import type { AlignOp } from "./alignment.js";
import { groupScope } from "./grouping.js";
import { LayoutModeMenu } from "./LayoutModeMenu.js";
import { SpacingMenu } from "./SpacingMenu.js";
import type { SpacingAxis } from "./alignment.js";
import type { LayoutTarget } from "./layoutMode.js";

import {
  Background,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  ViewportPortal,
  useKeyPress,
  useStore,
  useStoreApi,
  useUpdateNodeInternals,
  type Node as RFNode,
  type Edge as RFEdge,
  SelectionMode,
  type NodeChange,
} from "@xyflow/react";
import type { DocPatchOp, Rect, ResolvedModel, Scene, Vec2 } from "@archflow/core";
import { Breadcrumb } from "./Breadcrumb.js";
import { NodeLabelEditor } from "./NodeLabelEditor.js";
import { MOVE_EASING, MOVE_MS, planLayoutAnimation, takeArmedPlacements, type AnimationPlan } from "./layoutAnimation.js";
import { directChildren, rovingTabIndex, type ContextId } from "./selectionContext.js";
import { nodeTypes } from "@archflow/react";
import { planCommit, sizeAsAbsent } from "./inspectorEdits.js";
import { childBoundsOf, clampSize, minSizeOf } from "./nodeSizeBounds.js";
import { setCursor, setZoom } from "../canvasReadout.js";
import { EdgeEditContext, studioEdgeTypes } from "./InteractiveEdge.js";
import { PALETTE_DND_MIME } from "./nodeCreation.js";
import { dropPreviewAt, dropTargetAt, insertionAt, isOutside, subtreeOf, type DropPreview, type InsertionLine } from "./insertionIndex.js";
import { ghostPath, planEdgeCreation, type ConnectMode } from "./edgeCreation.js";
import { dragTarget, passedThreshold, PORT_DOT, PORT_HIT, portPoints, wheelKindStep } from "./connectDrag.js";
import { isAutoParent, planReparent } from "./reparent.js";
import { gridStep } from "../settings.js";
import { GUIDE_THRESHOLD, guideSiblings, planResizeGuides, planSmartGuides, type GuidePlan } from "./smartGuides.js";
import { anchoredViewport, zoomFactor, zoomModeOf } from "./zoom.js";
import { effectiveTheme, getTheme, subscribeTheme } from "../theme.js";
import type { CanvasApiRef } from "../canvasApi.js";
import type { EditorSnapshot, EditorStore } from "../store/editorStore.js";

/** 노드/엣지 배타 선택 — App 의 단일 상태를 그대로 받는다. */
/** @deprecated 단일 선택 시절의 별칭 — 정본은 `SelectionTarget`(selectionVisibility.ts). */
export type CanvasSelection = SelectionTarget | null;

/** RF 가 드래그 핸들러에 넘기는 이벤트에서 우리가 보는 수식키만. */
type DragModifiers = { altKey?: boolean; metaKey?: boolean; ctrlKey?: boolean };

/**
 * **`Mod` 홀드 = "거들지 마라"** — 스냅 해제(§4.1) + 부모 고정(§1). R25 "Alt 키 재배정" 의 집행부다.
 *
 * ## 왜 `Alt` 가 아닌가
 *
 * §4.1 문장은 `Alt` 홀드를 스냅 해제로 적었고 부모 고정도 `Alt` 로 구현돼 있었다. 그런데 **R25 가
 * 이미 그 셋을 갈라 놨다** — `Alt+드래그 = 복제` · `Ctrl(드래그 중) = 스냅 해제` · reparent 억제는
 * 모디파이어 없이. `Alt` 를 계속 쓰면 복제를 구현하는 순간 같은 제스처에서 정면으로 부딪힌다.
 *
 * ## 왜 문자 그대로의 `Ctrl` 이 아니라 `Mod` 인가
 *
 * macOS 에서 **`Ctrl`+클릭은 우클릭**이라 드래그 시작이 컨텍스트 메뉴로 샌다. 이 리포의 단축키
 * 표기는 전부 `Mod`(⌘/Ctrl)이고(P5), 드래그 중 `Mod` 는 비어 있다 — RF 의 `selectionKeyCode`·
 * `multiSelectionKeyCode` 를 우리가 `null` 로 닫아 뒀고(아래 props) `zoomActivationKeyCode` 는
 * 설정하지 않아 미사용이다. 캔버스 선택도 `Mod` 를 안 본다(`shiftKey`·`altKey` 만 쓴다).
 *
 * ## 두 정책을 한 키에 묶은 이유
 *
 * 스냅 해제와 부모 고정은 **같은 말**이다 — "자동 보정 끄고 내가 둔 자리에 그대로 둬라". 키를 둘로
 * 나누면 사용자가 외울 규칙이 둘이 되고, 실제로 둘을 동시에 원하는 경우가 대부분이다.
 * (R25 는 부모 고정을 "드롭 후보 하이라이트 + Esc" 로 대체하려 했는데, 그러면 *다른 컨테이너 위를
 * 지나되 부모는 유지* 를 표현할 방법이 사라진다 — 이미 구현·테스트된 능력이다. 그 조항만 다듬었다.)
 *
 * `Alt` 는 드래그에서 비워 두고 복제(R25)에 예약한다. `Alt+클릭`(딥 셀렉트 §3.1)과
 * `Alt+더블클릭`(collapse 토글 R24)은 **제스처가 달라** 그대로 둔다.
 */
function noAssistFrom(evt: DragModifiers): boolean {
  return evt.metaKey === true || evt.ctrlKey === true;
}

/**
 * 카메라 이동 연출(§9.1 · #79). 여백은 최초 fitView 와 같은 값이라 `Shift+1` 이 **문서를 처음 연
 * 그 화면**으로 되돌린다 — 두 자리가 갈리면 같은 명령이 다른 결과를 낸다.
 */
/** 줌 한계 — RF props 와 휠 핸들러가 **같은 값**을 봐야 한다(다르면 한계 근처에서 화면이 튄다). */
export const ZOOM_MIN = 0.1;
export const ZOOM_MAX = 2;

/** 노드를 벗어난 뒤 포트 점을 남겨 두는 시간 — 점의 바깥 절반으로 건너갈 틈이다. */
const PORTS_LINGER_MS = 160;

/** 연결 거부 표시(§8.1). */
interface Reject {
  nodeId: string;
  message: string;
  seq: number;
  /** 드래그를 놓아 생긴 거부 — 세션이 이미 끝났으므로 혼자 남는다. */
  afterDrag?: boolean;
}

const CAMERA_PADDING = 0.15;
const CAMERA_MS = 240;

/**
 * 미니맵(200×150)을 그릴 최소 캔버스 폭. 200/560 ≈ 36% 로, 그 아래에서는 길잡이보다 가림막이 된다.
 * pane 폭은 RF 가 ResizeObserver 로 유지하는 값이라 DOM 을 다시 읽지 않는다.
 */
const MINIMAP_MIN_PANE = 560;

/**
 * `prefers-reduced-motion: reduce` 면 **즉시 이동**한다(duration 0). 카메라는 화면 전체가 움직이는
 * 연출이라 감소된 모션에서 가장 거슬리는 축이다 — #73 의 노드 애니메이션이 같은 신호를 이미 본다.
 * 매 호출 조회하는 이유는 사용자가 OS 설정을 세션 중에 바꿀 수 있어서다(값이 싸다).
 */
function cameraMs(): number {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ? 0
    : CAMERA_MS;
}

/**
 * RF 노드 DOM — 우리 ref 가 없어 `data-id` 로 찾는다(#78 이 `domAttributes` 로 tabIndex 를 주입할
 * 때와 같은 접근면). 노드 id 는 R3(`^[a-z][a-z0-9_-]{0,63}$`)이라 **그대로 CSS 식별자**여서
 * 이스케이프가 필요 없다 — 엣지는 다르다(파생 id 가 `a->b~0`, R26).
 */
function nodeEl(root: ParentNode, id: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`);
}

/**
 * 화면 좌표 아래의 노드 id. `pointer-events` 를 따르므로 **연결 도구의 클릭과 같은 판정**이다. 선이
 * 노드를 덮고 있어도 그 아래 노드를 찾되, 미니맵·컨트롤 같은 크롬 위는 캔버스가 아니다.
 */
function nodeIdAtPoint(at: Vec2): string | null {
  const hits = document.elementsFromPoint(at.x, at.y);
  if (hits[0]?.closest(".react-flow__panel") != null) return null;
  for (const el of hits) {
    const id = el.closest<HTMLElement>(".react-flow__node")?.dataset["id"];
    if (id !== undefined) return id;
  }
  return null;
}

/**
 * 변환 애니메이션을 DOM 에 적는다(§4.3 · #73) — **정책은 `layoutAnimation.ts` 가 갖는다**.
 *
 * 키프레임을 **절대 좌표로** 준다 — DOM 의 현재 transform 을 읽지 않으므로 RF 가 노드 스타일을 아직
 * 갱신하지 않았어도(자기 스토어를 한 번 더 거친다) 출발·도착이 정확하다.
 *
 * 위 `updateNodeInternals` effect 가 이 200ms 안에 두 번 돈다(즉시 + 120ms). 그것이 재는 크기는
 * 애니메이션 중간값이지만 **엣지 경로는 우리 라우터가 이미 계산해 둔 것**이라 화면에 영향이 없고,
 * 애니메이션이 끝나면 ResizeObserver 가 최종 크기로 정정한다. 인라인 스타일을 RF 가 다시 써도
 * 애니메이션이 이긴다(애니메이션 출처가 인라인보다 우선한다).
 */
function runLayoutAnimation(root: HTMLElement, plan: AnimationPlan): void {
  const timing: KeyframeAnimationOptions = { duration: MOVE_MS, easing: MOVE_EASING };
  for (const m of plan.moves) {
    const el = nodeEl(root, m.id);
    if (el === null) continue;
    if (m.moved) {
      el.animate(
        [{ transform: `translate(${m.from.x}px, ${m.from.y}px)` }, { transform: `translate(${m.to.x}px, ${m.to.y}px)` }],
        timing,
      );
    }
    // 컨테이너 박스는 자리가 아니라 크기로 변한다(실측: `aws-prod` 1036x776 → 1640x400).
    if (m.resized) {
      el.animate(
        [
          { width: `${m.from.w}px`, height: `${m.from.h}px` },
          { width: `${m.to.w}px`, height: `${m.to.h}px` },
        ],
        timing,
      );
    }
  }
  // 어긋난 선은 투명에서 밝아지게 한다 — `ease-in` 이라 노드가 거의 도착할 때까지 흐리다.
  for (const id of plan.fadeEdgeIds) {
    const el = root.querySelector<SVGGElement>(`.react-flow__edge[data-id="${CSS.escape(id)}"]`);
    el?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE_MS, easing: "ease-in" });
  }
}

interface CanvasProps {
  store: EditorStore;
  snapshot: EditorSnapshot;
  /** **가드를 통과한** 선택(App 이 `pruneSelection` 으로 한 번만 계산한다). */
  selection: readonly SelectionTarget[];
  /**
   * `additive` = Shift 클릭(토글, §3.1). 빈 캔버스 클릭은 `null`.
   *
   * **`next` 는 "히트한 것" 이고 최종 대상이 아니다** — §3.1 의 클릭 규칙(컨텍스트의 직계 자식까지
   * 끌어올림)은 App 이 `resolveClick` 으로 푼다. `deep` = `Alt+클릭`(R42)이면 그 규칙을 건너뛴다.
   */
  onSelect(next: SelectionTarget | null, additive?: boolean, deep?: boolean): void;
  /** 러버밴드 결과 — 노드 id 목록으로 **교체**한다(§3.1 "빈 캔버스 드래그"). */
  onSelectMany(ids: readonly string[]): void;
  /** 정렬 툴바(§4.2) — 정책은 `planAlign` 이 갖고 App 이 적용한다. */
  onAlign(op: AlignOp): void;
  /** 그룹으로 묶기(§4.2 · #59). */
  onGroup(): void;
  /** 배치 변환(§4.3 · #63) — 다중선택은 묶은 뒤 mode 를 얹는다. */
  onPickLayoutMode(target: LayoutTarget): void;
  /** 간격 균등(§4.2 · #62) — 분산이 축퇴하는 그룹의 구제책이다. */
  onEvenSpacing(axis: SpacingAxis, gap: number): void;
  /**
   * 팔레트에서 끌어온 항목이 놓였다 — `key` 는 `PaletteItem.key`, `at` 은 **flow(월드) 좌표**다.
   * 화면 좌표 → flow 좌표 변환은 `useReactFlow` 가 필요해 provider 안(여기)에서만 가능하다.
   */
  onPaletteDrop(key: string, at: Vec2): void;
  /**
   * 캔버스 명령 통로를 여기에 꽂아 둔다 — provider 밖(팔레트·아웃라인·상태바)은 RF 를 직접 만질 수
   * 없다. 팔레트 클릭 생성이 "뷰포트 중앙"(§1.3)을, 아웃라인 과녁·엣지 목록이 카메라 이동을 쓴다.
   */
  canvasApiRef: CanvasApiRef;
  /** 선택 컨텍스트(§3.3 · #61) — `null` = 루트. 브레드크럼·진입 제스처가 쓴다. */
  contextId: ContextId;
  /** 더블클릭 진입(§3.3 · R24) — 거부 판정·배너는 App 이 한다. */
  onEnterContext(nodeId: string): void;
  /** 브레드크럼 세그먼트 클릭 = 그 스코프로 복귀(§1.4). */
  onJumpContext(next: ContextId): void;
  /** 경유점 커밋(§8.3 · #65) — 필요하면 엔드포인트 좌표를 함께 고정한다. 정책은 App 이 갖는다. */
  onCommitWaypoints(edgeId: string, waypoints: readonly Vec2[] | undefined): void;
  /**
   * 위치 제스처 커밋(#81) — 정책(bake 포함)·배너는 App 이 갖고 여기는 **기하만** 준다.
   * `false` 를 돌려주면 커밋이 없었다는 뜻이라 미리보기를 되돌린다.
   */
  onCommitMove(nodeId: string, absolute: Vec2): Promise<boolean>;
  onCommitReparent(nodeId: string, parentId: string | null, index: number | undefined, anchor: Vec2): Promise<boolean>;
  onCommitResize(nodeId: string, size: { w: number; h: number } | null, origin: Vec2 | null): Promise<boolean>;
  /** 드래그 도중 문서가 갈아치워져 커밋을 버렸다 — 사용자에게 알릴 거리다. */
  onStaleDrag(): void;
  /** `Alt+드래그` 복제(R25) — 원본은 제자리, 드롭 지점에 사본. 정책·배너는 App 이 갖는다. */
  onDuplicateDrag(nodeId: string, at: Vec2, parentId: string | null): void;
  /** 라벨 제자리 편집 중인 노드(§3.1 · #66) — `null` = 편집 안 함. */
  editingLabelId: string | null;
  /** 리프 더블클릭 = 라벨 편집 진입(§3.1). 자격 판정·배너는 App 이 한다. */
  onBeginLabelEdit(nodeId: string): void;
  onCommitLabel(nodeId: string, next: string): void;
  onCancelLabel(): void;
  /** 연결 도구(§8.1) — `null` = 꺼짐. 모드 상태는 팔레트 버튼과 공유하므로 App 이 갖는다. */
  connect: ConnectMode | null;
  /** 소스 지정/해제. 생성 성공·빈 공간 클릭·Esc 는 `null` 로 되돌린다(연속 배선). */
  onConnectSource(nodeId: string | null): void;
  /** 포트 점 드래그(§8.1 · #49) — 문턱을 넘은 순간 세션을 열고, 놓거나 취소되면 닫는다. */
  onConnectDragStart(nodeId: string): void;
  onConnectDragEnd(): void;
  /** 드래그 중 휠 = kind 순환(§8.1). */
  onCycleKind(dir: 1 | -1): void;
}

function CanvasInner({ store, snapshot, selection, onSelect, onSelectMany, onAlign, onGroup, onPickLayoutMode, onEvenSpacing, onPaletteDrop, canvasApiRef, connect, onConnectSource, onConnectDragStart, onConnectDragEnd, onCycleKind, contextId, onEnterContext, onJumpContext, onCommitMove, onCommitReparent, onCommitResize, onStaleDrag, onDuplicateDrag, editingLabelId, onBeginLabelEdit, onCommitLabel, onCancelLabel }: CanvasProps) {
  const rf = useReactFlow();
  // 앱 테마를 RF 에 넘긴다. `system` 은 풀어서 준다 — RF 의 `colorMode` 도 system 을 받지만
  // 우리 쪽 해석과 갈리면 크롬과 RF 크롬이 서로 다른 테마가 될 수 있다.
  useSyncExternalStore(subscribeTheme, getTheme);
  const colorMode = effectiveTheme();
  const flowStore = useStoreApi();
  // pane 폭 — 미니맵 접기 판정(아래 `MINIMAP_MIN_PANE`). RF 가 유지하는 값이라 리렌더가 정확히 필요한 때만 온다.
  const paneWidth = useStore((st) => st.width);
  /**
   * 연결 도구의 파생 값(§8.1) — **선언이 위에 있어야 한다**. 아래 `nodes` useMemo 가 렌더 중에
   * 콜백을 실행하므로 그 뒤에 선언하면 TDZ 로 터진다. 나머지 연결 상태·핸들러는 아래 묶음에 있다.
   */
  const pendingSource = connect?.source ?? null;
  const connectOff = connect === null;
  const connectDragging = connect?.drag === true;
  /** 네이티브 리스너(휠·window 포인터)가 읽는 최신 값 — 드래그 도중 `Tab`·파일 감시가 바꾼다. */
  const live = useRef({ connect, onCycleKind });
  live.current = { connect, onCycleKind };
  const wheelAcc = useRef(0);
  /**
   * **Space = 임시 팬(핸드 툴), 어디서나.** RF 의 `panActivationKeyCode`(기본 Space)는 *빈 캔버스*
   * 드래그만 팬으로 바꾸고 **노드 위 드래그는 그대로 그 노드를 잡는다** — 노드별 `useDrag`(d3-drag)
   * 가 `nodesDraggable` 만 보고 space 상태를 아예 모르기 때문이다(RF 소스 실측, `NodeWrapper` 의
   * `disabled: node.hidden || !isDraggable`). 그래서 `nodesDraggable` 자체를 space 로 꺼서 그
   * 경로를 차단한다 — 노드의 d3-drag 가 아예 안 붙으면 mousedown 이 pane 의 팬 로직으로 그대로
   * 넘어간다(RF 는 space 가 눌리면 `panOnDrag` 를 내부적으로 `true` 로 승격해 좌클릭도 팬 대상에
   * 넣는다). 클릭 판정도 함께 죽인다 — `nodesDraggable=false` 여도 `onClick` 은 살아 있어(RF 가
   * `hasPointerEvents` 를 `onClick` 존재만으로 켠다) space+클릭이 그대로 선택으로 샐 수 있다.
   */
  const spacePressed = useKeyPress("Space");
  /**
   * **Shift+드래그 = 러버밴드**(§3.1 갱신 — 기본 드래그는 아래서 팬으로 바꾼다). RF 의
   * `selectionOnDrag` prop 은 `eventTargetIsContainer`(진짜 빈 캔버스 클릭)에서만 반응하므로
   * (RF 소스 `Pane.onPointerDownCapture` 실측) 이 값을 Shift 상태로 게이팅해도 노드 위 클릭·드래그
   * 는 전혀 안 건드린다 — `selectionKeyCode="Shift"` 를 썼다면 노드 위 Shift+클릭까지 가로채
   * 기존 Shift+클릭 토글(§3.1, `onNodeClick`)이 죽었을 것이다.
   */
  const shiftPressed = useKeyPress("Shift");
  /**
   * provider 안에서만 가능한 변환을 밖(App)에 넘긴다 — 팔레트 클릭 생성이 쓴다(§1.3).
   *
   * effect 에서 **한 번만** 등록한다. 처음엔 렌더 본문에서 대입했는데, 이 컴포넌트는 미리보기
   * 프레임마다 리렌더되므로(드래그 중 60회/초) 최대 한 번만 변하는 값을 매 프레임 재구성했다.
   * DOM 도 안 읽는다 — RF 가 ResizeObserver 로 `width/height/transform` 을 스토어에 유지하므로
   * `getBoundingClientRect()` + `screenToFlowPosition` 의 강제 레이아웃 읽기 왕복이 필요 없다.
   */
  useEffect(() => {
    canvasApiRef.current = {
      viewportCenter: () => {
        const { domNode, transform, width, height } = flowStore.getState();
        if (domNode === null) return null;
        const [tx, ty, zoom] = transform;
        return { x: (width / 2 - tx) / zoom, y: (height / 2 - ty) / zoom };
      },
      focusRect: (rect, mode = "pan") =>
        mode === "zoom"
          ? // 폭·높이 0(점 하나로 접힌 엣지)이면 RF 가 배율을 무한대로 몰아 `maxZoom` 에 붙는다.
            // 최소 크기를 줘서 "그 지점 주변" 이 되게 한다.
            rf.fitBounds(
              { x: rect.x, y: rect.y, width: Math.max(rect.w, 1), height: Math.max(rect.h, 1) },
              { padding: CAMERA_PADDING, duration: cameraMs() },
            )
          : // 줌을 유지하고 **팬만** 한다 — fit 으로 배율까지 바꾸면 아웃라인 행을 훑을 때마다 튄다.
            rf.setCenter(rect.x + rect.w / 2, rect.y + rect.h / 2, { zoom: rf.getZoom(), duration: cameraMs() }),
      fitAll: () => rf.fitView({ padding: CAMERA_PADDING, duration: cameraMs() }),
      resetZoom: () => rf.zoomTo(1, { duration: cameraMs() }),
    };
    return () => {
      canvasApiRef.current = null;
    };
  }, [flowStore, rf, canvasApiRef]);
  /**
   * 휠 줌 집행부. 정책은 [[zoom]] 이 갖는다.
   *
   * **네이티브 리스너**여야 한다 — React 의 `onWheel` 은 passive 로 붙을 수 있어 `preventDefault`
   * 가 안 먹는다(그러면 페이지가 함께 스크롤된다). `{ passive: false }` 를 명시한다.
   *
   * 컨테이너는 RF 스토어의 `domNode` 를 쓴다 — 우리가 ref 를 따로 달면 RF 가 보는 것과 다른 요소가
   * 될 수 있다(팬·줌은 그 노드의 d3-zoom 이 처리한다).
   */
  useEffect(() => {
    const dom = flowStore.getState().domNode;
    if (dom === null) return;
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      // 포트 점 드래그 중의 휠은 줌이 아니라 kind 순환이다(§8.1).
      if (live.current.connect?.drag === true) {
        const r = wheelKindStep(wheelAcc.current, e.deltaY);
        wheelAcc.current = r.acc;
        if (r.step !== 0) live.current.onCycleKind(r.step);
        return;
      }
      const rect = dom.getBoundingClientRect();
      const next = anchoredViewport(
        rf.getViewport(),
        zoomFactor(e.deltaY, zoomModeOf(e)),
        { x: e.clientX - rect.left, y: e.clientY - rect.top },
        ZOOM_MIN,
        ZOOM_MAX,
      );
      rf.setViewport(next);
    };
    dom.addEventListener("wheel", onWheel, { passive: false });
    return () => dom.removeEventListener("wheel", onWheel);
  }, [flowStore, rf]);

  const updateNodeInternals = useUpdateNodeInternals();
  const didFitOnce = useRef(false);

  // fitView on load — 최초로 노드가 채워지는 시점 1회.
  useEffect(() => {
    if (!didFitOnce.current && snapshot.rf && snapshot.rf.nodes.length > 0) {
      didFitOnce.current = true;
      requestAnimationFrame(() => {
        rf.fitView({ padding: CAMERA_PADDING, duration: 0 });
        // 상태바 줌 표시 시드 — onMove 는 사용자 조작에만 의존할 수 있어 초기값을 직접 넣는다.
        setZoom(rf.getZoom());
      });
    }
  }, [snapshot.rf, rf]);

  // Scene 이 바뀔 때 노드 내부(핸들 bounds)를 강제 재측정한다. RF 는 기본적으로 ResizeObserver
  // 로 측정하는데, 백그라운드/헤드리스(document.hidden) 탭에선 RO 가 스로틀돼 엣지가 마운트되지
  // 않는다. updateNodeInternals 는 getBoundingClientRect 로 즉시 측정하므로 가시성과 무관하게
  // 엣지가 렌더된다. 포그라운드에선 멱등(무해).
  useEffect(() => {
    if (!snapshot.rf || snapshot.rf.nodes.length === 0) return;
    const ids = snapshot.rf.nodes.map((n) => n.id);
    updateNodeInternals(ids);
    const t = setTimeout(() => updateNodeInternals(ids), 120);
    return () => clearTimeout(t);
  }, [snapshot.rf, updateNodeInternals]);

  /**
   * 배치 변환 애니메이션(§4.3 · #73) — **무장돼 있을 때만** 돈다(진입점이 변환 직전에 무장한다).
   *
   * `useLayoutEffect` 다: DOM 갱신 직후·페인트 전에 애니메이션을 얹어야 새 자리가 한 프레임도
   * 새어 나가지 않는다. 무장이 없으면 슬롯 하나 읽고 끝나므로 드래그 미리보기 프레임에서도 싸다.
   */
  useLayoutEffect(() => {
    const before = takeArmedPlacements();
    if (before === null) return;
    const root = flowStore.getState().domNode;
    if (root === null) return;
    const plan = planLayoutAnimation({
      before,
      after: snapshot.scene,
      // `App` 의 좁은 화면 감지와 같은 방어 — 구형·비브라우저 환경에는 `matchMedia` 가 없다.
      reducedMotion:
        typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    });
    if (plan.moves.length === 0) return;
    runLayoutAnimation(root, plan);
  }, [snapshot, flowStore]);

  // 드래그 미리보기는 rAF 로 스로틀 — pointermove(고주사율에서 120Hz+)마다가 아니라
  // 프레임당 1회만 compile+route 를 돌린다. 마지막 예약 프레임이 dragStop 커밋 뒤에
  // 실행되어 확정 상태를 덮어쓰지 않도록 dragStop/언마운트에서 취소한다.
  const dragRaf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(dragRaf.current), []);

  /**
   * 자동배치 부모의 자식은 **순서 변경 모드**다(03-ux §3.4). `null` = 좌표 드래그.
   *
   * 드래그 중 형제를 밀지 않는다 — `previewNodeDrag` 이 캐시된 layout rect 를 델타 이동만 하므로
   * 형제는 제자리에 있고 끌던 노드만 커서를 따라간다. §132 가 금지하는 라이브 reflow 가 구조적으로
   * 일어나지 않는다(그래서 인덱스 판정이 자기 reflow 에 영향받아 진동하는 S6-B 도 없다).
   */
  const [dragHint, setDragHint] = useState<{
    line: InsertionLine | null;
    /** 드롭 후보 컨테이너 — §1 "커서 아래 드롭 후보 컨테이너를 실시간 하이라이트". */
    targetId: string | null;
    /** 탈출 예고(§3.4 "원래 컨테이너가 빨간 점선") — 부모가 바뀔 때의 **현재** 부모. */
    escapingFrom: string | null;
  } | null>(null);
  /** 스마트 가이드 한 프레임(§4.1) — `dragHint` 와 같은 수명이다(드래그 시작~종료). */
  const [guides, setGuides] = useState<GuidePlan | null>(null);

  /** `isAutoParent` 를 모델과 함께 묶어 둔다 — 같은 술어가 `planReparent` 안에서도 쓰인다. */
  const isAuto = (parentId: string | null): parentId is string => isAutoParent(snapshot.model, parentId);

  /** 이 노드가 auto 부모의 자식인가 — 그러면 좌표가 아니라 순서가 문서에 기록된다. */
  function reorderParentOf(nodeId: string): string | null {
    const parentId = snapshot.model?.nodes.get(nodeId)?.parentId ?? null;
    return isAuto(parentId) ? parentId : null;
  }

  /** 끌던 노드의 중심(flow 절대) — §1 이 드롭 판정 기준으로 중심점을 규정한다. */
  function centerOf(nodeId: string, at: Vec2): Vec2 {
    const r = snapshot.scene?.nodes.find((n) => n.id === nodeId)?.rect;
    return { x: at.x + (r?.w ?? 0) / 2, y: at.y + (r?.h ?? 0) / 2 };
  }

  /**
   * 드래그 시작 시점의 확정 rect — 무변경으로 끝났을 때 미리보기를 되돌리는 데 쓴다.
   *
   * `docHash` 도 함께 잡는다(#81). 드래그가 수 초 걸리는 동안 파일 감시(700ms 폴링)나 소스 패널
   * debounce 커밋이 문서를 갈아치울 수 있고, 그러면 우리가 들고 있는 기하는 **구세대**다. 옛날에는
   * 어긋나는 값이 좌표 하나였지만 bake 는 형제 N개를 그 낡은 rect 로 굳힌다 — 커밋 전에 대조한다.
   */
  const dragOrigin = useRef<{ id: string; at: Vec2; docHash: string | null } | null>(null);
  /** 지난 프레임에 형제에게 붙어 있던 값 — 경계에서 떨리지 않게 다음 프레임이 이어받는다. */
  const snapHeld = useRef<GuidePlan["held"] | null>(null);

  function handleNodeDragStart(_evt: unknown, node: RFNode): void {
    snapHeld.current = null;
    const r = snapshot.scene?.nodes.find((n) => n.id === node.id)?.rect;
    dragOrigin.current = r
      ? { id: node.id, at: { x: r.x, y: r.y }, docHash: store.getState().model?.docHash ?? null }
      : null;
  }

  /** 드래그를 시작할 때 보던 문서가 아직 그대로인가 — 아니면 커밋을 버린다(위 주석). */
  function documentUnchanged(nodeId: string): boolean {
    const o = dragOrigin.current;
    if (o === null || o.id !== nodeId) return true; // 표식이 없으면 판단할 근거가 없다 — 통과시킨다
    return o.docHash === (store.getState().model?.docHash ?? null);
  }

  /** 미리보기를 드래그 시작 자리로 되돌린다 — 커밋이 없거나 버려졌을 때. */
  function revertPreview(nodeId: string): void {
    const o = dragOrigin.current;
    if (o?.id === nodeId) store.previewNodeDrag(nodeId, o.at);
  }

  /**
   * 스마트 가이드 한 번 계산(§4.1 · 순수 계층은 [[smartGuides]]).
   *
   * **드래그 프레임과 커밋이 이 함수를 함께 쓴다.** 프레임에서만 스냅하고 커밋이 RF 의 원본
   * `node.position` 을 쓰면 화면에 붙은 자리와 파일에 적히는 자리가 달라진다. 지난 프레임에 붙어 있던
   * 값(`snapHeld`)도 커밋까지 이어진다 — 안 그러면 붙어 보이던 노드가 놓는 순간 떨어진다.
   *
   * **격자만 예외로 `dropping` 일 때 붙는다.** 끄는 동안 칸마다 튀면 화면이 떨려 보인다([[smartGuides]]).
   *
   * **`noAssist` 는 `Mod` 홀드다**(R25 재배정). 이 인자는 키가 아니라 *정책*을 받는다 — 스냅 해제와
   * 부모 고정을 한 뜻("앱이 거들지 않는다")으로 묶은 것이 그 재배정의 핵심이고, 키 이름을 여기까지
   * 내려보내면 다음에 키가 또 바뀔 때 정책 코드가 따라 흔들린다.
   *
   * **부모를 옮기는 중이면 형제와 맞추지 않는다.** 옛 부모의 형제로 그린 선은 거짓 안내다. 격자는
   * 그대로 켜 둔다 — 새 부모의 content-box 가 원점이라 옮겨 간 자리에서도 값이 간격의 배수로 적힌다.
   *
   * `target` 은 호출자가 스냅 **전** 좌표로 먼저 정해서 넘긴다. 스냅이 center 를 밀어 **드롭 대상
   * 자체를 바꾸면** 안 된다.
   */
  function guidesFor(nodeId: string, at: Vec2, noAssist: boolean, target: string | null, dropping = false): GuidePlan {
    const r = snapshot.scene?.nodes.find((n) => n.id === nodeId)?.rect;
    const moving = { x: at.x, y: at.y, w: r?.w ?? 0, h: r?.h ?? 0 };
    // auto 부모(row/column/grid)는 좌표를 무시하므로 가이드가 거짓 약속이 된다 — 순서로 옮긴다(§3.4).
    if (r === undefined || isAuto(target)) return { at: { x: at.x, y: at.y }, guides: [], spacings: [] };
    const staying = target === (snapshot.model?.nodes.get(nodeId)?.parentId ?? null);
    // 부모 content-box 의 절대 원점 — 변환을 여기서 다시 계산하지 않고 스토어의 역변환에 (0,0)을 넣어 얻는다.
    const zero = store.toRelativePositionIn(target, { x: 0, y: 0 });
    const from = dragOrigin.current;
    return planSmartGuides({
      moving,
      siblings: staying
        ? guideSiblings(snapshot.model, snapshot.scene, nodeId, subtreeOf(snapshot.model, nodeId))
        : [],
      held: staying ? snapHeld.current : null,
      ...(dropping
        ? {
            grid: {
              step: gridStep(),
              origin: { x: 0 - zero.x, y: 0 - zero.y },
              ...(staying && from?.id === nodeId ? { start: from.at } : {}),
            },
          }
        : {}),
      // threshold 는 **화면** px 다 — flow 로 고정하면 줌 37% 에서 사람 손으로 못 맞춘다.
      threshold: GUIDE_THRESHOLD / Math.max(flowStore.getState().transform[2], 0.01),
      disabled: noAssist,
    });
  }

  function handleNodeDrag(evt: DragModifiers, node: RFNode): void {
    const pos = { x: node.position.x, y: node.position.y };
    const noAssist = noAssistFrom(evt);
    cancelAnimationFrame(dragRaf.current);
    dragRaf.current = requestAnimationFrame(() => {
      // **드롭 대상은 스냅 전 좌표로 정한다** — 스냅이 center 를 밀어 대상을 바꾸면 안 된다.
      const cur = snapshot.model?.nodes.get(node.id)?.parentId ?? null;
      const target = dropTargetAt({
        model: snapshot.model,
        scene: snapshot.scene,
        nodeId: node.id,
        center: centerOf(node.id, pos),
        lockParent: noAssist,
      });
      const g = guidesFor(node.id, pos, noAssist, target);
      snapHeld.current = g.held ?? null;
      setGuides(g.guides.length > 0 || g.spacings.length > 0 ? g : null);
      store.previewNodeDrag(node.id, g.at);
      const center = centerOf(node.id, g.at);
      // auto 부모로 들어가는(또는 머무는) 경우에만 삽입선을 그린다. `exclude` 는 **같은 부모에
      // 머물 때만** 의미가 있다 — 다른 부모로 가면 그 부모의 형제 목록에 자기가 없다.
      const line = isAuto(target)
        ? (insertionAt({
            model: snapshot.model,
            scene: snapshot.scene,
            parentId: target,
            point: center,
            ...(target === cur ? { exclude: node.id } : {}),
          })?.line ?? null)
        : null;
      setDragHint({ line, targetId: target, escapingFrom: target === cur ? null : cur });
    });
  }

  function handleNodeDragStop(evt: DragModifiers, node: RFNode): void {
    cancelAnimationFrame(dragRaf.current);
    setDragHint(null);
    setGuides(null);
    const raw = { x: node.position.x, y: node.position.y };
    const cur = snapshot.model?.nodes.get(node.id)?.parentId ?? null;
    // 프레임과 **같은 순서**다: 드롭 대상을 스냅 전 좌표로 정하고 그다음에 스냅한다.
    const target = dropTargetAt({
      model: snapshot.model,
      scene: snapshot.scene,
      nodeId: node.id,
      center: centerOf(node.id, raw),
      lockParent: noAssistFrom(evt),
    });
    // **커밋도 스냅을 통과한다** — 프레임에서만 붙이면 화면에 붙은 자리와 파일에 적히는 자리가 다르다.
    const at = guidesFor(node.id, raw, noAssistFrom(evt), target, true).at;
    const center = centerOf(node.id, at);

    // 드래그하는 동안 문서가 갈아치워졌으면 커밋하지 않는다(#81) — 우리가 들고 있는 기하가
    // 구세대라, 그대로 bake 하면 형제 N개를 **낡은 자리**로 굳힌다.
    if (!documentUnchanged(node.id)) {
      revertPreview(node.id);
      onStaleDrag();
      return;
    }

    /**
     * **`Alt+드래그` = 복제**(R25). 원본은 제자리로 돌리고 **드롭 지점에 사본**을 만든다.
     *
     * draw.io·Figma 는 드래그 **중에** 사본이 커서를 따라오고 원본이 남아 있다. 우리는 드롭
     * 시점에 갈라서 결과만 같게 만든다 — 드래그 중 미리보기는 원본이 따라온다(끝 상태는 동일하다).
     * 시작 시점에 사본을 만들면 RF 가 잡고 있는 드래그 대상을 새 노드로 갈아 끼워야 해서 배선이
     * 훨씬 복잡해진다.
     */
    if (evt.altKey === true) {
      revertPreview(node.id);
      onDuplicateDrag(node.id, at, target);
      return;
    }

    // ── 부모 유지 ────────────────────────────────────────────────────
    if (target === cur) {
      // **자동배치 부모에는 좌표를 쓰지 않는다**(#42). 리사이즈 커밋에는 이 검사가 있었는데 드래그
      // 커밋에는 없어서, row 자식을 끌면 무시될 `position` 이 파일에 남고 다음 컴파일에 튕겨
      // 되돌아왔다 — S6-A "고무줄 노드". 옳은 처리는 **순서로 옮기는 것**이다(§3.4).
      if (isAuto(cur)) {
        const r = insertionAt({ model: snapshot.model, scene: snapshot.scene, parentId: cur, point: center, exclude: node.id });
        const current = snapshot.model?.nodes.get(cur)?.childIds.indexOf(node.id) ?? -1;
        // 제자리면 op 를 내지 않는다 — 미리보기만 되돌려 undo 스택을 더럽히지 않는다.
        if (r === null || r.index === current) {
          revertPreview(node.id);
          return;
        }
        void store.dispatch({ op: "node.move", id: node.id, parentId: cur, index: r.index });
        return;
      }
      // 스냅이 제자리로 돌려놓았으면 이동이 아니다. 커밋하면 좌표 없던 노드가 화면 변화 없이 고정된다.
      const from = dragOrigin.current;
      if (from?.id === node.id && Math.round(from.at.x) === at.x && Math.round(from.at.y) === at.y) {
        revertPreview(node.id);
        return;
      }
      store.previewNodeDrag(node.id, at); // 격자로 자리 잡는 것을 커밋(재배치)이 끝나기 전에 보여 준다
      // free 부모: 정책·배너는 App 이 갖는다(`onCommitWaypoints` 와 같은 모양). 커밋이 없거나
      // 실패하면 미리보기를 되돌려야 하므로 결과를 받는다.
      void onCommitMove(node.id, at).then((applied) => {
        if (!applied) revertPreview(node.id);
      });
      return;
    }

    // ── reparent (02-boxmodel §1 · §40) ─────────────────────────────
    // 정책은 `planReparent` 가 소유한다 — 아웃라인 행 DnD(§1.3 탭B)가 **좌표 없이** 같은 결정을
    // 내려야 하는 두 번째 소비자로 생겼고, 여기 인라인으로 두면 정책이 두 벌이 된다.
    // 이 경로가 주는 것은 기하 두 가지뿐이다: auto 부모의 삽입 인덱스와, 보존할 좌표(= 마우스가
    // 놓인 자리). 아웃라인은 같은 자리에 행 순서와 현재 rect 원점을 넣는다.
    const index = isAuto(target)
      ? (insertionAt({ model: snapshot.model, scene: snapshot.scene, parentId: target, point: center })?.index ?? undefined)
      : undefined;
    void onCommitReparent(node.id, target, index, at).then((applied) => {
      // 거부(사이클·정의역)는 기하 경로에서 도달 불가다 — `containerAt` 이 자기 서브트리를 후보에서
      // 빼고 인덱스는 카운팅 산물이다. 그래도 조용히 삼키지 않고 미리보기를 되돌린다.
      if (!applied) revertPreview(node.id);
    });
  }

  // ── 상태바 읽기값 (§1.6) ────────────────────────────────────────
  // 커서 좌표·줌은 RF 내부에만 있어서 provider 밖(상태바)에서 못 읽는다. 전용 초소형 스토어로
  // 흘려보내 **상태바만** 리렌더되게 한다([[canvasReadout]]) — App state 에 올리면 마우스를
  // 움직일 때마다 캔버스가 같이 리렌더된다. 좌표 변환은 rAF 당 1회만.
  const cursorRaf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(cursorRaf.current), []);
  useEffect(() => () => setCursor(null), []); // 언마운트 시 낡은 좌표를 남기지 않는다

  function handlePaneMouseMove(evt: ReactMouseEvent): void {
    const { clientX, clientY } = evt;
    cancelAnimationFrame(cursorRaf.current);
    cursorRaf.current = requestAnimationFrame(() => {
      const flow = rf.screenToFlowPosition({ x: clientX, y: clientY });
      setCursor(flow);
      // 고스트도 같은 변환을 쓴다 — 연결 도구가 켜져 있을 때만(§8.1).
      if (pendingSource !== null) setGhost(flow);
    });
  }

  // ── 리사이즈 (§3.2) ─────────────────────────────────────────────
  // RF 의 NodeResizer 는 결과를 onNodesChange 의 dimensions/position 변경으로 흘려보낸다
  // (`resizing: true` = 드래그 중, `false` = 종료). 그래서 노드 컴포넌트는 스토어를 모르고
  // 여기가 유일한 배선 지점이다 — 드래그를 onNodeDrag/onNodeDragStop 로 받는 것과 같은 구조.
  const resizeRaf = useRef(0);
  /** 러버밴드가 도는 동안 누적하는 선택 — `null` 이면 밴드 중이 아니다. */
  const banding = useRef<Set<string> | null>(null);
  /**
   * 이 드래그에서 실제로 크기가 움직였는지 + 마지막 미리보기 rect(스냅 후) + 시작 rect.
   *
   * `start` 를 따로 들고 있는 이유: 미리보기가 `snapshot.scene` 을 갈아끼우므로 프레임 도중의 scene
   * rect 는 이미 "지금" 값이다. 어느 변이 움직이는지(#86 스냅), 원점이 바뀌었는지(커밋), 취소 시
   * 어디로 돌릴지는 전부 **출발점**과 비교해야 한다.
   */
  const resizing = useRef<{
    id: string;
    rect: Rect;
    start: Rect;
    moved: boolean;
    /** 스냅 전의 rect 와 붙어 있던 값 — 놓을 때 격자까지 얹어 다시 계산한다. */
    raw: Rect;
    held: ReturnType<typeof planResizeGuides>["held"];
  } | null>(null);
  useEffect(() => () => cancelAnimationFrame(resizeRaf.current), []);

  /**
   * **리사이즈 중 `Mod` 홀드 = 스냅 끄기**(드래그의 `noAssistFrom` 과 같은 규칙).
   *
   * 드래그는 핸들러가 이벤트를 받지만, 리사이즈는 RF 가 `onNodesChange` 의 dimensions 변경으로만
   * 알려 줘서 수정 키를 알 길이 없다. 그래서 포인터·키 이벤트에서 마지막 상태를 받아 둔다 — 핸들을
   * 잡은 채 키를 눌렀다 떼도 다음 프레임에 반영된다.
   */
  const modHeld = useRef(false);
  useEffect(() => {
    const track = (e: PointerEvent | KeyboardEvent): void => {
      modHeld.current = noAssistFrom(e);
    };
    window.addEventListener("pointermove", track, true);
    window.addEventListener("keydown", track, true);
    window.addEventListener("keyup", track, true);
    return () => {
      window.removeEventListener("pointermove", track, true);
      window.removeEventListener("keydown", track, true);
      window.removeEventListener("keyup", track, true);
    };
  }, []);

  /**
   * 리사이즈 한 프레임의 같은 폭·높이 스냅(§3.2 · #86). **프레임과 커밋이 함께 쓴다** — 미리보기에
   * 스냅된 rect 를 넘기고 그 rect 를 그대로 `resizing.current` 에 담아 커밋하므로, 화면에 붙은 크기와
   * 파일에 적히는 크기가 같다.
   *
   * auto 부모(row/column/grid) 안에서도 켠다: 그 부모가 무시하는 것은 **좌표**지 크기가 아니다
   * (`size` 는 그대로 존중된다). 드래그 가이드를 auto 부모에서 끄는 이유가 여기엔 해당하지 않는다.
   */
  function resizeGuidesFor(nodeId: string, rect: Rect, start: Rect, dropping = false) {
    const sceneNode = snapshot.scene?.nodes.find((n) => n.id === nodeId);
    const min = sceneNode ? minSizeOf(childBoundsOf(snapshot.scene?.nodes, nodeId, sceneNode)) : undefined;
    return planResizeGuides({
      rect,
      start,
      siblings: guideSiblings(snapshot.model, snapshot.scene, nodeId, subtreeOf(snapshot.model, nodeId)),
      threshold: GUIDE_THRESHOLD / Math.max(flowStore.getState().transform[2], 0.01),
      disabled: modHeld.current,
      held: resizing.current?.id === nodeId ? (resizing.current.held ?? null) : null,
      ...(dropping ? { step: gridStep() } : {}),
      ...(min ? { min } : {}),
    });
  }

  function handleNodesChange(changes: NodeChange<RFNode>[]): void {
    /**
     * **러버밴드 결과를 앱 선택으로 흡수한다**(§3.1 "빈 캔버스 드래그").
     *
     * RF 는 밴드가 끝나면 `type:"select"` 변경 묶음을 한 번에 준다. 우리는 `selected` 를 스토어
     * 상태에서 주입하므로 그 변경을 **여기서 받아 앱 집합으로 옮겨야** 한다 — 안 그러면 RF 내부
     * 장부만 바뀌어 링이 잠깐 떴다가 다음 렌더에 사라진다.
     *
     * 밴드 시작 시 RF 가 `resetSelectedElements()` 를 부르므로 이 묶음은 **결과 전체**다(증분이
     * 아니다). 그래서 교체로 쓴다(`selectMany`, App.tsx) — Shift 는 이제 밴드**자체의 트리거**라
     * (아래 `selectionOnDrag`) 기존 선택에 더하는 별도 의미로 쓸 여분이 없다.
     */
    /**
     * **러버밴드가 도는 동안에만** `select` 변경을 모은다(§3.1 "빈 캔버스 드래그").
     *
     * 두 가지를 실측으로 배웠다:
     * 1. RF 는 **평범한 노드 클릭에도** `select` 변경을 보낸다. 무조건 흡수하면 `onNodeClick` 의
     *    Shift 토글 결과를 곧바로 덮어쓴다(셋을 골라도 마지막 하나만 남았다).
     * 2. RF 는 **제어형**이라 그 변경을 자기 스토어에 적용하지 않는다. 그래서 `onSelectionEnd`
     *    시점에 `getNodes()` 를 읽어도 밴드 결과가 없다 — 변경을 우리가 모아 두는 수밖에 없다.
     */
    if (banding.current !== null) {
      for (const c of changes) {
        if (c.type !== "select") continue;
        if (c.selected) banding.current.add(c.id);
        else banding.current.delete(c.id);
      }
    }
    for (const ch of changes) {
      if (ch.type === "dimensions" && ch.dimensions) {
        const node = snapshot.rf?.nodes.find((n) => n.id === ch.id);
        if (!node) continue;
        const prev = resizing.current?.id === ch.id ? resizing.current : null;
        // position 변경(상/좌 핸들)은 같은 배치에 함께 온다 — 없으면 원점 유지.
        const posChange = changes.find((c) => c.type === "position" && c.id === ch.id);
        const origin =
          posChange?.type === "position" && posChange.position
            ? posChange.position
            : (prev?.raw ?? { x: node.position.x, y: node.position.y });
        const rect: Rect = {
          x: origin.x,
          y: origin.y,
          w: ch.dimensions.width,
          h: ch.dimensions.height,
        };
        if (ch.resizing === true) {
          // 첫 프레임의 scene rect 가 출발점이다 — 아직 미리보기가 한 번도 안 돌았다.
          const start = prev?.start ?? snapshot.scene?.nodes.find((n) => n.id === ch.id)?.rect ?? rect;
          const g = resizeGuidesFor(ch.id, rect, start);
          resizing.current = { id: ch.id, rect: g.rect, start, moved: true, raw: rect, held: g.held };
          cancelAnimationFrame(resizeRaf.current);
          resizeRaf.current = requestAnimationFrame(() => {
            setGuides(g.sizes.length > 0 ? { at: { x: g.rect.x, y: g.rect.y }, guides: [], spacings: [], sizes: g.sizes } : null);
            store.previewNodeResize(ch.id, g.rect);
          });
        } else {
          cancelAnimationFrame(resizeRaf.current);
          setGuides(null);
          // 핸들을 눌렀다 놓기만 해도 종료 변경이 온다 — 실제로 움직인 드래그만 커밋한다.
          if (prev?.moved) {
            const dropped = resizeGuidesFor(ch.id, prev.raw, prev.start, true).rect;
            store.previewNodeResize(ch.id, dropped);
            commitResize(ch.id, dropped, prev.start);
          }
          resizing.current = null;
        }
      }
    }
  }

  function commitResize(nodeId: string, rect: Rect, start: Rect): void {
    const sceneNode = snapshot.scene?.nodes.find((n) => n.id === nodeId);
    const resolved = snapshot.model?.nodes.get(nodeId);
    if (!sceneNode || !resolved) return;
    const min = minSizeOf(childBoundsOf(snapshot.scene?.nodes, nodeId, sceneNode));
    // 드래그 값은 반올림한다 — 타이핑과 달리 정밀한 값을 의도한 입력이 아니고, 소스를 깔끔하게 둔다.
    const size = clampSize({ w: Math.round(rect.w), h: Math.round(rect.h) }, min);
    const sizePlan = planCommit(sizeAsAbsent, resolved.def.size, size);

    // 원점이 움직였고(상/좌 핸들) **부모가 좌표를 존중할 때만** position 을 쓴다. row/column/grid
    // 부모는 자식 좌표를 무시하므로(W303) 쓰면 죽은 값이 파일에 남는다.
    const managed = isAuto(resolved.parentId);
    const moved =
      !managed &&
      (Math.round(rect.x) !== Math.round(start.x) || Math.round(rect.y) !== Math.round(start.y));

    // 정책(bake)·배너는 App 이 갖는다. 커밋이 없으면 미리보기를 되돌린다.
    void onCommitResize(nodeId, sizePlan === null ? null : size, moved ? { x: rect.x, y: rect.y } : null).then(
      (applied) => {
        if (!applied) store.previewNodeResize(nodeId, start);
      },
    );
  }

  // 선택 표시 — RF 의 selected 플래그만 입히고 스타일은 노드/엣지 컴포넌트가 처리한다.
  const selectedNodes = useMemo(() => new Set(selection.filter((t) => t.kind === "node").map((t) => t.id)), [selection]);
  const selectedEdges = useMemo(() => new Set(selection.filter((t) => t.kind === "edge").map((t) => t.id)), [selection]);
  /**
   * **리사이즈 핸들은 정확히 하나일 때만.** 다중 선택에 그대로 주면 리사이저가 N개 뜨는데,
   * RF 의 `NodeResizer` 는 각자 자기 노드만 바꾸므로 "여러 개를 함께 조절" 이 아니라 그냥
   * 겹친 핸들 무더기가 된다(§4.2 의 정렬 도구가 할 일이지 리사이저가 할 일이 아니다).
   */
  const soleNodeId = selection.length === 1 && selectedNodes.size === 1 ? [...selectedNodes][0]! : null;
  /** 편집칸을 놓을 rect — 대상이 화면에서 사라지면(접힘·삭제) 자동으로 닫힌다. */
  const editingRect = useMemo(
    () => snapshot.scene?.nodes.find((n) => n.id === editingLabelId && !n.hidden)?.rect ?? null,
    [snapshot.scene, editingLabelId],
  );

  /**
   * **로빙 tabindex 의 그 하나**(#78) — 캔버스가 가질 단 하나의 탭 스톱.
   *
   * #61 이 RF 의 `nodesFocusable` 를 끄면서 탭 스톱이 18개에서 0개가 됐다. 0개도 옳지 않다: 키보드로
   * 캔버스에 **들어올** 방법이 없어진다. 그래서 우리가 하나를 돌려 준다(`rovingTabIndex`).
   */
  const rovingId = useMemo(
    () => rovingTabIndex(snapshot.scene, contextId, selection),
    [snapshot.scene, contextId, selection],
  );

  /**
   * **포커스가 선택을 따라간다** — `Tab` 형제 순환(§3.1)이 포커스 링을 남기려면 DOM 포커스도 옮겨야
   * 한다(`tabIndex` 만 바꿔도 브라우저는 포커스를 옮기지 않는다).
   *
   * **훔치지 않는 조건**이 핵심이다: 지금 포커스가 캔버스 노드에 있거나 아무 데도 없을 때만 옮긴다.
   * 그 가드가 없으면 인스펙터에서 라벨을 타이핑하는 중에 선택이 바뀌면(예: 클릭) 포커스가 입력칸에서
   * 노드로 튀어 **타이핑이 끊긴다**.
   */
  useEffect(() => {
    if (rovingId === null) return;
    const active = document.activeElement as HTMLElement | null;
    const activeIsNode = active !== null && active.classList?.contains("react-flow__node") === true;
    const activeIsNowhere = active === null || active === document.body;
    if (!activeIsNode && !activeIsNowhere) return;
    if (activeIsNowhere) return; // 아직 캔버스에 들어오지 않았다 — 부팅 때 포커스를 가로채지 않는다
    if (active?.getAttribute("data-id") === rovingId) return;
    nodeEl(document, rovingId)?.focus();
  }, [rovingId]);

  const nodes = useMemo<RFNode[]>(() => {
    const base = snapshot.rf?.nodes ?? [];
    /**
     * 로빙 tabindex 주입(#78). RF 는 `domAttributes` 를 노드 래퍼에 그대로 펼친다(확인:
     * `index.js` 의 `...node.domAttributes`). 스코프 안의 형제만 탭 대상이고 그중 하나만 `0` 이다 —
     * 나머지는 `-1`(프로그램적 포커스는 되지만 탭 순서에는 없다), 스코프 밖은 아예 주지 않는다.
     */
    const sibling = new Set(directChildren(snapshot.scene, contextId).map((n) => n.id));
    const withTab = (n: RFNode): RFNode =>
      sibling.has(n.id)
        ? { ...n, domAttributes: { ...(n.domAttributes ?? {}), tabIndex: n.id === rovingId ? 0 : -1 } }
        : n;
    return base.map(withTab).map((n) => {
      /**
       * **비선택도 명시한다.** 같은 참조를 돌려주면 RF 가 자기 내부 `selected` 를 유지해(제어형이
       * 아니라 병합형이다) 링이 남는다 — Cmd+클릭·러버밴드 잔상이 실제로 그렇게 생겼다(실측).
       *
       * 조건이 `n.selected === true` 였는데 **그 분기는 한 번도 실행되지 않았다**: `toReactFlow` 는
       * `selected` 키를 아예 넣지 않아(확인) 값이 항상 `undefined` 다. 그래서 의도는 맞고 구현만
       * 죽어 있었고, 클릭한 노드가 곧 선택된 노드였던 동안에는 RF 내부 값이 우리 값과 우연히 일치해
       * 증상이 숨어 있었다. #61 의 클릭 규칙이 둘을 갈라놓자(클릭=`magazine`, 선택=`aws-prod`)
       * **링이 두 개** 보였다(실브라우저 실측). `!== false` 로 바꿔 `undefined` 도 덮는다.
       */
      if (!selectedNodes.has(n.id)) return n.selected === false ? n : { ...n, selected: false };
      if (n.id !== soleNodeId) {
        // 다중 링은 **얇게**(§3.3) — 굵기 분기는 노드 컴포넌트가 `data.multi` 로 한다.
        return { ...n, selected: true, data: { ...n.data, multi: true } };
      }
      const selectedNodeId = n.id;
      const sceneNode = snapshot.scene?.nodes.find((s) => s.id === selectedNodeId);
      const def = snapshot.model?.nodes.get(selectedNodeId)?.def;
      // 핸들을 줄 조건(§3.2): 리프는 항상(리사이즈가 size 를 실체화한다), 컨테이너는 **명시 size 가
      // 있을 때만** — auto 컨테이너의 크기는 자식에서 파생되므로 드래그해도 다음 레이아웃이 덮어쓴다.
      // 그 경우 스펙이 요구하는 안내를 툴팁으로 준다.
      if (!sceneNode) return { ...n, selected: true };
      // 연결 도구 중에는 리사이즈 핸들을 주지 않는다 — 선택이 유지되므로 그냥 두면 **테두리를
      // 노린 클릭이 연결이 아니라 리사이즈**가 된다(드래그를 끄는 것과 같은 이유, §8.1).
      //
      // **Space 중에도 같은 이유로 뺀다.** RF 의 리사이저는 d3-drag 라 `preventDefault` 로 드래그를
      // 가로채므로, 핸들 위에서 시작한 Space+드래그가 팬이 아니라 리사이즈가 된다 — 손 커서가 약속한
      // 동작이 아니다(엣지 waypoint 핸들도 같은 이유로 숨긴다, `InteractiveEdge`).
      if (!connectOff || spacePressed) return { ...n, selected: true };
      const autoContainer = sceneNode.isContainer && def?.size == null;
      if (sceneNode.collapsed || autoContainer) {
        const resizeHint = autoContainer
          ? "Auto size: switch to a fixed size in the inspector"
          : "Collapsed: expand it to resize";
        return { ...n, selected: true, data: { ...n.data, resizeHint } };
      }
      const min = minSizeOf(childBoundsOf(snapshot.scene?.nodes, selectedNodeId, sceneNode));
      return { ...n, selected: true, data: { ...n.data, resize: { minW: min.w, minH: min.h } } };
    });
  }, [snapshot.rf, snapshot.scene, snapshot.model, selectedNodes, soleNodeId, connectOff, spacePressed, contextId, rovingId]);
  const edges = useMemo<RFEdge[]>(() => {
    const base = snapshot.rf?.edges ?? [];
    return base.map((e) => {
      const want = selectedEdges.has(e.id);
      return e.selected === want ? e : { ...e, selected: want };
    });
  }, [snapshot.rf, selectedEdges]);

  /**
   * 드롭 미리보기(§1.3 인셋 하이라이트 + §132 삽입선). `null` = 드래그 중이 아니다.
   *
   * 항목 key 는 **모르는 채로** 그린다 — 브라우저가 dragover 중 `getData` 를 비우기 때문이다.
   * 다행히 하이라이트·선 위치는 어떤 항목인지와 무관하고 좌표만 필요하다.
   */
  const [preview, setPreview] = useState<DropPreview | null>(null);
  const previewRaf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(previewRaf.current), []);

  /**
   * 드래그 세션이 끝나면 미리보기를 지운다.
   *
   * `dragend` 는 드래그 **소스**(팔레트 타일)에서 발화하고 드롭 대상에는 오지 않는다 — 그래서
   * ESC 취소·창 밖 드롭에서는 `onDrop`/`onDragLeave` 가 전혀 안 온다. `dragend` 는 bubbles 이므로
   * window 에서 받으면 어디서 끝나든 확실히 지워진다.
   */
  useEffect(() => {
    const clear = (): void => {
      cancelAnimationFrame(previewRaf.current);
      setPreview(null);
    };
    window.addEventListener("dragend", clear);
    window.addEventListener("drop", clear);
    return () => {
      window.removeEventListener("dragend", clear);
      window.removeEventListener("drop", clear);
    };
  }, []);

  /**
   * 팔레트 드롭(§1.3). `dragOver` 에서 `preventDefault` 를 안 하면 브라우저가 드롭 자체를 거부한다.
   * 두 페이즈가 서로 다른 수단을 쓰는 것은 중복이 아니다 — 브라우저는 dragover 중 `getData` 를
   * 비우므로 그때는 `types` 밖에 볼 수 없다.
   *
   * dragover 는 마우스를 움직이는 동안 계속 발화하므로 미리보기 계산을 rAF 로 스로틀한다
   * (`onPaneMouseMove` 와 같은 패턴). §132 가 금지하는 **라이브 reflow 는 하지 않는다** —
   * 형제를 밀지 않고 선만 그린다.
   */
  function handlePaletteDragOver(e: ReactDragEvent): void {
    if (!e.dataTransfer.types.includes(PALETTE_DND_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    const { clientX, clientY } = e;
    cancelAnimationFrame(previewRaf.current);
    previewRaf.current = requestAnimationFrame(() => {
      const point = rf.screenToFlowPosition({ x: clientX, y: clientY });
      setPreview(dropPreviewAt({ model: snapshot.model, scene: snapshot.scene, point }));
    });
  }

  /**
   * `dragleave` 는 **자식 요소로 이동할 때도** 발화한다(노드 카드 위로 들어가는 순간마다). 그래서
   * relatedTarget 을 믿지 않고 포인터가 실제로 캔버스 사각형을 벗어났는지로 판정한다 — 그러지
   * 않으면 노드 위를 지날 때마다 선이 깜박인다.
   */
  function handlePaletteDragLeave(e: ReactDragEvent): void {
    const r = e.currentTarget.getBoundingClientRect();
    if (isOutside({ x: r.left, y: r.top, w: r.width, h: r.height }, { x: e.clientX, y: e.clientY })) {
      cancelAnimationFrame(previewRaf.current);
      setPreview(null);
    }
  }

  function handlePaletteDrop(e: ReactDragEvent): void {
    cancelAnimationFrame(previewRaf.current);
    setPreview(null);
    const key = e.dataTransfer.getData(PALETTE_DND_MIME);
    if (key === "") return;
    e.preventDefault();
    onPaletteDrop(key, rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
  }

  // ── 연결 도구 (§8.1) ────────────────────────────────────────────
  // 모드 상태는 App 이 갖고(팔레트 버튼과 공유), **판정과 커밋은 여기서** 한다 — 드래그·리사이즈
  // 커밋이 이미 여기 있고, 거부 피드백(흔들림·문구)도 캔버스 오버레이라 같은 자리에 있어야 한다.
  /** 커서(flow) — 고스트 라인의 끝점. 타깃 노드 위에 있으면 그 rect 로 대체한다. */
  const [ghost, setGhost] = useState<Vec2 | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  /** 거부 표시(§8.1 "흔들림 + 토스트"). `seq` 가 바뀌면 애니메이션이 다시 돈다. */
  const [reject, setReject] = useState<Reject | null>(null);
  const rejectSeq = useRef(0);
  const ghostRaf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(ghostRaf.current), []);

  // 도구를 끄면 흔적을 남기지 않는다 — 다음에 켤 때 이전 세션의 고스트/하이라이트가 보이면 안 된다.
  useEffect(() => {
    if (connectOff) {
      setGhost(null);
      setHoverId(null);
      // 드래그는 놓는 순간 세션이 끝나므로 거부 문구가 그보다 오래 살아야 읽힌다(타이머가 지운다).
      setReject((r) => (r?.afterDrag === true ? r : null));
    }
  }, [connectOff]);

  // 거부 문구는 잠깐만 — 다음 시도를 막지 않는다.
  useEffect(() => {
    if (reject === null) return;
    const t = setTimeout(() => setReject(null), 2200);
    return () => clearTimeout(t);
  }, [reject]);

  // ── 포트 점 드래그 (§8.1 기본 경로 · #49) ─────────────────────────
  /** 포트 점을 띄울 노드. 점이 테두리 밖으로 반쯤 나가 있어 노드를 벗어나도 잠깐 남긴다. */
  const [portsId, setPortsId] = useState<string | null>(null);
  const portsTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const showPorts = (id: string | null): void => {
    clearTimeout(portsTimer.current);
    setPortsId(id);
  };
  const hidePortsSoon = (): void => {
    clearTimeout(portsTimer.current);
    portsTimer.current = setTimeout(() => setPortsId(null), PORTS_LINGER_MS);
  };
  /** 진행 중인 포트 드래그의 리스너 해제 — 언마운트에서도 부른다. */
  const stopPortDrag = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      clearTimeout(portsTimer.current);
      stopPortDrag.current?.();
    },
    [],
  );
  const portsRect =
    connectOff && !spacePressed && editingLabelId === null && portsId !== null
      ? (snapshot.scene?.nodes.find((n) => n.id === portsId && !n.hidden)?.rect ?? null)
      : null;

  /**
   * 점에서 누르면 window 로 듣는다 — 드래그가 시작되면 점이 사라지므로(연결 세션) 포인터 캡처를
   * 걸 요소가 없다. 문턱을 넘지 않고 떼면 그 자리의 원래 뜻인 **노드 클릭**으로 넘긴다.
   */
  function handlePortDown(evt: ReactPointerEvent, nodeId: string): void {
    if (evt.button !== 0) return;
    evt.preventDefault(); // 팬(d3 mousedown)과 텍스트 선택을 막는다
    evt.stopPropagation();
    stopPortDrag.current?.();
    const { pointerId, shiftKey, altKey } = evt;
    const from = { x: evt.clientX, y: evt.clientY };
    let dragging = false;

    const onMove = (e: PointerEvent): void => {
      if (e.pointerId !== pointerId) return;
      const at = { x: e.clientX, y: e.clientY };
      if (!dragging) {
        if (!passedThreshold(from, at)) return;
        dragging = true;
        wheelAcc.current = 0;
        setReject(null);
        onConnectDragStart(nodeId);
      }
      cancelAnimationFrame(ghostRaf.current);
      ghostRaf.current = requestAnimationFrame(() => {
        setGhost(rf.screenToFlowPosition(at));
        setHoverId(dragTarget(store.getState().model, nodeId, nodeIdAtPoint(at)));
      });
    };
    const stop = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      cancelAnimationFrame(ghostRaf.current);
      stopPortDrag.current = null;
    };
    const onCancel = (e: PointerEvent): void => {
      if (e.pointerId !== pointerId) return;
      stop();
      onConnectDragEnd();
    };
    const onUp = (e: PointerEvent): void => {
      if (e.pointerId !== pointerId) return;
      stop();
      if (!dragging) {
        onSelect({ kind: "node", id: nodeId }, shiftKey, altKey);
        return;
      }
      const session = live.current.connect;
      if (session?.drag !== true) return; // Esc·`E`·파일 열기가 이미 끝냈다
      const { model } = store.getState();
      const to = dragTarget(model, nodeId, nodeIdAtPoint({ x: e.clientX, y: e.clientY }));
      onConnectDragEnd();
      if (to === null) return; // §8.1 "빈 공간에 드롭 = 취소"
      const plan = planEdgeCreation({ model, from: nodeId, to, kind: session.kind });
      if (plan.ok) {
        void store.dispatch(plan.ops);
        return;
      }
      rejectSeq.current += 1;
      setReject({ nodeId: to, message: plan.message, seq: rejectSeq.current, afterDrag: true });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    stopPortDrag.current = stop;
  }

  function handleNodeClick(evt: ReactMouseEvent, node: RFNode): void {
    // 핸드 툴(space) 중에는 선택을 건드리지 않는다 — 팬 제스처의 잔여 클릭이 선택을 흔들면 안 된다.
    if (spacePressed) return;
    if (connect === null) {
      // §3.1 `Shift+클릭` = 선택 토글(추가/제거). 서로 다른 부모의 요소를 섞어도 된다.
      // §3.1 `Alt+클릭` = 딥 셀렉트(R42) — 컨텍스트를 무시하고 커서 아래 그 요소를 그대로 고른다.
      onSelect({ kind: "node", id: node.id }, evt.shiftKey, evt.altKey);
      return;
    }
    // 첫 클릭 = 소스. 선택은 **바꾸지 않는다** — 인스펙터가 열렸다 닫히며 배선을 방해한다.
    if (connect.source === null) {
      setReject(null);
      onConnectSource(node.id);
      return;
    }
    const plan = planEdgeCreation({ model: snapshot.model, from: connect.source, to: node.id, kind: connect.kind });
    if (!plan.ok) {
      // 소스는 유지한다 — 잘못 찍은 타깃 하나 때문에 처음부터 다시 하게 만들지 않는다.
      rejectSeq.current += 1;
      setReject({ nodeId: node.id, message: plan.message, seq: rejectSeq.current });
      return;
    }
    setReject(null);
    void store.dispatch(plan.ops);
    // §8.1 "반복 생성(연속 배선)" — 소스를 비워 다음 쌍을 바로 찍을 수 있게 한다. 새 엣지를
    // 선택하지는 않는다(인스펙터가 매번 열리면 연속 배선이 끊긴다).
    onConnectSource(null);
  }

  function handleNodeMouseMove(evt: ReactMouseEvent, node: RFNode): void {
    // 버튼이 눌려 있으면 이동·리사이즈 중이다 — 점을 걷는다. 끝나고 다시 움직이면 돌아온다.
    if (connectOff) showPorts(evt.buttons === 0 ? node.id : null);
    if (pendingSource === null || connectDragging) return;
    const { clientX, clientY } = evt;
    cancelAnimationFrame(ghostRaf.current);
    ghostRaf.current = requestAnimationFrame(() => setGhost(rf.screenToFlowPosition({ x: clientX, y: clientY })));
  }

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={studioEdgeTypes}
      /**
       * 커서 모드 클래스 — 둘 다 RF 의 자기 커서(grab·pointer)를 CSS 로 덮는다(`styles.css`).
       *
       * **`af-pan`(Space)이 `af-connect`(§8.1 십자)를 이긴다.** 둘은 동시에 켜질 수 있는데(연결
       * 도구 중에도 Space 는 팬이다) 그때 십자를 보여 주면 **거짓말**이 된다 — `handleNodeClick` 이
       * `spacePressed` 에서 곧바로 반환하므로 그 클릭은 소스/타깃을 찍지 않는다. 우선순위를 CSS
       * 소스 순서에 맡기지 않고 여기서 명시한다.
       */
      className={spacePressed ? "af-pan" : connectOff ? undefined : "af-connect"}
      // 연결 도구 중에는 노드를 끌 수 없고(클릭을 삼킨다) space 중에는 팬에 양보한다(위 주석).
      nodesDraggable={connectOff && !spacePressed}
      onPaneMouseMove={handlePaneMouseMove}
      onPaneMouseLeave={() => {
        cancelAnimationFrame(cursorRaf.current);
        setCursor(null);
      }}
      onMove={(_evt, viewport) => setZoom(viewport.zoom)}
      onNodesChange={handleNodesChange}
      onNodeDragStart={handleNodeDragStart}
      onNodeDrag={handleNodeDrag}
      onNodeDragStop={handleNodeDragStop}
      onNodeClick={handleNodeClick}
      /**
       * §3.3 컨텍스트 진입 · R24(*"더블클릭 = **컨텍스트 진입**"*, boxmodel §5-3 수정).
       *
       * `Alt+더블클릭` 은 R24 가 collapse 토글에 배정했으므로 여기서 갈라 준다 — 그 배정이 없으면
       * `Mod+.` 과 chevron 뿐이라 마우스만으로 접을 길이 사라진다.
       *
       * 핸드 툴(space)·연결 도구 중에는 무동작이다 — 그 모드의 클릭은 선택/배선이라 스코프를 옮기면
       * 제스처가 두 가지 일을 한다.
       */
      onNodeDoubleClick={(evt, node) => {
        if (spacePressed || !connectOff) return;
        if (evt.altKey) {
          void store.toggleSessionCollapse(node.id);
          return;
        }
        /**
         * §3.1 더블클릭 행은 **두 갈래**다: 컨테이너면 컨텍스트 진입(R24), 리프면 라벨 인라인
         * 편집(#66). RF 는 커서 아래 가장 깊은 노드를 주므로 그 종류로 가른다 — 컨테이너 판정을
         * 여기서 하는 이유는 진입 쪽이 스코프를 한 칸만 내려가는 계산을 따로 하기 때문이다
         * (`planContextEntry`). 리프에는 그 계산이 필요 없다.
         */
        const isContainer = snapshot.scene?.nodes.find((n) => n.id === node.id)?.isContainer === true;
        if (isContainer) onEnterContext(node.id);
        else onBeginLabelEdit(node.id);
      }}
      onNodeMouseEnter={(_evt, node) => {
        if (!connectOff && !connectDragging) setHoverId(node.id);
      }}
      onNodeMouseMove={handleNodeMouseMove}
      onNodeMouseLeave={() => {
        if (connectOff) hidePortsSoon();
        else if (!connectDragging) setHoverId(null);
      }}
      onEdgeClick={(evt, edge) => {
        if (spacePressed) return; // 핸드 툴 중에는 선택을 건드리지 않는다
        // 연결 도구 중에는 선택을 바꾸지 않는다 — 엣지를 지나쳐 클릭해도 배선이 끊기지 않게.
        // §3.1(467행)이 노드·엣지 혼합 다중선택을 허용한다.
        if (connectOff) onSelect({ kind: "edge", id: edge.id }, evt.shiftKey);
      }}
      onPaneClick={() => {
        if (spacePressed) return; // 핸드 툴 중에는 선택을 건드리지 않는다
        // §8.1 "빈 공간에 드롭 = 취소" 를 클릭에도 적용한다 — 도구는 켜 둔 채 소스만 비운다.
        if (!connectOff) onConnectSource(null);
        else onSelect(null);
      }}
      onDragOver={handlePaletteDragOver}
      onDragLeave={handlePaletteDragLeave}
      onDrop={handlePaletteDrop}
      // RF 의 기본 삭제키(Backspace)를 끈다 — 삭제는 스토어 dispatch 만이 통로다(#54, R35). 지금
      // 구조에서는 RF 가 제어형이고 `handleNodesChange` 가 `remove` 를 무시하므로 실제로는 무동작
      // 이지만, `selected` 를 RF 에 주입하게 되면 스토어를 우회하는 **두 번째 통로**가 생긴다.
      // 그리고 RF 의 `useKeyPress` 는 매치 시 `preventDefault()` 를 부른다.
      deleteKeyCode={null}
      /**
       * **더블클릭 줌을 끈다** — 02-boxmodel §5-3 이 요구하고, R24 가 그 제스처를 컨텍스트 진입에
       * 배정했다. 실측으로는 오늘도 줌이 움직이지 않는다(진짜 `dblclick` 이 pane→renderer 까지
       * 도달하는데 d3 transform 이 0 변화 — 이유는 확인되지 않았다). 그래서 **명시**한다: 원인을
       * 모르는 채로 기대는 것은 다음 RF 업그레이드에 깨질 계약이다.
       */
      zoomOnDoubleClick={false}
      /**
       * **RF 의 노드 키보드 통로를 닫는다** — `selectionKeyCode={null}` · `deleteKeyCode={null}` 과 같은
       * 정책(스토어가 유일한 통로)의 키보드 판이다.
       *
       * RF 는 포커스된 노드에 자기 `onKeyDown` 을 달아 `Enter`/`Space`/`Escape` 로 **자기 내부 선택을
       * 직접 바꾼다**(`index.js:2283`·`:2349`). 우리는 `selected` 를 주입하는 쪽이라 그 변경을 되돌릴
       * 기회가 우리 상태가 바뀔 때뿐인데, 컨텍스트 탈출처럼 **우리 상태가 이미 비어 있는** 경우에는
       * 되돌릴 렌더가 아예 안 일어난다 — 실측: 컨텍스트 안에서 Alt+클릭으로 `magazine` 을 고른 뒤
       * `Esc` 두 번을 누르면 상태바는 "선택 없음" 인데 `magazine` 에 **링이 남았다**.
       *
       * `nodesFocusable={false}` 는 `tabIndex=0` 도 걷는다(같은 줄). 픽스처 18노드가 전부 탭 스톱이라
       * §3.1 의 `Tab`(형제 순환)이 브라우저 포커스 이동과 싸우던 것도 함께 사라진다.
       *
       * **대가는 접근성이다.** RF 의 내장 키보드 조작을 우리 것으로 대체했는데, 우리 쪽에는 아직
       * 로빙 tabindex 같은 포커스 모델이 없다 — 캔버스는 마우스와 우리 단축키로만 조작된다. 그것이
       * 옳은 답이므로 백로그 #78 로 세웠다(이 커밋이 만든 부채가 아니라 드러낸 부채다: 그전에도
       * Tab 은 18개 노드를 순회하기만 하고 선택을 바꾸지 못했다).
       */
      disableKeyboardA11y
      nodesFocusable={false}
      edgesFocusable={false}
      /**
       * **RF 자체 선택 통로를 닫는다.** RF 12 의 기본값은 `selectionKeyCode="Shift"`(러버밴드)와
       * `multiSelectionKeyCode=Meta` 인데, 우리는 `selected` 를 스토어 상태에서 **주입**하고
       * `handleNodesChange` 가 `select` 변경을 버린다. 그래서 Cmd+클릭을 하면 RF 내부 장부만
       * 바뀌어 **파란 링이 남고 지워지지 않는다**(오늘의 버그 — 비선택 노드에 같은 참조를 돌려주는
       * 탓에 RF 가 되돌릴 기회를 못 얻는다). `deleteKeyCode={null}` 과 같은 정책이다.
       *
       * Shift 는 우리가 `onNodeClick`/`onEdgeClick` 에서 직접 읽는다(§3.1 토글).
       */
      selectionKeyCode={null}
      multiSelectionKeyCode={null}
      /**
       * **빈 캔버스 좌드래그 = 팬(기본)**(§3.1 2026-08-03 갱신 — 사용자 피드백: 기본이 러버밴드면
       * 캔버스를 훑어보는 가장 흔한 제스처가 매번 선택을 만들어 불편했다). 러버밴드는 **Shift+드래그**
       * 로 옮겼다(`shiftPressed`, 위 주석) — 중클릭·우클릭 드래그와 `Space+드래그`(노드 위 포함, 위
       * `spacePressed`)는 그대로 팬이다.
       *
       * `Partial` 이 필수다 — 기본 `Full`(완전 포함)은 스펙의 *"사각형과 **교차**하는 요소"* 와
       * 다르다. 큰 컨테이너를 고르려고 화면 전체를 감쌀 필요가 없어야 한다는 것이 그 문구의 의도다.
       */
      selectionOnDrag={connectOff && shiftPressed}
      onSelectionStart={() => {
        banding.current = new Set();
      }}
      onSelectionEnd={() => {
        const picked = banding.current;
        banding.current = null;
        // 빈 밴드(빈 곳을 살짝 끌기)는 선택 해제로 읽는다 — 빈 캔버스 클릭과 같은 의미다.
        if (picked !== null) onSelectMany([...picked]);
      }}
      selectionMode={SelectionMode.Partial}
      /**
       * 좌클릭도 기본 팬 대상에 넣는다(위 selectionOnDrag 와 짝) — 중클릭(1)·우클릭(2)은 그대로.
       *
       * **Shift 중에는 좌클릭을 뺀다.** RF 는 `ZoomPane` 에 `panOnDrag: !selectionKeyPressed &&
       * panOnDrag` 를 내부적으로 넘겨 자기 `selectionKeyCode` 와 팬을 상호배타로 묶는데, 우리는
       * `selectionKeyCode={null}` 이라 그 배선을 안 탄다 — `selectionOnDrag` 만 켜면 `Pane` 은
       * 러버밴드를 시작하면서도 **stopPropagation 을 안 해서**(빈 캔버스 시작이라, 위 RF 소스)
       * `ZoomPane` 의 팬이 **같은 드래그에 동시에** 걸린다(실측: 뷰포트가 드래그량만큼 팬 하면서
       * 스친 노드 하나가 얼결에 `selected` 로 남는 뒤섞임). 그래서 우리도 같은 상호배타를
       * `panOnDrag` 자체에서 흉내 낸다 — Shift 중엔 좌클릭을 팬 후보에서 빼서 그 자리를
       * `selectionOnDrag` 에 통째로 넘긴다.
       */
      panOnDrag={shiftPressed ? [1, 2] : [0, 1, 2]}
      /**
       * 선택해도 z 를 올리지 않는다 — RF 는 `SELECTED_NODE_Z=1000` 으로 끌어올리는데 우리 리프가
       * 이미 `1000+depth` 대역이라(`toReactFlow` 의 `zIndexFor`) 컨테이너가 그 대역에 들어오면
       * **불투명 배경이 리프를 가린다**. 다중 선택은 컨테이너를 함께 고를 일이 잦아 실물이 된다.
       */
      elevateNodesOnSelect={false}
      /**
       * **휠 줌을 우리가 받는다**(§9.1 · [[zoom]]). RF v12 에는 줌 속도 prop 이 없어 d3-zoom 의
       * 기본 감도를 그대로 쓰는데, 실측 15%/틱은 너무 세서 원하는 배율에 못 맞춘다(사용자 지적).
       * `Mod+휠 = 정밀 줌`(§9.1)도 그 경로로는 표현할 수 없다 — d3 는 수식키로 갈라 주지 않는다.
       */
      zoomOnScroll={false}
      minZoom={ZOOM_MIN}
      maxZoom={ZOOM_MAX}
      /**
       * RF **자체 크롬**(Controls·MiniMap·Background·Panel)의 다크 대응.
       *
       * 우리 토큰으로는 못 닿는다 — 그 컴포넌트들은 RF 내부 CSS 변수(`--xy-*`)로 색을 잡는다.
       * RF v12 가 `colorMode` 로 그 램프를 통째로 바꿔 주므로 **라이브러리 자체 기제**를 쓴다
       * (실측: 이것 없이 다크로 가면 미니맵과 줌 컨트롤이 흰 블록으로 남는다).
       *
       * 노드·엣지는 영향이 없다 — 우리 커스텀 컴포넌트가 **문서 테마**로 그리고, 그것은 앱 테마와
       * 무관하게 유지된다(다이어그램은 export 산출물이다, [[tokens]] `DARK` 머리 주석).
       */
      colorMode={colorMode}
      proOptions={{ hideAttribution: true }}
    >
      <Background gap={22} />
      <MultiSelectFrame
        selection={selection}
        scene={snapshot.scene}
        model={snapshot.model}
        onAlign={onAlign}
        onGroup={onGroup}
        onPickLayoutMode={onPickLayoutMode}
        onEvenSpacing={onEvenSpacing}
      />
      <DropPreviewOverlay preview={preview} scene={snapshot.scene} />
      <DragHintOverlay hint={dragHint} scene={snapshot.scene} />
      <SmartGuideOverlay plan={guides} />
      {portsRect !== null && portsId !== null && (
        <PortDots
          rect={portsRect}
          onEnter={() => showPorts(portsId)}
          onLeave={hidePortsSoon}
          onDown={(e) => handlePortDown(e, portsId)}
        />
      )}
      <ConnectOverlay
        connect={connect}
        model={snapshot.model}
        scene={snapshot.scene}
        hoverId={hoverId}
        cursor={ghost}
        reject={reject}
      />
      {/*
        **좁으면 접는다.** 미니맵은 200×150 고정인데 소스 패널을 열면 캔버스 pane 이 435px 까지
        줄어 **폭의 46%**를 미니맵이 덮는다(실측). 그 상태에서 미니맵은 길잡이가 아니라 가림막이다.
        기준을 pane 폭으로 잡는 이유는 창 폭이 아니라 **캔버스에 남은 자리**가 문제라서다 —
        1920px 창에서도 팔레트·소스·인스펙터를 다 열면 같은 일이 생긴다.
      */}
      {paneWidth >= MINIMAP_MIN_PANE && <MiniMap pannable />}
      <Controls />
      {/* §1.4 좌상단 오버레이 — 컨텍스트 브레드크럼(#61). `Panel` 이라 팬·줌과 무관하게 고정된다. */}
      <Panel position="top-left">
        <Breadcrumb scene={snapshot.scene} contextId={contextId} onJump={onJumpContext} />
      </Panel>
      {editingRect !== null && editingLabelId !== null && (
        <NodeLabelEditor
          rect={editingRect}
          initial={snapshot.model?.nodes.get(editingLabelId)?.def.label ?? ""}
          idHint={editingLabelId}
          onCommit={(next) => onCommitLabel(editingLabelId, next)}
          onCancel={onCancelLabel}
        />
      )}
    </ReactFlow>
  );
}

/**
 * 다중 선택의 **전체 bbox 점선 프레임**(§3.3). 요소마다 얇은 링이 붙고 그 위에 이 프레임 하나가
 * 선택 덩어리를 묶어 보여 준다 — §4.2 정렬 툴바가 이 사각형을 기준으로 뜨게 되어 있다.
 *
 * 노드만 센다. 엣지는 폴리라인이라 bbox 가 화면 절반을 덮기 일쑤이고, 스펙이 프레임의 근거로 든
 * "정렬 툴바 기준" 도 노드에만 해당한다.
 */
function MultiSelectFrame({
  selection,
  scene,
  model,
  onAlign,
  onGroup,
  onPickLayoutMode,
  onEvenSpacing,
}: {
  selection: readonly SelectionTarget[];
  scene: Scene | null;
  model: ResolvedModel | null;
  onAlign(op: AlignOp): void;
  onGroup(): void;
  onPickLayoutMode(target: LayoutTarget): void;
  onEvenSpacing(axis: SpacingAxis, gap: number): void;
}): ReactElement | null {
  const zoom = useStore((st) => st.transform[2]);
  const ids = selection.filter((t) => t.kind === "node").map((t) => t.id);
  if (ids.length < 2 || scene === null) return null;
  const rects = scene.nodes.filter((n) => !n.hidden && ids.includes(n.id)).map((n) => n.rect);
  if (rects.length < 2) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.w));
  const bottom = Math.max(...rects.map((r) => r.y + r.h));
  // 개별 링(2px)보다 얇게 — 프레임이 주인공이 아니라 묶음 표시다. 두께 보정은 드롭 미리보기와 같다.
  const thick = Math.max(1, 1 / zoom);
  return (
    <ViewportPortal>
      <Frame
        rect={{ x: x - 6, y: y - 6, w: right - x + 12, h: bottom - y + 12 }}
        thick={thick}
        color={ACCENT.base}
        dashed
        testid="multi-select-frame"
      />
      {/*
        정렬 툴바(§4.2) — bbox **상단 중앙**. 03-ux 안에서 위치가 갈리는데(§1.1 ASCII 는 캔버스
        상단 고정 밴드, §4.2 는 선택을 따라다님) §4.2 를 정본으로 본다: 상단 밴드에는 이미 충돌
        배너·소스 오류 배너가 자리를 다투고, 선택이 화면 아래쪽이면 툴바가 멀어 쓰기 나쁘다.

        **줌 역보정이 필수다.** 다른 오버레이는 전부 선·사각형이라 두께만 보정하면 됐지만
        (`Math.max(2, 2/zoom)`) 툴바는 글자 덩어리라 줌 40% 에서 못 읽고 200% 에서 캔버스를 덮는다.
        `scale(1/zoom)` 으로 **화면 픽셀 크기**를 고정한다.

        그리고 **포인터 이벤트를 켠다** — 다른 오버레이는 전부 `pointerEvents: none` 이다(그것이
        없으면 드롭이 캔버스에 안 온다). 툴바는 눌려야 하므로 반대이고, 그 대가로 이 사각형 위에서는
        러버밴드·팬이 죽는다. 크기를 화면 픽셀로 묶어 두는 것이 그 대가를 최소화한다.

        **z-index 가 필수다**(#63 에서 실브라우저가 잡았다). `ViewportPortal` 은 `z-index: auto` 인데
        노드는 `zIndexFor` 로 컨테이너 `depth` · 리프 `1000+depth` 를 받는다 — 양수가 auto 를 이기므로
        포털 내용이 **모든 노드 아래**로 painted 된다. 툴바 자체는 선택 bbox 위쪽 빈 자리에 떠서
        우연히 가려지지 않았을 뿐이고, `배치 ▾` 드롭다운이 노드 위로 펼쳐지는 순간 드러났다:
        `getBoundingClientRect` 가 가리키는 자리를 클릭하면 **뒤의 노드가 먹었다**(실측 — 메뉴 항목
        대신 `llm-path` 가 선택됐다). 리프 대역(1000+) 위로 올린다.
      */}
      <div
        data-testid="align-toolbar"
        className="nokey nopan nodrag"
        style={{
          position: "absolute",
          zIndex: 5000,
          transform: `translate(${(x + right) / 2}px, ${y - 6}px) scale(${1 / zoom}) translate(-50%, -100%)`,
          transformOrigin: "top left",
          display: "flex",
          gap: 2,
          padding: 3,
          borderRadius: 8,
          background: SURFACE.panel,
          border: `1px solid ${LINE.border}`,
          boxShadow: ELEVATION.mid,
          pointerEvents: "auto",
          whiteSpace: "nowrap",
        }}
        // 툴바 위에서 시작한 드래그가 러버밴드가 되면 누르는 순간 선택이 날아간다.
        onPointerDown={(e) => e.stopPropagation()}
      >
        <AlignGrid model={model} scene={scene} targets={selection} onAlign={onAlign} />
        {/* §4.2 배치 그대로: `[…분산] | [간격균등 ▾] | [배치 ▾] | [그룹 Mod+G]`. */}
        <span style={{ width: 6, flex: "none" }} />
        <SpacingMenu model={model} scene={scene} targets={selection} onApply={onEvenSpacing} />
        <span style={{ width: 6, flex: "none" }} />
        <LayoutModeMenu model={model} scene={scene} targets={selection} onPick={onPickLayoutMode} />
        <span style={{ width: 6, flex: "none" }} />
        {(() => {
          const scope = groupScope({ model, scene, targets: selection });
          return (
            <button
              type="button"
              disabled={!scope.ok}
              title={scope.ok ? "Group (Mod+G)" : `Group: ${scope.message}`}
              style={{
                height: 24,
                padding: "0 8px",
                fontSize: 11,
                border: `1px solid ${LINE.border}`,
                borderRadius: 6,
                background: SURFACE.panel,
                color: scope.ok ? INK.strong : INK.faint,
                cursor: scope.ok ? "pointer" : "not-allowed",
                flex: "none",
              }}
              onClick={onGroup}
            >
              Group
            </button>
          );
        })()}
      </div>
    </ViewportPortal>
  );
}

/**
 * 드롭 미리보기 오버레이 — 03-ux §1.3(드롭 대상 컨테이너 파란 인셋 하이라이트) + 02-boxmodel §132
 * (삽입선 2px 바). `ViewportPortal` 이 children 을 **flow 좌표계**에 놓아 주므로 좌표 변환이 없다.
 *
 * `pointerEvents: "none"` 이 필수다 — 오버레이가 드롭을 가로채면 `onDrop` 이 캔버스에 오지 않는다.
 * 컨테이너의 히트 모델(내부 fill 투과)도 같은 이유로 지켜진다.
 *
 * 두께를 `2 / zoom` 으로 보정한다: flow 단위로 2 를 그리면 줌 62% 에서 1.24px 가 되어 사실상 안
 * 보인다. §3.4 가 말하는 "2px" 를 **화면 픽셀**로 읽되, 확대 시 굵어지지 않게 flow 2 단위를
 * 하한으로 둔다(선택 링 2px 과 시각적으로 같은 무게가 된다).
 */
/**
 * 노드 드래그 중의 예고 — 삽입선(§3.4) + 드롭 후보 하이라이트(§1 "테두리 glow") + 탈출 예고
 * (§3.4 "원래 컨테이너가 빨간 점선").
 *
 * 하이라이트는 **부모가 바뀔 때만** 그린다. 같은 부모 안 순서 변경에서는 알릴 것이 없고, 매번
 * 자기 부모가 빛나면 무엇이 달라지는지 알 수 없다.
 */
function DragHintOverlay({
  hint,
  scene,
}: {
  hint: { line: InsertionLine | null; targetId: string | null; escapingFrom: string | null } | null;
  scene: Scene | null;
}): ReactElement | null {
  const zoom = useStore((st) => st.transform[2]);
  if (hint === null) return null;
  const t = Math.max(2, 2 / zoom);
  const rectOf = (id: string | null): Rect | null =>
    id === null ? null : (scene?.nodes.find((n) => n.id === id)?.rect ?? null);
  const target = hint.escapingFrom === null ? null : rectOf(hint.targetId);
  const leaving = rectOf(hint.escapingFrom);
  return (
    <ViewportPortal>
      {leaving !== null && <Frame rect={leaving} thick={t} color={STATE.danger.strong} dashed testid="drag-escape-frame" />}
      {target !== null && <Frame rect={target} thick={t} color={ACCENT.base} testid="drag-target-frame" />}
      {hint.line !== null && <InsertionBar line={hint.line} zoom={zoom} />}
    </ViewportPortal>
  );
}

/**
 * 스마트 가이드 렌더(§4.1) — 빨간 정렬선 + 등간격 라벨.
 *
 * `DragHintOverlay` 와 같은 판례를 따른다: `ViewportPortal` 안에 flow 좌표로 그리고, 두께·글자만
 * `zoom` 으로 나눠 **화면에서 일정하게** 보이게 한다(스펙이 "1px" 이라고 적었다).
 *
 * 선을 `<div>` 로 그린다 — 폭 0 짜리 박스다. SVG 를 새로 얹지 않는 이유는 이 오버레이가 드래그
 * 프레임마다 갱신되고, 형제가 여럿이면 선도 여럿이라 노드 수만큼 DOM 이 늘기 때문이다(같은 이유로
 * `InsertionBar` 도 div 다).
 */
function SmartGuideOverlay({ plan }: { plan: GuidePlan | null }): ReactElement | null {
  const zoom = useStore((st) => st.transform[2]);
  if (plan === null) return null;
  const px = (n: number): number => n / zoom; // 화면 n px
  return (
    <ViewportPortal>
      {plan.guides.map((g) => (
        <div
          key={`${g.axis}${g.kind}${Math.round(g.at)}`}
          data-testid="smart-guide"
          data-axis={g.axis}
          data-kind={g.kind}
          style={{
            position: "absolute",
            background: STATE.danger.strong,
            pointerEvents: "none",
            ...(g.axis === "x"
              ? { left: g.at, top: g.from, width: px(1), height: g.to - g.from }
              : { left: g.from, top: g.at, width: g.to - g.from, height: px(1) }),
          }}
        />
      ))}
      {plan.spacings.map((sp, i) => (
        <div
          key={`sp${sp.axis}${i}`}
          data-testid="smart-spacing"
          data-gap={sp.gap}
          style={{
            position: "absolute",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "none",
            // 간격 구간을 가로지르는 얇은 띠 + 가운데 값.
            ...(sp.axis === "x"
              ? { left: sp.from, top: sp.at - px(7), width: sp.to - sp.from, height: px(14) }
              : { left: sp.at - px(7), top: sp.from, width: px(14), height: sp.to - sp.from }),
          }}
        >
          <span
            style={{
              background: STATE.danger.strong,
              color: SURFACE.panel,
              fontSize: px(9),
              lineHeight: 1,
              padding: `${px(2)}px ${px(3)}px`,
              borderRadius: px(2),
              whiteSpace: "nowrap",
            }}
          >
            {sp.gap}
          </span>
        </div>
      ))}
      {/*
       * 같은 폭·높이(§3.2 · #86) — 맞물린 사각형마다 바깥쪽에 치수선을 따로 긋는다. 같은 크기는 떨어진
       * 사각형들의 성질이라 선 하나로는 못 그린다. 값 라벨을 모두에 붙여 "같다" 를 숫자로도 읽히게 한다.
       */}
      {(plan.sizes ?? []).flatMap((sz) =>
        sz.rects.map((r, i) => (
          <div
            key={`sz${sz.dim}${i}`}
            data-testid="smart-size"
            data-dim={sz.dim}
            data-value={sz.value}
            style={{
              position: "absolute",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              pointerEvents: "none",
              ...(sz.dim === "w"
                ? { left: r.x, top: r.y - px(14), width: r.w, height: px(10) }
                : { left: r.x - px(14), top: r.y, width: px(10), height: r.h }),
            }}
          >
            {/* 치수선 본체 — 양 끝 눈금은 border 로 그린다. */}
            <div
              style={{
                position: "absolute",
                inset: 0,
                ...(sz.dim === "w"
                  ? {
                      borderLeft: `${px(1)}px solid ${STATE.danger.strong}`,
                      borderRight: `${px(1)}px solid ${STATE.danger.strong}`,
                      background: `linear-gradient(${STATE.danger.strong}, ${STATE.danger.strong}) center / 100% ${px(1)}px no-repeat`,
                    }
                  : {
                      borderTop: `${px(1)}px solid ${STATE.danger.strong}`,
                      borderBottom: `${px(1)}px solid ${STATE.danger.strong}`,
                      background: `linear-gradient(${STATE.danger.strong}, ${STATE.danger.strong}) center / ${px(1)}px 100% no-repeat`,
                    }),
              }}
            />
            <span
              style={{
                position: "relative",
                background: STATE.danger.strong,
                color: SURFACE.panel,
                fontSize: px(9),
                lineHeight: 1,
                padding: `${px(2)}px ${px(3)}px`,
                borderRadius: px(2),
                whiteSpace: "nowrap",
              }}
            >
              {sz.dim === "w" ? `W ${sz.value}` : `H ${sz.value}`}
            </span>
          </div>
        )),
      )}
    </ViewportPortal>
  );
}

/** 컨테이너 테두리 예고 — 인셋해서 그린다(보더 위의 선택 링과 겹쳐 보이지 않게). */
function Frame({
  rect,
  thick,
  color,
  dashed,
  testid,
  className,
}: {
  rect: Rect;
  thick: number;
  color: string;
  dashed?: boolean;
  testid: string;
  /** 흔들림 같은 keyframes 는 인라인으로 못 쓴다 — 클래스로 받는다(§8.1 거부 피드백). */
  className?: string;
}): ReactElement {
  const INSET = 3;
  return (
    <div
      data-testid={testid}
      className={className}
      style={{
        position: "absolute",
        transform: `translate(${rect.x + INSET}px, ${rect.y + INSET}px)`,
        width: Math.max(0, rect.w - INSET * 2),
        height: Math.max(0, rect.h - INSET * 2),
        border: `${thick}px ${dashed === true ? "dashed" : "solid"} ${color}`,
        borderRadius: 6,
        // 리프 대역(1000+) 위 — `ViewportPortal` 은 z 가 auto 라, 없으면 리프를 가리킨 테가 그 리프의
        // 불투명 배경에 가려 유효·무효 판정이 보이지 않는다(#49 에서 실브라우저로 확인).
        zIndex: 3000,
        background: dashed === true ? undefined : `${color}14`,
        pointerEvents: "none",
      }}
    />
  );
}

function DropPreviewOverlay({ preview, scene }: { preview: DropPreview | null; scene: Scene | null }): ReactElement | null {
  const zoom = useStore((st) => st.transform[2]);
  if (preview === null) return null;
  const target = preview.parentId === null ? null : (scene?.nodes.find((n) => n.id === preview.parentId) ?? null);
  if (target === null && preview.line === null) return null;

  const thick = Math.max(2, 2 / zoom);
  const INSET = 3; // 보더 안쪽으로 물린다 — 선택 링(보더 위 2px)과 겹쳐 보이지 않게
  return (
    <ViewportPortal>
      {target !== null && (
        <div
          data-testid="drop-target-highlight"
          style={{
            position: "absolute",
            transform: `translate(${target.rect.x + INSET}px, ${target.rect.y + INSET}px)`,
            width: Math.max(0, target.rect.w - INSET * 2),
            height: Math.max(0, target.rect.h - INSET * 2),
            border: `${thick}px solid ${ACCENT.base}`,
            borderRadius: 6,
            background: ACCENT.wash,
            pointerEvents: "none",
          }}
        />
      )}
      {preview.line !== null && <InsertionBar line={preview.line} zoom={zoom} />}
    </ViewportPortal>
  );
}

/**
 * 연결 도구 오버레이(§8.1) — 소스 표시 · 고스트 라인 · 타깃 판정 · 거부 피드백 · 모드 안내.
 *
 * 고스트는 **실제 엣지와 같은 라우터**를 쓴다(`ghostPath`). 타깃 노드 위에 있고 유효하면 커서가
 * 아니라 그 노드의 rect 로 라우팅하므로 **확정될 경로가 그대로 미리 보인다** — 놓아 보고 나서
 * 경로가 달라지는 일이 없다.
 *
 * 유효/무효를 색으로 나눈다: 유효 타깃은 초록(§8.1 "테두리 글로우"), 무효는 빨강. 파랑은 이미
 * 드롭 대상 컨테이너(§1.3)와 소스 표시가 쓰고 있어 세 번째 의미로 얹으면 구분이 안 된다.
 *
 * 모드 안내 칩은 **화면 좌표**라 `ViewportPortal` 밖이다. 하단 중앙에 둔다 — 상단은 충돌 배너
 * (중앙)와 소스 오류 배너(우측)가 이미 쓰고, 좌우 하단은 Controls·MiniMap 이 쓴다.
 */
function ConnectOverlay({
  connect,
  model,
  scene,
  hoverId,
  cursor,
  reject,
}: {
  connect: ConnectMode | null;
  model: EditorSnapshot["model"];
  scene: Scene | null;
  hoverId: string | null;
  cursor: Vec2 | null;
  reject: Reject | null;
}): ReactElement | null {
  const zoom = useStore((st) => st.transform[2]);
  if (connect === null && reject === null) return null;
  const rectOf = (id: string | null): Rect | null =>
    id === null ? null : (scene?.nodes.find((n) => n.id === id && !n.hidden)?.rect ?? null);

  const source = rectOf(connect?.source ?? null);
  // 소스 자신 위의 호버는 판정하지 않는다 — 파란 소스 표시 위에 빨간 테를 겹쳐 그릴 이유가 없다.
  const target = connect === null || hoverId === connect.source ? null : hoverId;
  const attempt =
    connect !== null && connect.source !== null && target !== null
      ? planEdgeCreation({ model, from: connect.source, to: target, kind: connect.kind })
      : null;
  const targetRect = rectOf(target);
  const t = Math.max(2, 2 / zoom);
  const kindColor = (connect === null ? undefined : model?.kinds.get(connect.kind)?.color) ?? ACCENT.base;
  // 유효 타깃 위에서는 그 rect 로 라우팅한다 — 그러면 고스트가 확정 경로와 같아진다.
  const endpoint: Rect | Vec2 | null = attempt?.ok === true && targetRect !== null ? targetRect : cursor;
  const d = source !== null && endpoint !== null ? ghostPath(source, endpoint) : null;
  const rejectRect = rectOf(reject?.nodeId ?? null);

  return (
    <>
      <ViewportPortal>
        {source !== null && <Frame rect={source} thick={t} color={ACCENT.base} testid="connect-source-frame" />}
        {d !== null && (
          <svg
            data-testid="connect-ghost"
            style={{ position: "absolute", left: 0, top: 0, width: 1, height: 1, overflow: "visible", pointerEvents: "none" }}
          >
            <path d={d} fill="none" stroke={kindColor} strokeWidth={Math.max(1.5, 1.5 / zoom)} strokeDasharray="7 5" strokeLinecap="round" />
          </svg>
        )}
        {targetRect !== null && attempt !== null && (
          <Frame
            rect={targetRect}
            thick={t}
            color={attempt.ok ? STATE.ok.text : STATE.danger.strong}
            dashed={!attempt.ok}
            testid={attempt.ok ? "connect-target-valid" : "connect-target-invalid"}
          />
        )}
        {rejectRect !== null && reject !== null && (
          <Frame
            key={reject.seq}
            rect={rejectRect}
            thick={t}
            color={STATE.danger.strong}
            testid="connect-reject-frame"
            className="af-shake"
          />
        )}
        {/* 커서 옆 kind 칩(§8.1) — 드래그 중에는 팔레트 스와치가 없으므로 여기가 유일한 표시다. */}
        {connect?.drag === true && cursor !== null && (
          <KindChip at={cursor} zoom={zoom} color={kindColor} name={connect.kind} />
        )}
      </ViewportPortal>
      <ConnectHint connect={connect} reject={reject} kindColor={kindColor} />
    </>
  );
}

/** 드래그 중 커서 옆의 kind 이름·색. 화면 px 크기로 고정하고 노드(리프 대역 1000+) 위에 띄운다. */
function KindChip({ at, zoom, color, name }: { at: Vec2; zoom: number; color: string; name: string }): ReactElement {
  return (
    <div
      data-testid="connect-kind-chip"
      style={{
        position: "absolute",
        zIndex: 5000,
        transform: `translate(${at.x}px, ${at.y}px) scale(${1 / zoom}) translate(14px, 14px)`,
        transformOrigin: "top left",
        display: "flex",
        alignItems: "center",
        gap: 6,
        padding: "3px 8px",
        borderRadius: 999,
        border: `1px solid ${LINE.border}`,
        background: SURFACE.overlay,
        color: INK.body,
        fontSize: 11,
        whiteSpace: "nowrap",
        boxShadow: ELEVATION.low,
        pointerEvents: "none",
      }}
    >
      <span style={{ width: 14, height: 3, borderRadius: 2, background: color }} />
      {name}
    </div>
  );
}

/**
 * 포트 점(§8.1 · #49) — 호버한 노드의 네 변 가운데. 여기서 끌 때만 연결이 시작된다([[connectDrag]]).
 *
 * `z-index` 는 정렬 툴바(5000)보다 아래, 리프 대역(1000+)보다 위다. `nopan`·`nodrag` 가 없으면 점에서
 * 시작한 드래그를 RF 가 팬으로 가져간다.
 */
function PortDots({
  rect,
  onEnter,
  onLeave,
  onDown,
}: {
  rect: Rect;
  onEnter(): void;
  onLeave(): void;
  onDown(e: ReactPointerEvent): void;
}): ReactElement {
  const zoom = useStore((st) => st.transform[2]);
  return (
    <ViewportPortal>
      {portPoints(rect, zoom).map(({ side, at }) => (
        <div
          key={side}
          data-testid={`port-${side}`}
          className="af-port nopan nodrag"
          title="Drag to connect"
          onPointerEnter={onEnter}
          onPointerLeave={onLeave}
          onPointerDown={onDown}
          style={{
            width: PORT_HIT,
            height: PORT_HIT,
            transform: `translate(${at.x}px, ${at.y}px) scale(${1 / zoom}) translate(-50%, -50%)`,
          }}
        >
          <span style={{ width: PORT_DOT, height: PORT_DOT, background: ACCENT.base, borderColor: SURFACE.panel }} />
        </div>
      ))}
    </ViewportPortal>
  );
}

/** 모드 안내 + 거부 문구(§8.1 토스트). 같은 칩이 두 역할을 한다 — 눈이 한 곳만 보면 된다. */
function ConnectHint({
  connect,
  reject,
  kindColor,
}: {
  connect: ConnectMode | null;
  reject: { message: string } | null;
  kindColor: string;
}): ReactElement {
  const refused = reject !== null;
  return (
    <div
      data-testid="connect-hint"
      style={{
        position: "absolute",
        bottom: 14,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 12,
        display: "flex",
        alignItems: "center",
        gap: 8,
        maxWidth: "min(92%, 620px)",
        padding: "5px 12px",
        borderRadius: 999,
        border: `1px solid ${refused ? STATE.danger.strong : LINE.border}`,
        background: refused ? STATE.danger.bg : SURFACE.overlay,
        color: refused ? STATE.danger.text : INK.body,
        fontSize: 12,
        boxShadow: ELEVATION.low,
        pointerEvents: "none",
      }}
    >
      {!refused && <span style={{ width: 18, height: 3, borderRadius: 2, background: kindColor, flex: "0 0 auto" }} />}
      <span>
        {refused
          ? reject.message
          : connect === null
            ? null
            : connect.drag === true
            ? `"${connect.source}" → drop on a target node (Tab/wheel: kind, Esc: cancel)`
            : connect.source === null
            ? `Connect tool · ${connect.kind}: click a source node (Tab: kind, Esc: exit)`
            : `"${connect.source}" → click a target node (Esc: cancel)`}
      </span>
    </div>
  );
}

/**
 * 삽입선 2px 바 — 팔레트 드롭(#37)과 순서 변경(#42)이 **같은 바**를 쓴다.
 *
 * 두께를 `2 / zoom` 으로 보정한다: flow 단위로 2 를 그리면 줌 62% 에서 1.24px 가 되어 사실상 안
 * 보인다. §3.4 의 "2px" 를 **화면 픽셀**로 읽되, 확대 시 굵어지지 않게 flow 2 단위를 하한으로 둔다.
 */
function InsertionBar({ line, zoom }: { line: InsertionLine; zoom: number }): ReactElement {
  const t = Math.max(2, 2 / zoom);
  const box =
    line.axis === "x"
      ? { transform: `translate(${line.pos - t / 2}px, ${line.from}px)`, width: t, height: line.to - line.from }
      : { transform: `translate(${line.from}px, ${line.pos - t / 2}px)`, width: line.to - line.from, height: t };
  return (
    <div
      data-testid="drop-insertion-line"
      style={{ position: "absolute", background: ACCENT.base, pointerEvents: "none", ...box }}
    />
  );
}

export function Canvas(props: CanvasProps) {
  // 컨텍스트 값을 memo 한다 — 새 객체를 매 렌더 내려보내면 엣지 전부가 리렌더된다(픽스처 14개).
  const edgeEditApi = useMemo(
    () => ({ store: props.store, commitWaypoints: props.onCommitWaypoints }),
    [props.store, props.onCommitWaypoints],
  );
  return (
    <ReactFlowProvider>
      <EdgeEditContext.Provider value={edgeEditApi}>
        <CanvasInner {...props} />
      </EdgeEditContext.Provider>
    </ReactFlowProvider>
  );
}
