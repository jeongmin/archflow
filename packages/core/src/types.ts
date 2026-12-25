/**
 * @archflow/core — 계약 타입 (Single Source of Truth)
 *
 * 이 파일은 WP0 산출물이며, 6개 설계 문서의 명칭 충돌을 00-DESIGN.md 결정표(R1~R40)로
 * 재조정한 결과다. 문서와 이 파일이 다르면 이 파일 + 00-DESIGN 이 이긴다.
 * 관련 결정을 각 타입에 [R#] 로 추적한다.
 */

// ══════════════════════════════════════════════════════════════════
// 0. 식별자·스칼라
// ══════════════════════════════════════════════════════════════════

/** 노드 id. [R3] 패턴 ^[a-z][a-z0-9_-]*$ (최대 64자, 문서 전역 유일, kebab-case) */
export type NodeId = string;
/** 엣지 id. [R26] 명시 없으면 `${from}->${to}~${n}` 로 파생 */
export type EdgeId = string;

export interface Vec2 { x: number; y: number }
export interface Size { w: number; h: number }
/** [R10] 자식 좌표는 부모 content-box(헤더+패딩 제외) 기준 상대좌표 */
export interface Rect { x: number; y: number; w: number; h: number }

export type Color = string;
/** named 또는 SVG dasharray. 정규화: solid→"", dashed→"6 5", dotted→"2 4" */
export type Dash = "solid" | "dashed" | "dotted" | string;
/**
 * 문서 표기 — 숫자 하나(4방향 동일) 또는 방향별 객체. **부분 지정 가능**(01-schema §2).
 *
 * 키는 `top/right/bottom/left` 다(스키마 `$defs.padding` 과 일치). `normalizePadding` 이 내부
 * 계산용 `{t,r,b,l}`(02-boxmodel 의 content-box 오프셋)로 접는다 — 두 표기는 **다른 층**이다.
 */
export type Padding = number | { top?: number; right?: number; bottom?: number; left?: number };
export type Side = "top" | "right" | "bottom" | "left";
export type SideHint = "auto" | Side;
export type ArrowMarker = "none" | "arrow" | "triangle" | "diamond" | "circle";
export type RoutingMode = "orthogonal" | "straight" | "bezier";

// ══════════════════════════════════════════════════════════════════
// 1. 문서 (YAML 1:1, source of truth)
// ══════════════════════════════════════════════════════════════════

export interface ArchDoc {
  version: 1; // [R2]
  meta?: DocMeta;
  defaults?: Defaults;
  kinds?: Record<string, KindDef>;
  variants?: Record<string, VariantDef>;
  icons?: IconConfig;
  theme?: ThemeDef;
  nodes: NodeDef[]; // 필수(빈 배열 허용). 배열 순서 = 자동배치 순서 힌트
  edges?: EdgeDef[];
  views?: ViewDef[];
}

/** meta 는 자유 확장 허용(스키마에서 additionalProperties:true 인 유일 섹션) */
export interface DocMeta {
  title?: string;
  description?: string;
  author?: string;
  created?: string;
  updated?: string;
  [k: string]: unknown;
}

export interface NodeDef {
  id: NodeId;
  label?: string; // 생략 시 id
  sublabel?: string; // [R6] (sub 아님)
  variant?: string; // variants 키. 미정의 → E204
  icon?: string; // 아이콘 참조. 생략 시 autoById
  badges?: (string | { text: string; color?: Color })[];
  endpoint?: string;
  tags?: string[]; // TagsVal 은 정규화 후 항상 배열
  href?: string;
  notes?: string;
  /** 부모 content-box 상대. 부모 layout 이 row/column/grid 면 무시 + W303 [R11] */
  position?: Vec2;
  /** "auto" 또는 {w,h}. 생략 = "auto" */
  size?: "auto" | Size;
  /** [R13] free 모드 형제 간 타이브레이크 전용. 전역 zIndex 는 어댑터 소유 */
  z?: number;
  header?: HeaderDef; // 컨테이너 전용. 리프 지정 시 W304
  layout?: LayoutDef; // children 있을 때만 유효
  children?: NodeDef[];
  collapsed?: boolean; // [R20] 문서 기본값. 세션이 오버라이드
  style?: StyleOverride;
  meta?: Record<string, unknown>;
}

