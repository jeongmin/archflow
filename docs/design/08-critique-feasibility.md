# archflow 설계 리뷰 — 구현 불가능 / 누락 / 과소설계 판정

총평: 6개 문서 각각의 품질은 높지만, **서로 다른 에이전트가 쓴 6개 문서가 같은 제품의 계약을 4~5가지 버전으로 정의하고 있다.** 지금 상태로 병렬 구현에 들어가면 WP들이 서로 다른 스키마·타입·모듈 구조를 구현한다. 개별 결함보다 이 계약 분열이 최대 블로커다.

---

## 1. [치명] 문서 간 계약 충돌 — 구현 착수 불가

| # | 항목 | schema | boxmodel | arch | ai | export/ux |
|---|------|--------|----------|------|----|-----------|
| C1 | 버전 키 | `version: 1` | — | `version: 1` | **`archflow: 1`** | — |
| C2 | 확장자 | `*.arch.yaml` | — | **`*.af.yaml`** | `*.arch.yaml` | `*.af.yaml` |
| C3 | id 패턴 | `^[A-Za-z][A-Za-z0-9_-]{0,63}$` kebab 권장 | `^[a-z0-9][a-z0-9_-]*$` | `^[a-z][a-z0-9_-]*$` | **`^[a-z][a-z0-9_]*$` (하이픈 금지, snake)** | 샘플은 `auth_portal` snake |
| C4 | 자식 좌표 원점 | **부모 border-box 좌상단 (패딩 무관)** | **부모 content-box (헤더+패딩 제외)** | 미정의 | — | — |
| C5 | `collapsed` 저장 | doc 노드 필드 | **doc에서 제거, view/session만** | doc 필드 | 미결(§9) | ux: 세션+선택적 doc |
| C6 | 조상↔자손 엣지 | W306 경고 | **lint error 금지** | AF015 warning | AF1202 warning | — |
| C7 | `extent:'parent'` | — | **사용 금지 (§1 전체가 근거)** | **§0 "채택, 검증 완료"** | — | — |
| C8 | 좌표 반올림 | 정수 | — | **0.01 단위** | 정수 스냅 | SVG 소수 2자리 |
| C9 | 저장 모델 | — | I13 dragStop 커밋 | **dispatch마다 500ms 디바운스 자동 저장** | 명시 행위만 되쓰기 | **ux: 명시 Mod+S + dirty 충돌 플로우** |
| C10 | 히스토리 표현 | — | Command | DocPatchOp inverse | — | **ux: JSONPatch[]** |
| C11 | 충돌 병합 정책 | last-writer-wins 택일 | — | **op 리베이스 자동 재적용** | "좌표만 병합" 다이얼로그 | ux: 택일+diff 뷰 |
| C12 | View 스키마 | `match/others/focus/dimOpacity/expand` | `filter/collapsed/hidden/focus` | `include/mode/focus/collapse` | `tags/kinds` 평면 | — |
| C13 | 중간 표현(IR) | NormalizedModel | compile→절대 rect | **ResolvedModel+RenderFrame** | NormalDoc+LayoutedDoc | **Scene IR** |
| C14 | 패키지 구조 | — | 5단계 파이프라인 | **8패키지 모노레포+WP0~8** | **5패키지+T0~T3** | **단일 src 레이어+W1~W8** |
| C15 | header enum | `inside\|outside` | `inside\|border\|outside` | **`top\|bottom\|overlay`** | — | — |
| C16 | 문서 기능 커버리지 | defaults/theme/icons/meta 자유확장/badges 객체 | — | **ArchDoc에 전부 없음** — schema 문서를 표현 못 함 | defaults 없음, `meta.direction` | — |

**왜 치명적인가**: arch §6과 export §2와 ai §9는 각기 다른 작업 분해(WP/W/T)를 "병렬 구현 지시서"로 선언한다. 구현 에이전트가 6개 문서를 다 받으면 어느 types.ts가 정본인지 결정할 수 없고, C4(좌표 원점)·C5(collapsed)·C7(extent) 같은 항목은 **저장 파일의 의미 자체가 갈리는** 충돌이라 나중에 조정 불가능하다.

