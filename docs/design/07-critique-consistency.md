## archflow 설계 6개 섹션 교차 검토 — 섹션 간 모순·인터페이스 불일치

### A. 정본 포맷 계약 (가장 시급 — 모든 섹션의 공통 전제)

1. **[schema vs arch vs ai] 파일 확장자 불일치** — schema·ux는 `*.arch.yaml`, arch·export는 `*.af.yaml`, ai는 본문 `arch.yaml`·계약문서 `*.arch.yaml`·CLI 예시 혼용. → `.arch.yaml`로 통일(schema가 정본), arch §1·export §9.5 픽스처명 일괄 수정.

2. **[schema vs ai] 버전 키 자체가 다름** — schema/arch는 `version: 1`, ai는 최상위 키가 `archflow: 1`. 파서가 서로의 문서를 E101/AF002로 거부하게 된다. → `version: 1`로 통일, ai §1.2 수정.

3. **[schema vs boxmodel vs arch vs ai] ID 패턴 4종** — schema `^[A-Za-z][A-Za-z0-9_-]{0,63}$`(대문자 허용, kebab 권장), boxmodel `^[a-z0-9][a-z0-9_-]*$`(숫자 시작 허용), arch `^[a-z][a-z0-9_-]*$`, ai `^[a-z][a-z0-9_]*$`(하이픈 금지, snake). 같은 문서가 검증기에 따라 통과/거부가 갈리고, schema의 "kebab-case = 아이콘 파일명" 규칙이 ai의 snake 규칙과 정면충돌. → 패턴 1개 확정(권장: arch의 `^[a-z][a-z0-9_-]*$`) 후 4개 문서 동기화.

4. **[schema vs ai] EdgeString 문법 충돌 + YAML 파싱 모순** — arrow 집합이 schema `-> <-> --` vs ai `-> <- <->`로 다르고, 양방향 정규화도 schema `arrowStart=arrow` / boxmodel `dir: both` / ai `bidirectional: true` 3종. 더 근본적으로, 양쪽 예시의 무인용 `- a -> b : kind`는 YAML에서 **문자열이 아니라 맵**으로 파싱되므로 ai §7.1의 "문자열/맵으로 타입 구분" 전제가 자기 예시에서 깨진다. → arrow·정규화 필드를 schema §4.2 기준으로 통일하고, DSL 표기는 "따옴표 필수" 또는 "단일 키 맵도 DSL로 인정" 중 하나를 파서 계약으로 명문화.

5. **[schema vs ai] kind 기본값 존재 여부** — schema/arch는 내장 `default` kind가 있어 kind 생략 가능(최소 문서 5줄 원칙의 근거), ai는 `defaults.edgeKind` 미선언 시 kind 생략 = AF1003 에러. ai 규칙이면 schema §7.1 최소 예시가 검증 실패한다. → 내장 `default` 채택, ai §7.1 수정.

6. **[schema vs ai] sublabel vs sub, direction 위치** — 필드명 `sublabel`(schema/arch) vs `sub`(ai), ELK 방향 `defaults.layout.direction`(schema) vs `meta.direction`(ai). → schema 기준 통일.

7. **[schema vs arch vs export] 아이콘 해석 모델 상이** — schema는 파일경로 기반(`base`+`aliases`+`autoById` → `{base}/{id}.svg`), arch·export는 팩 레지스트리(`aws/rds`, pack.json, `allowRecolor`). 두 모델은 해석 순서·검증(W301 vs placeholder)·라이선스 처리에서 호환되지 않는다. → 팩 레지스트리로 통일하고 schema §6.3 재작성(autoById는 `generic/{id}` 탐색으로 재정의 가능).

### B. 좌표계·박스 모델