export interface HeaderDef {
  show?: boolean; // 기본 true
  place?: "inside" | "outside"; // [R14] (top/bottom/overlay 폐기)
  align?: "start" | "center" | "end"; // 기본 start
}

export type LayoutMode = "free" | "row" | "column" | "grid";
export interface LayoutDef {
  mode?: LayoutMode; // 기본 free
  gap?: number | { x: number; y: number };
  padding?: Padding;
  align?: "start" | "center" | "end" | "stretch"; // 교차축 (row/column)
  justify?: "start" | "center" | "end" | "space-between";
  cols?: number; // grid 필수 (E101)
}

export interface EdgeDef {
  id?: EdgeId;
  from: NodeId; // 컨테이너 id 허용 (§4.4)
  to: NodeId; // from==to → E206
  kind?: string; // 생략 = defaults.edge.kind ("default") [R5]
  tags?: string[];
  label?: string;
  fromSide?: SideHint; // [R26] 기본 auto
  toSide?: SideHint;
  /** [R23] v1 예약: 파싱·보존만, 계산 미지원. 자동배치가 엔드포인트 이동 시 W308 */
  waypoints?: Vec2[];
  routing?: RoutingMode; // kind 오버라이드
  style?: EdgeStyleOverride;
  meta?: Record<string, unknown>;
}

export interface ViewDef {
  id: string; // "all" 예약 [R21]
  label?: string;
  default?: boolean; // 최대 1개(E208)
  match?: Matcher; // [R18] 포커스 선택자
  others?: "dim" | "hide"; // 기본 dim
  /**
   * [R19] `match` 가 고른 요소를 강조하는가(엣지 굵게 + 노드 링). §5.1 의 정본 이름이다.
   *
   * R19 는 원래 이 필드를 `highlight` 로 이름 지었는데(세션 N-hop 포커스와 글자를 가르려고),
   * §5.1·JSON Schema·픽스처는 처음부터 `focus` 를 썼고 **읽는 쪽만 `highlight` 였다** — 그래서
   * 픽스처가 약속한 강조가 무동작이었다(백로그 #83). `focus` 로 통일했다. R19 의 실질 규칙(세션
   * N-hop 은 doc 에 저장하지 않는다)은 그대로다 — 이 필드는 `match` 집합의 렌더 방식일 뿐이다.
   */
  focus?: "normal" | "highlight";
  /** @deprecated `focus: "highlight"` 를 쓴다. 읽기는 유지하되 W305 로 알린다(§8.4 디프리케이션 사이클). */
  highlight?: boolean;
  dimOpacity?: number; // 0–1
  collapse?: NodeId[]; // 이 뷰에서 접을 컨테이너
  expand?: NodeId[]; // collapsed:true 를 이 뷰에서 펼침
  notes?: string;
}

export interface Matcher {
  kinds?: string[];
  tags?: string[]; // 노드·엣지 공통
  nodes?: string[]; // glob 허용 ("svc-*")
  variants?: string[];
  mode?: "any" | "all"; // 기본 any
}

// ── 스타일 프리셋 ────────────────────────────────────────────────

export interface StyleOverride {
  fill?: Color;
  stroke?: Color;
  strokeWidth?: number;
  strokeDash?: Dash;
  radius?: number;
  textColor?: Color;
  subColor?: Color;
  headerFill?: Color;
  opacity?: number;
  shadow?: boolean;
  icon?: string;
  defaultSize?: Size; // [R15] 리프 auto / collapsed 크기. 기본 {w:160,h:84}
}
/** variants 값 = StyleOverride + extends */
export interface VariantDef extends StyleOverride {
  extends?: string; // 단일 상속. 순환 → E210
}

export interface KindDef {
  label?: string;
  color?: Color;
  dash?: Dash;
  width?: number;
  arrowStart?: ArrowMarker;
  arrowEnd?: ArrowMarker;
  routing?: RoutingMode;
  animated?: boolean;
}
export interface EdgeStyleOverride {
  color?: Color;
  dash?: Dash;
  width?: number;
  arrowStart?: ArrowMarker;
  arrowEnd?: ArrowMarker;
}