**수정안**: 구현 착수 전 "계약 통합 패스" 1회를 WP0 앞에 강제한다. ① schema 문서를 문서 포맷의 단일 SoT로 승격하고 C1~C6, C8, C15를 schema 기준으로 나머지 5문서에 패치(단, C4는 boxmodel의 content-box 안이 기술적으로 우월 — schema를 고쳐라. C5는 boxmodel 안(doc 제거) 채택, C7은 boxmodel 안 채택하고 arch §0 표를 수정). ② IR은 export의 Scene IR + arch의 ResolvedModel 2층으로 통합하고 나머지 명칭 폐기. ③ 패키지 구조는 arch §1을 정본으로, export의 레이어를 그 안에 매핑. ④ 통합 결과를 단일 `CONTRACT.md` + `types.ts` + JSON Schema로 산출 — 이것만이 구현 에이전트 입력.

---

## 2. [치명] 스펙 자체가 구현 불가능한 항목

### 2.1 엣지 문자열 DSL은 YAML에서 문자열이 아니다
- **문제**: `- user -> cdn : http`는 YAML에서 문자열이 아니라 **단일 키 맵** `{"user -> cdn": "http"}`으로 파싱된다(`: ` = 키 구분자). 더 나쁘게, `- svcs -> apigw : call #bedrock`의 `#bedrock`은 **YAML 주석으로 파서 단계에서 소실**된다 — 태그가 조용히 사라진다. schema §11 예시, ai §1.2 예시 전부 이 형태다.
- **왜**: schema §8.1의 판별 프리패스(`typeof === "string"`)와 §10의 "파일에는 문자열 그대로 보존" 규칙이 전제부터 붕괴한다. ai §7.1의 "YAML 타입으로 구분되어 모호성이 없다"는 자기 예시에서 거짓이다. kind 없는 `a -> b`만 문자열, kind 있으면 맵 — 타입이 섞인다.
- **수정안**: (a) DSL은 **따옴표 필수** `- "user -> cdn : http #tag"`로 재정의하고 `archflow fmt`가 비인용 형태를 자동 인용 정규화 + 비인용 감지 시 전용 에러(E10x "따옴표 필요 — #tag가 주석으로 해석됩니다"). (b) 또는 단일 키 맵 문법을 공식화하되, 그 경우 값 쪽 `#tag`도 주석 소실되므로 태그 문법을 `+tag`로 교체. (a) 권장 — 파서 판별이 진짜 `typeof string`이 된다. 예시 YAML 전량 수정.

### 2.2 "atomic write = tmp 파일 + rename"은 FSAA에 존재하지 않는다
- **문제**: schema §10.2가 지시한 tmp+rename은 File System Access API에 rename/move 원자 API가 없어(같은 디렉터리 `move()`는 디렉터리 핸들 필요, 비표준) 구현 불가.
- **왜**: FSAA의 `createWritable()`이 이미 내부적으로 스왑 파일에 쓰고 `close()`에서 원자 교체한다 — 별도 tmp가 불필요하고 불가능하다.
- **수정안**: 명세를 "`createWritable()` → write → `close()` (Chromium이 원자 교체 보장)"로 교체. 단, close 전 크래시 시 부분 쓰기 없음도 이 경로가 보장함을 명기.

### 2.3 문서 파일 상대 아이콘 경로(`base: "./icons"`)는 FSAA로 로드 불가
- **문제**: schema §6.3은 아이콘을 문서 파일 기준 상대 디렉터리에서 해석하지만, `showOpenFilePicker`는 **파일 핸들만** 준다 — 형제 디렉터리 `./icons/`에 접근할 권한도 경로 정보도 없다. autoById(`{base}/{id}.svg`) 탐색 전체가 정적 SPA에서 실행 불가.
- **왜**: arch/export는 앱 번들 아이콘 팩(`aws/rds` 레지스트리 키)을 전제해 schema와 정면 충돌하기도 한다.
- **수정안**: v1 = 앱 번들 팩 + 문서 내 인라인(`icons.inline`, export §7.5)만. 파일 상대 `base`는 `showDirectoryPicker`로 폴더를 여는 워크플로우(Phase 2)와 함께 도입. schema §6.3 해석 순서에서 ①·③·④의 파일 경로 분기를 제거하거나 "디렉터리 핸들 보유 시에만" 조건 명기.

