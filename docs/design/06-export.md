# archflow 렌더/Export 파이프라인 상세 설계

> 설계 입력: `Services/archflow` Phase 0 프로토타입 (`src/data.ts`, `src/FloatingEdge.tsx`, `src/App.tsx`), 박스 모델 제안, 확정 결정 1~4.
> 범위: "YAML → HTML 렌더 → 다양한 포맷 export" 파이프라인. 구현 없음 — 병렬 구현 가능한 수준의 계약(인터페이스) 중심 설계.

---

## 0. 설계 전체 요약 (TL;DR)

- **추천 아키텍처**: RF DOM 직렬화(안 B)를 버리고, **레이아웃이 전부 해석된 중간 표현 "Scene IR"** 을 코어에 두고 **(a) React Flow 어댑터(에디터)** 와 **(b) 순수 SVG 문자열 렌더러(export)** 가 같은 Scene을 소비하는 **안 A+**를 채택한다. 두 렌더러의 시각 불일치 리스크는 "렌더러에 로직을 남기지 않는다(측정·배치·라우팅·스타일 해석 전부 컴파일러 소관)"는 원칙으로 구조적으로 제거한다.
- 모든 export 포맷(SVG/PNG/standalone HTML/PDF/클립보드)은 **SVG 렌더러 하나에서 파생**된다. PNG=SVG의 래스터화, standalone HTML=SVG 렌더러+미니 컴파일러를 번들한 뷰어, PDF=print 모드 HTML.
- 부분 export·뷰 상태 export·collapse 반영은 export 시점의 별도 기능이 아니라 **컴파일 입력(ViewState)의 파라미터**다. 에디터 화면과 export 결과가 같은 함수의 출력이므로 WYSIWYG이 공짜로 보장된다.
- 품질 보장은 3층: **Scene JSON 스냅샷(빠름) → SVG 문자열 스냅샷(결정적) → Playwright 픽셀 골든(최종)**.

---

## 1. 렌더 아키텍처: 에디터와 Export 렌더러의 관계

### 1.1 두 가지 안 비교

| 기준 | **안 A: 도메인 모델 → RF 뷰 / 순수 SVG 렌더러 분리 생성** | **안 B: RF DOM 직렬화** (html-to-image, dom-to-svg 등) |
|---|---|---|
| WYSIWYG | 렌더러 2개 → 불일치 위험 **(단, 1.3의 Scene IR로 해소 가능)** | 화면 그대로 캡처 — 100% 일치 |
| 초기 구현 비용 | 높음 (SVG 렌더러 별도 작성) | 낮음 (라이브러리 한 줄) |
| SVG 품질 | 순수 SVG (`<text>`, `<path>`, `<use>`) — Office/Illustrator/Confluence/브라우저 어디서나 렌더 | `<foreignObject>`+HTML 잔재 — **브라우저 외 뷰어에서 대부분 깨짐**, 텍스트 선택·검색 불가 |
| PNG 품질 | SVG→canvas, 배율 자유, 폰트/CORS 제어 용이 | html-to-image 고질 이슈: 웹폰트 누락, 외부 이미지 CORS, 스크롤/transform 오차, RF 뷰포트 transform 보정 필요 |
| headless / CLI export | **가능** (SVG 렌더러는 DOM 불필요 → Node·CI에서 실행) | 불가능에 가까움 (실브라우저 필수) |
| standalone HTML | SVG 렌더러를 뷰어 런타임으로 재활용 — React 불포함, 소용량 | React+RF 전체 번들 임베드 필요 (수백 KB~MB) 또는 정적 스냅샷만 |
| 결정성 (골든 테스트) | 높음 — 문자열 직렬화 제어 가능 | 낮음 — 브라우저/OS/폰트 렌더링에 종속 |
| 파일 크기 | 작음 (symbol 중복 제거, 텍스트는 텍스트) | 큼 (스타일 인라인 폭발, base64 래스터) |
| React 19+RF12 측정 이슈 | **우회 가능** (아래 1.3 — 노드 크기를 컴파일러가 확정해 주입) | 그대로 노출 |

### 1.2 추천: 안 A+ (Scene IR 중심)

안 A의 유일한 실질 리스크는 "두 렌더러가 미묘하게 다르게 그린다"이다. 이 리스크의 원인은 렌더러마다 **측정·배치·라우팅 로직을 각자 수행**하는 데 있다. 따라서:

> **원칙: 렌더러는 계산하지 않는다.** 텍스트 줄바꿈, 노드 크기, 자식 배치, collapse 접기, bbox, 엣지 경로(path d), 최종 색/두께/dash까지 전부 **Scene Compiler(코어, 순수 TS, DOM 비의존)** 가 확정한다. RF 어댑터와 SVG 렌더러는 Scene을 "그리기만" 한다.

부수 효과:

1. **React 19 + RF12 ResizeObserver 이슈 해결** — 현재 프로토타입이 StrictMode를 제거한 원인. 노드에 `width`/`height`를 명시 주입하면 RF의 측정 경로 자체를 타지 않는다.
2. `FloatingEdge.tsx`의 교점+`getSmoothStepPath` 로직은 이미 순수 함수다. `getSmoothStepPath`는 **`@xyflow/system`** (RF의 프레임워크 독립 코어 패키지)에서 import 가능하므로, 이 로직을 `core/route`로 이동하면 RF 엣지와 SVG 엣지가 **문자 그대로 같은 path d**를 쓴다.
3. 골든 테스트의 90%를 픽셀 비교 없이 Scene JSON 비교로 대체할 수 있다 (§9).

