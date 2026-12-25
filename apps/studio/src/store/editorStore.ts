/**
 * createEditorStore — framework-agnostic editor store (WP8).
 *
 * 3계층(03-ux/04): Source(YAML string) → Domain(ArchDoc, core.validate 경유) → View(Scene).
 * P1(03-ux §0): 소스가 정본 — 모든 편집은 결국 소스 텍스트 변경으로 수렴한다. dispatch() 는
 * core.applyOps 로 doc 을 바꾸는 동시에 io.applyOpsToSource 로 소스도 최소침습 갱신해 두 표현이
 * 항상 동기화되도록 한다.
 *
 * 순수 TS — React 비의존. React 바인딩은 ../useEditorStore.ts.
 */
import type {
  ArchDoc,
  Diagnostic,
  DocPatchOp,
  EdgeId,
  NodeDef,
  NodeId,
  LayoutResult,
  Rect,
  ResolvedModel,
  Scene,
  Vec2,
  ViewDef,
  ViewState,
} from "@archflow/core";
import { applyOps, hashValue, resolve, validate } from "@archflow/core";
import {
  applyOpsToSourceReported,
  buildSourceMap,
  checkSource,
  emptyAnchorGraph,
  extractAnchorGraph,
  type AnchorGraph,
  detectEol,
  parseDocument,
  readEolInfo,
  restoreEol,
  toLf,
  type Eol,
  type EolInfo,
  type FilePort,
  type SourceCheck,
} from "@archflow/io";
import {
  layout,
  resolveOptions,
  toLayoutOptions,
  toParentRelative,
  type LayoutOptions,
} from "@archflow/layout";
import { compile } from "@archflow/scene";
import { route } from "@archflow/routing";
import { toReactFlow, type ToReactFlowResult } from "@archflow/react";
import * as YAML from "yaml";

export type ConflictResolution = "disk" | "mine" | "coords";

export interface ConflictInfo {
  /** 충돌 시점의 디스크 소스 전문. **LF 로 정규화된 상태**(#32 불변식 A). */
  diskSource: string;
  /** 그 디스크 바이트의 EOL 성질 — 해소로 디스크를 채택하면 이것을 통째로 채택한다. */
  diskEol: EolInfo;
}

/** React(또는 다른 구독자)에 노출하는 불변 스냅샷. */
export interface EditorSnapshot {
  fileName: string;
  source: string;
  doc: ArchDoc | null;
  diagnostics: readonly Diagnostic[];
  /** 앵커·별칭 그래프(ADR 0006) — 인스펙터의 공유 배지·범위 토글이 읽는다. */
  anchors: AnchorGraph;
  /**
   * 직전 편집이 **앵커 공유를 끊었다**(ADR 0006 Phase 2 의 전개). `seq` 로 같은 사건을 두 번
   * 알리지 않는다.
   *
   * 이것을 스토어가 들고 있는 이유: 전개는 인스펙터만의 일이 아니다. 캔버스 드래그·리사이즈·
   * 재부모화·waypoint 편집도 앵커된 값을 칠 수 있고 **그쪽에는 알릴 UI 가 없다**. 결과가
   * 화면에 안 보이는 편집이라(다른 노드가 옛 값으로 굳는다) 조용히 지나가면 안 된다.
   */
  sharingBreak: { count: number; seq: number } | null;
  /**
   * 직전 `resolveConflict("coords")` 가 **부모가 달라져 얹지 못한** 좌표 수. `seq` 규약은 위와 같다.
   *
   * 이것도 화면에 안 보이는 결과다 — 사용자는 "내 좌표를 지켰다" 고 믿는데 그중 몇 개는 버려진다.
   * 버리는 쪽이 옳은 이유는 `applyPositions` 주석에 있다.
   */
  coordsDropped: { count: number; seq: number } | null;
  /**
   * **소스에서 그 정의를 찾을 수 있는 노드 id** — 즉 `node.set` 이 바이트를 고칠 수 있는 노드.
   *
   * 스펙이 허용하는 표기 중 소스에서 고칠 수 없는 것이 있다: 항목 전체가 별칭인 노드
   * (`nodes: [*tpl, ...]`). 소스맵은 #57 이후 그 노드도 찾지만(span 은 별칭 자리) `aliasedNodes` 로
   * 따로 표시하고, 이 집합은 그것을 뺀다. 그런 노드에 좌표를 쓰면 `applyOpsToSource` 가 던지고,
   * dispatch 는 **배열 전체를 취소**한다 — 사용자가 만진 적 없는 형제 하나 때문에 제스처가
   * 통째로 죽는다. bake 처럼 **사용자가 지목하지 않은 노드를 함께 쓰는** 계획은 이 집합으로
   * 걸러야 한다.
   *
   * `anchors` 와 같은 자리에서(소스가 바뀌는 두 지점) 갱신한다 — `buildSnapshot` 에서 뽑으면
   * 드래그 중 매 프레임 파싱이 돈다.
   */
  writableNodes: ReadonlySet<NodeId>;
  model: ResolvedModel | null;
  scene: Scene | null;
  rf: ToReactFlowResult | null;
  viewState: ViewState;
  /** 마지막 저장(or 로드) 시점 docHash 와 다르면 true. */
  dirty: boolean;
  conflict: ConflictInfo | null;
  /** 디스크 파일의 줄종결자 — 앱 내부는 항상 LF 이므로 상태바가 이것을 보여 준다(03-ux §1.6). */
  eol: Eol;
  /**
   * 그 파일의 줄바꿈이 **섞여 있는가**. 참이면 저장이 지배 EOL 로 통일한다 — P6 의 유일한 의도된
   * 예외이므로 상태바가 저장 **전에** 알린다(백로그 #44 를 #46 으로 합쳤다).
   */
  eolMixed: boolean;
  /** R32: reload-then-undo 이후 자동 저장 정지 — 충돌을 해소하거나 직접 저장하면 풀린다. */
  autoSaveSuspended: boolean;
  /**
   * 지금 자동 저장해도 되는 상태인가(§7.2). dirty 이면서 충돌·정지(R32)가 없고, 소스 패널에 미커밋
   * 후보도 없다 — 후보는 `save()` 가 쓰는 소스에 들어 있지 않아 저장해도 dirty 가 안 풀린다.
   */
  autoSaveReady: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

type HistoryEntry =
  /**
   * op 편집(§9 · R35 — 배열 하나 = undo 엔트리 하나).
   *
   * **되돌리기는 역연산 op 이 아니라 편집 직전 소스 텍스트로 한다**(백로그 #74). 역연산은 값만 담고
   * **표기·인용·키 자리를 모르기 때문**이다 — 실측한 손실 셋:
   * - `position: [280, 20]` 을 지웠다 되돌리면 `{x: 280, y: 20}` (컬렉션 표기)
   * - `sublabel: 리버스 프록시` 를 지웠다 되돌리면 `"리버스 프록시"` (plain → 인용)
   * - `layout` 을 지웠다 되돌리면 원래 자리(`variant` 다음)가 아니라 **정준 순서 자리**로 간다(§10.2)
   *
   * 셋 다 "의미는 같고 진단 0건" 이라 조용하고, **undo 로 안 돌아오는 손실**이다. 백로그가 적어 둔
   * 세 선택지(표기 side-table · op 타입 확장 · 형제 표기 휴리스틱)는 전부 첫 줄만 고친다.
   *
   * 소스 스냅샷은 셋을 한 번에 닫고, **P1(소스가 정본)에 더 맞다** — doc 과 소스가 어긋난 상태가
   * 생기더라도 텍스트에서 doc 을 다시 유도하는 쪽이 옳은 복원이다. `source`·`reload` 엔트리가 이미
   * 같은 방식(`ingestSource`)으로 되돌린다 — 세 종류 중 둘이 쓰던 길에 나머지 하나를 합친 것이다.
   *
   * 역연산 op 을 **저장하지 않는다**(예전에는 `backward` 로 들고 있었다). `applyOps` 의 역연산 계약은
   * 그대로 살아 있고 `patch.test.ts` 와 `document.test.ts` 의 동치성 property 가 그것을 덮는다 —
   * 다만 undo 경로가 그것을 런타임에 연습하지는 않게 됐다.
   */
  | { kind: "patch"; forward: DocPatchOp[]; backwardSource: string }
  // EOL 도 함께 실어야 한다 — reload 는 디스크 바이트를 채택하는 전이이고, 그 되돌리기는
  // EOL 까지 되돌려야 저장 시 원래 바이트로 복원된다(#32 불변식 C).
  // `diskSource` 는 그때 디스크에 있던 것 — 좌표만 병합은 `forwardSource` 와 다르다(`applyReloadTransition`).
  | {
      kind: "reload";
      forwardSource: string;
      backwardSource: string;
      forwardEol: EolInfo;
      backwardEol: EolInfo;
      diskSource: string;
    }
  /**
   * 사용자의 소스 텍스트 편집(§2.1). `reload` 와 같은 소스 스냅샷이지만 **의미가 다르다** —
   * reload 의 undo 는 "디스크(에이전트) 변경을 되돌린다" 라서 R32 충돌 배너 + 자동저장 정지를
   * 발동하는데, 내가 방금 타이핑한 것을 undo 했다고 충돌 배너가 뜨면 안 된다.
   */
  | { kind: "source"; forwardSource: string; backwardSource: string };

export type AutoSaveResult = "saved" | "refused" | "external" | "skipped";

export interface EditorStore {
  getState(): EditorSnapshot;
  subscribe(listener: () => void): () => void;

