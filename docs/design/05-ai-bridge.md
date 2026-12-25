# archflow — AI/텍스트 저작 브리지 상세 설계

> 목표: **코딩 에이전트가 YAML 파일만 편집해도 퀄리티 있는 다이어그램이 보장**되는 파이프라인.
> 범위: 스키마 규약, 감시/핫리로드, 검증 CLI, 저작 계약 문서, 결정성/병합 규칙, Phase 2 MCP, 엣지 DSL.
> 구현 없음 — 다른 에이전트가 이 문서만으로 구현 가능하도록 계약(타입·에러코드·상태머신·파일 경계)을 명시한다.

---

## 0. 전체 아키텍처와 패키지 경계 (병렬 작업 분할 기준)

핵심 원칙: **"텍스트 → 그림" 파이프라인 전체를 DOM 없는 순수 함수 코어로 만들고, 앱/CLI/MCP는 그 코어의 껍데기**로 둔다. 이렇게 하면 (a) CLI 검증 결과와 앱 렌더 결과가 절대 어긋나지 않고, (b) 에이전트 여러 명이 패키지 단위로 충돌 없이 병렬 작업하며, (c) 스냅샷 테스트가 쉽다.

```
                ┌──────────────────────────────────────────────┐
 YAML 텍스트 ──▶│  @archflow/core (순수, DOM/React 없음)        │──▶ LayoutedDoc (좌표 확정 JSON)
                │  parse → desugar → validate → normalize      │
                │        → layout(ELK) → LayoutedDoc           │
                └──────────────────────────────────────────────┘
                     ▲               ▲                ▲
        ┌────────────┘        ┌──────┘         ┌──────┘
  @archflow/cli         @archflow/app      @archflow/mcp (Phase 2)
  (validate/fmt)        (React+RF 렌더,    (stdio 서버,
                         감시/저장/편집)     read/patch/validate)
```

| 패키지 | 책임 | 의존 | 병렬 작업 소유권 |
|---|---|---|---|
| `@archflow/schema` | JSON Schema 파일, TS 타입(`Doc`, `NodeDef`, `EdgeDef`…), 엣지 DSL 문법 정의 | 없음 | 에이전트 A (계약 소유자 — 먼저 확정) |
| `@archflow/core` | `parse`(yaml→CST+AST), `desugar`(DSL→객체), `validate`(에러 목록), `normalize`(기본값 주입), `layout`(ELK 호출·병합 규칙), `patch`(문서 편집 — 좌표 되쓰기 포함) | schema, `yaml`, `elkjs` | 에이전트 B·C (validate와 layout은 파일이 달라 병렬 가능) |
| `@archflow/cli` | `archflow validate / fmt / layout` | core | 에이전트 D |
| `@archflow/app` | 감시/핫리로드, RF 매핑, 에러 오버레이, 정렬 도구, 저장 | core | 에이전트 E·F |
| `@archflow/mcp` | Phase 2 MCP 서버 | core | Phase 2 |

**계약 파일 3개가 인터페이스의 전부**다: ① JSON Schema(`schema/archflow.schema.json`), ② `core`의 공개 함수 시그니처(아래 §0.1), ③ 에러 코드 표(§3.2). 이 셋만 먼저 합의하면 나머지는 전부 병렬.

### 0.1 core 공개 API (구현 계약)

```ts
// @archflow/core — 전부 순수 함수. 파일 I/O 없음(텍스트 in / 객체 out).
export function parseDoc(text: string, fileName?: string): ParseResult;
// ParseResult = { ok: true, doc: RawDoc, cst: yaml.Document } | { ok: false, errors: Diagnostic[] }
// cst 를 보존하는 이유: 라인/컬럼 매핑 + 주석 보존 되쓰기(§5.3)

export function validateDoc(doc: RawDoc, cst?: yaml.Document): Diagnostic[];
// error/warning 혼합, 항상 (file, line, col, path) 정렬로 결정적 순서

export function normalizeDoc(doc: RawDoc): NormalDoc;
// 기본값 주입, DSL desugar, id→노드 인덱스 구축. validate 통과 후에만 호출

export async function layoutDoc(doc: NormalDoc, opts?: LayoutOptions): Promise<LayoutedDoc>;
// ELK 호출 포함(async). 결정성 규칙은 §5. LayoutedDoc = 모든 노드 절대좌표 확정

export function applyPositions(cst: yaml.Document, positions: Record<string, XY>): string;
// UI가 좌표를 YAML에 되쓸 때 — 주석/키순서/포맷 보존(§5.3)

export interface Diagnostic {
  code: string;           // "AF1002"
  severity: "error" | "warning";
  message: string;        // 사람+에이전트 겸용 1문장
  file?: string; line?: number; col?: number;
  path: string;           // JSON Pointer: "/edges/3/from"
  hint?: string;          // 수정 제안: 'did you mean "auth_portal"?'
}
```