### 1.3 파이프라인 전체 흐름

```
                    ┌────────────────────── 에디터(브라우저) ──────────────────────┐
YAML 파일 ──parse──▶ Document(정규화 모델) ──┐
   ▲   (yaml→JSON,                        │
   │    JSON Schema 검증)                  ▼
   │                              layout(document)          ← async: ELK(좌표 없는 노드만)
File System                                │                   결과는 Document에 좌표로 back-write
Access API /                               ▼
파일 감시          ViewState ──▶  compile(document, viewState, theme, measure) ──▶ Scene IR
(핫리로드)         (view, collapse,        (sync, 순수함수)
                   selection, focus)              │
                                    ┌─────────────┴──────────────┐
                                    ▼                            ▼
                          render/rf (어댑터)              render/svg (문자열)
                          RF nodes/edges                  <svg>…</svg>
                          = 에디터 캔버스                        │
                                              ┌────────┬────────┼──────────┬───────────┐
                                              ▼        ▼        ▼          ▼           ▼
                                            .svg      .png   standalone  PDF(print)  클립보드
                                                    (canvas)   .html
```

- `layout()`과 `compile()`을 분리하는 이유: ELK는 async(elkjs 웹워커)이고 비싸다. 좌표가 전부 있는 문서(일반적인 경우)는 `layout()`이 no-op이며, `compile()`은 sync라 드래그 중에도 매 프레임 재컴파일 가능(목표: 노드 500개 < 5ms).
- `measure`는 **주입되는 텍스트 측정 함수**: 브라우저=`CanvasRenderingContext2D.measureText`, Node/CI=사전 계산된 폰트 메트릭 테이블(§9.3). 이 주입 하나로 코어 전체가 DOM 비의존이 된다.

---

## 2. 모듈/레이어 구조 (병렬 작업 단위)

```
src/
  core/
    model/        # 스키마·타입·YAML 파서·검증·정규화        [의존: 없음]
    theme/        # 디자인 토큰·테마 해석                     [의존: 없음]
    icons/        # 아이콘 레지스트리·인라인화·sanitize        [의존: model]
    layout/       # row/column/grid/free·collapse·bbox·ELK    [의존: model]
    route/        # 엣지 라우팅(교점+smoothstep, @xyflow/system) [의존: model]
    scene/        # Scene IR 타입 + compile()                 [의존: model, theme, layout, route]
  render/
    svg/          # Scene → SVG 문자열 (DOM 불필요)           [의존: core/scene, core/icons]
    rf/           # Scene → React Flow props (에디터 전용)     [의존: core/scene, @xyflow/react]
  export/
    svg.ts png.ts html.ts pdf.ts clipboard.ts                 [의존: render/svg]
    viewer/       # standalone HTML 뷰어 런타임 (별도 빌드 타깃) [의존: core/*, render/svg]
  app/            # SPA — 에디터 UI, 파일 열기/저장, export 다이얼로그 [의존: 전부]
  test/
    fixtures/     # *.af.yaml 코퍼스
    golden/       # scene 스냅샷 · svg 스냅샷 · 픽셀 골든
```

**병렬 작업 분배와 의존 순서** (계약 = §3~§8의 인터페이스가 먼저 머지되면 이후 전부 병렬):

| 워크스트림 | 담당 범위 | 선행 조건 | 테스트 방식 |
|---|---|---|---|
| W1 | `core/model` + JSON Schema | 없음 | 스키마 valid/invalid fixture 단위 테스트 |
| W2 | `core/layout` + ELK 어댑터 | model 타입 | 입력 Document → 좌표 스냅샷 |
| W3 | `core/route` | model 타입 | rect 2개 → path d 스냅샷 |
| W4 | `core/theme` + `core/icons` | 없음 / model | 토큰 해석·sanitize 단위 테스트 |
| W5 | `core/scene` (compile) | W1~W4 인터페이스 | Scene JSON 스냅샷 (§9.1) |
| W6 | `render/svg` | Scene 타입 (mock Scene으로 선행 가능) | SVG 문자열 스냅샷 |
| W7 | `render/rf` + 에디터 통합 | Scene 타입 | Playwright 패리티 테스트 (§9.4) |
| W8 | `export/*` + viewer | W6 | 픽셀 골든 |

**코어 강제 규칙** (CI lint로 강제): `core/`와 `render/svg`에서 `window`, `document`, `navigator` 참조 금지 (oxlint `no-restricted-globals`). 이 규칙이 headless export와 테스트 용이성의 전부를 지탱한다.

---

## 3. Scene IR 명세 (모든 렌더러·export의 단일 계약)