8. **[schema vs boxmodel] 자식 좌표 원점 충돌** — schema §2는 "부모 좌상단 기준, padding은 원점을 바꾸지 않음"(border-box), boxmodel §8/I3는 "자식 position은 항상 content-box 기준(헤더+패딩 제외)"이며 이를 헤더 겹침의 구조적 해결책으로 제시. 같은 YAML이 두 명세에서 다른 위치에 렌더된다. → boxmodel의 content-box 채택(S8-A 해결이 근거), schema §2·RF 어댑터 F2 변환 규칙과 정합화.

9. **[schema vs boxmodel] auto 컨테이너 자식의 position 처리** — schema·ai는 "무시 + W303/AF1201 경고", boxmodel은 "JSON Schema 레벨에서 금지(에러)". 검증기 구현이 갈린다. → 하나 확정. 에이전트가 생성한 문서의 관용도 측면에선 경고+무시(schema안)를 권장하고 boxmodel §6-1·I2를 완화.

10. **[schema vs boxmodel] 조상↔자손 엣지** — schema W306, arch AF015, ai AF1202 모두 warning인데 boxmodel I9만 "lint **error**로 금지"이며, boxmodel §3의 교점 계산(Liang–Barsky)은 이 금지를 전제로 포함 케이스를 소거한다. warning으로 두면 boxmodel 라우팅에 미정의 케이스가 생긴다. → error로 통일하거나, warning 유지 시 포함 관계 rect의 교점 폴백을 routing 명세에 추가.

11. **[schema vs boxmodel] 문서 `z` 필드 vs 어댑터 zIndex 전면 소유** — schema는 노드에 `z` 필드를 두지만 boxmodel §5는 "zIndex는 어댑터 공식(depth×10…)이 전면 소유". `z`가 렌더에 반영될 경로가 없다. → `z` 필드 삭제 또는 "동일 depth 형제 간 타이브레이크로만 사용"으로 시맨틱 명시.

### C. 뷰·collapse·상태 모델

12. **[schema vs arch vs boxmodel vs export] View 스키마 필드명 4파전** — 선택자: `match`(schema) / `include`(arch) / `filter`(boxmodel) / 인라인 `kinds:`·`tags:`(ai 예시). 비포커스 처리: `others`(schema) / `mode`(arch) / `dimmedMode`(export). 동일 개념에 계약이 4개라 그대로 구현하면 상호 비호환 문서가 나온다. → schema §5를 단일 정본으로 확정하고 arch `ViewDef`·export `ViewState` 타입 재정렬.

13. **[schema vs arch/boxmodel vs ux] `focus` 시맨틱 3종** — schema는 `focus: normal|highlight`(강조 스타일 플래그), arch/boxmodel은 `focus: NodeId[]`(노드 목록 → 나머지 dim), ux §5.3의 포커스 모드는 **세션 전용 N-hop 기능**(doc에 저장 안 함)인데 export `ViewState.focus`는 단일 노드 string. → 이름 분리 권장: doc 뷰의 강조 플래그는 `highlight`, 세션 N-hop 기능은 `focus`(doc 비저장), export 파라미터는 ux가 계산한 nodeIds를 `scope`로 전달.

14. **[boxmodel vs schema/arch/ux] `collapsed` 필드의 존폐** — schema §3.1·arch NodeDef·ux 인스펙터("접기 기본값 토글")는 노드의 `collapsed`를 문서 속성으로 유지, boxmodel 결론 A는 "노드에서 제거, view/session으로 이동", ai §9는 "미해결(세션 권고)". → ux §5.2의 절충(문서 = 기본값, 세션 = 오버라이드, 명시 저장 시에만 doc 기록)을 규범으로 확정하고 boxmodel·ai의 해당 결론을 갱신.

15. **[schema vs ai] `id: all` 예약 위반** — schema는 view `all`을 예약(암묵 존재, 정의 금지)하는데 ai §1.2 예시가 `- {id: all, label: 전체}`를 명시 정의. schema 검증기 기준 에러(E205 계열)다. → ai 예시에서 제거.