---

## 1. 저작 친화 YAML 규약

### 1.1 설계 방침

에이전트 저작의 실패 모드는 정해져 있다: **좌표 지어내기, ID 오타, 있지도 않은 필드 발명, 구조 뒤엎기**. 규약은 이 넷을 원천 차단하는 방향으로 설계한다.

1. **좌표는 항상 선택(optional)** — 에이전트는 좌표를 절대 쓰지 않아도 된다(쓰지 않는 것이 권장). 없는 좌표는 컨테이너 `layout` 또는 ELK가 채운다.
2. **중첩은 인라인 트리** — `children:` 안에 노드를 직접 쓴다. `parent:` 역참조 방식은 채택하지 않는다. *근거*: 트리 구조상 순환 중첩이 문법적으로 불가능해지고, 에이전트가 "이 노드가 어디 속하는지"를 파일 안에서 눈으로 확인할 수 있다. *트레이드오프*: 노드 이동 시 블록을 잘라 옮겨야 함 → diff가 커짐. 허용 가능(이동은 드묾).
3. **ID는 전역 유일 + 평평한 참조** — 엣지는 `parent.child` 경로가 아니라 id 하나로 참조. 경로 참조는 리팩터링(노드 이동) 시 엣지가 전부 깨지는 사고를 만든다.
4. **모든 열거값은 문서 안에서 확장 가능하되 선언 필수** — `kinds:` 레지스트리에 없는 kind를 엣지에 쓰면 에러. 에이전트의 "필드/값 발명"을 검증기가 잡는 구조.

### 1.2 스키마 (v1)

```yaml
# arch.yaml — archflow 정본. 주석 자유롭게 사용 가능(보존됨).
archflow: 1                       # (필수) 스키마 버전. 정수.
meta:
  title: "platform 운영망 AS-IS"
  direction: RIGHT                # ELK 전역 방향: RIGHT|DOWN (기본 RIGHT)

kinds:                            # 엣지 종류 레지스트리 (색/대시는 프리셋 or 커스텀)
  access: { label: "사용자 접근", color: "#0d9488" }
  auth:   { label: "세션 인증", color: "#c0392b", dash: "6 5" }
  data:   { label: "DB 연결",  preset: blue }      # preset 팔레트로 색 고민 회피
  call:   { label: "LLM 호출", preset: purple }
  cicd:   { label: "CI/CD",   preset: green }

nodes:
  - id: user                      # (필수) ^[a-z][a-z0-9_]*$ , 전역 유일
    label: 사용자                  # (필수) 표시명
    icon: user                    # 아이콘 키(레지스트리 조회) 또는 경로. 선택
    variant: ext                  # 스타일 프리셋. 선택(기본 default)

  - id: ec2_ai3
    label: 앱 서버 (EC2)
    variant: zone
    layout: { mode: column, gap: 24, padding: 28 }   # 자식 자동 배치 → 좌표 불필요
    children:
      - id: nginx
        label: nginx
        sub: 리버스 프록시
        icon: nginx
      - id: svcs
        label: 서비스 (SSO 세션 인증 연동)
        variant: band
        layout: { mode: row, gap: 16 }               # 7개 서비스 가로 나열, 순서 = 배열 순서
        children:
          - { id: project_w, label: shop, icon: docker }
          - { id: blog,  label: blog,  icon: docker }
          # ...
      - id: auth_portal
        label: sso
        sub: 인증 IdP · 세션 검증
        endpoint: /auth/session

  - id: crm-server
    label: crm-1 (EC2)
    variant: zone
    position: { x: 470, y: 820 }   # UI가 박은 좌표. 있으면 ELK가 건드리지 않음(§5)
    children:
      - { id: crm, label: crm, sub: "CRM (FastAPI)", icon: docker }

edges:
  - user -> vpn: access                    # DSL 단축 표기(§7) — 권장 기본형
  - vpn -> auth_portal: access
  - { from: nginx, to: svcs, kind: proxy }    # 객체 표기 — 부가 필드 필요할 때
  - svcs -> apigw: call #bedrock              # #tag
  - gitlab -> runner: cicd | 이미지 빌드       # | 뒤 = 엣지 레이블

views:
  - { id: all, label: 전체 }
  - { id: bedrock, label: Bedrock 경로, tags: [bedrock] }
  - { id: auth, label: 인증, kinds: [auth] }
```