export interface Defaults {
  node?: { variant?: string };
  edge?: {
    kind?: string;
    routing?: RoutingMode;
    /**
     * 같은 목적지로 같은 변에 들어오는 같은 종류의 선을 한 줄기로 합친다(기본 true). 합친 선은
     * 상자 앞 합류점에서 만나 화살촉 하나로 들어간다 — scene `bundleFanIn`.
     */
    bundle?: boolean;
  };
  layout?: {
    direction?: "RIGHT" | "DOWN" | "LEFT" | "UP"; // [R6] (meta.direction 폐기)
    nodeSpacing?: number;
    layerSpacing?: number;
    gap?: number;
    padding?: Padding;
  };
}

/** [R7] v1 = 팩 레지스트리 키(aws/rds) + 인라인. 문서 상대경로 base 는 Phase 2 */
export interface IconConfig {
  aliases?: Record<string, string>; // 이름 → 팩키 또는 인라인 참조
  inline?: Record<string, string>; // 이름 → SVG 원문
  autoById?: boolean; // 기본 true
}

export interface ThemeDef {
  background?: Color;
  font?: string;
  fontSize?: number;
  edgeColor?: Color;
  dimOpacity?: number;
  selectionColor?: Color;
}

// ══════════════════════════════════════════════════════════════════
// 2. 해석 모델 (파생·불변) — [R27] IR 1단
// ══════════════════════════════════════════════════════════════════

export interface ResolvedModel {
  docHash: string; // 정규화 JSON 의 sha-256 — 캐시 키
  nodes: ReadonlyMap<NodeId, ResolvedNode>; // 삽입 순서 = 문서 DFS
  rootIds: readonly NodeId[];
  edges: readonly ResolvedEdge[];
  views: readonly ViewDef[];
  kinds: ReadonlyMap<string, Required<KindDef>>;
  /** 들어오는 엣지 합치기 여부(`defaults.edge.bundle`, 기본 true). */
  edgeBundle: boolean;
}
export interface ResolvedNode {
  id: NodeId;
  parentId: NodeId | null;
  depth: number;
  orderIndex: number; // 형제 내 문서 순서
  childIds: readonly NodeId[];
  isContainer: boolean;
  def: Readonly<NodeDef>;
  effectiveStyle: Required<StyleOverride>; // extends 체인 + 기본값 병합
}
export interface ResolvedEdge {
  id: EdgeId;
  from: NodeId;
  to: NodeId;
  kind: string;
  tags: readonly string[];
  label?: string;
  style: Required<KindDef>;
  /** [R26] 부착변 힌트. 기본 auto (floating 자동 결정). */
  fromSide: SideHint;
  toSide: SideHint;
  /** [R23] 수동 경유점(캔버스 절대좌표). 빈 배열 = 자동 라우팅. */
  waypoints: readonly Vec2[];
  /**
   * **문서에 적힌** 라우팅 오버라이드. 부재 = kind 의 라우팅을 따른다.
   *
   * `style.routing` 과 다른 값이다 — 그쪽은 kind 기본값에 이것을 덮은 **실효 값**이라 언제나 채워져
   * 있고, 그래서 "문서가 이 필드를 갖는가" 를 알 수 없다. 인스펙터가 `기본값으로` 칸을 제공하려면
   * (= 필드 삭제) 그 구분이 필요하다(백로그 #15). 옵션 필드라 기존 소비자는 그대로다(R9).
   */
  routing?: RoutingMode;
}

// ══════════════════════════════════════════════════════════════════
// 3. 진단 — [R34] 단일 카탈로그, path = JSON Pointer 배열
// ══════════════════════════════════════════════════════════════════

export type Severity = "error" | "warning";
export interface Diagnostic {
  code: string; // E000/E1xx/E2xx/W3xx (스키마 §8.3)
  severity: Severity;
  message: string;
  path: (string | number)[]; // JSON Pointer 조각. io.locate 로 소스 위치 변환
  line?: number;
  col?: number;
  hint?: string;
  suggestions?: string[]; // did-you-mean
}

export type Result<T, E = Diagnostic[]> =
  | { ok: true; value: T }
  | { ok: false; error: E };