16. **[schema vs ux] dim/hide의 소유권** — schema는 뷰별 `others: dim|hide`+`dimOpacity`가 문서 속성, ux는 상단바 **전역 토글**이 비활성 요소 처리를 결정("뷰의 kinds/tags 매칭… 나머지는 전역 모드에 따라"). 뷰가 `others: hide`인데 전역이 `흐리게`면 누가 이기는지 미정의. → "뷰 필드 = 기본값, 전역 토글 = 세션 오버라이드(비-dirty)"로 우선순위 명문화.

### D. 엣지 편집·인터랙션

17. **[ux vs arch] waypoints v1 범위 충돌** — ux §8.3은 고스트 핸들·직교 제약·자동 병합까지 완전한 waypoint 편집 UX를 v1로 명세하고 schema도 `waypoints`를 1급 필드로 정의하는데, arch `EdgeDef.route.waypoints`는 "**v1: 저장·통과만, 계산 미지원**"이고 routing 패키지에 waypoint 경로 계산 API가 없다. → v1 범위 결정: routing에 waypoint 라우팅 추가하거나 ux §8.3·인스펙터 waypoints 섹션을 Phase 2로 이동. 필드 위치도 `waypoints`(schema) vs `route.waypoints`(arch) 통일 필요.

18. **[boxmodel vs ux] 더블클릭 시맨틱 충돌** — boxmodel §5는 "헤더 더블클릭 = collapse 토글(최빈 작업)", ux §5.2는 "일반 더블클릭은 컨텍스트 진입에 배정되어 collapse에 쓰지 않는다(chevron/Mod+./Alt+더블클릭)". → ux 채택(컨텍스트 진입이 Figma 관행), boxmodel §5-3 수정.

19. **[boxmodel vs ux] Alt 키 3중 충돌** — 드래그 중 Alt가 boxmodel에선 "reparent 억제", ux §4.1에선 "스냅 일시 해제", ux §9.1에선 "Alt+드래그 = 복제 드래그". 세 동작이 같은 제스처에 배정됐다. → 키맵 재배정(예: Alt=복제, Ctrl=스냅 해제, Shift 또는 드롭 후보 하이라이트+Esc=reparent 억제) 후 두 문서 동기화.

20. **[schema vs arch] Edge 필드 계약 누락** — schema의 `fromSide/toSide`, `routing`, `style` 오버라이드, 명시 `id` 규칙(`{from}->{to}~{n}`)이 arch `EdgeDef`에 없고, arch의 자동 EdgeId 규칙은 `${from}--${kind}--${to}#${n}`으로 다르다. 같은 문서의 undo/참조가 어긋난다. → arch types.ts를 schema §4.1로 정렬, EdgeId 파생 규칙 1개 확정.

### E. 아키텍처·파이프라인 계약

21. **[schema vs arch vs ai vs export] 중간 표현(IR) 4계보** — `NormalizedModel`(schema §8.1) / `ResolvedModel`+`RenderFrame`(arch) / `NormalDoc`+`LayoutedDoc`(ai) / `Scene IR`(export). 역할이 겹치는데 형태·이름·소유 패키지가 전부 다르고, export의 Scene(모든 스타일·텍스트 줄바꿈 확정)은 arch의 RenderFrame(model+rects+paths 조합)과 구조가 다르다. → 단일 계보 확정 권장: `ResolvedModel(core) → LayoutResult(layout) → Scene(scene/compile)`, RenderFrame·NormalizedModel·LayoutedDoc은 이 3단으로 흡수하고 각 문서 용어 치환.

22. **[arch vs ai vs export] 패키지 분해 3종** — arch는 8패키지 모노레포(io 분리, react/export 분리), ai는 5패키지(core에 parse+layout 통합, app 단일), export는 `src/core|render|export` 단일 트리. WP(arch §6)·트랙(ai §9)·워크스트림(export §2)의 병렬 작업 경계가 서로 다른 파일 소유권을 전제한다. → arch §1을 정본으로 확정하고 ai·export의 모듈 경계를 arch 패키지에 매핑(예: export의 `core/scene` → 신규 `@archflow/scene` 또는 layout에 편입).

