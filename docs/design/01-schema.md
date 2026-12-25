# archflow YAML 스키마 상세 설계 (v1)

> 대상: archflow 정본(source of truth) 문서 포맷. 사람과 AI 에이전트가 텍스트로 저작하고, 앱이 렌더/편집 후 다시 텍스트로 저장(roundtrip)하는 것을 전제로 한다.
> 이 문서는 **구현 없이** 다른 에이전트가 그대로 구현 가능한 수준의 계약(contract)을 정의한다.

---

## 0. 설계 원칙

| # | 원칙 | 근거 |
|---|------|------|
| P1 | **YAML 정본, JSON 완전 호환** | 모든 구조는 JSON으로 표현 가능해야 함(앵커·주석은 편의 기능일 뿐, 필수 아님). 내부 검증은 JSON Schema |
| P2 | **좌표는 항상 선택** | 좌표 없는 노드는 ELK 자동배치. "AI가 관계만 정의해도 퀄리티 있는 다이어그램" 요구의 핵심 |
| P3 | **선언 최소주의** | 필수 필드는 `version`, `nodes[].id` 뿐. 나머지는 전부 기본값/추론. 최소 유효 문서 5줄 |
| P4 | **참조는 평면(flat) id** | 중첩과 무관하게 노드 id는 문서 전역 유일 → 엣지/뷰가 경로 없이 참조. 리팩터링(노드 이동) 시 엣지 수정 불필요 |
| P5 | **스타일은 이름으로, 예외는 인라인으로** | `variants`/`kinds`에 프리셋 정의 → 노드/엣지는 이름만 참조. 1회성 예외만 `style` 오버라이드 |
| P6 | **UI 편집 = 최소 침습 쓰기** | UI는 YAML CST(구문 트리)를 직접 수정. 주석·키 순서·포맷 보존. 드래그는 해당 노드의 `position`만 추가/갱신 |
| P7 | **에러는 에이전트가 자가 수정 가능한 형태로** | 코드 + YAML 경로 + line:col + 허용값 + did-you-mean. `--json` 출력 지원 |

파일 확장자 관례: `*.arch.yaml` (JSON 저작 시 `*.arch.json`). v1은 **단일 파일**만 지원, `$include`/다중 파일은 Phase 2 후보.

---

## 1. 최상위 문서 구조

```yaml
# yaml-language-server: $schema=https://…/archflow.schema.json   ← 에디터 자동완성용 관례
version: 1            # 포맷 버전 (필수)
meta: { … }           # 문서 메타데이터 (자유 확장)
defaults: { … }       # 노드/엣지/레이아웃 전역 기본값
kinds: { … }          # 엣지 종류 정의 (이름 → 색/대시/화살표)
variants: { … }       # 노드 스타일 프리셋 정의
icons: { … }          # 아이콘 레지스트리 설정
theme: { … }          # 캔버스 수준 토큰 (배경, 폰트, dim 강도)
nodes: [ … ]          # 재귀 박스 트리 (필수, 빈 배열 허용)
edges: [ … ]          # 노드 간 연결 (평면 리스트)
views: [ … ]          # 저장된 뷰 (필터/강조/collapse 상태)
```

### 1.1 최상위 필드 표

| 키 | 타입 | 필수 | 기본값 | 설명 |
|----|------|:---:|--------|------|
| `version` | integer ≥ 1 | ✅ | — | 문서 포맷 버전. §9 참조 |
| `meta` | object | | `{}` | `title`, `description`, `author`, `created`, `updated` 권장 키 + **자유 확장 허용**(additionalProperties: true인 유일한 상위 섹션) |
| `defaults` | `Defaults` | | §6.1 | 전역 기본값 |
| `kinds` | map\<string, `KindDef`\> | | 내장 `default` 1종 | 엣지 종류. 키가 kind 이름 |
| `variants` | map\<string, `VariantDef`\> | | 내장 4종(§6.2) | 노드 스타일 프리셋. 키가 variant 이름 |
| `icons` | `IconConfig` | | §6.3 | 아이콘 해석 규칙 |
| `theme` | `ThemeDef` | | §6.4 | 캔버스 토큰 |
| `nodes` | `Node[]` | ✅ | — | 최상위 노드들. 배열 순서 = 자동배치 시 순서 힌트 |
| `edges` | `(Edge \| EdgeString)[]` | | `[]` | 모든 엣지 (중첩 노드 간 엣지도 여기, 노드 내부에 두지 않음) |
| `views` | `View[]` | | `[]` | 저장 뷰. `id: all`(전체 뷰)은 예약 — 항상 암묵적으로 존재 |

> [!note] **결정: `nodes`는 map이 아닌 list**
> 대안(map: `nodes: {nginx: {...}}`)은 id 중복을 문법적으로 방지하지만, (1) row/grid 자동배치에서 **순서가 데이터**인데 map 순서 의존은 JSON 호환에서 취약, (2) React Flow·ELK 입력이 배열이라 매핑 단순, (3) 배열이 diff/머지에서 읽기 좋음. id 중복은 검증기(E202)가 잡는다.

---

## 2. 공통 스칼라/보조 타입

| 타입 | 정의 | 정규화 |
|------|------|--------|
| `Vec2` | `{x: number, y: number}` **또는** `[x, y]` 튜플 | 튜플 → 객체로 정규화. 단위 px, y축 아래 방향 |
| `SizeVal` | `"auto"` **또는** `{w: number, h: number}` **또는** `[w, h]` | 튜플 → 객체 |
| `Color` | CSS 색 문자열 (`"#2563eb"`, `"rgb(…)"`, named) | 그대로 |
| `Dash` | `"solid" \| "dashed" \| "dotted"` **또는** SVG dasharray 문자열 (`"6 5"`) | named → dasharray (`dashed`=`"6 5"`, `dotted`=`"2 4"`) |
| `Padding` | number **또는** `{top, right, bottom, left}` (부분 지정 가능) | number n → 4방향 n. 부분 지정 시 나머지는 `defaults.layout.padding`. 내부 계산은 `{t,r,b,l}` 로 접힌다(02-boxmodel content-box) — **다른 층이다** |
| `TagsVal` | string **또는** string[] | 스칼라 → 1원소 배열 |
| `IdRef` | 노드 id 참조 문자열 | 존재 검증(E201/E205) |

좌표계: **부모 좌상단 기준 상대좌표**(React Flow `parentId` 규약과 동일). 최상위 노드는 캔버스 좌표. `padding`은 자동배치에만 관여하고 free 모드 상대좌표의 원점을 바꾸지 않는다(원점 = 부모 박스 좌상단 고정 — 패딩 변경이 자식 좌표를 깨지 않게 함).

---

## 3. Node 스키마 — 재귀 박스 모델

노드는 단일 재귀 개념이다. `children`이 없으면 **리프**(아이콘+레이블 카드), 있으면 **컨테이너**(그룹/밴드/영역). 프로토타입의 `Comp`와 `Group`이 이 하나로 통합된다.

### 3.1 필드 표

| 필드 | 타입 | 필수 | 기본값 | 설명 |
|------|------|:---:|--------|------|
| `id` | string, `^[A-Za-z][A-Za-z0-9_-]{0,63}$` | ✅ | — | **문서 전역 유일**. 엣지/뷰가 참조. kebab-case 권장 |
| `label` | string | | `id` 값 | 표시 이름. 생략 시 id 그대로 |
| `sublabel` | string | | — | 보조 설명 (예: "리버스 프록시") |
| `variant` | string (variants 키) | | `defaults.node.variant` | 스타일 프리셋 이름. 미정의 variant 참조 시 E204 |
| `icon` | string | | 자동 해석 §6.3 | 아이콘 이름/경로. 생략 시 `id` 기반 자동 탐색 |
| `badges` | (string \| `{text, color?}`)[] | | `[]` | 카드/헤더 우측 작은 뱃지. **아직 렌더되지 않는다 — 쓰면 W309**(아래 note) |
| `endpoint` | string | | — | 하단 모노스페이스 표기 (예: `/auth/session`) |
| `tags` | `TagsVal` | | `[]` | 뷰 선택자용 태그 |
| `href` | string (uri) | | — | 클릭 시 열 링크 |
| `notes` | string (멀티라인 가능) | | — | 툴팁/문서화용. 캔버스에 직접 렌더 안 함 |
| `position` | `Vec2` | | **없음 → 자동배치** | 부모 상대 좌상단 좌표. 부모 layout이 row/column/grid면 **무시 + W303** |
| `size` | `SizeVal` | | `"auto"` | auto: 리프 = variant `defaultSize`(텍스트 측정 폴백), 컨테이너 = 자식 bbox + padding + 헤더 |
| `z` | integer | | 0 | free 모드 형제 간 겹침 순서 힌트 |
| `header` | `HeaderDef` | | §3.2 | 컨테이너 헤더. 리프에 지정 시 W304 |
| `layout` | `LayoutDef` | | `{mode: free}` | 자식 배치 방식. 리프에 지정 시 W304 |
| `children` | `Node[]` | | `[]` | 자식 노드 (재귀) |
| `collapsed` | boolean | | `false` | 문서 기본 접힘 상태. 뷰가 `collapse`/`expand`로 오버라이드 |
| `style` | `StyleOverride` | | `{}` | variant 위에 부분 오버라이드 (§6.2와 동일 키셋) |
| `meta` | object (자유) | | `{}` | 확장 슬롯. 검증기는 내용 무시 |