```ts
// core/scene/types.ts
export interface Scene {
  /** 콘텐츠 전체 bbox + 패딩. viewBox 로 그대로 사용 */
  size: { w: number; h: number };
  theme: ResolvedTheme;                 // §8 — 토큰 해석 완료본
  nodes: SceneNode[];                   // z-order 정렬 완료 (부모가 자식보다 앞 index)
  edges: SceneEdge[];
  legend?: SceneLegend;                 // 사용된 kind 만 포함
  meta: {
    docHash: string;                    // Document 정규화 JSON 의 해시 — 캐시 키
    viewId: string;
    collapsed: string[];
    title?: string;
    attributions: string[];             // 아이콘 팩 라이선스 표기 (§7.4)
  };
}

export interface SceneNode {
  id: string;
  kind: "leaf" | "container";
  rect: Rect;                           // 절대좌표 (부모 상대 아님 — 렌더러 단순화 핵심)
  parentId?: string;                    // RF 어댑터의 parentId 매핑용
  depth: number;
  style: ResolvedNodeStyle;             // fill/stroke/radius/strokeWidth… 최종값
  icon?: { ref: IconRef; rect: Rect };  // 위치·크기 확정
  texts: PlacedText[];                  // label/sublabel/endpoint/header — 줄바꿈·정렬·폰트 확정
  badges: PlacedBadge[];                // collapse "+N" 뱃지 포함
  state: { dimmed: boolean; collapsed: boolean; hidden: boolean };
}

export interface SceneEdge {
  id: string;                           // `${from}->${to}:${kind}` 안정 ID
  from: string; to: string;             // collapse 리매핑 이후의 실제 엔드포인트
  kind: string;
  path: string;                         // SVG path d — 라우팅 확정 (RF·SVG 공용)
  arrow: { pos: Point; angle: number }; // 마커 별도 계산 (SVG marker-end 호환 이슈 회피 옵션)
  label?: PlacedText;
  style: ResolvedEdgeStyle;             // color, width, dash, markerShape
  state: { dimmed: boolean; hidden: boolean };
}

export interface PlacedText {
  lines: string[];                      // 줄바꿈은 compile 시 measure 로 확정
  x: number; y: number;                 // 첫 줄 baseline 기준
  font: { family: string; size: number; weight: number; lineHeight: number };
  anchor: "start" | "middle" | "end";
  color: string;
  role: "label" | "sublabel" | "endpoint" | "header" | "badge" | "edgeLabel";
}
```

컴파일러 시그니처:

```ts
// core/scene/compile.ts
export interface ViewState {
  viewId: string;                       // 뷰 필터 (kinds/tags 매칭)
  collapsed: string[];                  // 접힌 컨테이너 id
  hidden: string[];                     // 명시 숨김
  focus?: string;                       // 포커스 노드 (연결 노드 외 dim)
  dimmedMode: "dim" | "hide";           // 필터 탈락 요소 처리 (§6)
  scope?: { nodeIds: string[] };        // 부분 export 스코프 (§6)
}
export interface CompileOptions {
  theme: ThemeName | ThemeTokensOverride;
  measure: TextMeasurer;                // 주입 (§1.3)
  padding?: number;                     // scene 외곽 여백, 기본 24
}
export function compile(doc: Document, view: ViewState, opts: CompileOptions): Scene;

// core/layout/elk.ts — 좌표 없는 노드가 있을 때만 호출
export async function autoLayout(doc: Document, opts?: ElkOptions): Promise<Document>; // 좌표 back-write
```

**collapse 의미론** (compile 내부, `core/layout/collapse.ts`):
1. 접힌 컨테이너는 헤더 높이+아이콘의 리프 크기 박스로 치환, `+N` 뱃지 부착.
2. 내부 자식 노드는 `hidden`, 내부↔외부 엣지는 엔드포인트를 **가장 가까운 보이는 조상**으로 리매핑.
3. 리매핑 후 (from,to,kind)가 중복되면 1개로 합치고 엣지 라벨에 `×n` 표기.

---

## 4. Export 포맷별 설계

공통 진입점:

```ts
// export/types.ts
export interface ExportRequest {
  format: "svg" | "png" | "html" | "pdf-print" | "clipboard-png" | "clipboard-svg";
  view: ViewState;                      // §6 — 부분/뷰/collapse 는 전부 여기서
  theme: ThemeName;                     // light | dark | print
  svg?:  { embedFont: "none" | "woff2-full" | "woff2-subset"; attribution: boolean };
  png?:  { scale: 1|2|3|4 | number; background: "transparent" | "theme"; maxPixels?: number };
  html?: { title?: string; initialHash?: string; embedFont?: boolean };
  pdf?:  { page: "A4" | "A3" | "auto"; orientation: "landscape" | "portrait"; margin: number };
}
export async function runExport(doc: Document, req: ExportRequest): Promise<Blob | string>;
```

### 4.1 SVG (`export/svg.ts` + `render/svg`)

렌더 규칙:

| 항목 | 설계 | 근거 |
|---|---|---|
| 루트 | `<svg xmlns viewBox="0 0 w h" width height>` — width/height는 CSS px | 뷰어 호환 |
| 구조 | `<defs>`(symbol·marker) → `<g class="af-nodes">` → `<g class="af-edges">` → legend → attribution | z-order 고정, diff 안정 |
| 노드 | `<rect>`+`<use href="#af-ic-…">`+`<text><tspan>` — **foreignObject 절대 금지** | Office/AI/Confluence 렌더 |
| 텍스트 | 줄바꿈은 Scene의 `lines[]` 그대로 `<tspan x dy>` — 렌더러 word-wrap 없음 | 결정성 |
| 아이콘 | 사용된 것만 `<symbol id="af-ic-{pack}-{id}">` 1회 + `<use>` | 중복 제거, 용량 |
| 엣지 dim | `opacity` 속성 (CSS 클래스 아님 — 정적 SVG에 CSS 의존 최소화) | 뷰어 호환 |
| 마커 | kind별 `<marker>` defs. 단, Office 계열의 marker 렌더 버그 대비 **`arrow` 필드로 path 직접 그리기 옵션**(`compatMode`) | §3 arrow 필드의 존재 이유 |