  load(source: string): Promise<void>;
  /**
   * 배열을 주면 전부 하나의 히스토리 엔트리로 묶인다(undo 1회에 원복).
   *
   * **적용됐는지를 돌려준다** — 실패는 던지지 않고 `opError` 로 표시되므로, 호출자가 성공을
   * 전제로 후속 UI(선택 해제·완료 알림)를 하면 **거짓말을 하게 된다**(실측: 앵커 가드가 거부한
   * 삭제가 "삭제됨" 배너를 띄웠다).
   */
  dispatch(op: DocPatchOp | DocPatchOp[]): Promise<boolean>;
  undo(): Promise<void>;
  redo(): Promise<void>;

  setActiveView(id: string | null): Promise<void>;
  toggleSessionCollapse(nodeId: NodeId): Promise<void>;
  /** 세션 오버라이드를 버려 문서·뷰 값이 다시 드러나게 한다(히스토리 엔트리 없음). */
  clearSessionCollapse(nodeId: NodeId): Promise<void>;
  /** 지금 보이는 접힘이 어느 층에서 왔는가 — 인스펙터 출처 표기용. */
  collapseOrigin(nodeId: NodeId): "doc" | "view" | "session";
  setOthersOverride(mode: "dim" | "hide" | null): Promise<void>;
  /**
   * 수동 개별 숨김 토글(§5.6) — 뷰·접힘과 독립인 세션 상태. 문서를 건드리지 않아 비-dirty 이고
   * 히스토리 엔트리도 만들지 않는다(세션 collapse 와 같다, §10.1).
   */
  toggleHidden(nodeId: NodeId): Promise<void>;
  /** 수동 숨김 전체 해제(`Shift+H`). 이미 비어 있으면 재계산하지 않는다. */
  clearHidden(): Promise<void>;

  /**
   * 소스 텍스트 편집을 커밋 시도한다(§2.1 파이프라인의 스토어 쪽 절반).
   *
   * **깨진 소스는 스토어에 들어오지 않는다** — 검사(`checkSource`)를 통과한 경우에만 커밋하고,
   * 실패하면 스토어는 그대로 두고 검사 결과만 돌려준다(후보는 에디터에만 존재). 스토어의
   * `source` 가 항상 유효해야 저장(Mod+S)이 못 여는 파일을 디스크에 쓰지 않는다.
   */
  applySourceEdit(source: string): Promise<SourceCheck>;
  /**
   * 소스 패널에 미커밋 후보(에디터 ≠ 스토어)가 있는지 알린다. dirty 판정에 합산되어 외부 파일
   * 변경이 **무경고 자동 리로드로 타이핑을 덮는 것**을 막는다(§2.3 — dirty 면 충돌 배너).
   * 후보는 스토어 밖(에디터)에만 존재하므로 스토어가 스스로 알 수 없다.
   */
  setEditingCandidate(active: boolean): void;

  save(): Promise<void>;
  /**
   * 자동 저장 한 번(§7.2). `save()` 와 달리 쓰기 **직전에 디스크를 읽어** 본 적 없는 내용이면 덮어쓰지
   * 않고 외부 변경으로 넘긴다 — 사람이 누른 저장이 아니라서 에이전트의 편집을 지울 자격이 없다.
   *
   * `refused` 는 문서에 새 오류가 있어 쓰지 않았다는 뜻이다(#55). 쓰기 자체의 실패는 reject 한다.
   */
  autoSave(): Promise<AutoSaveResult>;
  externalChange(newSource: string): Promise<void>;
  resolveConflict(mode: ConflictResolution): Promise<void>;

  /** 드래그로 얻은 절대(월드) 좌표 → 부모 content-box 상대좌표(R10) 정수 반올림. */
  toRelativePosition(nodeId: NodeId, absolute: Vec2): Vec2;
  /**
   * 같은 변환을 **부모를 직접 지정해서** 한다 — 아직 문서에 없는 노드(팔레트 생성)에 필요하다.
   * `parentId: null` 이면 최상위이므로 절대좌표 그대로.
   */
  toRelativePositionIn(parentId: NodeId | null, absolute: Vec2): Vec2;

  /**
   * 드래그 중 실시간 미리보기 — 캐시된 레이아웃 rect 에서 서브트리만 델타 이동해
   * compile(재라우팅 포함)만 다시 돈다. ELK·소스·doc·undo 히스토리는 불변.
   * 커밋은 기존대로 드래그 종료 시 dispatch(node.set position) 1회.
   */
  previewNodeDrag(nodeId: NodeId, absolute: Vec2): void;
  /**
   * 리사이즈 중 실시간 미리보기 — 엣지가 새 경계에 따라붙게 한다(박스는 RF 가 이미 늘려준다).
   * ELK·소스·doc·히스토리 불변. 부모 auto 크기·형제 재배치는 커밋 후 ELK 가 정리한다.
   */
  previewNodeResize(nodeId: NodeId, rect: Rect): void;