### 2.4 Playwright E2E의 FSAA 시나리오는 자동화 불가
- **문제**: arch §5 E2E 1~4, 8("파일 열기→저장→재열기", "외부 프로세스 수정 감지")은 실제 FSAA 파일 피커를 거쳐야 하는데, **파일 피커를 자동 승인하는 Chromium 플래그·CDP 명령이 없다.** "launch flag + 임시 디렉토리"라는 언급은 존재하지 않는 기능이다.
- **왜**: 피커는 브라우저 크롬 레벨 UI라 페이지 스크립트/CDP 밖이다.
- **수정안**: 파일 계층을 `FilePort` 인터페이스(open/save/watch)로 추상화하고, E2E는 **OPFS(Origin Private File System) 구현체 또는 인메모리 fake를 주입**해 감시·충돌·리로드 로직을 검증한다(외부 수정은 테스트 훅으로 OPFS 파일을 직접 씀). 실제 FSAA 경로는 수동 스모크 체크리스트로 강등하고 E2E DoD에서 제외. arch §5 표의 "FSAA는 인메모리 fake" 문구(studio 단위테스트)와도 일관된다.

### 2.5 schema §9 버전 정책이 자기모순
- **문제**: "선택 필드 추가 = 범프 없음, 구버전 앱은 W로 다운그레이드하도록 … 목록을 유지하지 않고 → 구 앱은 E102를 낸다"는 문단이 결론 없이 양쪽을 다 말한다. `additionalProperties: false`(§8.1)와 "추가 필드는 항상 옵션" 정책은 양립 불가.
- **수정안**: 단일 규칙로 재서술 — "미지의 키는 기본 **warning**(W102), `--strict`/CI에서만 error. 오타 탐지는 did-you-mean 거리 ≤2일 때 error로 승격." 이러면 전방 호환과 오타 방어를 둘 다 얻는다.

---

## 3. 빠진 핵심 기능 (요구 4축 대비)

### 3.1 UI 편집 → 문서 변경 매핑의 절반이 누락 [사람 UI 편집]
- **문제**: schema §10.1 표는 드래그/리사이즈/생성/삭제/엣지/collapse만 다룬다. ux가 요구하는 **인스펙터 필드 편집(label·variant·tags·badges), id rename(+엣지·뷰 참조 일괄 갱신, ux §1.5), 그룹 묶기/해제(Mod+G — N자식 reparent+좌표 re-base), free↔row 변환(position 일괄 삭제/실체화), 아웃라인 드래그 재부모화**의 doc-쓰기 규칙이 없다. 특히 id rename은 arch `DocPatchOp`에 대응 op가 없다(node.set은 단일 필드, 참조 전파 없음).
- **왜**: 이것들이 없으면 UI 절반이 "커맨드로 표현 불가"라 undo/roundtrip 계약 밖에서 임의 구현된다.
- **수정안**: `DocPatchOp`에 `node.rename {id, newId}`(참조 rewrite 포함, inverse 자동)과 `node.wrap {ids, container}` / `node.unwrap {id}` 복합 op 추가. schema §10.1 표를 ux §1.5·§4.2·§4.3의 전 조작으로 확장 — 각 행에 "AST 변경 범위"까지.

### 3.2 waypoint: UX는 풀 기능, 엔진은 미구현 [사람 UI 편집]
- **문제**: ux §8.3은 고스트 핸들·직교 제약·자동 병합까지 설계했는데, arch EdgeDef는 "route.waypoints — **v1: 저장·통과만, 계산 미지원**"이고 `routeOne(edge, source, target)` 시그니처에 waypoints 인자가 없다.
- **수정안**: 양자택일을 명시 — (a) waypoint를 v1에서 UX째로 Phase 2로 강등(권장 — schema도 "마감 기능"이라 인정), (b) v1 포함이면 `routeOne`에 `waypoints?: Point[]` 추가 + "끝 세그먼트만 추종" 규칙을 routing 골든 테스트 케이스로 명세.