> [!note] 결정 (2026-07-31) — `badges` 는 **만들지도 지우지도 않고 경고한다** (백로그 #18)
> 이 필드는 스키마·타입·`KNOWN_KEYS`·`node.set` 필드 유니온에 모두 있어서 **깨끗하게 검증을 통과하는데 어디에서도 렌더되지 않았다** — `SceneNode` 에 필드가 없어 캔버스도 export 도 볼 수 없다. 사람이든 에이전트든(05-ai-bridge) 적어 넣으면 진단 0건으로 조용히 사라진다.
>
> **렌더 경로를 만들지 않은 근거**: 03-ux §1.5 가 이미 그 결정을 적어 뒀다 — *"badges 는 의도적으로 제외했다 … 렌더 경로가 생기면 그때 붙인다"*. 그리고 v1 범위를 정하는 문서 어디도 이것을 넣지 않았다 — 00-DESIGN §3 포함/제외 목록, R1~R40 결정, 09-verification 수용 기준에 한 줄도 없다. 02-boxmodel 은 기하를 **예약하지 않는다**(§8 의 헤더 높이는 `sublabel` 만 보고, 리프 auto 크기는 variant `defaultSize` 그대로다). 06-export 이 참조하는 `PlacedBadge` 는 리포·문서 어디에도 정의가 없고, 그 자리의 주석은 그 배열이 collapse `+N` 을 담기 위한 것이라고 말한다.
>
> `sublabel`(#40)과 대비된다. 그때는 근거가 네 갈래였다 — 스키마·§8 좌표계 설계·§8 헤더 줄 수·§1.5 인스펙터 계약. 그래서 "렌더러가 스펙 미준수" 라는 판정이 나왔다. 여기서는 근거가 **필드 표 한 줄**이고, 같은 문서(03-ux)가 그것을 스스로 철회했다.
>
> **스키마에서 지우지도 않은 근거**: 필드 제거는 §9 버전 처리가 필요한 파괴적 변경이고, 나중에 렌더 경로가 생기면 되돌려야 한다. 이 리포는 "적었지만 효과가 없다" 를 이미 경고로 알린다(W302 미사용 kind · W303 무시되는 position · W304 리프의 layout/header). `badges` 는 정확히 그 부류다.
>
> 같은 부류의 두 번째 필드가 `icons.inline` 이다(타입·스키마에만 있고 소비자 0). 그래서 W309 는 필드 하나가 아니라 **부류**를 가리킨다.

### 3.2 `HeaderDef` (컨테이너 전용)

| 필드 | 타입 | 필수 | 기본값 | 설명 |
|------|------|:---:|--------|------|
| `show` | boolean | | `true` | 헤더 스트립 표시 여부 |
| `place` | `"inside" \| "outside"` | | `"inside"` | 박스 안 상단 스트립 vs 박스 위 바깥 레이블(밴드 스타일) |
| `align` | `"start" \| "center" \| "end"` | | `"start"` | 가로 정렬 |

### 3.3 `LayoutDef`

| 필드 | 타입 | 필수 | 기본값 | 설명 |
|------|------|:---:|--------|------|
| `mode` | `"free" \| "row" \| "column" \| "grid"` | | `"free"` | 배치 모드 |
| `gap` | number 또는 `{x, y}` | | `defaults.layout.gap` (24) | 자식 간 간격 (row/column/grid) |
| `padding` | `Padding` | | `defaults.layout.padding` (16) | 내용 여백. 헤더 높이는 자동 추가 예약 |
| `align` | `"start" \| "center" \| "end" \| "stretch"` | | `"start"` | 교차축 정렬 — **row/column 전용**(grid 는 무시) |
| `justify` | `"start" \| "center" \| "end" \| "space-between"` | | `"start"` | 주축 분배 — `size`가 고정일 때만 의미(auto 는 남는 공간이 0). `row`/`column` 전용 — grid 는 `align` 과 마찬가지로 무시 |
| `cols` | integer ≥ 1 | grid면 ✅ | — | grid 열 수. JSON Schema `if/then`으로 강제(E101) |

**모드별 시맨틱**:

| 모드 | 배치 규칙 | position 취급 |
|------|-----------|---------------|
| `free` | 자식 절대배치. **position 없는 자식이 하나라도 있으면** 그 컨테이너의 직속 자식 서브그래프에 ELK layered 실행. position 있는 자식은 고정 노드(ELK interactive) 취급, 전부 고정이면 스킵 | 존중 |
| `row` / `column` | 배열 순서대로 주축 나열. 교차축은 `align` | 무시 + W303 |
| `grid` | 배열 순서대로 `cols`개씩 개행. 셀 크기 = 열별 최대 w × 행별 최대 h | 무시 + W303 |

ELK 서브그래프 투영 규칙: 서로 다른 직속 자식의 **자손들 사이 엣지**는 그 직속 자식 간 엣지로 투영해 랭크 계산에 사용한다. 방향 등 전역 옵션은 `defaults.layout` 참조(§6.1).

**collapsed 렌더 규칙**: 접힌 컨테이너는 리프 카드 형태로 축소(variant 스타일 유지, `+N` 자식 수 뱃지, 크기 = variant `defaultSize`). 자손 및 자손-내부 엣지는 숨김, 외부 엣지는 승격(§4.4).

> [!note] **결정: 포트(port)는 v1 제외** — floating 엣지(중심선-테두리 교점)가 기본. `ports` 필드명은 향후를 위해 예약(E102 메시지에서 "reserved for future use" 안내). 수동 제어가 필요하면 엣지의 `fromSide`/`toSide`(§4.1)로 해결.

---

## 4. Edge 스키마

### 4.1 필드 표 (객체 형식)

| 필드 | 타입 | 필수 | 기본값 | 설명 |
|------|------|:---:|--------|------|
| `id` | string | | 자동 `"{from}->{to}~{n}"` | 같은 (from,to) 쌍 다중 엣지 구분·에러 리포팅용. 명시 시 전역 유일 |
| `from` | `IdRef` | ✅ | — | 출발 노드. **리프/컨테이너 모두 허용** |
| `to` | `IdRef` | ✅ | — | 도착 노드. `from == to`는 E206 |
| `kind` | string (kinds 키) | | `defaults.edge.kind` (`"default"`) | 미정의 kind 참조 시 E203 |
| `tags` | `TagsVal` | | `[]` | 뷰 선택자용 |
| `label` | string | | — | 엣지 중앙 레이블 |
| `fromSide` / `toSide` | `"auto" \| "top" \| "right" \| "bottom" \| "left"` | | `"auto"` | 부착 변 힌트. auto = floating 교점 |
| `waypoints` | `Vec2[]` | | `[]` | 수동 경유점. **캔버스 절대좌표** (아래 note) |
| `routing` | `"orthogonal" \| "straight" \| "bezier"` | | kind의 `routing` | 엣지별 오버라이드 |
| `style` | `{color?, dash?, width?, arrowStart?, arrowEnd?}` | | `{}` | kind 위 부분 오버라이드 |
| `meta` | object (자유) | | `{}` | 확장 슬롯 |

> [!note] **waypoints 좌표계 — 절대좌표 선택 근거**: 부모 상대는 "어느 부모?"가 모호(양 끝이 다른 컨테이너 소속). 절대좌표는 자동배치 재실행 시 무효화될 수 있으나, waypoints는 "수동 좌표를 이미 확정한 다이어그램"에서 쓰는 마감 기능이므로 트레이드오프 수용. 자동배치가 waypoints 있는 엣지의 엔드포인트를 움직이면 W308 경고 + waypoints 무시.

### 4.2 문자열 단축 표기 (`EdgeString`)

`edges` 배열 원소는 객체 대신 문자열 1줄 허용:

```
"from -> to"                          # kind=default
"from -> to : kind"
"from -> to : kind #tag1 #tag2"
"from -> to : kind | 레이블 텍스트"
"from <-> to : kind"                  # 양방향 (arrowStart=arrow 정규화)
"from -- to"                          # 무방향 (arrowEnd=none 정규화)
```

문법(EBNF 근사): `edge = id ws arrow ws id [ws ":" ws kind] {ws "#" tag} [ws "|" ws label]`, `arrow = "->" | "<->" | "--"`. waypoints·style 등 고급 필드는 문자열로 표현 불가 → 객체 형식 사용. 파서는 문자열을 객체로 정규화하되, **파일에는 문자열 그대로 보존**(§10).

### 4.3 `KindDef` (kinds 맵의 값)

| 필드 | 타입 | 필수 | 기본값 | 설명 |
|------|------|:---:|--------|------|
| `label` | string | | kind 키 이름 | 범례/툴팁 표기 |
| `color` | `Color` | | `theme.edgeColor` (`#6b7280`) | 선 색 |
| `dash` | `Dash` | | `"solid"` | 대시 패턴 |
| `width` | number | | `1.5` | 선 굵기 px |
| `arrowStart` | `"none" \| "arrow" \| "triangle" \| "diamond" \| "vpn"` | | `"none"` | 시작 마커 |
| `arrowEnd` | 〃 | | `"arrow"` | 끝 마커 |
| `routing` | `"orthogonal" \| "straight" \| "bezier"` | | `defaults.edge.routing` | 기본 라우팅 |
| `animated` | boolean | | `false` | 흐르는 대시 애니메이션 |

내장 kind는 `default`(회색 실선 화살표) 하나. 프로토타입의 7종(proxy/auth/data/…)은 **문서가 정의하는 사용자 kind**가 된다(§11.2 예시 참조) — "kind 사용자 정의 가능" 요구 충족.

### 4.4 컨테이너 엔드포인트 규칙 (규범)

1. `from`/`to`는 임의 노드(리프·컨테이너) 허용. 컨테이너 엔드포인트는 박스 테두리에 floating 부착 — 프로토타입의 group-as-endpoint 패턴을 1급 시민화.
2. **승격(lift)**: 실제 엔드포인트가 비가시(조상 collapsed, 뷰 hide)면, 가장 가까운 **가시 조상**으로 시각적 엔드포인트를 승격.
3. **병합(dedupe)**: 승격 결과 `(가시from, 가시to, kind)`가 동일해진 엣지들은 1개로 렌더 + `×N` 뱃지. 원본 엣지들은 데이터로 유지(뷰 전환 시 복원).
4. 승격 후 `가시from == 가시to`(자기 루프)가 되면 그 엣지는 숨김.
5. 조상↔자손 간 엣지(예: 컨테이너 → 자기 자식)는 허용하되 W306 경고(대개 모델링 실수).

---

## 5. View 스키마

### 5.1 필드 표

| 필드 | 타입 | 필수 | 기본값 | 설명 |
|------|------|:---:|--------|------|
| `id` | string (id 패턴) | ✅ | — | 전역 유일. `all` 예약(암묵 전체 뷰) |
| `label` | string | | `id` | 툴바 버튼 표기 |
| `default` | boolean | | `false` | 문서 열 때 초기 뷰. true는 최대 1개(E208) |
| `match` | `Matcher` | | `{}` (전부 포커스) | 포커스 집합 선택자 |
| `others` | `"dim" \| "hide"` | | `"dim"` | 비포커스 요소 처리 |
| `focus` | `"normal" \| "highlight"` | | `"normal"` | 포커스 요소 강조(엣지 굵게 + 노드 링) 여부. **R19 의 정본 이름** |
| ~~`highlight`~~ | `boolean` | | — | **deprecated** — `focus: "highlight"` 를 쓴다. 읽기는 유지되지만 W305. 근거: 백로그 #83 |
| `dimOpacity` | number 0–1 | | `theme.dimOpacity` (0.15) | dim 강도 |
| `collapse` | `IdRef[]` | | `[]` | 이 뷰에서 접을 컨테이너 (리프 지정 시 W307) |
| `expand` | `IdRef[]` | | `[]` | 노드의 `collapsed: true` 기본값을 이 뷰에서 펼침 |
| `notes` | string | | — | 뷰 설명 |

### 5.2 `Matcher`

| 필드 | 타입 | 설명 |
|------|------|------|
| `kinds` | string[] | 엣지 kind 매칭 |
| `tags` | string[] | **노드·엣지 공통** tags 매칭 |
| `nodes` | string[] | 노드 id. `*` 와일드카드 글롭 허용 (`"svc-*"`) — 에이전트 저작 편의 |
| `variants` | string[] | 해당 variant의 노드 매칭 |
| `mode` | `"any" \| "all"` (기본 `any`) | 필드 간 결합. `any`=합집합(프로토타입 시맨틱), `all`=교집합 |

**포커스 집합 계산 (규범적 의사코드)**:

```
E_f = { e | e.kind ∈ kinds  또는  e.tags ∩ tags ≠ ∅ }            # mode=any 기준
N_sel = { n | n.id ∈ glob(nodes) 또는 n.tags ∩ tags ≠ ∅ 또는 n.variant ∈ variants }
E_f  ∪= { e | e.from ∈ N_sel 그리고 e.to ∈ N_sel }               # 선택 노드 사이 엣지도 포커스
N_f  = N_sel ∪ endpoints(E_f)
N_f  ∪= ancestors(N_f)                                            # 조상 컨테이너는 항상 가시 유지(dim 대상엔 포함 안 함)
```

`others: hide` 시: 비포커스 노드 숨김 → 컨테이너 숨김은 자손 전체 숨김 → 한쪽이라도 숨겨진 엣지는 §4.4 승격 규칙 적용 후에도 불가시면 숨김.

---

## 6. defaults / variants / icons / theme

### 6.1 `Defaults`

| 키 | 타입 | 기본값 | 설명 |
|----|------|--------|------|
| `node.variant` | string | `"default"` | 노드 기본 variant |
| `edge.kind` | string | `"default"` | 엣지 기본 kind |
| `edge.routing` | enum | `"orthogonal"` | 전역 기본 라우팅 |
| `layout.direction` | `"RIGHT" \| "DOWN" \| "LEFT" \| "UP"` | `"RIGHT"` | ELK 진행 방향 |
| `layout.nodeSpacing` | number | `64` | ELK 동일 랭크 간격 |
| `layout.layerSpacing` | number | `104` | ELK 랭크 간 간격 |
| `layout.gap` | number | `32` | row/column/grid 기본 gap |
| `layout.padding` | `Padding` | `24` | 컨테이너 기본 padding |

> [!note] 네 값은 2026-09-17 에 함께 올렸다 (이전: 48 / 80 / 24 / 16)
> 사용자 보고가 출발점이었다: *"컴포넌트들 간격이 너무 가깝고 답답하다."* 실측이 출처를 짚었다 —
> 리프 카드가 160×84 인데 컨테이너 안쪽 여백이 16 이라, 카드 높이의 5분의 1도 안 되는 여백 위에
> 카드가 벽에 눌린 것처럼 앉아 있었다.
>
> **비율이 곧 위계이므로 하나만 바꾸지 않는다.** `padding` 만 키우면 컨테이너가 자식 사이보다
> 헐거워져서 무엇이 한 덩어리인지가 흐려진다. 네 값은 `레이어 > 노드 > 자식 사이 > 안쪽 여백`
> 순서를 유지해야 하고, 그 순서와 값 자체는 `packages/core/src/defaults.test.ts` 가 잠근다.
>
> **`padding` 은 자식 좌표의 원점이다.** `contentOffset` 이 자식 `position` 을 padding 기준으로
> 잡으므로, 기본값을 바꾸면 좌표를 적어 둔 자식이 전부 같은 방향으로 8px 이동한다. 문서는 바뀌지
> 않고 렌더 위치만 바뀐다(P6 유지). 이전 배치를 그대로 유지하려면 문서에 `layout.padding: 16` 을
> 명시하면 된다.

### 6.2 `VariantDef` (variants 맵의 값) = `StyleOverride` 와 동일 키셋 + `extends`

| 필드 | 타입 | 기본값 | 설명 |
|------|------|--------|------|
| `extends` | string | — | 다른 variant 상속(단일). 순환 시 E210 |
| `fill` | `Color` | `"#ffffff"` | 배경 |
| `stroke` | `Color` | `"#94a3b8"` | 테두리 색 |
| `strokeWidth` | number | `1.5` | 테두리 굵기 |
| `strokeDash` | `Dash` | `"solid"` | 테두리 대시 (외부 시스템 = dashed 관례) |
| `radius` | number | `10` | 모서리 반경 |
| `textColor` / `subColor` | `Color` | theme 파생 | 레이블/서브레이블 색 |
| `headerFill` | `Color` | fill 파생 | 컨테이너 헤더 스트립 배경 |
| `opacity` | number 0–1 | `1` | 박스 전체 불투명도 (밴드 = 0.5 등) |
| `shadow` | boolean | `false` | 드롭섀도 |
| `icon` | string | — | variant 수준 기본 아이콘 |
| `defaultSize` | `{w, h}` | `{w: 140, h: 84}` | 리프 auto 크기 / collapsed 크기 |

**내장 variant 4종** (오버라이드 가능): `default`(리프 카드), `container`(연회색 배경, 헤더 inside), `band`(옅은 채움 opacity 0.35, 헤더 outside — 프로토타입 biband/band 계열), `external`(점선 테두리 — 외부 시스템).

### 6.3 `IconConfig`

| 필드 | 타입 | 기본값 | 설명 |
|------|------|--------|------|
| `base` | string | `"./icons"` | 문서 파일 기준 상대 베이스 디렉터리. **v1 미지원**(R7 — Phase 2, `showDirectoryPicker` 워크플로우와 함께) |
| `aliases` | map\<string, string\> | `{}` | 짧은 이름 → 팩 키 (예: `rds: aws/rds`) |
| `autoById` | boolean | `true` | icon 미지정 시 노드 id를 팩 키로 시도. **리프 전용** |

**해석 순서** (구현: `core.resolve`): ① `nodes[].icon` ② variant/style 의 `icon` ③ `autoById` 且 **리프**면 노드 id ④ 그래도 없으면 아이콘 없음. 이렇게 고른 원재료를 `aliases[원재료] ?? 원재료` 로 치환해 최종 팩 키를 얻는다. 팩에 없는 키면 아이콘 없이 렌더(W301).

> [!important] `icon: ""`(빈 문자열)은 **아이콘 억제**다 — 필드 삭제와 다르다
> ①의 `??` 는 빈 문자열을 통과시키므로, 빈 문자열만이 ②variant 아이콘과 ③id 자동추론을 **모두** 이긴다. 따라서 노드의 `icon` 필드는 세 가지 의미를 갖는다:
>
> | 문서 상태 | 의미 | 실효 결과 |
> |-----------|------|-----------|
> | 필드 없음 | 자동 — 우선순위에 맡김 | variant 아이콘 → id 추론 → 없음 |
> | `icon: ""` | **억제** | 항상 아이콘 없음 |
> | `icon: <키>` | 지정 | 별칭 치환 후 그 키 |
>
> 편집 UI(인스펙터)가 이 세 상태를 구분해 노출한다(03-ux §1.5). `??` 를 `||` 로 바꾸는 "정리" 는 억제 기능을 조용히 없앤다 — 그런 변경은 이 표를 함께 고쳐야 한다.

### 6.4 `ThemeDef`

| 필드 | 타입 | 기본값 |
|------|------|--------|
| `background` | `Color` | `"#f8fafc"` |
| `font` | string | 시스템 스택 |
| `fontSize` | number | `13` |
| `edgeColor` | `Color` | `"#6b7280"` |
| `dimOpacity` | number | `0.15` |
| `selectionColor` | `Color` | `"#3b82f6"` |

---

## 7. 사람/AI 저작 편의

### 7.1 최소 유효 문서

```yaml
version: 1
nodes:
  - {id: user}
  - {id: api}
edges:
  - user -> api
```

**5줄**. label=id, 아이콘 autoById, kind=default, 좌표 없음 → ELK 자동배치. 에이전트에게 주는 규칙은 사실상 하나 — *"노드에 id만, 엣지는 `a -> b : kind` 한 줄"*.

### 7.2 ID 규칙

- 패턴 `^[A-Za-z][A-Za-z0-9_-]{0,63}$` (E105). **kebab-case 소문자 권장** (아이콘 autoById와 파일명 일치 이점).
- 유일성 스코프: 노드 id — **문서 전역**(중첩 무관, E202). view id·명시 edge id — 각자 전역. kinds/variants/aliases — map 키라 문법적 보장.
- 예약어: view `all`, kind/variant `default`. 노드 id로는 사용 가능하나 비권장(W).
- 의미 규칙: id는 안정 식별자(엣지·뷰·git diff가 참조) — 이름 바꾸려면 `label`을 바꾸고 id는 유지하라는 관례를 스키마 설명(description)에 명기.

### 7.3 YAML 앵커/참조

앵커는 파스 단계에서 전개되므로 스키마와 무관하게 자유 사용 가능. 관례:

```yaml
x-anchors:            # 검증기가 무시하는 앵커 보관소 (x- 접두 키는 최상위에서 허용)
  hl: &hl {stroke: "#d97706", strokeWidth: 2.5}
nodes:
  - {id: a, style: *hl}
  - {id: b, style: *hl}
```

> [!warning] 앵커+UI 편집: alias로 공유된 값을 UI가 수정하면 의도치 않게 다른 노드도 바뀐다. v1 UI는 alias가 걸린 값을 편집하는 순간 **인라인 전개 + 편집 로그 경고**. 반복 스타일은 앵커보다 `variants` 정의가 정석(P5).

> [!note] 구현 현황 (2026-08-02) — **구현됨**, 그리고 선택지가 하나 늘었다 (백로그 #9 · [[0006-anchor-graph]] Phase 2)
> 위 문장이 오래 관례로만 남아 있었다. 그동안 실제 동작은 정반대였다 — io 가 앵커 **정의**를 치환하면
> 별칭 사이트까지 함께 바뀌는데 `core.applyOps` 는 한 노드만 바꿔서, **두 장부가 진단 0건으로 갈렸다**.
> 캔버스는 한 노드만 바뀐 것처럼 보이는데 파일에는 전부 바뀌어 있고, 그 파일을 다시 열면 캔버스가
> 말을 바꾼다.
>
> 이제 §7.3 대로 **인라인 전개가 기본**이다(`packages/io/src/anchorwrite.ts`). 전개는 정의 값의
> **소스 바이트를 복사**하므로 표기(`[10, 20]` vs `{x, y}`)가 보존되고, 앵커 토큰 `&hl` 은
> 별칭 0개인 채 **남는다**(유효한 YAML 이고, 지우는 것은 P6 최소 침습이 아니다).
>
> **관례에 없던 두 번째 선택지**를 더했다 — 인스펙터의 `공유 값 편집 범위` 세그먼트에서
> `[공유 N곳 전부]` 를 고르면 앵커를 **유지한 채** 참조하는 모든 자리를 함께 바꾼다. 앵커를 쓴
> 사람의 의도가 공유일 때 그것을 해체하지 않아도 되게 하는 것이라 §7.3 의 취지와 어긋나지 않는다.
> 다만 별칭이 `x-anchors`·`kinds`·`meta`·엣지처럼 **op 로 못 닿는 자리**에 있으면 그 칸은 비활성이다
> (일부만 바꾸면 나머지가 앵커를 따라와 다시 갈린다). 위 예시의 `x-anchors` 보관소 관례가 정확히
> 그 경우다 — 전개는 되고 전부 바꾸기는 안 된다.
>
> "편집 로그 경고" 는 **사후 배너**로 낸다(#54 가 만든 표면 재사용): 전개가 일어난 편집에만 뜨고,
> 인스펙터 밖 경로(캔버스 드래그·리사이즈·재부모화)에서도 뜬다 — 거기엔 고를 UI 가 없어 기본
> 정책이 조용히 공유를 끊기 때문이다.

### 7.4 주석 관례 (roundtrip 보존 대상)

```yaml
nodes:
  # ── AWS 운영망 ────────────────────────────  ← 섹션 배너
  - id: nginx          # 80/443 수신             ← 라인 끝 주석
    # TODO: ALB 전환 검토                         ← 노드 앞 블록 주석
```

매직 주석은 `# yaml-language-server: $schema=…` 하나만 인정(에디터 지원). 그 외 지시자성 주석은 도입하지 않음.

---

## 8. JSON Schema 검증 전략 + 에이전트 친화 에러

### 8.1 2단계 검증 파이프라인

```
YAML 텍스트
  → ① 파스: `yaml`(eemeli) Document — CST 보존, 각 값의 line:col 확보. 파스 실패 = E000
  → ② 구조 검증: JSON Schema draft 2020-12 + Ajv(strict, allErrors, verbose)
  → ③ 의미 검증: 코드 레벨 참조/일관성 검사 (아래 E2xx/W3xx)
  → ④ 정규화: 단축표기 전개(튜플→객체, EdgeString→객체, tags 스칼라→배열),
       defaults 주입, variant/kind resolve → NormalizedModel (렌더러·ELK의 유일한 입력 타입)
```

②의 Schema 파일은 `schema/archflow.schema.json` 하나, `$defs`에 `node`/`edge`/`view`/`kindDef`/`variantDef`/`vec2`/… 정의. **`additionalProperties: false`를 전 객체에 적용**하되 `meta`와 `^x-` patternProperties만 예외 — 오타 키를 즉시 잡는 것이 에이전트 자가수정의 절반이다. `oneOf`는 튜플 단축표기 등 최소한만 사용(Ajv oneOf 에러는 노이즈가 크므로, EdgeString 판별은 스키마 밖 프리패스에서 `typeof === "string"`으로 분기해 스키마에는 판별된 branch만 태운다).

### 8.2 에러 객체 포맷 (CLI `archflow validate [--json]` / 앱 패널 공용)

```json
{
  "code": "E201", "severity": "error",
  "path": "edges[3].to", "line": 42, "col": 9,
  "message": "알 수 없는 노드 id \"nginx2\"",
  "hint": "edges.from/to 는 nodes[].id 에 정의된 값이어야 합니다. 컨테이너 id 도 허용됩니다.",
  "suggestions": ["nginx"]
}
```

텍스트 렌더링(사람+에이전트 겸용):

```
E201  edges[3].to (line 42)  알 수 없는 노드 id "nginx2" — 비슷한 id: nginx
      ↳ edges.from/to 는 nodes[].id 에 정의된 값이어야 합니다.
```

**에이전트 친화 원칙**: ① 에러 1건 = 수정 액션 1개로 환원 가능 ② 경로는 YAML 경로 **와** line:col 병기(에이전트는 경로로, 사람은 라인으로 찾음) ③ enum/참조 위반엔 **허용값 전체 나열 + Levenshtein did-you-mean** ④ Ajv 원문을 그대로 노출하지 않고 코드별 한국어 템플릿으로 변환 ⑤ 50건 초과 시 절단 + `"…외 N건"` ⑥ exit code: 0=clean, 1=warning만, 2=error.

### 8.3 에러/경고 카탈로그

| 코드 | 조건 | 메시지 요지 |
|------|------|------------|
> [!note] 이 표는 **구현이 실제로 내는 코드**와 일치한다(2026-08-06 대조). 새 코드를 추가하면 여기와
> `packages/core/src/validate.ts` 를 함께 고친다 — 예전에는 넷이 빠지고 셋이 유령으로 남아 있었다.

| 코드 | 조건 | 메시지 요지 |
|------|------|------------|
| E000 | YAML 파스 실패 | 파서 원문 + line:col |
| E101 | 필수 필드 누락 (required) | "nodes[2]: 'id' 가 필요합니다" / "grid 레이아웃엔 'cols' 필수" |
| E102 | 알 수 없는 키 (additionalProperties) | 키 이름 + 해당 객체의 유효 키 목록 + did-you-mean (`sublable → sublabel`) |
| E103 | enum 위반 | 허용값 나열 |
| E104 | 타입 불일치 | 기대/실제 타입 |
| E105 | id 패턴 위반 | 패턴 + 예시 |
| E106 | **EdgeString 문법 오류** | 파서 사유 + `from -> to : kind #tag \| label` 형식 안내 |
| E201 | edge from/to 미존재 | did-you-mean |
| E202 | 노드 id 중복 | "최초 정의 위치 nodes[1] (line 12)" 병기 |
| E203 / E204 | 미정의 kind / variant 참조 | 정의된 목록 + "kinds: 에 추가하세요" 스니펫 |
| E205 | view의 nodes/kinds/variants 참조 미존재 | 글롭은 매치 0건 시 W로 강등 |
| E206 | `from == to` | — |
| E207 | **view id 가 `all`** | `all` 은 암묵 전체 뷰로 예약돼 있다 [R21] |
| E208 | `default: true` 뷰 2개 이상 | — |
| E210 | variant `extends` 순환 | 순환 경로 표시 |
| E211 | **조상↔자손 엣지** | 포함 관계에서는 라우팅이 정의되지 않는다 [R12] |
| W102 | **알 수 없는 키(경고 수준)** | 유효 키 목록 병기 — 스키마가 open 이라 의미 검증이 잡는다 (R8) |
| W302 | 정의됐지만 미사용 kind/variant | — |
| W303 | row/column/grid 자식의 position 무시 | — |
| W304 | 리프에 layout/header 지정 | — |
| W305 | deprecated 필드 사용 | 대체 필드 안내 (§9). 현재 사용처: `view.highlight` → `focus` (#83) |
| W310 | view match 글롭이 0건 | — (미존재 **이름**은 E205 오류, 글롭은 경고) |
| W307 | view.collapse 대상이 리프 | — |
| W308 | 자동배치가 waypoints 엣지의 엔드포인트를 놓는다 | "waypoints 무시됨" + 고치는 법 |
| W309 | **선언만 되어 있고 렌더·소비되지 않는 필드** 사용 (`badges`, `icons.inline`) | "값은 보존되지만 화면·export 에 나오지 않습니다" |

**아직 없는 코드**(설계에만 있고 발행하지 않는다): `E001`(version 범위 초과 — §9 마이그레이터가 없다) ·
`W301`(아이콘 해석 실패 — 해석기가 실패를 조용히 넘긴다) · `W306`(조상↔자손 엣지를 경고로 두려던
초안 — **`E211` 오류로 승격**했다, 라우팅이 정의되지 않아 그림이 나오지 않으므로).

---

## 9. 버전 관리 / 마이그레이션 정책

- `version`은 **정수 단일 카운터** (semver 대안 기각: 문서 포맷은 마이그레이터 체인 1개면 충분하고, minor를 문서에 적으면 오히려 호환성 판단이 복잡해짐). 현재 `1`.
- **범프 기준**: 필드 제거·의미 변경·필수화·기본값 변경 = 범프. **선택 필드 추가 = 범프 없음**(구버전 앱이 새 필드를 만나면 E102가 아니라 W로 다운그레이드하도록, 검증기는 "스키마에 없지만 알려진 미래 필드 목록"을 유지하지 않고 → 대신 *같은 version 내 추가 필드는 항상 옵션*이므로 새 앱만 이해하고 구 앱은 E102를 낸다. 이를 피하려면 추가도 배포 노트에 명시 — 내부 도구로 시작하므로 수용).
- **디프리케이션 사이클**: 같은 version 내에서 구 필드는 alias로 읽기 유지 + W305 경고 (예: 초기 프로토타입 이식 시 `tag:` 스칼라 → `tags:` 배열). 다음 version에서 제거.
- **마이그레이터**: `migrate_1_to_2(doc: YamlDocument): YamlDocument` 순차 체인. **CST(Document) 변환**으로 구현해 주석·키순서 보존 — 키 rename/이동만 수행, 값 재직렬화 금지. 각 마이그레이터는 before/after YAML 문자열 fixture 쌍으로 스냅샷 테스트.
- 실행 경로: `archflow migrate file.arch.yaml` CLI + 앱에서 구버전 파일 열면 "v1 → v2 변환" 배너(원본은 `.bak` 백업 후 덮어쓰기). 미래 버전 파일은 E001로 읽기 거부(부분 해석 렌더는 오해 유발 — 하지 않음).

---

## 10. UI 편집 ↔ 텍스트 라운드트립 보존 규칙

**구현 계약**: 앱은 문서를 JS 객체로 역직렬화→재직렬화하지 않는다. 손대지 않은 모든 노드의 주석·키 순서·따옴표 스타일·flow/block 스타일·앵커가 **바이트 단위로** 그대로 남아야 한다. 렌더용 `NormalizedModel`(§8.1 ④)과 편집용 소스 텍스트는 별개 레이어다.

> [!note] 구현 방식은 `setIn/deleteIn` 이 아니라 **range 기반 splice** 다
> `yaml`(eemeli/yaml) `Document` API 의 `setIn/deleteIn` 은 값을 바꿀 수 있지만 다시 문자열로 만들 때 `Document.toString()` 을 타야 하고, 그 과정에서 flow 스타일·정렬 공백이 재배치된다. 그래서 실제 구현(`packages/io/src/document.ts`)은 AST 노드가 제공하는 소스 offset(`node.range`)으로 **타깃 범위만 문자열 splice** 한다. 순수 왕복(`roundtrip`)은 CST 로 처리해 바이트 동일성을 보장한다.

### 10.1 UI 조작 → 문서 변경 매핑

| UI 조작 | 문서 변경 (그 외 무변경) |
|---------|------------------------|
| 노드 드래그 | 해당 노드에 `position` **추가 또는 갱신** + **흔들릴 형제 고정**(아래 bake 규칙). 정수 반올림. **새로 쓸 때는 flow 맵**(`{x: 120, y: 340}`), **갱신할 때는 적혀 있던 표기를 지킨다**(단축 표기 `[120, 340]` 이면 그대로 단축 표기) |
| 리사이즈 | `size` 추가/갱신 — 위와 같은 규칙(`{w, h}` / `[w, h]`) |
| 정렬 도구 (N개 정렬) | 대상 N개의 `position`만 일괄 갱신 |
| "자동배치 결과 고정(bake)" 버튼 | 명시적 실행 시 문서 **전체**의 좌표 없는 노드에 `position` 기록(§4.5, 미구현) |
| **위치 의도 제스처**(드래그·리사이즈·재부모화·생성·정렬·분산·간격·그룹·배치 변환·경유점) | 좌표를 쓰기 **전에** 그 레벨~루트의 좌표 없는 형제를 **지금 자리 그대로** 고정한다(bake) — 아래 규칙 |
| 노드 생성 | 대상 부모의 `children`(또는 최상위 `nodes`) 배열 끝에 block 스타일로 append. 키는 최소만(`id`, 필요 시 `label`/`variant`/`position`) |
| 노드 삭제 | 노드 항목 삭제 + 그 노드(및 자손)를 참조하는 엣지 삭제(확인 다이얼로그) + view 참조는 남기고 W205 표시 |
| 엣지 생성 | `edges`에 문자열 단축 표기로 append (`"a -> b : kind"`) — 사람이 쓴 스타일과 동일하게 |
| 문자열 엣지에 waypoint/label 등 편집 | **그 시점에만** 객체 형식으로 승격(문자열→맵 치환). 다른 문자열 엣지는 불변 |
| 객체 엣지에서 EdgeString 표현 불가 필드를 제거 | 승격의 **대칭 — 문자열 표기로 강등**. `waypoints`/`style` 등을 지워 `from/to/kind/tags/label` 만 남으면 규범 표기인 문자열로 되돌린다(무손실 왕복이 확인될 때만) |
| 캔버스에서 collapse 토글 | 문서에 **쓰지 않음**(세션 상태). "현재 뷰에 저장" 액션 시에만 해당 view의 `collapse`/`expand` 배열 갱신 |
| kind/variant 편집 패널 | `kinds`/`variants` 맵의 해당 키만 갱신 |

### 10.2 직렬화 세부 규칙

- **새 키 삽입 순서**: 기존 키 순서는 절대 재배열하지 않고, 새 키만 정준 순서표(`id → label → sublabel → variant → icon → … → position → size → layout → children`)상 가장 가까운 위치에 삽입 → diff 안정성.
- 숫자는 정수 반올림(소수 좌표 금지 — diff 노이즈 방지). 색상 등 문자열 스칼라는 원문 그대로.
- 저장은 atomic write(tmp 파일 + rename).
- **값 치환은 줄 종결자를 보존한다(불변식)**: 중첩 값(`layout`/`style`/`header`/`size`/`position`/`tags`)은 flow 한 줄로 기록되는데, 원본이 블록 스타일이면 그 값 노드의 소스 범위가 **끝 줄 종결자까지 포함**한다. 종결자 없이 갈아끼우면 다음 형제 키가 값 줄에 붙어 문서가 깨진다. 모든 값 치환은 원래 종결자를 되돌려 붙이는 단일 경로를 통과해야 한다(CRLF 보존 포함). 상세 배경: [[0001-yaml-source-patch-value-replacement]]
- **plain 스칼라는 파서 기준으로 인용한다**: 비인용으로 써도 다시 읽었을 때 같은 문자열인 값만 plain 으로 기록한다. `true`/`False`/`NULL` 처럼 YAML 이 bool·null 로 태그하는 토큰은 인용 필수(안 하면 재파싱 때 타입이 바뀌어 E104). 판정은 예약어 목록을 손으로 유지하는 대신 파서에 직접 질의한다. 기준 버전은 **YAML 1.2 core** — `%YAML 1.1` 지시자를 단 문서는 계약 밖이다(1.1 에서는 `{x, y}` 의 `y` 같은 **키까지** bool 이 되어 인용으로 보호할 수 없다).
  - **질의 앞에 정규식 관문을 두지 않는다**(백로그 #84): 구현이 파서 질의 **앞에** `/^[A-Za-z][A-Za-z0-9_-]*$/` 빠른 경로를 두고 있었고, 그것이 통과시키지 못한 값을 전부 인용으로 보냈다 — 실측: 픽스처가 인용 없이 적은 `label`/`sublabel`/`endpoint` **32개 중 25개**(`리버스 프록시` · `앱 서버 (EC2)` · `/auth/session` …)가 그 관문에서 인용된다. **한글 문서에서 라벨을 한 번 고칠 때마다 그 줄에 따옴표가 붙는** 것이 이 절이 금지하는 diff 소음이다.
  - **질의는 flow 자리로 한다**: plain 규칙은 자리마다 다르다(block 값에서는 `a, b`·`a [b]`·`a {b}` 가 유효한데 flow 컬렉션 안에서는 구분자라 깨진다). 같은 직렬화 결과가 `key: …` 뒤에도 가고 `{…}` 안에도 가므로 **더 엄격한 flow 로 묻는다** — 실측으로 flow 통과분은 block 도 전부 통과한다. 키 자리도 같은 판정을 쓴다.
  - 이 규칙은 **엣지 문자열에 적용되지 않는다**: R4 는 표기 취향이 아니라 `#tag` 소실 방지라 항상 인용이다(§4 EdgeString).
- **빈 시퀀스는 "키 없음" 이 아니다**: `children: []` / `nodes: []` 처럼 키는 있고 값이 빈 시퀀스인 상태에 항목을 추가할 때, 키를 새로 쓰면 같은 키가 두 번 생기고(`DUPLICATE_KEY`) 값 뒤에 이어붙이면 항목이 컬럼 0 에 놓인다. 빈 시퀀스에는 들여쓰기를 유도할 형제 항목이 없으므로 **값 자체를 치환**한다. 값이 아예 없는 키(`children:`)도 같다. 상세: [[0003-empty-sequence-insertion]]
- **유일 항목 제거는 빈 컬렉션을 남긴다**: 시퀀스의 마지막 항목을 라인 단위로 지우면 `edges:` 처럼 키가 값 없이 남아 array 가 아니게 된다(E104). 값 전체를 `[]` 로 치환해 빈 컬렉션을 유지한다 — 문서 모델(`applyOps`)이 빈 배열을 유지하는 것과 의미를 맞춘다.
- **패치는 자기 결과를 검증한다**: 각 op 적용 후 결과를 다시 읽어 **입력에 없던 YAML 오류가 생기면 실패**한다(`SourcePatchError`). 범위 기반 splice 는 표기에 따라 유효하지 않은 편집을 낼 수 있고, 그런 손상은 재파싱이 관대해서(예: `DUPLICATE_KEY` 는 경고 수준) 진단 없이 통과하기 쉽다 — 조용히 깨진 소스를 반환하지 않는다. 이미 깨진 문서의 편집은 기준선 비교로 계속 허용한다. 상세: [[0005-source-patch-corruption-guard]]
- **값 표기도 따른다**(§10.1 명확화, 백로그 #50): `vec2`·`size` 처럼 스키마가 표기를 둘 이상 허용하는 값은, **치환할 때 원문의 컬렉션 종류를 유지한다** — 시퀀스로 적혀 있으면 시퀀스로(`[300, 40]`), 맵이면 맵으로(`{x: 300, y: 40}`). 배열 안쪽에도 적용된다(`waypoints: [[100, 200], …]`). 근거는 이 절이 이미 두 번 내세우는 **diff 안정성**이다: 표기를 정규화하면 값만 바뀌어야 할 diff 에 구두점 변경이 섞이고, 그 변화는 undo 로 되돌아오지 않는다(값·부모는 되돌아온다). **새로 추가**하는 키에는 지킬 원문이 없으므로 flow 맵으로 쓴다.
  - **왜 "명확화" 인가**: §10.1 이 요구하는 것은 `flow 스타일` 이고, YAML 에서 flow 는 **인라인/블록 축**이다 — 단축 표기 `[120, 340]` 도 flow 다. 이 문서는 컬렉션 종류를 말할 때 `flow 맵`·`flow 시퀀스` 라고 따로 적으며(§10.1 엣지 승격 행, 이 절의 `컬렉션 스타일` 항목), 드래그 행에는 `flow 스타일` 만 적고 맵을 **예시로** 들었다. 즉 인라인 요구는 그대로 지키고, 예시가 남긴 모호함을 이 절의 diff 안정성 근거로 해소한 것이다. 이전 구현은 `{x: …, y: …}` 로 정규화했고 그 결과 §11.2 의 예시 문서(`nginx: position: [280, 20]`) 자신이 한 번의 드래그로 다시 써졌다.
- **block/flow 축도 따른다**(백로그 #51): 블록으로 적힌 중첩 값은 **블록으로 다시 쓴다** — 들여쓰기 폭은 그 문서가 쓰던 값 그대로고(4칸 문서는 4칸), 중첩 각 단의 block/flow 를 독립적으로 지킨다(`waypoints:` 블록 시퀀스 안의 `[100, 200]` 은 flow 로 남는다). §10.1 이 드래그 행에 적은 `flow 스타일` 은 **지킬 원문이 없는 새 키**에만 적용된다(위 항목과 같은 독법).
  - **이것은 표기 취향이 아니라 정보 손실이었다.** 옛 경로는 콜론 직후부터 값 끝까지를 갈아끼워 값을 키 줄로 끌어올렸고, 그 과정에서 콜론과 값 사이의 것을 함께 지웠다 — 실측: `position: # 손으로 맞춘 값`(줄끝 주석) · `position: &p`(앵커) · `position: !!map`(태그)이 전부 소멸했고 **재파싱 오류 0건**이라 위의 손상 가드가 침묵했다. 같은 줄에 적힌 flow 값은 제자리 치환이라 멀쩡했으므로, 손실은 **블록 값에서만 나는 비대칭**이었다. 블록을 블록으로 쓰면 키 줄을 아예 안 건드리므로 셋 다 산다.
  - **후순위 근거도 틀렸다**: "리포·픽스처에 블록 좌표가 없다" 는 맞지만, **우리 자신이 만든다** — 노드 생성은 위 §10.1 표대로 block 스타일로 append 하므로 새 노드의 `position` 이 블록이고, 그 노드를 한 번 끌면 접혔다. 라이터 둘이 같은 문서에서 반대 극성을 가졌다.
  - **못 지키는 것**: 블록 값 **안**의 주석·앵커(값을 재직렬화하는 한 불가능 — 지금까지도 사라졌다), 원문 **키 순서**(값이 준 순서로 나간다 — flow 도 원래 그랬다). 컬렉션 **종류**가 바뀌면(`size:` 블록 맵 → `auto`) 지킬 표기가 없어 flow 로 떨어진다.
- **강등은 "제거" 가 촉발한다**(§10.1 명확화, 백로그 #76): 위 표의 *"객체 엣지에서 EdgeString 표현 불가 필드를 **제거**"* 행은 **촉발 조건**이지 사후 상태가 아니다. `waypoints`·`style`·`fromSide` 처럼 문자열이 담을 수 없는 필드를 **지웠을 때만** 문자열 표기로 되돌린다. 맵으로 적힌 엣지의 `kind`·`label` 을 **바꾸는 것**은 표기를 건드리지 않는다.
  - **왜 명확화가 필요했나**: 구현이 무엇을 했는지 보지 않고 **사후 필드 집합**만 봐서, 손으로 맵 표기를 고른 엣지에서 `kind` 를 한 번 바꾸면 항목이 통째로 한 줄 문자열이 됐다(실측: `- {from: a, to: b, kind: auth, label: "세션"}` → `- "a -> b : data | 세션"`). 표 머리의 `(그 외 무변경)` 과 이 절의 diff 안정성 근거에 어긋나고, **undo 는 값·부모를 되돌리지만 표기는 되돌리지 않는다**(#74 와 같은 부류의 손실). 출하된 인스펙터의 `fromSide`·`toSide`·`routing`·`waypoint 모두 제거`가 이미 그 경로를 밟고 있었다.
  - 표현 **가능한** 필드(`label` 등)를 지운 것은 촉발 조건이 아니다 — 남은 집합이 문자열로 표현 가능해도 맵으로 남는다. 무손실 조건(항목 안 주석·앵커·태그 없음)은 그대로 함께 검사한다(#11).
- **위치 의도 제스처는 자기 전제를 고정한다**(§10.1 명확화, 백로그 #58·#81): 이 표의 *"자동배치 결과를 암묵 저장하지 않음"* 은 **텍스트 경로**의 규칙으로 좁힌다 — YAML 저작·에이전트 파일 편집·소스 패널은 좌표를 **절대** 쓰지 않는다(그래야 자동배치 문서가 자동배치로 남는다). 그러나 **캔버스에서 자리를 지정하는 제스처**는 다르다: free 컨테이너는 좌표 없는 자식만 ELK 에 넘기고 좌표 있는 형제를 장애물로 seed 하므로, 형제 하나에 좌표를 쓰면 **나머지가 통째로 재배치된다**(실측: 20px 드래그 → 형제 11개 흔들림, 최대 902px). 그래서 좌표를 쓰기 전에 그 레벨부터 루트까지 각 층의 좌표 없는 형제를 **지금 자리 그대로** 고정한다.
  - **왜 이것이 "암묵 저장" 이 아닌가**: 사용자가 "이 노드를 여기" 라고 지정한 순간 그 레벨은 이미 수동 배치로 전환됐다. draw.io·피그마가 하는 것과 같다 — 엔진은 시킬 때 한 번 계산해 좌표를 넘기고 물러난다. bake 자체는 **아무것도 움직이지 않고**(이동 0 · 진단 0 · 소스 왕복 0) 본 편집과 **한 배열**로 나가 undo 1회에 함께 되돌아간다(R35). 굳힌 개수는 배너가 말한다.
  - **범위**: 부모 한 층으로는 부족하다 — auto 크기가 위로 번져 조상 레벨의 ELK 입력을 바꾼다. `row`/`column`/`grid` 레벨은 건너뛴다(좌표를 무시하므로 죽은 필드만 남는다, W303). 재부모화는 **나간 부모와 들어간 부모 두 사슬**을 함께 굳힌다.
  - **못 굳히는 것**: 항목 전체가 별칭인 노드(`nodes: [*tpl]`)는 소스에 그 노드만의 자리가 없어 좌표를 쓸 수 없다. 소스맵은 #57 이후 그 노드를 찾지만(선택 동기화용, span 은 별칭 자리) `aliasedNodes` 로 따로 표시하고 스토어의 `writableNodes` 가 그것을 뺀다. 담으면 `applyOpsToSource` 가 던져 **제스처 전체가 취소**되므로 빼고 배너가 그 사실을 알린다 — 그 노드는 여전히 밀린다.
  - **대가**: 굳은 레벨은 `placeFree` 의 AABB 자동 회피를 잃는다. 부모가 커지면 형제를 덮을 수 있고 진단은 0건이다 — 겹침은 예보로 알린다(#64).
- **`view.upsert` 는 항목을 통째로 다시 쓰지 않는다**(백로그 #80): 기존 뷰가 있으면 **바뀐 필드만** 고친다. 값을 한 글자도 안 바꾼 upsert 는 **바이트를 건드리지 않는다**(실측: 이전에는 그것만으로 한 줄 flow 뷰가 6줄 블록으로 폭발했다 — 101줄 → 106줄). 항목 안의 줄끝 주석·flow 표기가 산다. 결과 문서는 통째 교체와 동일하다(`hashValue` 로 고정) — 원문에만 있는 키를 지우고 새 값에만 있는 키를 넣기 때문이다.
- **좌표 병합은 부모가 같은 노드에만 얹는다**(R32 `coords` 명확화, 백로그 #81-A): 충돌 해소의 *"좌표만 유지"* 는 로컬 `position` 을 디스크 문서에 재적용하는데, 좌표는 **부모 content-box 상대**라(§4.1) 부모가 달라지면 같은 숫자가 다른 자리를 뜻한다. 에이전트가 옮긴 노드에 옛 프레임 값을 얹으면 노드가 엉뚱한 곳으로 가는데 **진단이 0건**이다(재현: `zone-a` 기준 `{x:40,y:40}` 이 `zone-b` 안에서 재해석). 캔버스 재부모화(`planReparent`)는 같은 이유로 이미 좌표를 지우거나 다시 재므로, 병합만 그 판례를 우회하고 있었다. 부모가 바뀐 노드는 **디스크 배치를 따르고**(이 모드가 "디스크 구조 채택" 이다) 버린 개수를 배너가 알린다. auto 부모로 옮겨진 경우의 죽은 좌표(W303)도 함께 사라진다.
- **되돌리기는 op 이 아니라 편집 직전 바이트로 한다**(백로그 #74): 역연산 op 은 **값만** 담아 표기·인용·키 자리를 모른다. 실측한 손실 셋 — `position: [280, 20]` → `{x: 280, y: 20}`(컬렉션 표기) · `sublabel: 리버스 프록시` → `"리버스 프록시"`(plain → 인용) · `layout` 이 원래 자리가 아니라 위 정준 순서 자리로 재삽입. 셋 다 의미는 같고 진단 0건이라 **골든이 침묵한다**.
  - 그래서 스토어의 undo 는 **편집 직전 소스 텍스트**를 되돌린다(`source`·`reload` 히스토리 엔트리가 이미 쓰던 방식이다). P1(소스가 정본)에 더 맞는 복원이기도 하다 — doc 과 소스가 어긋난 상태가 생기더라도 텍스트에서 doc 을 다시 유도하는 쪽이 옳다.
  - 이 절의 규칙들(정준 순서·plain 인용·빈 시퀀스 채우기)은 **앞으로 가는 편집**에서 그대로 유효하다. 바뀐 것은 되돌리기의 복원 방식뿐이다.
  - 덤으로 **앵커도 되살아난다**: ADR 0006 의 인라인 전개가 별칭 자리를 리터럴로 굳히는데, 역연산으로는 `*alias` 표기를 되돌릴 수 없었다.
  - **못 지키는 것**: block/flow 스타일. 여러 줄로 적힌 값은 인라인으로 접힌다(`position:` + `  x: 280` → `position: {x: 300, y: 40}`). 지키려면 들여쓰기를 만들어 여러 줄을 써야 하고 값 치환이 콜론 뒤 같은 줄에 쓰는 구조를 바꿔야 한다 — 리포·문서·픽스처에 그렇게 적힌 좌표가 없어 남겼다(#51).
- **컬렉션 스타일을 따른다**: 항목 삽입·제거·치환은 대상 시퀀스가 block 인지 flow 인지에 맞춰 편집한다. flow 시퀀스에 블록 dash 항목을 붙이거나 flow 항목을 라인 단위로 지우면 문서가 깨진다. flow 맵 안에서는 블록 시퀀스를 값으로 쓸 수 없다(`BLOCK_IN_FLOW`). 사람이 고른 표기는 편집이 바꾸지 않는다. 상세: [[0004-removal-symmetry-and-flow-sequences]]
- **파일 감시 충돌**: mtime+content hash 감시. 외부 변경 & 앱 무변경 → 즉시 리로드(핫리로드). 외부 변경 & 앱 dirty → 배너로 "다시 읽기 / 내 변경으로 덮어쓰기" 선택(자동 머지 없음, v1 last-writer-wins). 에이전트 협업 워크플로우에서는 "앱은 좌표만, 에이전트는 구조만" 만지는 분업이 자연 충돌 회피가 됨을 문서화.

---

## 11. 작동 예시

### 11.1 (a) 최소 예시 — 좌표 없이 노드 8개 + 엣지

```yaml
# yaml-language-server: $schema=./schema/archflow.schema.json
version: 1
meta: {title: 웹 서비스 개요}

kinds:
  http:  {color: "#2563eb"}
  data:  {color: "#059669"}
  async: {color: "#d97706", dash: dashed}

nodes:
  - {id: user,   label: 사용자, variant: external}
  - {id: cdn,    label: CDN}
  - {id: lb,     label: Load Balancer}
  - {id: web,    label: Web App}
  - {id: api,    label: API Server}
  - {id: worker, label: Worker}
  - {id: db,     label: PostgreSQL}
  - {id: cache,  label: Redis}

edges:
  - user -> cdn  : http
  - cdn -> lb    : http
  - lb -> web    : http
  - web -> api   : http
  - api -> db    : data
  - api -> cache : data
  - api -> worker : async | 작업 큐
  - worker -> db : data
```

좌표·크기 전무 → 최상위 free 컨테이너(캔버스)에 ELK layered(direction RIGHT)가 user→…→db 랭크를 잡아 배치. 아이콘은 `./icons/user.svg` 등 autoById 탐색(없으면 W301, 텍스트 카드로 렌더). **28줄로 "관계만 기계적으로 정의한" 완성 다이어그램.**

### 11.2 (b) platform 운영망 발췌 — 컨테이너 중첩 + row 밴드 + 뷰

```yaml
version: 1
meta:
  title: AI 서비스 운영망 (예시)
  updated: 2026-07-24

defaults:
  layout: {direction: RIGHT}

kinds:                       # 프로토타입 7종 중 발췌 — 전부 사용자 정의
  proxy:  {label: 리버스 프록시, color: "#9aa3af"}
  auth:   {label: 세션 인증,     color: "#c0392b", dash: "6 5"}
  data:   {label: DB 연결,       color: "#2563eb"}
  call:   {label: LLM 호출,      color: "#7c3aed"}
  cicd:   {label: CI/CD,         color: "#059669"}
  access: {label: 사용자 접근,   color: "#0d9488"}

variants:
  ec2:     {extends: container, stroke: "#f59e0b", headerFill: "#fef3c7"}
  band:    {extends: band, fill: "#eef2ff"}
  service: {icon: docker}                       # variant 수준 기본 아이콘
  aws:     {stroke: "#ff9900"}

icons:
  aliases: {rds: aws/rds.svg, apigw: aws/apigw.svg, bedrock: aws/bedrock.svg}

nodes:
  # ── 외부 ──────────────────────────────
  - {id: user,   label: 사용자, variant: external, position: [40, 470]}
  - {id: vpn, label: VPN, sublabel: 접근 게이트웨이, variant: external, position: [210, 470]}

  # ── AWS 운영망 (최상위 영역 박스) ──────
  - id: cloud
    label: AWS 운영망
    variant: band
    header: {place: outside}
    children:                                  # free 모드(기본) — 컨테이너끼리 ELK 자동배치
      - id: app-server
        label: 앱 서버 (EC2)
        variant: ec2
        children:
          - {id: nginx, label: nginx, sublabel: 리버스 프록시, position: [280, 20]}
          - id: svcs                            # ← row 밴드: 순서만 관리, 좌표 없음
            label: 서비스 (SSO 세션 인증 연동)
            variant: band
            layout: {mode: row, gap: 20}
            tags: [svc]
            children:
              - {id: shop, label: shop, variant: service}
              - {id: blog,  variant: service}
              - {id: wiki,     variant: service}
              - {id: chat,       variant: service}
          - id: sso
            label: sso
            sublabel: 인증 IdP · 세션 검증
            endpoint: /auth/session
            variant: service
      - id: crm-server
        label: crm-1 (EC2)
        variant: ec2
        children:
          - {id: crm, label: crm, sublabel: CRM (FastAPI), variant: service}
      - {id: rds, label: PostgreSQL, sublabel: Amazon RDS, icon: rds, variant: aws}
      - id: llm-path
        label: Bedrock LLM 경로 (AWS 관리형)
        variant: band
        collapsed: false
        layout: {mode: column, gap: 28}         # 세로 자동 나열
        children:
          - {id: apigw,   label: API Gateway, sublabel: API Key · 할당량, variant: aws}
          - {id: lambda,  label: Lambda, sublabel: Private LLM GW, variant: aws}
          - {id: bedrock, label: Bedrock, sublabel: LLM, variant: aws}

edges:
  - user -> vpn       : access
  - vpn -> sso  : access
  - sso -> svcs    : access            # ← 컨테이너(row 밴드)가 엔드포인트
  - nginx -> svcs        : proxy
  - nginx -> sso   : proxy
  - nginx -> crm        : proxy
  - svcs -> sso    : auth
  - crm -> sso    : auth
  - svcs -> rds          : data
  - crm -> rds          : data
  - svcs -> apigw        : call #bedrock
  - crm -> apigw        : call #bedrock
  - apigw -> lambda      : call #bedrock
  - lambda -> bedrock    : call #bedrock

views:
  - {id: auth-view, label: 인증, match: {kinds: [auth]}, default: true}
  - id: bedrock-view
    label: Bedrock 경로
    match: {tags: [bedrock]}
    focus: highlight
    others: dim
  - id: overview
    label: 조감도
    match: {}                                  # 전부 포커스
    collapse: [llm-path, svcs]                 # 저장된 collapse 상태 — 엣지는 컨테이너로 승격·병합
```

시연 포인트: `nginx`만 수동 좌표(부모 상대), 나머지 자동배치 / `svcs` row 밴드는 배열 순서가 곧 배치 / 컨테이너 `svcs`가 엣지 엔드포인트 / `overview` 뷰에서 `llm-path` collapse 시 `svcs -> apigw`·`crm -> apigw` 등이 `llm-path` 박스로 승격되고 동일 (from,to,kind) 병합.

---

## 12. 구현 참고 (다른 에이전트와의 경계)

| 산출물 | 내용 | 소비자 |
|--------|------|--------|
| `schema/archflow.schema.json` | §1–6의 JSON Schema (draft 2020-12, `$defs`) | 검증기, 에디터($schema 주석) |
| `src/model/normalized.ts` | `NormalizedModel` TS 타입 — defaults 주입·단축표기 전개 완료 상태 | 렌더러, ELK 어댑터, 뷰 엔진 |
| `src/io/document.ts` | `yaml` Document 래퍼 — load/save/setIn 계약(§10) | UI 편집, 마이그레이터 |
| `src/validate/` | Ajv + 의미검사(E2xx/W3xx) + 에러 포매터(§8.2) | CLI `archflow validate`, 앱 패널 |
| `src/migrate/` | 버전 체인(§9), fixture 스냅샷 테스트 | CLI, 파일 오픈 경로 |

테스트 용이성: 정규화(YAML→NormalizedModel)와 라운드트립(조작→Document diff)은 모두 **문자열 in/out 스냅샷**으로 검증 가능 — 렌더러 없이 순수 함수 테스트. 검증 카탈로그(§8.3)는 코드별 최소 재현 YAML fixture 1개씩을 계약 테스트로 유지한다.
