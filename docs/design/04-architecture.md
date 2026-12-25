# archflow 코드 아키텍처 상세 설계 (v1)

> 대상: 다중 코딩 에이전트 병렬 구현. 이 문서는 구현 지시서이며, 여기 명세된 인터페이스가 계약(contract)이다.
> 근거 확인: 프로토타입 `Services/archflow/src/data.ts`(Comp/Group/Edge/View 평면 모델), `src/FloatingEdge.tsx`(중심선-테두리 교점 + smoothstep) 를 읽고 반영했다.

---

## 0. 설계 전제 요약

| 항목 | 결정 | 근거 |
|------|------|------|
| 정본 포맷 | YAML (`*.af.yaml`), JSON 슈퍼셋 호환 | 주석 필수 요구. 내부 검증은 JSON Schema |
| 실행 형태 | 정적 SPA + File System Access API | 설치 없음, 내부망 배포 용이 |
| AI 연동 | 파일 편집 워크플로우 (에이전트가 YAML 수정 → 파일 감시 리로드) | 앱에 LLM 키 없음. MCP는 Phase 2 |
| 노드 모델 | 재귀 박스(리프=카드, 자식 있으면 컨테이너), 엣지는 별도 리스트 | 프로토타입의 Comp/Group 이원 모델을 단일 재귀 모델로 통합 |
| 레이아웃 | free + row/column/grid + 좌표 없는 노드는 ELK layered | "텍스트만으로 퀄리티" 목표에 자동배치 필수 |
| 렌더 | React 19 + @xyflow/react v12, `parentId` + `extent:'parent'` | 프로토타입 검증 완료 |

---

## 1. 모노레포 패키지 구조 (pnpm workspaces)

```
archflow/
├─ pnpm-workspace.yaml
├─ packages/
│  ├─ core/      @archflow/core      스키마·도메인 모델·검증·패치 연산 + 디자인 토큰 (순수 TS, DOM 금지)
│  ├─ io/        @archflow/io        YAML parse/serialize/마이그레이션/roundtrip 보존
│  ├─ layout/    @archflow/layout    row·column·grid·free bbox + ELK 어댑터 (순수 함수)
│  ├─ routing/   @archflow/routing   floating 직교 라우팅 + 증분 캐시 (순수 함수)
│  ├─ icons/     @archflow/icons     아이콘 팩 매니페스트·리졸버 + SVG 에셋
│  ├─ react/     @archflow/react     RF 어댑터·노드/엣지 컴포넌트·RenderFrame → RF 매핑
│  ├─ export/    @archflow/export    SVG(순수 문자열)/PNG/standalone HTML
│  └─ testkit/   @archflow/testkit   (dev 전용) 픽스처·fast-check arbitrary·골든 헬퍼
└─ apps/
   ├─ studio/    에디터 SPA (zustand 스토어·FSAA·감시·undo·정렬 UI)
   └─ viewer/    읽기전용 뷰어 단일번들 (export 가 임베드 재사용)
```

핵심 원칙: **브라우저 API 를 만지는 곳은 `apps/*` 와 `@archflow/react`, `@archflow/export`(PNG 부분)뿐**이다. core/io/layout/routing 은 Node 환경 vitest 로 테스트 가능한 순수 코드다.

### 1.1 @archflow/core — 스키마·모델·검증·패치

```ts
// ── 식별자 ──────────────────────────────────────────────
export type NodeId = string;      // /^[a-z][a-z0-9_-]*$/  (경로 아님, 전역 유일)
export type EdgeId = string;      // 명시 없으면 `${from}--${kind ?? 'edge'}--${to}#${n}` 자동 파생
export type Point = { x: number; y: number };
export type Size  = { w: number; h: number };

// ── 문서 (YAML 1:1 대응, source of truth) ───────────────
export interface ArchDoc {
  version: 1;
  meta?: { title?: string; description?: string };
  variants?: Record<string, VariantStyle>;   // 노드 스타일 프리셋 (프로토타입 Variant 계승)
  kinds?: Record<string, KindStyle>;         // 엣지 종류 프리셋 (색·대시·화살표·레이블)
  nodes: NodeDef[];                          // 재귀 트리 — 문서 순서가 곧 정렬 기준
  edges: EdgeDef[];
  views?: ViewDef[];
}

export interface NodeDef {
  id: NodeId;
  variant?: string;                 // variants 키 참조
  label?: string;
  sublabel?: string;
  icon?: string;                    // 아이콘 참조 문자열: "aws/rds" | "si/nginx" | "file:./x.svg"
  badges?: string[];
  endpoint?: string;
  header?: { placement?: 'top' | 'bottom' | 'overlay'; align?: 'start' | 'center' | 'end' };
  size?: Size;                      // 생략 = auto (리프: 측정, 컨테이너: 자식 bbox)
  position?: Point;                 // 부모 상대 좌표. 생략 = 자동배치 대상(ELK 또는 부모 layout)
  layout?: LayoutSpec;              // children 존재 시에만 유효 (기본 free)
  children?: NodeDef[];
  collapsed?: boolean;              // 문서 기본값. 세션에서 오버라이드 가능
  tags?: string[];
}

export type LayoutSpec =
  | { mode: 'free' }
  | { mode: 'row' | 'column';
      gap?: number; padding?: Padding;
      align?: 'start' | 'center' | 'end' | 'stretch';
      justify?: 'start' | 'center' | 'end' | 'space-between' }
  | { mode: 'grid'; cols: number; gap?: number | { x: number; y: number }; padding?: Padding };

export type Padding = number | { t: number; r: number; b: number; l: number };

export interface EdgeDef {
  id?: EdgeId;
  from: NodeId;                     // 컨테이너 id 허용 (프로토타입의 그룹-엔드포인트 패턴 정식화)
  to: NodeId;
  kind?: string;                    // kinds 키 참조. 생략 = 'default'
  tags?: string[];
  label?: string;
  route?: { waypoints?: Point[] };  // 수동 라우팅 오버라이드 (v1: 저장·통과만, 계산 미지원)
}

export interface ViewDef {
  id: string; label: string;
  include?: { kinds?: string[]; tags?: string[]; nodes?: NodeId[] };  // OR 매칭
  mode?: 'dim' | 'hide';            // 비매칭 요소 처리. 기본 dim
  focus?: NodeId[];                 // 강조 링
  collapse?: NodeId[];              // 이 뷰에서 접을 컨테이너
}