  /**
   * waypoint 핸들 드래그 중 실시간 미리보기 — 해당 엣지만 waypoints 를 덮어쓴 모델로
   * compile(재라우팅)만 다시 돈다. ELK·소스·doc·undo 히스토리는 불변.
   * 커밋은 드래그 종료 시 dispatch(edge.set waypoints) 1회.
   */
  previewEdgeWaypoints(edgeId: EdgeId, waypoints: readonly Vec2[]): void;
}

const initialViewState: ViewState = {
  activeViewId: null,
  sessionCollapsed: new Map<NodeId, boolean>(),
  focus: null,
  othersOverride: null,
  hidden: new Set<NodeId>(),
};

/**
 * 수동 숨김 집합에서 **문서에 없는 id 를 뺀다**. 참조가 바뀌지 않으면 그대로 돌려준다 —
 * 매 recompute 새 `ViewState` 를 만들면 그것을 deps 로 쓰는 소비자가 헛돌게 된다.
 */
function pruneHidden(view: ViewState, model: ResolvedModel): ViewState {
  const hidden = view.hidden;
  const collapsed = view.sessionCollapsed;
  const keptHidden = hidden === undefined ? undefined : [...hidden].filter((id) => model.nodes.has(id));
  // `sessionCollapsed` 도 같이 걷는다(#54). 남겨 두면 죽은 오버라이드가 **부활**한다 — 노드를
  // 지웠다가 undo 하면 같은 id 가 돌아오면서 예전 세션 값이 다시 문서 값을 덮는다. `hidden` 이
  // 정리되는 이유(§5.6 "되돌릴 수단이 없다")와 같은 부류의 누출이다.
  const keptCollapsed = [...collapsed].filter(([id]) => model.nodes.has(id));
  const hiddenSame = keptHidden === undefined || keptHidden.length === hidden!.size;
  const collapsedSame = keptCollapsed.length === collapsed.size;
  if (hiddenSame && collapsedSame) return view; // 참조 동일성 유지 — 불필요한 재렌더를 만들지 않는다
  return {
    ...view,
    ...(hiddenSame ? {} : { hidden: new Set(keptHidden) }),
    ...(collapsedSame ? {} : { sessionCollapsed: new Map(keptCollapsed) }),
  };
}

/**
 * 문서가 선언한 **초기 뷰** — 01-schema §218 의 `default: true` (*"문서 열 때 초기 뷰. true는
 * 최대 1개(E208)"*). 백로그 #75.
 *
 * 이 필드는 파싱·보존되고 E208 이 유일성까지 검사하는데 **읽는 곳이 없었다** — 스토어가
 * `activeViewId: null` 로 시작하고 아무도 채우지 않아, 픽스처가 `auth-view … default: true` 를
 * 갖고 있어도 스튜디오는 늘 `전체` 로 열렸다. 스펙이 정의한 유일한 소비처가 비어 있던 셈이다.
 *
 * **`load` 에서만 적용한다 = "문서 열 때" 의 경계.** 리로드(`applyReloadTransition` — 외부 변경
 * 채택·충돌 해소·reload undo/redo)는 **같은 문서의 갱신**이라 사용자가 고른 뷰를 지킨다. 뷰 전환은
 * dirty 를 만들지 않는 세션 상태이고(§9), 에이전트가 파일을 고칠 때마다 보던 뷰가 튕기면 그게 더
 * 놀랍다. 파일 열기는 App 이 **새 스토어**를 만들어 `load` 하므로(`App.tsx` 파일 열기 경로) 앞
 * 문서의 세션 상태가 새어 들 자리도 없다.
 *
 * E208(둘 이상)이면 첫 번째를 취하는데, 그 문서는 error 진단이라 `recompute` 가 파이프라인을
 * 건너뛰어 애초에 렌더되지 않는다 — 임의 선택이 화면에 닿지 않는다.
 */
/** 소스에서 정의를 고칠 수 있는 노드 — 소스맵의 노드에서 별칭 항목(과 그 자손)을 뺀다(#57). */
function writableNodeIds(source: string): Set<NodeId> {
  const map = buildSourceMap(source);
  return new Set([...map.nodes.keys()].filter((id) => !map.aliasedNodes.has(id)));
}

function initialActiveViewId(doc: ArchDoc | null): string | null {
  return doc?.views?.find((v) => v.default === true)?.id ?? null;
}

/**
 * 활성 뷰가 **문서에서 사라졌으면 `전체`(null) 로 되돌린다** — `pruneHidden` 과 같은 부류의
 * 누출이다(세션 상태 vs 바뀐 모델).
 *
 * `activeViewId` 는 지금까지 사실상 `null` 이라 이 구멍이 잘 안 보였다. #75 가 **열자마자 non-null**
 * 로 만들면서 흔한 경로가 됐다: 소스 패널에서 활성 뷰의 `id` 를 고치거나 그 뷰 항목을 지우면 죽은
 * id 가 남아 **툴바의 어떤 칩도 활성으로 보이지 않고 상태바가 없는 뷰 이름을 표시한다**(`view.remove`
 * 에 대해 이미 실측된 증상 — `App.tsx` 의 `deleteView` 주석).
 *
 * **되돌리는 값은 `null` 이지 "새 default" 가 아니다.** id 를 고친 것(rename)과 지운 것(delete)을
 * 구별할 수 없어서, rename 을 따라가려다 delete 에서 사용자를 엉뚱한 뷰로 끌고 갈 위험이 있다.
 * `전체` 는 언제나 참인 상태이고 칩 하나만 다시 누르면 된다 — `deleteView` 가 이미 고른 판례다.
 */
function pruneActiveView(view: ViewState, model: ResolvedModel): ViewState {
  const id = view.activeViewId;
  if (id === null || id === "all") return view; // R21: `all` 은 예약된 암묵 전체 뷰
  if (model.views.some((v) => v.id === id)) return view;
  return { ...view, activeViewId: null };
}

// ── R32 "좌표만 병합": disk 구조 + 로컬 position 재적용 ──────────────

/** 좌표는 **부모 content-box 상대**라(01-schema §4.1) 어느 부모 밑에서 잰 값인지가 값의 일부다. */
interface LocalPlacement {
  position: Vec2;
  parentId: NodeId | null;
}

function collectPositions(
  nodes: readonly NodeDef[] | undefined,
  parentId: NodeId | null,
  out: Map<NodeId, LocalPlacement>,
): void {
  for (const n of nodes ?? []) {
    if (n.position) out.set(n.id, { position: n.position, parentId });
    collectPositions(n.children, n.id, out);
  }
}

/**
 * 디스크 구조 위에 로컬 좌표를 얹는다 — **부모가 같은 노드에만**.
 *
 * 부모를 안 보고 얹으면 에이전트가 옮긴 노드에 **옛 부모 프레임의 값**이 그대로 박힌다. 상대좌표는
 * 새 부모 안에서 다른 자리를 뜻하므로 노드가 엉뚱한 곳으로 가는데 **진단은 0건**이다(재현: 로컬에서
 * `zone-a` 밑 `{x:40,y:40}` 이던 노드를 에이전트가 `zone-b` 로 옮기면 그 값이 `zone-b` 기준으로
 * 재해석된다). 캔버스 재부모화는 이 위험을 알아서 `planReparent` 가 좌표를 **지우거나 다시 재는데**
 * (`reparent.ts` 의 916px 실측 주석), 병합만 그 판례를 우회하고 있었다.
 *
 * 부모가 바뀐 노드는 **디스크 쪽 배치를 따른다** — R32 의 이 모드가 *"디스크 구조를 채택"* 이므로
 * 구조가 바뀐 노드의 자리는 그 구조를 만든 쪽이 정하는 것이 맞다. auto 부모로 옮겨진 경우까지
 * 함께 해결된다(얹었다면 W303 죽은 필드가 남았다).
 *
 * 버린 개수는 세어서 알린다 — 사용자는 "좌표 유지" 를 골랐으므로 일부가 버려졌다면 말해야 한다.
 */
function applyPositions(
  nodes: NodeDef[] | undefined,
  parentId: NodeId | null,
  placements: ReadonlyMap<NodeId, LocalPlacement>,
  dropped: NodeId[],
): void {
  for (const n of nodes ?? []) {
    const p = placements.get(n.id);
    if (p !== undefined) {
      if (p.parentId === parentId) n.position = p.position;
      else dropped.push(n.id);
    }
    applyPositions(n.children, n.id, placements, dropped);
  }
}

function mergeCoordsOntoDisk(diskSource: string, localDoc: ArchDoc | null): { doc: ArchDoc; dropped: NodeId[] } {
  const { data } = parseDocument(diskSource);
  const { doc } = validate(data);
  const diskDoc: ArchDoc = doc ? structuredClone(doc) : { version: 1, nodes: [] };
  const dropped: NodeId[] = [];
  if (localDoc) {
    const placements = new Map<NodeId, LocalPlacement>();
    collectPositions(localDoc.nodes, null, placements);
    applyPositions(diskDoc.nodes, null, placements, dropped);
  }
  return { doc: diskDoc, dropped };
}

function resolveActiveViewDef(model: ResolvedModel | null, activeViewId: string | null): ViewDef | null {
  if (!model || !activeViewId || activeViewId === "all") return null; // R21
  return model.views.find((v) => v.id === activeViewId) ?? null;
}

class EditorStoreImpl implements EditorStore {
  private source = "";
  private doc: ArchDoc | null = null;
  /** **문서** 진단 — `validate` 산물이다. `ingestSource` 만 쓴다. */
  private diagnostics: Diagnostic[] = [];
  /**
   * 앵커·별칭 그래프(ADR 0006). **읽기 전용**으로 스냅샷에 실어 인스펙터가 "이 값은 N곳이
   * 공유한다" 를 보여 준다. 소스가 바뀌는 두 지점(`ingestSource`·`applyOpsAtomically`)에서만
   * 갱신한다 — `buildSnapshot` 안에서 뽑으면 드래그 중 매 프레임 파싱이 돈다.
   */
  private anchors: AnchorGraph = emptyAnchorGraph();
  /** 직전 편집이 끊은 앵커 공유(ADR 0006 Phase 2). 스냅샷의 같은 이름 필드 주석 참조. */
  private sharingBreak: { count: number; seq: number } | null = null;
  /** 직전 `resolveConflict("coords")` 가 부모 변경 때문에 버린 좌표 수. 스냅샷 주석 참조. */
  private coordsDropped: { count: number; seq: number } | null = null;
  /** 소스맵이 찾을 수 있는 노드 id — 스냅샷의 같은 이름 필드 주석 참조. */
  private writableNodes: ReadonlySet<NodeId> = new Set();
  private editSeq = 0;
  /**
   * **연산** 진단(E999) — 문서가 아니라 방금 시도한 동작이 실패한 것이다. 시도마다 소거한다.
   *
   * 예전에는 이것도 `this.diagnostics` 에 **누적**했다. 그런데 `recompute` 는 error 심각도가
   * 하나라도 있으면 조기 반환하므로(§2.1 "실패 시 캔버스는 마지막 유효 상태 유지"), 패치가 한 번
   * 실패하면 그 E999 가 영구히 남아 **이후 성공한 모든 편집이 캔버스에 닿지 않았다** — 문서와
   * 소스는 옳게 바뀌는데 화면만 얼어 있어 "편집이 먹지 않는 에디터" 가 된다. 유일한 탈출구가
   * `ingestSource`(소스 패널 타이핑·리로드·파일 열기)뿐이었다(#11 조사에서 실측).
   *
   * 범주가 다르다: 패치 실패는 doc·source 를 **건드리지 않고** 반환하므로 문서는 직전과 똑같이
   * 유효하다. 그것을 문서 오류로 세는 것이 범주 오류였다. 화면에는 그대로 보여준다(스냅샷에서
   * 합친다) — 사라지는 것은 "차단" 자격뿐이다.
   *
   * `kind` 로 소거 시점이 갈린다. `patch` 는 **다음 패치 시도**가 지운다 — 실패 직후의 `recompute`
   * 가 지우면 사용자가 메시지를 볼 수 없다(패치가 실패해도 문서는 유효해서 그 재계산은 성공한다).
   * `compute` 는 재계산 자신의 실패라 **성공한 재계산**이 지운다(뷰만 바꿔도 회복된다).
   * `save` 는 다음 저장 시도가 지운다(#55).
   */
  private opError: { kind: "patch" | "compute" | "save"; diag: Diagnostic } | null = null;
  private model: ResolvedModel | null = null;
  private scene: Scene | null = null;
  private rf: ToReactFlowResult | null = null;
  /** ELK 레이아웃 캐시 — doc 이 안 바뀐 재계산(뷰/세션 변경)은 ELK(≈120ms) 를 건너뛴다(R37). */
  // `opts` 를 `result` 와 **짝지어** 보관한다 — 좌표 역변환(`toParentRelative`)은 그 rects 를 만든
  // 것과 **같은** 옵션을 써야 한다. 따로 조립하면 문서 `defaults.layout.padding` 이 조용히
  // 버려져 좌표가 어긋난다(백로그 #35 결함 본체).
  private layoutCache: { hash: string; result: LayoutResult; opts: LayoutOptions } | null = null;
  private viewState: ViewState = initialViewState;
  private savedHash: string | null = null;
  private savedSource: string | null = null;
  /**
   * 지금 `save()` 하면 쓰일 EOL(#32). **디스크 진입점에서만 갱신된다** — `load`·`externalChange`·
   * 충돌 해소·reload 의 undo/redo. `ingestSource`(소스 편집·패치·undo 가 공유하는 퍼널)에서
   * 재감지하면 사용자의 첫 소스 편집이 파일 EOL 을 LF 로 갈아버린다.
   */
  private eolInfo: EolInfo = { eol: "\n", mixed: false };
  /** 소스 패널의 미커밋 후보 존재 여부 — dirty 에 합산(외부 변경 시 충돌 배너 유도). */
  private editingCandidate = false;
  /** §7.1 합류: 마지막 소스 편집 커밋 시각 — 2초 안의 연속 커밋은 한 히스토리 엔트리로 합친다. */
  private lastSourceEditAt = 0;
  private conflict: ConflictInfo | null = null;
  private autoSaveSuspended = false;
  /**
   * 우리가 아는 디스크의 **원본 바이트** — 마지막으로 읽었거나 썼거나 쓰는 중인 것. 파일 감시의 에코를
   * 가르는 기준이다(§2.3). `savedSource` 로는 못 가른다: 그쪽은 EOL 을 접은 값이고, 충돌 중에는
   * 디스크가 아니라 내 기준선을 가리킨다.
   */
  private diskRaw: string | null = null;
  /** 저장을 줄 세운다 — 겹친 쓰기가 순서를 뒤집으면 옛 내용이 디스크에 남는다. */
  private saveQueue: Promise<unknown> = Promise.resolve();
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private listeners = new Set<() => void>();
  /**
   * React 18/19 useSyncExternalStore 계약: getSnapshot() 은 상태가 안 바뀌었으면 반드시
   * 같은 참조를 반환해야 한다(안 그러면 "getSnapshot should be cached" 경고 + 매 렌더 재구독으로
   * 인한 잠재적 무한 루프). notify() 시점에만 새 스냅샷을 굽고, getState() 는 그 캐시를 반환한다.
   */
  private cachedSnapshot: EditorSnapshot;