### 3.3 브라우저 지원 정책 부재
- **문제**: FSAA·OffscreenCanvas·ClipboardItem 전제인데 Firefox/Safari 폴백이나 "Chromium 전용" 선언이 어느 문서에도 없다.
- **수정안**: v1 = "Chromium 전용" 명시(내부 도구로 시작하므로 수용 가능) + 비지원 브라우저 감지 시 안내 화면. 최소 폴백(`<input type=file>` 열기 + 다운로드 저장, 감시 불가)은 viewer(standalone HTML)에는 이미 불필요하므로 studio만 해당.

### 3.4 고정 크기 컨테이너의 overflow 정책 미정의
- **문제**: boxmodel `sizeMode: fixed`에서 자식 bbox가 고정 크기를 넘으면 clip인지, 넘침 허용인지, 리사이즈 하한인지 미정 — 렌더러·export 모두 구현 시 임의 판단.
- **수정안**: "넘침 허용 + lint 경고(W3xx)"로 통일(자동 clip은 export에서 정보 손실). 리사이즈 핸들 하한 = 자식 bbox.

### 3.5 외부 리로드 undo → 저장 시 에이전트 변경 무경고 소실
- **문제**: ux §2.3은 "리로드 = 히스토리 1건, undo 가능"인데, undo 후 앱 상태는 디스크보다 과거다. 이때 arch의 500ms 자동 저장(C9)이 돌면 **에이전트가 방금 쓴 내용을 조용히 덮어쓴다.**
- **수정안**: 리로드-undo 시 syncStore를 강제 dirty-conflict 상태로 전이시켜 다음 저장에 경고 모달을 태운다(ux §2.3 배너 재사용). 자동 저장은 conflict 상태에서 정지.

---

## 4. 성능 함정

### 4.1 ELK 예산 <120ms(500노드/800엣지)는 근거 없는 낙관
- **문제**: 계층 그래프(hierarchical) + `considerModelOrder` + crossing minimization의 500노드 ELK layered는 수백 ms~수 초가 흔하다. 워커 왕복·직렬화 포함 120ms는 실측 없는 숫자다.
- **왜**: 이 예산이 깨지면 "파일 리로드 <300ms" 전체가 연쇄로 깨지고, 에이전트 협업의 핵심 체감(수정→즉시 반영)이 죽는다.
- **수정안**: ① WP0에서 500노드 픽스처로 elkjs 스파이크 실측 후 예산 재설정. ② 완화 장치를 계약화: 좌표 bake 후엔 `computeLayoutSync` 경로(이미 있음)를 기본으로, ELK는 "좌표 없는 서브트리"에만 스코프 실행(전역 재배치 금지 — schema §3.3의 컨테이너 단위 실행 규칙을 layout 패키지 계약으로 승격). ③ 300ms 초과 시 스피너+last-good 유지 UX를 명세.

### 4.2 드래그 프레임 전략이 두 문서에서 정반대
- **문제**: export §1.3은 "드래그 중 **매 프레임 전체 recompile**, 500노드 <5ms 목표", arch §7은 "증분 라우팅 캐시로 엣지 3~5개만 재계산". 전체 recompile은 텍스트 배치(measure 호출 수천 회)를 포함해 5ms가 불가능하다.
- **수정안**: 증분 경로로 단일화 — compile을 dirty-subtree 재계산으로 명세(이동 노드의 조상 체인 bbox + 부속 엣지만). export 문서의 "<5ms 전체 recompile" 문구 삭제. sizing이 post-order 순수 함수(boxmodel I4)라 서브트리 메모이제이션이 자연스럽게 성립한다 — 이를 `compile(doc, view, {dirty?: NodeId[]})` 시그니처로 계약화.

### 4.3 dispatch마다 전체 텍스트 재파스 파이프라인
- **문제**: arch §3.2는 op 적용 후 `sourceStore.commit(text)` → docStore가 **전체 parse→validate→resolve**를 재실행한다. 좌표 1개 갱신에도 O(문서 전체) — 300ms 예산을 드래그 확정마다 소모.
- **수정안**: dispatch 경로에서는 `applyOps` 결과 모델을 그대로 채택하고(이미 계산됨) 재파스는 생략, 소스맵만 `applyToSource` 결과에서 증분 갱신. 재파스는 (a) 소스 패널 직접 타이핑, (b) 외부 리로드, (c) N회마다 정합성 검증(개발 빌드)에만. 이러면 §7.4의 이중 구현 동치성 테스트가 더욱 필수가 된다.