export interface VariantStyle {
  fill?: string; stroke?: string; strokeDash?: string; radius?: number;
  labelColor?: string; headerFill?: string; opacity?: number;
  extends?: string;                 // 단일 상속 (사이클 금지 — 검증 대상)
}
export interface KindStyle { color: string; dash?: string; width?: number; label?: string; arrow?: 'end'|'both'|'none' }
```

```ts
// ── 해석 모델 (파생, 불변) ──────────────────────────────
export interface ResolvedModel {
  docHash: string;                            // 정규화 JSON 의 sha-256 — 캐시 키
  nodes: ReadonlyMap<NodeId, ResolvedNode>;   // 삽입 순서 = 문서 DFS 순서
  rootIds: readonly NodeId[];
  edges: readonly ResolvedEdge[];             // id 확정, kind 스타일 병합 완료
  views: readonly ViewDef[];
  kinds: ReadonlyMap<string, Required<KindStyle>>;
}
export interface ResolvedNode {
  id: NodeId; parentId: NodeId | null;
  depth: number; orderIndex: number;          // 형제 내 순서 (문서 순)
  childIds: readonly NodeId[];
  isContainer: boolean;
  def: Readonly<NodeDef>;
  effectiveStyle: Required<VariantStyle>;     // extends 체인 + 기본값 병합 결과
}
export interface ResolvedEdge {
  id: EdgeId; from: NodeId; to: NodeId;
  kind: string; tags: readonly string[]; label?: string;
  style: Required<KindStyle>;
}

// ── 공개 API ────────────────────────────────────────────
export interface Diagnostic {
  code: string;                    // 'AF001' 형식 — 부록 A 코드표
  severity: 'error' | 'warning';
  message: string;
  path: (string | number)[];       // JSON Pointer 조각 — io.locate 로 소스 위치 변환
}
export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

export function validate(input: unknown): { doc?: ArchDoc; diagnostics: Diagnostic[] };
export function resolve(doc: ArchDoc): Result<ResolvedModel, Diagnostic[]>;
export const ARCHDOC_SCHEMA: object;          // JSON Schema draft 2020-12 (io·외부 에이전트 공유)

// ── 패치 연산 (모든 편집의 유일한 통로) ────────────────
export type DocPatchOp =
  | { op: 'node.add';    parentId: NodeId | null; index?: number; node: NodeDef }
  | { op: 'node.remove'; id: NodeId }                          // 연결 엣지 함께 제거 (inverse 에 포함)
  | { op: 'node.move';   id: NodeId; parentId: NodeId | null; index?: number }
  | { op: 'node.set';    id: NodeId; field: NodeField; value: unknown }  // position·size·label·layout 등
  | { op: 'edge.add';    edge: EdgeDef; index?: number }
  | { op: 'edge.remove'; id: EdgeId }
  | { op: 'edge.set';    id: EdgeId; field: EdgeField; value: unknown }
  | { op: 'view.upsert'; view: ViewDef }
  | { op: 'view.remove'; id: string };

export interface PatchOutcome { doc: ArchDoc; inverse: DocPatchOp[] }   // undo 용 역연산
export function applyOps(doc: ArchDoc, ops: DocPatchOp[]): Result<PatchOutcome, Diagnostic>;
```

**설계 근거**
- 편집을 `DocPatchOp` 로 일원화하면 (a) undo 역연산이 공짜로 나오고, (b) `@archflow/io` 가 같은 op 를 YAML AST 최소편집으로 번역해 **주석을 보존**할 수 있으며, (c) Phase 2 MCP 서버가 동일 op 를 원격 명령으로 그대로 노출할 수 있다.
- `ResolvedModel` 을 별도 층으로 두는 이유: layout/routing/react 가 트리 순회·variant 병합을 반복하지 않게 하고, `docHash` 로 파생물 캐시를 무효화한다.
- 대안(직접 doc 뮤테이션 + immer): 구현은 쉬우나 AST 보존 편집·undo·MCP 재사용이 전부 별도 구현이 됨 → 기각.

### 1.2 @archflow/io — YAML 왕복 보존

```ts
export interface SourceHandle { readonly text: string; /* opaque: yaml.Document + 라인 인덱스 */ }
export interface SourceRange { start: { line: number; col: number }; end: { line: number; col: number } }

export function parse(text: string): {
  handle: SourceHandle;
  json: unknown;                    // 검증 전 원시값 — core.validate 에 넘김
  errors: Diagnostic[];             // YAML 문법 오류 (code 'AFY**')
};
export function applyToSource(handle: SourceHandle, ops: DocPatchOp[]): SourceHandle;
export function toText(handle: SourceHandle): string;
export function createSource(doc: ArchDoc): SourceHandle;          // 신규 문서 (정규 키 순서로 생성)
export function migrate(json: unknown): { json: unknown; fromVersion: number; applied: string[] };
export function locate(handle: SourceHandle, path: (string|number)[]): SourceRange | null;
```

**왕복 보존 전략(핵심 결정)**: `eemeli/yaml` 패키지의 `Document`(CST 보존 모드)를 유지한 채, `DocPatchOp` 를 **AST 노드 단위 최소 편집**으로 번역한다. 모델 → 전체 재직렬화는 절대 하지 않는다. 이로써 사람이 남긴 주석·키 순서·anchor 가 드래그 한 번에 날아가는 문제를 구조적으로 차단한다.
- `node.set position` → 해당 매핑의 `position` 스칼라만 교체.
- `node.add` → 부모 `children` 시퀀스의 index 위치에 새 매핑 삽입(신규 노드만 정규 키 순서).
- 트레이드오프: 구현 난도가 재직렬화 대비 높다. 대신 op 종류가 유한(9종)해서 op별 번역기 + roundtrip property 테스트로 통제 가능.

### 1.3 @archflow/layout — 순수 레이아웃

```ts
export interface Rect { x: number; y: number; w: number; h: number }   // 절대(월드) 좌표
export interface LayoutResult {
  rects: ReadonlyMap<NodeId, Rect>;          // collapsed 컨테이너는 헤더 크기로 축소, 내부 노드 제외
  contentBounds: Rect;
  autoPositioned: readonly NodeId[];         // ELK 가 배치한 노드 — "좌표 되쓰기(bake)" 후보
}
export interface MeasureContext {            // DOM 의존 절단점 — 주입식
  measureLabel(text: string, style: TextStyle): Size;
}
export interface ElkAdapter { layout(g: ElkGraphInput): Promise<ElkGraphOutput> }