**폰트 전략** (3단계, `svg.embedFont`):

| 모드 | 내용 | 용량 | 기본 |
|---|---|---|---|
| `none` | `font-family: "Pretendard Variable", Pretendard, -apple-system, "Malgun Gothic", sans-serif` 스택만 | +0 | v1 기본 |
| `woff2-full` | `<style>@font-face{src:url(data:font/woff2;base64,…)}</style>` 전체 임베드 | +300KB~1.2MB (한글) | 옵션 |
| `woff2-subset` | 문서에 등장한 글리프만 서브셋 (harfbuzzjs) | +20~80KB | **Phase 2** — 한글 폰트라 최종적으로 필수, v1 scope out 근거: 서브세터 무게 |

텍스트→outline 변환(path화)은 **비추천**: 검색·수정 불가, 한글 문서에서 용량 폭발. PDF 옵션으로만 남긴다.

**결정적 직렬화 규칙** (골든 테스트 전제, `render/svg/serialize.ts`):
- 좌표·치수는 소수점 2자리 고정 반올림.
- 속성 알파벳 정렬, 자체 문자열 빌더 사용 (DOM `outerHTML` 금지 — 브라우저별 차이).
- id는 콘텐츠 기반 (`af-ic-aws-rds`), 난수·타임스탬프 금지. `meta.generatedAt`은 주석으로만, 골든 비교 시 strip.

### 4.2 PNG (`export/png.ts`)

```
SVG 문자열 → Blob(image/svg+xml) → <img> 로드 → OffscreenCanvas(scale 적용) → toBlob(png)
```

- **배율**: 1x/2x(기본)/3x/4x + 임의. 실제 픽셀 = `scene.size × scale`.
- **한도 가드**: 브라우저 canvas 한계(Chrome ~16384px 변, Safari 총면적 제한) 체크 → 초과 시 배율 자동 하향 + UI 경고. `png.maxPixels` 기본 `4096×4096×4`.
- **폰트**: 임베드 없이도 같은 브라우저에서 그리므로 화면과 동일. 단 `document.fonts.ready` 대기 후 draw (웹폰트 로드 레이스 방지).
- **CORS 무풍지대**: 아이콘·폰트가 SVG에 이미 인라인이므로 tainted canvas 이슈가 원천 차단 — 안 B 대비 결정적 우위.
- 배경: `transparent` 기본, `theme` 선택 시 캔버스에 `theme.canvas.bg` 선칠.

### 4.3 Standalone HTML (`export/html.ts` + `export/viewer/`)

**목표**: 단일 `.html` 파일. 열면 (1) 뷰 필터 탭 (2) 팬/줌 (3) 컨테이너 collapse 토글 (4) 테마 토글이 동작. 외부 요청 0건.

**구조 결정 — 사전 렌더 SVG 묶음 vs 뷰어 런타임 임베드:**

| | 안 ①: 뷰×collapse 조합별 SVG 사전 렌더 + CSS 토글 | 안 ②: Document JSON + 미니 뷰어 런타임 임베드 |
|---|---|---|
| 인터랙션 | 뷰 전환만 가능, collapse는 조합 폭발(2^컨테이너) | 뷰·collapse·focus·테마 전부 |
| 용량 | 뷰 8개 × SVG 100KB = 800KB+ | 런타임 고정비 + JSON (아래 예산) |
| 구현 | 단순 | core 재사용이라 추가 코드 적음 |
| **선택** | 폴백 옵션 (`html.static: true`) | **기본** |

안 ②의 핵심: **뷰어 런타임 = `core/model(JSON만) + core/scene + core/layout(collapse만) + core/route + core/theme + render/svg` 재번들. React·React Flow·YAML 파서·ELK 전부 미포함.**
- ELK 배제 근거: export 시점에 `autoLayout()` 결과 좌표가 Document에 이미 박제(frozen layout)되어 뷰어에서 자동배치가 필요 없다.
- 팬/줌: 라이브러리 없이 wheel(줌 to cursor)+pointer drag, SVG 루트 `<g transform>` 갱신 — 약 60줄. `viewBox` 조작 방식은 사용하지 않는다(텍스트 힌팅 흔들림).

**파일 템플릿:**

```html
<!doctype html><html><head><meta charset="utf-8"><title>{{title}}</title>
<style>/* viewer.css 인라인 (~6KB) + 테마 토큰 CSS 변수 */</style></head>
<body>
<div id="af-toolbar"></div><div id="af-stage"></div>
<script type="application/json" id="af-doc">{{documentJson}}</script>
<script type="application/json" id="af-state">{{initialViewState}}</script>
<script>/* viewer.js 인라인 (min) */</script>
</body></html>
```

**보안 규칙**: `documentJson` 삽입 시 `</script>` → `<\/script>`, `<!--` → `<\!--` 이스케이프. 뷰어는 라벨 텍스트를 `createElementNS`+`textContent`로만 삽입(innerHTML 금지) — YAML 소스가 신뢰 불가 입력일 수 있다는 전제.

**용량 예산** (노드 50·아이콘 20·뷰 8 기준 전형 문서):

