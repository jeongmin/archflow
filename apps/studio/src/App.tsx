import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { INK, LINE, STATE, SURFACE, plural } from "@archflow/core";
import "@xyflow/react/dist/style.css";
import { MemoryFilePort, watchFile, type WatchHandle } from "@archflow/io";
import { toSvg, toStandaloneHtml } from "@archflow/export";
import fixtureYaml from "../../../examples/shop.en.arch.yaml?raw";
import { createEditorStore, type EditorStore } from "./store/editorStore.js";
import { useEditorStore } from "./useEditorStore.js";
import { FsaFilePort } from "./fsaFilePort.js";
import { Toolbar } from "./components/Toolbar.js";
import { DiagnosticsPanel } from "./components/DiagnosticsPanel.js";
import { ChromiumBanner } from "./components/ChromiumBanner.js";
import { ConflictBanner } from "./components/ConflictBanner.js";
import { Canvas } from "./components/Canvas.js";
import { EdgeInspector } from "./components/EdgeInspector.js";
import { NodeInspector } from "./components/NodeInspector.js";
import { MultiInspector } from "./components/MultiInspector.js";
import { InspectorDock } from "./components/InspectorDock.js";
import { StatusBar } from "./components/StatusBar.js";
import { SourcePanel } from "./components/SourcePanel.js";
import {
  applyClick,
  edgeIdsOf,
  nodeIdsOf,
  pruneSelection,
  visibleTarget,
  type SelectionTarget,
} from "./selectionVisibility.js";
import type { NodeId, ResolvedEdge, Vec2 } from "@archflow/core";
import { contentOffset, resolveOptions, toLayoutOptions } from "@archflow/layout";
import { getPanels, MIN_SUPPORTED_WIDTH, panelForShortcut, setPanelOpen, setViewportNarrow, subscribePanels, togglePanel } from "./panels.js";
import { modKeyBelongsToEditor, normalizeKey } from "./keys.js";
import { watchSystemTheme } from "./theme.js";
import { closeTopOverlay, escapeStep, overlayCount, yieldsToEditor } from "./escape.js";
import { Palette } from "./components/Palette.js";
import { planNodeCreation, resolvePaletteItem } from "./components/nodeCreation.js";
import { describeDeletion, planDeletion } from "./components/deletion.js";
import { describeAlign, describeSpacing, planAlign, planEvenSpacing, type AlignOp, type SpacingAxis } from "./components/alignment.js";
import { describeGroup, describeUngroup, describeUngroupLabel, groupScope, planGroup, planUngroup } from "./components/grouping.js";
import { countSiblingOverlaps, describeBake, describeNewOverlap, type BakePlan } from "./components/bake.js";
import { planCreationBake, planFreeMove, planResizeCommit } from "./components/freeMove.js";
import { describeDuplicate, planDuplicate } from "./components/duplicate.js";
import { describeNudge, planNudge } from "./components/nudgeMove.js";
import { nudgeForShortcut } from "./nudge.js";
import { createEditQueue, createNudgeCoalescer, type EditQueue, type NudgeJob } from "./editQueue.js";
import { planReparent } from "./components/reparent.js";
import { describeUnbake, planUnbake } from "./components/unbake.js";
import { armLayoutAnimation, capturePlacements } from "./components/layoutAnimation.js";
import { describeLayoutMode, planLayoutMode, type LayoutTarget } from "./components/layoutMode.js";
import { describeEdgeKind, planEdgeKind, planEdgeReverse } from "./components/edgeEdits.js";
import { describeWaypointCommit, planWaypointCommit } from "./components/waypointEdits.js";
import { describeLabelCommit, labelEditScope, planLabelCommit, type LabelEditEntry } from "./components/labelEditing.js";
import {
  cycleSibling,
  describeContext,
  exitContext,
  filterToContext,
  planContextEntry,
  pruneContext,
  resolveClick,
  selectAllInContext,
  type ContextId,
} from "./components/selectionContext.js";
import { alignForShortcut } from "./align.js";
import { cameraForShortcut, selectionBounds, type CameraCommand } from "./camera.js";
import { documentTitle } from "./unsaved.js";
import { createAutoSaver } from "./autoSave.js";
import { getSettings, subscribeSettings } from "./settings.js";
import { ShortcutSheet } from "./components/ShortcutSheet.js";
import { describeRename, planRename } from "./components/renameNode.js";
import { connectEscapeState } from "./components/connectDrag.js";
import { cycleKind, kindOptions, normalizeKind, DEFAULT_KIND, type ConnectMode } from "./components/edgeCreation.js";
import type { CanvasApiRef } from "./canvasApi.js";

const FIXTURE_NAME = "shop.en.arch.yaml";

/**
 * 소스 패널을 넓혀도 캔버스가 지키는 최소 폭(#87). 캔버스 셀의 하한(320)에서 **기본 40% 가 남기는
 * 캔버스 폭**(320 × 0.6 = 192)으로 정했다 — 그래서 기본 폭의 레이아웃은 어떤 창 크기에서도 예전과 같고,
 * 이 하한은 사용자가 넓힌 소스 패널만 좁은 창에서 양보시킨다.
 */
const CANVAS_MIN_WIDTH = 192;
const supportsFsAccess = typeof window !== "undefined" && typeof window.showOpenFilePicker === "function";

/**
 * 지금 포커스가 **캔버스 노드**에 있나 — `Tab` 가로채기와 `Esc` blur 의 조건(#78).
 *
 * 모듈 스코프 함수다(훅이 아니다): 이벤트 핸들러 안에서 그 순간의 DOM 을 물어야 하고, React 상태로
 * 들고 있으면 포커스와 상태가 한 프레임 어긋난다.
 */
function activeIsCanvasNode(): boolean {
  const el = document.activeElement as HTMLElement | null;
  return el !== null && el.classList?.contains("react-flow__node") === true;
}

function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * 명령형 편집의 진입점을 만든다 — 인자를 받아 본체(`once`)를 [[editQueue]] 에 세운다. 본체는 앞 편집이
 * 반영된 뒤 **실행 시점의 상태로** 계획하고 dispatch 를 `await` 해야 한다(기다리지 않으면 다음 작업이
 * 레이아웃 전에 시작해 줄이 무의미해진다).
 */
function useQueued<A extends unknown[]>(queue: EditQueue, once: (...args: A) => Promise<unknown>): (...args: A) => void {
  return useCallback((...args: A) => void queue.enqueue(() => once(...args)), [queue, once]);
}