export interface LayoutOptions {
  measure: MeasureContext;
  elk?: ElkAdapter;                          // 좌표 없는 루트 노드 존재 시 필수
  collapsed?: ReadonlySet<NodeId>;           // 세션 오버라이드 병합 결과
}
export function computeLayout(model: ResolvedModel, opts: LayoutOptions): Promise<LayoutResult>;
export function computeLayoutSync(model: ResolvedModel, opts: Omit<LayoutOptions,'elk'>): LayoutResult;
  // 모든 노드에 position 이 있을 때의 빠른 경로 (드래그 중 프레임마다 호출)

// 정렬 도구 — 좌표 계산만 하고 DocPatchOp 로 반환 (실행은 studio)
export function alignNodes(rects, ids: NodeId[], mode: 'left'|'right'|'top'|'bottom'|'center-x'|'center-y'): DocPatchOp[];
export function distributeNodes(rects, ids: NodeId[], axis: 'x'|'y'): DocPatchOp[];

// 결정적 텍스트 측정 — 번들 폰트 메트릭 테이블 기반 (§4)
export function createMetricMeasure(metrics: FontMetricsTable): MeasureContext;
```

**패스 구조 (구현 지시)**
1. **Pass A — intrinsic size (bottom-up)**: 리프는 `size` 있으면 그대로, 없으면 `measureLabel` 로 카드 크기 산출. 컨테이너는 layout mode 별 규칙으로 자식 배치 후 bbox + padding.
2. **Pass B — ELK (필요 시)**: `position` 없는 형제들만 모아 ELK layered 에 투입. 좌표 있는 노드는 `elk.fixed` 로 고정. 컨테이너 내부에도 재귀 적용(ELK hierarchical).
3. **Pass C — 절대좌표 확정(top-down)**: 부모 상대 → 월드 좌표 누적, 0.01 단위 반올림(§4).

collapsed 컨테이너: Pass A 에서 자식을 계산하지 않고 헤더 크기(측정)로 리프 취급. 내부 노드는 `rects` 에서 제외 → routing 이 `collapsedProxy` 로 엣지를 컨테이너에 재부착.

### 1.4 @archflow/routing — floating 직교 라우팅

```ts
export type Side = 'top' | 'right' | 'bottom' | 'left';
export interface EdgePath {
  points: readonly Point[];        // 직교 폴리라인 (모서리 라운딩은 svgPath 에서)
  sourceSide: Side; targetSide: Side;
  svgPath: string;                 // borderRadius 적용된 d 문자열
  labelAnchor: Point;
}
export interface RoutingInput {
  rects: ReadonlyMap<NodeId, Rect>;
  edges: readonly ResolvedEdge[];
  collapsedProxy: ReadonlyMap<NodeId, NodeId>;   // 숨은 노드 → 보이는 조상 컨테이너
}
export function routeAll(input: RoutingInput, opts?: RoutingOptions): ReadonlyMap<EdgeId, EdgePath>;
export function routeOne(edge: ResolvedEdge, source: Rect, target: Rect, opts?): EdgePath;

// 증분 캐시: rect 가 변한 노드에 물린 엣지만 재계산 (§7)
export function createRoutingCache(): {
  update(input: RoutingInput): ReadonlyMap<EdgeId, EdgePath>;
};
// 같은 (from,to) 쌍 다중 엣지 병렬 오프셋
export function fanOffsets(edges: readonly ResolvedEdge[]): ReadonlyMap<EdgeId, number>;
```

프로토타입 `FloatingEdge.tsx` 의 교점·sideOf 알고리즘을 **React 훅에서 분리해 순수 함수로 이식**한다. React 컴포넌트는 `useInternalNode` 대신 `EdgePath` 를 props 로 받기만 한다(측정을 RF 내부 상태에 의존하지 않게 되어 React19+RF12 ResizeObserver 이슈의 영향 범위도 줄어든다).

> [!note] 구현 현황 (2026-09-29) — 장애물 회피가 들어왔다
> 위 스케치의 `routeAll`/`createRoutingCache` 형태 대신 **RouteFn 단일 함수 주입**(core
> `route-contract.ts`)으로 구현돼 있고, 여기에 `obstacles?: readonly Rect[]` 를 옵션으로 더했다
> (R9 비파괴 — 생략 시 기존과 문자 그대로 동일).
>
> - **수집은 scene, 기하는 routing**: scene 이 가시 rect 에서 양 끝 자신·조상·자손을 빼고 넘긴다.
>   조상을 남기면 안에서 밖으로 나가는 통로가 막히고, 자손을 남기면 컨테이너 부착점의 진출로가
>   막히고, 남의 컨테이너를 빼면 밴드 관통이 되살아난다.
> - **알고리즘**(`routing/avoid.ts`): 장애물을 12px 부풀리고 그 경계 좌표로 성긴 격자를 만들어
>   A\*(맨해튼 + 꺾임당 40px 페널티). 세 겹의 보수성 — 기존 smoothstep 경로가 깨끗하면 그대로,
>   회피 실패(포위)면 관통하는 기존 경로로 폴백(선이 사라지는 것이 최악), waypoints 는 수동
>   경로라 회피가 개입하지 않는다.
> - **R29 와의 관계**: smoothstep 의존 "허용" 은 그대로다 — 깨끗한 경로와 폴백이 여전히 그 출력이고,
>   회피 경로만 자체 폴리라인 + `roundedOrthogonalPath` 다. 캔버스·export 는 scene 이 확정한
>   svgPath 를 그대로 그리므로 D2(문자 단위 동일)는 구조적으로 유지된다.
> - **ELK 위임은 스파이크로 기각**: `fixed` 는 라우팅을 계산하지 않고(sections 0 에러),
>   `INTERACTIVE` 는 좌표를 힌트로만 쓰고 재배치하며(R37 위반), `INCLUDE_CHILDREN` 은 전 계층을
>   ELK 가 다시 배치해야 해서 스코프 실행과 비호환이다. 캔버스 드래그(좌표)가 핵심 UX 인 이상
>   배치와 분리된 라우터가 필요했다.
> - **실측**: AWS 개발환경 문서(39노드·17엣지) 관통 25→0, platform 8→0. compile 평균 2.4ms
>   (회피 포함)라 드래그 프리뷰 프레임 예산 안이다. 위 스케치의 증분 캐시는 여전히 미구현이고,
>   이 수치가 "전체 재계산 == 증분" 보장(DoD)을 당분간 지탱한다.

### 1.5 @archflow/icons

```ts
export interface IconEntry { id: string; pack: string; path: string; terms: string[] }
export interface IconManifest { packs: { id: string; label: string; icons: IconEntry[] }[] }
export function resolveIcon(ref: string, baseUrl: string): { url: string } | { inline: string } | null;
export function searchIcons(manifest: IconManifest, query: string): IconEntry[];
export async function inlineIcon(ref: string, fetcher: (url: string) => Promise<string>): Promise<string>; // export 용 data URI
```

에셋: 현 프로토타입의 `/public/icons`(AWS 공식 + simple-icons)를 이 패키지 `assets/` 로 이관, 빌드 시 매니페스트 JSON 자동 생성 스크립트 포함.

### 1.6 @archflow/react

```ts
export interface RenderFrame {                 // 한 프레임에 필요한 모든 파생물의 불변 스냅샷
  model: ResolvedModel;
  rects: ReadonlyMap<NodeId, Rect>;
  edgePaths: ReadonlyMap<EdgeId, EdgePath>;
  viewState: ViewState;
  revision: number;                            // 증가 카운터 — 메모 키
}
export interface ViewState {
  activeViewId: string | null;
  selection: ReadonlySet<NodeId | EdgeId>;
  collapsed: ReadonlySet<NodeId>;
  dimmedNodes: ReadonlySet<NodeId>; dimmedEdges: ReadonlySet<EdgeId>;
  hiddenNodes: ReadonlySet<NodeId>; hiddenEdges: ReadonlySet<EdgeId>;
}
export type EditorIntent =
  | { type: 'node.dragEnd'; id: NodeId; position: Point }     // 부모 상대좌표로 환산 완료 상태
  | { type: 'node.select'; ids: NodeId[]; additive: boolean }
  | { type: 'container.toggleCollapse'; id: NodeId }
  | { type: 'view.activate'; id: string | null }
  | { type: 'align'; mode: AlignMode }
  | { type: 'edge.select'; id: EdgeId };