| 구성 | 예산 (min, 비압축 — 단일 파일이라 gzip 없음) |
|---|---|
| viewer.js (컴파일러+SVG렌더+팬줌+툴바) | ≤ 120KB (목표 80KB) |
| viewer.css + 토큰 | ≤ 8KB |
| Document JSON | 노드당 ~200B → ~15KB |
| 아이콘 (사용분 인라인, sanitize+svgo 후) | 개당 1~5KB → ~60KB |
| 폰트 | 0 (기본 미임베드, `html.embedFont` 옵션) |
| **합계** | **~250KB 목표 / 500KB 경고 / 2MB 상한(초과 시 export 다이얼로그에 원인 항목 표시)** |

CI에 viewer.js 번들 사이즈 체크(예: 120KB 초과 시 실패)를 넣어 예산을 계약으로 만든다.

### 4.4 PDF / 인쇄 (`export/pdf.ts`)

**v1 = 브라우저 인쇄 경유** (별도 PDF 라이브러리 없음):

1. standalone HTML의 **print 모드** 변형을 숨김 iframe에 생성: 툴바 제거, `print` 테마 강제(§8.3), `@page { size: A4 landscape; margin: 10mm }`.
2. scene bbox → 용지 내접 fit 배율 계산해 SVG width/height 지정 (벡터라 배율 무손실).
3. `iframe.contentWindow.print()` → 사용자가 "PDF로 저장".

근거: pdf-lib/svg2pdf.js 직접 생성 경로는 **한글 폰트 임베드·서브셋·복잡한 SVG 지원**이 모두 고통이며 결과 품질이 브라우저 인쇄 엔진보다 낮다. 프로그래매틱 PDF(자동화 배치)는 Phase 2에 Playwright `page.pdf()` CLI로 해결하는 편이 정확히 같은 렌더 결과를 준다.

멀티페이지 타일링(큰 다이어그램을 A4 여러 장에 분할 + 재단선)은 Phase 2. v1은 단일 페이지 fit + "너무 작아지면 A3 권장" 경고만.

### 4.5 클립보드 (`export/clipboard.ts`)

| 동작 | 구현 | 비고 |
|---|---|---|
| **이미지 복사** (기본 버튼, 단축키 `Ctrl+Shift+C`) | PNG 2x Blob → `navigator.clipboard.write([new ClipboardItem({"image/png": blob})])` | PPT·Slack·노션·팀 위키 붙여넣기 — 호환 최고 |
| SVG 코드 복사 | SVG 문자열을 `text/plain`으로 `writeText` | `image/svg+xml` ClipboardItem은 Chrome 124+ 한정·수신측 지원 빈약 → 텍스트로 |
| 실패 폴백 | 권한 거부/미지원 시 다운로드로 자동 폴백 + 토스트 | Safari 구버전 대비 |

---

## 5. 임베드

### 5.1 URL 해시 상태 인코딩 (standalone HTML·에디터·iframe 공통 스펙)

`#` 뒤 querystring 문법. **읽기 전용 뷰 상태만** 인코딩 (문서 내용은 절대 URL에 싣지 않음).

| 키 | 값 | 예 | 의미 |
|---|---|---|---|
| `view` | 뷰 id | `#view=auth` | 뷰 필터 |
| `collapsed` | 콤마 리스트 | `collapsed=ec2,llm` | 접힌 컨테이너 |
| `hidden` | 콤마 리스트 | `hidden=gitlab1` | 숨김 |
| `focus` | 노드 id | `focus=crm` | 포커스(이웃 외 dim) + 자동 줌 |
| `theme` | `light\|dark\|print\|auto` | `theme=dark` | 테마 |
| `z` | `fit` 또는 `x,y,scale` | `z=fit` / `z=120,80,1.5` | 카메라 |
| `dim` | `dim\|hide` | `dim=hide` | 필터 탈락 처리 |

- 파서/직렬화기는 `core/model/urlstate.ts`에 두고 에디터·뷰어가 공유. 모르는 키는 무시(전방 호환).
- 뷰어는 `hashchange` 리스너로 반응 → **부모 페이지가 iframe의 hash만 바꿔 리로드 없이 제어** 가능. 사용자 인터랙션 시 뷰어도 hash를 역갱신(`history.replaceState`) → 현재 상태 URL 복사 버튼이 공짜.

### 5.2 iframe 임베드

```html
<iframe src="https://intra/diagrams/ai-infra.html#view=auth&theme=auto"
        width="100%" height="600" loading="lazy" sandbox="allow-scripts"></iframe>
```

- standalone HTML은 외부 요청이 없으므로 `sandbox="allow-scripts"`만으로 동작 — 팀 위키(Confluence 등) HTML 매크로에 그대로 삽입 가능.
- `theme=auto`일 때 iframe 내부에서 `prefers-color-scheme` 매칭.
- Phase 2: `postMessage` API — `{type:"af:set", state:{view:"auth"}}` / `{type:"af:ready", views:[…]}` 핸드셰이크. 스펙만 예약해 두고 v1 미구현.

### 5.3 스크립트 임베드 (Phase 2, 스펙 예약)

```html
<script src="https://intra/archflow/embed.js" defer></script>
<div data-archflow-src="./ai-infra.af.yaml" data-archflow-state="view=auth"></div>
```

embed.js = viewer.js + YAML 파서 + fetch 로더. 소스 YAML을 원격 fetch하므로 CORS·CSP는 배포처 책임으로 문서화. v1에서 뷰어 런타임을 임베더블하게(전역 오염 없는 IIFE, 마운트 함수 export) 만들어 두는 것까지만 v1 범위.