### 1.3 노드 필드 명세

| 필드 | 타입 | 필수 | 좌표 없는 저작에서의 의미 |
|---|---|---|---|
| `id` | string `^[a-z][a-z0-9_]*$` | ✅ | 전역 유일. 엣지/그룹 참조 키 |
| `label` | string | ✅ | 리프 카드 제목 / 컨테이너 헤더 |
| `sub`, `endpoint`, `badges` | string / string[] | — | 표시 부가정보 |
| `icon` | string | — | 아이콘 레지스트리 키(`nginx`, `aws/rds`). 미등록 키 = warning + 기본 아이콘 |
| `variant` | string | — | 스타일 프리셋(`zone`, `band`, `ext`…). 미등록 = warning |
| `layout` | `{mode, gap?, padding?, align?, justify?, cols?}` | — | `mode: row\|column\|grid` 면 자식 좌표 불필요·무시. `mode: free` 또는 생략이면 자식은 `position` 또는 ELK |
| `children` | Node[] | — | 인라인 중첩. 컨테이너 크기는 자식 bbox로 auto |
| `position` | `{x, y}` (부모 상대) | — | **에이전트는 쓰지 않는다.** UI 배치 결과의 영속화 전용(§5) |
| `size` | `{w, h}` | — | 리프 기본 프리셋 크기. 컨테이너는 auto 고정 |

**에이전트가 지켜야 할 최소 필드 = `id` + `label` 둘뿐.** 나머지 전부 기본값이 있다 — "적게 써도 그럴듯하게"가 퀄리티 보장의 절반이다.

### 1.4 흔한 실수와 방어 (검증 규칙으로 승격)

| 실수 | 방어 | 코드(§3.2) |
|---|---|---|
| 중복 ID (복붙 후 id 안 바꿈) | 에러 + **두 위치의 라인 모두** 표시 | AF1001 |
| 엣지가 없는 노드 참조 (오타) | 에러 + Levenshtein 거리 ≤2 후보로 `did you mean` | AF1002 |
| 순환 중첩 | 인라인 트리라 문법적으로 불가. 단 YAML anchor/alias로 같은 노드 객체를 두 곳에 넣으면 중복 ID로 걸림(AF1001). alias 사용 자체를 경고 | AF1101 |
| 미등록 kind/variant/icon/view 참조 | kind는 에러(색·범례 소속 불명), variant/icon은 warning+폴백 | AF1003/AF12xx |
| row/grid 컨테이너 자식에 `position` | warning "무시됨 — 배열 순서가 배치 순서" | AF1201 |
| 자기 자신/조상↔자손 엣지 | 에러(자기), warning(포함관계 엣지 — 보통 실수) | AF1004/AF1202 |
| `positon`, `lable` 등 필드 오타 | JSON Schema `additionalProperties: false` + 유사 필드 제안 | AF1005 |
| free 컨테이너에서 일부만 position | 정상 동작(§5 병합)이지만 info 로 상태 고지 | AF1301 |

---

## 2. 파일 감시 / 핫리로드 파이프라인

실행 형태가 "정적 SPA + File System Access API"이므로 **감시 경로가 두 갈래**다. 두 경로 모두 최종적으로 동일한 앱 내부 이벤트 `docSourceChanged(text)` 하나로 수렴시킨다 — 이후 파이프라인(파스→검증→적용)은 공유.

### 2.1 경로 A — dev 모드 (vite 플러그인)

앱 개발자·파워유저·에이전트 협업의 주력 경로. `vite.config.ts`에 자체 플러그인 `archflowHotDoc()`:

```ts
// 설계 스케치 — 구현 계약
function archflowHotDoc(opts: { docs: string[] /* glob */ }): Plugin {
  // 1) configureServer: chokidar 로 docs glob 감시 (vite 내장 watcher 재사용 가능)
  // 2) 변경 시: fs.readFile → server.ws.send({ type: 'custom',
  //      event: 'archflow:doc-update', data: { file, text, mtime } })
  // 3) HMR full-reload 를 트리거하지 않는다 — YAML 은 모듈 그래프 밖에 두고
  //    앱은 import.meta.hot.on('archflow:doc-update', ...) 로만 수신
}
```

- YAML을 `?raw` import 하지 않는 이유: vite HMR이 모듈 교체 → React 트리 리마운트까지 번질 수 있고, RF 뷰포트(줌/팬) 상태가 튄다. 커스텀 이벤트면 **줌/선택 상태를 유지한 채 데이터만 교체** 가능.
- 초기 로드: `GET /__archflow/doc?file=...` 미들웨어로 제공.