### 4.4 `onlyRenderVisibleElements`는 대형 씬에서 역효과 가능
- **문제**: RF의 이 옵션은 팬/줌마다 가시성 재계산 + 노드 마운트/언마운트를 유발해 500노드+복잡 커스텀 노드에서 오히려 프레임 드랍·마운트 스래싱을 일으키는 사례가 알려져 있다.
- **수정안**: 무조건 활성이 아니라 WP8 프로파일링 게이트 뒤에 두고, 대안(노드 내부 콘텐츠의 줌 레벨별 간략화 렌더 — LOD)을 함께 후보로 명시.

---

## 5. React Flow 제약

### 5.1 arch 문서가 boxmodel이 금지한 `extent:'parent'`를 채택 (C7 재강조)
- **문제**: boxmodel §1이 4개 공격 시나리오로 논파한 방식을 arch §0이 "프로토타입 검증 완료"로 채택. 프로토타입은 그룹이 `selectable:false`인 반쪽 검증이었다.
- **수정안**: arch §0 표를 boxmodel 결론(자유 드래그 + 드롭 시점 reparent, extent/expandParent 금지)으로 교체. `@archflow/react`의 rf-adapter DoD에 boxmodel F1~F8 표를 그대로 편입.

### 5.2 "컨테이너 몸통 pointer-events:none"은 RF 노드 래퍼 구조와 충돌
- **문제**: boxmodel §5는 content 영역 클릭 통과를 요구하지만, RF는 노드마다 `.react-flow__node` 래퍼 div가 이벤트(선택·드래그 시작)를 소유한다. 내부 div에 `pointer-events:none`을 줘도 래퍼가 히트되면 컨테이너가 선택되고, 래퍼 전체에 none을 주면 헤더 클릭·`dragHandle`까지 죽는다.
- **왜**: "래퍼 none + 헤더/보더 자식만 auto" 조합이 RF의 선택 로직(래퍼 mousedown)과 함께 동작하는지는 RF 버전 의존적이며 검증된 바 없다.
- **수정안**: WP0에 **스파이크 태스크**로 명시: (a) 래퍼 `pointer-events:none` + 헤더 `auto` + `dragHandle:'.grp-header'` 조합 검증, (b) 실패 시 폴백 — 컨테이너를 RF 노드가 아닌 **배경 SVG 레이어**(비인터랙티브)로 그리고 헤더만 얇은 RF 노드로 두는 방식. 결과를 rf-adapter 계약에 고정.

### 5.3 드래그 중 엣지 추종 경로 미명세
- **문제**: "엣지는 RF measured가 아닌 컴파일된 rect 스토어를 구독"(boxmodel I6)인데, 드래그 중 노드는 RF 임시 상태로 움직인다(arch §3.2 "드래그 중 dispatch 금지"). 스토어는 구 좌표 → **드래그 중 엣지가 노드를 따라오지 않는다.** arch F4의 "렌더 전용 임시 bbox 갱신"은 이 모순을 인지했지만 갱신 경로(누가, 어떤 주기로, 어떤 API로)가 어느 계약에도 없다.
- **수정안**: rf-adapter 계약에 `onNodeDrag` → 지오메트리 스토어의 해당 rect + 조상 bbox 체인 + `routingCache.update`(부속 엣지만) 증분 호출을 명시. 이것이 §4.2의 dirty-subtree compile과 같은 함수여야 한다(별도 코드 경로 금지 — 아니면 드래그 중과 드롭 후 그림이 다르게 나온다).

### 5.4 parentId 사용 여부가 갈림
- **문제**: boxmodel/export는 "compile이 절대 rect를 소유, RF는 렌더러"라면서도 arch/react의 `SceneNode.parentId` → RF parentId 매핑(F1 topological 정렬)을 유지한다. parentId를 쓰면 부모 드래그 시 RF가 자식을 자동 이동(스토어와 발산), 안 쓰면 F1·F2 함정이 통째로 소멸하는 대신 부모 드래그 시 자식 추종을 어댑터가 직접 구현해야 한다.
- **수정안**: **parentId 미사용 + 전 노드 절대좌표**를 권장(지오메트리 소유권 원칙과 일관, F1/F2 함정 제거). 부모 드래그 = 어댑터가 서브트리 델타 적용. 결정을 CONTRACT.md에 박제.