23. **[export vs arch] `@xyflow/system` 의존 위반** — export D2는 core/route가 `@xyflow/system`의 `getSmoothStepPath`를 import해 "RF와 문자 단위 동일 path"를 보장하는 핵심 결정인데, arch §2 의존 표는 routing에 core 외 외부 의존을 허용하지 않는다(CI 실패 대상). → arch 의존 표에 routing→`@xyflow/system` 허용을 추가하거나 export D2를 폐기하고 패리티 테스트(§9.4)로만 보장 — 전자 권장.

24. **[arch vs export] standalone HTML 임베드 내용 충돌** — arch §1.7/§8은 **YAML 원문** 임베드 + viewer가 `io(parse만)` 의존(YAML 파서 포함), export §4.3은 **Document JSON** 임베드 + "YAML 파서 미포함"이 120KB 번들 예산의 전제. → JSON 임베드(export안) 채택 + 재추출용 YAML 원문은 주석/`<script type=text/plain>`으로 병기, arch viewer 의존에서 io 제거.

25. **[arch vs ux] 자동 저장 기본값 충돌** — arch §3.2 commandBus는 모든 dispatch 후 500ms 디바운스 자동 저장(`saveScheduler.requestSave()`), ux §7.2는 "자동 저장 기본 off, Mod+S 명시 저장". → ux 채택(P4 신뢰 원칙), arch의 saveScheduler를 설정 게이트 뒤로.

26. **[arch vs ux/ai] dirty 충돌 병합 전략 3종** — arch §3.3은 "op 리베이스 자동 시도", ux §2.3은 "자동 머지 없음, 전체 택일(v1), 청크 병합은 Phase 2", ai §5.4는 "구조=디스크/좌표=UI '좌표만 병합' 다이얼로그". → v1은 택일(ux) + ai의 "좌표만 병합"을 유일한 반자동 옵션으로 채택, arch의 op 리베이스는 Phase 2로 강등.

27. **[schema vs arch vs ai] 진단 코드·path·exit code 3원화** — 코드 체계 E2xx/W3xx(schema) vs AF001~(arch) vs AF1xxx(ai)가 같은 위반에 각각 다른 코드(미존재 참조: E201/AF012/AF1002)를 부여하고, `Diagnostic.path`도 YAML 경로 문자열 / `(string|number)[]` / JSON Pointer 3종, CLI exit code는 schema(1=warning만, 2=error)와 ai(1=error, 2=strict warning)가 **정반대**. 에이전트 자가수정 루프의 계약이 문서마다 다르다. → 단일 코드 카탈로그 + path는 JSON Pointer 배열 + exit code는 ai안(에러=1, 관례적)으로 확정.

28. **[arch vs ai] "고정 상수" ELK 옵션 세트가 서로 다름** — 둘 다 결정성을 위해 옵션을 상수로 박는다면서 arch는 `forceNodeModelOrder=true`·`randomSeed=1`, ai는 `semiInteractive=true`·`BRANDES_KOEPF`·INTERACTIVE 계열(부분 핀 모드)을 명시. 부분 핀 처리 방식(schema "ELK interactive 고정" vs ai "semi-interactive + 원본 강제 덮어쓰기")도 다르다. → 전체 배치용/부분 핀용 옵션 세트 2개를 하나의 상수 표로 확정해 layout 패키지 명세에 단일 기재.

29. **[ux vs arch/ai] 파일 감시 폴링 주기** — ux 1.5초 vs arch·ai 700ms. 사소해 보이나 E2E 3번("700ms 내 캔버스 반영")의 합격 기준과 직결. → 700ms(설정 가능)로 통일.

30. **[schema vs ux] collapsed 카드 크기** — schema `defaultSize {140, 84}` vs ux "리프 카드 크기(기본 160×84)". 골든 테스트가 픽셀 단위라 실측 불일치로 터진다. → 한 값으로 확정.