### 2.2 경로 B — 정적 SPA (File System Access API)

브라우저 제약: `FileSystemFileHandle`에는 변경 이벤트가 없다. 대응:

1. **기본: mtime 폴링.** `handle.getFile()`은 매 호출 시 fresh `File`을 반환하므로 `file.lastModified` 비교가 저비용으로 가능. 주기 **700ms** (체감 즉시성과 CPU의 절충; 설정으로 300–2000ms).
2. **점진 개선: `FileSystemObserver`** (Chromium 129+, 아직 비표준). `if ('FileSystemObserver' in self)` 피처 디텍트로 있으면 폴링 대체. 인터페이스를 `DocWatcher` 로 추상화해 두 구현을 갈아끼움:

```ts
interface DocWatcher {              // app 내부 계약 — 경로 A/B/observer 공통
  start(onChange: (text: string, source: FileRef) => void): void;
  stop(): void;
}
```

3. mtime이 변했으면 텍스트를 읽고 **내용 해시(xxhash/FNV) 비교** — 터치만 된 경우 무시.
4. 권한: 페이지 리로드 후 핸들 재사용 시 `queryPermission`/`requestPermission` 흐름 + IndexedDB에 핸들 영속화(사용자 제스처로 1회 복구 버튼).

### 2.3 공통 파이프라인 — 디바운스와 상태머신

에디터/에이전트의 저장은 원자적이지 않을 수 있다(부분 쓰기, 임시파일 rename). 상태머신으로 방어:

```
          text 수신
IDLE ──────────────▶ DEBOUNCING (250ms, 새 수신마다 리셋)
                          │ 타이머 만료
                          ▼
                      PARSING ── parse fail ──▶ SOFT-ERROR (600ms 유예)
                          │                        │ 유예 내 재수신 → DEBOUNCING
                          │ parse ok               │ 유예 만료 → ERROR-OVERLAY 표시
                          ▼                        │   (last-good 렌더는 유지)
                     VALIDATING ── errors ──▶ ERROR-OVERLAY (즉시, 유예 없음)
                          │ ok(warning 허용)
                          ▼
                   LAYOUT → APPLY (RF 데이터 교체, 뷰포트 유지) → IDLE
```

- **디바운스 250ms**: 에이전트가 여러 Edit를 연달아 칠 때 중간 상태 렌더 방지.
- **SOFT-ERROR 유예 600ms**: 부분 쓰기로 인한 순간적 YAML 문법 에러가 오버레이로 깜빡이는 것을 방지. 문법 에러만 유예 대상 — 검증 에러(스키마/참조)는 "완성된 파일이 틀린 것"이므로 즉시 표시.
- **last-good 유지**: 파스/검증 실패 시 캔버스는 마지막 정상 `LayoutedDoc`을 계속 렌더. 절대 빈 화면으로 떨어지지 않는다.

### 2.4 에러 오버레이 UX

- 캔버스 위 하단 고정 배너(캔버스를 가리는 모달 ❌ — dim 처리한 last-good 위에 얹음).
- 내용: `arch.yaml:37:9  AF1002  edge references unknown node "auth_potal" — did you mean "auth_portal"?` — **CLI와 동일 포맷**(§3.3). 사람이 보는 문자열과 에이전트가 보는 문자열을 일치시켜 "화면 에러를 그대로 복사해 에이전트에게 던지는" 워크플로우를 지원.
- 다중 에러는 스크롤 리스트(최대 표시 20 + "n more"). 클릭 시 해당 노드가 캔버스에 존재하면 하이라이트.
- 다음 정상 파스에서 자동 소거. 배너에 last-good 시각 표시("2분 전 상태를 표시 중").

---

## 3. `archflow validate` — 에이전트 친화 검증 CLI

### 3.1 커맨드 설계

```
archflow validate <file...> [--format human|compact|json] [--strict] [--rule +AF1301,-AF1201]
archflow fmt <file...> [--check]        # 표준 포맷(들여쓰기2, 키 순서 정규화). 주석 보존
archflow layout <file> [--write]        # ELK 결과 좌표를 미리 계산 (--write 시 YAML에 병합, §5)
```

- 구현: Node 단일 바이너리(`npx archflow` / 저장소 devDependency). **`@archflow/core`의 `parseDoc→validateDoc`을 그대로 호출** — 앱과 판정이 다를 수 없음.
- 종료 코드: `0` 통과 / `1` 에러 존재 / `2` `--strict`에서 warning 존재 / `3` 파일 접근 실패. 에이전트 루프의 분기 기준.

### 3.2 에러 코드 체계