---

## 6. 파일 감시 실현성

전반 판정: **Chromium 한정으로 실현 가능**하나 세부가 흩어져 있고 3문서가 다른 값·정책을 말한다.

### 6.1 폴링 주기·정책 불일치
- **문제**: ai=700ms(설정 300–2000ms), arch=700ms, ux=1.5초. 사소해 보이나 "에이전트 수정 → 반영" 체감 지연 = 폴링 + 디바운스 250ms + 파스/레이아웃이라 최악 ~2초. 온보딩 문구("즉시 반영")와 어긋난다.
- **수정안**: 700ms로 통일 + `FileSystemObserver` 피처 디텍트(이미 설계됨)를 v1에 포함. UX 문서의 기대치 문구를 "1~2초 내"로 수정.

### 6.2 mtime만으로는 변경을 놓칠 수 있음
- **문제**: 일부 파일시스템의 mtime 해상도(1s+)에서 같은 초 내 연속 쓰기 2건 중 두 번째가 mtime 불변 → 폴링이 mtime 비교만 하면 영구 미감지.
- **수정안**: 폴링 시 `lastModified` **와 `file.size`** 를 함께 비교하고, N회(예: 10회)마다 1회는 무조건 콘텐츠 해시 비교. 파일이 수십 KB라 비용 무시 가능.

### 6.3 검증 에러의 "즉시 표시"가 에이전트 멀티 편집과 충돌
- **문제**: ai §2.3은 문법 에러만 600ms 유예, **검증 에러(참조 깨짐)는 즉시 오버레이**. 그러나 에이전트가 "노드 추가 → 엣지 추가"를 2회 저장으로 나누면 중간 상태는 문법상 유효하지만 참조가 깨진 "완성된 것처럼 보이는" 파일이다 — 오버레이가 매번 깜빡인다.
- **수정안**: 검증 에러에도 짧은 유예(300ms, 재수신 시 리셋)를 부여. last-good 렌더 유지는 동일.

### 6.4 충돌 병합 3정책(C11)의 실체 결정
- **수정안**: v1 = ux의 택일+undo 보장(가장 단순, "앱은 좌표만/에이전트는 구조만" 분업이 실충돌을 이미 회피). arch의 op 리베이스는 실패 모드(대상 소멸, 순서 의존)가 많아 Phase 2로. ai의 "좌표만 병합"(디스크 구조 + UI 좌표 재적용)은 택일 다이얼로그의 3번째 버튼으로 수용 — 구현이 `applyPositions` 재적용 1회라 싸다.

---

## 7. 테스트 불가능/취약한 설계

### 7.1 폰트 메트릭 테이블 ±1px 계약은 과신
- **문제**: export §9.3의 "canvas 측정과 오차 ±1px"은 커닝·서브픽셀 advance 누적 때문에 긴 라틴/혼합 라벨에서 깨진다. 이 계약 테스트가 상시 flaky해질 위험.
- **수정안**: 오차 계약을 절대치가 아닌 **문자열 폭 비례(±0.5% 또는 ±1px 중 큰 값)**로. 그리고 에디터도 layout 경로에서는 반드시 메트릭 테이블을 쓰도록(canvas measure는 진단용) arch §4 규칙을 export 문서에도 복제 — 안 그러면 §9.4 패리티 테스트가 measure 차이로 실패한다.

### 7.2 SVG `embedFont: none` 기본값이 "Office 어디서나 렌더" 주장과 모순
- **문제**: 수신 환경에 Pretendard가 없으면 Malgun Gothic 등으로 폴백 → compile이 Pretendard 메트릭으로 확정한 줄바꿈·ellipsis·박스 폭이 어긋나 **외부 뷰어에서 텍스트 오버플로**. 안 A+의 핵심 세일즈 포인트(외부 호환)가 기본 설정에서 깨진다.
- **수정안**: (a) subset 임베드(woff2-subset)를 Phase 2에서 v1로 승격하거나, (b) v1 기본을 `woff2-full`(+용량 경고)로 하고 `none`은 "같은 폰트가 설치된 환경 전용" 옵션으로 강등. 최소한 export 다이얼로그에 폴백 리스크 고지.