---

## 6. 부분 Export

부분 export는 별도 코드 경로가 아니라 **`ViewState.scope` + compile 파이프의 마지막 크롭 단계**다.

```
compile(doc, view) 내부 순서:
  … 뷰필터/dim → collapse → 라우팅 …
  → scope 적용:
     (1) 포함 집합 = scope.nodeIds + 그 조상 컨테이너 전부 + (컨테이너 선택 시) 자손 전부
     (2) 엣지: 양 끝이 모두 포함 집합에 있는 것만 유지
     (3) dimmedMode: "dim"  → 필터 탈락 요소를 흐림(opacity 0.15~0.25) 유지  [발표용: "이 뷰가 켜진 그림"]
                     "hide" → 탈락 요소 완전 제거                             [문서용: 깔끔한 부분도]
     (4) bbox 재계산(보이는 요소만) + padding + 전체 좌표 원점 이동(translate)
```

| 시나리오 | ExportRequest 설정 |
|---|---|
| 캔버스 선택 영역만 PNG | `view.scope.nodeIds = 선택 노드들`, `dimmedMode:"hide"` |
| "인증 뷰가 켜진 상태" 전체 그림 | `view.viewId:"auth"`, `dimmedMode:"dim"` (나머지 흐림 유지 — 프로토타입 뷰 필터와 동일한 그림) |
| ec2 그룹 접힌 상태의 배포 흐름 | `view.viewId:"deploy"`, `collapsed:["ec2"]` |
| 특정 노드 중심 부분도 | `view.focus:"crm"` + `scope` = focus 이웃 자동 확장(에디터 UI가 계산해 nodeIds로 전달) |

**경계 엣지 규칙**: 한쪽 끝만 스코프에 포함된 엣지는 v1에서 제외. Phase 2에 "stub 모드"(스코프 경계에서 잘라 화살표+상대 노드명 라벨) 예약 — Scene에 `SceneEdge.stub?: {label}` 필드만 미리 정의.

에디터 UX: export 다이얼로그의 미리보기 자체가 `compile(doc, requestedView)` → `render/svg` 결과다. **미리보기 = 산출물** 이라는 불변식이 이 설계의 검수 포인트.

---

## 7. 아이콘 파이프라인

### 7.1 팩 구조

```
icons/
  packs/
    aws/        pack.json  svg/{ec2,rds,lambda,…}.svg
    gcp/        …
    azure/      …
    k8s/        …
    simple/     pack.json  svg/{nginx,gitlab,docker,metabase,anthropic,…}.svg
    generic/    pack.json  svg/{user,server,db,queue,…}.svg   # 자체 제작, 자유 라이선스
    custom/     (사용자 추가분 — 앱이 관리)
  index.json    # 빌드 산출물 — 검색 인덱스
```

```jsonc
// packs/aws/pack.json
{
  "name": "aws", "title": "AWS Architecture Icons", "version": "2024.07",
  "license": {
    "spdx": null, "name": "AWS Architecture Icons Terms",
    "url": "https://aws.amazon.com/architecture/icons/",
    "attribution": "AWS Architecture Icons © Amazon Web Services, Inc.",
    "allowRecolor": false,          // ★ 핵심 플래그 — 테마 파이프가 참조
    "allowDerivative": false
  },
  "icons": [
    { "id": "rds", "title": "Amazon RDS", "keywords": ["database","postgres","mysql","rds"],
      "categories": ["database"], "file": "svg/rds.svg" }
  ]
}
```

### 7.2 참조·검증·인라인화

- YAML에서 `icon: aws/rds` (팩/아이디). 프로토타입의 `/icons/aws/rds.svg` 경로 방식은 마이그레이션 시 `aws/rds`로 정규화.
- 스키마는 문자열로 두고(enum 아님 — AI가 새 아이콘을 추측 기입해도 문서가 깨지지 않게), 검증 단계에서 **미등록 아이콘 = warning + placeholder 렌더**(회색 육각형+아이디 텍스트). export에도 placeholder 그대로 — 실패 없는 파이프라인.
- 인라인화(`core/icons/inline.ts`): 로드 → sanitize(svgo + `<script>`·이벤트 속성·외부 href 제거) → 내부 id에 `af-ic-{pack}-{id}--` 프리픽스(충돌 방지) → viewBox 정규화 → `<symbol>` 캐시. 에디터는 `<use>`가 아닌 `<img src>`로 지연 로드해도 되지만 **export는 항상 symbol 인라인**.

### 7.3 리컬러·테마 상호작용

| `allowRecolor` | 라이트 테마 | 다크 테마 | print 테마 |
|---|---|---|---|
| `true` (simple/generic) | brand color 기본, `currentColor` 치환 허용 | 톤 보정 허용 | 흑색 단색화 허용 |
| `false` (AWS 등) | 원본 그대로 | **원본 그대로 + 밝은 배경 칩**(rounded rect)으로 대비 확보 | 원본 그대로 (컬러 인쇄 전제) + 흑백에선 배경 칩만 |

리컬러 금지 아이콘을 변형하는 코드 경로가 아예 없도록, 리컬러 함수는 `allowRecolor` 체크 후 원본 반환.

### 7.4 라이선스 표기

