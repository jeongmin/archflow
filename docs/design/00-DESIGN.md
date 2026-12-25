---
tags:
  - project/archflow
  - category/spec
  - category/architecture
  - feature/diagram-editor
created: 2026-07-24
updated: 2026-07-24
status: approved-for-implementation
type: design-master
summary: archflow(다이어그램 에디터) 설계 마스터 — 6개 영역 설계 문서의 인덱스 + 교차 비평 46건에 대한 구속력 있는 계약 통합 결정표(R1~R40) + v1 범위 확정 + 착수 순서
---

# archflow 설계 마스터 (CONTRACT)

> **문서 우선순위 규칙**: 이 문서의 결정표(R#)가 `01`~`06` 설계 문서와 충돌하면 **이 문서가 항상 이긴다.**
> 6개 설계 문서는 서로 다른 에이전트가 병렬 작성해 계약 충돌이 존재하며(§리뷰), 여기서 전부 해소했다.
> 구현 에이전트는 [01-schema](01-schema.md)부터 읽되, 시작 전 이 결정표를 반드시 숙지할 것.

## 0. 제품 한 줄

**"배치는 draw.io처럼, 관리는 코드처럼."**
YAML이 진실의 원천 → 로컬 웹앱(에디터)이 렌더/편집 → 사람은 UI로, AI 에이전트는 파일 편집으로 저작 → SVG/PNG/standalone HTML로 export.

### 확정된 제품 결정 (사용자 인터뷰)
| 축 | 결정 |
|----|------|
| AI 연동 | **파일 편집 워크플로우** (에이전트가 YAML 수정 → 앱 파일감시 리로드). MCP·내장 프롬프트는 Phase 2 |
| 소스 포맷 | **YAML 정본 + JSON 호환** (JSON Schema 검증, 주석 보존 roundtrip) |
| 실행 형태 | **로컬 웹앱** (정적 SPA + File System Access API). **v1 Chromium 전용** 선언 (R33) |
| v1 레이아웃 | free + 정렬도구 + row/column/grid + **ELK 전역 자동배치** |

## 1. 문서 지도

| 문서 | 내용 | 구현 시 소비자 |
|------|------|--------------|
| [01-schema.md](01-schema.md) | YAML 정본 스키마 전체 명세 (필드표·검증·roundtrip·예시 2종) | core, io, CLI |
| [02-boxmodel.md](02-boxmodel.md) | 재귀 박스 모델 공격 리뷰 → 최종 명세 + 불변식 I1~I13 | core, layout, react |
| [03-ux.md](03-ux.md) | 에디터 UX 전부 (패널·선택·정렬·복잡도 관리·단축키·목업 지시서) | studio |
| [04-architecture.md](04-architecture.md) | 모노레포 8패키지·공개 API·상태 3층·WP 분해·테스트 | 전체 |
| [05-ai-bridge.md](05-ai-bridge.md) | 파일감시·validate CLI·에이전트 계약(AGENTS.md)·결정성 | io, CLI, studio |
| [06-export.md](06-export.md) | Scene 렌더 파이프라인·SVG/PNG/standalone HTML·테마·아이콘 팩 | scene, export |
| 07·08-critique | 교차 비평 원문 (본 문서 결정표의 근거) | 참고 |
| [09-verification.md](09-verification.md) | **검증 계약** — L0~L5 게이트·패키지 DoD·E2E 12종·성능·**GOAL 인수 시나리오** | 전체 (완료 판정) |

## 2. 계약 통합 결정표 — R1~R40 (구속력)

> 근거: [07-critique-consistency](07-critique-consistency.md) 30건 + [08-critique-feasibility](08-critique-feasibility.md).
> 각 결정은 해당 설계 문서 서술을 **대체**한다.

### A. 파일 포맷 계약
| # | 항목 | 결정 |
|---|------|------|
| R1 | 확장자 | `*.arch.yaml` (JSON은 `*.arch.json`) |
| R2 | 버전 키 | 최상위 `version: 1` (ai 문서의 `archflow: 1` 폐기) |
| R3 | ID 패턴 | `^[a-z][a-z0-9_-]*$` (최대 64자, kebab-case 권장). 4개 문서 패턴 전부 이걸로 대체 |
| R4 | EdgeString DSL | **따옴표 필수** `- "a -> b : kind #tag"`. arrow는 `->` `<->` `--` (schema §4.2). 비인용 감지 시 전용 에러("`#tag`가 YAML 주석으로 소실됩니다"), `archflow fmt`가 자동 인용. 양방향 정규화 필드는 schema 기준(`arrowStart`) |
| R5 | 내장 kind | `default` kind 내장 → 엣지 `kind` 생략 가능 (최소 문서 5줄 원칙 유지). "kind 생략=에러"(ai) 폐기 |
| R6 | 필드명 | `sublabel`(`sub` 폐기), ELK 방향은 `defaults.layout.direction`(`meta.direction` 폐기) |
| R7 | 아이콘 해석 | **팩 레지스트리**(`aws/rds` 키, 앱 번들) + 문서 인라인(`icons.inline`)만 v1. 문서 상대경로 `base`는 FSAA 제약으로 **Phase 2**(showDirectoryPicker 워크플로우와 함께). schema §6.3 재정의 |
| R8 | 미지의 키 | 기본 **warning**(W102) + did-you-mean 거리 ≤2면 error 승격. `--strict`/CI에서 error. `additionalProperties:false` 전면 적용 폐기 (schema §9 자기모순 해소) |
| R9 | 버전 정책 | 선택 필드 추가 = 버전 범프 없음(구 앱은 W102로 통과). breaking 변경만 `version` 증가 + 마이그레이터 |

### B. 좌표계·박스 모델
| # | 항목 | 결정 |
|---|------|------|
| R10 | 자식 좌표 원점 | **부모 content-box** (헤더+패딩 제외 원점, boxmodel §8). schema §2의 border-box 서술 대체. 헤더 겹침의 구조적 해결 |
| R11 | auto 컨테이너 자식의 `position` | **경고(W303) + 무시** (에이전트 관용). boxmodel의 "스키마 금지" 완화 |
| R12 | 조상↔자손 엣지 | **error** (라우팅 교점이 포함 관계에서 미정의 — boxmodel I9 채택). W306/AF015/AF1202 전부 error로 통일 |
| R13 | 노드 `z` | 유지하되 **동일 depth 형제 간 타이브레이크 전용**. 전역 zIndex는 어댑터 공식이 소유 (boxmodel §5) |
| R14 | `header.place` enum | `inside \| outside` (schema). arch의 `top\|bottom\|overlay` 폐기 |
| R15 | collapsed 카드 | **160×84** + `+N` 뱃지 + 병합 엣지 `×n` 뱃지 (ux 값으로 통일) |
| R16 | fixed 컨테이너 overflow | **넘침 허용 + 경고(W3xx)**. 자동 clip 금지. 리사이즈 하한 = 자식 bbox |
| R17 | 좌표 반올림 | 문서 기록 시 **정수** (schema·ai). Scene/SVG 내부 계산은 소수 허용 |

### C. 뷰·상태 모델
| # | 항목 | 결정 |
|---|------|------|
| R18 | View 스키마 | **schema §5 정본** (`match`/`others`/`dimOpacity`/`expand`…). arch `include/mode`, boxmodel `filter`, ai 인라인 표기 폐기 |
| R19 | focus 용어 분리 | doc 뷰의 강조 필드 = **`focus: "normal" \| "highlight"`**(§5.1). **세션 N-hop 포커스 모드는 doc에 저장 안 함**(ux §5.3) — 이 규칙이 R19 의 실질이다. export에는 계산된 nodeIds를 `scope` 파라미터로 전달 |
| R20 | `collapsed` 저장 | ux 절충 확정: **문서 = 기본값**(`collapsed` 필드 유지), **세션 = 오버라이드**, "뷰에 저장" 명시 액션 시에만 doc의 view에 기록 |
| R21 | `id: all` | 예약 (암묵 전체 뷰). 문서에 정의 시 에러. ai 예시 수정 |
| R22 | dim/hide 우선순위 | 뷰의 `others` = 문서 기본값, 상단바 전역 토글 = **세션 오버라이드(비-dirty)** |

### D. 엣지 편집·인터랙션
| # | 항목 | 결정 |
|---|------|------|
| R23 | ~~**waypoints v1 제외**~~ → **v1 포함으로 번복** | 원 결정: UX(§8.3)·엔진 모두 Phase 2 강등, `waypoints` 는 예약 필드(파싱·보존만). **2026-07-25 번복** — 엔진(orthogonal/straight 경유 라우팅)·편집 UI(고스트 핸들·8px 스냅·12px 자동병합) 모두 구현됨. 근거·범위·미구현 잔여(W308 진단)는 [[0002-waypoint-editing-in-v1]] |
| R24 | 더블클릭 | **컨텍스트 진입** (ux). collapse 토글은 chevron 버튼/`Mod+.`/Alt+더블클릭 (boxmodel §5-3 수정) |
| R25 | Alt 키 재배정 | Alt+드래그 = **복제**(예약, 미구현), **`Mod` 홀드(드래그 중) = 스냅 해제 + reparent 억제**. 클립보드 복사 단축키는 `Mod+Alt+C` (Ctrl+Shift+C는 브라우저 예약 — 회피 규칙을 단축키 표에 추가) |
| R26 | Edge 계약 | arch `EdgeDef`를 schema §4.1로 정렬 (`fromSide/toSide/routing/style` 포함). EdgeId 자동 파생 = **`{from}->{to}~{n}`** |

### E. 아키텍처·IR·패키지
| # | 항목 | 결정 |
|---|------|------|
| R27 | IR 단일 계보 | **`ResolvedModel`(core) → `LayoutResult`(layout) → `Scene`(scene)** 3단. NormalizedModel/RenderFrame/NormalDoc/LayoutedDoc 명칭 폐기. Scene = 모든 스타일·텍스트 줄바꿈 확정된 렌더 입력, 에디터(RF)와 export가 **공용 소비** |
| R28 | 패키지 구조 | arch §1의 8패키지 정본 + **`@archflow/scene` 신설**(compile: ResolvedModel+LayoutResult+ViewState→Scene). export의 단일 트리, ai의 5패키지 폐기. WP 분해는 arch §6을 이 구조로 갱신해 사용 |
| R29 | routing 의존 | `@xyflow/system`의 `getSmoothStepPath` **의존 허용** (RF와 path 문자 단위 동일 — export D2 유지). arch 의존 표에 예외 추가 |
| R30 | standalone HTML | **Document JSON 임베드** (YAML 파서 미포함, export안) + 재추출용 YAML 원문을 `<script type="text/plain">`으로 병기. collapsed rect는 **export 시점 사전 계산해 동봉** → 뷰어에서 레이아웃 코드 제거 (번들 예산 준수) |
| R31 | 저장 모델 | **자동 저장 기본 off, `Mod+S` 명시 저장** (ux). arch의 500ms 자동 저장은 설정 게이트 뒤로. dragStop 시 커밋은 모델에만(디스크 아님) |
| R32 | 충돌 병합 | v1 = **택일**(디스크 버전/내 변경) + 3번째 버튼 **"좌표만 병합"**(디스크 구조 + UI 좌표 재적용). arch의 op 리베이스는 Phase 2. **리로드-undo 후에는 conflict 상태로 전이해 자동 저장 정지** (에이전트 변경 무경고 소실 방지) |
| R33 | 브라우저 지원 | **v1 Chromium 전용** 명시 + 비지원 브라우저 안내 화면. standalone viewer는 전 브라우저 |
| R34 | 진단 계약 | 단일 코드 카탈로그(schema §8.3 E/W 체계로 통합, AF□ 폐기). `path` = **JSON Pointer 배열**. CLI exit: **에러=1, strict 경고=2** |
| R35 | 히스토리 | `DocPatchOp`(inverse 포함, arch) 단일 표현. **`node.rename{id,newId}`(참조 일괄 rewrite + inverse), `node.wrap{ids,container}`, `node.unwrap{id}` op 추가** (UI 절반이 계약 밖이던 누락 보완). ux의 JSONPatch 서술 대체 |

### F. 레이아웃·성능·파일감시
| # | 항목 | 결정 |
|---|------|------|
| R36 | ELK 옵션 | **layout 패키지 코드 1곳의 상수 + `layoutFingerprint`**, 문서는 참조만. 부분 핀 = ai §5.2 정본(**ELK 결과를 원본 좌표로 강제 덮어쓰기 + AABB 밀어내기 후처리, 처리 순서 = 문서 순서**). "ELK interactive가 고정 보장" 서술 폐기 |
| R37 | 성능 경로 | ELK는 **좌표 없는 서브트리에만 스코프 실행**(전역 재배치 금지). compile은 **dirty-subtree 증분**(`compile(doc,view,{dirty?})`) — 드래그 중 갱신과 드롭 후가 **같은 함수** (export "매 프레임 전체 recompile <5ms" 폐기). dispatch 경로 재파스 생략(모델 채택 + 소스맵 증분), 재파스는 소스 타이핑/외부 리로드만. `onlyRenderVisibleElements`는 프로파일링 게이트 뒤 |
| R38 | ELK 예산 | 08-§4.1 인정: <120ms는 미실측. **WP0 스파이크로 500노드 실측 후 예산 재설정**. 300ms 초과 시 last-good 유지 + 스피너 UX |
| R39 | 파일 감시 | 폴링 **700ms**(설정 300–2000) + `FileSystemObserver` 피처 디텍트. 변경 판정 = **mtime+size, 10회마다 콘텐츠 해시**. 검증 에러 오버레이도 **300ms 유예**(에이전트 다단계 저장 깜빡임 방지). atomic write 서술은 "**`createWritable()`→write→`close()`** (Chromium 원자 교체)"로 교체 |
| R40 | 텍스트 측정 | layout 경로는 **폰트 메트릭 테이블 필수**(canvas measure는 진단용). 오차 계약 = **±max(1px, 0.5%)**. SVG export 기본 = **woff2 서브셋 임베드**(v1 승격), `none`은 "동일 폰트 설치 환경 전용" 옵션 |
| R41 | 클릭 우선순위 | **ux 채택** — 클릭 = *"현재 선택 컨텍스트의 직계 자식 중 최상단"*(§3.1). boxmodel §5-2 의 *"리프 > 가장 깊은 컨테이너의 헤더/테두리 > 캔버스"* 는 **컨텍스트 스택이 없다는 가정**에서 나온 규칙이라 supersede 된다(R24 가 더블클릭에서 같은 판단을 했다). 깊은 것을 직접 고르는 길은 `Alt+클릭`(R42)과 컨텍스트 진입(R24)이 맡는다 |
| R42 | `Alt+클릭` | **ux 채택** — *"컨텍스트 무시하고 커서 아래 가장 안쪽 리프"*(§3.1). boxmodel §5-4 의 *"겹친 후보 순환"* 은 supersede: 이 리포의 컨테이너는 겹치지 않고 **중첩**하므로 "겹친 후보" 의 정의가 성립하지 않는다(순환은 상태를 들고 있어야 하고, 그 상태를 되돌릴 표시가 화면에 없다) |
| R43 | `Esc` · 브레드크럼 자리 | **ux 채택** — `Esc` 는 §3.3 의 **5단계 우선순위 체인**이다(boxmodel §5-4 의 *"선택을 부모로 승격"* 은 §3.3 의 `Shift+Enter` 가 맡으므로 supersede). 브레드크럼은 **캔버스 좌상단 오버레이**(§1.4, 세그먼트 클릭 = 스코프 복귀)이고 boxmodel §5-4 의 인스펙터 위치는 supersede — 컨텍스트는 선택과 **독립**이라 선택 없는 상태에서도 보여야 하는데 인스펙터는 그때 비어 있다 |

> [!note] **R25 를 집행하며 두 조항을 다듬었다**(2026-08-11 · 스마트 가이드 구현)
> R25 는 원래 *"Ctrl(드래그 중) = 스냅 해제, reparent 억제 = 드롭 후보 하이라이트 + Esc"* 였다.
> 스마트 가이드를 넣으면서 그 배정을 집행했고, 두 곳을 고쳤다:
>
> 1. **`Ctrl` → `Mod`**: macOS 에서 `Ctrl`+클릭은 우클릭이라 드래그 시작이 컨텍스트 메뉴로 샌다.
>    이 리포의 단축키 표기는 전부 `Mod`(⌘/Ctrl)이고(P5) 드래그 중 `Mod` 는 비어 있다 — RF 의
>    `selectionKeyCode`·`multiSelectionKeyCode` 를 `null` 로 닫아 뒀고 캔버스 선택도 `Mod` 를 안 본다.
> 2. **reparent 억제를 같은 `Mod` 에 합쳤다**: "하이라이트 + Esc" 로는 *다른 컨테이너 위를 지나되
>    부모는 유지* 를 표현할 수 없다(이미 구현·테스트된 능력이다). 스냅 해제와 부모 고정은 둘 다
>    "자동 보정 끄기" 라 한 키에 묶는 편이 외울 규칙을 줄인다.
>
> **`Alt` 는 드래그에서 비워 복제(미구현)에 예약한다.** `Alt+클릭`(딥 셀렉트 §3.1)과
> `Alt+더블클릭`(collapse 토글 R24)은 **제스처가 달라** 그대로다 — 충돌은 드래그 한 자리뿐이었다.
>
> 03-ux §4.1 이 `Alt` 홀드를 스냅 해제로 적고 구현도 `Alt` 로 부모 고정을 하고 있었다. **규범(R25)이
> 이미 갈라 놓은 것을 두 곳이 각자 어긴 드리프트**였다(#83·#84 와 같은 모양).

> [!warning] **R19 의 이름 조항은 번복됐다**(2026-08-11 · 백로그 #83)
> 원래는 doc 필드를 `highlight` 로 정하고 세션 N-hop 포커스와 글자를 갈랐다. 그런데 01-schema
> §5.1·JSON Schema·출하 픽스처는 처음부터 `focus` 를 썼고 **읽는 쪽(`scene.compile`)만 `highlight`**
> 였다 — 그래서 픽스처가 약속한 강조가 무동작이었고 스키마가 두 이름을 다 허용해 진단조차 없었다.
> `focus` 로 통일하고 `highlight` 는 읽기만 유지한다(W305).
>
> **실질 규칙은 그대로다**: 세션 N-hop 포커스 모드는 여전히 doc 에 저장하지 않는다. `focus` 는
> `match`(R18 포커스 선택자)가 고른 집합의 **렌더 방식**일 뿐이라 두 개념이 섞이지 않는다.

> [!note] R41~R43 은 #61 착수 전 정찰이 찾은 **미판결 충돌**이다 (2026-08-05)
> 07-critique-consistency 의 30항목과 R 표 어디에도 이 셋의 판결이 없었다 — R24(더블클릭)·R25(Alt 키)가 인접 충돌만 정리해 두어 남은 것으로 보인다. 셋 다 boxmodel §5 의 *"탈출구"* 문단(§5-2·§5-4)에서 나오고, 그 문단은 **선택 컨텍스트가 없다는 전제**로 쓰였다. 컨텍스트가 생기면 그 전제가 사라지므로 ux 를 채택한다.
>
> 함께 확인된 것: boxmodel §5-2 가 설계한 **컨테이너 pointer-events 통과 모델은 출하되지 않았다**(실측 — 컨테이너 몸통이 `.af-container-frame` 으로 클릭을 흡수한다). 그래서 §5-2 를 supersede 하는 것은 문서만의 정리가 아니라 **이미 벌어진 일의 기록**이다.

### RF 어댑터 확정 (05-§5 관련)
- **`extent:'parent'`·`expandParent` 금지** — 자유 드래그 + 드롭 시점 reparent (boxmodel §1 채택, arch §0 표 수정)
- **`parentId` 미사용, 전 노드 절대좌표** — 지오메트리는 Scene이 소유, 부모 드래그 시 자식 추종은 어댑터가 서브트리 델타로 구현 (F1/F2 함정 소멸)
- 드래그 중 엣지 추종: `onNodeDrag` → 지오메트리 스토어 rect+조상 bbox+부속 엣지 증분 갱신 — R37의 dirty-subtree compile과 동일 함수
- 컨테이너 히트 모델(래퍼 pointer-events 조합)은 **WP0 스파이크** — 실패 시 폴백: 컨테이너=배경 SVG 레이어 + 헤더만 RF 노드

## 3. v1 범위 (비평 반영 확정)

**포함**: 재귀 박스(free/row/column/grid) · ELK 스코프 자동배치 · floating 직교 엣지 · kind/tag/뷰(dim/hide) · 세션 포커스(N-hop)·collapse · 정렬 도구 · YAML 왕복(주석 보존) · 파일감시 핫리로드 · validate CLI · SVG/PNG/standalone HTML export · 아이콘 팩(aws+simple-icons) · 커맨드 팔레트 · undo/redo · **waypoint 편집(R23 번복)** · **엣지 부착변/라우팅 인스펙터(R26)**
**제외(Phase 2)**: MCP 서버·내장 프롬프트 · 문서 상대 아이콘 경로(R7) · op 리베이스 병합(R32) · 다중 파일 `$include` · Tauri
**선언**: Chromium 전용(R33) · 단일 파일 문서 · 포트 없음(fromSide/toSide만)

## 4. 착수 순서 (구현 에이전트용)

1. **WP0 — 계약 실체화 + 스파이크 3건** (모든 WP의 전제):
   - `types.ts` + JSON Schema + 픽스처(minimal/platform AS-IS) — 본 결정표 반영
   - 스파이크 ① ELK 500노드 실측(R38) ② RF 컨테이너 히트 모델(위) ③ `FilePort` 추상화 + OPFS 테스트 하네스(FSAA는 Playwright 자동화 불가 — E2E는 OPFS/인메모리 fake 주입, FSAA는 수동 스모크)
2. WP1~8 병렬 (arch §6을 R28 구조로 갱신해 배정): core/io/layout/routing/scene/react/export/studio
3. 테스트 게이트: roundtrip property + **applyOps↔applyToSource 동치성 property**(fast-check, 9종 op — 누락 보완) + 레이아웃 골든 + Scene 패리티
4. **검증 → GOAL**: [09-verification.md](09-verification.md)의 L0~L5 게이트를 순서대로 통과 → `pnpm verify:goal` exit 0 → `IMPLEMENTATION_STATUS.md`에 `GOAL: ACHIEVED` 기록으로 종료. **이것이 구현 완료의 유일한 정의** — 사람 확인 없이 에이전트가 자가 판정한다 (실패/차단 시 §7 프로토콜)

## 5. 리스크 (열린 것)

> [!warning]
> - **ELK 성능 미실측** (R38) — 스파이크 결과에 따라 "리로드 <300ms" 예산 재협상 필요
> - **RF 컨테이너 히트 모델 미검증** — 폴백 설계는 있으나 스파이크 전까지 어댑터 WP 착수 불가
> - AWS 아이콘 CC-BY-ND(리컬러 금지) — 테마/다크모드에서 아이콘 원본 유지 필수, export 라이선스 고지 포함

## Related Documents

- [[01-schema]] · [[02-boxmodel]] · [[03-ux]] · [[04-architecture]] · [[05-ai-bridge]] · [[06-export]]
- [[07-critique-consistency]] · [[08-critique-feasibility]] — 본 결정표의 근거
- [[09-verification]] — 검증 계약과 GOAL 정의 (구현 완료 판정)