export function ArchflowCanvas(props: {
  frame: RenderFrame;
  onIntent: (i: EditorIntent) => void;
  interactive?: boolean;                       // false = viewer/export 모드
  iconBaseUrl: string;
}): JSX.Element;

export function toReactFlow(frame: RenderFrame): { nodes: RFNode[]; edges: RFEdge[] };  // 테스트 가능하게 노출
export function computeViewState(model: ResolvedModel, view: ViewDef | null, session: SessionOverrides): ViewState; // 순수
export function createDomMeasure(font: FontSpec): MeasureContext;   // canvas measureText 기반 (studio 폴백용)
```

**중요 규칙**: `@archflow/react` 는 상태를 소유하지 않는다. `RenderFrame` 을 받아 그리고 `EditorIntent` 를 올려보낼 뿐이다(제어 컴포넌트). 드래그 중 임시 좌표만 RF 내부 상태로 허용하고, `dragEnd` 에서 intent 로 확정한다.

### 1.7 @archflow/export

```ts
export function renderSvg(frame: RenderFrame, opts: {
  inlineIcons: ReadonlyMap<string, string>;    // ref → data URI (icons.inlineIcon 으로 준비)
  embedFont?: { family: string; woff2Base64: string };
  background?: string;
}): string;                                     // DOM 불필요 — 순수 문자열 조립 (결정적)

export async function renderPng(svg: string, opts: { scale?: number }): Promise<Blob>;  // 브라우저 전용
export function renderStandaloneHtml(opts: {
  sourceText: string;                           // YAML 원문 그대로 임베드 (재추출 가능)
  viewerBundleJs: string;                       // apps/viewer 단일 IIFE 번들 (§8)
  inlineIcons: ReadonlyMap<string, string>;
  title?: string;
}): string;
```

SVG 는 DOM 스크린샷이 아니라 **layout+routing 결과로부터 직접 생성**한다. 화면 렌더와 export 가 같은 `RenderFrame` 을 소비하므로 시각적 동등성이 구조적으로 보장되고, 골든 테스트(문자열 비교)가 가능해진다.

---

## 2. 의존 방향 규칙

```
                    ┌─────────────────────────────┐
 apps/studio ──────▶│ react │ export │ io │ icons │──┐
 apps/viewer ──────▶│ react │ export(일부)         │  │
                    └──────┬──────────────────────┘  │
                           │ layout │ routing ◀──────┘
                           └──────┬───────────┘
                                  ▼
                                core          (외부 의존: 없음. ajv 만 허용)
```

| 패키지 | 의존 허용 | 금지 (위반 시 CI 실패) |
|--------|-----------|------------------------|
| core | (없음) + `ajv` | DOM, React, yaml, elkjs — 일체 금지 |
| io | core, `yaml` | DOM, React, layout/routing |
| layout | core, `elkjs`(어댑터 내부에서만) | DOM, React, io |
| routing | core | DOM, React, io, layout (**Rect 는 layout 이 아닌 core 에 정의** — 이 결합 차단용) |
| icons | (없음) | 전부 |
| react | core, layout, routing, icons, `@xyflow/react` | io (파일 개념 없음), export |
| export | core, layout, routing, icons | react (SVG 를 React 로 그리지 않는다), io |
| studio | 전부 | — |
| viewer | core, io(parse만), layout, routing, react, icons | export, FSAA |
| testkit | core, io | (dev 전용, 어디에도 런타임 의존되지 않음) |

- 강제 수단: `eslint-plugin-boundaries`(또는 dependency-cruiser) 규칙 파일을 WP0 산출물에 포함. `package.json` 의 `dependencies` 도 이 표와 일치해야 한다.
- **금지 이유 명시**: react→io 를 끊는 것은 "문서가 어디서 왔는지(파일/문자열/네트워크)"를 렌더 층이 모르게 하기 위함. export→react 를 끊는 것은 SSR/headless 없이 순수 문자열 SVG 를 얻기 위함.

---

## 3. 상태 관리 설계 (studio) — 3층 단방향

```
┌─ L1 Source ────────────┐   parse/validate    ┌─ L2 Domain ────────────┐  layout/route  ┌─ L3 View ───────────────┐
│ text (정본)             │ ──────────────────▶ │ ArchDoc                │ ─────────────▶ │ LayoutResult             │
│ SourceHandle (YAML AST)│                     │ ResolvedModel (파생)    │                │ EdgePaths                │
│ fileHandle·dirty·mtime │ ◀────────────────── │ diagnostics            │                │ ViewState → RenderFrame  │
└────────────────────────┘  applyToSource(ops) └────────────────────────┘                │ RF nodes/edges (파생)    │
         ▲                                              ▲                                └──────────────────────────┘
         │                                              │                                        │ EditorIntent
         └─────────────── CommandBus ◀── DocPatchOp[] ◀─┴────────────────────────────────────────┘
