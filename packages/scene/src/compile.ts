/**
 * compile(ResolvedModel + LayoutResult + ViewState) → Scene  [R27 IR 3단].
 * 에디터(RF)와 export 가 공용 소비하는 확정 지오메트리. 순수 TS, DOM 무의존.
 */
import type {
  ResolvedModel,
  LayoutResult,
  ViewState,
  ViewDef,
  Scene,
  RouteFn,
  NodeId,
  Vec2,
  Rect,
} from "@archflow/core";
// outside 헤더 밴드 높이 — 좌표계·렌더·경계가 같은 함수를 쓴다(#40).
import { headerHeight } from "@archflow/core";
import { straightRouter } from "./router.js";
import { computeCollapsed, computeCollapseHidden, computeManualHidden } from "./collapse.js";
import { computeProjection } from "./projection.js";
import { compileNodes } from "./nodes.js";
import { compileEdges } from "./edges.js";
import { unionRect } from "./geometry.js";

export interface CompileOptions {
  /** 엣지 라우팅 함수(@archflow/routing 구현 주입). 무주입 시 내부 straight 폴백. */
  router: RouteFn;
  /** 증분 재계산 힌트(변경 서브트리). v1 은 전체 재계산이라 무시 — 증분==전체 보장(DoD). */
  dirty?: Set<NodeId>;
}

export function compile(
  model: ResolvedModel,
  layout: LayoutResult,
  view: ViewState,
  opts: CompileOptions,
): Scene {
  const router: RouteFn = opts.router ?? straightRouter;

  const viewDef = resolveActiveView(model, view.activeViewId);
  const collapsed = computeCollapsed(model, viewDef, view);
  const collapseHidden = computeCollapseHidden(model, collapsed);
  // 수동 숨김(§5.6) — 지목된 노드 **자신과 자손 전부**. 접힘과 뿌리 처리가 반대다(collapse.ts).
  const manualHidden = computeManualHidden(model, view.hidden);
  const projection = computeProjection(model, viewDef);

  // dim/hide 우선순위(R22): 세션 othersOverride > 뷰 others > 기본 "dim".
  const othersEff = view.othersOverride ?? viewDef?.others ?? "dim";
  const othersHide = othersEff === "hide";
  // `focus` 가 정본, `highlight` 는 deprecated alias(#83 · W305). 둘 중 하나라도 강조면 강조다 —
  // 옛 문서를 읽던 동작을 그대로 유지하는 것이 디프리케이션 사이클의 계약이다(§8.4).
  const highlightOn = viewDef?.focus === "highlight" || viewDef?.highlight === true;

  // ── 노드 플래그 계산 ──
  const hidden = new Set<NodeId>();
  const dimmed = new Set<NodeId>();
  const highlighted = new Set<NodeId>();
  for (const node of model.nodes.values()) {
    const id = node.id;
    // 수동 숨김(§5.6)은 뷰·접힘과 **독립**이다 — 뷰가 살려 둔 노드도 사용자가 지목하면 숨는다.
    // 그래서 projection 판정보다 앞에서 OR 로 얹는다(뒤에 두면 `keptNodes` 분기가 덮어쓴다).
    // 엣지는 따로 손댈 것이 없다 — `compileEdges` 가 `isHidden` 으로 **가장 가까운 보이는 조상**
    // 으로 승격하고(승격 실패 시 제외) 그 함수가 이 집합을 그대로 본다.
    let nodeHidden = collapseHidden.has(id) || manualHidden.has(id);
    if (projection && !projection.keptNodes.has(id)) {
      if (othersHide) nodeHidden = true;
      else dimmed.add(id);
    }
    if (nodeHidden) {
      hidden.add(id);
      dimmed.delete(id); // hidden 이면 dim 무의미
    }
    if (highlightOn && projection?.coreNodes.has(id) && !nodeHidden) highlighted.add(id);
  }

  const { nodes, rectOf } = compileNodes(model, layout, { collapsed, hidden, dimmed, highlighted });

  // 회피 장애물 후보 = 가시 노드 전부. 엣지별 제외는 compileEdges 가 한다(EdgeContext 주석).
  const visibleRects: { id: NodeId; rect: Rect }[] = [];
  for (const n of nodes) if (!n.hidden) visibleRects.push({ id: n.id, rect: n.rect });

  const edges = compileEdges(model, {
    isHidden: (id) => hidden.has(id),
    rectOf,
    visibleRects,
    focusEdges: projection ? projection.focusEdges : null,
    othersHide,
    highlightOn,
    router,
  });

  // ── bounds: 가시 노드 rect + 가시 엣지 포인트 + outside 헤더 밴드 ──
  //
  // 02-boxmodel §8(S8-C)가 명시한다: *"`outside` 는 content 오프셋 0이지만 **export 경계 =
  // border-box ∪ outside 레이블 rect**로 계산해야 함"*. border-box 만 union 하면 박스 **위**에
  // 그려지는 레이블이 경계 밖이라 잘린다 — 실측: 기본 여백(24)이 가려 주지만 `padding: 0` 으로
  // 내보내면 잘린다(잉크 상단 ≈ −16 vs viewBox y = 0). 여백에 의존한 우연이었다.
  //
  // 레이블 rect 의 **세로 몫은 측정 없이 정확히 안다** — outside 헤더는 박스 위로 밴드 하나만큼
  // 올라가고(캔버스 렌더가 `top: -headerHeight` 로 그리는 그 값) 그 함수는 core 가 소유한다(#40).
  // **가로 넘침은 측정이 필요해 남겼다**(백로그 #48): 레이블이 박스보다 넓으면 좌우로 삐져나가는데
  // 이 리포에 텍스트 폭 측정 수단이 없다. 세로는 항상 넘치고 가로는 긴 레이블에서만 넘친다.
  const visRects: Rect[] = [];
  for (const n of nodes) {
    if (n.hidden) continue;
    visRects.push(n.rect);
    // 조건을 export 렌더와 **글자 그대로** 맞춘다 — 어긋나면 경계와 그림이 갈린다.
    if (n.isContainer && n.header !== undefined && n.header.show && n.header.place === "outside") {
      const band = headerHeight(n);
      if (band > 0) visRects.push({ x: n.rect.x, y: n.rect.y - band, w: n.rect.w, h: band });
    }
  }
  const edgePoints: Vec2[] = [];
  for (const e of edges) for (const p of e.points) edgePoints.push(p);
  const bounds = unionRect(visRects, edgePoints);

  return { nodes, edges, bounds, revision: 0 };
}

function resolveActiveView(model: ResolvedModel, activeViewId: string | null): ViewDef | null {
  if (!activeViewId || activeViewId === "all") return null; // R21: all = 암묵 전체 뷰
  return model.views.find((v) => v.id === activeViewId) ?? null;
}