- `Scene.meta.attributions` = 사용된 팩들의 `attribution` 문자열 dedupe.
- SVG export: `<metadata>` 요소 + 우하단 6px 회색 캡션(옵션 `svg.attribution`, AWS 포함 시 기본 on).
- standalone HTML: 푸터 한 줄. PNG: 메타데이터 없음 — export 다이얼로그에 고지 문구.

### 7.5 검색 인덱스·커스텀 아이콘

- 빌드 스크립트 `scripts/build-icon-index.ts`: pack.json들 → `index.json` `[{key:"aws/rds", title, keywords, pack}]`. 앱에서 substring+가중치(제목>키워드) 검색 — 외부 fuzzy 라이브러리 불필요.
- AI 에이전트용: `index.json`을 문서 저장소에 같이 두어(또는 `archflow icons list` 매뉴얼 섹션) 에이전트가 사용 가능 아이콘을 조회하고 YAML에 기입하는 워크플로우 지원.
- 커스텀 추가 2경로: (a) 앱에 SVG 드롭 → sanitize → `custom/` 팩 등록, (b) **문서 내 임베드** `icons: { inline: { myicon: "<svg …>" } }` — 파일 하나로 이동 가능해야 하는 YAML-정본 철학과 일치. inline 아이콘도 sanitize를 동일 통과.

---

## 8. 테마·토큰

### 8.1 3층 토큰

```
primitive  →  semantic                     →  variant 프리셋
(gray.500,    canvas.bg, node.bg, node.border,   node.variant.service = { border: semantic.accent.blue, … }
 blue.600…)   text.primary, edge.kind.auth.color, node.variant.aws     = { … }
              edge.kind.auth.dash, dim.opacity …  edge.kind.proxy      = { color, dash, marker }
```

- 소스: `core/theme/tokens/{light,dark,print}.json` (semantic 레이어만 테마별 오버라이드, primitive는 공유).
- 소비 2경로: (a) 에디터 — CSS 변수 생성기(`tokensToCss()`) → `:root[data-theme]`, (b) compile — `resolveTheme()` → `ResolvedTheme` 객체 → Scene에 **확정값 인라인**. 정적 SVG는 CSS 변수를 쓰지 않는다(외부 뷰어 호환). standalone HTML 뷰어만 예외적으로 CSS 변수를 써서 테마 토글 시 재컴파일 없이 색만 스왑 — 단 dash·구조는 동일하므로 안전.

### 8.2 kind 이중 인코딩 (색맹·흑백 안전)

현재 7 kind에 색+dash를 정식 토큰으로 승격하고, **색을 빼도 구분되는** dash 체계를 계약으로 고정:

| kind | 색(light) | dash 패턴 | marker |
|---|---|---|---|
| access | teal | `solid` | triangle |
| proxy | gray | `solid` (두께 +0.5) | triangle |
| auth | red | `6 5` | triangle |
| data | blue | `2 3` (dot) | triangle |
| call | violet | `10 4` (long dash) | triangle |
| log | amber | `8 3 2 3` (dash-dot) | open-triangle |
| cicd | green | `4 4` | diamond |

- proxy/access 처럼 dash가 겹치는 쌍은 **두께 또는 marker 모양**으로 3차 구분 — "색·dash·marker 중 최소 2채널이 서로 다름"을 테스트로 강제(토큰 단위 테스트: 모든 kind 쌍에 대해 채널 차이 ≥ 2 검증).
- 커스텀 kind(사용자 정의)는 팔레트+dash 순환 배정, 같은 검증 통과 필수.

### 8.3 print 테마

- `canvas.bg=white`, 노드 채움 제거(테두리만), 모든 색 → 회색조 4단계로 접고 **구분은 dash+두께+marker로 이관**, dim은 opacity 대신 40% 회색, 그림자·그라데이션 금지.
- PDF export가 자동 적용(§4.4), SVG/PNG에서도 선택 가능.

---

## 9. 품질 보장 — 골든 테스트 전략

### 9.1 3층 구조

| 층 | 대상 | 도구 | 속도 | 잡는 회귀 |
|---|---|---|---|---|
| L1 | `compile()` 출력 **Scene JSON 스냅샷** | vitest 스냅샷 | ms | 레이아웃·collapse·라우팅·뷰필터·테마해석 — 회귀의 ~90% |
| L2 | `render/svg` 출력 **SVG 문자열 스냅샷** | vitest 스냅샷 | ms | 직렬화·symbol·마커·텍스트 배치 |
| L3 | **픽셀 골든** — SVG·standalone HTML·PNG export 결과 | Playwright + odiff(또는 pixelmatch) | 초 | 폰트 렌더·CSS·실브라우저 차이 |

L1·L2가 결정적(§4.1 직렬화 규칙 + measure 주입)이므로 대부분의 PR은 픽셀 비교 없이 텍스트 diff로 리뷰 가능하다는 것이 이 전략의 핵심 비용 절감.

### 9.2 픽셀 골든 (L3) 세부

