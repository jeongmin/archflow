export const meta = {
  name: "archflow-engine",
  description: "archflow 엔진 패키지 5종 병렬 구현 (io/layout/routing/scene/export) — 동결된 core 대상, 각자 self-verify",
  phases: [{ title: "Implement", detail: "패키지별 에이전트 병렬 구현+검증" }],
};

const REPORT = {
  type: "object",
  additionalProperties: false,
  required: ["package", "status", "typecheck", "testsPassed", "testsFailed", "publicApi", "notes"],
  properties: {
    package: { type: "string" },
    status: { enum: ["green", "partial", "blocked"] },
    typecheck: { type: "boolean" },
    testsPassed: { type: "integer" },
    testsFailed: { type: "integer" },
    filesWritten: { type: "array", items: { type: "string" } },
    publicApi: { type: "array", items: { type: "string" }, description: "export 된 주요 함수/타입 시그니처" },
    notes: { type: "string" },
    blockers: { type: "string" },
  },
};

const COMMON = `
당신은 archflow 모노레포(작업 디렉토리 = 리포 루트)의 한 패키지를 구현한다.
전제: WP0 계약 + WP1 core 는 완성·동결됨. core 는 순수 TS 로 @archflow/core 에서 import 한다.

## 반드시 먼저 읽을 것
- packages/core/src/types.ts (동결 계약 — 이 타입들을 절대 바꾸지 말 것)
- packages/core/src/constants.ts, packages/core/src/route-contract.ts
- packages/core/src/index.ts (공개 API: validate, resolve, applyOps, normalize 헬퍼 등)
- docs/design/00-DESIGN.md 의 결정표 R1~R40 (계약. 설계 문서와 충돌 시 R# 우선)

## 절대 규칙
- **오직 자신의 패키지 packages/<PKG>/src/ 아래만 생성/수정**한다. 다른 패키지·루트 파일·package.json·tsconfig 를 건드리지 말 것 (deps 는 이미 설치됨. npm install 금지).
- 상대 import 는 ESM 확장자 .js 를 붙인다 (예: import { foo } from "./foo.js"). 크로스패키지는 "@archflow/core" (확장자 없음).
- tsconfig 는 strict + noUncheckedIndexedAccess. 인덱스 접근시 undefined 가드 필수.
- core 의 타입/함수를 신뢰하고 재구현하지 말 것.
- Date.now/Math.random 은 결정성 위해 지양(테스트에서 시드 사용). 실제 node 환경이라 필요시 써도 되지만 골든/해시 테스트는 결정적이어야 함.

## 자가 검증 (green 될 때까지 반복)
1) 타입: npx tsc --noEmit -p packages/<PKG>/tsconfig.json   → 에러 0
2) 테스트: npx vitest run packages/<PKG>   → 전부 통과
두 명령이 모두 통과할 때까지 수정하라. 통과 후 packages/<PKG>/src/index.ts 가 공개 API 를 re-export 하는지 확인.

## 반환
StructuredOutput 스키마로 결과 보고. status 는 tsc·vitest 둘 다 통과 시에만 "green".
`;

phase("Implement");