| 대역 | 분류 | 예 |
|---|---|---|
| AF0xx | 파일/YAML 문법 | AF001 YAML_SYNTAX, AF002 UNSUPPORTED_VERSION |
| AF10xx | 구조 에러(항상 error) | AF1001 DUPLICATE_ID, AF1002 UNKNOWN_REF, AF1003 UNKNOWN_KIND, AF1004 SELF_EDGE, AF1005 UNKNOWN_FIELD |
| AF11xx | 중첩/그래프 | AF1101 YAML_ALIAS_NODE, AF1102 EMPTY_CONTAINER |
| AF12xx | 레이아웃 warning | AF1201 POSITION_IGNORED_IN_AUTO, AF1202 EDGE_TO_ANCESTOR, AF1203 OVERLAP_IN_FREE |
| AF13xx | info/힌트 | AF1301 PARTIAL_PINNING |

코드는 **불변 계약**(문서·테스트·에이전트 프롬프트가 참조). 메시지 문구는 바꿔도 코드는 유지.

### 3.3 출력 포맷 — 루프 돌며 고치기 좋게

**`--format compact`** (에이전트 기본 권장): 1에러 = 1라인, `file:line:col code message — hint`

```
arch.yaml:37:9 AF1002 error: edge "/edges/3/from" references unknown node "auth_potal" — did you mean "auth_portal"?
arch.yaml:12:3 AF1001 error: duplicate id "nginx" (first defined at arch.yaml:8:3)
arch.yaml:52:5 AF1201 warning: position on "blog" ignored — parent "svcs" uses layout.mode=row
✖ 2 errors, 1 warning
```

**`--format json`**: `{"ok":false,"errors":[Diagnostic...],"summary":{...}}` — Diagnostic 스키마 §0.1 그대로. 파싱 규칙: stdout엔 JSON만, 로그는 stderr.

에이전트 친화 원칙:
1. **결정적 순서** — (file, line, col, code) 정렬. 같은 입력 = 같은 출력, diff 가능.
2. **한 번에 전부** — 첫 에러에서 멈추지 않는다(문법 에러 제외). 루프 횟수 최소화.
3. **path(JSON Pointer) 동봉** — 라인 번호가 어긋나도(에이전트가 방금 편집) 구조 위치로 재탐색 가능.
4. **hint는 실행 가능한 문장** — "잘못됨"이 아니라 "무엇으로 바꿔라". 미등록 kind면 유효 kind 목록을 hint에 나열.
5. 라인/컬럼 확보: `yaml`(eemeli) 패키지의 CST `range` + LineCounter. desugar된 DSL 문자열 내부 에러는 문자열 시작 컬럼 + DSL 파서의 로컬 오프셋으로 환산(§7).

---

## 4. 리포지토리 계약 문서 초안 (다이어그램 저장소의 `AGENTS.md` / `CLAUDE.md`에 삽입)

아래 블록을 그대로 제공한다. `archflow init` 이 이 문서를 저장소에 생성해 주는 것을 v1 범위에 포함(도구가 계약 문서를 배포하는 구조 — 문서 드리프트 방지).

````markdown
## archflow 다이어그램 편집 가이드 (에이전트 필독)

> [!warning] 이 자리에 있던 초안은 **정본으로 옮겼다** — [`AGENTS.md`](../../AGENTS.md)
> 초안은 구현과 여섯 군데가 어긋나 있었다(실측, 2026-08-06): 최상위 키가 `archflow: 1` 이 아니라
> **`version: 1`** · id 는 스네이크가 아니라 **`^[a-z][a-z0-9_-]{0,63}$`** · 엣지 단축 표기는
> **따옴표 필수**(`- "a -> b : kind"` — 없으면 YAML 이 `:` 를 매핑으로 읽고 `#tag` 가 주석으로
> 잘린다) · `kinds` 에 `preset` 필드는 없다 · 진단 코드는 `AF1005` 가 아니라 **`E102`/`W102`** ·
> CLI 플래그는 `--format compact` 가 아니라 **`--json` / `--strict`**.
>
> 다이어그램 저장소에 넣을 계약 문서는 `AGENTS.md` 를 그대로 복사해 쓴다. 그 파일은 코드에서
> 실측한 값만 담고, 진단 코드표는 `01-schema.md` §8.3 과 함께 관리한다.

---

## 5. 결정성 보장 — 같은 텍스트, 같은 그림

### 5.1 결정성 3원칙