// ══════════════════════════════════════════════════════════════════
// 4. 패치 연산 — 모든 편집의 유일 통로. [R35] rename/wrap/unwrap 추가
// ══════════════════════════════════════════════════════════════════

export type NodeField =
  | "label" | "sublabel" | "variant" | "icon" | "endpoint" | "tags"
  | "position" | "size" | "z" | "header" | "layout" | "collapsed" | "style" | "badges";
export type EdgeField =
  | "kind" | "tags" | "label" | "fromSide" | "toSide" | "routing" | "style" | "waypoints";

export type DocPatchOp =
  | { op: "node.add"; parentId: NodeId | null; index?: number; node: NodeDef }
  | { op: "node.remove"; id: NodeId }
  | { op: "node.move"; id: NodeId; parentId: NodeId | null; index?: number }
  | { op: "node.set"; id: NodeId; field: NodeField; value: unknown }
  /** [R35] id 변경 + 엣지/뷰 참조 일괄 rewrite (inverse 자동) */
  | { op: "node.rename"; id: NodeId; newId: NodeId }
  /**
   * [R35] 여러 노드를 신규 컨테이너로 감쌈.
   *
   * **주의: 좌표 re-base 는 하지 않는다.** 예전 주석이 "자식 좌표 re-base 포함" 이라고 적었는데
   * `patch.ts` 의 이 분기에 좌표 산술이 **0줄**이다 — core 는 헤더 높이·padding 을 모르므로(layout
   * 의존이 없다) 할 수도 없다. 좌표는 호출자가 같은 배치에 `node.set` 으로 실어야 한다.
   *
   * io 는 원문을 들어 옮겨 적용한다(#67, `wrapNode`). 묶인 항목 위의 주석은 그 항목을 따라 컨테이너
   * 안으로 간다. 스튜디오의 그룹 묶기(`grouping.ts`)가 이 op 하나를 쓴다.
   *
   * 컨테이너 안 순서는 `ids` 순서다. 역연산은 `node.unwrap` 뒤에 원래 형제 순서를 되돌리는
   * `node.move` 열이 붙는다 — 비연속 형제나 문서 순서와 다른 `ids` 도 정확히 돌아온다(#68).
   */
  | { op: "node.wrap"; ids: NodeId[]; container: NodeDef }
  /** [R35] 컨테이너 해제 (자식을 조부모로 승격) */
  | { op: "node.unwrap"; id: NodeId }
  | { op: "edge.add"; edge: EdgeDef; index?: number }
  | { op: "edge.remove"; id: EdgeId }
  | { op: "edge.set"; id: EdgeId; field: EdgeField; value: unknown }
  /**
   * 방향 반전(03-ux §8.2) — `from`↔`to`, `fromSide`↔`toSide` 를 맞바꾸고 `waypoints` 순서를 뒤집는다.
   *
   * `edge.set` 으로 합성하지 않는 이유: `from`/`to` 는 파생 id(R26)의 재료라 하나씩 바꾸면 배치
   * 중간에 id 가 두 번 바뀌고, 그 사이 상태가 다른 엣지와 id 를 다툴 수 있다. 한 op 이면 역연산도
   * 같은 op 하나다(새 id 에 다시 `edge.reverse`). `style`(화살표 모양)은 from/to 기준이라 건드리지
   * 않는다 — 그래야 화살촉이 반대쪽 끝으로 옮겨 간다.
   */
  | { op: "edge.reverse"; id: EdgeId }
  | { op: "view.upsert"; view: ViewDef }
  | { op: "view.remove"; id: string };

export interface PatchOutcome {
  doc: ArchDoc;
  inverse: DocPatchOp[]; // undo
}

// ══════════════════════════════════════════════════════════════════
// 5. 레이아웃 결과 — [R27] IR 2단
// ══════════════════════════════════════════════════════════════════

export interface LayoutResult {
  rects: ReadonlyMap<NodeId, Rect>; // 절대(월드) 좌표. collapsed 는 축소 크기, 내부 제외
  contentBounds: Rect;
  autoPositioned: readonly NodeId[]; // ELK 배치분 — bake 후보
}

// ══════════════════════════════════════════════════════════════════
// 6. Scene — [R27] IR 3단. 에디터(RF)와 export 공용 소비. 확정 지오메트리.
// ══════════════════════════════════════════════════════════════════