  constructor(private readonly filePort: FilePort) {
    this.cachedSnapshot = this.buildSnapshot();
  }

  /**
   * doc 해시 **또는 소스 문자열**이 마지막 저장과 다르면 dirty. 소스 비교가 없으면 주석·공백만
   * 고친 편집이 "저장됨" 으로 보이고, 외부 변경 감지의 dirty 판정이 그 편집을 조용히 덮어쓴다.
   */
  private isDirty(): boolean {
    if (this.editingCandidate) return true;
    if (this.doc !== null && hashValue(this.doc) !== this.savedHash) return true;
    return this.savedSource !== null && this.source !== this.savedSource;
  }

  private canAutoSave(dirty = this.isDirty()): boolean {
    return dirty && this.conflict === null && !this.autoSaveSuspended && !this.editingCandidate;
  }

  private buildSnapshot(): EditorSnapshot {
    const dirty = this.isDirty();
    return {
      fileName: this.filePort.name,
      source: this.source,
      doc: this.doc,
      // 문서 진단 + 마지막 연산 실패를 합쳐 보여준다 — 패널·상태바는 둘을 구분하지 않는다.
      diagnostics: this.opError === null ? this.diagnostics : [...this.diagnostics, this.opError.diag],
      anchors: this.anchors,
      sharingBreak: this.sharingBreak,
      coordsDropped: this.coordsDropped,
      writableNodes: this.writableNodes,
      model: this.model,
      scene: this.scene,
      rf: this.rf,
      viewState: this.viewState,
      dirty,
      conflict: this.conflict,
      // 스냅샷은 **flat** 으로 노출한다 — 소비자(StatusBar)가 묶음을 알 이유가 없고 기존 단정도 그대로다.
      eol: this.eolInfo.eol,
      eolMixed: this.eolInfo.mixed,
      autoSaveSuspended: this.autoSaveSuspended,
      autoSaveReady: this.canAutoSave(dirty),
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
    };
  }