- **단일 플랫폼 골든**: CI 리눅스 컨테이너의 Chromium만 기준 — OS별 폰트 힌팅 차이를 골든에서 배제. 로컬(Windows) 실행 시 임계 완화 모드.
- **폰트 고정**: 테스트 페이지에 고정 버전 WOFF2(예: Pretendard 1.x 특정 릴리스)를 번들, `document.fonts.ready` 대기 후 스크린샷. 시스템 폰트 폴백 사용 금지.
- 임계: 안티앨리어싱 여유로 diff 픽셀 비율 0.1% + perceptual 색 오차. 실패 시 `expected/actual/diff` 3장을 CI 아티팩트로 업로드.
- PNG export 검증: export 코드가 브라우저 canvas를 쓰므로 **Playwright 페이지 안에서 실제 `export/png.ts`를 실행**해 산출 Blob을 골든과 비교 (변환 코드 자체를 테스트).
- standalone HTML 검증: export 산출 파일을 `file://`가 아닌 로컬 서버 없이 Playwright `page.setContent()`로 로드 → 뷰 탭 클릭·collapse 토글·hash 제어 각각 스크린샷.

### 9.3 Node용 measure — 폰트 메트릭 테이블

- 빌드 스크립트가 고정 폰트의 글리프 advance를 추출(opentype.js, 한글은 대부분 전각 고정폭이라 테이블이 작음: ASCII 개별 + 한글/한자 단일 폭 + 폴백 평균폭)해 `core/model/metrics/pretendard.json` 생성.
- `createTableMeasurer(metrics)` 가 CI·CLI의 measure 구현. 브라우저 canvas 측정과의 오차는 ±1px 이내를 계약 테스트로 검증(문자열 코퍼스에 대해 두 measurer 비교).

### 9.4 렌더러 패리티 테스트 (안 A+의 안전망)

같은 Scene을 (a) `render/svg`, (b) Playwright에 마운트한 `render/rf`로 그린 뒤:
- 노드 rect·엣지 path d를 RF DOM에서 추출해 Scene 값과 수치 일치 검증 (허용 오차 0.5px),
- 두 결과의 스크린샷 픽셀 diff ≤ 1%.

이 테스트가 통과하는 한 "에디터에서 보는 것 = export 결과" 불변식이 유지된다.

### 9.5 픽스처 코퍼스 (`test/fixtures/`)

| 픽스처 | 검증 포인트 |
|---|---|
| `minimal.af.yaml` | 노드 2 + 엣지 1 — 스모크 |
| `platform.af.yaml` | 현 프로토타입 데이터 이식본 — 실전 회귀 기준 |
| `long-labels-ko.af.yaml` | 한글 긴 라벨 줄바꿈·측정 |
| `nested-3deep.af.yaml` | 컨테이너 3중첩 + row/grid 혼합 |
| `collapse-matrix.af.yaml` | collapse 리매핑·엣지 dedupe·`×n` |
| `all-kinds.af.yaml` | 7 kind 전종 + legend |
| `no-coords.af.yaml` | ELK 자동배치 (ELK 버전 고정 + 결과 좌표도 스냅샷) |
| `partial-export.af.yaml` | scope·dim/hide·경계 엣지 |
| 각 픽스처 × {light, dark, print} | 테마 |

골든 갱신: `pnpm golden:update` 단일 명령, PR 템플릿에 "골든 변경 시 diff 이미지 첨부" 체크 항목.

---

## 10. 결정 요약표

| # | 결정 | 근거 | 기각 대안 |
|---|---|---|---|
| D1 | Scene IR 중심, 렌더러 무로직 | 이중 렌더러 불일치의 구조적 제거 + headless export + RF 측정 이슈 우회 | RF DOM 직렬화 (foreignObject·CORS·헤드리스 불가) |
| D2 | 엣지 라우팅을 `core/route`로, `@xyflow/system` 재사용 | RF와 문자 단위 동일 path | 라우팅 자체 재구현 |
| D3 | 모든 export = SVG 렌더러 파생 | 단일 품질 소스 | 포맷별 독립 렌더러 |
| D4 | standalone HTML = Document JSON + 미니 뷰어(React 미포함), 좌표 frozen으로 ELK 배제 | 용량 ~250KB, 전체 인터랙션 유지 | 뷰 조합 사전 렌더(조합 폭발) |
| D5 | PDF v1 = print 테마 + 브라우저 인쇄 | 한글 폰트 임베드 지옥 회피, 렌더 일치 | pdf-lib/svg2pdf 직접 생성 |
| D6 | 부분 export = ViewState 파라미터 (별도 경로 없음) | 미리보기=산출물 불변식 | export 전용 필터 코드 |
| D7 | 아이콘 `allowRecolor` 플래그로 라이선스를 코드 계약화 | AWS 변형 금지 준수를 사람 기억이 아닌 타입으로 | 문서상 주의사항 |
| D8 | kind = 색+dash+marker 최소 2채널 차이 (테스트 강제) | 색맹·흑백 인쇄 안전 | 색 단일 인코딩 |
| D9 | 골든 3층 (Scene JSON → SVG 문자열 → 픽셀) | 회귀 90%를 ms 단위 텍스트 diff로 | 픽셀 전수 비교 |
| D10 | 폰트 서브셋 임베드·멀티페이지 PDF·postMessage·stub 엣지 = Phase 2 (필드/스펙만 예약) | v1 범위 통제, 스키마 전방 호환 확보 | v1 전부 포함 |

**참조 파일**: `C:\Users\jjung\Workspace\Services\archflow\src\data.ts` (kind/variant/View 정의 — §8 토큰 승격 대상), `C:\Users\jjung\Workspace\Services\archflow\src\FloatingEdge.tsx` (교점 라우팅 — §1.2에 따라 `core/route`로 이동), `C:\Users\jjung\Workspace\Services\archflow\public\icons\` (현 16개 아이콘 — §7.1 팩 구조로 마이그레이션).