```

### 3.1 zustand 스토어 분할 (파일 소유권 = WP 경계)

| 스토어 | 파일 | 소유 상태 | 파생 계산 |
|--------|------|-----------|-----------|
| `sourceStore` | `stores/source.ts` | text, SourceHandle, fileHandle, dirty, lastDiskMtime | — |
| `docStore` | `stores/doc.ts` | ArchDoc, ResolvedModel, diagnostics | text 변경 구독 → parse→validate→resolve |
| `sceneStore` | `stores/scene.ts` | LayoutResult, EdgePaths, revision | model/collapsed 변경 구독 → computeLayout(worker)→routingCache.update |
| `uiStore` | `stores/ui.ts` | selection, hover, activeView, collapsed 오버라이드, 패널 상태 | computeViewState |
| `historyStore` | `stores/history.ts` | undo/redo 스택 (`{ops, inverse, label}[]`) | — |
| `syncStore` | `stores/sync.ts` | 감시 상태, 외부 변경 감지, 병합 상태 | — |

> [!note] 구현 현황 (2026-07-30) — 스토어 분할은 부분 이행이다
> 이 표는 6개 스토어를 그렸지만 구현은 다르게 자랐다: `sourceStore`·`docStore`·`sceneStore`·`historyStore`·`syncStore` 의 소유 상태가 **하나의 `editorStore`**(`apps/studio/src/store/editorStore.ts`)에 합쳐져 있다. 3계층 IR(source → doc/model → scene)이 한 파이프라인으로 흐르고 그 사이에 관찰 지점이 필요하지 않아서, 쪼개면 스토어 간 구독 배선이 계산보다 커졌다.
>
> `uiStore` 는 **패널 상태만** 먼저 떼어냈다(`apps/studio/src/panels.ts` — 팔레트·인스펙터·소스·진단, 즉 폭을 먹는 컬럼 넷) — 전에는 App 지역 상태 3개 + Toolbar prop 6개 + 키 분기 3개로 흩어져 있었고, 그 흩어짐이 실제 비용을 냈다(§1.1 의 `Mod+B` / `Mod+Alt+B` 가 분기 순서에 가려지는 함정을 주석으로 막고 있었다 — 지금은 표 조회라 함정이 없다). 나머지(selection·hover·activeView·collapsed)는 아직 App 지역 상태와 `editorStore.viewState` 에 나뉘어 있다.
>
> 패널만 먼저 옮긴 이유는 **§1.1 자동 접힘이 그것을 요구**했기 때문이다 — "1280 미만이면 팔레트 자동 접힘" 은 사용자가 아닌 주체가 값을 정하는 요구이고, 그때까지 쓰던 `usePersistentToggle` 은 `toggle()` 만 노출해 외부에서 "접어라" 를 시킬 수 없었다. `setPanel(name, open, {persist: false})` 로 **화면만 접고 저장된 사용자 설정은 남긴다** — 창을 잠깐 좁혔다고 설정이 영구히 지워지면 안 된다.
>
> 파일 위치가 표(`stores/ui.ts`)와 다른 것은 studio 의 기존 관례를 따른 것이다 — 같은 패턴의 선행 사례 `canvasReadout.ts` 도 `src/` 루트에 있다.

### 3.2 편집 파이프라인 (단방향 유일 경로)

```ts
// commands/bus.ts — 모든 편집은 이 함수 하나만 통과한다
async function dispatch(ops: DocPatchOp[], label: string) {
  const outcome = applyOps(docStore.doc, ops);                  // 1. 도메인 선검증 (실패 시 UI 토스트)
  if (!outcome.ok) return notify(outcome.error);
  const handle  = applyToSource(sourceStore.handle, ops);       // 2. AST 최소편집 (주석 보존)
  sourceStore.commit(handle, toText(handle));                   // 3. L1 갱신 → L2·L3 자동 파생
  historyStore.push({ ops, inverse: outcome.inverse, label });  // 4. undo 스택 (source 층 위 op 단위)
  saveScheduler.requestSave();                                  // 5. 디바운스(500ms) FSAA 저장
}
// undo = dispatch(entry.inverse, ...) — 단 history push 대신 redo 스택 이동
```

- **undo 스택 위치**: L1 위의 op 레벨. 텍스트 스냅샷 undo 는 주석 보존과 충돌하지 않지만 메모리·의미 단위가 나쁘다. op-inverse 방식이 정확하고, 20개마다 텍스트 체크포인트를 함께 저장해 inverse 버그 시 복구선을 확보한다.
- 드래그 중에는 dispatch 하지 않는다. RF 임시 상태로 움직이고 `dragEnd` intent 에서 `node.set position` 1건을 dispatch(undo 1단위 = 드래그 1회).

> [!warning] 구현 현황 (2026-09-30) — **계획과 적용 사이에 틈이 있다**, 명령형 편집은 줄에 세운다
> 실제 스토어의 `dispatch` 는 문서(`doc`)를 즉시 바꾸지만, 편집을 **계획**하는 쪽이 읽는 model·scene 은
> 비동기 `recompute`(레이아웃)가 끝나야 갱신된다. 그래서 한 레이아웃 창 안에 두 번 들어온 입력은 둘 다
> 옛 상태로 계획한다. 실측: 화살표 3번 → 1px · `Mod+D`·`Mod+G`·팔레트 두 번 → 같은 id 두 번 → **E202 로
> 문서가 깨짐** · `Delete`·`Mod+Shift+G` 두 번 → 이미 지운 것을 또 지워 E999 · 정렬 두 번 → 빈 undo 엔트리.
>
> studio 는 **한 번의 입력이 한 번의 편집인 명령**(복제·미세 이동·팔레트 생성·삭제·그룹·그룹 해제·정렬·
> 간격·배치 변환·엣지 kind·좌표 고정 해제·뷰 삭제)을 `apps/studio/src/editQueue.ts` 의 줄에 세운다. 다음
> 작업은 앞 작업의 dispatch 가 끝난 뒤, 실행 시점의 상태로 계획한다. 규칙은 **"연타의 두 번째는 간격을
> 두고 누른 두 번째와 똑같이 동작한다"** 하나다 — 대상은 실행 시점에 다시 확인하고(사라진 것은 빼고,
> 남는 것이 없으면 조용히 끝낸다), 선택을 바꾸는 작업은 ref 까지 즉시 맞춘다. 미세 이동은 아직 시작 안 한
> 입력을 하나로 합쳐 키를 누르고 있어도 대기 작업이 하나 이하다.
>
> **제스처 끝과 타이핑 커밋은 줄 밖이다** — 드래그·리사이즈·경유점·인스펙터·라벨·소스 패널은 한 동작에
> 한 번이라 연타 조건이 생기지 않는다. 스토어 수준의 직렬화(`dispatchPlanned(state => ops)`)도 검토했지만
> 기각했다: 편집 뒤의 UI 효과(선택 이동·배너·이름 편집 진입)가 다음 계획보다 **먼저** 끝나야 하는데,
> 스토어가 줄을 쥐면 그 순서를 App 이 보장할 수 없다.

### 3.3 파일 감시 리로드와 병합

감시 구현 2계층: (a) FSAA 폴링 — `fileHandle.getFile()` 의 `lastModified` 를 700ms 간격 비교(모든 크로미움에서 동작), (b) dev 모드 — vite 플러그인이 chokidar 이벤트를 WS 로 push(지연 <100ms).

외부 변경 감지 시 분기:

| 로컬 상태 | 동작 |
|-----------|------|
| dirty=false | 즉시 리로드. **세션 상태 보존 병합**: selection·collapsed·activeView 는 id 기준 유지(사라진 id 만 제거), 뷰포트 유지 |
| dirty=true, 마지막 저장 이후 로컬 op 있음 | **op 리베이스 시도**: 디스크 텍스트를 새 base 로 parse 후, 미저장 `DocPatchOp[]` 를 순서대로 재적용. 실패 op(대상 id 소멸 등)만 목록으로 사용자에게 제시 |
| 리베이스 불가(파스 에러 등) | 배너로 "외부 변경 vs 내 변경" 선택 제시. 자동 덮어쓰기 금지 |

AI 에이전트 워크플로우(핵심 시나리오)는 대부분 dirty=false 상태에서 발생하므로 1행이 즉시 리로드 경로다. 리로드 시 `docHash` 가 같으면(무의미 변경) 전체 파이프라인을 건너뛴다.

---

## 4. 결정성 — 같은 YAML → 항상 같은 렌더

| 위험 요소 | 대책 | 소유 패키지 |
|-----------|------|-------------|
| ELK 비결정성 | 옵션 고정: `elk.algorithm=layered`, `elk.randomSeed=1`, `considerModelOrder.strategy=NODES_AND_EDGES`, `crossingMinimization.forceNodeModelOrder=true`, `separateConnectedComponents=false`. 입력 그래프의 children/edges 배열은 **문서 순서 그대로** 전달 | layout |
| 순회 순서 | `ResolvedModel.nodes` 는 문서 DFS 순서의 Map. 모든 정렬은 `orderIndex` → `id` 사전순 2차키. `Object.keys` 의존 금지, Set/Map 삽입 순서만 신뢰 | core |
| 텍스트 측정 편차 (OS/브라우저 폰트 렌더링) | **번들 폰트 1종(Pretendard Variable subset) + 사전 추출 글리프 advance 테이블**(`FontMetricsTable` JSON)로 `createMetricMeasure` 가 계산. `canvas.measureText` 는 layout 경로에서 사용 금지(폴백 `createDomMeasure` 는 메트릭 테이블에 없는 글리프 경고용) | layout / icons(폰트 에셋) |
| 부동소수 드리프트 | Pass C 출력에서 `Math.round(v*100)/100` 고정. ELK 결과도 동일 반올림 | layout |
| 난수·시각 | `Math.random`/`Date.now` 를 core·layout·routing 에서 lint 금지(`no-restricted-globals`) | WP0 lint 설정 |
| 자동 EdgeId | 파생 규칙 고정(§1.1) — 같은 문서면 같은 id | core |
| ELK 좌표의 세션 간 변동 방지 | "**좌표 굽기(bake)**" UX: ELK 배치 결과를 사용자가 승인하면 `autoPositioned` 노드들의 position 을 `node.set` 으로 문서에 되써서 이후 완전 고정. 굽지 않아도 위 옵션으로 결정적이지만, 부분 편집 시 재배치 흔들림을 없애려면 굽기를 권장(저장 시 프롬프트) | studio |

골든 테스트 형태: `fixtures/*.af.yaml` → `computeLayout`(metric measure, seed 고정) → `LayoutResult` JSON 스냅샷 → `routeAll` → `EdgePath` JSON 스냅샷 → `renderSvg` → SVG 문자열 스냅샷. CI(linux)와 로컬(win/mac)에서 동일해야 하며, 이를 가능케 하는 것이 위 메트릭 테이블 결정이다.

---

## 5. 테스트 전략

| 패키지 | 프레임워크 | 테스트 종류 |
|--------|-----------|-------------|
| core | vitest | 스키마 valid/invalid 픽스처 표 테스트, resolve(부모·depth·variant 병합), applyOps↔inverse property(`apply(inverse(apply(doc,ops)))==doc`, fast-check) |
| io | vitest | **roundtrip 골든**: 주석·anchor 포함 YAML → parse → `applyToSource(no-op 및 각 op)` → toText, 주석 보존 문자열 검증. property: 임의 doc → createSource → parse → deepEqual. migrate 버전 표 테스트 |
| layout | vitest | row/col/grid 골든 JSON, property 불변식(자식 rect 는 부모 내부·grid 셀 비중첩·gap 준수), ELK 어댑터는 **stub ELK** 로 그래프 변환만 단위 테스트 + 실제 elkjs 통합 골든 3종 |
| routing | vitest | 교점·sideOf 기하 단위(프로토타입 사례 이식), 골든 EdgePath, property(경로 시작·끝이 rect 테두리 위, 세그먼트 직교), 증분 캐시 = 전체 재계산 동등성 property |
| icons | vitest | manifest 생성 스크립트 스냅샷, resolveIcon 표 테스트 |
| react | vitest + @testing-library/react (jsdom) | `toReactFlow` 순수 매핑 스냅샷, `computeViewState` 표 테스트, intent 발화 단위 테스트 (RF 캔버스 자체는 E2E 로) |
| export | vitest | renderSvg 골든(문자열), standalone HTML 에 sourceText 임베드 검증 |
| studio | vitest | commandBus(디스패치→각 스토어 상태), undo/redo, sync 병합 분기 표 테스트 (FSAA 는 인메모리 fake) |
| 통합 | Playwright | 아래 시나리오 |

**testkit 제공물**: `arbDoc()`(fast-check arbitrary — 깊이≤4, 노드≤60 재귀 문서 생성기), 대표 픽스처(프로토타입 platform 운영망 다이어그램을 `.af.yaml` 로 이식한 `platform.af.yaml` 포함), 골든 갱신 스크립트 `pnpm golden:update`.

**E2E 시나리오 (Playwright, FSAA 는 launch flag + 임시 디렉토리)**
1. 파일 열기 → 렌더 → 노드 수/엣지 수 확인
2. 노드 드래그 → 저장 → 파일 재열기 시 좌표 반영 + **기존 주석 그대로**
3. 외부 프로세스가 YAML 수정(노드 추가) → 700ms 내 캔버스 반영, 선택 상태 유지
4. dirty 상태에서 외부 변경 → 리베이스 배너 → 양쪽 변경 공존 확인
5. 컨테이너 collapse → 내부행 엣지가 컨테이너로 재부착 → expand 복원
6. 뷰 필터(kind/tag) dim·hide 모드 각각
7. 정렬 도구(왼쪽 정렬·수평 분배) → undo → redo
8. 좌표 없는 노드 5개 추가된 파일 열기 → ELK 배치 → bake → 파일에 position 기록
9. SVG/PNG/standalone HTML export → standalone 열어서 렌더·뷰 전환 동작
10. 500노드/800엣지 픽스처 열기 → 로드 <300ms(성능 스모크, §7), 팬줌 프레임 드랍 측정

---

## 6. 작업 패키지(WP) 분해 — 병렬 에이전트 5~8명

의존 그래프: `WP0 → {WP1..WP5, WP7} 병렬 → WP6(통합) → WP8`. WP1~WP5·WP7 은 **파일 소유권이 서로 소겹치지 않는다** — 충돌 없는 병렬 진행 가능.

| WP | 이름 | 범위(소유 파일) | 산출물 | 의존 | 완료 기준(DoD) |
|----|------|-----------------|--------|------|----------------|
| **WP0** | 계약 확정 | 레포 스캐폴드 전체: pnpm-workspace, tsconfig 프로젝트 레퍼런스, 각 패키지 `src/types.ts`·`src/index.ts`(시그니처+`throw new Error('WP_n')` 스텁), `ARCHDOC_SCHEMA` 초안, testkit 픽스처 5종, lint 경계 규칙, CI 워크플로 | 컴파일되는 빈 모노레포 + 본 문서 §1 인터페이스의 `.d.ts` 확정본 | — | `pnpm -r build && pnpm -r test`(스텁 테스트) 그린. **이후 types.ts 변경은 PR 라벨 `contract-change` + 전 WP 공지 필수** |
| **WP1** | core | `packages/core/src/**` (types.ts 제외한 구현) | validate/resolve/applyOps + 진단코드표 | WP0 | §5 core 테스트 전부 그린, 픽스처 5종 resolve 성공 |
| **WP2** | io | `packages/io/src/**` | parse/applyToSource/toText/migrate/locate | WP0 (WP1 과 계약만 공유) | roundtrip 골든 + property 그린. **주석 보존 골든 10케이스** |
| **WP3** | layout | `packages/layout/src/**` | 3-pass 레이아웃, ELK 어댑터, 정렬 도구, metric measure | WP0 | 골든·property 그린. `platform` 픽스처(좌표有)와 좌표 제거판(ELK) 골든 |
| **WP4** | routing | `packages/routing/src/**` | routeAll/routeOne/캐시/fanOffsets | WP0 | 골든·property·캐시 동등성 그린 |
| **WP5** | react + icons | `packages/react/src/**`, `packages/icons/**` | ArchflowCanvas·노드/엣지 컴포넌트·toReactFlow·computeViewState, 아이콘 이관 | WP0 | jsdom 테스트 그린 + Storybook(또는 fixture 페이지)에서 platform 시각 확인. **RenderFrame 은 testkit 의 사전 계산 JSON 을 사용 — WP3/4 완성 불필요** |
| **WP6** | studio 통합 | `apps/studio/**` | 스토어 6종, commandBus, FSAA·감시·병합, undo, 정렬 UI, 진단 패널, bake UX | WP1~WP5 | E2E 1~8 그린 |
| **WP7** | export + viewer | `packages/export/src/**`, `apps/viewer/**` | renderSvg/renderPng/standalone, viewer 번들 | WP0 (renderSvg 골든은 WP3/4 산출 JSON 픽스처 사용) | SVG 골든 그린, E2E 9 그린 |
| **WP8** | 성능·폴리시 | 횡단 (프로파일링 후 각 소유자에 PR) | 500/800 픽스처, 프레임 예산 계측 리포트, 병목 패치 | WP6, WP7 | E2E 10 그린 (§7 예산 충족) |

**병렬화 장치**
- WP 간 데이터 교환은 전부 **testkit 의 사전 계산 JSON 픽스처**로 한다. 예: WP5 는 WP3 의 실제 구현 대신 `fixtures/platform.layout.json` 을 소비 → WP3 완성 시 골든이 이 파일을 갱신하고 WP5 는 무수정.
- 인터페이스 변경이 필요하면 해당 WP 가 `contract-change` PR 로 types.ts 만 먼저 수정 → 머지 후 각자 재개. types.ts 는 WP0 소유라 코드 충돌이 없다.
- 6명 배치 예: WP1, WP2, WP3, WP4, WP5, (WP7). WP6 은 가장 빠른 2명이 합류.

---

## 7. 성능 예산 (노드 500 · 엣지 800)

| 예산 | 목표 | 설계 결정 |
|------|------|-----------|
| 팬줌 60fps | 프레임당 <16ms, 팬줌 중 React 커밋 0회 | 팬줌은 RF viewport transform 만 변경 — `RenderFrame` 불변이므로 노드/엣지 컴포넌트 리렌더 없음. 전 컴포넌트 `memo` + props 는 primitive/불변 참조만 |
| 파일 리로드 <300ms | parse+validate+resolve <50ms, layout <120ms, routing <60ms, RF 커밋 <70ms | parse 는 메인스레드(yaml 500노드 ≈ 수ms). **ELK 는 Web Worker**(elkjs worker 모드) — 단 전 좌표 존재 시 `computeLayoutSync` 로 워커 왕복 생략. `docHash` 동일 시 전체 스킵 |
| 드래그 응답 | 프레임당 이동 노드 1 + 부속 엣지만 재계산 | `createRoutingCache` 가 rect 버전 카운터로 endpoints 불변 엣지를 재사용(노드당 평균 차수 ~3 → 프레임당 엣지 3~5개 재계산). free 부모 bbox 는 해당 조상 체인만 재계산 |
| RF 객체 안정성 | 변경 노드만 새 객체 | `toReactFlow` 가 revision 별 구조 공유: 이전 배열을 캐시하고 rect/viewState 가 같은 id 는 동일 참조 반환 (RF 는 참조 동일성으로 리렌더 스킵) |
| 대형 씬 렌더 | 오프스크린 스킵 | RF `onlyRenderVisibleElements` 활성 + 리프 카드 내부는 단순 DOM(중첩 flex 최소화). 아이콘 `<img loading=lazy>` |
| undo/메모리 | 스택 200 엔트리 상한 | op 단위 저장(좌표 2개 숫자 수준), 20개마다 텍스트 체크포인트 |
| 뷰 필터 전환 | <50ms | dim/hide 는 layout 재계산 없이 `ViewState` 만 재파생(hide 도 v1 은 CSS visibility — 레이아웃 고정이 인지적으로도 낫다) |

계측: studio 에 `performance.mark` 기반 파이프라인 타이머(개발 빌드 한정) — WP8 이 리포트에 사용.

---

## 8. 빌드·배포

| 항목 | 결정 |
|------|------|
| 패키지 빌드 | 각 패키지 tsup(ESM + d.ts). 앱은 Vite. TS project references 로 워크스페이스 증분 빌드 |
| studio 배포 | `vite build` → 정적 산출물. `base: './'` 상대경로 — 내부망 아무 정적 서버/파일공유에 폴더 복사로 배포 |
| 아이콘 팩 | `@archflow/icons/assets` 를 studio 빌드 시 `public/icons/` 로 복사 + 매니페스트 JSON. **JS 번들에 넣지 않음**(팩 증설 시 재빌드 불필요, 브라우저 캐시 활용). export 시에만 사용 아이콘을 fetch → data URI 인라인 |
| viewer 번들 | `apps/viewer` 를 **별도 Vite 라이브러리 빌드(단일 IIFE, 인라인 CSS)** 로 산출 → studio 가 `?raw` import 로 문자열 임베드 → `renderStandaloneHtml` 이 재사용. self-contained HTML = viewer IIFE + YAML 원문 + 인라인 아이콘 + 서브셋 폰트(base64 woff2). 외부 요청 0 |
| 폰트 | Pretendard subset woff2 + 메트릭 테이블 JSON 을 icons 패키지에 동봉(§4 결정성의 물리적 기반) |
| CI | ① lint(경계 규칙 포함) ② `pnpm -r build` ③ `pnpm -r test`(골든 포함) ④ Playwright E2E ⑤ 골든 diff 발생 시 아티팩트 업로드 |
| 버전 | 워크스페이스 내부 `workspace:*` 고정, 외부 배포 없음 — changesets 생략(Phase 2 에 MCP 패키지 배포 시 도입) |

---

## 부록 A. 진단 코드 (발췌 — WP1 이 완성)

| 코드 | 의미 |
|------|------|
| AF001 | 스키마 위반 (ajv 경로 포함) |
| AF010 | 중복 NodeId / AF011 중복 EdgeId |
| AF012 | 엣지 엔드포인트 미존재 |
| AF013 | variant `extends` 사이클 |
| AF014 | `layout` 지정됐으나 children 없음 (warning) |
| AF015 | 자기 자신/조상-자손 간 엣지 (warning) |
| AFY01~ | YAML 문법 오류 (io) |

## 부록 B. YAML 예시 (계약 스모크 픽스처 `minimal.af.yaml`)

```yaml
version: 1
kinds:
  auth: { color: "#c0392b", dash: "6 5", label: "세션 인증" }
nodes:
  - id: ec2_ai3
    label: "앱 서버 (EC2)"
    variant: zone
    layout: { mode: row, gap: 24, padding: 20 }   # 자동 배치 — 순서만 관리
    children:
      - { id: nginx, icon: si/nginx, label: nginx, sublabel: 리버스 프록시 }
      - { id: portal, icon: si/docker, label: sso, endpoint: /auth/session }
  - id: crm                        # position 없음 → ELK 가 초기 배치
    icon: si/docker
    label: crm
    sublabel: CRM (FastAPI)
edges:
  - { from: crm, to: portal, kind: auth }
views:
  - { id: auth, label: 인증, include: { kinds: [auth] }, mode: dim }
```

---

**요약 — 구현 에이전트가 지켜야 할 3계율**
1. 모든 편집은 `DocPatchOp` → `applyOps`(모델) + `applyToSource`(AST) 경로만 사용한다. 모델→YAML 전체 재직렬화 금지.
2. core/io/layout/routing 에서 DOM·난수·시각·`measureText` 금지. 측정은 주입된 `MeasureContext`, 순서는 문서 순서.
3. 패키지 간 계약(`types.ts`)은 WP0 소유 — 변경은 `contract-change` PR 로만.