  // ── 공개: 스냅샷/구독 ──────────────────────────────────────────
  getState = (): EditorSnapshot => this.cachedSnapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private notify(): void {
    this.cachedSnapshot = this.buildSnapshot();
    for (const l of this.listeners) l();
  }

  // ── 소스 수용 공통 경로 (load/reload 공용) ─────────────────────
  private ingestSource(source: string): void {
    // 불변식 A: 스토어 소스에는 `\r` 이 없다 — 그래야 "에디터 doc == 스토어 소스" 가 참이 되고
    // SourcePanel 의 네 동일성 비교와 span↔캐럿 오프셋 정합이 성립한다(#32).
    // 방어적으로 여기서도 접는다: 미래에 EOL 을 안 떼는 새 디스크 경로가 생겨도 불변식은 선다.
    // 대가 — 그 경로는 **조용히 파일을 LF 로 바꾼다**. 안전망은 진입점별 바이트 왕복 매트릭스
    // 테스트(`sourceEol.test.ts`) 하나뿐이므로, 새 진입점을 추가하면 그 매트릭스에 줄을 더할 것.
    // **여기서 EOL 을 재감지하지 않는다** — 이 퍼널은 사용자 편집도 지나간다.
    this.source = toLf(source);
    /**
     * **`this.source`(LF) 를 파싱한다** — 원본이 아니라. 앵커 그래프의 오프셋은 스냅샷 소비자가
     * 보는 소스와 같은 좌표계여야 하는데, CRLF 파일에서 원본을 파싱하면 **줄 수만큼 어긋난다**
     * (#56 조사). `data` 는 EOL 과 무관하므로 기존 동작은 그대로다.
     */
    const { data, doc: ydoc } = parseDocument(this.source);
    const { doc, diagnostics } = validate(data);
    this.diagnostics = diagnostics;
    this.anchors = extractAnchorGraph(ydoc, this.source);
    this.writableNodes = writableNodeIds(this.source);
    this.opError = null; // 새 문서 = 새 세계. 지난 연산 실패는 이 문서와 무관하다.
    if (doc) this.doc = doc; // 구조 붕괴(doc undefined)면 마지막 유효 doc 유지 — recompute 가 blocking error 로 파이프라인 skip
  }

  /** dirty 판정의 기준선을 이 소스로 둔다. 지금 소스와 다르면 곧바로 dirty 다. */
  private markSaved(source: string): void {
    this.savedSource = source;
    const doc = source === this.source ? this.doc : (validate(parseDocument(source).data).doc ?? null);
    this.savedHash = doc ? hashValue(doc) : null;
  }

  /**
   * `eol` 은 **추론하지 않고 파라미터로 받는다**(#32). `resolveConflict("coords")` 가 넘기는
   * 병합 소스는 `YAML.stringify` 산물이라 항상 LF 인데, 여기서 재감지하면 CRLF 파일이 충돌
   * 해소 한 번으로 조용히 LF 가 된다.
   */
  private async applyReloadTransition(
    newSource: string,
    recordHistory: boolean,
    eol: EolInfo,
    /**
     * 지금 **디스크에 있는** 소스. 보통은 `newSource` 그 자체지만 좌표만 병합(R32)은 디스크에 없는
     * 문서를 만든다 — 그것을 기준선으로 삼으면 아무도 쓰지 않은 병합 결과가 "저장됨" 으로 보인다.
     */
    diskSource: string = newSource,
  ): Promise<void> {
    const prevSource = this.source;
    const prevEol = this.eolInfo;
    this.ingestSource(newSource);
    this.eolInfo = eol;
    if (recordHistory) {
      this.undoStack.push({
        kind: "reload",
        forwardSource: newSource,
        backwardSource: prevSource,
        forwardEol: eol,
        backwardEol: prevEol,
        diskSource,
      });
      this.redoStack = [];
    }
    this.markSaved(diskSource); // 보통은 디스크와 동기화된 상태(clean)
    this.conflict = null;
    await this.recompute();
  }

  // ── load ────────────────────────────────────────────────────────
  async load(raw: string): Promise<void> {
    this.undoStack = [];
    this.redoStack = [];
    this.autoSaveSuspended = false;
    // 디스크 진입점 — 여기서 EOL 을 문서 속성으로 떼어낸다(#32). 시그니처는 그대로 두어
    // 호출부(App 의 픽스처 시드·파일 열기)를 건드리지 않는다.
    this.diskRaw = raw;
    this.eolInfo = readEolInfo(raw);
    const source = toLf(raw);
    this.ingestSource(source);
    // 01-schema §218 — `default: true` 뷰가 초기 뷰다(#75). **여기서만** 적용한다(`initialActiveViewId` 주석).
    this.viewState = { ...this.viewState, activeViewId: initialActiveViewId(this.doc) };
    this.savedHash = this.doc ? hashValue(this.doc) : null;
    this.savedSource = source;
    this.conflict = null;
    await this.recompute();
  }

  // ── recompute: resolve → layout → compile ──────────────────────
  private async recompute(): Promise<void> {
    if (!this.doc) {
      this.notify();
      return;
    }
    // **문서** 진단만 차단 자격이 있다(위 `opError` 주석 참조).
    const hasBlockingErrors = this.diagnostics.some((d) => d.severity === "error");
    if (hasBlockingErrors) {
      // 03-ux §2.1: 실패 시 캔버스는 마지막 유효 상태 유지 — model/scene/rf 를 건드리지 않는다.
      this.notify();
      return;
    }
    try {
      const model = resolve(this.doc);
      // 레이아웃 캐시(R37): doc 해시가 같으면 ELK 재실행 생략 → 뷰/세션 변경이 116ms → ~1ms.
      let layoutResult: LayoutResult;
      if (this.layoutCache && this.layoutCache.hash === model.docHash) {
        layoutResult = this.layoutCache.result;
      } else {
        const opts = resolveOptions(toLayoutOptions(this.doc.defaults?.layout));
        layoutResult = await layout(model, opts);
        this.layoutCache = { hash: model.docHash, result: layoutResult, opts };
      }
      // **수동 숨김을 모델과 대조한다.** `viewState.hidden` 은 세션 상태라 문서 변경(편집·undo·
      // 외부 리로드·파일 열기)을 그냥 통과하는데, 숨긴 노드가 사라지면 그 id 가 집합에 남아
      // 상태바 `숨김 N` 이 영구히 켜진다 — 그리고 아웃라인에 그 행이 없으니 **되돌릴 수단이 없다**
      // (`Shift+H` 전체 해제만 남는다). 컴파일 전에 걸러 카운터와 화면이 같은 사실을 말하게 한다.
      this.viewState = pruneHidden(this.viewState, model);
      this.viewState = pruneActiveView(this.viewState, model); // #75 — 죽은 활성 뷰 id 정리
      const scene = compile(model, layoutResult, this.viewState, { router: route });
      this.model = model;
      this.scene = scene;
      this.rf = toReactFlow(scene);
      // 재계산이 성공했으므로 **재계산 자신의** 지난 실패는 지운다(패치 실패는 남긴다 — 위 주석).
      if (this.opError?.kind === "compute") this.opError = null;
    } catch (err) {
      this.opError = {
        kind: "compute",
        diag: {
          code: "E999",
          severity: "error",
          message: `Internal error: ${err instanceof Error ? err.message : String(err)}`,
          path: [],
        },
      };
    }
    this.notify();
  }