### 7.3 applyOps(모델) ↔ applyToSource(AST) 이중 구현의 동치성 테스트 부재
- **문제**: 같은 의미론을 두 번 구현(모델 패치, AST 최소편집)하는데, 계약 테스트에 "둘이 같은 문서를 만든다"가 없다 — io는 roundtrip만, core는 inverse만 검증. §4.3처럼 재파스를 생략하는 최적화를 하면 발산이 조용히 축적된다.
- **수정안**: io DoD에 property 테스트 추가: 임의 doc + 임의 ops에 대해 `parse(toText(applyToSource(h, ops))).json ≡ applyOps(doc, ops).doc` (fast-check, 9종 op 전수).

### 7.4 ELK 결정성 옵션이 3문서에 3벌
- **문제**: schema(§3.3 interactive 고정), arch §4(randomSeed=1, forceNodeModelOrder…), ai §5.1(semiInteractive, BRANDES_KOEPF…)이 서로 다른 옵션 세트를 "고정 상수"로 선언. 특히 부분 핀 처리에서 schema는 "ELK interactive가 고정해준다"고 하지만 ai는 "ELK는 힌트만 존중하므로 **결과를 원본 좌표로 강제 덮어쓰기 + AABB 밀어내기 후처리**"라고 정확히 반대 수준의 신뢰를 전제한다(ai가 맞다 — ELK는 핀을 보장하지 않는다).
- **수정안**: 옵션 상수를 layout 패키지 코드 1곳 + `layoutFingerprint`로 두고 문서들은 참조만. 부분 핀 시맨틱은 ai §5.2(덮어쓰기+후처리)를 정본으로 schema §3.3을 수정. 후처리 밀어내기 자체도 결정적이어야 하므로(순서 의존) 처리 순서 = 문서 순서를 명기.

### 7.5 문서 내 미확정 초안 잔재
- **문제**: ux §4.4에 "…16px 이동... 아니, 단순화: 화살표 1px / Shift+화살표 10px" — 저작 중 사고 과정이 스펙에 남아 있다. 또 ux의 클립보드 단축키 `Ctrl+Shift+C`(export §4.5)는 **Chromium의 요소 검사 단축키라 웹앱이 가로챌 수 없다.**
- **수정안**: ux §4.4 확정 문장으로 정리(1px/10px). 클립보드 단축키를 `Mod+Alt+C` 등 브라우저 예약 밖으로 변경 — 브라우저 예약 단축키(Ctrl+W, Ctrl+T, Ctrl+Shift+C 등) 회피를 단축키 표 설계 규칙으로 추가.

### 7.6 standalone HTML 뷰어 번들에 measure가 빠져 있음
- **문제**: export §4.3 뷰어 런타임 구성이 "core/layout(**collapse만**)"인데, collapse는 컨테이너 크기 재계산 → sizing 패스 → **measure(폰트 메트릭 테이블) 필요**. 메트릭 JSON이 용량 예산 표에 없다.
- **수정안**: 뷰어 번들 구성에 sizing 패스 + 메트릭 테이블(~수 KB, 한글 단일폭 가정으로 작음)을 명시하고 예산 표에 행 추가. 또는 collapse 시 크기를 "export 시점에 사전 계산한 collapsed rect"로 Document JSON에 동봉해 뷰어에서 레이아웃 자체를 제거(더 단순 — 권장).

---

## 8. 권장 조치 순서

1. **계약 통합 패스**(§1) — 6문서 충돌 16건 해소, 단일 CONTRACT.md + types.ts + JSON Schema 산출. 이것 없이는 어떤 WP도 착수 금지.
2. **스펙 결함 5건 수정**(§2) — 특히 2.1 엣지 DSL은 파일 포맷 자체 문제라 최우선.
3. **스파이크 3건**: ELK 500노드 실측(4.1), RF 컨테이너 히트 모델(5.2), FilePort/OPFS 테스트 하네스(2.4) — 결과를 계약에 반영.
4. 기능 범위 재확정: waypoint(3.2)·폰트 임베드 기본값(7.2)·병합 정책(6.4)의 v1/Phase 2 경계를 명시 결정.
5. 이후 arch §6 WP 분해로 병렬 구현 착수.