export interface SceneNode {
  id: NodeId;
  parentId: NodeId | null;
  rect: Rect; // 절대 좌표
  isContainer: boolean;
  collapsed: boolean;
  /**
   * 컨테이너의 직계 자식 수(문서 기준). 접힌 카드의 `+N` 뱃지가 이 값을 쓴다 — 문서에서 접은
   * 컨테이너의 자식은 좌표가 없어 Scene 에 들어오지 않으므로 Scene 노드를 세면 0 이 된다.
   * 자식이 없으면(리프) 없다.
   */
  childCount?: number;
  style: Required<StyleOverride>;
  label: string;
  sublabel?: string;
  endpoint?: string;
  icon?: string;
  header?: Required<HeaderDef>;
  /** 뷰 프로젝션 결과 — 렌더 층은 이 플래그만 본다 */
  dimmed: boolean;
  hidden: boolean;
  highlighted: boolean;
}
export interface SceneEdge {
  id: EdgeId;
  from: NodeId; // 승격 후 가시 엔드포인트
  to: NodeId;
  kind: string;
  style: Required<KindDef>;
  points: readonly Vec2[]; // 직교 폴리라인
  svgPath: string; // 라운딩된 d
  sourceSide: Side;
  targetSide: Side;
  labelAnchor?: Vec2;
  label?: string;
  /** [R8] §4.4 승격·병합 결과 */
  mergedCount: number; // 1 이면 단일, >1 이면 ×N 뱃지
  sources: readonly EdgeId[];
  /** [R23] 라우팅이 실제 소비한 수동 경유점(승격 시 무시되어 빈 배열). 핸들 UI 소스. */
  waypoints: readonly Vec2[];
  dimmed: boolean;
  hidden: boolean;
  highlighted: boolean;
}
export interface Scene {
  nodes: readonly SceneNode[]; // 부모 선행 topological 순서 [I10]
  edges: readonly SceneEdge[];
  bounds: Rect;
  revision: number;
}

// ══════════════════════════════════════════════════════════════════
// 7. 뷰 상태 (세션) — doc 아님 [R19/R20/R22]
// ══════════════════════════════════════════════════════════════════

export interface ViewState {
  activeViewId: string | null;
  /**
   * **선택은 여기 없다.** 한때 `selection: ReadonlySet<NodeId | EdgeId>` 가 있었는데 **읽는 곳이
   * 0곳**이었다(실측: 빈 Set 과 5개짜리 Set 으로 `compile` 한 결과 JSON 이 바이트 동일). scene·
   * toReactFlow 는 선택 개념 자체가 없고, 선택 표시는 100% studio 층이 `selected` 를 주입해 만든다.
   *
   * 지운 이유는 죽어 있어서가 아니라 **오판을 낳아서**다 — 다중 선택 착수 때 "core 에 이미 집합
   * 선택이 있으니 되살리면 scene 이 링을 그려 준다" 는 잘못된 전제를 세우게 했다. 선택은 세션
   * UI 상태이고 그 소유자는 앱이다.
   */
  /** 세션 collapse 오버라이드 (doc.collapsed + view.collapse 위에 적용) */
  sessionCollapsed: ReadonlyMap<NodeId, boolean>;
  /** 세션 N-hop 포커스 (doc 비저장) */
  focus?: { root: NodeId; hops: number } | null;
  /** 상단바 전역 dim/hide 오버라이드 (비-dirty) */
  othersOverride?: "dim" | "hide" | null;
  /**
   * **수동** 개별 숨김 (03-ux §5.6) — 뷰·접힘과 무관하게 사용자가 직접 지목한 노드들. 세션 상태
   * (비-dirty). 다른 hide 경로는 전부 파생인데(접힘 자손 · 뷰 투영 탈락 + others=hide) 이것만
   * 노드 id 를 직접 담는다.
   *
   * 옵션 필드로 두어 `ViewState` 리터럴을 조립하는 기존 두 곳(cli render · scene 테스트 픽스처)이
   * 그대로 컴파일된다(R9 비파괴 추가).
   */
  hidden?: ReadonlySet<NodeId>;
}