  // ── dispatch (편집의 유일 통로) ─────────────────────────────────
  async dispatch(op: DocPatchOp | DocPatchOp[]): Promise<boolean> {
    if (!this.doc) return false;
    const ops = Array.isArray(op) ? op : [op];
    if (ops.length === 0) return false;
    // **적용 전 소스를 붙잡는다**(#74) — 표기·인용·키 자리를 담은 유일한 정본이다.
    const backwardSource = this.source;
    const inverse = this.applyOpsAtomically(ops);
    if (inverse) {
      this.undoStack.push({ kind: "patch", forward: ops, backwardSource });
      this.redoStack = [];
    }
    await this.recompute();
    return inverse !== null;
  }

  /**
   * doc 과 소스를 **둘 다 성공한 뒤에** 커밋한다. 성공 시 역연산(undo 용)을, 실패 시 null 을 준다.
   *
   * `applyOpsToSource` 는 패치가 소스를 깨뜨리면 던진다. 먼저 doc 을 갱신해두면 그 시점에
   * doc↔source 가 어긋난 채로 남아 이후 편집·저장이 모두 잘못된 소스를 기준으로 돈다.
   */
  private applyOpsAtomically(ops: DocPatchOp[]): DocPatchOp[] | null {
    if (!this.doc) return null;
    // 새 시도가 시작된다 — 지난 시도의 결과는 여기서 지운다.
    this.opError = null;
    try {
      const { doc, inverse } = applyOps(this.doc, ops);
      const { source: nextSource, report } = applyOpsToSourceReported(this.source, ops);
      this.doc = doc;
      this.source = nextSource;
      // 앵커 그래프는 소스가 바뀔 때마다 다시 뽑는다 — 낡은 그래프는 오프셋이 어긋나 위험하다.
      this.anchors = extractAnchorGraph(parseDocument(nextSource).doc, nextSource);
      this.writableNodes = writableNodeIds(nextSource);
      // 전개가 있었으면 알린다 — 사용자가 화면에서 볼 수 없는 결과다(다른 노드가 옛 값으로 굳는다).
      if (report.expandedAliases > 0) {
        this.sharingBreak = { count: report.expandedAliases, seq: ++this.editSeq };
      }
      /**
       * **패치 뒤에 문서를 다시 검증한다**(#54 조사에서 드러난 구멍).
       *
       * 예전에는 `this.diagnostics` 를 `ingestSource` 만 썼다. 그래서 op 가 문서를 무효로 만들어도
       * (예: 노드를 지우면서 그것을 가리키는 엣지를 안 지움) **진단이 0건**이었고, `compile` 이
       * 끊긴 엣지를 조용히 버려 화면상 정상으로 보였으며, `save()` 가 그 무효 문서를 디스크에 쓰고
       * dirty 를 풀었다. 오류는 다음 열기에서야 나타났다 — 그때 `scene: null`.
       *
       * 재검증은 그 조용함을 없앤다: 잘못된 op 열은 즉시 진단 패널에 뜨고 `recompute` 가 마지막
       * 유효 상태를 지킨다. 되돌리기는 `Mod+Z` 한 번이다(op 열 = undo 엔트리 1개).
       *
       * **롤백은 하지 않는다.** 이미 오류를 품은 문서를 열어 편집하는 경우가 있고(로드 경로는
       * 그것을 허용한다), 롤백하면 그런 문서는 아무것도 못 고치는 상태가 된다 — 소스 패널의
       * 기준선 강등(`checkSource`)이 같은 이유로 존재한다.
       */
      this.diagnostics = validate(doc).diagnostics;
      return inverse;
    } catch (err) {
      this.opError = {
        kind: "patch",
        diag: {
          code: "E999",
          severity: "error",
          message: `Could not apply the patch: ${err instanceof Error ? err.message : String(err)}`,
          path: [],
        },
      };
      return null;
    }
  }

  async undo(): Promise<void> {
    const entry = this.undoStack.pop();
    if (!entry) return;
    if (entry.kind === "patch") {
      // 편집 직전 바이트로 되돌린다(#74) — 실패 분기가 없다: 이미 우리가 갖고 있던 소스다.
      this.ingestSource(entry.backwardSource);
    } else if (entry.kind === "source") {
      // 내 소스 편집의 undo — 평범한 되돌리기다. reload 와 달리 충돌 의미가 없다.
      this.ingestSource(entry.backwardSource);
    } else {
      this.ingestSource(entry.backwardSource);
      this.eolInfo = entry.backwardEol; // 바이트를 되돌리려면 EOL **성질 전체**를 되돌린다(#32·#46)
      // R32: reload-then-undo → conflict 상태로 전이 + 자동저장 정지(에이전트 변경 무경고 소실 방지).
      this.conflict = { diskSource: entry.forwardSource, diskEol: entry.forwardEol };
      this.autoSaveSuspended = true;
    }
    this.redoStack.push(entry);
    await this.recompute();
  }

  async redo(): Promise<void> {
    const entry = this.redoStack.pop();
    if (!entry) return;
    if (entry.kind === "patch") {
      if (!this.applyOpsAtomically(entry.forward)) {
        this.redoStack.push(entry); // 실패 — 스택을 되돌린다
        await this.recompute();
        return;
      }
    } else if (entry.kind === "source") {
      this.ingestSource(entry.forwardSource);
    } else {
      this.ingestSource(entry.forwardSource);
      this.eolInfo = entry.forwardEol; // #32·#46
      this.markSaved(entry.diskSource); // reload 재적용 = 디스크 재동기화
      this.conflict = null;
      this.autoSaveSuspended = false;
    }
    this.undoStack.push(entry);
    await this.recompute();
  }

  async applySourceEdit(source: string): Promise<SourceCheck> {
    // 기준선 = 현재 커밋된 소스 — 이미 있던 문법 오류(중복 키 등)는 편집을 막지 않는다.
    const check = checkSource(source, this.source);
    if (!check.ok) return check; // 스토어 불변 — 후보는 에디터에만 있다
    if (source === this.source) return check; // 값 동일 — 히스토리·재계산을 만들지 않는다
    const prevSource = this.source;
    this.ingestSource(source);
    // §7.1 합류 규칙: 타이핑 burst 는 모델 히스토리에 `소스 편집` **1건**이다. 커밋은 400ms
    // 마다 오지만(캔버스 실시간성), 직전 엔트리가 소스 편집이고 2초 안이면 forward 만 갱신해
    // 합친다 — 에디터 밖 undo 가 400ms 조각이 아니라 burst 단위로 되감기게.
    const top = this.undoStack[this.undoStack.length - 1];
    const now = Date.now();
    if (top?.kind === "source" && now - this.lastSourceEditAt < 2000) {
      top.forwardSource = source;
    } else {
      this.undoStack.push({ kind: "source", forwardSource: source, backwardSource: prevSource });
    }
    this.lastSourceEditAt = now;
    this.redoStack = [];
    await this.recompute();
    return check;
  }

  setEditingCandidate(active: boolean): void {
    if (this.editingCandidate === active) return;
    this.editingCandidate = active;
    this.notify(); // dirty 가 바뀐다 — 상태바 "저장 안 됨" 이 후보 존재를 즉시 반영한다
  }

  // ── 세션 뷰 상태 (문서 비-기록, R19/R20/R22) ─────────────────────
  async setActiveView(id: string | null): Promise<void> {
    this.viewState = { ...this.viewState, activeViewId: id };
    await this.recompute();
  }