| 원칙 | 규칙 | 근거 |
|---|---|---|
| **입력 순서 = 배치 순서** | ELK 입력 그래프의 노드/엣지 순서는 YAML 배열 순서 그대로. row/column/grid도 배열 순서 | ELK layered는 입력 순서에 의존하는 타이브레이크가 있음 — 순서를 고정하면 결정적 |
| **옵션 고정** | ELK 옵션 세트를 코드에 상수로 박고 버전 태깅: `elk.algorithm=layered`, `elk.direction=meta.direction`, `crossingMinimization.semiInteractive=true`, `nodePlacement.strategy=BRANDES_KOEPF`, `spacing.*` 고정값, `considerModelOrder.strategy=NODES_AND_EDGES` | 옵션 기본값이 elkjs 버전에 따라 바뀌는 리스크 차단 |
| **엔진 버전 고정** | `elkjs` 정확 버전 고정(`"elkjs": "0.x.y"` 캐럿 없이) + `LayoutedDoc.layoutFingerprint = hash(elk버전+옵션+스키마버전)` 기록 | 렌더 결과가 달라지면 지문으로 원인 판별 가능 |

랜덤 시드류 옵션(`randomSeed`)은 layered에서 미사용이지만 방어적으로 `1` 고정.

### 5.2 좌표 병합 규칙 — "UI가 박은 좌표" × "에이전트의 구조 수정"

핵심 시나리오: 사람이 UI로 예쁘게 배치(YAML에 `position` 영속화됨) → 에이전트가 노드 3개를 추가 → 리로드 시 기존 배치가 무너지면 안 된다.

**규칙 (우선순위 순):**

1. **`position` 있는 노드 = 핀 고정.** 어떤 자동 배치도 이 노드를 움직이지 않는다.
2. **row/column/grid 컨테이너의 자식** = 항상 컨테이너가 배치(position 무시, AF1201 warning). 새 자식은 배열 순서 자리에 자연 삽입 — **자동 레이아웃 컨테이너 안에서는 병합 문제가 아예 없다.** 에이전트 가이드가 layout 컨테이너를 권장하는 진짜 이유.
3. **free 스코프(최상위 캔버스, `mode: free` 컨테이너)에서 좌표 없는 노드**:
   - 스코프 내 전원이 무좌표 → 순수 ELK 1회 (완전 결정적).
   - 일부만 좌표 보유(부분 핀) → **ELK 반고정(semi-interactive) 모드**: 핀 노드에 `org.eclipse.elk.position` 힌트 + `crossingMinimization.semiInteractive=true`, `cycleBreaking.strategy=INTERACTIVE`, `layering.strategy=INTERACTIVE_LAYERING`(핀 좌표로 레이어 추정). 결과에서 **핀 노드 좌표는 ELK 출력이 아닌 원본 값으로 강제 덮어쓰기** — ELK가 힌트를 "존중"하는 수준이라 밀 수 있기 때문. 새 노드만 빈 자리에 앉는다.
   - 부분 핀에서 ELK가 새 노드를 핀 노드와 겹치게 놓으면 후처리(간단한 AABB 겹침 해소 — 가장 가까운 비겹침 위치로 방향성 밀어내기)로 마감.
4. **삭제된 노드의 좌표** = 노드 블록과 함께 사라짐(별도 좌표 저장소를 두지 않고 노드 인라인 `position` 만 쓰는 이유 — 고아 좌표가 생길 수 없다).

| 상황 | 동작 |
|---|---|
| 전원 무좌표 (에이전트 순수 저작) | ELK 전체 배치 — 텍스트만으로 완성된 그림 |
| 전원 핀 (사람이 다 배치) | ELK 미실행, 좌표 그대로 |
| 혼합 | 핀 고정 + 새 노드만 semi-interactive 배치 |
| 에이전트가 핀 노드의 children 구조 변경 | 컨테이너는 auto-size 라 bbox만 재계산, 앵커(position)는 유지 |

### 5.3 좌표 되쓰기 (UI → YAML) — 주석·포맷 보존