export function App() {
  const [store, setStore] = useState<EditorStore>(() =>
    createEditorStore(new MemoryFilePort(FIXTURE_NAME, fixtureYaml)),
  );
  const snapshot = useEditorStore(store);
  // 패널 접힘은 uiStore 소관이다(04 §3.1) — 팔레트 248 / 인스펙터 304 / 소스 패널(§2.1),
  // localStorage 유지. 툴바도 같은 스토어를 직접 읽어 prop 으로 내려보내지 않는다.
  const panels = useSyncExternalStore(subscribePanels, getPanels);
  const settings = useSyncExternalStore(subscribeSettings, getSettings);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // 소스 패널의 미적용 후보 오류 수(§2.1) — null 이면 후보 없음/오류 없음. 배너·상태바가 쓴다.
  const [sourceErrors, setSourceErrors] = useState<number | null>(null);
  // 노드/엣지 인스펙터가 같은 오버레이 자리를 쓰므로 배타성을 상태 타입으로 못박는다.
  // §2.2 의 루프 차단(스펙 `origin: 'sync'`)은 **소스 패널 안의 1회성 플래그**로 처리한다 —
  // 여기 상태에 표식을 얹으면 그 선택이 영구히 "스크롤 금지" 로 굳는다.
  const [rawSelection, setRawSelection] = useState<readonly SelectionTarget[]>([]);
  /**
   * **선택 컨텍스트**(§3.3 · #61) — `null` = 루트. 선택과 **독립**이다: 선택을 지워도 스코프는 남고
   * (§3.1 *"빈 캔버스 클릭 → 선택 해제 (컨텍스트는 유지)"*), 컨텍스트를 옮겨도 선택은 그대로다.
   *
   * 스토어(`ViewState`)가 아니라 **여기**다. 컨텍스트는 문서에도 scene 계약에도 없는 순수 UI 상태이고,
   * `ViewState` 에 넣으면 컴파일 입력이 되어 컨텍스트를 옮길 때마다 scene 이 다시 만들어진다 —
   * 뷰 전환이 ELK 를 건너뛰도록 캐시를 깐 것(R37)과 반대 방향이다. 대신 **정리 책임은 같다**:
   * 아래 `contextId` 가 `pruneContext` 를 통과한 값이다(#75 의 `pruneActiveView` 와 같은 부류).
   */
  const [rawContextId, setRawContextId] = useState<ContextId>(null);
  /**
   * **라벨 제자리 편집 중인 노드**(§3.1 · #66) — `null` = 편집 안 함. 진입점이 넷이라(더블클릭 ·
   * `Enter` · `F2` · `Mod+G` 직후) 상태를 App 이 갖고 캔버스는 그것을 그린다.
   */
  const [editingLabelId, setEditingLabelId] = useState<NodeId | null>(null);
  /** 이름 편집 상태의 최신값 — 줄 뒤의 `Mod+G` 가 "누른 뒤에 이름 편집이 열렸는가" 를 본다. */
  const editingLabelRef = useRef<NodeId | null>(null);
  editingLabelRef.current = editingLabelId;

  /**
   * **선택의 단일 정본.** 화면에 없는 것은 선택이 아니다 — 노드가 사라지거나(undo·외부 변경)
   * 뷰 투영·collapse 로 숨으면 뺀다(scene 은 hidden 노드를 플래그만 달아 계속 담는다).
   *
   * 예전에는 이 파생이 **세 갈래**였고 서로 달랐다: 노드에만 가드가 있고 엣지는 무가드였으며,
   * 상태바에는 **가드 안 된 원본**을 넘겼다. 그래서 선택한 노드가 접히면 상태바는 "노드 1개 선택"
   * 인데 인스펙터는 "선택된 요소 없음" 이었다(실측). 다중 선택은 그 어긋남을 N배로 키우므로
   * 여기서 한 번만 계산해 **모든 소비자에게 같은 것**을 준다.
   */
  const selection = useMemo(
    () => pruneSelection(snapshot.scene, rawSelection),
    [snapshot.scene, rawSelection],
  );
  const selectedNodeIds = useMemo(() => nodeIdsOf(selection), [selection]);
  const selectedEdgeIds = useMemo(() => edgeIdsOf(selection), [selection]);
  /**
   * 살아 있는 컨텍스트. 문서가 바뀌면(삭제·undo·외부 리로드·접힘) 죽은 id 가 남을 수 있어 매번
   * 가장 가까운 유효 조상으로 내린다 — `pruneSelection` 과 같은 자리·같은 이유다.
   *
   * `doc` 을 함께 넘긴다: **지워진** 노드는 scene 에 없어서 조상을 scene 으로 물을 수 없다. 다만
   * 여기서 보는 `doc` 은 이미 삭제가 반영된 것이라 그 경우 루트로 떨어진다 — 안전한 폴백이고,
   * 컨텍스트를 한 칸 위로 살려 두는 것보다 "밖으로 나왔다" 가 더 정직하다(`selectionContext.test.ts`
   * 가 두 순서를 모두 고정해 둔다).
   */
  const contextId = useMemo(
    () => pruneContext(snapshot.doc, snapshot.scene, rawContextId),
    [snapshot.doc, snapshot.scene, rawContextId],
  );
  const setContextId = setRawContextId;
  /** 콜백을 안정 참조로 두기 위한 최신 컨텍스트(`selectionRef` 와 같은 이유). */
  const contextRef = useRef<ContextId>(contextId);
  contextRef.current = contextId;

  /** 정확히 하나일 때만 단일 인스펙터·리사이즈 핸들이 뜬다. */
  const soleNodeId = selection.length === 1 && selectedNodeIds.length === 1 ? selectedNodeIds[0]! : null;
  const soleEdgeId = selection.length === 1 && selectedEdgeIds.length === 1 ? selectedEdgeIds[0]! : null;

  const setSelection = useCallback(
    (t: SelectionTarget | null) => setRawSelection(t === null ? [] : [t]),
    [],
  );
  /**
   * 클릭 한 번의 결과(§3.1). `null` = 빈 캔버스 클릭 → 선택 해제.
   *
   * **`null` 을 받는 것이 계약이다** — Canvas 의 `onPaneClick` 과 러버밴드 흡수기가 그것을 보낸다.
   * 처음에 그 분기를 빼먹었더니 빈 캔버스를 누르는 순간 `applyClick` 이 `null.kind` 를 읽고
   * **앱 전체가 백지가 됐다**(실브라우저 실측 — 유닛 테스트는 순수 함수만 봐서 못 잡았다).
   *
   * **#61 부터 히트한 것이 곧 대상이 아니다.** `resolveClick` 이 §3.1 의 *"현재 선택 컨텍스트의
   * 직계 자식 중 최상단"* 으로 끌어올리고, 컨텍스트 밖이면 §3.3 대로 컨텍스트를 그 요소의 부모로
   * 옮긴다. `deep`(`Alt+클릭`, R42)만 그 규칙을 건너뛴다. 캔버스가 아니라 **여기서** 푸는 이유는
   * 아웃라인·소스 동기화 같은 다른 선택 경로가 같은 규칙을 타면 안 되기 때문이다 — 그쪽은 정의를
   * 직접 가리키므로 스코프로 끌어올리면 사용자가 고른 것과 다른 것이 선택된다.
   */
  const clickSelect = useCallback(
    (t: SelectionTarget | null, additive = false, deep = false) => {
      if (t === null) {
        setRawSelection([]); // 빈 캔버스 클릭 — §3.1 "선택 해제 (컨텍스트는 유지)"
        return;
      }
      const r = resolveClick({ scene: store.getState().scene, contextId: contextRef.current, hit: t, deep });
      if (r.contextChanged) setContextId(r.contextId);
      setRawSelection((cur) => applyClick(cur, r.target, additive));
    },
    [store],
  );
  /**
   * 러버밴드 결과 — 한 번에 교체한다(토글을 N번 부르면 setState 가 N번 돈다).
   *
   * §3.1 은 밴드를 *"현재 컨텍스트의 직계 자식 중 교차"* 로 정의한다. RF 는 깊이를 안 가리고 주므로
   * (실측) 여기서 **필터**한다 — 승격이 아니다(`filterToContext` 주석: 승격하면 N→1 로 붕괴한다).
   */
  const selectMany = useCallback(
    (ids: readonly string[]) => {
      const raw = ids.map((id) => ({ kind: "node", id }) as SelectionTarget);
      setRawSelection(filterToContext(store.getState().scene, contextRef.current, raw));
    },
    [store],
  );
  const selectNode = useCallback((id: string | null) => setSelection(id ? { kind: "node", id } : null), [setSelection]);
  /**
   * 최신 선택 — 콜백을 `[store]` 로 고정하기 위한 ref. `createFromPalette` 가 `store.getState()` 를
   * 읽는 것과 같은 이유다(안정 참조여야 `memo` 한 자식이 드래그 중 리렌더를 피한다).
   */
  const selectionRef = useRef<readonly SelectionTarget[]>(selection);
  selectionRef.current = selection;

  /**
   * **명령형 편집의 줄**([[editQueue]]). 복제·미세 이동·팔레트 생성·삭제·그룹·정렬처럼 한 번의 입력이
   * 한 번의 편집인 명령은 앞 편집이 반영된 **뒤의** 상태로 계획해야 한다. 계획이 읽는 model·scene 은
   * `dispatch` 뒤 비동기 `recompute` 가 끝나야 갱신되므로, 연타한 두 번째 입력이 옛 상태로 계획하면
   * 이동이 사라지고(화살표 3번 → 1px) 같은 id 가 두 번 쓰이며(E202 — `Mod+D`·`Mod+G`·팔레트) 이미 지운
   * 것을 또 지우려 한다(E999 — `Delete`·`Mod+Shift+G`). 모두 실측이다(2026-09-30).
   *
   * 규칙은 하나다: **줄 뒤의 작업은, 앞 편집이 끝난 뒤에 그 입력이 들어왔을 때와 똑같이 동작한다.**
   * 그래서 대상은 실행 시점에 다시 확인하고(사라진 것은 빼고, 남는 것이 없으면 조용히 끝낸다), 선택을
   * 바꾸는 작업은 `selectNow` 로 ref 까지 즉시 맞춘다.
   *
   * 제스처 끝(드래그·리사이즈·경유점)과 타이핑 커밋(인스펙터·라벨·소스 패널)은 줄에 세우지 않는다 —
   * 한 동작에 한 번이라 연타 조건이 생기지 않는다.
   */
  const [editQueue] = useState(createEditQueue);
  /**
   * 선택을 **지금** 바꾼다 — state 와 ref 를 함께. ref 는 렌더에서 갱신되는데 줄의 다음 작업은 렌더보다
   * 먼저 돌 수 있어서, state 만 바꾸면 다음 작업이 옛 선택을 읽는다(연타한 `Mod+D` 가 원본을 다시
   * 복제해 첫 사본과 같은 자리에 겹쳤다).
   */
  const selectNow = useCallback((next: readonly SelectionTarget[]) => {
    setRawSelection(next);
    selectionRef.current = next;
  }, []);

  /**
   * 팔레트 항목 → 문서에 노드 추가(§1.3). 정책은 `planNodeCreation` 이 갖고 있고 여기서는
   * **적용과 선택**만 한다 — 같은 정책을 요구하는 미구현 기능이 넷이라(캔버스 reparent·아웃라인
   * 재부모화·복제·그룹으로 묶기) 조립을 UI 층에 두면 그때 복붙이 생긴다.
   *
   * `snapshot` 을 클로저로 잡지 않고 `store.getState()` 를 읽는다 — 그러면 deps 가 `[store]` 로
   * 고정돼 이 콜백이 안정 참조가 되고, 팔레트가 `memo` 로 노드 드래그 중(60프레임/초) 리렌더를
   * 피할 수 있다(항목 5개면 무해하지만 아이콘 카탈로그 200개가 붙으면 프레임당 순수 낭비다).
   */
  const createFromPaletteOnce = useCallback(
    async (item: NonNullable<ReturnType<typeof resolvePaletteItem>>, at: Vec2 | null) => {
      const { model, scene } = store.getState();
      const plan = planNodeCreation({
        model,
        scene,
        item,
        at,
        toRelative: (parentId, absolute) => store.toRelativePositionIn(parentId, absolute),
      });
      /**
       * **생성도 형제를 굳힌다**(#81). 새 노드가 ELK 입력에 들어가는 것만으로 기존 형제가
       * 재배치된다 — 부모가 auto 여도 그렇다(그 컨테이너의 auto 크기가 위로 번져 free 조상
       * 레벨을 흔든다, 실측 +112px). `bakeScan` 이 auto 레벨 자체는 건너뛰므로 죽은 좌표는
       * 생기지 않는다. 굳히는 것은 **기존 형제**이지 새 노드가 아니다.
       */
      const bake = planCreationBake({
        model,
        scene,
        writable: store.getState().writableNodes,
        parentId: plan.parentId,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      if (!(await store.dispatch([...bake.ops, ...plan.ops]))) return;
      const msg = describeBake(bake);
      if (msg !== null) announceRef.current(msg);
      selectNow([{ kind: "node", id: plan.id }]);
    },
    [store, selectNow],
  );
  const createFromPalette = useCallback(
    (key: string, dropAt: Vec2 | null) => {
      const item = resolvePaletteItem(key);
      if (item === null) return;
      // 클릭은 §1.3 대로 **뷰포트 중앙**에 만든다 — 좌표를 안 주면 ELK 가 어딘가에 놓아서
      // "방금 만든 노드가 어디 갔지" 가 된다(기존 18노드 사이에 끼면 화면 밖일 수 있다).
      // 자리는 **누른 시점**에 정한다 — 줄에서 기다리는 사이 화면을 옮겨도 누른 그 화면의 중심이다.
      const at = dropAt ?? canvasApiRef.current?.viewportCenter() ?? null;
      void editQueue.enqueue(() => createFromPaletteOnce(item, at));
    },
    [editQueue, createFromPaletteOnce],
  );
  /**
   * 삭제(#54) — 정책은 `planNodeDeletion`/`planEdgeDeletion` 이 갖고 여기서는 **적용·선택 해제·
   * 알림**만 한다. 세 트리거(키·인스펙터 버튼·미래의 아웃라인 메뉴)가 같은 함수를 쓴다.
   *
   * 결과를 **사후 배너**로 알린다. 이 앱에는 모달·다이얼로그 프리미티브가 하나도 없고(§4.2 의 경고
   * 모달은 스펙에만 있다) 삭제 하나를 위해 그것을 새로 만드는 것보다, 되돌리기가 원자적인 이 리포의
   * 기준("되돌릴 수 있는 쪽")에 맞게 **하고 나서 무슨 일이 일어났는지 말하는** 편이 낫다.
   * 예외가 하나 있다 — 뷰를 다시 쓰면 그 뷰의 주석은 undo 로도 돌아오지 않으므로 배너가 그렇게 적는다.
   */
  const [notice, setNotice] = useState<{ text: string; seq: number } | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const announce = useCallback((text: string) => {
    setNotice((cur) => ({ text, seq: (cur?.seq ?? 0) + 1 }));
    if (noticeTimer.current !== null) clearTimeout(noticeTimer.current);
    // 되돌리기 안내를 읽을 시간이 필요하다 — 연결 거부 토스트(2.2초)보다 길게 둔다.
    noticeTimer.current = setTimeout(() => setNotice(null), 7000);
  }, []);
  useEffect(() => () => { if (noticeTimer.current !== null) clearTimeout(noticeTimer.current); }, []);
  /**
   * `announce` 를 **자기보다 위에서 선언된 콜백**이 쓰기 위한 통로. 팔레트 생성이 그렇다 — 배치
   * 순서를 바꾸면 그 위의 다른 의존이 깨지므로, 훅 순서를 건드리지 않는 ref 우회를 쓴다.
   */
  const announceRef = useRef(announce);
  announceRef.current = announce;

  /**
   * **앵커 공유가 끊겼다**(ADR 0006 Phase 2). 인스펙터에서 [이 자리만] 을 고른 결과일 수도 있고,
   * 캔버스 드래그·리사이즈·재부모화처럼 **고를 UI 가 없는 경로**가 기본 정책으로 그렇게 한 것일
   * 수도 있다. 어느 쪽이든 화면에는 안 보이는 변화라(다른 노드가 옛 값으로 굳는다) 알려야 한다.
   *
   * 반대쪽([공유 전부])은 알리지 않는다 — 사용자가 방금 그것을 눌렀고 결과가 화면에 다 보인다.
   */
  const announcedBreak = useRef(0);
  const sharingBreak = snapshot.sharingBreak;
  useEffect(() => {
    if (sharingBreak === null || sharingBreak.seq === announcedBreak.current) return;
    announcedBreak.current = sharingBreak.seq;
    announce(`YAML anchor sharing was broken; ${plural(sharingBreak.count, "other place keeps", "other places keep")} the old value · Mod+Z to undo`);
  }, [sharingBreak, announce]);

  /**
   * **좌표 유지 병합이 일부를 버렸다**(R32 `coords`). 같은 이유로 알린다 — 사용자는 "내 좌표를
   * 지켰다" 고 믿는데, 파일 쪽에서 부모가 바뀐 노드의 좌표는 다른 프레임의 값이라 버려진다.
   */
  const announcedDropped = useRef(0);
  const coordsDropped = snapshot.coordsDropped;
  useEffect(() => {
    if (coordsDropped === null || coordsDropped.seq === announcedDropped.current) return;
    announcedDropped.current = coordsDropped.seq;
    announce(`Dropped ${plural(coordsDropped.count, "position")} because the parent changed in the file; those nodes follow the file's layout`);
  }, [coordsDropped, announce]);

  const deleteSelectionOnce = useCallback(
    async (targets: readonly SelectionTarget[]) => {
      const { model, scene } = store.getState();
      // 앞 편집(연타한 `Delete`)이 이미 지운 것은 선택이 아니다 — 간격을 두고 눌렀다면 선택이 비어
      // 아무 일도 없었을 것이므로, 남는 것이 없으면 조용히 끝낸다.
      const live = pruneSelection(scene, targets);
      if (live.length === 0) return;
      // **합집합을 한 번에** 계획한다 — 대상마다 부르고 이어 붙이면 뷰 op 두 개가 서로를 덮어
      // 성공한 얼굴로 E205 문서를 만든다(`planDeletion` 주석의 표 참조).
      const plan = planDeletion({
        model,
        scene,
        nodeIds: nodeIdsOf(live),
        edgeIds: edgeIdsOf(live),
      });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      // **적용됐을 때만** 알린다 — 앵커 가드 같은 io 거부는 던지지 않고 `opError` 로 표시되므로,
      // 성공을 전제하면 "삭제됨" 배너가 거짓말을 한다(실브라우저에서 실측).
      await store.dispatch(plan.ops).then((applied) => {
        if (!applied) return; // 이유는 진단 패널의 E999 가 말한다
        selectNow([]);
        announce(describeDeletion(plan));
      });
    },
    [store, announce, selectNow],
  );
  const deleteSelection = useQueued(editQueue, deleteSelectionOnce);

  /**
   * 정렬·분산(§4.2 · #58) — `deleteSelection` 과 **같은 모양**이다: 정책은 `planAlign` 이 갖고
   * 여기서는 적용·알림만 한다.
   *
   * 배너가 **bake 를 알린다**. 정렬은 선택분뿐 아니라 조상 체인의 좌표까지 문서에 고정하는데,
   * 그것은 화면에 안 보이면서 되돌리기 어려운 변화다(그 그룹이 영구히 핀이 되어 자동 배치의
   * 겹침 회피를 잃는다). 겹친 쌍도 함께 센다 — 정렬은 한 축만 맞추므로 겹침이 정상 결과다.
   */
  const alignSelectionOnce = useCallback(
    async (op: AlignOp) => {
      const { model, scene, writableNodes } = store.getState();
      const plan = planAlign({
        model,
        scene,
        writable: writableNodes,
        targets: pruneSelection(scene, selectionRef.current),
        op,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      if (plan.ops.length === 0) return; // 이미 정렬돼 있다 — 빈 배너를 띄우지 않는다
      await store.dispatch(plan.ops).then((applied) => {
        if (!applied) return; // 이유는 진단 패널의 E999 가 말한다
        announce(describeAlign(plan));
      });
    },
    [store, announce],
  );
  const alignSelection = useQueued(editQueue, alignSelectionOnce);

  /**
   * 라벨 제자리 편집 시작(#66) — 진입점 넷이 모두 이 하나를 부른다. 자격 판정은 경로마다 다르므로
   * `entry` 를 함께 넘긴다([[labelEditing]] 의 표 참조).
   *
   * 거부는 **배너로 말한다** — 컨테이너를 더블클릭했는데 아무 일도 안 나면 사용자는 그것이 금지인지
   * 고장인지 알 수 없다. 다만 `dblclick` 경로의 컨테이너 거부는 **조용히 넘긴다**: 그 제스처는 이미
   * 컨텍스트 진입이 처리했으므로(R24) 배너를 띄우면 성공한 동작에 대해 거부 문구가 뜬다.
   */
  const beginLabelEdit = useCallback(
    (nodeId: NodeId, entry: LabelEditEntry) => {
      const { model, scene } = store.getState();
      const r = labelEditScope({ model, scene, nodeId, entry });
      if (!r.ok) {
        if (!(entry === "dblclick" && r.reason === "container")) announce(r.message);
        return;
      }
      setEditingLabelId(r.nodeId);
      editingLabelRef.current = r.nodeId; // 렌더 전에 도는 줄의 다음 작업이 보게
    },
    [store, announce],
  );

  /** 취소 — 값을 버리고 닫는다(`Esc`). */
  const cancelLabelEdit = useCallback(() => setEditingLabelId(null), []);

  /** 커밋 — 값이 같으면 op 이 없다(`planLabelCommit`). 편집칸은 어느 쪽이든 닫는다. */
  const commitLabel = useCallback(
    (nodeId: NodeId, next: string) => {
      setEditingLabelId(null);
      const ops = planLabelCommit({ model: store.getState().model, nodeId, next });
      if (ops.length === 0) return;
      void store.dispatch(ops).then((applied) => {
        if (applied) announce(describeLabelCommit(nodeId, next));
      });
    },
    [store, announce],
  );

  /**
   * §3.3 컨텍스트 진입 — 더블클릭(캔버스)과 `Enter`(키보드)가 같이 쓴다. 거부는 배너로 말한다.
   *
   * **진입이 선택을 지운다.** 들어간 스코프의 직계 자식이 새 선택 대상인데, 방금 고른 것(= 들어간
   * 그 컨테이너)은 이제 **밖**에 있다. 남겨 두면 인스펙터가 스코프 밖 요소를 편집하게 되고, `Tab`
   * 의 기준점도 컨텍스트 밖을 가리켜 첫 순환이 엉뚱한 데서 시작한다.
   */
  const enterContextAt = useCallback(
    (nodeId: string) => {
      const { scene } = store.getState();
      const plan = planContextEntry({ scene, contextId: contextRef.current, hitId: nodeId });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      setContextId(plan.contextId);
      // §3.1 *"진입 후 그 안에서 커서 아래 자식 선택"* — 없으면 해제(진입한 컨테이너 자신을 눌렀을 때).
      setRawSelection(plan.select === null ? [] : [plan.select]);
      announce(describeContext(scene, plan.contextId));
    },
    [store, announce],
  );

  /** §1.4 브레드크럼 세그먼트 클릭 = 그 스코프로 복귀. `null` = 루트. 선택은 스코프 밖이 되므로 비운다. */
  const jumpToContext = useCallback(
    (next: ContextId) => {
      setContextId(next);
      setRawSelection([]);
      announce(describeContext(store.getState().scene, next));
    },
    [store, announce],
  );

  /**
   * 경유점 커밋(§8.3 · #65) — 필요하면 **엔드포인트 좌표를 함께 고정한다**.
   *
   * `waypoints` 는 절대좌표라 엔드포인트가 자동배치면 재배치마다 어긋난다(스펙은 그 경우 무시 +
   * W308). 무시만 하면 출하된 편집 기능이 거의 못 쓰이므로(실측: 픽스처 14개 중 유효 1개) 커밋이
   * 그 전제를 만들어 준다 — #58 의 정렬이 좌표를 쓰기 전에 bake 하는 것과 같은 이유·같은 함수다.
   */
  const commitWaypoints = useCallback(
    (edgeId: string, waypoints: readonly Vec2[] | undefined) => {
      const { model, scene, writableNodes } = store.getState();
      const plan = planWaypointCommit({
        model,
        scene,
        writable: writableNodes,
        edgeId,
        waypoints,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      void store.dispatch(plan.ops).then((applied) => {
        if (!applied) return;
        const msg = describeWaypointCommit(plan);
        if (msg !== null) announce(msg);
      });
    },
    [store, announce],
  );

  /**
   * 엣지 kind 일괄 변경(§8.2 · #60) — `alignSelection` 과 같은 모양이다.
   *
   * 대상은 선택된 씬 엣지들의 `sources` 합집합이다(§4.4 병합) — "선 2개 선택" 이 문서 엣지 5개일
   * 수 있다. 판정은 **대상마다** 하므로 이미 그 kind 인 것은 op 이 나가지 않는다([[edgeEdits]]).
   */
  const pickEdgeKindOnce = useCallback(
    async (kind: string) => {
      const { model, scene } = store.getState();
      const plan = planEdgeKind({ model, scene, targets: pruneSelection(scene, selectionRef.current), kind });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      await store.dispatch(plan.ops).then((applied) => {
        if (!applied) return;
        announce(describeEdgeKind(plan));
      });
    },
    [store, announce],
  );
  const pickEdgeKind = useQueued(editQueue, pickEdgeKindOnce);

  /**
   * 간격 균등(§4.2 · #62) — `alignSelection` 과 같은 모양이다. 분산이 축퇴하는(폭 합이 범위보다 큰)
   * 그룹의 유일한 구제책이라 스펙이 분산 옆에 따로 뒀고, 실측상 픽스처의 free 그룹 전부가 그 경우다.
   */
  const evenSpacingOnce = useCallback(
    async (axis: SpacingAxis, gap: number) => {
      const { model, scene, writableNodes } = store.getState();
      const plan = planEvenSpacing({
        model,
        scene,
        writable: writableNodes,
        targets: pruneSelection(scene, selectionRef.current),
        axis,
        gap,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      if (plan.ops.length === 0) return; // 이미 그 간격이고 굳힐 것도 없다 — 빈 배너를 띄우지 않는다
      await store.dispatch(plan.ops).then((applied) => {
        if (!applied) return;
        announce(describeSpacing(plan));
      });
    },
    [store, announce],
  );
  const evenSpacing = useQueued(editQueue, evenSpacingOnce);


  /**
   * **위치 제스처 커밋**(#81) — 드래그·재부모화·리사이즈. 셋 다 같은 계약이다: 좌표를 쓰기 전에
   * 흔들릴 형제를 굳히고(bake), 한 배열로 보내 undo 1회에 함께 되돌아가게 하고, **적용된 뒤에만**
   * 배너를 띄운다. 캔버스는 기하만 주고 정책은 여기 있다(`commitWaypoints` 와 같은 모양).
   *
   * 배너 우선순위: **공유 끊김이 먼저다**(앵커 전개는 화면에 안 보이는 결과라 더 놀랍다). 스토어가
   * `sharingBreak` 으로 따로 알리므로 여기서는 bake 문장만 낸다 — 같은 7초 슬롯을 다투지 않도록
   * `announce` 는 마지막 것이 이긴다는 성질을 그대로 쓴다(공유 끊김 effect 가 나중에 돈다).
   */
  const bakeAnnouncer = useCallback(
    (bake: BakePlan, level: string | null, extra: string | null = null) => {
      // 커밋 **전** 겹침 수를 잡아 둔다 — 늘었을 때만 말한다(원래 겹쳐 있던 것은 이 제스처 탓이 아니다).
      const { model, scene } = store.getState();
      const before = countSiblingOverlaps(model, scene, level);
      return (applied: boolean) => {
        if (!applied) return false;
        const next = store.getState();
        // `announce` 는 슬롯이 **하나**다 — 두 번 부르면 앞 문장이 사라진다. 그래서 호출자의
        // 문구(`extra`)도 여기서 한 줄로 합친다(초기 배선이 두 번 불러 bake 문구를 잃었다).
        const parts = [extra, describeBake(bake), describeNewOverlap(before, countSiblingOverlaps(next.model, next.scene, level))];
        const msg = parts.filter((x): x is string => x !== null).join("  ");
        if (msg !== "") announce(msg);
        return true;
      };
    },
    [store, announce],
  );

  /** 이 노드가 속한 레벨 — 겹침을 재는 단위다(형제끼리만 비교한다). */
  const levelOf = useCallback(
    (nodeId: string) => store.getState().model?.nodes.get(nodeId)?.parentId ?? null,
    [store],
  );

  /**
   * 복제(§9.1 `Mod+D` · R25 `Alt+드래그`) — 정책은 `planDuplicate` 가 갖고 여기서는 **적용·선택
   * 이동·알림**만 한다. 두 트리거가 같은 함수를 쓴다.
   *
   * **생성과 같은 계약을 탄다**: 사본이 ELK 입력에 들어가면 기존 형제가 재배치되므로 그 레벨을
   * 굳히고(`planCreationBake`), 겹침이 늘면 예보한다(#64). 선택을 사본으로 옮기는 것은 팔레트
   * 생성과 같다 — 방금 만든 것을 바로 옮기거나 고칠 수 있어야 한다.
   *
   * 레벨은 **플래너가 돌려준다**(`plan.level`). 사본 id 로 `levelOf` 를 부르면 그 노드는 아직 문서에
   * 없어서 늘 루트가 나온다 — 처음 배선이 그 함정에 빠졌다.
   *
   * **직접 부르지 않는다** — 아래 `duplicateSelection` 이 [[editQueue]] 에 세워서 부른다.
   */
  const duplicateOnce = useCallback(
    async (targets: readonly SelectionTarget[], opts: { at?: Vec2 | null; parentId?: NodeId | null }) => {
      const { model, scene, writableNodes } = store.getState();
      const plan = planDuplicate({
        model,
        scene,
        targets,
        ...(opts.at === undefined ? {} : { at: opts.at }),
        ...(opts.parentId === undefined ? {} : { parentId: opts.parentId }),
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      const note = describeDuplicate(plan);
      if (plan.ops.length === 0) {
        if (note !== null) announce(note);
        return;
      }
      const bake = planCreationBake({
        model,
        scene,
        writable: writableNodes,
        parentId: plan.level,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      const report = bakeAnnouncer(bake, plan.level, note);
      if (!report(await store.dispatch([...bake.ops, ...plan.ops]))) return;
      // 연타한 `Mod+D` 는 줄의 다음 작업이 **사본을** 이어서 복제한다(draw.io·Figma 의 계단식 복제).
      selectNow(plan.ids.map((id) => ({ kind: "node", id }) as SelectionTarget));
    },
    [store, announce, bakeAnnouncer, selectNow],
  );

  /** 복제 진입점. `targets` 가 `null` 이면 **실행 시점의** 선택을 쓴다 — 연타한 `Mod+D` 가 사본을 잇는다. */
  const duplicateSelection = useCallback(
    (targets: readonly SelectionTarget[] | null, opts: { at?: Vec2 | null; parentId?: NodeId | null } = {}) => {
      void editQueue.enqueue(() => duplicateOnce(targets ?? selectionRef.current, opts));
    },
    [editQueue, duplicateOnce],
  );

  /**
   * 키보드 미세 이동(§4.4) — free 부모는 좌표, auto 부모는 순서. 갈래는 `planNudge` 가 정한다.
   *
   * 좌표를 쓰는 경우에만 bake 를 붙인다 — 순서 이동은 좌표를 안 건드리므로 형제를 굳힐 이유가 없다
   * (오히려 굳히면 순서 변경 하나가 문서에 좌표 N개를 남긴다).
   *
   * **직접 부르지 않는다** — 아래 `nudgeSelection` 이 연타를 합쳐 [[editQueue]] 에 세운다.
   */
  const nudgeOnce = useCallback(
    async (job: Readonly<NudgeJob>) => {
      const { model, scene, writableNodes } = store.getState();
      const targets = job.targets;
      const plan = planNudge({
        model,
        scene,
        targets,
        dir: job.dir,
        step: job.step,
        times: job.times,
        writable: writableNodes,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      const note = describeNudge(plan);
      if (plan.ops.length === 0) {
        if (note !== null) announce(note);
        return;
      }
      const level = targets[0]?.kind === "node" ? levelOf(targets[0].id) : null;
      const bake = plan.wrotePosition
        ? planCreationBake({
            model,
            scene,
            writable: writableNodes,
            parentId: level,
            toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
          })
        : ({ ops: [], bakedCount: 0, skipped: [] } satisfies BakePlan);
      const report = bakeAnnouncer(bake, level, note);
      report(await store.dispatch([...bake.ops, ...plan.ops]));
    },
    [store, announce, bakeAnnouncer, levelOf],
  );

  /**
   * 미세 이동 입력기 — 키 입력 하나를 받는다. **한 번만 만든다**: 다시 만들면 합치던 대기 작업을 잃는다.
   * 그래서 최신 `nudgeOnce` 는 ref 로 넘긴다.
   */
  const nudgeOnceRef = useRef(nudgeOnce);
  nudgeOnceRef.current = nudgeOnce;
  const [nudgeSelection] = useState(() => createNudgeCoalescer(editQueue, (job) => nudgeOnceRef.current(job)));

  const commitMove = useCallback(
    async (nodeId: string, absolute: Vec2): Promise<boolean> => {
      const { model, scene, writableNodes } = store.getState();
      const plan = planFreeMove({
        model,
        scene,
        writable: writableNodes,
        nodeId,
        absolute,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      // `noop`(제자리)은 조용히 넘긴다 — 0px 드래그에 배너를 띄우면 소음이다.
      if (!plan.ok) return false;
      return store.dispatch(plan.ops).then(bakeAnnouncer(plan.bake, levelOf(nodeId)));
    },
    [store, bakeAnnouncer, levelOf],
  );

  const commitReparent = useCallback(
    async (nodeId: string, parentId: string | null, index: number | undefined, anchor: Vec2): Promise<boolean> => {
      const { model, scene, writableNodes } = store.getState();
      const plan = planReparent({
        model,
        scene,
        writable: writableNodes,
        nodeId,
        parentId,
        ...(index === undefined ? {} : { index }),
        anchor,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      if (!plan.ok) {
        // 제자리(`noop`)는 정상 결과다 — 거부 문구를 띄우지 않는다.
        if (plan.reason !== "noop") announce(plan.message);
        return false;
      }
      return store.dispatch(plan.ops).then(bakeAnnouncer(plan.bake, parentId));
    },
    [store, announce, bakeAnnouncer],
  );

  const commitResize = useCallback(
    async (nodeId: string, size: { w: number; h: number } | null, origin: Vec2 | null): Promise<boolean> => {
      const { model, scene, writableNodes } = store.getState();
      const plan = planResizeCommit({
        model,
        scene,
        writable: writableNodes,
        nodeId,
        sizeOp: size === null ? null : { op: "node.set", id: nodeId, field: "size", value: size },
        origin,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      if (!plan.ok) return false;
      return store.dispatch(plan.ops).then(bakeAnnouncer(plan.bake, levelOf(nodeId)));
    },
    [store, bakeAnnouncer, levelOf],
  );

  /**
   * 자동배치로 되돌리기(#81-D) — bake 의 반대쪽. 이것이 없으면 bake 가 편도 티켓이다.
   */
  const unbakeOnce = useCallback(
    async (nodeId: string, scope: "self" | "children") => {
      if (!store.getState().model?.nodes.has(nodeId)) return; // 앞 편집이 노드를 지웠다
      const plan = planUnbake({ model: store.getState().model, nodeId, scope });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      await store.dispatch(plan.ops).then((applied) => {
        if (applied) announce(describeUnbake(plan));
      });
    },
    [store, announce],
  );
  const unbake = useQueued(editQueue, unbakeOnce);

  const announceStaleDrag = useCallback(() => {
    announce("The move was canceled because the file changed while you were dragging. Drag again");
  }, [announce]);

  /**
   * 배치 변환(§4.3 · #63) — `alignSelection` 과 같은 모양이다. 정책은 `planLayoutMode` 가 갖고
   * **세 진입점이 그것을 공유한다**: 툴바 `배치 ▾`(§4.2) · 인스펙터 `레이아웃` mode 세그먼트(§1.5) ·
   * 다중선택 인스펙터. 커맨드 팔레트(§4.3 의 세 번째 진입점)는 `Mod+K` 자체가 미구현이라 범위 밖이다.
   *
   * 다중선택 경로는 컨테이너를 새로 만들므로(§4.3:570) 묶기와 같은 마무리를 한다 — 그것을 선택하고
   * 인스펙터를 열어 라벨을 고칠 수 있게 한다(`groupSelection` 의 주석과 같은 이유, 포커스는 안 준다).
   */
  const pickLayoutModeOnce = useCallback(
    async (target: LayoutTarget) => {
      const { model, scene, doc, writableNodes } = store.getState();
      const plan = planLayoutMode({
        model,
        scene,
        writable: writableNodes,
        targets: pruneSelection(scene, selectionRef.current),
        target,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
        contentOffsetOf: (def) => contentOffset(def, resolveOptions(toLayoutOptions(doc?.defaults?.layout))),
      });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      // 변환 애니메이션(§4.3 · #73) — **지금 화면의 자리**를 떠 둔다. Canvas 가 다음 스냅샷에서
      // 그것을 출발점으로 200ms 를 연출한다. 거부된 변환은 여기까지 오지 않으므로 무장도 없다.
      armLayoutAnimation(capturePlacements(scene));
      await store.dispatch(plan.ops).then((applied) => {
        if (!applied) return;
        if (plan.created) {
          selectNow([{ kind: "node", id: plan.containerId }]);
          setPanelOpen("inspector", true);
        }
        announce(describeLayoutMode(plan));
      });
    },
    [store, announce, selectNow],
  );
  const pickLayoutMode = useQueued(editQueue, pickLayoutModeOnce);

  /**
   * 그룹으로 묶기 / 그룹 해제(§4.2 · #59) — `alignSelection` 과 같은 모양이다.
   *
   * 묶기는 `node.wrap` 하나다(#67 — 그 전에는 io 가 그 op 를 던져 기존 op 로 합성했다). 해제는 엣지·뷰
   * 연쇄가 필요해 `node.unwrap` 이 아니라 이동 + `planDeletion` 이다([[grouping]] `planUngroup`).
   *
   * 묶은 뒤 그 컨테이너를 **선택하고 인스펙터를 연다** — 스펙(§4.2)은 *"라벨 인라인 편집 즉시
   * 진입"* 을 요구하는데 이 리포에 인라인 편집 프리미티브가 **하나도 없다**(#66). 03-ux §1.3 이
   * 이미 같은 결을 관례로 적어 뒀다: *"만든 뒤 곧바로 선택해 인스펙터에서 라벨을 바로 고칠 수
   * 있게 한다"*.
   *
   * **라벨 입력에 포커스까지 주지는 않는다.** 그러면 바로 이어지는 `Mod+Z` 가 스토어가 아니라
   * 브라우저의 **입력 undo** 로 가서(이 파일의 Mod 핸들러가 `INPUT` 을 조기 반환한다) 방금 만든
   * 그룹을 못 되돌린다 — 배너가 그 자리에서 `Mod+Z 로 되돌리기` 라고 말하는데 그것이 거짓이 된다.
   * 되돌리기가 이 리포의 안전망이므로 포커스 편의보다 앞선다.
   */
  const groupSelectionOnce = useCallback(async (editingAtPress: NodeId | null) => {
    // 누른 뒤에 이름 편집이 열렸으면 양보한다 — 간격을 두고 눌렀다면 두 번째 `Mod+G` 는 방금 연 이름
    // 입력칸으로 갔을 것이다([[keys]] `modKeyBelongsToEditor`). 연타의 두 번째가 줄 뒤에서 그 뜻을 지킨다.
    if (editingLabelRef.current !== editingAtPress) return;
    const { model, scene, doc, writableNodes } = store.getState();
    const plan = planGroup({
      model,
      scene,
      writable: writableNodes,
      targets: pruneSelection(scene, selectionRef.current),
      toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      contentOffsetOf: (def) => contentOffset(def, resolveOptions(toLayoutOptions(doc?.defaults?.layout))),
    });
    if (!plan.ok) {
      announce(plan.message);
      return;
    }
    await store.dispatch(plan.ops).then((applied) => {
      if (!applied) return;
      selectNow([{ kind: "node", id: plan.containerId }]);
      setPanelOpen("inspector", true);
      announce(describeGroup(plan));
      // §4.2:587 *"라벨 인라인 편집 즉시 진입"* — 새 컨테이너의 이름이 기본값이라 바로 고치게 한다.
      // #59 는 이 자리를 "선택 + 인스펙터 열기" 까지만 메웠고 #66 이 나머지를 채운다.
      beginLabelEdit(plan.containerId, "group");
    });
  }, [store, announce, selectNow, beginLabelEdit]);
  const groupSelection = useCallback(() => {
    const editingAtPress = editingLabelRef.current;
    void editQueue.enqueue(() => groupSelectionOnce(editingAtPress));
  }, [editQueue, groupSelectionOnce]);

  const ungroupSelectionOnce = useCallback(
    async (containerId: string) => {
      const { model, scene, doc } = store.getState();
      if (!model?.nodes.has(containerId)) return; // 앞 편집(연타한 `Mod+Shift+G`)이 이미 풀었다
      const plan = planUngroup({
        model,
        scene,
        doc,
        containerId,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      await store.dispatch(plan.ops).then((applied) => {
        if (!applied) return;
        selectNow([]);
        announce(describeUngroup(plan));
      });
    },
    [store, announce, selectNow],
  );
  const ungroupSelection = useQueued(editQueue, ungroupSelectionOnce);

  /** 해제 버튼 라벨 — 누르기 전에 연쇄를 밝힌다(#54 의 관례, 모달이 없으므로). */
  const ungroupLabelFor = (containerId: string): string => {
    const { model, scene, doc } = store.getState();
    return describeUngroupLabel(
      planUngroup({
        model,
        scene,
        doc,
        containerId,
        toRelativeIn: (pid, abs) => store.toRelativePositionIn(pid, abs),
      }),
    );
  };

  /**
   * 뷰 삭제(#54) — 연쇄가 없다(뷰는 아무도 가리키지 않는다). 대신 **활성 뷰였다면 `전체` 로
   * 되돌려야 한다**: `view.remove` 는 문서 op 라 `viewState.activeViewId` 를 건드리지 않고, 죽은
   * id 가 남으면 툴바의 어떤 칩도 활성으로 보이지 않고 상태바가 없는 뷰 이름을 표시한다(실측).
   *
   * **스토어도 이제 같은 정리를 한다**(#75 의 `pruneActiveView` — 소스 패널로 뷰를 지우는 경로 때문에
   * 필요해졌다). 여기를 남겨 두는 이유는 그것이 `recompute` **안**에 있어서, 문서가 blocking error 가
   * 되면 파이프라인이 건너뛰며 정리도 건너뛴다는 것 하나다. 명시적 리셋은 그 경우에도 성립한다.
   *
   * 뷰 상태는 히스토리에 넣지 않으므로(§9 "뷰 전환은 dirty 아님") **undo 로 활성 뷰는 돌아오지
   * 않는다** — 문서의 뷰 정의는 돌아오고 사용자가 칩을 다시 누르면 된다.
   */
  const deleteViewOnce = useCallback(
    async (id: string) => {
      if (!(store.getState().doc?.views ?? []).some((v) => v.id === id)) return; // 앞 편집이 이미 지웠다
      const wasActive = store.getState().viewState.activeViewId === id;
      await store.dispatch({ op: "view.remove", id });
      if (wasActive) await store.setActiveView(null);
      setNotice((cur) => ({ text: `Deleted view "${id}" · Mod+Z to undo`, seq: (cur?.seq ?? 0) + 1 }));
    },
    [store],
  );
  const deleteView = useQueued(editQueue, deleteViewOnce);

  /**
   * 버튼 라벨이 **누르기 전에** 연쇄를 알린다 — 모달이 없는 대신 여기에 사실을 적는다.
   * 스냅샷을 읽으므로 렌더마다 계산되지만 플래너는 순수하고 O(엣지 수)다.
   */
  const deleteLabelFor = (targets: readonly SelectionTarget[]): string => {
    const { model, scene } = store.getState();
    const plan = planDeletion({
      model,
      scene,
      nodeIds: nodeIdsOf(targets),
      edgeIds: edgeIdsOf(targets),
    });
    if (!plan.ok) return "Delete";
    const extra: string[] = [];
    // **지목한 노드 수**를 뺀다 — 단일에서는 1 이지만 다중에서는 N 이다.
    const cascadeNodes = plan.removedNodes.length - nodeIdsOf(targets).length;
    if (cascadeNodes > 0) extra.push(`${plural(cascadeNodes, "descendant")}`);
    /**
     * **지목한 엣지는 "함께" 가 아니다.** 예전에는 `removedEdges` 를 통째로 셌고, 그래서 선 하나를
     * 고르고 삭제하면 `삭제 (엣지 1개 함께)` 가 됐다 — 지운 그 선을 곁다리로 부르는 문장이다.
     *
     * 지목분이 하나보다 많으면 그것대로 알린다 — 화면의 선 하나가 **접힘 병합**으로 문서 엣지 N개일
     * 수 있고(`SceneEdge.sources`), 그때는 한 번의 삭제가 N줄을 지운다는 사실이 눌리기 전에 보여야 한다.
     */
    const cascadeEdges = plan.removedEdges.length - plan.explicitEdges.length;
    if (cascadeEdges > 0) extra.push(`${plural(cascadeEdges, "edge")}`);
    if (plan.explicitEdges.length > 1) extra.push(`${plural(plan.explicitEdges.length, "edge line")} in the document`);
    if (plan.rewrittenViews.length > 0) extra.push(`${plural(plan.rewrittenViews.length, "view")} rewritten`);
    return extra.length === 0 ? "Delete" : `Delete (also ${extra.join(" · ")})`;
  };

  /**
   * 연결 도구(§8.1) — 모드 상태는 여기에 둔다. 팔레트 버튼(하단 고정)과 캔버스 클릭이 **같은**
   * 상태를 봐야 하고, 판정·커밋은 캔버스가 한다(드래그·리사이즈 커밋이 이미 거기 있다).
   */
  const [connect, setConnect] = useState<ConnectMode | null>(null);
  /** 도구를 껐다 켜도 마지막 kind 를 기억한다 — 같은 종류를 여러 개 잇는 것이 보통이다. */
  const lastKind = useRef(DEFAULT_KIND);
  // `snapshot.model` 이 바뀔 때만 새 배열 — 팔레트가 `memo` 라서 매 렌더 새 배열이면 무력해진다.
  const kinds = useMemo(() => kindOptions(snapshot.model), [snapshot.model]);
  const kindNames = useMemo(() => kinds.map((k) => k.name), [kinds]);
  /**
   * 파일을 바꿔 kind 가 사라졌으면 안전한 값으로 되돌린다 — 그대로 두면 생성이 E203 사유로
   * 거부되는데 팔레트에는 선택된 스와치가 없어 이유가 보이지 않는다.
   */
  const connectMode = useMemo<ConnectMode | null>(
    () => (connect === null ? null : { ...connect, kind: normalizeKind(kindNames, connect.kind) }),
    [connect, kindNames],
  );

  const toggleConnect = useCallback(() => {
    setConnect((cur) => (cur === null ? { source: null, kind: lastKind.current } : null));
  }, []);
  const setConnectSource = useCallback((nodeId: string | null) => {
    setConnect((cur) => (cur === null ? cur : { ...cur, source: nodeId }));
  }, []);
  /** 포트 점 드래그(#49) — 놓거나 취소하면 세션째 사라진다. 켜 둔 연결 도구는 건드리지 않는다. */
  const startConnectDrag = useCallback((nodeId: string) => {
    setConnect({ source: nodeId, kind: lastKind.current, drag: true });
  }, []);
  const endConnectDrag = useCallback(() => {
    setConnect((cur) => (cur?.drag === true ? null : cur));
  }, []);
  const selectKind = useCallback((kind: string) => {
    lastKind.current = kind;
    setConnect((cur) => (cur === null ? cur : { ...cur, kind }));
  }, []);
  /** `Tab`(App)과 드래그 중 휠(캔버스)이 같은 순환을 쓴다. */
  const cycleConnectKind = useCallback(
    (dir: 1 | -1) => {
      if (connectMode !== null) selectKind(cycleKind(kindNames, connectMode.kind, dir));
    },
    [connectMode, kindNames, selectKind],
  );

  // 최초 렌더의 store 인스턴스만 가리킨다(useRef 는 첫 렌더 인자만 채택) — 이후 파일 열기로
  // store 가 교체되면 handleOpenFile 이 이미 load() 를 마친 상태이므로 여기서 다시 덮어쓰지 않는다.
  const initialStoreRef = useRef(store);
  const seededRef = useRef(false);
  const watchRef = useRef<WatchHandle | null>(null);
  /**
   * 캔버스가 채워 주는 명령 통로 — provider 밖에서 RF 를 만질 유일한 방법. 팔레트 클릭 생성이
   * "뷰포트 중앙"(§1.3)을, 아웃라인 과녁·엣지 목록이 카메라 이동을 쓴다.
   */
  const canvasApiRef: CanvasApiRef = useRef(null);
  // 상태바가 "파일 감시 중" 을 사실대로 말하려면 상태여야 한다 — 픽스처(메모리 포트)는 감시가 없다.
  const [watching, setWatching] = useState(false);

  /**
   * 카메라 명령 실행(§9.1 · #79) — **단축키와 상태바 `줌 %` 메뉴가 공유하는 유일한 경로**다.
   *
   * `선택으로 줌` 에 선택이 없으면 **전체 fit 으로 떨어진다**. 아무 일도 안 일어나는 것보다 낫다 —
   * 사용자 의도("보여 줘")가 자연스럽게 약해지는 방향이고, draw.io 의 같은 명령도 그렇게 한다.
   * 거부 배너를 띄우지 않는 이유는 이것이 문서를 안 바꾸는 세션 동작이라서다(P2).
   */
  const runCamera = useCallback(
    (cmd: CameraCommand): void => {
      const api = canvasApiRef.current;
      if (api === null) return;
      if (cmd === "reset") return api.resetZoom();
      const rect = cmd === "zoomSelection" ? selectionBounds(store.getState().scene, selectionRef.current) : null;
      if (rect === null) return api.fitAll();
      api.focusRect(rect, "zoom");
    },
    [store],
  );

  /**
   * 소스 커서 → 캔버스 선택(§2.2). 카메라는 설정을 켰을 때만 따라가고, 아웃라인 과녁과 같이 **배율은
   * 그대로** 둔다 — 줄을 옮길 때마다 배율이 튀면 읽을 수가 없다.
   */
  const selectFromSource = useCallback(
    (t: SelectionTarget | null): void => {
      setSelection(t);
      if (t === null || !getSettings().cameraSync) return;
      const rect = selectionBounds(store.getState().scene, [t]);
      if (rect !== null) canvasApiRef.current?.focusRect(rect);
    },
    [setSelection, store],
  );

  /**
   * id 바꾸기(§1.5) — 인스펙터 `id` 칸의 커밋.
   *
   * **선택을 새 id 로 옮긴다.** 안 옮기면 rename 직후 인스펙터가 없는 노드를 가리켜 백지가 된다
   * (`pruneSelection` 이 걸러 낸다). 이름이 바뀐 그 노드를 계속 보고 있는 것이 사용자의 기대다.
   */
  const renameSelectedNode = useCallback(
    (nodeId: NodeId, newId: string) => {
      const plan = planRename({ model: store.getState().model, id: nodeId, newId });
      if (!plan.ok) {
        announce(plan.message);
        return;
      }
      if (plan.ops.length === 0) return;
      void store.dispatch(plan.ops).then((applied) => {
        if (!applied) return;
        setRawSelection([{ kind: "node", id: plan.to }]);
        announce(describeRename(plan));
      });
    },
    [store, announce],
  );

  /**
   * 방향 반전(§8.2, #85) — 파생 id 가 `{to}->{from}~n` 으로 바뀌므로 선택이 새 id 를 따라가야 한다.
   * 병합 엣지는 sources 전부를 뒤집는다(#60 선례). 계획은 [[edgeEdits]] `planEdgeReverse`.
   *
   * [[editQueue]] 에 세운다. 대상은 누를 때가 아니라 **실행 시점의 선택**에서 읽는다 — 연타한 두 번째가
   * 누를 때 잡은 옛 id 를 들고 있으면 첫 반전 뒤 그 엣지가 없어 실패한다. 실행 시점에 읽으면 두 번째는
   * 간격을 두고 누른 것과 같이 원래 방향으로 되돌린다.
   */
  const reverseEdgeOnce = useCallback(async () => {
    const { model, scene } = store.getState();
    const ids = edgeIdsOf(pruneSelection(scene, selectionRef.current));
    const se = ids.length === 1 ? scene?.edges.find((e) => e.id === ids[0]) : undefined;
    if (!model || !se) return;
    const sources = se.sources
      .map((id) => model.edges.find((e) => e.id === id))
      .filter((e): e is ResolvedEdge => e !== undefined);
    const plan = planEdgeReverse(model, sources);
    if (plan === null) return;
    await store.dispatch(plan.ops).then((applied) => {
      if (!applied) return;
      selectNow([{ kind: "edge", id: plan.selectId }]);
      announce(
        sources.length > 1
          ? `Reversed the direction of ${sources.length} merged edges`
          : `Reversed the direction: ${se.to} → ${se.from}`,
      );
    });
  }, [store, announce, selectNow]);
  const reverseEdge = useQueued(editQueue, reverseEdgeOnce);

  // §7.2 자동 저장 — 시계는 [[autoSave]], 디스크 대조·충돌 판정은 스토어가 갖는다.
  const [autoSaver] = useState(() =>
    createAutoSaver(() =>
      announceRef.current("Autosave failed. Press Mod+S to save; the browser will ask for write permission again"),
    ),
  );
  useEffect(() => {
    autoSaver.update({
      enabled: settings.autoSave,
      ready: snapshot.autoSaveReady,
      source: snapshot.source,
      target: store,
    });
  }, [autoSaver, settings.autoSave, snapshot.autoSaveReady, snapshot.source, store]);
  useEffect(() => () => autoSaver.stop(), [autoSaver]);

  // OS 테마가 바뀌면 `system` 일 때만 따라간다([[theme]]).
  useEffect(() => watchSystemTheme(), []);

  /**
   * §7.2 저장 안전망 — **탭 제목**과 **이탈 가드**. 둘 다 `snapshot.dirty` 하나만 본다(그 필드가
   * 미커밋 소스 후보·doc 해시·소스 문자열을 이미 합산한다).
   *
   * 가드가 필요한 이유: 자동 저장은 기본이 꺼짐이고 크래시 스냅샷은 미구현이라(§7.2) **저장 안 된 문서가
   * 탭을 닫는 순간 아무 경고 없이 사라진다**. 실측으로 `beforeunload` 가 리포에 0건이었다.
   *
   * dirty 일 때만 리스너를 단다 — 항상 달아 두고 안에서 분기하면 브라우저가 "이 페이지는 이탈을
   * 붙잡을 수 있다" 고 표시해 두는 상태가 계속되고, 그것이 뒤로가기 복원(bfcache)을 막는다.
   */
  useEffect(() => {
    document.title = documentTitle(snapshot.fileName, snapshot.dirty);
  }, [snapshot.fileName, snapshot.dirty]);
  useEffect(() => {
    if (!snapshot.dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent): void => {
      // 최신 브라우저는 문구를 무시하고 자기 대화상자를 띄운다 — `preventDefault` 가 계약이다.
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [snapshot.dirty]);

  /**
   * §1.1: 최소 지원 해상도 1280×800 미만이면 팔레트 자동 접힘.
   *
   * `matchMedia` 를 쓴다 — **임계값 교차에서만** 발화하므로 창을 드래그하는 동안 resize 가
   * 연발해도 한 번만 온다(`resize` 리스너면 매 프레임 들어온다). 스토어가 같은 값 재지정을
   * no-op 으로 막긴 하지만, 애초에 안 부르는 편이 싸다.
   *
   * 접기 자체는 스토어의 파생 규칙이 한다 — 여기서는 "좁다/넓다" 만 알린다. 그래서 사용자가 좁은
   * 폭에서 직접 열어 둔 것을 이 effect 가 덮을 방법이 없다.
   */
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return; // 구형·비브라우저 환경
    const mq = window.matchMedia(`(max-width: ${MIN_SUPPORTED_WIDTH - 1}px)`);
    setViewportNarrow(mq.matches);
    const onChange = (e: MediaQueryListEvent): void => setViewportNarrow(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // 시드(fixture) 로드 — StrictMode 이중 호출에도 1회만.
  useEffect(() => {
    if (store !== initialStoreRef.current || seededRef.current) return;
    seededRef.current = true;
    void store.load(fixtureYaml);
  }, [store]);

  // Mod+S / Mod+Z / Mod+Shift+Z
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      const target = e.target as HTMLElement | null;
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      // 한글 입력에서 letter 키는 자모로 온다 — 물리 키로 되돌린다([[keys]]).
      const key = normalizeKey(e.key, e.code);
      /**
       * 편집 표면 양보를 **키로** 판정한다(#66) — 예전에는 `INPUT`/`TEXTAREA` 면 여기서 통째로
       * 반환했고 그래서 인스펙터 입력칸에서 `Mod+S` 가 앱에 닿지 않아 **브라우저 페이지 저장
       * 대화상자**가 열렸다(실측). 상세·근거는 [[keys]] `modKeyBelongsToEditor`.
       */
      if (modKeyBelongsToEditor(target, key)) return;
      // §1.1·§2.1 패널 토글은 **표 조회**다(Mod+B / Mod+Alt+B / Mod+\) — 분기로 쓰면 Alt 조합이
      // 순서에 가려진다. 그 함정이 실제로 있었고 주석으로 막아 두고 있었다.
      const panel = panelForShortcut(key, e.altKey, e.code);
      if (panel !== null) {
        e.preventDefault();
        togglePanel(panel);
      } else if (key === "d") {
        /**
         * §9.1 `Mod+D` 복제. 브라우저 기본이 **북마크 추가**라 `preventDefault` 가 필수다.
         *
         * **편집 표면에 포커스가 있으면 삼키기만 한다.** 복제는 문서 **구조**를 바꾸는데, 같은
         * 핸들러가 `g`(그룹)를 편집기에 양보하는 이유가 정확히 *"타이핑 중에 문서 구조가 바뀌면
         * 안 된다"* 다([[keys]] `modKeyBelongsToEditor`). 그렇다고 양보하면(=조기 반환) 브라우저
         * 북마크 대화상자가 열린다 — `Mod+S` 가 그 함정에 빠진 선례가 이 파일에 있다. 그래서
         * **막기만 하고 아무 일도 하지 않는** 쪽을 택한다.
         *
         * `Mod+Shift+D` 를 따로 보지 않는다 — 스펙에 배정이 없다. 나중에 생기면 여기 한 줄을
         * 가른다(`key === "s"` 가 shift 를 안 봐서 `Mod+Shift+S` 가 저장으로 새던 선례가 있다).
         */
        e.preventDefault();
        if (!yieldsToEditor(target)) duplicateSelection(null);
      } else if (key === "g" && e.shiftKey) {
        /**
         * **`Mod+Shift+G` 를 `Mod+G` 보다 먼저 본다** — 같은 파일의 `key === "s"` 가 shift 를 안 봐서
         * `Mod+Shift+S` 가 그냥 저장으로 새는 선례가 바로 여기 있다. 순서로 막는다.
         *
         * 브라우저 기본은 찾기 이전/다음이라 `preventDefault` 가 필수다(§9.1 의 `Mod+F` 가 미구현이라
         * 사용자가 브라우저 찾기 바를 열어 둔 상태가 정상 시나리오다).
         */
        e.preventDefault();
        if (soleNodeId !== null) ungroupSelection(soleNodeId);
      } else if (key === "g") {
        e.preventDefault();
        groupSelection();
      } else if (key === "a") {
        /**
         * **전체 선택**(§3.1) — *"현재 컨텍스트의 직계 자식 전체"*. #61 로 컨텍스트가 생겨 이제
         * 스펙 그대로다(예전에는 루트로 축소해 두고 그 이유를 여기 적어 두었다).
         *
         * 자손까지 넣지 않는 것은 스펙의 "직계 자식" 을 지키는 쪽이다. 컨테이너를 고르면 그
         * 서브트리가 함께 움직이므로(삭제·숨김) 자손을 따로 담는 것은 중복이기도 하다.
         */
        e.preventDefault();
        setRawSelection(selectAllInContext(snapshot.scene, contextId));
      } else if (key === ".") {
        /**
         * **collapse 토글**(§5.2 트리거 ② · §9.1). 툴바 `접기/펼치기` 버튼과 **같은 동작**이다 —
         * 그 버튼이 툴팁에 `Mod+.` 을 광고하는데 어디에도 바인딩이 없었다(백로그 #71).
         *
         * 소스 패널(contenteditable)에 양보하지 **않는다**. 위의 `z`·`a`·`g` 양보는 각각 CM 자체
         * 히스토리·텍스트 선택·문서 구조 변경이 이유인데, 세션 collapse 는 **문서를 건드리지 않는
         * 뷰 상태**라(§10.1, dirty 아님) 패널 토글과 같은 부류다. CM 이 `Mod+.` 을 쓰지도 않는다.
         *
         * `normalizeKey` 는 letter 가 아닌 키를 그대로 통과시키므로 `.` 이 그대로 온다([[keys]]).
         * `Mod+Shift+.` 은 `key` 가 `>` 라 여기 걸리지 않는다 — 의도한 대로 unshifted 전용이다.
         */
        e.preventDefault();
        if (soleNodeId !== null) void store.toggleSessionCollapse(soleNodeId);
      } else if (key === "s") {
        e.preventDefault();
        void store.save();
      } else if (key === "z" && e.shiftKey) {
        e.preventDefault();
        void store.redo();
      } else if (key === "z") {
        e.preventDefault();
        void store.undo();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [store, snapshot.scene, soleNodeId, contextId, groupSelection, ungroupSelection, duplicateSelection]);

  /**
   * **`Esc` 중재자**(§3.3 우선순위 · #77) — 이 앱에서 `Esc` 를 소비하는 **유일한 곳**이다.
   *
   * 예전에는 소비자가 넷이었고 **키보드 `stopPropagation` 이 리포 전체에 0건**이라 한 번 누르면 둘
   * 이상이 함께 먹었다(재현: 노드 2개 선택 → `E` → `배치 ▾` → `Esc` = 메뉴 닫힘 **+** 도구 꺼짐).
   * 이제 오버레이는 리스너를 달지 않고 `pushOverlay` 로 신고만 하고, 순서는 순수 함수
   * [[escape]] `escapeStep` 이 정한다.
   *
   * **캡처 단계**여야 한다: 버블 단계면 다른 window 리스너와 등록 순서로 경쟁하게 되고(그 순서는
   * effect 재등록마다 바뀐다 — `E` 를 누르면 실제로 뒤집힌다), 우리가 먼저 받아 멈춰야 "하나만" 이
   * 성립한다. 소비했을 때만 `stopPropagation` 한다 — `none` 이면 남의 기본 동작을 막지 않는다.
   *
   * ② 인라인 편집 취소는 **편집 표면이 소유**하므로 `yieldsToEditor` 로 양보한다(그쪽 주석 참조).
   */
  useEffect(() => {
    function onEscape(e: KeyboardEvent): void {
      if (e.key !== "Escape" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (yieldsToEditor(e.target)) return; // ② — 요소 자신의 핸들러가 처리한다
      const action = escapeStep({
        overlays: overlayCount(),
        connect: connectEscapeState(connect),
        selection: selectionRef.current.length,
        inContext: contextRef.current !== null,
        // ⑤ 는 주체가 없다 — `viewState.focus` 를 세팅하는 코드가 아직 없다(`F` 키·포커스 배지 미구현).
        focusMode: false,
      });
      if (action === "none") return;
      e.preventDefault();
      e.stopPropagation();
      switch (action) {
        case "overlay":
          closeTopOverlay();
          return;
        case "connect-source":
          setConnect((cur) => (cur === null ? cur : { ...cur, source: null }));
          return;
        case "connect-off":
          setConnect(null);
          return;
        case "deselect":
          setRawSelection([]);
          // 포커스도 놓아 준다(#78) — 이것이 캔버스에서 **키보드로 나가는 유일한 길**이다. `Tab` 은
          // 노드에 포커스가 있는 동안 형제 순환으로 가로채이므로(§3.1), 놓아 주지 않으면 갇힌다.
          if (activeIsCanvasNode()) (document.activeElement as HTMLElement).blur();
          return;
        case "exit-context": {
          const next = exitContext(store.getState().scene, contextRef.current);
          setContextId(next);
          announce(describeContext(store.getState().scene, next));
          return;
        }
        case "exit-focus":
          // 도달 불가(위 `focusMode: false`) — 주체가 생기면 여기에 해제를 넣는다.
          return;
      }
    }
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, [connect, store, announce]);

  /**
   * 연결 도구의 키(§8.1 · §9.1) — `E` 토글, `Tab` kind 순환. (`Esc` 는 위 중재자가 갖는다.)
   *
   * 위의 단축키 effect 와 분리한다: 그쪽은 `Mod` 조합 전용(`!mod` 면 즉시 반환)이고 이쪽은
   * **맨키**다. 한 핸들러에 섞으면 그 조기 반환을 풀어야 해서 기존 분기가 전부 위험해진다.
   *
   * `Tab` 을 가로채는 것은 도구가 켜져 있을 때뿐이다 — 그 밖에는 브라우저 포커스 이동을 건드리지
   * 않는다. 도구는 `Esc` 로 언제든 빠져나올 수 있으니 갇히지 않는다.
   */
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable === true) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // `Esc` 는 이 핸들러가 다루지 않는다 — 전용 **캡처 단계 중재자**가 소유한다(#77, 아래 effect).
      /**
       * §3.3 `Enter` = 선택된 컨테이너에서 컨텍스트 진입 · `Shift+Enter` = 부모 선택.
       *
       * §9.1 의 편집 행은 `Enter` 를 **라벨 편집**에도 배정했다(F2 와 함께). 갈래는 **대상 종류**로
       * 가른다 — 컨테이너면 진입(§3.3), 리프면 라벨 편집(§3.1 더블클릭 행의 리프 갈래와 같은 규칙).
       * 라벨 편집은 미구현(#66)이라 지금 리프에서는 그 사유를 배너로 말한다. `F2` 는 #66 이 올 때
       * 무조건 라벨 편집으로 쓰면 되므로 여기서 잡지 않는다.
       */
      if (e.key === "Enter") {
        e.preventDefault();
        if (e.shiftKey) {
          // 부모 선택 — 선택을 위로 올린다. 컨텍스트는 건드리지 않는다(§3.3 은 선택만 말한다).
          const sole = selectionRef.current.length === 1 ? selectionRef.current[0] : undefined;
          if (sole === undefined || sole.kind !== "node") return;
          const parent = store.getState().scene?.nodes.find((n) => n.id === sole.id)?.parentId ?? null;
          if (parent === null) announce("Already at the top level; there is no parent to go up to");
          else setRawSelection([{ kind: "node", id: parent }]);
          return;
        }
        const sole = selectionRef.current.length === 1 ? selectionRef.current[0] : undefined;
        if (sole === undefined || sole.kind !== "node") return;
        /**
         * 컨테이너면 컨텍스트 진입(§3.3), 리프면 **라벨 편집**(§9.1 의 편집 행 · #66). 갈래를
         * `labelEditScope` 가 판정하므로 여기서 종류를 다시 묻지 않는다 — 두 벌이면 갈린다.
         */
        const scene = store.getState().scene;
        const isContainer = scene?.nodes.find((n) => n.id === sole.id)?.isContainer === true;
        if (isContainer) enterContextAt(sole.id);
        else beginLabelEdit(sole.id, "enter");
        return;
      }
      /**
       * §9.1 `F2` = 라벨 편집 — **조건이 없다**. 컨테이너 라벨을 고칠 유일한 키다(더블클릭·`Enter` 는
       * 컨텍스트 진입이 가져갔다). 그래서 `Enter` 와 달리 종류를 묻지 않는다.
       */
      if (e.key === "F2") {
        e.preventDefault();
        const sole = selectionRef.current.length === 1 ? selectionRef.current[0] : undefined;
        if (sole !== undefined && sole.kind === "node") beginLabelEdit(sole.id, "f2");
        return;
      }
      /**
       * §3.1 `Tab` / `Shift+Tab` = 현재 컨텍스트 안 형제 순환.
       *
       * **연결 도구가 먼저 가진다** — 위 `connect !== null` 분기가 아니라 아래 `Tab` 처리에서 갈린다
       * (§9.1 엣지 행의 kind 순환). 도구가 꺼져 있을 때만 형제 순환이다.
       *
       * `preventDefault` 가 필수다: RF 가 모든 노드에 `tabIndex=0` 을 박아 두어(실측) 막지 않으면
       * 브라우저 포커스 이동과 **둘 다** 일어난다. 대가는 캔버스에 포커스가 있는 동안 Tab 으로 UI
       * 크롬에 못 간다는 것이고, 그 탈출구는 `Esc`(선택 해제 후 포커스가 body 로) 와 마우스다.
       * 로빙 tabindex 가 옳은 답이지만 그건 접근성 항목으로 따로 세운다(#78).
       */
      /**
       * **캔버스 노드에 포커스가 있을 때만 가로챈다**(#78). 그 밖에서는 브라우저 기본 탭 이동이다 —
       * 안 그러면 툴바·인스펙터로 키보드로 갈 수 없다(로빙 tabindex 를 넣은 이유가 무의미해진다).
       *
       * 캔버스에서 **나가는** 길: `Esc`(선택 해제)가 포커스를 놓아 주므로 그다음 `Tab` 은 기본 동작이다.
       */
      if (e.key === "Tab" && connect === null && activeIsCanvasNode()) {
        e.preventDefault();
        const next = cycleSibling(
          store.getState().scene,
          contextRef.current,
          selectionRef.current,
          e.shiftKey ? -1 : 1,
        );
        if (next !== null) setRawSelection([{ kind: "node", id: next }]);
        return;
      }
      /**
       * §9.1 카메라 셋(`Shift+1`/`2`/`0` — #79). `E`·`H` 보다 **먼저** 본다: 저 둘은 단일 문자
       * 조회라 숫자와 겹치지 않지만, 카메라는 선택 상태를 안 보는 무조건 동작이라 앞에 두는 쪽이
       * 읽기 쉽다. 표 조회인 이유는 [[align]]·[[panels]] 와 같다 — 분기로 쓰면 Shift 조합이 순서에
       * 가려지고 그 함정이 이 리포에서 이미 한 번 실물이 됐다.
       */
      // §9.1 치트시트. `?` 는 배열마다 물리 키가 달라 글자로 판정한다.
      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      const camera = cameraForShortcut(e.key, e.shiftKey, e.code);
      if (camera !== null) {
        e.preventDefault();
        runCamera(camera);
        return;
      }
      // 한글 입력 소스에서 letter 키는 **자모**로 온다(`ㄷ`) — `e.key` 만 보면 조용히 죽는다.
      // 물리 키(`e.code`)로 되돌린다([[keys]]) — `Mod+\` 가 같은 함정에 걸린 적이 있다.
      if (normalizeKey(e.key, e.code) === "e") {
        e.preventDefault();
        toggleConnect();
        return;
      }
      // §5.6 개별 숨김 — 선택 후 `H`, `Shift+H` 로 전체 해제. 세션 상태라 dirty 가 아니다.
      if (normalizeKey(e.key, e.code) === "h") {
        e.preventDefault();
        if (e.shiftKey) void store.clearHidden();
        // 선택 전원을 토글한다 — 다중 선택에서 하나만 숨기면 나머지가 왜 안 숨는지 알 수 없다.
        else for (const id of selectedNodeIds) void store.toggleHidden(id);
        return;
      }
      /**
       * **키보드 미세 이동**(§4.4). 표 조회인 이유는 [[align]]·[[camera]] 와 같다.
       *
       * 이 핸들러의 머리 가드가 `Mod`·`Alt` 를 이미 걸러 내므로(`if (e.ctrlKey || e.metaKey ||
       * e.altKey) return`) 여기 오는 것은 맨 화살표와 `Shift+화살표` 뿐이다. RF 자체 화살표 이동은
       * 꺼져 있다(`disableKeyboardA11y` · `nodesFocusable={false}`) — 통로가 둘이 되지 않는다.
       *
       * `preventDefault` 는 **선택이 있을 때만** 부른다. 선택이 없으면 화살표는 브라우저 기본
       * 스크롤이어야 한다 — 빈 캔버스에서 키를 삼키면 페이지가 굳은 것처럼 보인다.
       */
      const nudge = nudgeForShortcut(e.key, e.shiftKey, e.code);
      if (nudge !== null) {
        if (selection.length === 0) return;
        e.preventDefault();
        nudgeSelection(nudge.dir, nudge.step, selectionRef.current);
        return;
      }
      /**
       * **삭제**(#54). 03-ux §9.1 은 `Delete` 만 바인딩하는데 Mac 키보드에는 그 키가 없어(Fn+Delete)
       * `Backspace` 도 함께 받는다 — 스펙 확장이다. 그 키는 React Flow 의 기본 삭제키이기도 해서
       * Canvas 가 `deleteKeyCode={null}` 로 RF 쪽을 끈다(두 통로가 생기지 않게).
       *
       * IME 걱정은 없다(자모로 오는 letter 키가 아니다). 입력 가드는 이 핸들러 머리에 이미 있다.
       */
      if (e.key === "Delete" || e.key === "Backspace") {
        if (selection.length === 0) return;
        e.preventDefault();
        deleteSelection(selection);
        return;
      }
      if (e.key === "Tab" && connect !== null) {
        e.preventDefault();
        cycleConnectKind(e.shiftKey ? -1 : 1);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleConnect, cycleConnectKind, connect, store, selectedNodeIds, selection, deleteSelection, enterContextAt, announce, runCamera, nudgeSelection]);

  /**
   * **정렬 단축키**(§6:723) — `Alt` 전용 세 번째 핸들러다.
   *
   * 기존 둘의 게이트를 **건드리지 않는다**: Mod 핸들러는 `if (!mod) return`, 맨키 핸들러는
   * `if (e.ctrlKey || e.metaKey || e.altKey) return` 이다. 후자의 `altKey` 조기 반환이
   * `Alt+H`↔`H`(개별 숨김)와 `Alt+Shift+H`↔`Shift+H`(숨김 전체 해제) 충돌을 막고 있는 **유일한
   * 장치**라, 거기에 Alt 분기를 넣으면 두 기능이 서로를 삼킨다.
   *
   * `preventDefault` 를 반드시 부른다 — macOS 에서 Alt+문자는 특수문자 입력이고 브라우저에 따라
   * 메뉴를 연다.
   */
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable === true) return;
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const op = alignForShortcut(e.key, e.shiftKey, e.code);
      if (op === null) return;
      e.preventDefault();
      alignSelection(op);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [alignSelection]);

  useEffect(() => {
    return () => {
      watchRef.current?.stop();
    };
  }, []);

  const handleOpenFile = useCallback(async () => {
    if (!window.showOpenFilePicker) return;
    try {
      const [handle] = await window.showOpenFilePicker({
        types: [{ description: "archflow YAML", accept: { "text/yaml": [".yaml", ".yml"] } }],
      });
      if (!handle) return;
      const port = new FsaFilePort(handle);
      const { content } = await port.read();
      const nextStore = createEditorStore(port);
      await nextStore.load(content);
      watchRef.current?.stop();
      setWatching(true);
      watchRef.current = watchFile(port, (_version) => {
        void (async () => {
          const latest = await port.read();
          await nextStore.externalChange(latest.content);
        })();
      });
      setSelection(null);
      // 연결 도구도 끈다 — 이전 문서의 노드를 소스로 들고 있으면 첫 클릭이 "없는 노드" 로 거부된다.
      setConnect(null);
      setStore(nextStore);
    } catch {
      // 사용자가 picker 를 취소한 경우 등 — 무시.
    }
  }, []);

  const exportSvg = useCallback(() => {
    if (!snapshot.scene) return;
    downloadText(`${snapshot.fileName.replace(/\.arch\.ya?ml$/, "")}.svg`, toSvg(snapshot.scene), "image/svg+xml");
  }, [snapshot.scene, snapshot.fileName]);

  const exportHtml = useCallback(() => {
    if (!snapshot.scene) return;
    const html = toStandaloneHtml(snapshot.scene, {
      title: snapshot.fileName,
      sourceYaml: snapshot.source,
    });
    downloadText(`${snapshot.fileName.replace(/\.arch\.ya?ml$/, "")}.html`, html, "text/html");
  }, [snapshot.scene, snapshot.fileName, snapshot.source]);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", fontFamily: "Inter, Pretendard, sans-serif" }}>
      {!supportsFsAccess && <ChromiumBanner />}
      <Toolbar
        snapshot={snapshot}
        selectedNodeId={soleNodeId}
        canOpenFile={supportsFsAccess}
        onSelectView={(id) => void store.setActiveView(id)}
        onDeleteView={(id) => void deleteView(id)}
        onToggleOthers={() =>
          void store.setOthersOverride((snapshot.viewState.othersOverride ?? "dim") === "hide" ? "dim" : "hide")
        }
        onToggleCollapseSelected={() => {
          if (soleNodeId) void store.toggleSessionCollapse(soleNodeId);
        }}
        onUndo={() => void store.undo()}
        onRedo={() => void store.redo()}
        onSave={() => void store.save()}
        onExportSvg={exportSvg}
        onExportHtml={exportHtml}
        onOpenFile={() => void handleOpenFile()}
        onShowShortcuts={() => setShortcutsOpen(true)}
      />
      {shortcutsOpen && <ShortcutSheet onClose={() => setShortcutsOpen(false)} />}
      <div style={{ position: "relative", flex: 1, display: "flex", minHeight: 0 }}>
        {/* 캔버스에 하한을 둔다 — 인스펙터(304) + 진단(320) 이 둘 다 열리면 `minWidth: 0` 로는
            캔버스가 0 에 수렴해 노드를 클릭할 수도 없다(스펙 최소폭 1280 미만에서 실측 107px).
            §1.1 은 좁을 때 크롬을 접는 규칙을 팔레트에만 규정하므로, 여기서는 하한만 지킨다. */}
        {panels.palette && (
          <Palette
            onCreate={createFromPalette}
            connect={connectMode?.drag === true ? null : connectMode}
            onToggleConnect={toggleConnect}
            onSelectKind={selectKind}
            kinds={kinds}
            outline={{ store, snapshot, selection, onSelect: clickSelect, canvasApiRef }}
          />
        )}
        <div style={{ flex: 1, minWidth: 320, minHeight: 0, display: "flex" }}>
          <div style={{ flex: 1, position: "relative", minWidth: CANVAS_MIN_WIDTH, minHeight: 0 }}>
            <Canvas
              canvasApiRef={canvasApiRef}
              onPaletteDrop={createFromPalette}
              store={store}
              snapshot={snapshot}
              selection={selection}
              onSelect={clickSelect}
              onSelectMany={selectMany}
              contextId={contextId}
              onEnterContext={enterContextAt}
              onJumpContext={jumpToContext}
              editingLabelId={editingLabelId}
              onBeginLabelEdit={(id) => beginLabelEdit(id, "dblclick")}
              onCommitLabel={commitLabel}
              onCommitWaypoints={commitWaypoints}
              onCommitMove={commitMove}
              onCommitReparent={commitReparent}
              onCommitResize={commitResize}
              onStaleDrag={announceStaleDrag}
              onDuplicateDrag={(nodeId, at, parentId) =>
                duplicateSelection([{ kind: "node", id: nodeId }], { at, parentId })
              }
              onCancelLabel={cancelLabelEdit}
              onAlign={alignSelection}
              onGroup={groupSelection}
              onPickLayoutMode={pickLayoutMode}
              onEvenSpacing={evenSpacing}
              connect={connectMode}
              onConnectSource={setConnectSource}
              onConnectDragStart={startConnectDrag}
              onConnectDragEnd={endConnectDrag}
              onCycleKind={cycleConnectKind}
            />
            {sourceErrors !== null && (
              <div
                style={{
                  // §2.1: "캔버스 우상단에 노란 배너". 중앙에 두면 R32 충돌 배너(top:8 중앙)와
                  // 같은 자리에 겹쳐 택일 버튼을 가린다(리뷰 지적).
                  position: "absolute",
                  top: 8,
                  right: 12,
                  zIndex: 15,
                  background: STATE.warn.bg,
                  border: `1px solid ${STATE.warn.line}`,
                  color: STATE.warn.text,
                  borderRadius: 8,
                  padding: "4px 12px",
                  fontSize: 12,
                }}
              >
                Source has errors; the canvas shows the previous state
              </div>
            )}
            {/* 삭제 결과 알림(#54) — 모달 대신 사후 배너. `key` 로 리마운트해 연속 삭제에서도 눈에 띈다. */}
            {notice !== null && (
              <div
                key={notice.seq}
                role="status"
                style={{
                  position: "absolute",
                  top: 8,
                  left: "50%",
                  transform: "translateX(-50%)",
                  zIndex: 16,
                  background: SURFACE.sunken,
                  border: `1px solid ${LINE.border}`,
                  color: INK.body,
                  borderRadius: 8,
                  padding: "4px 12px",
                  fontSize: 12,
                  maxWidth: "min(90%, 560px)",
                }}
              >
                {notice.text}
              </div>
            )}
            {snapshot.conflict && (
              <ConflictBanner
                onDisk={() => void store.resolveConflict("disk")}
                onMine={() => void store.resolveConflict("mine")}
                onCoords={() => void store.resolveConflict("coords")}
              />
            )}
          </div>
          {/* 소스 패널은 **캔버스 영역 안** 우측이다(§1.1) — 인스펙터는 그 바깥의 별도 컬럼이다. */}
          {panels.source && (
            <SourcePanel
              source={snapshot.source}
              fileName={snapshot.fileName}
              dirty={snapshot.dirty}
              selection={selection}
              onApply={(text) => store.applySourceEdit(text)}
              onIssueCount={setSourceErrors}
              onCandidate={(active) => store.setEditingCandidate(active)}
              // 캔버스가 보여줄 수 있는 것으로 좁힌다 — 접힌 자손·숨은 노드를 그대로 선택하면
              // 상태바만 "1개 선택" 이고 링·인스펙터가 없는 유령 상태가 된다.
              narrowTarget={(target) => visibleTarget(snapshot.doc, snapshot.scene, target)}
              onSelectFromSource={selectFromSource}
              onClose={() => togglePanel("source")}
            />
          )}
        </div>
        {/* 인스펙터는 캔버스 **옆** 컬럼이다 — 위에 띄우면 그 아래 리사이즈 핸들·엣지를 가린다(§1.1). */}
        <InspectorDock open={panels.inspector}>
          {selection.length > 1 ? (
            <MultiInspector
              // 선택 구성이 바뀌면 리마운트 — 단일 인스펙터의 `key` 관례와 같은 이유(입력 draft).
              key={selection.map((t) => `${t.kind}:${t.id}`).join(",")}
              snapshot={snapshot}
              targets={selection}
              onDispatch={(ops) => void store.dispatch(ops)}
              onSelectOne={(t) => setSelection(t)}
              onDeselect={() => setSelection(null)}
              onDelete={() => deleteSelection(selection)}
              deleteLabel={deleteLabelFor(selection)}
              onAlign={alignSelection}
              onGroup={groupSelection}
              onPickLayoutMode={pickLayoutMode}
              onEvenSpacing={evenSpacing}
              onPickEdgeKind={pickEdgeKind}
              groupRefusal={(() => {
                const r = groupScope({ model: snapshot.model, scene: snapshot.scene, targets: selection });
                return r.ok ? null : r.message;
              })()}
            />
          ) : soleNodeId ? (
            <NodeInspector
              // 선택이 바뀌면 리마운트해 이전 노드의 편집 draft 를 흘리지 않는다.
              key={soleNodeId}
              snapshot={snapshot}
              nodeId={soleNodeId}
              onRename={(newId) => renameSelectedNode(soleNodeId, newId)}
              onUnbake={(scope) => unbake(soleNodeId, scope)}
              onDispatch={(ops) => void store.dispatch(ops)}
              onSelectNode={selectNode}
              collapseOrigin={store.collapseOrigin(soleNodeId)}
              onClearSessionCollapse={() => void store.clearSessionCollapse(soleNodeId)}
              onDeselect={() => setSelection(null)}
              onDelete={() => deleteSelection(selection)}
              deleteLabel={deleteLabelFor(selection)}
              deleteTitle="Delete · also removes descendants and connected edges"
              onPickLayoutMode={pickLayoutMode}
              {...((snapshot.model?.nodes.get(soleNodeId)?.childIds.length ?? 0) > 0
                ? { onUngroup: () => ungroupSelection(soleNodeId), ungroupLabel: ungroupLabelFor(soleNodeId) }
                : {})}
            />
          ) : soleEdgeId ? (
            <EdgeInspector
              // 선택이 바뀌면 리마운트해 이전 엣지의 label draft 를 흘리지 않는다.
              key={soleEdgeId}
              snapshot={snapshot}
              edgeId={soleEdgeId}
              onReverse={reverseEdge}
              onDispatch={(ops) => void store.dispatch(ops)}
              onDeselect={() => setSelection(null)}
              onDelete={() => deleteSelection(selection)}
              deleteLabel={deleteLabelFor(selection)}
              deleteTitle="Delete"
            />
          ) : null}
        </InspectorDock>
        {panels.diagnostics && <DiagnosticsPanel diagnostics={snapshot.diagnostics} />}
      </div>
      <StatusBar
        snapshot={snapshot}
        selection={selection}
        sourceErrors={sourceErrors}
        watching={watching}
        onCamera={runCamera}
      />
    </div>
  );
}