  async setOthersOverride(mode: "dim" | "hide" | null): Promise<void> {
    this.viewState = { ...this.viewState, othersOverride: mode };
    await this.recompute();
  }

  async toggleHidden(nodeId: NodeId): Promise<void> {
    const next = new Set(this.viewState.hidden ?? []);
    if (!next.delete(nodeId)) next.add(nodeId);
    this.viewState = { ...this.viewState, hidden: next };
    await this.recompute();
  }

  async clearHidden(): Promise<void> {
    if ((this.viewState.hidden?.size ?? 0) === 0) return;
    this.viewState = { ...this.viewState, hidden: new Set<NodeId>() };
    await this.recompute();
  }

  async toggleSessionCollapse(nodeId: NodeId): Promise<void> {
    const current = this.effectiveCollapsed(nodeId);
    const next = new Map(this.viewState.sessionCollapsed);
    next.set(nodeId, !current);
    this.viewState = { ...this.viewState, sessionCollapsed: next };
    await this.recompute();
  }

  /**
   * 이 노드의 세션 오버라이드를 버려 문서·뷰 값이 다시 드러나게 한다.
   *
   * 세션 오버라이드는 우선순위 최상위라, 한 번 토글한 노드는 문서 `collapsed` 를 고쳐도 화면이
   * 바뀌지 않는다(설정만 있고 지우는 경로가 없었다). 인스펙터가 그 사실을 표기하고 이 액션을
   * 함께 제공한다 — **문서 편집의 부수효과로 지우지는 않는다**: 기본값을 정하는 행위가 지금 보고
   * 있는 화면을 닫아버리면 안 된다(펼쳐서 작업 중인 컨테이너에 "기본은 접힘" 을 설정하는 경우).
   *
   * 문서를 건드리지 않으므로 히스토리 엔트리도 만들지 않는다(캔버스 토글과 같다, §10.1).
   */
  async clearSessionCollapse(nodeId: NodeId): Promise<void> {
    if (!this.viewState.sessionCollapsed.has(nodeId)) return;
    const next = new Map(this.viewState.sessionCollapsed);
    next.delete(nodeId);
    this.viewState = { ...this.viewState, sessionCollapsed: next };
    await this.recompute();
  }

  /** 접힘 상태가 문서 값이 아니라 세션·뷰에서 온 것인지 — 인스펙터의 출처 표기용. */
  collapseOrigin(nodeId: NodeId): "doc" | "view" | "session" {
    if (this.viewState.sessionCollapsed.has(nodeId)) return "session";
    const viewDef = resolveActiveViewDef(this.model, this.viewState.activeViewId);
    if (viewDef?.collapse?.includes(nodeId) || viewDef?.expand?.includes(nodeId)) return "view";
    return "doc";
  }

  private effectiveCollapsed(nodeId: NodeId): boolean {
    const node = this.model?.nodes.get(nodeId);
    if (!node) return false;
    let state = node.def.collapsed === true;
    const viewDef = resolveActiveViewDef(this.model, this.viewState.activeViewId);
    if (viewDef) {
      if (viewDef.collapse?.includes(nodeId)) state = true;
      if (viewDef.expand?.includes(nodeId)) state = false;
    }
    const session = this.viewState.sessionCollapsed.get(nodeId);
    if (session !== undefined) state = session;
    return state;
  }

  // ── 저장 / 외부 변경 / 충돌 ──────────────────────────────────────
  save(): Promise<void> {
    return this.enqueueSave(() => this.writeNow().then(() => undefined));
  }

  autoSave(): Promise<AutoSaveResult> {
    return this.enqueueSave(async () => {
      if (!this.canAutoSave()) return "skipped";
      const { content } = await this.filePort.read();
      if (content !== this.diskRaw) {
        // 감시(700ms 폴링)가 아직 못 본 외부 변경이다. 여기서 쓰면 그 편집이 경고 없이 사라진다.
        await this.externalChange(content);
        return "external";
      }
      if (!this.canAutoSave()) return "skipped"; // 읽는 사이에 충돌·저장이 끼어들었다
      return (await this.writeNow()) ? "saved" : "refused";
    });
  }

  private enqueueSave<T>(job: () => Promise<T>): Promise<T> {
    const run = this.saveQueue.then(job);
    this.saveQueue = run.catch(() => {}); // 실패한 저장이 다음 저장까지 막으면 안 된다
    return run;
  }

  /** 디스크에 쓴다. 문서에 새 오류가 있어 쓰지 않았으면 `false`. */
  private async writeNow(): Promise<boolean> {
    this.opError = null; // 새 저장 시도
    /**
     * **무효 문서를 디스크에 쓰지 않는다**(#55).
     *
     * 예전에는 가드가 없어서, 편집이 문서를 무효로 만든 상태에서 `Mod+S` 를 누르면 깨진 파일이
     * 그대로 저장되고 `dirty` 까지 풀렸다 — 다음에 열면 `scene: null` 이다. `#54` 의 dispatch
     * 재검증이 그 상태를 **보이게** 만들었으니, 이제 나가는 문을 닫는다.
     *
     * 판정은 소스 패널과 **같은 규칙**이다: 기준선(마지막으로 디스크와 일치했던 소스) 대비
     * **새로 생긴** error 만 막는다. 전부 막으면 이미 오류를 품은 파일을 열어 고치는 중인
     * 사용자가 중간 저장을 못 한다 — 문법 오류에서 이미 한 번 배운 실패 양식이다.
     */
    const check = checkSource(this.source, this.savedSource ?? undefined);
    if (!check.ok) {
      const first = check.issues.find((i) => i.diagnostic.severity === "error")?.diagnostic;
      this.opError = {
        kind: "save",
        diag: {
          code: "E999",
          severity: "error",
          message: `Not saved: the document has a new error${first ? `: ${first.code} ${first.message}` : ""}`,
          path: [],
        },
      };
      this.notify();
      return false;
    }
    // **디스크 바이트 ≠ this.source 인 유일한 지점**이고 P6(바이트 보존)의 전부다(#32).
    // 순수 파일이면 `restoreEol(toLf(raw), detectEol(raw)) === raw` 라 열고 저장하면 바이트가 같다.
    // 혼합 줄바꿈 파일에서만 지배 EOL 로 치유된다 — 의도된 유일한 예외.
    const source = this.source;
    const hash = this.doc ? hashValue(this.doc) : null;
    const raw = restoreEol(source, this.eolInfo.eol);
    // **쓰기 전에** 기록한다 — 감시가 `write` 의 완료보다 먼저 새 내용을 읽을 수 있다(§2.3 에코).
    const prevRaw = this.diskRaw;
    this.diskRaw = raw;
    try {
      await this.filePort.write(raw);
    } catch (e) {
      this.diskRaw = prevRaw;
      throw e;
    }
    // 방금 쓴 바이트는 EOL 순수하다 — 혼합이었다면 지금 통일됐다(#46 표시가 평상색으로 돌아간다).
    // **`await` 뒤**에 둔다: 쓰기가 실패하면 파일은 아직 혼합이므로 고지가 남아야 한다.
    this.eolInfo = { ...this.eolInfo, mixed: false };
    // **쓴 것**을 기준선으로 삼는다 — `await` 사이에 사용자가 더 고쳤으면 그 편집은 아직 저장 전이다.
    this.savedHash = hash;
    this.savedSource = source;
    this.conflict = null;
    this.autoSaveSuspended = false; // 디스크를 내 것으로 덮기로 했다 — R32 의 정지 사유가 사라진다
    this.notify();
    return true;
  }