- UI에서 노드를 드래그하면 **CST 레벨 부분 편집**으로 `position` 키만 삽입/갱신한다. 직렬화 재생성(`dump`)이 아니라 CST 편집이어야 주석·키 순서·인용 스타일이 보존된다.
  - **diff 는 "한 줄" 이 아니다**(백로그 #81 이후 정정): 자동 배치 레벨에서 **처음** 드래그하면 형제들의 지금 자리도 함께 기록된다(bake). 안 그러면 좌표 하나가 ELK 입력을 바꿔 나머지가 통째로 재배치되기 때문이다(실측: 20px 드래그 → 형제 11개, 최대 902px). 실측 diff 는 **첫 드래그 4~5줄, 이후 1줄**이다. 배너가 몇 개를 고정했는지 알리고 `Mod+Z` 한 번에 전부 원복된다.
  - 텍스트 경로(에이전트 파일 편집·소스 패널)는 **절대 좌표를 쓰지 않는다** — 자동 배치 문서는 자동 배치로 남는다.
- **자동 되쓰기는 하지 않는다.** ELK가 계산한 좌표를 매 리로드마다 파일에 굽지 않음 — 순수 텍스트 워크플로우가 "좌표 없는 상태"로 유지되어야 에이전트 diff가 깨끗하다. 되쓰기는 사용자의 명시 행위(저장 버튼, 노드 "핀 고정" 액션, `archflow layout --write`)로만.
- 좌표 값은 정수 스냅(1px 격자) — float 꼬리로 인한 diff 노이즈 제거.

### 5.4 동시 편집 충돌

앱이 파일을 저장하려는 시점에 파일 mtime/해시가 앱이 마지막으로 읽은 것과 다르면(에이전트가 그 사이 수정) → 덮어쓰지 않고 "디스크가 변경됨: 다시 읽기 / 좌표만 병합" 다이얼로그. "좌표만 병합" = 디스크 최신본을 다시 파스한 CST에 `applyPositions` 재적용(구조는 디스크 우선, 좌표는 UI 우선 — 각자의 소유권과 일치).

---

## 6. Phase 2 — MCP 서버 설계 (설계만 선반영)

파일이 정본이므로 MCP 서버는 **파일을 편집하는 편의 계층**일 뿐이다 — 앱과의 실시간 소켓 불필요, 파일 감시(§2)가 자동으로 전파한다. stdio MCP 서버, `@archflow/core` 재사용.

### 6.1 도구 목록

| 도구 | 입력 | 출력 | 비고 |
|---|---|---|---|
| `diagram_read` | `{file, format: "yaml"\|"normalized"\|"outline"}` | 원문 / NormalDoc JSON / 트리 요약(토큰 절약용: id·label·중첩·엣지 수만) | outline이 기본 — 대형 다이어그램에서 에이전트 컨텍스트 절약 |
| `diagram_patch` | `{file, ops: PatchOp[]}` — `add_node{parent?, index?, node}`, `update_node{id, set}`, `remove_node{id, cascade?}`, `move_node{id, newParent, index}`, `add_edge{from,to,kind,...}`, `remove_edge{match}` | 적용 결과 + 새 검증 리포트 | 의미 단위 연산(JSON Patch ❌ — 라인 기반 편집보다 참조 무결성 보장 쉬움). 적용 전 validate, 에러면 **파일 미변경 + Diagnostic 반환** (트랜잭션) |
| `diagram_validate` | `{file}` | `Diagnostic[]` (§0.1 스키마) | CLI와 동일 코어 |
| `diagram_screenshot` | `{file, view?, format: "svg"\|"png"}` | 이미지 | 헤드리스 렌더(§6.2). 에이전트가 자기 편집 결과를 눈으로 확인하는 루프 완성 |

### 6.2 diagram_screenshot 구현 노선

- 앱 의존 방식(실행 중 앱에 로컬 브리지 포트) ❌ — 앱이 꺼져 있으면 도구가 죽는다.
- 채택: **standalone HTML export 경로 재사용** — core의 `layoutDoc` → 정적 SVG 문자열 생성기(export 기능과 공유) → SVG 그대로 반환, PNG는 `resvg-js`(네이티브, 무브라우저) 래스터라이즈. React Flow 없이 렌더되도록 export 렌더러는 core 산출물(LayoutedDoc)만 입력받는 순수 함수로 설계 — 이 결정이 export 기능과 MCP 스크린샷을 한 코드로 묶는다.

### 6.3 앱 측: 내장 프롬프트 패널 + diff 미리보기

- **프롬프트 패널**: LLM 호출 없음(키 없음 원칙 유지). "노드 추가", "이 그룹 뒤에 캐시 레이어 삽입" 등 템플릿에 현재 선택 노드 컨텍스트(id·구조 outline)를 채워 **클립보드로 복사** → 사용자가 자기 에이전트에 붙여넣기. 템플릿 하단에 §4 계약 요약 자동 포함.
- **diff 미리보기**: 파일 변경 감지 시 last-good NormalDoc과 새 NormalDoc의 **구조 diff**(추가/삭제/변경 노드·엣지 목록)를 배너에 요약 표시("+3 nodes, +2 edges — svcs 하위"), 새 요소는 캔버스에서 2초 하이라이트. 승인/거부 게이트는 두지 않는다(정본은 파일, git이 이미 안전망) — 표시만.

---

## 7. 엣지 DSL 단축 표기 (채택 권고)

### 7.1 문법

`edges:` 배열 원소로 **문자열이면 DSL, 맵이면 객체 표기** — YAML 타입으로 구분되어 모호성이 없다.

```
edge-dsl := ID ws? arrow ws? ID (":" ws? KIND)? ("#" TAG)* ("|" LABEL)?
arrow    := "->" | "<-" | "<->"
```

예: `svcs -> apigw: call #bedrock | LLM 호출`. `<-`는 from/to 스왑으로, `<->`는 `bidirectional: true`로 desugar. kind 생략 시 `defaults.edgeKind`(선언돼 있을 때만) — 없으면 AF1003.

### 7.2 트레이드오프와 판정

| 항목 | 장점 | 단점 | 완화 |
|---|---|---|---|
| 표현력 | 엣지 30개가 30줄 — 에이전트 생성·리뷰·diff 최적. "관계만 기계적으로 정의" 비전에 직결 | 부가 필드(waypoint, 스타일 오버라이드) 못 실음 | 필요해지면 그 엣지만 객체 표기로 — 혼용 허용 |
| 검증 | — | JSON Schema는 문자열 내부를 못 봄 | desugar를 validate **앞단**에 두고 desugar 산출물을 스키마+참조 검증. DSL 문법 에러는 전용 코드 AF010 + 문자열 시작 컬럼+로컬 오프셋으로 정확한 col 보고 |
| 도구 지원 | — | 에디터 YAML LSP 자동완성 불가 | 에이전트 저작에선 무의미(§4 계약이 문법 제공), 사람은 UI로 편집 |
| 파서 비용 | 정규식 1개 수준 | 제2문법 유지보수 | 문법을 `@archflow/schema`에 고정(확장 금지 원칙 — waypoint 등은 영원히 객체 표기) |

**판정: 채택.** 단, 노드 쪽 DSL(`a: [b, c]` 같은 중첩 축약)은 **비채택** — 노드는 필드가 많아 축약 이득이 작고 문법 복잡도만 커진다. DSL은 엣지 한정.

---

## 8. 테스트 전략 (레이어별)

| 대상 | 방법 |
|---|---|
| schema | 유효/무효 YAML 픽스처 표(케이스당 기대 에러 코드 목록) — §1.4 실수 전수 커버 |
| core.validate | 픽스처 → `Diagnostic[]` 스냅샷. 순서 결정성 포함 |
| core.layout | **결정성 골든 테스트**: 같은 입력 2회 실행 → `LayoutedDoc` 깊은 동등 + 좌표 스냅샷 파일 커밋(elkjs 업그레이드 시 diff로 영향 파악). 부분 핀 병합은 "핀 좌표 불변" 속성 테스트 |
| core.applyPositions | 주석·키순서 보존 라운드트립: 원문 → 좌표 주입 → 텍스트 diff가 position 라인만인지 검사 |
| cli | 프로세스 실행 e2e: exit code + `--format json` 스키마 검증 |
| app 감시 | `DocWatcher` 목으로 상태머신(§2.3) 전이 단위 테스트 — 부분쓰기 시뮬레이션(문법 깨진 텍스트 → 200ms 뒤 정상 텍스트 → 오버레이 미표시 확인) |

---

## 9. 구현 순서 제안 (병렬 트랙)

1. **T0 (직렬, 반나절 규모)**: `@archflow/schema` — JSON Schema + TS 타입 + Diagnostic/에러코드 표 + 엣지 DSL 문법 확정. 이 산출물이 머지되면 아래 전부 병렬.
2. **T1a**: core parse/desugar/validate (+픽스처 테스트) — CLI의 전제.
3. **T1b**: core layout(ELK 옵션 상수·병합 규칙·골든 테스트) — T1a와 파일 겹침 없음.
4. **T1c**: app 감시 파이프라인 + 에러 오버레이(코어는 목으로 선개발 가능).
5. **T2**: CLI(T1a 후), applyPositions/저장(T1a 후), RF 매핑 교체(T1b 후), `archflow init`+AGENTS.md 템플릿(T0 후 즉시 가능).
6. **T3 (Phase 2)**: MCP 서버, SVG export 렌더러(→ screenshot), 프롬프트 패널.

미해결로 남긴 결정 2건(구현 전 확인 필요): ① 아이콘 레지스트리의 키→파일 매핑을 스키마에 둘지 앱 설정에 둘지(권고: 앱 설정 + 문서엔 키만 — 문서 이식성), ② `views`의 노드 숨김/접기(collapse) 상태를 문서에 영속화할지 세션 상태로 둘지(권고: v1은 세션 상태, 문서화는 복잡도 관리 기능 설계와 함께 결정).