const tasks = [
  {
    pkg: "io",
    label: "io:roundtrip",
    spec: `# 패키지: @archflow/io (WP2 — YAML 왕복)
이미 존재하는 파일: src/fileport.ts, memory-fileport.ts, opfs-fileport.ts, index.ts (건드리지 말 것, 그대로 둠).
추가로 구현할 것 — **YAML Document 왕복 + DocPatchOp 소스 적용**.

## 읽을 설계
- docs/design/01-schema.md §10 (UI 편집 ↔ 텍스트 라운드트립 보존 규칙), §4.2 (EdgeString), §7.4 (주석)
- docs/design/05-ai-bridge.md (있으면)

## 구현 (src/document.ts + src/index.ts 에 re-export)
eemeli/yaml(패키지명 "yaml", 이미 설치)의 Document(CST) API 사용. JS 객체로 역직렬화→재직렬화 금지 — Document 에 setIn/deleteIn 으로 **타깃 경로만** 수정해 주석·키순서·따옴표·flow/block 스타일 보존.

필수 export:
- parseDocument(source: string): { data: unknown; doc: import("yaml").Document } — data 는 core.validate 에 넘길 순수 값
- serialize(doc: import("yaml").Document): string
- roundtrip(source: string): string — parse 후 그대로 stringify. **주석/키순서/따옴표 보존**(입력==출력 바이트, 트레일링 개행 제외)
- applyOpsToSource(source: string, ops: DocPatchOp[]): string — core 의 DocPatchOp 를 Document 에 최소 침습 적용
  - node.set position → 해당 노드 매핑에 position:{x,y}(flow 스타일, 정수) 추가/갱신만
  - node.add → 부모 children(또는 nodes) 배열 끝 block 스타일 append
  - edge.add → edges 에 문자열 단축표기 append (core.serializeEdgeString 사용)
  - node.remove/edge.remove/node.rename/node.set/edge.set/view.upsert/view.remove/node.move 지원
  - 노드/엣지 위치 찾기는 id 기반 (엣지는 core 와 동일 파생 id)
- detectUnquotedEdgeTag(source): Diagnostic[] — 비인용 EdgeString 에서 " #tag" 가 YAML 주석으로 소실되는 경우 감지(R4). 예: \`- a -> b : k #tag\` (따옴표 없음) → 에러.

## DoD 테스트 (src/*.test.ts)
- **roundtrip**: fixtures/platform.arch.yaml 을 읽어 roundtrip 결과가 원문과 동일(주석·키순서 보존). 바이트 비교.
- **동치성 property**: 임의의 DocPatchOp 목록에 대해 parseDocument(applyOpsToSource(src,ops)).data 를 core.validate→ArchDoc 로 만든 것이, core.applyOps(baseDoc,ops).doc 과 **의미적으로 동일**(core.hashValue 로 비교 가능). 최소 node.set/node.add/edge.add/node.remove 4종 이상 커버. (fast-check 사용 가능, 이미 설치)
- **R4**: 비인용 #tag 소스에서 detectUnquotedEdgeTag 가 에러 반환.
- 위치 보존: node.set position 적용 시 다른 라인/주석 불변(diff 가 position 한 곳).`,
  },
  {
    pkg: "layout",
    label: "layout:elk",
    spec: `# 패키지: @archflow/layout (WP3)
## 읽을 설계
- docs/design/02-boxmodel.md (박스 모델·좌표 content-box R10, 불변식)
- docs/design/spike-elk.md (채택 ELK 옵션·예산), 00-DESIGN R36/R37/R38
- packages/core/src/types.ts 의 LayoutResult, ResolvedModel, Rect

## 구현
elkjs("elkjs/lib/elk.bundled.js", 이미 설치) 사용. ResolvedModel → LayoutResult(절대좌표 rects Map, contentBounds, autoPositioned).

필수 export:
- interface LayoutOptions (direction/nodeSpacing/layerSpacing/gap/padding — core DEFAULTS.layout 기본)
- async function layout(model: ResolvedModel, opts?: Partial<LayoutOptions>): Promise<LayoutResult>
- function layoutFingerprint(opts: LayoutOptions): string  (옵션 해시 — core.hashValue 사용 가능)

동작 규칙(R36/R37):
- **부분 핀**: def.position 이 있는 노드는 그 좌표를 **최종 좌표로 강제**(ELK 결과로 덮어쓰지 않음). 좌표 없는 형제만 ELK layered 배치. autoPositioned 에 ELK 가 배치한 id 만 기록.
- 좌표 없는 자식이 하나라도 있는 컨테이너: 그 직속 자식 서브그래프에만 ELK 실행(전역 재배치 금지).
- layout.mode row/column/grid: 배열 순서대로 수동 배치(ELK 아님). gap/align 반영. position 있어도 무시.
- 자식 좌표는 부모 content-box(헤더+패딩 제외) 기준(R10) → 절대좌표로 누적 변환해 rects 에 저장.
- 컨테이너 size auto: 자식 bbox + padding + 헤더 높이. 리프 size auto: effectiveStyle.defaultSize.
- 좌표는 정수 반올림(R17).

## DoD 테스트
- **결정성**: 동일 model 100회 layout → 동일 결과 해시(core.hashValue(rects 직렬화)). ELK 시드 안정성.
- **부분 핀**: position 지정 노드의 최종 rect.x/y == 입력 좌표(정확히).
- **골든**: fixtures/minimal 을 core.validate→resolve→layout, rects 스냅샷(toMatchSnapshot 또는 값 assert).
- row/column 배치 순서=배열 순서 검증.
ELK 는 async 이므로 테스트도 async.`,
  },
  {
    pkg: "routing",
    label: "routing:orthogonal",
    spec: `# 패키지: @archflow/routing (WP4)
## 읽을 설계
- docs/design/06-export.md (path 파이프라인, RF 패리티), 00-DESIGN R29 (getSmoothStepPath 의존 허용)
- packages/core/src/route-contract.ts (RouteFn/RouteInput/RouteOutput — 이 시그니처를 구현)
- packages/core/src/types.ts (Rect/Vec2/Side)

## 구현
floating 직교 엣지: 두 노드 사각형의 중심선-테두리 교점에서 부착, 직교 폴리라인 생성.
@xyflow/system("@xyflow/system", 이미 설치)의 getSmoothStepPath 로 svgPath 생성 → RF 와 문자 단위 동일(R29).

필수 export (RouteFn 시그니처 준수):
- const route: RouteFn — routing 모드로 분기
- const routeOrthogonal: RouteFn
- const routeStraight: RouteFn
- (bezier 는 getBezierPath 사용 또는 straight 폴백)
- 부착 변 결정: sideHint=auto 면 두 사각형 상대 위치로 변 자동 선택(dx,dy 비교). auto 아니면 지정 변.
- getSmoothStepPath({sourceX,sourceY,sourcePosition,targetX,targetY,targetPosition}) 호출 시 core Side→@xyflow Position 매핑.
- points: getSmoothStepPath 가 주는 좌표 또는 직교 꺾은선을 채움. labelAnchor=경로 중앙.

## DoD 테스트
- **RF 패리티**: 동일 입력에서 우리 svgPath === getSmoothStepPath(같은 인자)[0] (문자 동일).
- **골든**: 대표 배치 몇 개 path 스냅샷.
- 부착 변 자동 선택 케이스(좌우/상하) 검증.
- sourceSide/targetSide 반환 정확성.`,
  },
  {
    pkg: "scene",
    label: "scene:compile",
    spec: `# 패키지: @archflow/scene (WP5)
## 읽을 설계
- docs/design/01-schema.md §4.4 (컨테이너 엔드포인트 승격/병합), §5 (View 포커스 집합 계산 의사코드)
- 00-DESIGN R18/R19/R20/R27/R37
- packages/core/src/types.ts (Scene/SceneNode/SceneEdge/ViewState/ViewDef/ResolvedModel/LayoutResult), route-contract.ts (RouteFn)

## 구현
compile(ResolvedModel + LayoutResult + ViewState) → Scene. 에디터(RF)와 export 공용 소비.

필수 export:
- interface CompileOptions { router: RouteFn; dirty?: Set<NodeId> }
- function compile(model: ResolvedModel, layout: LayoutResult, view: ViewState, opts: CompileOptions): Scene
- 기본 router 폴백(straight)을 내부에 두어 opts.router 없이도 테스트 가능하게 할 것(단 시그니처는 router 필수 유지, 테스트는 간단한 straight stub 주입).

동작:
- SceneNode: rects(layout) + effectiveStyle(model) + label/sublabel/endpoint/icon/header 확정. collapsed(문서 def.collapsed + view.collapse/expand + ViewState.sessionCollapsed 우선순위 R20) 반영 — collapsed 컨테이너는 160×84 축소 카드(R15), 자손 hidden.
- 뷰 투영(R18): 활성 view 의 match 로 포커스 집합 계산(§5 의사코드: E_f, N_sel, ancestors 포함). others=dim→dimmed=true, hide→hidden=true. highlight 플래그. ViewState.othersOverride(세션) 우선.
- **엣지 승격/병합(§4.4)**: 엔드포인트가 비가시(collapsed 조상/hidden)면 가장 가까운 가시 조상으로 승격. 승격 후 (from,to,kind) 동일 엣지 병합 → mergedCount>1 + sources[]. 자기루프(from==to) 숨김.
- 각 가시 엣지에 router 로 points/svgPath/sides 채움.
- nodes 는 부모 선행 topological 순서.

## DoD 테스트
- **증분==전체**: compile(...,{dirty}) 결과 ≡ compile(...) 전체 (임의 dirty 집합). 없으면 dirty 무시하고 전체로 계산해도 OK지만 동일성 테스트는 통과해야 함.
- **collapse 승격/병합**: 컨테이너 collapse 시 외부 엣지가 컨테이너로 승격되고 동일 (from,to,kind) 가 mergedCount 로 병합되는 스냅샷.
- 뷰 dim/hide 투영 정확성(match kinds/tags/nodes).
- LayoutResult/Scene 은 hand-build 로 구성해 테스트(레이아웃 패키지 불필요).`,
  },
  {
    pkg: "export",
    label: "export:svg-html",
    spec: `# 패키지: @archflow/export (WP7)
## 읽을 설계
- docs/design/06-export.md (SVG/PNG/standalone HTML, 테마, 아이콘, 번들 예산), 00-DESIGN R30/R33/R40
- packages/core/src/types.ts (Scene/SceneNode/SceneEdge)

## 구현
Scene → 산출물. 렌더러 없이 순수 문자열 생성.

필수 export:
- function toSvg(scene: Scene, opts?: { theme?; padding?; fontEmbed?: boolean }): string
  - 노드 사각형(radius/fill/stroke/opacity), 헤더 스트립, 레이블/서브레이블 텍스트, 아이콘 자리(icon 있으면 <text> 또는 placeholder), 엣지 svgPath + 마커(arrow/triangle/diamond/vpn) + 레이블, dimmed(opacity)·hidden(제외)·highlighted(굵게/링) 반영. mergedCount>1 이면 ×N 뱃지. collapsed 이면 +N 자식수 뱃지.
  - viewBox = scene.bounds + padding. self-contained(외부 참조 0).
- function toStandaloneHtml(scene: Scene, opts?): string
  - 단일 HTML 파일. Scene JSON 임베드(R30) + SVG 인라인. 외부 요청 0(CSP 안전). 간단한 팬/줌(휠+드래그) JS 인라인. YAML 원문 opts.sourceYaml 있으면 <script type="text/plain"> 병기.
- function toPng(scene, opts?): Promise<Uint8Array> — node canvas 미가용이면 명확히 throw new Error("PNG 는 브라우저/스튜디오에서 지원") 하고 notes 에 기록(감점 아님, 환경 제약).

## DoD 테스트
- **SVG 골든**: hand-build Scene → toSvg 스냅샷. 노드/엣지 개수만큼 요소 존재.
- **self-contained**: 산출 SVG/HTML 에 http(s):// 외부 URL·<link>·src= 원격 참조가 없음(정규식 assert).
- **standalone HTML**: 단일 파일, Scene JSON 포함, <script> 팬줌 포함.
- 마커/dim/hidden 반영 검증.`,
  },
];

const results = await parallel(
  tasks.map((t) => () =>
    agent(`${COMMON}\n\n<PKG>=${t.pkg}\n\n${t.spec}`, {
      label: t.label,
      phase: "Implement",
      agentType: "general-purpose",
      schema: REPORT,
    }),
  ),
);

return results.filter(Boolean);