  async externalChange(raw: string): Promise<void> {
    // §2.3 에코 무시 — 내가 방금 쓴 내용이 감시를 타고 돌아온 것이다. 받아들이면 저장할 때마다 리로드가
    // 히스토리에 쌓여 다시 실행이 지워지고, 그새 고친 것이 있으면 나 자신과의 충돌 배너가 뜬다.
    if (raw === this.diskRaw) return;
    this.diskRaw = raw;
    // 디스크 진입점 — load 와 같은 처리(#32).
    const eol = readEolInfo(raw);
    const newSource = toLf(raw);
    const dirtyNow = this.isDirty();
    if (!dirtyNow) {
      await this.applyReloadTransition(newSource, true, eol);
      return;
    }
    // 충돌 중에는 아직 디스크를 채택하지 않았으므로 내 파일의 혼합 여부를 유지한다.
    this.conflict = { diskSource: newSource, diskEol: eol };
    this.notify();
  }

  async resolveConflict(mode: ConflictResolution): Promise<void> {
    if (!this.conflict) return;
    const diskSource = this.conflict.diskSource;
    const diskEol = this.conflict.diskEol;
    if (mode === "disk") {
      this.autoSaveSuspended = false;
      await this.applyReloadTransition(diskSource, true, diskEol);
      return;
    }
    if (mode === "mine") {
      this.conflict = null;
      this.autoSaveSuspended = false; // 사용자가 정했다 — 다음 저장이 디스크를 덮는다(§2.3)
      this.notify();
      return;
    }
    // coords: 디스크 구조 + 로컬 position 재적용(R32).
    const { doc: merged, dropped } = mergeCoordsOntoDisk(diskSource, this.doc);
    if (dropped.length > 0) this.coordsDropped = { count: dropped.length, seq: ++this.editSeq };
    const mergedSource = YAML.stringify(merged);
    this.autoSaveSuspended = false;
    // 디스크 EOL 을 취한다 — 디스크 **구조**를 채택하는 모드이므로, 그 파일을 덮어쓸 때
    // 에이전트 쪽 diff 를 최소로 유지하는 편이 맞다. (`YAML.stringify` 는 LF 를 내므로
    // 여기서 재감지하면 CRLF 파일이 조용히 LF 가 된다 — 그래서 파라미터로 넘긴다.)
    await this.applyReloadTransition(mergedSource, true, diskEol, diskSource);
  }

  // ── 드래그 실시간 미리보기 ───────────────────────────────────────
  previewNodeDrag(nodeId: NodeId, absolute: Vec2): void {
    if (!this.model || !this.layoutCache) return;
    const base = this.layoutCache.result;
    const baseRect = base.rects.get(nodeId);
    if (!baseRect) return;
    const dx = absolute.x - baseRect.x;
    const dy = absolute.y - baseRect.y;

    // nodeId + 모든 자손을 델타 이동 — model.nodes 는 부모 선행(topological) 순서라[I10]
    // 한 번의 순회로 자손 집합이 완성된다.
    const moved = new Set<NodeId>([nodeId]);
    for (const rn of this.model.nodes.values()) {
      if (rn.parentId !== null && moved.has(rn.parentId)) moved.add(rn.id);
    }
    const rects = new Map<NodeId, Rect>();
    for (const [id, r] of base.rects) {
      rects.set(id, moved.has(id) ? { ...r, x: r.x + dx, y: r.y + dy } : r);
    }

    const scene = compile(this.model, { ...base, rects }, this.viewState, { router: route });
    this.scene = scene;
    this.rf = toReactFlow(scene);
    this.notify();
  }

  /**
   * 리사이즈 중 실시간 미리보기 — 대상 노드의 rect 를 갈아끼우고 자손을 원점 이동분만큼 옮겨
   * compile(재라우팅 포함)만 다시 돈다. ELK·소스·doc·undo 히스토리는 불변.
   *
   * 박스 자체는 RF 의 `NodeResizer` 가 자기 스토어에서 이미 즉시 늘려준다 — 이 함수가 보태는 것은
   * **엣지가 새 경계에 따라붙는 것**이다(안 하면 릴리즈까지 옛 rect 에 붙어 있다).
   *
   * 부모의 auto 크기와 형제 재배치는 여기서 반영되지 않는다(캐시된 ELK rect 를 쓰므로) — 커밋 시
   * ELK 가 다시 돌면서 정리된다. `previewNodeDrag` 과 같은 충실도이고 같은 이유다.
   */
  previewNodeResize(nodeId: NodeId, rect: Rect): void {
    if (!this.model || !this.layoutCache) return;
    const base = this.layoutCache.result;
    const baseRect = base.rects.get(nodeId);
    if (!baseRect) return;
    const dx = rect.x - baseRect.x;
    const dy = rect.y - baseRect.y;

    // 자손은 원점 이동분만 따라간다 — 크기 변화를 자손에 배분하는 것은 레이아웃의 일이다(커밋 후).
    const moved = new Set<NodeId>();
    for (const rn of this.model.nodes.values()) {
      if (rn.parentId !== null && (rn.parentId === nodeId || moved.has(rn.parentId))) moved.add(rn.id);
    }
    const rects = new Map<NodeId, Rect>();
    for (const [id, r] of base.rects) {
      if (id === nodeId) rects.set(id, { ...rect });
      else if (moved.has(id)) rects.set(id, { ...r, x: r.x + dx, y: r.y + dy });
      else rects.set(id, r);
    }

    const scene = compile(this.model, { ...base, rects }, this.viewState, { router: route });
    this.scene = scene;
    this.rf = toReactFlow(scene);
    this.notify();
  }

  previewEdgeWaypoints(edgeId: EdgeId, waypoints: readonly Vec2[]): void {
    if (!this.model || !this.layoutCache) return;
    const edges = this.model.edges.map((e) => (e.id === edgeId ? { ...e, waypoints } : e));
    const model: ResolvedModel = { ...this.model, edges };
    const scene = compile(model, this.layoutCache.result, this.viewState, { router: route });
    this.scene = scene;
    this.rf = toReactFlow(scene);
    this.notify();
  }

  // ── 드래그 좌표 커밋 ─────────────────────────────────────────────
  toRelativePosition(nodeId: NodeId, absolute: Vec2): Vec2 {
    return this.toRelativePositionIn(this.model?.nodes.get(nodeId)?.parentId ?? null, absolute);
  }

  /**
   * 절대좌표 → 부모 content-box 상대(R10 · 02-boxmodel §40). 변환은 `@archflow/layout` 의
   * `toParentRelative` 가 소유한다 — 여기서 다시 계산하면 헤더 높이·padding 기본값이 두 벌이
   * 되고, **그 두 벌이 갈린 것이 백로그 #35 결함이었다**(미러가 padding 기본값 16을 하드코딩해
   * 문서 `defaults.layout.padding` 을 무시했다).
   *
   * `opts` 는 반드시 **그 rect 을 만든 layout 호출의 것**을 쓴다(`layoutCache.opts`). 캐시가 없으면
   * 좌표 비교의 근거가 없으므로 절대좌표를 그대로 돌려준다 — `scene` 이 있으면 캐시도 있으므로
   * (둘을 같은 분기에서 채운다) 실제로 도달하지 않는 폴백이다.
   */
  toRelativePositionIn(parentId: NodeId | null, absolute: Vec2): Vec2 {
    const round = (v: Vec2): Vec2 => ({ x: Math.round(v.x), y: Math.round(v.y) });
    if (parentId === null) return round(absolute);
    const parentScene = this.scene?.nodes.find((n) => n.id === parentId);
    const parentDef = this.model?.nodes.get(parentId)?.def;
    const opts = this.layoutCache?.opts;
    if (!parentScene || !parentDef || !opts) return round(absolute);
    return toParentRelative({ def: parentDef, origin: parentScene.rect }, absolute, opts);
  }
}

export function createEditorStore(filePort: FilePort): EditorStore {
  return new EditorStoreImpl(filePort);
}
