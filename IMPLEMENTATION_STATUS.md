# archflow 구현 현황 (인수인계 원장)

> 이 파일이 에이전트 교대 시 **유일한 인수인계 문서**다 (09-verification §8).
> `node tooling/verify-goal.mjs` 가 이 파일의 WP 체크박스 + 게이트를 읽어 GOAL 을 자가 판정한다.
>
> **무엇이 남았는지는 [`docs/backlog.md`](docs/backlog.md) 에 있다** — 이 파일은 "무엇이 구현됐나" 를 기록하고, backlog 는 "무엇이 왜 남았나" 와 우선순위 근거를 담는다. 세션 태스크 목록은 세션과 함께 사라지므로 backlog 가 그 유일한 대피처다.
> 개발 루틴(적대 검증·mutant 검증·환경 함정)은 [[learn-adversarial-review-routine]].

## 환경 이탈 사항 (설계 대비)
- 설계는 `pnpm` 전제이나 이 머신엔 pnpm 미설치 → **npm workspaces** 사용. verify 명령은 동일 이름(`npm run verify:*`).
- FilePort 추상화는 설계상 studio 소속 표기(09 §2)이나 성격상 **`@archflow/io`** 에 배치(스토리지 IO). studio 는 이를 주입만.

## WP 원장
- [x] WP0 계약 실체화 + 스파이크 3건 (아래 게이트/스파이크 표 참조)
- [x] WP1 core — validate/resolve/applyOps + 진단 카탈로그 + DocPatchOp 12종 (54 tests, 1000-run 항등 property)
- [x] WP2 io — YAML CST 왕복(바이트 동일) + applyOpsToSource 동치성(fast-check) + R4 비인용 태그 감지 (36 tests)
- [x] WP3 layout — ELK 스코프 자동배치 + 부분 핀 + row/column/grid + 결정성(100회) (12 tests)
- [x] WP4 routing — floating 직교 + @xyflow/system path 문자 패리티(R29) (38 tests)
- [x] WP5 scene — compile + 뷰 투영(dim/hide) + collapse 승격/병합 + 증분==전체 (16 tests)
- [x] WP6 react — Scene→RF(절대좌표·parentId 미사용)·컨테이너 히트 모델(pointer-events)·reparent op·서브트리 델타 (27 tests, 순수함수)
- [x] WP7 export — Scene→SVG/standalone HTML(자기완결) + PNG(브라우저 소관 명시) (19 tests)
- [x] WP8 studio — Vite 앱·framework-agnostic 스토어(undo/redo·충돌 R32)·RF 캔버스·툴바(뷰/collapse/export)·FilePort (10 store tests + vite build + 실브라우저 23노드 렌더 확인)
- [x] (부가) CLI — validate/fmt/export (tsx 실행), 헤드리스 파이프라인+GOAL 통합 테스트

## 헤드리스 엔진 검증 (통합 실증)
`tests/pipeline.test.ts`: 실제 platform 픽스처로 io.roundtrip(바이트 동일)→validate(0 에러)→resolve→layout→scene.compile(+routing)→export(SVG/HTML) 전 구간 통과. **GOAL §6-3(AI 협업)**: 좌표 없는 노드 2+엣지 3을 소스에 추가해도 사람 배치 position 토큰·주석 불변, 신규만 ELK 자동배치 — 헤드리스로 실증. CLI: `archflow export examples/platform.arch.yaml --svg out/platform.svg --html out/platform.html` → 18 노드/14 엣지 산출.

## WP0 게이트 (다른 WP 착수 차단기 — 09 §2)

| 스파이크 | 산출물 | 상태 |
|----------|--------|------|
| 계약 실체화 | `packages/core/src/types.ts` + `schema/archflow.schema.json` + 픽스처 2종 | ✅ 스키마 검증 통과(14 assert) |
| ELK 500노드 실측 | `docs/design/spike-elk.md` (p50/p95) | ✅ 500n p50=527ms·p95=635ms → 예산 재설정 |
| RF 컨테이너 히트 모델 | `docs/design/spike-rf-hit.md` | ✅ 래퍼 pointer-events 채택, 4케이스 ✓ |
| FilePort/OPFS 하네스 | `@archflow/io` FilePort + 인메모리/OPFS + 스모크 | ✅ verify:unit 5 tests 통과 |

## 게이트 결과 (L0~L2, WP0 시점 · 2026-07-24)

| 게이트 | 명령 | 결과 |
|--------|------|------|
| L0 정적 | `npm run verify:static` | ✅ tsc noEmit exit 0 |
| L1 단위 | `npm run verify:unit` | ✅ 15 tests (core 10 + io 5) |
| L2 계약 | `npm run verify:contract` | ✅ PASSED (스키마+R체크리스트) |
| L3 E2E | `npm run verify:e2e` | ⛔ ENVIRONMENT-BLOCKED (아래 §검증 제약) |
| L4 성능 | `npm run verify:perf` | ✅ bench 실행, 수치 spike-elk.md |
| build | `npm run verify:build` | ✅ vite build 성공 (496 modules, 666KB gz) |
| GOAL §6 | `tests/goal.test.ts` (verify:unit 포함) | ✅ 헤드리스 1·3·4·5·6 green |

## 사후 개선 (사용자 피드백 2건)
- **성능**: 뷰 전환/편집마다 ELK(18노드에도 ~120ms)를 재실행하던 문제 → 스토어에 **레이아웃 캐시(doc 해시 키, R37)** 도입. 뷰/dim-hide/collapse 등 doc 미변경 조작은 ELK 스킵 → **116ms → ~1ms**. 회귀 테스트 `apps/studio/src/store/layoutCache.test.ts`(ELK 호출 횟수 계측). 이중 notify 제거로 액션당 렌더 1회(getSnapshot 경고도 소멸).
- **성능(편집)**: ELK 를 **Web Worker 로 오프메인 실행**(R38). `@archflow/layout` 에 `setElk()` 주입 지점 추가(기본 elk.bundled = Node/CLI/테스트 안전), studio 는 `elkSetup.ts` 로 elk-api+elk-worker(Vite `?worker`) 주입 → 편집 시 ELK 120ms 가 UI 스레드를 블로킹하지 않음. build 에 `elk-worker-*.js`(1.9MB) 별도 청크 분리 확인, 실브라우저에서 워커 로드+렌더 확인.
- **레이아웃 defaults 배선(버그 수정)**: 문서 `defaults.layout`(direction/spacing)이 layout() 에 전달되지 않아 무시되던 문제(R6/R36 위반) → `toLayoutOptions()` 로 store·CLI 가 실제 전달. 이제 `direction: DOWN` 등 문서 설정이 반영됨(RIGHT h=908 → DOWN h=788, 이 다이어그램은 DOWN 이 더 컴팩트). ELK 에 edge-node 간격(24) 추가로 엣지 가독성 향상. 형제 오버랩 0·결정성 유지, 골든 갱신.
- **라우팅 폴리시**: 가까운 노드 간 엣지 지그재그(`M200 512L220 512L190 512L210 512`) → routeOrthogonal 에 (1) 정면 정렬 시 직선, (2) 마주보는 전진 케이스 offset=간격/2 clamp 추가 → `user→vpn` 이 `M 200,512 L 210,512` 곧은 직선. RF 패리티(R29)·골든 무회귀(38 routing tests green).
- **아이콘**: 렌더가 2글자 플레이스홀더만 그리던 문제 → **공식 AWS 아키텍처 아이콘 + simple-icons 팩**을 `@archflow/icons`(SVG 인라인 data URI, 외부요청 0)로 신설. core.resolve 가 alias+autoById(리프 한정)로 아이콘 키 확정 → export(`<image>` data URI)·react(`<img>`)가 실제 아이콘 렌더. platform 픽스처 13개 리프 전부 실아이콘(aws/rds·lambda·apigw·bedrock·docker·nginx·user·vpn), 플레이스홀더 0. 실브라우저 DOM 확인 완료(RDS=공식 #C925D1 80×80).

## 2026-07-25 세션 — 엣지 편집 (R23 번복 · R26 배선) + io 안전화

사용자 피드백 2건("드래그 중 움직임이 안 보인다", "선도 조절할 수 있나")에서 출발해 엣지 편집을 v1 에 채웠다. 결정 기록은 [`docs/adr/`](docs/adr/README.md).

| # | 커밋 | 내용 |
|---|------|------|
| 1 | `feat(studio)` 노드 드래그 실시간 미리보기 | `onNodeDragStop` 만 연결돼 드래그 중 화면이 안 갱신되던 문제. `previewNodeDrag` 가 캐시된 ELK rect 에서 서브트리만 델타 이동해 compile(재라우팅 포함)만 재실행, Canvas 가 rAF 스로틀. doc/소스/undo 불변 |
| 2 | `feat(studio)` 엣지 선택 + 부착변·라우팅 인스펙터 (R26) | 스키마엔 있으나 resolve 에서 유실되고 scene 이 `"auto"` 를 하드코딩해 **실제로 조절 불가**였던 `fromSide`/`toSide` 를 resolve→scene→router 로 배선. 승격 엔드포인트는 auto 강등. 부수: 엣지 zIndex 를 컨테이너/리프 사이(999)로 올려 컨테이너 위 엣지 클릭 불가 문제 해결 |
| 3 | `feat(routing)` waypoint 경유 라우팅 엔진 (R23 번복) | orthogonal(전 구간 직교 유지)·straight 경유 폴리라인 + 라운딩 path. bezier 는 설계대로 무시. 승격 시 무시 |
| 4 | `feat(studio)` waypoint 선 드래그 편집 | 고스트 핸들 추가·8px 스냅 이동·더블클릭 제거·12px 자동병합·드래그 중 실시간 재라우팅. io 에 문자열↔객체 승격의 **대칭 강등** 추가 |
| 5 | `fix(io)` 값 치환 안전화 | 아래 별항 |

**io 값 치환 안전화** ([[0001-yaml-source-patch-value-replacement]]): 블록 스타일 값 노드는 끝 줄종결자를 `range[0..1)` 에 포함하는데 flow 한 줄로 치환하며 그 종결자를 잃어 **다음 형제 키가 값 줄에 붙어 문서가 깨지던** 결함. 재현으로 손상 7건 확인. 같은 패턴이 5곳에 있었고 그중 4곳이 실제로 깨졌다(특히 커밋 4가 추가한 엣지 강등 경로 — 블록 맵 엣지에서 waypoints 를 지우면 **엣지 1개 소실**). 공통 헬퍼 `replaceValueEdit` 로 5곳을 통합하고 CRLF 종결자도 보존. 함께: plain 인용 판정을 예약어 denylist → 파서 오라클(`typeof YAML.parse(s) === "string"`)로 교체 — `label: "true"` 가 boolean 으로 되살아나 E104 를 유발하던 결함 차단. 회귀 가드 20개(수정 되돌리면 16개 실패 확인).

> [!warning] 남은 위험 (io) — 전부 후속 작업으로 등록됨
> - ~~손상 검출 방어 없음~~ → **해결** ([[0005-source-patch-corruption-guard]]). 도입 즉시 미지의 손상 4건 검출. studio 의 dispatch/undo/redo 도 원자적으로 만들었다. 가드는 문법만 보므로 의미 손상(앵커 전파 등)은 여전히 개별 대응.
> - ~~빈 컬렉션 삽입 경로~~ → **해결** ([[0003-empty-sequence-insertion]])
> - ~~제거 쪽 비대칭 · 비어있지 않은 flow 시퀀스~~ → **해결** ([[0004-removal-symmetry-and-flow-sequences]]). 남은 것: 빈 **맵**(`{}`)에 키 추가 미검증, flow 뷰 치환 시 항목 내부 주석 미보존.
> - **앵커/별칭**: 앵커된 값을 치환하면 별칭 사이트까지 바뀌어 `core.applyOps`(한 곳만 변경)와 의미가 갈린다. fast-check property 가 앵커를 생성하지 않아 못 잡는다.
> - **`%YAML 1.1` 문서는 계약 밖**: 1.1 에서는 우리가 쓰는 `{x, y}` 키까지 bool 이 되어 인용으로 보호할 수 없고, 리더 버전 고정도 지시자에 밀린다. 검출·거부가 옳은 대응.

**노드 인스펙터 Step 1**: 노드 선택 → 인스펙터 패널. label·sublabel·endpoint 텍스트 편집(blur|Enter 커밋, Esc 되돌림, 빈 문자열 = 필드 삭제) + 배치 읽기 전용 표시. 엣지 인스펙터와 공용 셸(`InspectorPanel`) 추출, App 의 선택 상태를 `selection: {kind, id} | null` 단일 state 로 통합. 통합 과정에서 **선택이 아예 안 되던 버그**를 실브라우저로 잡았다 — `Canvas.onNodeClick` 이 `onSelectNode(id)` 뒤에 `onSelectEdge(null)` 를 불러 방금 설정한 선택을 지웠다(2-state 시절엔 필요했던 코드).

리뷰가 실브라우저로 잡은 결함 3건(내 1차 검증이 놓친 것): **Esc 가 되돌림이 아니라 커밋**, **Enter 가 히스토리 2건**(undo 1회 씹힘), **숨은 노드 편집 가능**. 앞의 둘은 `blur()` 의 동기 focusout 이 stale 클로저로 commit 을 재진입시킨 것이라 draft 를 ref 로 이중 보관해 막았다. 함께: IME 조합 중 Enter 를 커밋으로 오인하던 것(`isComposing` 가드 — 한글 입력 경로).

> [!note] 내 1차 검증이 왜 통과했는가
> 인풋에 **포커스를 주지 않고** 합성 이벤트만 보냈다 → `blur()` 가 no-op → 재진입이 일어나지 않았다. 브라우저 패널이 창 포커스를 갖지 않으면 프로그램적 `blur()` 가 `focusout` 을 아예 내지 않는다는 것도 이때 확인했다(`sawFocusOut: false`). 이 경로는 실제 입력 도구(클릭·타이핑)로만 검증된다.

> [!warning] 인스펙터 설계 제약 — 값 검증은 인스펙터 책임 (2026-07-25 정정)
> **초기 기술은 부정확했다.** `dispatch` 는 `validate` 를 다시 돌리지 않는다(`validate` 호출부는 `ingestSource` = load·reload 뿐). 그래서 게이트는 "잘못 쓰는 순간 닫히는" 것이 아니다 — 잘못된 값을 커밋해도 진단 0건, 캔버스 정상 갱신이고, **다음 로드에서** error 가 나 `scene` 이 null 이 되며 그 세션에서는 값을 되돌려도 회복되지 않는다(진단이 재계산되지 않는다).
>
> 실측: 미정의 variant dispatch → 진단 0건·scene 18노드 정상 → 같은 소스 재로드 → `E204/error`·`scene: null` → 값 복원 후에도 `scene: null`.
>
> 즉 위험은 **"조용히 못 여는 파일을 만든다"** 이고, 즉시 피드백이 없으므로 닫힌 값 집합 전략이 더 중요해진다. 진단을 못 만들지만 렌더를 깨뜨리는 값(size 의 0·음수 — 스키마에 minimum 이 없다)은 인스펙터가 하한을 지킨다.

**노드 인스펙터 Step 2 (variant·아이콘)**: 닫힌 값 집합만 노출해 잘못된 값을 만들 수 없게 했다 — variant 후보는 내장 4종 + `doc.variants`(순수 헬퍼 `variantOptions` 로 분리해 테스트), 아이콘은 팩 키 16개. 아이콘 3상태(`자동`=필드 삭제 / `없음`=빈 문자열 / `지정`=키)를 구분하는 이유는 `resolve` 의 `??` 가 빈 문자열을 통과시켜 **빈 문자열만이** variant 아이콘·id 자동추론을 이기기 때문이다.

구현 중 직접 프로브로 잡은 UX 결함 3건: 컨테이너에서 "자동" 이 사실상 "없음" 인데 UI 가 그렇게 안 보였던 것(id 추론은 `autoById && isLeaf` 라 리프 전용), 별칭(`rds`→`aws/rds`)으로 문서 값과 실효 키가 달라 보이던 것, **"지정" 전환 시 아이콘이 첫 팩 키(`anthropic`)로 튀던 것**(지금 보이는 아이콘을 명시화하도록 수정).

**노드 선택 시각 링**: `LeafNode`/`ContainerNode` 가 RF 의 `selected` prop 을 받아 2px 파랑 `outline` 을 그린다(두 컴포넌트가 `data` 만 구조분해해 `selected` 를 버리고 있었다). 함께 `Canvas` props 를 `selection`+`onSelect` 한 쌍으로 좁혔다 — `selectedEdgeId`/`onSelectNode`/`onSelectEdge` 3채널이 App 의 단일 상태와 어긋나 있었고, 그 이중 채널에서 "선택이 아예 안 되던" 버그가 나왔다.

**인스펙터 구조 정리 (Step 3 전 선행)**: Step 2 리뷰가 남긴 quality 지적 3건을 처리했다 — 텍스트 commit 과 select/세그먼트가 "값 동일 → no-op" 과 dispatch 지점을 각자 구현하던 것을 하나로 합치고, 커지던 `NodeInspector`(249줄)를 셸(66줄) + 섹션 3개로 쪼갰고, 엣지의 부착변·라우팅 버튼 줄과 노드의 아이콘 3상태 버튼 줄을 공용 `SegmentGroup` 으로 통합했다. 순수 리팩터라 ADR 대상이 아니다([`docs/adr/README.md`](docs/adr/README.md) 의 기준).

> [!warning] "통합" 이 규칙을 깨뜨렸다 — 리뷰가 잡은 회귀 2건
> no-op 판정을 한 곳으로 모으면서 **기본값 → 필드 삭제 변환을 비교보다 앞에** 놓았다. 그러면 비교가 `undefined`(UI 가 만든 값) vs `"auto"`/`""`(문서에 쓰인 값)가 되어 **같은 값인데도 커밋이 나간다**:
> - `fromSide: auto` 엣지에서 `자동` 을 다시 누르면 팬텀 히스토리 1건 + redo 스택 소실 (실브라우저 재현 확인 — 3개 에이전트가 독립적으로 지적)
> - `label: ""` 인 노드에서 입력을 비운 채 커밋하면 필드가 **삭제**되어 라벨이 id 로 바뀐다 (HEAD 는 no-op)
>
> 내 1차 브라우저 검증은 `하` 를 두 번 눌러서(=기본값이 아닌 값) 통과했다. 함정은 **기본값 칸에만** 있었다.
>
> 수정: 판단을 `inspectorEdits.ts` 의 `planCommit(투영, 문서값, UI값)` 하나로 모으고 **양쪽을 같은 투영으로 접은 뒤** 비교한다. 투영은 컨트롤마다 명시적으로 고른다(`blankAsAbsent`/`autoAsAbsent`/`defaultAsAbsent`/`asWritten`) — 아이콘이 `asWritten` 인 것이 눈에 보여야 하기 때문이다(빈 문자열이 `없음` 이라는 의미를 갖는 유일한 필드라 접으면 3상태가 무너진다). 섹션은 값이 아니라 **계획**을 넘기고 셸이 유일한 dispatch 지점이다. studio 에 컴포넌트 테스트 인프라가 없어(vitest `environment: "node"`) UI 경로를 직접 못 돌리므로, 깨졌던 판단을 순수 함수로 끌어내 회귀 테스트 5건으로 고정했다.

함께 제거: `EdgeInspector.setSide` 의 두 번째 가드(`current === "auto" && opValue === undefined`)는 **도달 불가능한 죽은 코드**였다 — `resolve` 가 `fromSide ?? "auto"` 로 채우므로 `def[field]` 는 항상 정의돼 있고, 그 경우 첫 가드가 이미 잡는다. 다만 그 첫 가드를 대체한 비교가 위의 회귀를 만들었다.

리뷰가 함께 남긴 것: 엣지 `라우팅` 세그먼트에는 **기본값으로 되돌릴 칸이 없다** — 부착변의 `자동` 에 해당하는 선택지가 빠져 한 번 고르면 문서에서 지울 방법이 UI 에 없다([[03-ux]] §1.5 에 미구현으로 기재).

**노드 인스펙터 Step 3a (size·tags)**: `모양` 에 크기 행(`자동`/`지정` + w·h), `메타` 에 tags 칩 인풋을 붙였다. 읽기 전용이던 `배치` 의 크기 표시는 제거 — §1.5 가 size 를 `모양` 에 두고, 두 곳에 같은 값이 뜨는 것은 중복이다.

객체·배열 필드가 처음 들어오면서 `planCommit` 의 비교를 `===` 에서 **`canonicalJson` 구조 비교**로 바꿨다(core 의 `docHash` 와 같은 함수 — "인스펙터가 보는 값 동일" 과 "스토어가 보는 문서 동일" 이 어긋나지 않는다). `===` 로는 `{w:120,h:80}` 두 개가 항상 달라 보여 매 커밋이 나간다. 키 순서가 달라도 같은 값으로 본다.

`size` 는 아이콘과 달리 **2상태**다 — `size: "auto"` 와 필드 부재가 `normalizeSize` 에서 완전히 같은 뜻이라 `자동` 을 다시 골라도 문서를 건드리지 않는다(사람이 써 둔 `size: auto` 를 지우지 않는다). 커밋 타이밍 장치(draft ref+state, blur|Enter, Esc, IME)는 `useCommitDraft` + `CommitInput` 으로 추출해 텍스트·숫자 입력이 같은 구현을 쓴다.

> [!tip] 실측으로 확정한 것 (Step 3 정찰)
> - **io 는 손볼 것이 없다** — 두 픽스처의 모든 노드 × Step 3 필드 17종 = 442 op 실행에 YAML 손상 0건·`core.applyOps` 대비 의미 불일치 0건. `position`·`waypoints` 가 이미 쓰는 `setMapField → yamlFlow` 경로를 그대로 탄다.
> - **size 변경은 ELK 를 다시 돈다** — 캐시 키가 `model.docHash`(문서 전체 해시)라 어떤 필드든 100% 무효화된다. 실브라우저에서 노드 160→260, 부모 컨테이너·형제가 함께 재배치되는 것 확인.
> - **size 에는 진단이 하나도 없다** — 스키마 w·h 에 minimum 이 없어 `{w:0,h:0}`·`{w:-10}` 이 그대로 rect 로 나간다. 인스펙터의 `MIN_SIDE=8` 이 유일한 방어선이다. `size: {}`·`{w:100}`(h 누락)은 ELK 가 `E999` 로 크래시한다 — 커밋 경로가 항상 두 축을 채우므로 UI 로는 만들 수 없다.
> - **tags 는 표시용이 아니다** — 뷰의 `match.tags` 가 이 값으로 노드를 고른다(태그를 달면 그 뷰에서 dim 이 풀린다 — 테스트로 고정).
> - **`dispatch` 는 validate 를 다시 돌리지 않는다** — 위 정정 블록 참조. 잘못된 값은 조용히 파일에 남고 다음 로드에서 터진다.

> [!warning] 리뷰가 잡은 회귀 1건 — 같은 함정 3번째
> `지정` 세그먼트가 **멱등하지 않았다**. 시드를 항상 "지금 그려진 크기"(scene rect)로 잡아서, rect 가 문서 값을 반영하지 않는 상태에서 재클릭이 사용자 값을 덮어썼다 — **접힌 컨테이너에서 732×144 가 160×84 축소 카드 크기로 파괴된다**(실브라우저 재현·수정 확인). 5개 렌즈 중 4개가 독립적으로 지적했다.
>
> 내 1차 검증이 놓친 이유: `자동` 재클릭만 no-op 테스트하고 `지정` 재클릭은 안 했다. 그리고 rect 가 문서 값과 일치하는 평범한 노드에서는 버그가 드러나지 않는다 — **rect ≠ def.size 인 상태**(접힘·stretch·소수)에서만 나타난다.
>
> 이것으로 "기본값 칸 재선택이 멱등하지 않다" 가 세 번째다(부착변 `자동`, `label: ""`, 그리고 이번). 앞의 둘은 투영을 한쪽만 적용한 것이었고 이번은 **시드를 문서가 아닌 렌더에서 가져온 것** — 원인이 달라 `planCommit` 이 막아주지 못했다. 회귀 테스트를 `inspectorEdits.test.ts` 에 고정했다.
>
> 함께 수정: 하한이 편집한 축에만 걸리던 것(반대 축은 검증 없이 통과) · 입력 반올림이 소수 문서에서 "보이는 값 재입력 → 커밋" 을 만들던 것 · `지정`→`자동`→`지정` 시 옛 draft 부활 · number 입력의 휠 스크롤이 조용히 값을 바꾸던 것 · `NodePlacementSection` 의 죽은 `sceneNode` prop · 불필요한 `as Parameters<...>` 캐스트.
>
> **1차 수정도 불완전했다** — 적대 검증이 잡았다. 시드를 `문서 값 ?? 렌더` 로 바꾼 것은 **재클릭만** 막고, 접힌 노드의 진짜 `자동`→`지정` 전환은 여전히 프리셋 크기를 못 박는다(문서 값이 없으므로 렌더 = 축소 카드로 시드된다). 경고문으로는 부족해 **접힌 동안 크기 행 자체를 비활성**으로 바꾸고 표시도 rect 대신 문서 값으로 돌렸다. 실브라우저 재현: 깨끗한 픽스처에서 `svcs` 선택(자동, 732×144) → 접기 → `지정` 클릭 → **커밋 0건**(undo 계속 비활성), 펼치면 다시 편집 가능하고 하한 716×128 이 걸린다.
>
> 남긴 것(수정 안 함, 관찰됨): 입력에 미확정 draft 가 있을 때 세그먼트를 클릭하면 blur→커밋 과 클릭→커밋 이 각각 나가 **히스토리 2건**이 된다(최종 상태는 옳고, undo 2회가 필요). blur 가 click 보다 먼저 디스패치되는 브라우저 순서 때문이라 draft 정리로는 못 막는다 — 좁은 경로라 코드를 비틀지 않았다.

> [!warning] 정찰이 찾은 별건 결함 — 이번 스코프 밖(후속 등록)
> - **`badges` 는 소비처가 0** — `SceneNode` 에 필드조차 없어 react·export 어디서도 렌더되지 않는다. §1.5 가 요구하지만 편집 UI 를 붙이면 "값은 저장되는데 화면은 안 바뀌는" 필드가 된다(아이콘 때와 같은 함정). Step 3 에서 **의도적으로 제외**했다.
> - **`layout.padding` 객체 표기가 무시된다** — 스키마는 `{top,right,bottom,left}`, `normalizePadding` 은 `p.t/p.r/p.b/p.l` 을 읽는다. 스키마대로 쓴 문서의 패딩이 조용히 안 먹는다.
> - **`layout.justify` 는 layout 이 전혀 읽지 않는다**. `layout.align` 은 row/column 전용(grid 무시).
> - **`header.place: "outside"` 는 layout 은 존중하는데 `ContainerNode` 가 무시**해 헤더가 첫 자식과 겹친다(픽스처 `cloud` 가 실제로 이 표기를 쓴다).
> - **`layout: {mode: grid}` 를 cols 없이 쓰면 다음 로드에서 E101+E104** → scene null. 레이아웃 mode 세그먼트는 grid 로 갈 때 cols 를 **함께** 써야 한다(`node.set` 이 최상위 키를 통째 교체하므로 병합 필요 — 실측으로 `{mode:"row"}` 가 gap·padding 을 날리는 것 확인).
> - **`gap: {x:10}` 부분 객체는 NaN 좌표를 만든다**(스키마 합법, 진단 0건).
> - **`+N` 뱃지의 N 정의가 3자로 갈린다** — 구현=직계 자식 수, 03-ux §5.2=숨은 자식 수, 02-boxmodel §4=자손 리프 수.

**스펙↔엔진 불일치 정리 (#17 #19)**: 정찰이 찾은 것 중 인스펙터 진행을 막는 것들을 먼저 닫았다.

- **padding 키 불일치는 구현이 틀린 것이었다** — 문서 계약 두 곳(01-schema §2 표 + JSON 스키마)이 `{top,right,bottom,left}` 로 일치하는데 `normalizePadding` 이 `{t,r,b,l}` 을 읽어 스키마대로 쓴 패딩이 **진단 없이 무시**됐다. 문서 표기를 읽도록 고치고 내부 `{t,r,b,l}`(content-box)은 유지 — 두 표기는 의도적으로 다른 층이다. 근거로 쓰일 수 있던 02-boxmodel 의 `{t,r,b,l}` 스케치는 **폐기된 초안**이라(같은 블록의 `sizeMode`·`minSize`·`maxAutoWidth` 가 최종 스키마에 없고 `header.place: border` 는 R14 가 폐기) 그 절에 계약이 아니라는 경고를 달았다. 함께: 부분 지정 허용(스펙 명시) + `defaults.layout.padding` 이 객체일 때 통째로 버려지던 것.
- **`header.place: "outside"` 겹침** — layout 은 outside 를 존중해 헤더 높이를 예약하지 않는데(첫 자식이 상단 padding 위치) `ContainerNode` 가 place 를 무시하고 박스 안쪽에 헤더를 그려 자식을 덮었다(row 컨테이너 실측 14px). 헤더를 박스 위로 올렸고 `HEADER_HEIGHT` 30→28 로 layout 의 `HEADER_LINE_H` 와 맞췄다. 픽스처 `cloud` 가 이 표기를 쓴다 — 실브라우저에서 박스 밖으로 나간 것 확인. (겹침이 픽스처에서 안 보였던 이유: free 모드 + ELK 배치라 231px 여유가 있었다. 실패 조합은 `row`+`outside` 다.)
- **`layout.align` 기본값**: 문서 "center" vs 엔진 "start" → **문서를 고쳤다**. 엔진을 바꾸면 기존 문서 렌더가 전부 움직이고(결정성 해시·SVG 골든) center 를 요구하는 R 결정이 없다. grid 가 align 을 무시하는 것도 표에 명시.
- **`layout.justify` 는 레이아웃이 전혀 읽지 않는다** → 표에 미구현 명시, 구현은 별건(#22). 고정 size 컨테이너에서만 의미가 생기는데 Step 3a 가 그 조합을 열었다.

**노드 인스펙터 Step 3b (컨테이너 `레이아웃`)**: mode 세그먼트(자유/행/열/격자) + gap·padding + align. 리프에는 섹션을 그리지 않는다(W304).

**병합이 필요한 첫 사례**라 `mergeInto` 를 신설했다 — `node.set` 이 최상위 키를 통째 교체하므로 컨트롤 하나가 자기 키만 보내면 형제 키가 사라진다. `undefined` 는 키 삭제이고(스프레드로는 표현 불가 — 키가 `undefined` 로 남아 소스에 `null` 이 나간다) 결과가 빈 객체면 필드를 지운다. 03-ux §1.5 가 "남은 절반은 병합" 이라고 예고해 둔 자리다.

**`격자` 전환 시 `cols` 를 함께 쓴다** — 이것이 이 단계의 핵심 위험이었다. cols 없는 grid 는 커밋 순간엔 조용하고 다음 로드에서 E101+E104 로 scene 이 null 이 된다. 기본값은 `⌈√자식수⌉`. 스토어 테스트가 **소스를 재검증**해서 지킨다(dispatch 진단만 보면 못 잡는다 — 그래서 "cols 없이 쓰면 깨진다" 는 반대 테스트도 함께 두었다).

실브라우저 확인: `svcs`(행, gap 20) → 격자 전환 → cols=2 자동 기입 + **gap 20 보존** + 자식이 2×2 로 재배치 + 진단 0 → 자유 전환(layout 삭제) → undo 1회로 격자+cols+gap 복귀. grid 에서 align 세그먼트가 숨는 것과 리프에 섹션이 없는 것도 확인.

**접기 기본값 (Step 3b 후속)**: §10.1 과 §1.5 가 충돌한다고 봤는데 **다시 읽으니 충돌이 아니었다** — §10.1 은 *캔버스* 제스처(세션), §1.5 는 *인스펙터* 의 문서 **기본값** 토글이다. 같은 이름의 두 다른 기능이라 둘 다 그대로 구현했다.

실제 문제는 더 좁았다: 세션 오버라이드가 우선순위 최상위라(R20) 한 번 토글한 노드는 문서 값을 고쳐도 화면이 안 바뀌고, 세션 값을 **지우는 경로가 아예 없었다**(설정·읽기만).

> [!note] 세션 값을 문서 편집의 부수효과로 지우지 않기로 정했다
> 지우는 쪽이 편해 보이지만 이 시나리오에서 틀린다 — **펼쳐서 안을 들여다보며 작업 중인 컨테이너에 "기본은 접힘" 을 설정했다고 화면이 닫히면 안 된다.** 기본값은 *다음에 열 때* 에 대한 것이다. 대신 실효 상태와 출처를 표기하고(`지금은 접힘 ← 세션`), **세션 값일 때만** `세션 값 지우기` 를 명시적 액션으로 준다(뷰 값은 뷰 편집 소관). 스토어에 `clearSessionCollapse` + `collapseOrigin` 추가 — 둘 다 문서를 건드리지 않아 dirty·히스토리를 만들지 않는다.
>
> `펼침`(=false)은 필드 삭제로 투영한다 — 픽스처의 `collapsed: false` 는 사람이 쓴 줄이라 재선택이 지우면 안 된다. **같은 패턴 네 번째**(부착변 auto, label "", size auto, collapsed false)라 이제 기계가 다 갖춰져 있어 투영 한 줄로 끝났다.

실브라우저 4단계 추적: 세션으로 접음(`← 세션` + 버튼 등장) → 문서 기본값을 `접힘` 으로(**화면 불변**, 출처 여전히 세션) → `세션 값 지우기`(출처·버튼 사라지고 문서 값으로 접힘 유지) → `펼침`(즉시 펼쳐지고 자식 4개 복귀). 가리는 게 없으면 문서 편집이 바로 반영되는 것까지 확인.

**리사이즈 핸들 (§3.2)**: RF 의 `NodeResizer` 로 붙였다. 핸들 인터랙션은 라이브러리가, **정책은 스튜디오가** 판단한다 — 리프 8핸들 / 고정 컨테이너 모서리 4만 / auto·접힌 컨테이너 없음 + 안내 툴팁.

배선 구조: 노드 컴포넌트는 **스토어를 모른다**. Canvas 가 `data.resize`(하한)를 선택된 노드에만 주입하고(`selected` 를 주입하는 것과 같은 자리), 결과는 RF 가 `onNodesChange` 의 `dimensions`/`position` 변경으로 흘려보낸다(`resizing: true` = 드래그 중, `false` = 종료). 드래그를 `onNodeDrag`/`onNodeDragStop` 로 받는 것과 같은 구조다.

**하한을 인스펙터 입력과 공유**하려고 `nodeSizeBounds.ts` 로 뽑았다(리프 8px, 컨테이너는 자식 bbox = R16). 두 입력 경로가 갈라지면 한쪽으로 들어온 값이 다른 쪽 규칙을 우회하는데 size 에는 진단이 없어 UI 가 유일한 방어선이다. 실측: 컨테이너를 자식보다 작게 끌면 정확히 자식 bbox(988×340)에서 멈춘다.

원점이 움직이는 핸들(상·좌)은 `position` 도 함께 커밋한다 — **부모가 좌표를 존중할 때만**(row/column/grid 부모는 W303 로 무시하므로 죽은 값을 쓰지 않는다). 크기+좌표는 배열 dispatch 로 묶어 undo 1회에 함께 되돌아간다(실측 확인).

> [!note] 실브라우저에서 잡은 것 — 컨테이너 핸들이 전혀 안 잡혔다
> `ContainerNode` 의 루트가 `pointer-events: none` 이라(내부 빈 영역이 pane 으로 투과되어야 한다) 자손인 핸들이 그것을 물려받았다. 리프는 루트가 none 이 아니라 증상이 없어서 리프만 테스트했으면 놓쳤다. 핸들 스타일에 `pointerEvents: "auto"` 를 명시해 해결.
>
> 같은 검증에서 **인스펙터 패널이 우측 핸들을 가리는 것**도 발견했다(플로팅 오버레이 `zIndex: 20`) — 오른쪽 끝 노드는 선택하는 순간 자기 핸들이 가려진다. 리사이즈 결함이 아니라 패널 배치 문제라 별건으로 다뤘고(아래) 해결됐다.

**인스펙터 도킹 (§1.1)**: 플로팅 오버레이를 **캔버스 오른쪽에 나란한 304px 컬럼**으로 옮겼다. 위 리사이즈 검증이 실제 조작을 막는 것을 확인해서 바로 이어 처리했다 — §1.1 이 처음부터 나란한 컬럼으로 그렸고 오버레이는 v1 축소 구현이었다.

`Mod+Alt+B` / 툴바 `인스펙터` 버튼으로 접히고 접힘 상태는 localStorage 에 남는다(§1.1 규정). 접히면 0px 이고 아이콘 스트립이 없어 복원 경로는 그 둘뿐이다.

**선택이 없어도 컬럼을 유지한다** — 선택 여부로 컬럼을 넣고 빼면 캔버스 폭이 매 선택마다 바뀌어 다이어그램이 좌우로 흔들린다. 선택은 보기를 옮기는 조작이 아니다. 무선택 상태에는 안내를 띄운다(§1.5 의 문서 편집 모드는 미구현). 패널 헤더 `✕` 는 **선택 해제**로 의미를 좁혔다(컬럼 접기와 구분).

실측: 캔버스 0–428 / 컬럼 428–733(305px), 인스펙터가 더 이상 캔버스의 자손이 아님 · 캔버스 안 노드의 **8핸들 전부 클릭 가능**(이전엔 우측 3개가 패널에 막혔다) · 접으면 캔버스가 전폭(733) 차지 · 리로드 후에도 접힘 유지 · `Mod+Alt+B` 로 복귀. 엣지 선택도 같은 컬럼에 뜬다.

남은 성질(정상): 노드가 캔버스 오른쪽 경계를 넘어가 있으면 그쪽 핸들은 못 잡는데, 이건 **노드가 화면 밖**인 것이라 팬하면 된다(왼쪽·위쪽 경계와 같다) — 선택이 만들어내던 가림과는 다르다.

**하단 상태바 (§1.6)**: 좌(커서 좌표·선택·줌) │ 중앙(검증 상태, 클릭 → 진단 패널) │ 우(파일 감시·저장 상태·현재 뷰). `진단 N` 을 툴바에서 옮겨 혼잡을 덜었다.

**스펙 항목 두 개는 일부러 뺐다** — 실체가 없어서다(아이콘·justify 때와 같은 판단): `스냅: 8px` 토글은 **전역 스냅 설정이 없고**(waypoint 드래그의 8px 는 그 편집기 상수), `포커스 모드` 는 `viewState.focus` 를 **아무도 읽지 않는다**(N-hop 포커스 미구현). `줌 %` 클릭 메뉴도 미구현 — RF 뷰포트 명령형 조작 통로가 필요하다.

커서·줌은 RF 내부값이라 **전용 초소형 스토어**로 받는다(`canvasReadout.ts`) — App state 나 editorStore 에 올리면 마우스를 움직일 때마다 캔버스가 함께 리렌더된다. 좌표는 정수로 접어 알린다.

> [!warning] 같은 검증에서 좁은 폭 결함 3건을 잡았다
> 1. **툴바 버튼이 겹쳐 클릭이 엉뚱한 버튼에 들어갔다** — 툴바는 `overflowX: auto` 로 스크롤하도록 설계됐는데 버튼에 `nowrap` 이 없어 글자가 줄바꿈되고, 그러면 버튼 높이가 헤더(48px)를 넘어(실측 `y:-5, h:58`) 이웃을 덮었다. 뷰 칩을 누르면 `숨김` 이 눌렸다.
> 2. **뷰 칩 컨테이너가 자기 자식을 클립했다** — 헤더와 칩 컨테이너가 **둘 다** 가로 스크롤러라, 밖으로 밀린 칩이 rect 는 있는데 hit-test 가 안 됐다. 스크롤러를 헤더 하나로 통일.
> 3. **캔버스가 107px 까지 눌렸다** — 인스펙터(304) + 진단(320)이 둘 다 열린 733px 뷰포트에서. `minWidth: 320` 하한으로 완화하고, §1.1 이 규정한 좁은 폭 크롬 접힘은 #26 으로 등록.
>
> 1·2 는 스펙 최소폭(1280) 미만에서만 났지만 **내 검증을 계속 방해했다** — 뷰 전환 클릭이 안 먹는 것을 처음엔 상태바 버그로 의심했다. 1440×900 에서 전부 정상 동작 확인(캔버스 1135 + 컬럼 305, 툴바 넘침 없음).

**소스 패널 1단계 (§2.1)** — 읽기 전용 + 실시간 동기화. `Mod+\` / 툴바 `소스` 버튼 토글(localStorage 유지), **캔버스 영역 안** 우측 도킹(§1.1 대로 — 인스펙터는 그 바깥 컬럼), 캔버스 셀의 40%. CodeMirror 6 + YAML 하이라이트 + 라인 넘버 + 접기 거터(스펙이 지정한 스택).

이 단계가 값이 있는 이유: 스토어가 이미 모든 편집을 `applyOpsToSource` 로 소스에 최소침습 반영하므로(P1 — 소스가 정본) **비추는 것만으로 "캔버스를 만지면 YAML 이 이렇게 바뀐다" 가 화면에서 실증된다**. 실측: 노드 크기를 `지정` 으로 바꾸자 그 노드의 flow map 줄에 `size: {w: …}` 가 그 자리에 나타나고 undo 하면 사라진다(소스 줄 수 0 → 1 → 0).

읽기 전용은 `EditorState.readOnly` 와 `EditorView.editable` 을 **둘 다** 끈다 — readOnly 만 끄면 캐럿·선택이 살아 편집 가능한 것처럼 보이고, editable 만 끄면 프로그램적 트랜잭션이 통과한다(소스를 밖에서 갈아끼우므로 그건 필요하다).

> [!warning] ⚠️ 위 문단은 **승계됨** (2026-07-29, `afc779c`) — 지금은 `editable` 을 건드리지 않는다
> §2.2 역방향이 붙으면서 근거가 무효가 됐다: 캐럿이 **살아 있어야 하는 기능**이 됐고, `editable: false` 는 포커스를 막아 그것을 죽인다. 현재 잠금은 `readOnly` + `transactionFilter` + history 키맵 제거의 3겹이다 — 자세한 근거는 아래 §2.2 절과 `SourcePanel.tsx` 의 `editableExt` JSDoc.

> [!note] 검증 도구 한계 하나
> 브라우저 자동화의 `cmd+backslash` 는 keydown 을 **`key: ""`** 로 보낸다(실측) — 그래서 실키로는 `Mod+\` 를 시험할 수 없었다. 합성 이벤트(`key: "\\"` 한 글자)로 토글·localStorage 반영을 확인했다. 처음엔 내 핸들러 버그로 의심했는데 **내 테스트 문자열이 백슬래시 2개**였던 것이 원인이었다.

**선택 동기화 캔버스 → 소스 (§2.2 절반)**: 노드·엣지를 선택하면 그 정의 블록이 선택색 8% 틴트 + 라인 좌측 바로 칠해지고 첫 줄로 스크롤된다. 컨테이너는 자손까지 한 블록(실측: `svcs` → 10줄, 자식 `chat` 까지). 엣지는 EdgeString 줄.

**source map 을 io 공개 API 로 뽑았다** — `buildSourceMap(source) → {nodes, edges}`. io 가 이미 패치용으로 `Node.range` 를 다루므로 새로 만든 건 얇은 래퍼뿐이고, 엣지 키를 `deriveEdgeId`(R26)와 같은 규칙으로 만들어 scene/model 의 EdgeId 와 그대로 맞물린다.

> [!warning] 범위 경계에서 실브라우저가 잡은 결함
> `range[1]`(value-end)은 **배타**이고 블록 노드에서는 **줄바꿈 뒤**를 가리킨다. 그대로 `lineAt(end)` 하면 다음 줄이 잡혀 **하이라이트가 형제로 번진다** — `svcs` 를 고르면 형제 `sso` 까지 칠해졌다(11줄). 한 글자 물려서 마지막 줄을 구해 고쳤고(10줄), io 테스트가 이 성질(`fixture[end-1] === "\n"`)과 형제 비포함을 못 박았다.
>
> `range[2]` 를 썼다면 뒤따르는 주석·빈 줄까지 포함돼 더 크게 번졌을 것 — 처음부터 `range[1]` 을 고른 이유다.

~~**반대 방향(소스 커서 → 캔버스)은 미구현** — 읽기 전용(`editable: false`)이라 캐럿이 없고 커서 이동 이벤트가 없다. 소스 편집 단계에서 함께. 그래서 §2.2 의 `origin: 'sync'` 루프 방지도 아직 불필요하다(한 방향뿐).~~ → **승계됨**: `2bbbc34` 에서 역방향 구현, `afc779c` 에서 마감(아래 §2.2 절). 루프 방지는 패널 안 1회성 플래그(`selfSelectRef`)로 구현돼 있다.

**소스 편집 파이프라인 (§2.1 3단계)**: 텍스트 변경 → 400ms debounce → `io.checkSource`(파스+스키마 검증, 진단 위치까지 해석) → 성공 시 `store.applySourceEdit` 커밋, 실패 시 노란 배너 + lint 거터 마커 + 상태바 `소스 오류 N`. 헤더에 `읽기전용 잠금`·`캔버스에 적용`.

핵심 결정 — **깨진 소스는 스토어에 아예 들어오지 않는다**(후보는 에디터에만). §2.1 문면("캔버스는 마지막 유효 상태 유지")보다 강한데, 스토어 `source` 가 항상 유효해야 저장이 못 여는 파일을 쓰지 않는다. 이 세션에서 실측한 "잘못된 값 → 다음 로드에서 scene=null + 회복 불가" 의 소스 편집판 원천 차단이다.

부수 수정 2건:
- 히스토리에 **`source` 종류 신설** — reload 스냅샷과 같은 형태지만 undo 의미가 다르다(reload-undo 는 R32 충돌 배너 발동, 내 타이핑 undo 는 평범한 되돌리기). 실브라우저에서 무충돌 확인.
- **dirty 가 소스 문자열도 본다**(`savedSource` OR) — docHash 만 보면 주석만 고친 편집이 "저장됨" 으로 보이고 외부 변경이 그 편집을 조용히 덮는다.
- 전역 단축키 가드에 `isContentEditable` 추가 — CodeMirror 는 contenteditable 이라 기존 INPUT/TEXTAREA 가드에 안 걸려, 에디터 안 Mod+Z 가 스토어 undo 로 가 문서를 통째로 갈아치웠을 것.

실브라우저(실타이핑): "FastAPI"→"TurboAPI" 400ms 후 캔버스 갱신 / "[" 로 파괴 → 배너+마커 2+상태바 카운트+캔버스 유지(스토어 진단은 "✓ 스키마 통과" — 후보와 분리) / 스키마 오류 경로(id 키 소실)도 동일 거부 / 에디터 안 Cmd+Z 는 CM 히스토리 처리 / 에디터 밖 undo 무충돌 원복 / 잠금 시 편집 차단 / 타이핑 즉시 "저장 안 됨"(후보 dirty) + "미적용 소스 오류 N".

> [!warning] 적대 검증 라운드 — 생존 8건 전부 수정
> 워크플로 리뷰(5렌즈 41발견 → 검증 9건 완료·11건 한도 사망)의 생존 발견과 자체 확정분을 반영했다. 핵심 4건:
> 1. **checkSource 가 validate 의 TypeError 전파** — `to` 없는 객체 엣지(흔한 타이핑 중간)에서 파이프라인 침묵 사망. io try/catch + applyNow 방어층. validate 자체는 #30.
> 2. **미커밋 후보 × 외부 변경 = 무경고 타이핑 파기** — R32 의 대칭 구멍. `setEditingCandidate` 로 dirty 합산 → 충돌 배너. 스토어 테스트로 고정.
> 3. **에디터 안 Cmd+S → 브라우저 '페이지 저장'** — isContentEditable 가드가 전역 단축키까지 삼켰다. z 만 에디터에 넘긴다.
> 4. **CM 히스토리 오염** — 스토어→에디터 교체가 undo 로 부활 가능했다. addToHistory:false + storeSync 주석(userEvent 허용목록 → 반전 방식, toggleComment 누락 해소).
> 그 외: §7.1 히스토리 합류(2초 burst = 1건, 스펙 원문 확인) · 기존 문법 오류 기준선 강등(중복 키 파일 편집 가능) · R4 #tag 소실 차단 · 커밋 비동기 창 자기-클로버(appliedRef) · stale 응답 가드 · 매 커밋 강제 스크롤 분리 · 배너 §2.1 우상단 이동(충돌 배너 겹침 해소) · 상태바 "미적용 소스 오류 N" 스코프 명시.
>
> **환경 노트**: CM 의 scrollIntoView 는 measure 단계(rAF)라 자동화 패널(히든 탭, rAF 정지)에서 발화하지 않는다 — RF 엣지 마운트와 같은 ENVIRONMENT-BLOCKED 부류. 한 번 오진해서 rAF 분리 "수정" 을 넣었다가 원인 확정 후 되돌렸다. 스크린샷 촬영이 패널을 렌더시키는 순간 rAF 가 흘러 스크롤이 실행되는 것으로 검증.

**§2.2 역방향 (소스 캐럿 → 캔버스 선택)**: 캐럿 이동 → 150ms debounce → `io.findSpanOwner` → 캔버스 선택. 양방향 선택 동기화 완료.

핵심은 **"가장 안쪽"** 이다 — 컨테이너 span 이 자손을 통째로 감싸므로 단순 포함 판정은 늘 최상위 컨테이너를 준다(실측: 4중 포함된 `shop` 줄 → 리프 선택). 루프 차단은 **스크롤만** 막고 하이라이트는 갱신한다(안 막으면 블록 중간에 캐럿을 둘 때마다 첫 줄로 되감겨 아래쪽 편집 불가. 실측: 10줄 하이라이트 + scrollTop 768 불변).

> [!warning] 적대 검증 라운드 — 생존 findings 반영
> 1. **하이라이트는 줄 단위, 역해석은 문자 단위** 라는 비대칭이 실사용을 깼다 — span 이 YAML 값 범위라 `- ` 불릿·들여쓰기·꼬리 주석이 밖이어서, 하이라이트된 줄 안에서 `Home` 을 누르면 선택이 풀리거나 부모로 튀었다(픽스처 정의 **32개 전부**, 엣지는 Home·End 양쪽 — 엣지는 감싸는 컨테이너가 없어 더 심했다). 규칙을 **줄 특이성 우선, 그 안에서 문자 히트**로 재정의했다. 문자 히트를 먼저 보면 자식의 불릿이 부모 문자 범위 안이라 부모가 이겨 버린다(실측: `- id: svcs` Home → `app-server`). 회귀 가드로 모든 정의의 Home 을 훑는다.
> 2. **`origin` 을 선택 상태에 얹으면 억제가 영구화** — 캐럿으로 고른 노드는 패널을 닫고 다시 열어도 스크롤이 차단돼 하이라이트가 화면 밖에 남았다. 패널 안 **1회성 플래그**로 옮겼다(실측: 캐럿 선택 0 유지 → 재열기 1034 스크롤).
> 3. **중복 억제 비교의 도메인 불일치** — 좁히기 **전** owner 와 좁힌 **후** 선택을 맞대서, 접힌 서브트리 안에서는 비교가 영구히 실패해 150ms 마다 재선택·리렌더가 나갔다. 좁히기를 패널로 들여(`narrowTarget` prop) 같은 도메인에서 비교한다.
> 4. **잠금이 §2.2 의 절반을 죽였다** — `editable:false` 가 contenteditable 을 떼 포커스가 없어 키보드 이동 불가 + 네이티브 캐럿 비가시. 1차 수정(`drawSelection()`)은 **리뷰가 CDP 로 실측해 무효 판정**했다(CM 은 `.cm-cursor` 를 `.cm-focused` 아래에서만 드러내고, `editable:false` 가 포커스를 막으므로 `display:none`). 못 지키는 약속을 주석에 쓴 셈이라 걷고, **`readOnly` 만 켜는 쪽으로 뒤집었다** — 캐럿이 살아 있어야 하는 기능이 생겼으니 원래 근거("편집 가능해 보인다")가 무효가 됐다.
> 5. **잠금이 `undoSelection`(`Mod+U`)으로 샜다.** 여기서 내가 한 번 틀렸다 — 처음엔 "`undo` 가 readOnly 를 안 검사한다" 고 결론내고 그 근거로 `transactionFilter` 를 넣었는데, 리뷰가 dist 를 들이대 **거짓**임을 보였다(`cmd(side, selection)` → `if (!selection && state.readOnly) return false`, `undo = cmd(0, false)`). 내가 측정한 3670 → 3668 은 CM undo 가 아니라 **툴바(스토어) undo** 가 소스를 되돌리고 그것이 동기화로 들어온 것이었다(오귀인 — 같은 오귀인을 다른 테스트에서는 이미 진단했는데 이 테스트에 적용하지 못했다).
>    진짜 구멍은 `undoSelection = cmd(0, **true**)` 다: `!selection` 이 거짓이라 **readOnly 게이트를 지나가고**, history 의 `pop` 이 `filter: false` 로 트랜잭션을 만들어(`@codemirror/*` 전체에서 이 escape hatch 를 쓰는 유일한 곳) **transactionFilter 도 지나간다**. 실측: 편집 후 **선택 변경 없이** 잠그고 `Mod+U` → 3673 → 3670(편집 소실). 선택 변경이 한 번 끼면 `pop` 이 선택 전용 분기로 빠져 안 새므로 실클릭으로 포커스를 준 첫 시도에서는 재현되지 않았다 — 그래서 리뷰의 기제 분석이 내 측정보다 정확했다.
>    막는 방법도 바꿨다: 필터는 history 를 **구조적으로** 못 잡으므로 **잠금 중 history 키맵을 아예 뺀다**(입구 차단). 필터는 남겨 두되 역할을 정직하게 좁혔다 — readOnly 를 검사하지 않는 *프로그램적* dispatch 에 대해 잠금 불변식을 강제하는 겹이다. 실측: `Mod+U`·`Mod+Z`·`Mod+Shift+Z`·`Mod+Y` 전부 문서 불변.
> 5b. **그 대가로 `Mod+Z` 가 죽은 키가 됐다** — CM 은 readOnly 라 처리하지 않고, App 의 전역 가드는 contenteditable 이면 undo 를 CM 에 양보해서 아무도 처리하지 않았다(리뷰 실측). 잠금 중에는 양보하지 않도록 `data-af-locked` 를 읽게 했다 — 잠금 중 문서 되돌리기의 유일한 의미는 스토어 undo 다. 실측: 3670 → 3667, 잠금 유지.
> 6. 미룬 역해석이 외부 리로드 후의 캐럿을 해석해 선택을 푸는 경로 — 플래그만 지우면 **이미 큐에 있는 타이머가 빠져나간다**. 타이머까지 취소한다. 인스펙터 blur 커밋이 17~22ms 라 캐럿 debounce 150ms 보다 항상 먼저 도착해 **상시 경로**였다(클릭 한 번으로 재현).
> 7. **전문 교체가 캐럿을 보존한다** — 교체는 캐럿을 0번으로 되감아, 캔버스·인스펙터에서 한 글자 고칠 때마다 소스를 읽던 자리가 파일 맨 위로 튀었다.
> 8. **뿌리는 전문 교체였다 — 최소 연속 구간으로 바꿨다.** ①②③ 이 한 줄에 꿰인다: 전문 교체는 CM 이 캐럿을 매핑할 수 없어 0번으로 되감고 → ① 절대 오프셋 복원이 필요해졌고 → ② 그 clamp 이 `source.length` 를 써서 **CRLF 문서에서 앱을 죽였고**(문서 밖 anchor → 동기 RangeError → 빈 `#root` + 미저장 소실) → ③ 그 위험 때문에 in-flight 캐럿 타이머까지 취소했더니 **§2.2 클릭을 상시 경로에서 삼켰다**(리뷰가 high 로 잡음). 최소 구간이면 CM 이 캐럿을 스스로 매핑하므로 ①②③ 이 전부 사라진다. `minimalChange` + 테스트 7건(무작위 300건 포함).
>    실측: 캐럿 63줄 + 툴바 undo(3681 → 3667) → 캐럿 2266 → **2252**(삭제분만큼 정확히 이동, clamp 보다 정확) / 라벨 편집 후 Enter 없이 `crm` 줄 클릭 → **선택이 crm 으로 따라온다**(삼킴 해소) / 잠금 중 `Mod+U` 3672 불변(누출 차단 유지) · `Mod+Z` 는 설계대로 스토어 undo.
> 9. **`appliedRef` 는 1회용이다** — 안 비우면 스토어 소스가 그 텍스트와 다시 같아질 때 교체가 스킵돼 에디터가 낡은 내용을 무기한 표시한다(리뷰 지적).
>
> CRLF 가 드러낸 더 넓은 문제(편집기↔스토어 문자열 동일성 가정)는 줄바꿈 정책 결정이 먼저라 #32 로 등록.
>
> 부수: `typecheck` 스크립트가 studio tsconfig 를 빼먹어 부분 검사였다(`verify` 는 둘 다 본다) — 함정이라 범위를 맞췄다.
>
> 별칭 노드(`- *alias`)가 source map 에 아예 없어 양방향 동기화가 안 되는 건은 기존 앵커 정책 미결(#9)의 영역이라 그쪽에 기록했다 — `checkSource` 도 조용히 통과시킨다.
>
> **환경**: CodeMirror **확장 집합 변경은 HMR 로 반영되지 않는다** — `[]` deps 로 한 번 만든 EditorView 가 옛 `updateListener` 클로저를 그대로 갖는다. 이것 때문에 "캐럿 동기화가 아예 안 된다" 로 30분 오진했다(하드 리로드 후 정상). 또 자동화 콘솔 리더가 모든 메시지를 2회 보여줘 "이중 실행" 으로 한 번 더 오진했다(`[vite] connected` 도 2회, viewTag 동일).

**화면에 없는 것은 고르지 않는다**(`selectionVisibility.ts`) — 캔버스 클릭 경로에서 공짜였던 "선택은 화면에 있다" 불변식이 소스 경로에서 깨졌다. 실측 유령 상태: 조감도 뷰에서 접힌 `svcs` 의 자손 `shop` 줄 클릭 → 상태바만 "노드 1개 선택", 링·인스펙터·핸들 전무. 정의의 **현재 캔버스 대리자**로 좁힌다 — 노드는 가장 가까운 보이는 조상(접힘 승격의 역), 엣지는 병합된 경우 `SceneEdge.sources` 로 역추적. 실측으로 알게 된 것: 승격만 된 엣지는 id 가 그대로라(`svcs->apigw~0` → from/to 만 변경) 대체가 불필요하고, 병합은 두 엣지가 같은 컨테이너로 승격될 때만 일어난다(픽스처에 없어 합성 문서로 테스트). 접힌 컨테이너 내부 엣지는 대리자가 없어 선택 해제.

미커밋 후보가 있으면 map 이 캐럿과 어긋나므로 역해석을 **미루고** 커밋 후 처리한다. 부수 효과가 옳게 나왔다 — 소스에서 id 를 개명하면 선택이 개명된 노드를 따라간다(실측 `blog`→`magazine2`). 마운트만으로는 역해석하지 않는다(패널 열 때 캐럿 0번이 정의 밖이라 캔버스 선택이 조용히 풀린다). 정의 밖(`meta:`/`version:`/빈 줄)은 선택 해제 — 캐럿 ⇒ 선택 매핑을 전사로 유지하는 선택. 카메라 동기화는 스펙이 기본 off 이고 설정 UI 가 없어 미구현(현 동작이 곧 off).

**팔레트 1단계 (§1.1 w=248 · §1.3 탭A `기본`)**: 좌측 컬럼(Mod+B, localStorage, 툴바 복원 버튼) + 항목 5개(빈 노드 / 컨테이너 free·row·column·grid). **이게 없던 동안 노드를 추가하는 유일한 방법이 소스 직접 타이핑이었다** — 캔버스에 생성 진입점이 아예 없었다.

클릭 = 뷰포트 중앙(좌표 없으면 ELK 가 어딘가에 놓아 "어디 갔지" 가 된다), 드래그 = 드롭 위치(HTML5 DnD, 화면→flow 좌표 변환은 provider 안의 캔버스가 담당). **컨테이너 위 드롭 = 그 자식** — 드롭 지점을 담는 최소 면적 컨테이너를 고르고 좌표를 부모 content-box 상대로 변환(R10). 접힌 컨테이너는 대상 제외(안 보이는 곳에 만들지 않는다). **자동배치(row/column/grid) 부모에는 position 생략** — 무시될 필드로 문서를 더럽히지 않는다. id 충돌 시 `-2` 부여, 생성 직후 선택.

실측: 클릭 → 뷰포트 중앙(345,406 vs 노드 342,426) / `svcs` 드롭 → 소스의 `svcs.children` 에 `chat` 다음 삽입 + 컨테이너 폭 176→219 + `position` 없음(`mode: row`) / 진단 0 / undo 복귀. 테스트 10건(순수 헬퍼 + `node.add` 왕복 + R10 좌표 + 중복 id + undo).

> [!warning] 정리 리뷰(4렌즈)가 기능 결함 2건 + 테스트 구멍 1건을 잡았다
> - **빈 컨테이너에 아무것도 넣을 수 없었다** — `resolve` 는 `children.length > 0` 일 때만 `isContainer` 를 세우므로(실측: 팔레트 컨테이너 5종 전부 false), 그 플래그로 드롭 대상을 판정하면 자기가 만든 컨테이너가 쓸 수 없다. 판정을 "컨테이너를 **선언**했는가"(children 키 유무)로 바꿨다.
> - **`variant: band` 는 컨테이너용이 아니었다** — 내장 컨테이너 variant 는 `container` 다(`band` 는 틴트 fill opacity 0.5). 픽스처의 밴드 사용과 혼동했다.
> - **내 회귀 테스트가 정책이 막으려는 동작을 고정했다** — 정책 조립을 App 컴포넌트에 두니 테스트가 op 를 손으로 만들며 row 컨테이너에 `position` 을 써 넣었고, `dispatch` 는 validate 를 다시 안 돌려 W303 없이 초록불이었다. `planNodeCreation` 순수 플래너로 뽑아 정책을 통과해 검증한다(같은 정책을 요구하는 미구현 기능 4개 — reparent·아웃라인 재부모화·복제·그룹으로 묶기).
>
> 정리: "부모가 자식 좌표를 무시하는가" 가 **네 곳에 두 가지 표기**로 있던 것을 `core.ignoresChildPosition` 으로 모았다 — 여집합(`!== "free"`)이 엔진(`mode === "free" ? placeFree : placeManual`)과 맞는 표기이고, 열거 표기는 오타 mode 를 놓쳐 진단만 침묵했다. DnD MIME 계약을 컴포넌트에서 `nodeCreation.ts` 로 옮겨 Canvas→Palette 의존 제거. 팔레트를 `memo` + 콜백 안정화(드래그 중 60프레임/초 리렌더 — 항목 5개면 무해하지만 카탈로그 수백 개면 프레임 낭비). 뷰포트 중심 getter 를 렌더 대입 → effect 1회 등록으로 바꾸고 DOM 읽기 제거(RF 스토어의 transform/width/height 사용). hover 는 CSS 로(`:focus-visible` 이 생겨 키보드 피드백도 함께).
>
> 후속 등록: #34 자동배치 드롭의 삽입 인덱스(02-boxmodel §39) · #35 layout `contentOffset` export + studio 미러 제거 · #36 패널 상태 uiStore 통합(#26 선행조건).

**자동배치 컨테이너 드롭 = 삽입 인덱스 (02-boxmodel §39 · §132 — 백로그 #34)**: `autoInsertionIndex`(`apps/studio/src/components/insertionIndex.ts`) 신설. 그전까지 row/column/grid 부모 드롭은 `position` 을 **생략만** 해서 어디에 떨어뜨려도 **항상 맨 끝**에 붙었다. 이제 드롭 지점이 형제들 사이 어디인지가 `children` 순서로 들어간다 — `node.add` 의 `index` 인자를 처음으로 실제로 쓴다.

주축 방향 형제 **중점 비교**(§132). row=x, column=y, grid=행 밴드를 고른 뒤 그 행에서 x(행우선). 단순 스캔으로 충분한 근거는 `placeManual` 이 주축을 `pos += mainSize + gap` 으로만 누적해 **중점 수열이 문서 순서에 단조 증가**하기 때문이다 — `gap` 값을 몰라도 되고 gap 0 에서도 경계가 존재한다. 반환 계약은 `null` ⇔ 좌표 드롭 / `number` ⇔ 좌표 금지로 배타(§6 해결책 4).

세 가지가 설계를 결정했다:
- **정의가 아니라 관측으로 센다** — 배치 상수를 재계산하지 않고 배치된 형제 rect 중점만 본다. `contentOffset` 미러(#35)에 의존하지 않아 #34 와 #35 가 서로 독립이다(백로그의 "#34 하다 보면 좌표 변환을 또 만진다" 예상은 auto 경로엔 해당하지 않았다).
- **뷰로 숨은 형제도 센다** — layout 은 `ViewState` 를 모르므로 숨은 형제도 슬롯을 온전히 점유하고 문서 인덱스를 소비한다. 가시 자식만 세면 인덱스가 밀린다. 테스트가 `auth-view` + `others: hide` 로 이 경로를 고정한다.
- **반환값은 카운팅 산물이라 항상 `0…자식수` 정수** — `index` 는 그 범위와 범위 초과에서만 core(메모리)와 io(소스)가 일치하고 **음수에서 갈린다**(실측: core 는 `splice(-1)` 로 뒤에서 한 칸 앞, io 는 append → 진단 0건으로 doc↔source 어긋난 채 저장. 백로그 #11). 좌표 산술로 index 를 만들지 않으므로 그 정의역에 구조적으로 들어갈 수 없다.

실측(브라우저): `svcs`(row, 자식 중점 368/548/728/908)의 `blog`↔`wiki` 사이에 드롭 → `index 2` 로 그 자리에 꽂히고 인스펙터가 `좌표: 자동배치 — row 레이아웃이 관리(무시됨)`, 스키마 통과, 콘솔 오류 0. 테스트 +24건(507 통과).

> [!tip] 안전망 두 개를 함께 깔았다 — 둘 다 mutant 로 검증했다
> - **`layout` 에 grid 골든이 0건이었다.** 이 인덱스 역산이 layout 의 두 불변식(배열 순서 = 행우선 / 같은 행의 `rect.y` 완전 동일 = 셀 상단 정렬)에 얹혀 있는데, layout 이 grid 를 조용히 바꾸면 **studio 의 인덱스만 틀어지고 아무 테스트도 울지 않는다**. `layout.test.ts` 에 골든 추가(cols 2·gap 10·키 다른 셀 혼재).
> - **io 의 동치성 property 가 `index` 를 한 번도 생성하지 않았다** — `Cmd.j` 는 선언만 되고 아무도 읽지 않는 죽은 필드였고, 그래서 **중간 삽입 경로가 doc↔source 동치인지 확인된 적이 없었다**(append 만 훑었다). `node.add` 에 비음수 in-range 시드를 넣고, `svcs` 에 index 0~4 + 범위초과를 박는 결정론적 케이스도 추가했다. 검증: io 의 `addNode` 에서 `op.index` 를 떨어뜨리는 mutant 를 넣으면 결정론적 4건 + property(1회차에서 즉시)가 잡는다. index=4 는 append 와 같아 통과하는 것도 옳다.

> [!note] 범위 밖으로 남긴 것 — 백로그에 항목으로 올렸다
> **삽입선(placeholder line)이 여전히 없다.** §132 와 03-ux §3.4 가 2px 바를 요구한다 — 인덱스는 맞게 꽂히지만 예고가 없다. 팔레트는 HTML5 DnD 라 `dragover` 에서 `getData` 가 비어 어떤 항목인지 모르지만 **선 위치는 항목을 몰라도 그릴 수 있다**(이 함수를 그대로 재사용). 그리고 `containerAt` 이 가장 안쪽 컨테이너를 고르므로 **인덱스를 지정할 수 있는 영역은 헤더 밴드·패딩·형제 사이 gap 뿐**이다(자식이 컨테이너면 그 위 드롭은 자식 안으로 들어간다). 헤더 밴드가 전폭 삽입 자로 그 역할을 메우지만, 삽입선 없이는 사용자가 알 수 없는 규칙이다.
>
> `exclude`/`movingId` 파라미터를 **넣지 않았다** — #34 에 호출자가 없다. 대신 함수 주석에 `node.move` 의 off-by-one 계약(index 가 **제거 후** 리스트 기준이라 같은 부모 안에서 뒤로 옮길 때 한 칸 앞에 꽂힌다)을 경고로 박아 뒀다. 첫 소비자(캔버스 reparent)가 착지할 때 함께 설계할 것.
>
> 인접 1줄 수정 하나 포함: `containerAt` 이 **NaN 드롭점에서 모든 컨테이너를 통과시켜** 최소 면적 노드를 골랐다(경계 비교가 NaN 에서 전부 false 라 `continue` 하지 않는다). 삽입 인덱스가 그 부모 위에 얹히므로 함께 막았다.

**좌표계 계약을 한 곳으로 — `boxmodel.ts` (02-boxmodel §8 · §40 — 백로그 #35)**: `packages/layout/src/boxmodel.ts` 신설. `contentOffset(def, opts)` · `toParentRelative(parent, absolute, opts)` 를 `@archflow/layout` 이 export 하고 studio 미러(HEADER_LINE_H·SUBLABEL_EXTRA_H·DEFAULT_PADDING_FALLBACK·`headerHeight`·`contentOffset`)를 삭제했다.

> [!warning] 정리가 아니라 **결함 수정**이었다 — 미러 주석이 위험을 미래형으로 적어 놔서 놓치고 있었다
> 미러가 padding 기본값을 **16으로 하드코딩**하고 문서 `defaults.layout.padding` 을 읽지 않았다. 반면 layout 은 `toLayoutOptions(doc.defaults?.layout)` 로 그 값을 **쓴다**. 실측:
>
> | `defaults.layout.padding` | layout offset | 왕복 변환 | 커밋 후 |
> |---|---|---|---|
> | 미지정 / 16 | (16, 44) | (0, 0) ✓ | 제자리 |
> | **40** | (40, 68) | **(24, 24)** ✗ | (150,188) → **(174,212)** 점프 |
> | **`{top: 40, left: 8}`** | (8, 68) | **(8, 24) 어긋남** | 축마다 갈린다 |
>
> 그런 문서에서 자유배치 컨테이너 안 노드를 드래그하거나 팔레트로 드롭하면 **틀린 좌표가 파일에 쓰이고 다음 컴파일에 노드가 튄다**(02-boxmodel §6 S6-A). 미러 주석은 "`HEADER_LINE_H` 값이 바뀌면 drift 될 수 있음 — 알려진 한계" 라고 **상수 쪽으로만** 위험을 좁혀 놨는데, 실제 결함은 그 옆줄의 padding 출처였다. 픽스처 `defaults.layout` 이 `direction` 만 줘서 483건 전부 초록불이었다.

수정의 본체는 `layoutCache` 가 `opts` 를 rects 와 **짝지어** 보관하는 것이다 — 역변환은 그 rects 를 만든 것과 **같은** 옵션을 써야 하고, 따로 조립하면 같은 부류의 결함이 재발한다. 그래서 `contentOffset` 은 **기본값 인자를 받지 않는다**: 기본값이 있으면 이 실패 모드가 새 API 안에 그대로 남는다.

**거처는 layout 으로 정했다**(core 아님). 함수가 `NodeDef` + `normalizePadding` 밖을 안 써서 코드 사실은 core 를 가리키고 다섯 패키지가 전부 core 를 의존하지만, core 가 이기는 것은 렌더 패키지들이 이 함수를 쓸 때뿐이고 그들은 **다른 양**을 쓴다(아래). 실제 소비자는 {layout, studio} 이고 layout 이 이 함수가 뒤집는 배치를 소유한다. `boxmodel.ts` 를 elkjs 무의존 · `LayoutOptions` type-only 로 둬서 이관이 필요해지면 파일 이동으로 끝난다.

> [!note] `HEADER 28` 은 4곳이 아니라 **2 + 2(+1)** 이었다 — 절반은 합치면 안 된다
> - **좌표계**(합쳤다): `layout.ts` + studio 미러. 3분기(`show:false` → 0 / `outside` → 헤더분 0 / else `28 + sublabel?16`)까지 문자 그대로 같았고, 유일한 실질 차이가 **padding 출처 한 줄**이며 그 한 줄이 결함의 정확한 지점이었다.
> - **렌더**(남겼다 · 주석만 달았다): `export/src/util.ts` `HEADER_H`(SVG 스트립 rect·아이콘 중심·baseline) · `react` `ContainerNode.tsx` `HEADER_HEIGHT`(헤더 div 높이) · `react` `hitModel.ts` `headerHeight?`(프로덕션 호출자 **0**). 좌표계가 쓰는 값은 `headerHeight + padding.t`(기본 44)이고 렌더는 `headerHeight` 단독(28)이다 — 기본 padding 이 16이라 **실무에서 절대 일치하지 않는다**. 합치면 리팩터가 아니라 렌더 동작 변경이다(sublabel 컨테이너에서 밴드가 28→44 로 커지는데 아무 렌더러도 컨테이너 sublabel 을 그리지 않아 16px 빈 띠가 생긴다 → #40).
> - 그리고 **`export`·`react` 는 `@archflow/layout` 을 의존하지 않는다** — 추가하면 elkjs(1.6MB, top-level import)가 elk-free 패키지로 들어와 06-export 의 "ELK 전부 미포함" 예산과 충돌한다. 백로그의 "layout 이 export 하면 4곳이 모인다" 전제는 성립하지 않았다.
>
> 리포에 `dependency-cruiser`/`eslint-plugin-boundaries` 가 **없어서**(04-architecture 가 요구하는데 미설치) 잔류 3곳을 나중에 잘못 통합하는 것을 막는 자동 장치가 없다 — 세 파일에 각각 "왜 합치면 안 되는가" 주석을 달았고 `boxmodel.ts` 헤더가 경로째 열거한다.

테스트 +26(총 533): `boxmodel.test.ts` 17건(ELK 무의존 동기 수치 — padding 출처·헤더 3분기·§40 역변환·음수 미클램프·R17 반올림), `layout.test.ts` 에 **저장소 최초의 `layout(model, opts)` 호출**(그전까지 14개 호출이 전부 무인자라 `padding ≠ 16` 경로가 어느 패키지에도 커버가 없었다) + padding×헤더 8케이스 대칭 행렬, `editorStore.test.ts` 7건(왕복·축별·**커밋 멱등성**·최상위·sublabel·outside), 팔레트 왕복 1건. mutant 검증: `paddingOf` 를 하드코딩 16으로 되돌리면 **3개 파일 10건**이 잡는다(단위 5 · 스토어 4 · 팔레트 1). 골든·스냅샷·픽스처 무변경 — `padding` 키가 픽스처에 0건이라 구조적으로 변할 이유가 없다.

> [!note] 별건으로 승격한 것 — 백로그 #40·#41·#42
> 컨테이너 sublabel 을 아무 렌더러도 그리지 않는다(#40, 렌더/좌표 어느 쪽을 고칠지 결정 선행) · outside 헤더 레이블이 export 경계에 union 되지 않는다(#41, S8-C, 지금 안 잘리는 건 viewBox 여백 24 덕분인 우연) · 드래그 커밋에 `ignoresChildPosition` 가드가 없어 auto 부모에서 죽은 좌표가 남는다(#42, 리사이즈 커밋에는 있다 — 고무줄 노드 S6-A).
>
> 이미 사용자 파일에 들어간 잘못된 좌표는 **마이그레이션하지 않았다** — 수정 후 그 값은 더 큰 올바른 offset 으로 해석되므로 `padding ≠ 16` 문서의 노드가 한 번 눈에 보이게 이동한다(24px 급). 픽스처에 `padding` 키가 0건이라 노출면이 사실상 0이다.

**CRLF 왕복 보존 — 앱 내부는 LF 만 존재한다 (백로그 #32)**: `packages/io/src/eol.ts` 신설(`detectEol`·`toLf`·`restoreEol`). 디스크에서 들어올 때(`load`·`externalChange`) EOL 을 문서 속성으로 떼고 LF 로 접는다. 나가는 길은 `save()` 하나뿐이라 거기서 복원한다. EOL 지식은 **`eol.ts` 하나 + 스토어의 `eol` 필드 하나**에만 있다.

CodeMirror 가 문서 생성에서 `\r\n` 과 단독 `\r` 을 **둘 다** `\n` 으로 접기 때문에(dispatch 의 insert 문자열도 같은 규칙) 내부 표준은 **고를 수 없고 LF 여야 한다**. `toLf` 의 종결자 정규식을 CM 의 `DefaultSplit` 과 같은 집합으로 유지하는 것이 `eol.ts` 의 존재 이유이고, 그 등식은 CM 을 **직접 불러서** 검사한다(`sourceEol.test.ts`).

> [!note] 경계를 SourcePanel 이 아니라 스토어 바깥에 둔 이유
> 그러면 `SourcePanel` 의 네 동일성 비교(후보 판정 · `syncCaret` 역해석 가드 · `[source]` 조기 반환 · `appliedRef` 자기커밋 스킵)를 **한 줄도 고치지 않고** 결함이 사라진다 — "스토어 소스 == 에디터 doc" 이 다시 참이 되므로. 안쪽에 두면 오프셋 두 도메인을 **크래시 이력이 있는 그 파일 안에** 제도화하게 되고(`b4bcd73`→`83ece81` 이 두 도메인 clamp 때문이었다), io 삽입 결함도 따로 고쳐야 해서 EOL 정책 소유자가 둘로 갈린다 — #35 의 실패 양식이다. `SourcePanel` 에는 "이 불변식은 다른 파일이 세운다" 는 경고 주석만 달았다.

> [!warning] 백로그의 결함 목록 자체가 정확하지 않았다 — 실측 교정 5건
> 1. **§2.2 역방향은 "완전히 죽는" 게 아니었다.** 오프셋 오차가 CR 누적이라 **줄 번호에 비례**한다 — 앞쪽 정의는 맞고 뒤쪽이 이웃 span 으로 밀린다(18개 중 6개 오답). 그래서 회귀 테스트의 오라클은 "중점이 자기를 가리킨다"(컨테이너 span 이 자식을 감싸므로 LF 에서도 4개가 자식을 준다)가 아니라 **"EOL 이 결과를 바꾸지 않는다"** 로 잡았다.
> 2. **`load(CRLF)` 직후 `dirty === false`** — "상태바가 즉시 저장 안 됨" 은 사실이 아니다. 정확한 증상은 "CM undo 로 스토어와 똑같이 되돌려도 후보가 안 사라진다".
> 3. **아무도 안 적은 다섯 번째 결함** — `[source]` 의 `minimalChange` 가 문서의 **98.3%** 를 교체하는데 공통 접미가 마지막 개행을 가져가 **insert 가 단독 `\r` 로 끝난다** → CM 이 그 CR 을 줄바꿈으로 쪼개 **에디터에 빈 줄 하나가 늘어난다**(3667→3668자, 101→**102줄**). CRLF 파일을 열면 에디터 내용이 파일과 "CRLF 만 다른" 게 아니라 **한 문자 더 붙어 있고**, 첫 소스 편집이 그것을 커밋한다.
> 4. **기각된 안 A 가 이미 조용히 실행 중이었다** — 오늘 첫 소스 편집이 CR 100개를 0으로 만들고 저장하면 디스크가 LF 가 된다.
> 5. **CR-only 는 조용히 죽지 않고 크게 실패한다** — `load` 가 `doc === null` + `E000`. `Eol` 에 `"\r"` 을 넣어 이제 진단 0건으로 정상 로드되고 저장 시 바이트까지 복원된다. 넣지 않으면 스토어 소스가 LF 로 접힌 채 남아 Mod+S 한 번에 오늘은 보존되던 바이트가 파괴된다.

핵심 불변식 셋: **(A)** 스토어 소스에 `\r` 이 없다 → `EditorState.create({doc: source}).doc.toString() === source`. **(B)** 순수 파일은 `restoreEol(toLf(raw), detectEol(raw)) === raw`. **(C)** `this.eol` 은 "지금 저장하면 쓰일 EOL" 이라 **디스크 진입점에서만** 갱신된다 — `ingestSource`(undo/redo·소스 편집·패치가 공유하는 퍼널)에서 재감지하면 사용자의 첫 소스 편집이 EOL 을 갈아버린다. 같은 이유로 `applyReloadTransition` 은 EOL 을 **추론하지 않고 파라미터로 받는다**(`resolveConflict("coords")` 의 병합 소스는 `YAML.stringify` 산물이라 항상 LF 다).

감지 규칙: **LF 가 기본이고 비-LF 는 전체 종결자의 과반을 요구**한다(동률 분기가 없어 결정적이고, 단독 CR 이 없는 흔한 경우엔 VS Code 의 `crlf > lf` 와 같아진다). "첫 줄바꿈이 이긴다" 는 첫 줄을 지우면 파일 EOL 이 뒤집혀서 채택하지 않았다.

테스트 +38(총 571): `eol.test.ts` 17건(감지 표·멱등·순수 파일 왕복 6종·BOM·혼합 치유 멱등), `sourceEol.test.ts` 21건(불변식 2 + 결함 회귀 5 + **진입점별 바이트 왕복 매트릭스**: load/externalChange/reload undo·redo/충돌 3모드 + 혼합 치유 + CR-only), io `roundtrip` EOL 카나리 10건. mutant 3종 검증: 정규화 경계 제거 → **7건**, `save` 복원 제거 → **11건**, `applyReloadTransition` 이 파라미터 대신 재감지 → **3건**(정확히 `coords`/`externalChange` 케이스). 골든·스냅샷·픽스처 무변경.

> [!note] 정직한 대가와 검증 한계
> **혼합 줄바꿈 파일은 첫 저장에서 지배 EOL 로 치유된다** — P6 의 유일한 의도된 예외다. archflow 자신이 혼합의 유일한 생산자였고(io 삽입 경로) 이 변경이 그 생산을 멈춘다. export HTML embed 의 YAML 은 항상 LF 다.
>
> **실브라우저 CRLF 스모크는 하지 못했다** — 파일 열기가 File System Access API 의 네이티브 다이얼로그라 자동화할 수 없다. LF 경로 무회귀만 브라우저에서 확인했고(18노드·스키마 통과·콘솔 오류 0), CRLF 동작은 스토어 레벨 21건 + mutant 3종에 의존한다. 그 테스트들은 `MemoryFilePort` 를 통과하므로 포트 왕복까지는 덮는다.
>
> 별건으로 승격: **#43** io 삽입 EOL 인식(지금은 살아 있는 생산자가 0 — 고치면 실사용 없는 코드가 된다) · **#44** `checkSource` 혼합 EOL 진단 · **#45** FilePort BOM 소실(`Blob.text()` 가 떼고 있다 — EOL 과 독립된 기존 P6 위반) · **#46** EOL 표시 UI(03-ux 에 항목 부재).

**드롭 피드백 — 파란 인셋 하이라이트 + 삽입선 (03-ux §1.3 · 02-boxmodel §132 — 백로그 #37)**: 드래그 중 드롭 대상 컨테이너를 파란 인셋 테두리로 표시하고, auto 부모면 삽입될 자리에 2px 바를 그린다. `dropPreviewAt`(`insertionIndex.ts`)이 계산하고 `DropPreviewOverlay`(`Canvas.tsx`)가 `ViewportPortal` 로 flow 좌표계에 그린다.

> [!note] 백로그 항목을 등록할 때 스펙 두 조항을 섞어 놨다 — 다시 읽고 갈랐다
> **03-ux §1.3(93행)** 이 팔레트 경로에 요구하는 것은 *"드롭 대상 컨테이너는 파란 인셋 하이라이트"* 다. **§3.4(466행)** 의 *2px 세로/가로 바*는 **기존 자식을 드래그할 때**(순서 변경 모드 = #42) 규정된 것이다. 스펙 작성 시점엔 팔레트 드롭이 인덱스 의미를 갖지 않았으니 당연하다 — #34 가 그걸 바꿨다.
>
> 그래서 둘 다 넣었다. **상보적**이기 때문이다: 하이라이트는 "이 컨테이너 안으로", 선은 "이 위치에" 를 말한다. 하이라이트만 있으면 #34 가 만든 인덱스 의미가 여전히 안 보이고, 선만 있으면 free 부모(선이 없는 경우)에 피드백이 사라진다.

**인덱스와 선이 어긋날 수 없는 구조**로 만들었다. 슬롯 계산과 "겨룰 줄" 선택을 `resolveLane` 한 곳에 두고, 인덱스와 선을 **그 하나의 줄에서** 뽑는다 — 두 곳에 두면 같은 계산이 두 벌이 되고 한쪽이 틀릴 수 있다(#35 가 정확히 그 실패였다). grid 는 이게 특히 중요하다: 선이 인덱스가 고른 **그 행만** 덮어야 다른 행에 꽂히는 것처럼 보이지 않는다.

선 기하는 **선분**(`InsertionLine { axis, pos, from, to }`)이고 두께·색을 갖지 않는다 — 그건 렌더 관심사다. 그래서 §3.4/#42 의 자식 재정렬이 이 함수를 그대로 재사용할 수 있다. 주축 위치는 맨 앞이면 첫 형제의 앞 변, 맨 뒤면 마지막 형제의 뒤 변, 사이면 **두 형제 사이 간격의 중앙**이다. 교차축 범위는 **그 줄 형제들의 bbox** 다(부모 content-box 가 아니다) — `align` 이 교차축을 옮기면 선이 형제를 따라가야 한다.

부수 정리: `containerAt` 을 팔레트 모듈에서 `insertionIndex.ts` 로 옮겼다. #34 리뷰가 "소비자는 `containerAt` 과 인덱스 함수를 **둘 다** 필요로 한다" 고 지적했는데 #37 이 그것을 실증했다(렌더가 하이라이트 대상과 선 위치를 같이 알아야 한다). 그 모듈은 이제 "이 드롭이 어디에 떨어지나" 전부를 소유한다. 점-사각형 비교도 `isOutside` 로 합쳤다 — `containerAt` 의 후보 필터와 Canvas 의 **dragleave 가드**가 같은 계산을 쓴다.

DnD 수명주기의 두 함정을 다뤘다. **`dragleave` 는 자식 요소로 들어갈 때도 발화한다** — 그대로 믿으면 노드 카드 위를 지날 때마다 선이 깜박이므로, `relatedTarget` 대신 포인터가 실제로 캔버스 사각형을 벗어났는지로 판정한다. **`dragend` 는 드래그 소스에서 발화하고 드롭 대상에는 오지 않는다** — ESC 취소·창 밖 드롭에서는 `onDrop`/`onDragLeave` 가 전혀 안 오므로 `dragend` 를 **window 에서** 받는다(bubbles 이라 어디서 끝나든 지워진다). dragover 계산은 rAF 로 스로틀했고, §132 가 금지하는 **라이브 reflow 는 하지 않는다**(형제를 밀지 않고 선만 그린다).

테스트 +21(총 592): 선 기하 수치 골든(row 의 index 0~4 선 위치 **288/458/638/818/988** · 교차축이 형제 bbox 이고 부모보다 좁음 · column 축 전환 · **grid 가 그 행만 덮음** · 좌표 드롭엔 선 없음 · 빈 컨테이너는 index 0 이지만 선 없음 · 인덱스↔선 단조 결합) + `isOutside` 경계 4건. mutant: 선을 인덱스와 **다른 줄**에서 계산하게 바꾸면 4건이 잡는다.

> [!warning] 실브라우저 검증의 범위와 한계
> 라이브 드래그에서 **DOM 측정으로 확인했다**: 하이라이트가 `svcs`(462,541,447,88) 안쪽으로 인셋되고(464,542,447,88), 선이 `blog` 오른쪽 변 679 와 `wiki` 왼쪽 변 691 **사이 684** 에 폭 **2 화면 px** 로 서고, 둘 다 `pointer-events: none` 이라 드롭을 가로채지 않는다. 두께는 `max(2, 2/zoom)` 으로 보정한다 — flow 단위 2 로 그리면 줌 62% 에서 1.24px 가 되어 사실상 안 보인다.
>
> **수명주기 전이(dragleave 깜박임 방지·dragend 정리)는 실브라우저로 확인하지 못했다** — 프리뷰 팬이 숨으면 `requestAnimationFrame` 이 스로틀되어 관측이 막힌다(`verify:goal` 이 L3 를 ENVIRONMENT-BLOCKED 로 두는 그 제약과 같은 부류). 그래서 실제 로직이 있는 부분(`isOutside`)을 순수 술어로 빼서 단위 테스트로 고정했고, 나머지는 배선이다. 수동 확인이 필요하면 팔레트 타일을 컨테이너 안으로 끌어 보면 된다.

**auto 컨테이너 자식 드래그 = 순서 변경 모드 (03-ux §3.4 — 백로그 #42)**: 드래그 커밋에 `ignoresChildPosition` 가드가 **없었다** — 리사이즈 커밋에는 있는데 드래그에는 없어서, row 자식을 끌면 무시될 `position` 이 파일에 남고 다음 컴파일에 튕겨 되돌아왔다(02-boxmodel §6 S6-A "고무줄 노드"). 옳은 처리는 좌표를 버리는 것이 아니라 **순서로 옮기는 것**이라 `node.move` 로 바꾸고, 드래그 중 §3.4 의 2px 삽입 바를 그린다(#37 의 기하 재사용).

> [!warning] "배선만 남았다" 는 내 앞선 보고가 틀렸다 — io 선행 수정이 필요했다
> `node.move` 가 노드를 **옮기지 않고 재직렬화**하고 있었다(`toJS()` → remove → `addNode(JS객체)`). 실측: flow 한 줄 `- {id: shop, label: shop, variant: service}` 가 block 3줄이 되고 형제들은 flow 를 유지해 스타일이 섞인다(3667 → 3695바이트, undo 도 복원 못 한다). 순서 변경은 드래그로 자주 일어나므로 그 손상이 누적된다 — **P1(최소침습 쓰기)·P6 위반이 `node.move` 자체에 있었다.**
>
> `relocateWithinParent` 를 넣었다: 같은 부모 · block 시퀀스면 항목의 **원본 텍스트를 그대로 들어 옮긴다**. 같은 시퀀스 안이라 dash 칸이 동일해 재들여쓰기가 필요 없고, 그래서 주석·flow 표기·정렬 공백이 전부 산다. 부모가 바뀌는 이동은 들여쓰기·문맥이 달라져 재직렬화 폴백을 유지했다(#47).

> [!note] #34 가 주석으로만 예고했던 함정 둘이 여기서 풀렸다
> - **off-by-one**: `insertionAt` 에 `exclude` 를 넣어 형제 목록에서 드래그 중인 노드를 **빼고** 센다. 그러면 결과가 곧 `node.move` 의 index 좌표계(= **제거 후** 리스트, core·io 일치 실측)라 보정식이 없다. 보정을 호출자에 맡기면 "같은 부모 안에서 뒤로 옮길 때만 한 칸 앞에 꽂히는" 조용한 버그가 된다. 부수 효과로 **제자리 판정이 깔끔해진다** — 제거 후 k 번에 넣으면 원래 k 번으로 복원되므로 `index === 현재위치` 가 곧 제자리이고, 그때는 op 를 내지 않아 제자리 드래그가 undo 항목을 만들지 않는다.
> - **자기 서브트리 사이클**: 같은 부모 재정렬로 범위를 좁히면 부모가 고정이라 `containerAt` 을 아예 부르지 않고, 그래서 §36 의 그 위험이 **구조적으로 없다**. 사이클은 부모가 바뀌는 reparent 에서만 생긴다(#47).

판정 기준점은 끌던 노드의 **중심**이다 — §132 의 "주축 방향 형제 중점 비교" 는 중점끼리 겨루는 것이고, 좌상단으로 비교하면 큰 노드가 실제보다 앞으로 판정된다. 그리고 **라이브 reflow 가 구조적으로 일어나지 않는다**: `previewNodeDrag` 이 캐시된 layout rect 를 델타 이동만 하므로 형제는 제자리에 있고 끌던 노드만 커서를 따라간다(§132 금지 조항, 그래서 인덱스 판정이 자기 reflow 에 영향받아 진동하는 S6-B 도 없다).

테스트 +17(총 609): io `moveorder.test.ts` 11건(원문 글자 보존 · 형제 정렬 공백 보존 · core 와 순서 일치 5케이스 · **왕복 바이트 동일** · 제자리 무변경 · 맨앞↔맨뒤 왕복 · 자식 1개 무변경 · **주석이 자기 항목과 함께 이동** · 부모 변경은 폴백) + `insertionAt` 순서 변경 6건(exclude 가 제거 후 좌표계를 만든다 · **제자리 = 현재 위치 항등식** 4자식 전부 · 계산한 index → `node.move` → 순서·position 없음·undo 바이트 복원 · 선도 함께 · free 부모는 null · 형제가 자기뿐). mutant 2종: `exclude` 무력화 → **4건**, io 텍스트 이전 제거 → **7건**.

> [!warning] 실브라우저 검증을 못 했다 — RF 드래그는 이 환경에서 구동할 수 없다
> 합성 포인터 이벤트로 d3-drag 가 시작되지 않는다(노드에 `draggable` 클래스가 있는데 `transform` 이 움직이지 않는다). `verify:goal` 이 L3 를 ENVIRONMENT-BLOCKED 로 두는 바로 그 제약이다. 그래서 검증은 스토어·io 레벨 17건 + mutant 2종에 의존한다 — 그 테스트가 `insertionAt` → `node.move` → 순서·좌표 부재·undo 바이트까지 덮으므로 **로직은 덮였고 배선(RF 핸들러 3개)만 미검증**이다. 수동 확인 시 볼 것: row 컨테이너 자식을 끌면 2px 바가 형제 사이에 서는가 · 놓으면 순서만 바뀌고 `position` 이 파일에 안 생기는가 · 제자리에 놓으면 undo 스택이 안 늘어나는가.

**컨테이너 sublabel 을 렌더한다 — 헤더 밴드 = layout 예약분 (02-boxmodel §8 — 백로그 #40)**: `headerHeight` 를 `@archflow/core` 로 올려 좌표계·캔버스 렌더·export 렌더가 **같은 함수**를 쓰게 하고, 컨테이너 헤더에 sublabel 을 두 번째 줄로 그린다.

> [!note] "어느 쪽도 스펙에 근거가 없다" 는 내 백로그 등록 문구가 틀렸다 — 근거가 네 갈래로 있었다
> | 근거 | 내용 |
> |---|---|
> | 스키마 | `sublabel` 은 노드 공통 필드 — 컨테이너+sublabel 은 **유효한 문서**(실측: 진단 0건) |
> | 02-boxmodel §8 | `headerH = 0 \| 1줄 28px(+sublabel 시 가산)` — 컨테이너/리프를 구분하지 않는다 |
> | 02-boxmodel §8 | *"헤더가 **2줄로 늘면** contentOffset만 커지고 자식 상대좌표는 불변 — YAML diff 0"* → 좌표계가 2줄 헤더를 **위해 설계됐다** |
> | 03-ux §1.5 | 컨테이너 인스펙터 = **"리프와 동일 + `레이아웃`"** → sublabel 편집 가능. 구현도 그렇다(`NodeIdentitySection` 이 컨테이너 분기보다 먼저 무조건 렌더된다 — 브라우저에서 확인) |
>
> 즉 "안 그린다"(= layout 이 가산을 뺀다)를 택하려면 §8 의 좌표계 설계와 §1.5 의 인스펙터 계약을 **둘 다** 바꿔야 했다. 게다가 좌표 변경은 모든 컨테이너의 `contentOffset` 을 바꿔 사용자 파일의 렌더 결과를 움직인다 — 렌더러를 문서화된 박스 모델에 맞추는 것이 훨씬 작은 변경이다.
>
> 심각도: 사용자가 인스펙터로 **이미 입력할 수 있는데** 텍스트가 어디에도 안 나오고 진단도 0건이었다(실측: SVG 에 label 은 있고 sublabel 은 없음, 스트립 높이 28, layout 예약분 60). 입력한 것이 조용히 사라지는 상태다.

> [!tip] #35 의 "합치지 말라" 가 여기서 풀렸다 — 그 판단은 당시엔 옳았다
> #35 는 `HEADER 28` 을 "좌표계용 2곳 + 렌더용 3곳" 으로 갈라 렌더 쪽을 의도적으로 남겼다. 근거는 *"렌더러가 sublabel 가산을 무시하고 28 을 그린다"* — 그래서 렌더용 28 과 좌표용 44 가 **실제로 다른 양**이었다. #40 이 그 미준수를 고치자 셋이 같은 양이 됐고, 그래서 `headerHeight` 를 `@archflow/core` 로 올렸다(모두가 core 를 의존하고, `@archflow/layout` 을 의존하면 elkjs 1.6MB 가 elk-free 번들로 들어온다). 남는 차이는 좌표계가 `padding.t` 를 더한다는 것뿐이고 그건 layout 의 `contentOffset` 이 소유한다. 잔류는 `hitModel.ts` 의 `headerHeight?` 뿐이고(프로덕션 호출자 0) 그것도 이제 core 함수로 채우는 것이 정답이다.

렌더 세부: 아이콘과 라벨 baseline 은 **첫 줄** 기준이라 sublabel 유무로 흔들리지 않는다(테스트가 그 baseline 동일성을 고정한다). `header.place: outside` 는 밴드 **높이는 같고**(44) 위로 올려 그린다 — 내부 공간을 점유하지 않는다는 판단은 좌표계의 몫이라 `headerHeight` 는 `place` 를 보지 않는다. 빈 문자열 sublabel 은 가산하지 않는다(그릴 것이 없다).

테스트 +16(총 625): core `header.test.ts` 6건(기본·sublabel 가산·빈 문자열·`show:false`·show 미지정·place 무관) + layout **관계 불변식** 5건(`contentOffset.y === headerHeight + padding.t` 를 4조합 × 3 padding 으로, + outside 예외) + export 5건(밴드 28/44·sublabel 텍스트 출력·**라벨 baseline 불변**·빈 문자열). mutant 2종: `headerHeight` 가 가산을 빼면 **7건**, export 가 sublabel 텍스트를 빼면 **1건**.

**골든·스냅샷 무변경** — 픽스처에 컨테이너+sublabel 조합이 0건이라 이 변경은 기존 문서에 **무해**하다. 그게 옳은 성질이지만 동시에 이 결함이 골든에 안 잡힌 이유이기도 하다(#35 의 padding 결함과 같은 부류: 픽스처가 그 조건을 한 번도 통과시키지 않으면 커버가 0이다).

> [!note] 실브라우저 확인 — 이번엔 됐다
> 인스펙터로 `svcs`(row 컨테이너)에 sublabel 을 입력하는 **사용자 경로 그대로** 확인했다: 밴드 28 → **44** flow 단위, 첫 자식 오프셋 44 → **60**(헤더 44 + padding 16), sublabel 텍스트가 두 번째 줄로 렌더됨. 밴드(44) = 오프셋(60) − padding(16) 이라 **빈 띠가 0** 이다 — 수정 전이면 밴드 28 / 오프셋 60 으로 16px 이 비었다.

**캔버스 reparent — 컨테이너 간 이동 · 탈출 (02-boxmodel §1 · §40 · 03-ux §3.4 — 백로그 #47)**: `dropTargetAt`(순수 함수)이 §1 의 판정 규칙 전부를 소유하고, Canvas 가 부모 변경 + 좌표 변환을 **1개 원자 커맨드**(op 배열 = undo 1건)로 커밋한다.

§1 의 규칙과 구현 대응: **중심점** 기준 판정("커서가 아니라 노드 중심이라 박스가 어디 들어갈지가 시각적으로 자명하다") · **자기 서브트리 제외**로 사이클 원천 차단 · **`Alt` 홀드 = reparent 억제** · 후보 없으면 `parentId=null` + 절대좌표 · auto 부모면 삽입 인덱스(#34) · free 부모면 `newRel = childAbs − newParentAbs − contentOffset` (`toRelativePositionIn` 이 그 계약을 소유, #35).

§3.4 의 **탈출 문턱 24px** 은 조상(또는 최상위)으로 나가는 경우에만 적용한다 — 옆 컨테이너로 들어가는 이동에 걸면 경계가 붙은 컨테이너 사이 이동이 불가능해진다. 그리고 auto 부모로 갈 때는 기존 `position` 을 **삭제**한다(`node.set value: undefined`) — 남기면 무시될 죽은 필드다(W303).

드래그 중 예고 3종: 삽입선(§3.4) · 드롭 후보 테두리(§1 "테두리 glow") · **탈출 시 원래 컨테이너 빨간 점선**(§3.4). 하이라이트는 **부모가 바뀔 때만** 그린다 — 매번 자기 부모가 빛나면 무엇이 달라지는지 알 수 없다.

> [!warning] 착수하고 보니 io 가 또 선행 작업이었다 — #42 와 같은 부류
> 부모 변경 `node.move` 는 재직렬화 폴백이었다(#42 가 같은 부모 경로만 텍스트 이전으로 만들었다). 실측: flow 한 줄이 block 3줄이 되고 **주석이 사라지고** 왕복이 3667 → 3683 → **3695**(영구 손상). reparent 가 #47 의 본론이라 이대로면 이동마다 파일이 망가진다.
>
> `relocateNode` 로 일반화했다: dash 칸 차이만큼 캡처한 텍스트를 **일괄 시프트**한다. block 시퀀스 항목은 이어지는 줄이 dash 보다 더 들여쓰기되어 있으므로 균일 시프트가 구조를 보존하고(블록 스칼라 내용도 상대 들여쓰기라 함께 옮겨지는 것이 옳다), 내어쓸 공백이 부족하면 `null` 을 돌려 폴백한다(억지로 자르면 YAML 이 깨진다).

> [!note] 스펙 모호성 하나를 결정으로 메웠다 — border-box 로 판정한다
> §1 은 드롭 판정을 *"중심점을 포함하는 가장 깊은 컨테이너의 **content-box**"* 라고 적는데, 히트 영역이 content-box 라는 뜻인지 "그 컨테이너의 content-box 안으로 들어간다" 는 서술인지 모호하다. **border-box**(=`containerAt` 재사용)로 정한 근거: (a) 팔레트 경로와 히트 영역이 **하나로** 유지된다 — 둘이면 "같은 질문에 두 답" 이고 그게 #35 의 실패 양식이다, (b) #37 이 헤더 밴드를 "전폭 삽입 자(ruler)" 로 쓰는 것이 border-box 를 요구한다. 반대 선택의 결과는 헤더 밴드 위 드롭이 조상으로 가는 동작이다.

**정직한 한계**: 유일 자식을 빼내면 왕복이 바이트 동일하지 않다 — 단일 항목 제거가 `children: []` 를 만들고(기존 규칙) 되돌릴 때 빈 시퀀스 채우기가 flow 로 쓴다(ADR 0003). `relocateNode` 는 대상이 빈 시퀀스면 폴백한다. 의미는 복원되고 진단도 0건이다. 내가 만든 결함이 아니라 기존 규칙 둘의 상호작용이라 테스트로 **문서화**만 했다.

테스트 +8(총 637): `dropTargetAt` 9건(부모 유지 · 옆 컨테이너는 문턱 없음 · **Alt 억제** · 사이클 차단 · **탈출 문턱 23/24px 경계** 좌·상 방향 · 아주 멀면 null) + `containerAt` 서브트리 제외 3건(자기 · **자손** · 서브트리 밖은 후보 유지) + reparent 커밋 5건(free→free 왕복 좌표·**undo 1회 원자성** / free→auto 인덱스+좌표 삭제 / →최상위 절대좌표 / auto→free / 유일 자식 한계) + io 부모 변경 4건(원문 한 줄이 들여쓰기만 바뀜 · **주석 이동** · 깊어지는 방향 + 왕복 바이트 동일 · 빈 시퀀스 폴백). mutant 4종: 서브트리 제외 무력화 → **2건**, 들여쓰기 시프트 제거 → **4건**, 탈출 문턱 제거 → **2건**, Alt 억제 제거 → **1건**.

> [!warning] 실브라우저 검증 못 함 — RF 드래그는 이 환경에서 구동 불가
> #42 와 같은 제약이다(합성 포인터 이벤트로 d3-drag 가 시작되지 않는다). 그래서 §1 의 판정 로직을 **전부 순수 함수로 빼서**(`dropTargetAt`) 단위 테스트로 덮었고, Canvas 에 남은 것은 배선(핸들러 3개 + 오버레이)뿐이다. 수동 확인 시 볼 것: 자식을 옆 컨테이너로 끌면 그 컨테이너에 파란 테두리가 뜨고 원래 컨테이너에 **빨간 점선**이 뜨는가 · 살짝(24px 미만) 삐져나온 것으로는 부모가 바뀌지 않는가 · `Alt` 를 누르고 끌면 부모가 유지되는가 · auto 컨테이너로 옮기면 파일에 `position` 이 안 남는가 · undo **1회**로 부모와 좌표가 함께 돌아오는가.

**outside 헤더가 export 경계에 든다 — 세로 (02-boxmodel §8 S8-C — 백로그 #41)**: `compile` 의 bounds 가 `header.place: outside` 컨테이너의 헤더 밴드를 함께 union 한다. §8 이 *"export 경계 = border-box ∪ outside 레이블 rect"* 를 요구하는데 border-box 만 union 하고 있었다.

> [!note] "텍스트 폭 측정 수단 평가가 선행" 이라는 내 백로그 등록 문구는 절반만 맞았다
> export 는 outside 레이블을 `baseline = rect.y − 6` 에 그리고 x 는 `[rect.x, rect.x + rect.w]` **안에** 정렬한다(`headerText` 의 anchor 규칙). 그래서 **세로는 항상 넘치지만 측정이 필요 없고**(밴드 높이 = `headerHeight`, #40 이 core 로 올린 그 함수), **가로는 레이블이 박스보다 넓을 때만 넘치고 그때 측정이 필요하다**. 측정 수단은 실제로 없다 — 04-architecture 가 설계한 `MeasureContext`/`createMetricMeasure` 는 미구현이다(grep 확인). 세로를 지금 고치고 가로를 #48 로 냈다.
>
> 실측 재현: `bounds.y === box.rect.y`(밴드 몫 0) · `padding: 24` 면 잉크 상단 −16.4 vs viewBox −24 → 안 잘림 · **`padding: 0` 이면 viewBox 0 → 잘림**. 기본 여백에 의존한 우연이었다.

밴드 높이로 `headerHeight` 를 쓰는 것은 **과대 추정**이다(밴드 28 vs 실제 잉크 ~16). bbox 에서는 과대가 안전한 방향이고(잘림 없음), 캔버스 렌더가 `top: -headerHeight` 로 그리는 값과 같아 **경계·캔버스·좌표계가 한 함수를 공유**한다. 조건은 export 렌더의 `outsideHeader` 판정과 글자 그대로 맞췄다 — 어긋나면 경계와 그림이 갈린다.

**픽스처로는 재현되지 않는다**: `cloud` 가 outside 헤더를 갖지만 그 밴드 상단(574)이 이미 다른 노드로 넓어진 경계 안이다(bounds.y 470). 그래서 골든이 침묵했고 — export 골든은 손으로 만든 scene 을 쓰므로 픽스처를 아예 안 지난다 — 회귀 테스트는 합성 문서를 쓴다.

테스트 +12(총 649): `compile.test.ts` 4건(inside 는 안 넓힘 · outside 는 밴드만큼 · **sublabel 이면 그만큼 더**(#40 과 같은 값) · `show:false` 면 안 넓힘) + 파이프라인 3건(**`padding: 0` 에서 안 잘림** · 기본 여백에서도 · 밴드만큼만 넓힘 = 과하게 안 잡음) + `moveorder`/기타 이전 항목 잔여. mutant: 밴드 union 제거 → **4건**(그중 하나가 사용자 증상인 padding 0 잘림).

**상태바 줄바꿈 표시 (03-ux §1.6 — 백로그 #46, #44 흡수)**: 디스크 파일의 줄종결자를 `LF`/`CRLF`/`CR` 로 보여 주고, **섞인 파일은 `CRLF (혼합)` 경고색 + 툴팁**으로 *저장하면 통일된다*는 것을 저장 **전에** 알린다. 저장으로 치유되면 평상색으로 돌아간다.

#32 이후 앱 내부는 항상 LF 이므로 이 표시가 없으면 "내 파일은 CRLF 인데 왜 여기선 LF 로 보이나" 에 앱이 답을 못 한다. 03-ux §1.6 에 없던 항목이라 **스펙 문구를 함께 추가**했다.

> [!note] #44(혼합 EOL 진단)를 여기로 합쳤다 — 그 항목의 제목이 가리키는 자리가 틀렸다
> 1. **`checkSource` 는 혼합 EOL 을 구조적으로 볼 수 없다** — 유일한 호출자가 `applySourceEdit(에디터 텍스트)` 이고 #32 이후 그 텍스트는 항상 LF 다. 거기 넣으면 살아 있는 생산자가 0인 죽은 코드다(#43 과 같은 함정, #35 의 교훈).
> 2. **`Severity` 에 "정보" 가 없다** — `"error" | "warning"` 뿐이다(내 등록 문구가 없는 severity 를 가정했다).
> 3. **W3xx 는 스키마 검증 대역**이고 W301~W308 이 전부 배정돼 있다(01-schema §8.3). 혼합 EOL 은 문서 내용이 아니라 **파일 바이트** 문제라 그 대역은 분류 오류이고 스펙 표를 고쳐야 한다.
>
> 그래서 진단이 아니라 상태바가 옳다 — 노이즈 없이 상시 보이고 저장으로 자연히 사라진다.

**판정식**: `restoreEol(toLf(raw), detectEol(raw)) !== raw`. `eol.ts` 의 세 함수만 쓰므로 EOL 규칙이 한 곳에 남는다(#32 의 단일 소유자). 15케이스로 실측해 **오탐 0** — BOM·트레일링 개행 없음·빈 파일·연속 빈 줄은 순수로, 혼합 4변형(CRLF 지배/LF 지배/CR 섞임/동률)은 혼합으로 분류된다.

**`eolMixed` 는 필드이고 `buildSnapshot` 이 읽어 간다.** 진단 리스트에 끼워 넣으면 안 되는 이유가 배관에도 있다: `ingestSource` 가 `this.diagnostics` 를 **매번 덮어쓴다**(소스 편집·undo·패치마다) → 합성 진단은 첫 편집에 사라진다. 필드로 두면 그 경로들이 지우지 않고, `this.eol` 과 **같은 지점에서만** 갱신되며(디스크 진입점), `save()` 에서 내려간다. 충돌 중에는 디스크를 아직 채택하지 않았으므로 내 상태를 유지한다.

테스트 +3(총 652, 이 항목의 describe 는 6건): 순수 3종 · 혼합 지배 판정 · **저장하면 표시가 내려간다** · **소스 편집·패치가 표시를 흔들지 않는다**(배관 회귀) · 외부 변경으로 켜진다 · 충돌 중 유지. mutant 2종: `save` 의 해제 제거 → **1건**, 판정을 항상 false → **4건**. 실브라우저: 상태바가 `LF` + 툴팁 `파일 줄바꿈: LF` 로 렌더된다(혼합 변형은 같은 코드 경로에서 불리언만 뒤집힌 것이고 그 불리언은 위 테스트가 덮는다).

**CRLF 소스의 빈 줄에서 주석이 사라졌다 — `shiftIndent` 결함 (백로그 #43 정찰이 잡은 내 결함)**: `relocateNode`(#42·#47)가 캡처한 텍스트를 들여쓰기 이동할 때 빈 줄을 `l === ""` 로 판정했는데, `split("\n")` 은 CRLF 에서 줄 끝 `\r` 을 남기므로 **CRLF 의 빈 줄은 `"\r"`** 이다. 그것을 내용 있는 줄로 보면 선행 공백이 1칸(=`\r`)뿐이라 내어쓰기 폭에 미달해 `null` 을 돌려주고, 호출자가 재직렬화 폴백으로 떨어져 **주석과 빈 줄을 잃고 혼합 EOL 까지 만들었다**.

실측(같은 소스·같은 op): LF 는 주석 온전, **CRLF + 노드 안 빈 줄은 주석 소실 + 단독 LF 3개**. 빈 줄을 지우면 CRLF 도 온전 → 빈 줄이 방아쇠임이 특정된다. `l.trim() === ""` 로 고쳤고 빈 줄은 **그대로 통과**시킨다(들여쓰기가 의미 없고, 그러면 줄 끝 `\r` 도 살아 EOL 이 유지되며 늘리는 방향에서 후행 공백도 안 생긴다). 테스트 3건(양방향 + 혼합 EOL 부재) + mutant(판정 되돌리면 3건 검출).

스토어는 LF 만 넘기므로 **오늘 도달 불가**였지만 #43 의 봉투가 들어오면 바로 밟히는 경로였다 — 보류 항목의 정찰이 현재 코드의 결함을 찾아낸 사례다.

> [!note] #43 은 보류하고 시그니처만 확정했다 — 백로그의 op 표는 틀렸다
> **`node.move` 는 이미 CRLF 를 완전히 보존한다**(같은 부모·reparent·들여쓰기 양방향 전부 단독 LF 0). 예전 표의 `node.move +2` 는 폴백일 때만 나오는 값이었다. 실제 오염은 **블록 계열 삽입**뿐이고(`node.add` +2 · `edge.add` +1 · `edges` 키 +2 · block `node.set` 신규 키 +1 · `view.upsert` +2) **flow 계열은 전부 0** 이다. 삽입 계열의 CRLF 커버는 0이었다 — 기존 CRLF 단정 2건이 하필 이미 EOL 인식되는 경로를 골랐다.
>
> 시그니처는 함수별 `eol` 파라미터가 아니라 `applyOpsToSource` 진입 `toLf` / 출구 `restoreEol` 의 **3줄 봉투**다. 보류 근거: 살아 있는 소비자가 `editorStore` 하나이고 그것이 항상 LF 를 넘긴다(#32) → 지금 넣으면 실사용 없는 코드(#35 의 교훈). 그리고 봉투는 혼합 입력에서 `applyOpsToSource(src, [])` 의 바이트 동일성을 깨 #32 의 치유 예외를 **모든 패치**로 넓힌다. **재개 트리거**: 05-ai-bridge §3.1 `archflow layout --write` · §6 Phase 2 MCP `diagram_patch` — 그 첫 소비자와 **같은 커밋**에 넣을 것.

**`eolMixed` 가 5개 전이에서 거짓말했다 — 두 값을 하나로 묶어 닫았다 (#46 배관)**: 상태바 표시를 넣을 때 `eol` 은 6곳에서 갱신되는데 `eolMixed` 는 **2곳에만** 배선했다. 결과(실측):

| 전이 | 있던 값 | 있어야 할 값 | 피해 |
|---|---|---|---|
| 해소(`disk`) ← 혼합 디스크 | `("\r\n", false)` | `true` | 저장이 **무고지로** 치유 |
| 해소(`disk`) ← 순수 디스크(내가 혼합) | `("\n", true)` | `false` | 순수 파일에 **거짓 경고** |
| 해소(`coords`) ← 혼합 디스크 | `("\r\n", false)` | `true` | 무고지 치유 |
| reload `undo`(CRLF←MIXED) | `("\r\n", true)` | `false` | 거짓 경고 |
| reload `undo`(MIXED←CRLF) | `("\r\n", false)` | `true` | 침묵 |

**그리고 내가 쓴 테스트가 그 틈을 초록불로 통과시켰다** — "충돌 중 유지" 케이스가 해소 **후** `eol` 만 단정했다. 이 세션 내내 반복된 실패 양식이다: 조건을 한 번도 통과시키지 않으면 커버가 0이다.

`packages/io/src/eol.ts` 에 `EolInfo { eol, mixed }` + `readEolInfo(raw)` 를 두고 스토어 필드 두 개를 그 한 값으로 합쳤다. 둘은 **정확히 같은 대상**을 서술한다 — *"지금 버퍼가 유래한 디스크 바이트"* — 그래서 함께 움직이는 것이 정의상 당연하고, 묶어 두면 갈리는 것이 **타입상 불가능**하다. `layoutCache` 를 `{hash, result, opts}` 로 묶은 것과 같은 이유다(#35 의 결함이 그 분리였다).

**전송체의 타입을 바꾼 것이 진짜 수단이다**: `ConflictInfo.diskEol`·`HistoryEntry.reload.forward/backwardEol` 를 `Eol → EolInfo` 로 바꾸자 `verify:static` 이 **7개 지점을 컴파일 에러로 전수 지목**했다. 사람이 목록을 만들어 찾아다니는 대신 컴파일러가 찾게 했다. `EditorSnapshot` 은 **flat 유지**(`eol`·`eolMixed`) — 소비자(StatusBar)가 묶음을 알 이유가 없고 기존 단정도 그대로다.

`save()` 는 혼합 해제를 **`await write` 뒤**에 둔다 — 쓰기가 실패하면 파일은 아직 혼합이다.

테스트 +8: 전이 7건(해소 3모드 · reload undo 양방향 · redo) + 저장 실패. mutant 3종: 해소가 디스크 성질을 안 가져오면 **4건**, reload undo 가 안 되돌리면 **3건**, `save` 순서를 뒤집으면 **1건**.

> [!warning] 저장 실패 테스트가 처음엔 **공허했다** — 순서 mutant 를 넣어도 통과했다
> `getState()` 는 `notify()` 시점에 구운 **캐시 스냅샷**을 돌려준다. 실패한 `save()` 는 `notify()` 에 닿지 못하므로 그 직후의 `getState()` 는 저장 **이전** 스냅샷이고, 필드가 언제 바뀌었는지와 무관하게 항상 `true` 로 보였다. 스냅샷을 다시 굽게 만든 뒤에(`setOthersOverride`) 봐야 관측된다 — 고치고 나서야 mutant 가 잡혔다. **"통과하는 테스트" 와 "무언가를 검증하는 테스트" 는 다르다.**

**UTF-8 BOM 을 지킨다 (백로그 #45)**: `packages/io/src/fileport.ts` 에 `readBlobText(blob)` 을 두고 `FsaFilePort`·`OpfsFilePort` 의 `.text()` 호출 **4곳**을 갈았다.

`Blob.text()` 는 UTF-8 decode 알고리즘을 쓰고 그것이 **선두 BOM 을 떼어 버린다** — 실측: BOM 바이트(`ef bb bf`)를 넣으면 첫 코드포인트가 `v` 다. 그래서 BOM 으로 시작하는 파일을 열어 저장하면 3바이트가 조용히 사라졌다(P6 위반, EOL 과는 독립). `TextDecoder("utf-8", { ignoreBOM: true })` 가 지킨다 — 이름이 직관과 반대인데 "BOM 을 무시한다" 가 아니라 **"특별취급하지 않는다"(= 보통 문자로 남긴다)** 는 뜻이다.

> [!note] "검증 수단이 수동 Chromium 스모크뿐" 이라던 내 백로그 문구가 이 항목을 과대평가했다
> 결함은 **포트가 아니라 디코딩 한 줄**이었다. 그것을 `readBlobText` 로 빼내면 **실제 `Blob` 으로 헤드리스 검증이 된다**(Node 18+ 에 `Blob` 이 전역이라 vitest node 환경에서 그대로 돈다). FSAA·OPFS 를 자동화할 수 없다는 것은 사실이지만, 그 사실이 **고칠 대상까지 검증 불가로 만들지는 않았다** — 미룰 근거가 실제보다 컸다.
>
> 남는 수동 확인은 "포트가 그 함수를 쓴다" 는 배선 4줄뿐이고 tsc + vite build 가 해석을 보장한다. 실브라우저에서 앱 로드도 확인했다(18노드·스키마 통과·콘솔 오류 0) — 다만 그것은 시드가 `MemoryFilePort` 라 포트 경로를 지나지 않는다.

**파이프라인은 이미 전부 BOM 안전했다**(실측): `parseDocument`·`validate` 오류 0(BOM 은 YAML 스트림 선두에서 합법) · `roundtrip`·`applyOpsToSource(src, [])` 바이트 동일 · `detectEol`/`readEolInfo` 정상(BOM 은 종결자가 아니다) · 스토어 load→save 바이트 동일 · CodeMirror 는 doc 0번의 보통 문자로 보존(오프셋 중립). 그래서 고칠 곳이 정확히 하나였다.

`byteLength`/`hashContent` 는 이제 BOM 을 포함해 계산된다 — 버전 비교가 실제 디스크 바이트를 반영해야 하므로 그것이 옳고, read·stat 이 같은 디코더를 쓰므로 일관된다.

테스트 +13(총 682): `bom.test.ts` 11건(BOM 보존 · `Blob.text()` 가 뗀다는 **결함 재현** · BOM 없는 파일 무영향 · 멀티바이트·서로게이트 · CRLF·CR 무관 · 빈 파일·BOM 만 · 파스·검증 · roundtrip·0-op · EOL 판정 무영향 · 패치가 BOM 을 안 건드린다 · size·hash) + 스토어 진입점 왕복 매트릭스에 `BOM+LF`·`BOM+CRLF` 2건. mutant: `readBlobText` 를 `blob.text()` 로 되돌리면 **4건** 검출.

**컨테이너 헤더 라벨을 잘라 낸다 + `header.align` 회귀 수정 (백로그 #48)**: 캔버스 컨테이너 헤더가 긴 라벨을 **줄바꿈해 밴드를 넘고 있었다** — 실측: 헤더 `scrollHeight` 28 → **42**(밴드 28 을 14 넘어 부모 패딩으로; 3줄이면 첫 자식 44 에 닿는다). §8 은 헤더/자식 겹침(S8-A)이 *"좌표계상 불가능"* 하다고 하는데, 좌표계는 밴드를 비워 두지만 **렌더러가 텍스트를 밴드 밖으로 내보내면** 그 약속이 깨진다. `LeafNode` 는 이미 리프 라벨을 자르고 있었으니 컨테이너 헤더만 예외였다.

한 줄 clip(`nowrap` + `ellipsis` + `overflow:hidden`) + 전문 `title` 툴팁. 가로로도 박스를 넘지 않게 되어 **캔버스 쪽 경계가 구조적으로 옳아진다**(#41 의 세로 짝).

> [!warning] 같은 커밋에서 **#40 이 넣은 내 회귀**를 고쳤다 — `header.align` 이 죽어 있었다
> sublabel 두 줄을 지원하며 `flexDirection` 을 `column` 으로 바꿀 수 있게 했는데, 그때 `justifyContent` 를 상수 `"center"` 로 둬서 **row 방향에서 `header.align` 이 무시됐다**. 실측: 픽스처 컨테이너 4개 전부 `justifyContent: center` 이고 좌우 여백이 같았다(`start` 인데 중앙 정렬).
>
> 함정은 **방향이 바뀌면 주축과 교차축의 역할이 서로 바뀐다**는 것이다. `align` 은 언제나 *가로* 정렬 의도이므로 row 에서는 주축(`justifyContent`), column 에서는 교차축(`alignItems`)이 그것을 맡는다. 그 매핑을 `headerFlexAxes`(`packages/react/src/headerLayout.ts`) **순수 함수로 뺐다** — `packages/react` 에는 컴포넌트 렌더 테스트 기반이 없어서(모든 테스트가 순수 함수다) 컴포넌트 안에 두면 회귀를 잡을 방법이 없다.

테스트 +5(총 687): `headerLayout.test.ts` — row 는 주축/column 은 교차축 · **가로 정렬 의도가 방향과 무관하게 보존된다**(회귀 탐지기) · `start` ≠ `end` · textAlign 매핑. mutant: `justifyContent` 를 상수 `"center"` 로 되돌리면(#40 회귀 재현) **3건** 검출. 실브라우저: `justifyContent: flex-start`, 밴드 넘침 0, 콘솔 오류 0.

> [!note] export 쪽은 남겼다 — clip 이 **거기서는 틀린 답**이다
> 같은 넘침이 두 렌더러에서 다른 처방을 받는다: **캔버스는 인터랙티브**(툴팁으로 전문을 읽을 수 있고, 안 자르면 자식을 침범한다) **export 는 정적**(잘린 글자를 읽을 방법이 없다). 정적 산출물에서는 살짝 넘치는 라벨이 잘린 라벨보다 낫다 → 경계를 넓히는 것이 맞고 **그건 텍스트 폭 측정이 필요하다**.
>
> 그리고 백로그에 내가 적어 둔 유력안(*"§8 의 `maxAutoWidth` + ellipsis 규칙을 적용"*)은 **채택되지 않은 규칙**에 기대고 있었다 — 02-boxmodel:182 가 *"`maxAutoWidth` 는 최종 스키마에 존재하지 않는다"* 고 스스로 못박아 뒀고 `headerMinW` 도 구현·스키마 모두 없다. 그래서 남은 결정은 "clip 이냐 측정이냐" 가 아니라 **"측정 수단을 넣느냐"** 하나다.

**`layout.justify` — 주축 분배 (01-schema §3.3 — 백로그 #22)**: `placeManual` 이 `justify` 를 읽어 주축의 남는 공간을 나눈다(`start`/`center`/`end`/`space-between`). 스키마·인스펙터 자리는 있었는데 **엔진이 전혀 읽지 않던** 필드다. 01-schema·03-ux 의 미구현 표기를 걷어내고 인스펙터에 노출했다 — 감춰 둔 이유가 "엔진이 안 읽는다" 하나였다.

경계 두 개를 명시적으로 뒀다:
- **`size` 고정일 때만 적용된다.** auto 크기는 자식을 딱 감싸므로 남는 공간이 정의상 0이고, 게다가 크기가 배치 결과에서 파생되어(`autoSize`) 순환이다. 그래서 `placeManual` 은 확정 크기를 `undefined` 로 받아 **구조적으로** 분배를 생략하고, 인스펙터가 "auto 크기 — 남는 공간이 없어 무시된다" 를 함께 적는다(좌표의 "자동배치 — 무시됨" 과 같은 방식).
- **row/column 전용.** grid 는 `align` 과 같은 경계다(엔진이 grid 에서 `align` 을 이미 무시한다).

`space-between` 은 **자식 사이**에만 나눈다 — 자식이 1개면 나눌 사이가 없어 `start` 와 같다. 자식이 넘치면(남는 공간 ≤ 0) 분배하지 않는다 — 클램프하면 넘친 자식이 조용히 겹친다.

> [!warning] 테스트가 구현 버그를 잡았다 — column 에서 헤더 높이를 빼지 않았다
> 가용 주축 길이를 `padding` 만 빼서 계산했는데, column 의 주축은 y 라서 **헤더 밴드(28)도 빼야** 한다. 그대로 두면 `end` 로 밀었을 때 마지막 자식이 content 끝을 28 넘어갔다. 박스 해부학은 `contentOffset` 이 소유하므로 그것을 쓰도록 고쳤다 — 선행 변은 `contentOffset`(헤더 + padding), 후행 변은 padding 이다. **여기서 다시 조립하면 #35 의 부류가 재발한다.**

테스트 +9(총 696): 기본/center/end/space-between 수치(자식 3개 × 160, gap 10, 폭 800 → 남는 공간 268) · column 축 전환 · **auto 크기에서 무시** · 넘칠 때 미분배 · 자식 1개 · **grid 는 대상 아님**. mutant 3종: `justify` 무시 → **4건**, auto 에도 분배 → **1건**, `contentOffset` 대신 padding(헤더 누락 재현) → **1건**. 실브라우저: 인스펙터에 `주축 분배 (justify)` 4칸 + auto 무시 표기 확인.

**연결 도구(E) — 캔버스 엣지 생성 (03-ux §8.1)**: `planEdgeCreation`(`apps/studio/src/components/edgeCreation.ts`) + 캔버스 클릭·팔레트 하단 버튼·`E`/`Esc`/`Tab` 키. **이게 없던 동안 캔버스에서 엣지를 만들 방법이 아예 없었다** — 노드 쪽은 갖췄는데(팔레트 생성 · 순서 변경 · 재부모화) 관계는 소스 타이핑이 유일한 경로였고, `onConnect` 도 UI 의 `edge.add` 도 없었다. 착수 전에 실측으로 확인한 것: `FloatingHandles` 는 **제거된 게 아니라** 엣지 마운트용 앵커로 존재한다(1×1 · `pointerEvents: none` · `isConnectable: false`) — RF 연결 제스처를 쓰려면 그것을 실제 히트 영역으로 바꿔야 하고, 그 순간 스펙의 "테두리 임의 지점" 이 리사이즈 핸들·컨테이너 보더 그립과 같은 8px 링에서 겹친다. 그래서 **클릭 기반 연결 도구를 먼저** 넣고 드래그 경로를 #49 로 세웠다.

**거부 사유가 스펙보다 하나 많다.** §8.1 은 둘(자기 자신·중복)을 적지만 이 리포에는 조상↔자손이 **E211 오류**다(R12) — 만들게 두면 만드는 순간 빨간 진단이다. 그래서 사유가 "통과시켰다면 문서가 어떻게 잘못되는가" 와 1:1 이 된다(`self`=E206 · `hierarchy`=E211 · `kind`=E203 · `missing`=E201). `duplicate` 만 진단 없는 **UI 전용** 규칙이고, 테스트가 그 사실까지 고정한다(중복은 진단 0건임을 확인). 자기 루프 검사는 **조상 판정보다 앞**이어야 한다 — 자기 자신은 자기 조상이 아니라서 뒤에 두면 새어 나간다(테스트로 순서 고정).

**"7종 순환" 은 문서의 kind 순환으로 읽었다** — 내장 kind 는 `default` 1종이고(01-schema §4.3) 7종은 프로토타입 문서가 정의한 것이다. kind 선택을 도구에 넣은 것은 인스펙터 kind 편집이 없어서다(§8.2 미구현): 기본 kind 로만 만들면 회색 선을 잔뜩 만든 뒤 소스를 손으로 고쳐야 한다. 기본 kind 는 **파일에 쓰지 않는다**(P5). 고스트는 **실제 엣지와 같은 라우터**를 쓰고 유효 타깃 위에서는 그 rect 로 라우팅해 확정 경로와 문자 단위로 같다(테스트가 고정).

> [!warning] 자체 리뷰가 내 결함 2건을 잡았다 — 커밋 전
> - **`E` 가 한글 입력 소스에서 죽었다.** letter 키가 자모(`ㄷ`)로 오므로 `e.key` 만 보면 안 걸린다. `Mod+\` 가 이미 같은 함정(`₩`)에 걸렸었고 그 교훈이 `panels.ts` 의 **private 함수**로 갇혀 있었다 — 두 번째 맨키 단축키가 생기는 순간 다시 걸릴 자리였다. `normalizeKey` 를 `apps/studio/src/keys.ts` 로 빼 두 호출자가 공유한다(패널 토글 동작은 불변, `panels.test.ts` 29건 그대로 통과).
> - **연결 도구 중에도 리사이즈 핸들이 살아 있었다.** 도구를 켤 때 선택을 지우지 않으므로(의도 — 인스펙터가 닫히면 배선 중 문맥을 잃는다) 선택된 노드의 핸들 8개가 남아 **테두리를 노린 클릭이 연결이 아니라 리사이즈**가 됐다. `nodesDraggable` 을 끄는 것과 같은 이유로 핸들도 끈다(선택 링은 남긴다). 이 수정이 `nodes` useMemo 에 `connectOff` 를 끌어들여 **선언 순서 함정**도 하나 드러냈다 — 파생 값을 그 useMemo 아래에 두면 렌더 중 TDZ 로 터진다(HMR 이 즉시 잡았다).
>
> 함께 정리: `EdgePlan.edgeId`(파생 id 예측)를 **뺐다** — 새 엣지를 선택하지 않기로 했으므로 프로덕션 소비자가 0인 API 였다. 대신 같은 쌍을 다른 kind 로 여러 번 이어도 id 가 서로 달라 공존한다는 것을 테스트로 고정했다.

테스트 +25(총 721): 성공 경로(기본 kind 생략 · 비기본 기록 · 같은 쌍 다른 kind 허용) · 거부 6종 + 각 진단 짝 · 스토어 통과(EdgeString 기록 · 새 오류 0 · **파생 id 예측이 `resolve` 와 일치** · undo 1회) · kind 목록·순환·정규화 · 고스트 동일성 · `normalizeKey`(`keys.test.ts` — 한글 자모 → 물리 키). mutant 7종 전부 검출(자기 루프 검사 제거 → 2건, 조상 한 방향만 → 1건, 중복에서 kind 무시 → 2건, kind 항상 기록 → 1건, 서수 항상 0 → 1건, 고스트 라우팅 straight → 1건, kind 미존재 검사 제거 → 1건).

**실브라우저 실측(연결 도구는 클릭 기반이라 L3 제약을 받지 않는다 — RF d3-drag 와 달리 합성 클릭으로 구동된다)**: `E` → 십자 커서(pane·node 모두) + 안내 칩 · `Tab`×2 → `default`→`proxy`→`auth`(칩 색 `#c0392b`, 포커스는 body 유지) · `user` 클릭 → 소스 프레임 + 고스트(대시 `7 5`, auth 색) · `rds` 호버 → **초록** 유효 프레임(두께 7.38 = 2/zoom) + 고스트가 rect 로 스냅 · 클릭 → `user->rds~0` 생성(엣지 14→15, 스키마 통과, auth 색·대시 `6 5`) + 소스 자동 해제 · 같은 쌍 재시도 → `이미 있는 연결입니다` + `af-shake` + 엣지 15 유지 · `user`→`user` → `자기 자신에는…` · `llm-path`→`lambda` → `포함 관계끼리는… [R12]` · `llm-path`→`crm` → 생성(**컨테이너 엔드포인트**, 16) · 연결 중 노드 클릭이 **선택을 바꾸지 않는다**(인스펙터 "선택된 요소 없음" 유지) · 연결 중 노드에 `draggable` 클래스 없음 → 종료 후 복귀 · `Esc` 2단(소스 취소 → 도구 종료) · 빈 공간 클릭 = 소스만 취소 · 팔레트 버튼 토글 + 마지막 kind 기억 · 콘솔 오류 0. 소스 패널 실측: `- "user -> rds : auth"` / `- "llm-path -> crm : auth"` 가 **`edges:` 시퀀스 끝, `views:` 앞**에 2칸 들여쓰기로 들어가고 기존 14줄의 정렬 공백·주석은 그대로다.

**탭B 아웃라인 + 개별 숨김 (03-ux §1.3 탭B · §5.6)**: `outline.ts`(순수 트리 모델 — 행 목록·드롭 구간·드롭 해석·엣지 목록) · `reparent.ts`(재부모화 정책 플래너) · `OutlineTab.tsx`(UI) · `canvasApi.ts`(provider 밖 → 안 명령 통로) 신설. 수동 숨김은 `ViewState.hidden?`(옵션 필드 = R9 비파괴 추가) + `computeManualHidden` + 상태바 카운터 + `H`/`Shift+H`.

**착수 전 정찰이 백로그 전제를 깼다.** 내가 적어 둔 *"#47 이 만든 `dropTargetAt`/`insertionAt` 을 그대로 재사용하므로 기하 작업이 0"* 은 틀렸다 — `insertionIndex.ts` 의 9개 export 는 **전부** `Rect`/`point` 를 계약에 들고 있어 트리에서 쓸 수 있는 것이 없다. 결론은 맞았지만 이유가 달랐다(트리는 **행 순서가 곧 문서 순서**라 셀 필요가 없다). 실제 재사용분은 private 였던 순수 판정 둘(`subtreeOf`·`declaresChildren`)을 export 로 푼 것이다. **여섯 번째 틀린 전제**인데 처음으로 착수 **전에** 잡았다.

**정책 중복을 없앴다**: 재부모화 정책이 `Canvas.handleNodeDragStop` 안에만 있어서 두 번째 소비자가 생기는 순간 두 벌이 될 자리였다(`planNodeCreation` 과 같은 실패 양식). `planReparent` 로 빼고 캔버스도 그것을 쓴다 — 두 호출자의 차이는 **앵커 하나**다(마우스가 놓인 자리 vs 지금 있는 자리). 함께 정리: Canvas 의 지역 `isAuto` 클로저와 리사이즈 커밋의 `parentMode` 재조립을 `isAutoParent` 하나로 모았다.

**카메라 통로가 없었다.** provider 경계를 넘는 채널이 둘 있었는데 **둘 다 안에서 밖으로만** 흘렀고(`viewportCenterRef` getter · `canvasReadout` push) `setCenter`·`fitBounds`·`setViewport` 는 레포에서 한 번도 호출되지 않았다. 기존 getter 를 `CanvasApi` 객체로 합쳤다 — 같은 통로를 기다리는 미구현 소비자가 다섯이다(상태바 `줌 %` 메뉴 · 포커스 진입 fit · 검색 프리뷰 · 커맨드 팔레트 `@` 점프 · §2.2 소스 캐럿). **줌은 유지하고 팬만** 한다.

테스트 +55(총 776): `outline.test.ts`(39) — 평탄화·depth·접힌 자손 제외·빈 컨테이너·수동숨김 플래그·**씬에 없는 노드**·구간 3종·드롭 해석 + **같은 부모 전 조합 index 스윕**·사이클 4종·최상위 존·경로 전체(resolveDrop → planReparent → 스토어)·엣지 목록 6종·조상 펼치기·제자리 거부 3종·숨김 대조 3종. `reparent.test.ts`(16) — auto/free 분기·앵커 유무·거부 4종·스토어 통과(화면 위치 유지 ±1px·undo 원자성). mutant 28종 중 **27종 검출** — 남은 하나는 `tsc` 가 잡는 타입 술어였고, 별도로 한 mutant 가 **도달 불가한 중복 조건**을 드러내 코드에서 지웠다.

**실브라우저 실측** — HTML5 DnD 는 합성 `DragEvent` 로 구동했다. `computer` 의 마우스 이벤트는 네이티브 드래그 프로토콜을 시작하지 못하기 때문이고, 그 대신 React 핸들러·상태·스토어·문서까지 **전 경로가 실제로 돈다**(브라우저의 드래그 이미지 렌더만 빠진다). 확인한 것: 트리 18행(아이콘·라벨·`(id)`) + 엣지 14행 · 행 클릭 ↔ 캔버스 양방향(캔버스에서 깊은 노드를 고르면 **조상이 자동으로 펼쳐진다**) · 트리 접기 18 → 3행인데 **캔버스 노드는 18개 그대로**(§5.2) · 눈 → 자손까지 캔버스에서 사라지고 상태바 `숨김 1` · **비-dirty** · `Shift+H` 복귀 · `H` 가 한글 자모(`ㅗ`+`KeyH`)에서도 동작 · 과녁 → 노드 중심이 pane 중심과 **픽셀 동일**하고 scale 불변 · into/before/after/최상위 존 전부 커밋 · **off-by-one 없음**(bedrock 을 lambda 뒤로 → `[apigw, lambda, bedrock, nginx]`) · 최상위로 꺼내도 화면 좌표 (775,484) → (775,484) **픽셀 동일** · 사이클 거부(변경 0 · E999 0) · 유효 파랑 / 무효 빨강 예고 · 삽입선 2px 이 대상 행 변에 정확히 · 엣지 행 클릭 → 선택 + 카메라, 대리자 없는 엣지는 선택 불변 · 콘솔 오류 0.

> [!warning] 구현 후 적대적 리뷰가 내 결함 **7건**을 확인했다 — 전부 커밋 전에 고쳤다
> 6개 렌즈로 찾고 각 발견을 **반증 시도**에 넘겼다(22건 중 11 확인 · 11 반증). 상세 표는 [[03-ux]] §1.3 탭B 구현 현황에 있다.
>
> ① 문서 `collapsed` 자손을 "보임" 으로 보고 — 캔버스에 **아예 없는** 노드가 있는 노드와 똑같이 그려졌다(아이콘도 소실). ② 앵커 없는 부모 변경에서 낡은 좌표가 새 프레임으로 재해석 — **916px 점프**, 진단 0건. ③ 제자리 드롭이 undo 를 오염. ④ 트리 밖으로 나가도 예고가 남음. ⑤ `viewState.hidden` 고아 id 가 **되돌릴 수 없는** 카운터를 남김. ⑥ 조상 펼치기 effect 가 `model` 재계산마다 재실행돼 **사용자가 접어 둔 것이 편집 한 번에 다시 펼쳐짐**. ⑦ 컨테이너 수동 숨김이 **조상↔자손 엣지**를 그림 — R12/E211 이 금지하는 바로 그것이고, 선이 출발 박스를 관통한다.
>
> ⑦이 이 변경이 **새로 만든** 경우다: 접힘만 있던 동안은 접힌 컨테이너 자신이 보여서 안쪽 엔드포인트가 그것으로 승격돼 자기루프로 걸렸는데, 수동 숨김은 지목된 컨테이너 **자신을 없애므로** 승격이 조부모까지 올라간다. 그리고 **내 테스트가 그 결함을 정상으로 고정하고 있었다** — `svcs -> rds` 가 `svcs -> cloud` 로 승격되는 것을 "승격이 잘 된다" 로 확인했는데 `svcs` 는 `cloud` **안**이다. 픽스처에 문서 `collapsed: true` 컨테이너가 없어 ①②도 골든이 침묵했다.
>
> **교훈 둘.** (1) 순수 로직은 유닛 테스트가 다 잡았지만 **상태 갱신 타이밍에 의존하는 배선은 못 잡았다** — 드롭이 `dragstart` 의 React 상태를 같은 틱에 읽던 결함 2건은 합성 이벤트로 **실제로 눌러 봐야** 드러났다. (2) 승격·병합처럼 **파생이 파생을 먹는** 경로에 새 입력을 하나 넣을 때는, 그 입력이 기존 가드의 전제를 깨는지 따로 물어야 한다.

**값 표기 보존 (01-schema §10.1·§10.2 — 백로그 #50)**: `styledValue`(`packages/io/src/document.ts`)가 값을 치환할 때 **원문의 컬렉션 종류를 유지**한다 — 시퀀스로 적혀 있으면 시퀀스로(`[300, 40]`), 맵이면 맵으로. 배열 안쪽에도 적용된다(`waypoints: [[100, 200], …]`). 새로 추가하는 키에는 지킬 원문이 없으므로 flow 맵 그대로다.

**내가 백로그에 적은 근거 두 개가 틀렸고, 스펙을 다시 읽어야 했다.** ① "P1 위반" — P1 은 "소스가 정본" 이고, 표기를 지키라는 조항은 §10.2 의 `컬렉션 스타일을 따른다` 인데 ADR 0004 가 명시하듯 그것은 **시퀀스 항목 편집의 block/flow 축**을 다룬다(값 표기와 다른 층). ② "undo 가 바이트를 되돌리지 못한다" 를 계약 위반처럼 적었지만 undo 의 바이트 동일성을 요구하는 조항은 없다. 실제 근거는 §10.2 가 두 번 내세우는 **diff 안정성**이다.

**그리고 §10.1 이 이미 무언가를 정해 두고 있었다** — *"노드 드래그 … flow 스타일 `{x: 120, y: 340}`"*. `tests/goal.test.ts` 의 게이트가 그것을 "맵으로 쓰라" 로 읽어 `position: {x: 300, y: 40}` 를 고정하고 주석에 `io 는 flow map 으로 기록, §10.1` 이라고 적어 뒀다 — **내 수정이 그 게이트를 깼고**, 그 시점에 멈춰 스펙을 읽었다. YAML 에서 `flow` 는 **인라인/블록 축**이고 단축 표기 `[120, 340]` 도 flow 다. 이 문서는 컬렉션 종류를 말할 때 `flow 맵`·`flow 시퀀스` 라고 따로 적으며(§10.1 엣지 승격 행, §10.2 `컬렉션 스타일` 항목) 드래그 행에는 `flow 스타일` 만 적고 맵을 **예시로** 들었다. 그래서 인라인 요구는 지키고 예시가 남긴 모호함만 해소하는 **명확화**로 처리했다(§10.1·§10.2 에 판단과 근거를 적었다). 판단이 갈릴 수 있는 지점이라 명시해 둔다 — "표기를 하나로 정규화하는 편이 단순하다" 는 반대 논거도 성립하고, 되돌리려면 배선 한 줄 + 테스트 3곳이다.

부수로 드러난 범위: 같은 결함이 `size` 와 **`waypoints` 배열 안쪽**에도 있었다(내 항목은 `position` 만 적었다). 여러 줄로 적힌 값이 인라인으로 접히는 것은 남겨 #51 로 세웠다.

테스트 +22(총 798): `packages/io/src/valuestyle.test.ts` — position 표기 보존 7종(시퀀스·맵·flow 맵 노드 안·줄끝 주석·block 2종·신규 추가) · size 4종(`auto` 포함) · waypoints 4종(단축·맵·혼합·항목 증가) · **가드 5종** · 픽스처 전체 diff 2종("구두점은 그대로, 숫자만 바뀐다"). mutant 8종 **전부 검출** — 처음 스윕에서는 **1종만** 잡혔고(기존 테스트가 position 한 경우만 덮었다) 그래서 가드 테스트를 그때 만들었다. 가드가 지키는 것: `{x,y,z}` 를 배열로 접으면 `z` 가 사라지고, 비유한 수를 접으면 `[NaN, 1]` 이 되어 스키마의 `number` 를 깬다.

**실브라우저 실측**: 캔버스 드래그는 L3 제약(RF d3-drag)이라 아웃라인의 **최상위로 꺼내기**로 확인했다 — 같은 `node.set position` 을 낸다. 픽스처의 `nginx`(원문 `position: [280, 20]`)를 최상위로 옮기니 소스가 `position: [312, 1070]` 이 됐다(예전에는 `{x: …, y: …}`). 건드리지 않은 `user`·`vpn` 의 단축 표기는 불변, 진단 0건.

**정준 키 순서 삽입 (01-schema §10.2 — 백로그 #20)**: `node.set`/`edge.set` 이 없던 필드를 추가할 때 `KNOWN_KEYS` 순서표에서 자리를 찾는다(block·flow 양쪽). 전에는 block 은 무조건 **첫 pair 뒤**, flow 는 맨 뒤였다.

순서의 SSOT 를 **새로 만들지 않았다** — 같은 순서가 이미 코드에 네 번 있다(스키마 `properties` 선언 순서 · `KNOWN_KEYS` · `NodeDef` 인터페이스 · §3.1 표). `KNOWN_KEYS` 를 순서 계약으로도 쓰고, **KNOWN_KEYS ↔ 스키마 선언 순서**를 묶는 가드를 뒀다(원래 did-you-mean 용이라고 적혀 있던 상수라 역할 확장을 명시적으로 잠글 필요가 있었다). 앵커는 **다음 키가 아니라 이전 키**다 — 다음 키의 줄 앞에 넣으면 그 키의 앞 주석이 새 키 위로 올라가 #38 과 같은 결함을 새로 만든다.

**이 계약을 잠그는 테스트가 하나도 없었다.** `valuestyle.test.ts` 의 신규 키 케이스는 헬퍼가 줄을 정규식으로 모아 순서 비민감이고, 의미 동치성·property 테스트는 `hashValue`(키 정렬) 비교라 원리적으로 면역이다 — 그래서 구현이 스펙을 어기고 있는데도 스위트가 초록이었다. **가드를 먼저 쓰고**(9/16 실패) 구현했다. mutant 스윕이 결함을 하나 더 드러냈다: 앵커 비교가 `<` 면 순서표에 없는 키를 둘 넣을 때 **두 번째가 첫 번째 앞에 꽂힌다**(둘 다 랭크 `Infinity`) → `<=` 로 고치고 테스트 추가.

**엣지 routing 기본값 복귀 (03-ux §8.2 — 백로그 #15)**: 세그먼트 앞에 `기본값` 칸. 그 칸은 세그먼트에만 있는 센티널이고 문서에는 **필드 삭제**로 나간다(`inheritAsAbsent`). 부착변의 `자동` 과 다른 이유는 `auto` 는 스키마에 있는 실제 값이지만 라우팅에는 "kind 에 맡김" 을 뜻하는 값이 없다는 것 — 부재만이 그 의미다.

**막고 있던 것은 UI 가 아니라 모델이었다**: 세그먼트가 `def.style.routing`(kind 기본값이 덮인 **실효 값**, 언제나 채워져 있다)을 읽고 있어서 "문서가 안 적었다" 를 표현할 수 없었다. `ResolvedEdge` 에 **문서 값** `routing?` 을 옵션 필드로 실어 둘을 구분했다(R9 비파괴). 실측: `기본값` → `직선` → `기본값` 왕복에서 io 가 문자열 엣지를 객체로 승격했다가 **다시 EdgeString 으로 강등**해 `"svcs -> rds : data"` 원문으로 정확히 돌아온다(§10.1 대칭).

**badges — 만들지도 지우지도 않고 W309 로 알린다 (백로그 #18)**: 결정 전문은 [[01-schema]] §3.1 의 note.

내 가설(*"layout 이 공간을 예약하는데 아무도 안 그린다면 sublabel(#40)과 같은 상황"*)이 **둘 다 틀렸다**. 02-boxmodel 은 기하를 예약하지 않고(헤더 높이는 `sublabel` 만 본다), 그 파일의 유일한 badges 언급은 *"이 스케치는 계약이 아니다"* 블록 안이다. 그리고 **03-ux §1.5 가 이미 "의도적으로 제외" 라고 결정해 뒀다**. sublabel 때는 근거가 네 갈래여서 "렌더러가 미준수" 판정이 났지만, 여기서는 근거가 필드 표 한 줄이고 같은 문서가 그것을 스스로 철회했다 — v1 범위 문서(00-DESIGN §3 · R1~R40 · 09-verification) 어디에도 한 줄이 없고 06-export 의 `PlacedBadge` 는 정의 자체가 없다.

남은 진짜 문제는 **조용함**이었다: 스키마·타입·`KNOWN_KEYS`·`node.set` 유니온에 다 있어서 깨끗하게 검증을 통과하는데 진단 0건으로 사라진다. 이 리포는 "적었지만 효과가 없다" 를 이미 W 로 알리므로(W302·W303·W304) 그 부류에 넣었다. **같은 부류가 하나 더 있었다** — `icons.inline` 도 소비자가 0이라, W309 는 필드 하나가 아니라 부류를 가리킨다.

테스트 +32(총 830): `keyorder.test.ts`(18 — 순서 6종·주석·CRLF(#43 특성)·#38 가드·flow 3종·엣지·SSOT 4종) · `validate.test.ts` W309 7종 · `resolve.test.ts` routing 3종 · `inspectorEdits.test.ts` 4종. mutant 14종 중 **13종 검출**(남은 하나는 형제 키가 같은 컬럼이라 등가). 실측: CLI `validate` 가 `W309 W nodes.0.badges … / 0 error, 3 warning` · 인스펙터 라우팅 4칸 + `— kind 기본값: orthogonal` 힌트 · `svcs` 에 endpoint 를 넣으면 **`variant` 와 `layout` 사이**에 들어가고 `id: svcs` 줄의 주석이 보존된다.

**주석 소유권 — index 삽입이 주석과 주인 사이를 파고들지 않는다 (백로그 #38)**: `insertPointBefore`(`packages/io/src/document.ts`)가 대상 항목의 **앞줄 주석 블록보다 앞**을 삽입점으로 준다. 세 경로가 쓴다 — `node.add`(index) · `edge.add`(index) · `node.move`(목적지).

YAML 에서 항목 앞 자기 줄의 `#` 주석은 그 항목의 `commentBefore` 인데, 주석 줄은 항목 **range 밖**이라 `itemLineStart` 로 삽입하면 그 사이를 파고든다. 결과 YAML 이 유효해서 손상 가드(ADR 0005)도 진단도 침묵했다 — 저장하면 주석의 의미가 조용히 달라진다. 뒤에서 앞으로 연속된 **주석·빈 줄**을 훑고 그 런에 주석이 하나라도 있으면 런 시작을 준다(`빈 줄 + 주석 + 항목` 이 하나의 시각적 묶음이라서). **주석이 없으면 예전 동작 그대로** — 빈 줄만 있는 런은 의미를 옮기지 않는다.

가드를 먼저 썼다(7/14 실패 → 구현 → 17/17). 합성 문서로 끝내지 않고 **실제 픽스처의 구역 헤더**(`# ── 외부 ──`, `# ── AWS 운영망 ──`)로도 고정했다 — 그것이 이 결함이 위험한 이유 그 자체다. mutant 7종 전부 검출.

**제거·이동-출발은 일부러 대칭으로 만들지 않았다**(#52 로 세웠다). ADR 0004 가 *"삽입만 고치면 그 상태를 만드는 제거 경로가 남는다"* 는 교훈을 주지만 그 사례는 제거가 **무효 YAML** 을 쓰는 정확성 결함이었다. 여기는 양쪽 다 유효하고 *"주석을 누가 소유하는가"* 라는 **판단**이며, 파서는 구역 헤더와 항목 설명을 구분할 수 없다 — 픽스처의 `# ── 외부 ──` 는 `user` 설명이 아니라 묶음 헤더인데, 함께 지우면 눈에 보이지 않는 데이터 손실이 된다. 남기면 diff 에 보이고 되돌릴 수 있어서 되돌릴 수 있는 쪽을 골랐고, 현재 동작을 테스트로 고정했다.

실측(실브라우저, 실제 픽스처): 아웃라인에서 `nginx` 를 `cloud` 위쪽 띠에 놓으면 최상위로 옮겨지면서 **`# ── AWS 운영망 ──` 헤더 앞**에 놓이고 헤더는 그대로 `cloud` 를 설명한다. 예전에는 헤더와 `cloud` 사이에 끼어 헤더가 `nginx` 것이 됐다.

**`core.validate` 를 `unknown` 에 대해 던지지 않는 함수로 (백로그 #30)**: `validate(input: unknown)` 이 계약인데 타입이 어긋난 잎에서 `TypeError` 를 던졌다. 던지면 `io.checkSource` 의 try/catch 가 **위치 없는** E000 "검증 불가 상태" 하나로 뭉개서 사용자는 어느 줄이 문제인지 알 수 없다.

**케이스를 손으로 열거하지 않고 fuzz 로 찾았다**(`validate.fuzz.test.ts`, fast-check) — 손 열거는 상상한 모양만 덮고 이 함수의 위험은 정확히 "상상하지 못한 모양" 이다. 구조는 스키마를 흉내 내고 **잎만 적대적으로** 만드는 arbitrary 라야 깊은 경로가 열린다(완전 무작위 JSON 은 `version` 검사에서 조기 탈락). 백로그가 적어 둔 3건 외에 `views: [null]` · `icons: {inline: null}` · 문자열 `children` 을 더 찾았다.

**가장 큰 발견은 그 다음이다 — 잎 하나의 타입 오류가 의미검사 전체를 껐다.** `fatal` 이 경로의 첫 조각만 봐서 `nodes[0].z` 도 "nodes 붕괴" 로 취급했고, 노드 하나에 `z: "x"` 를 적으면 id 중복(E202)·미존재 참조(E201)·조상↔자손(E211)이 **통째로 사라졌다**(실측). 주석이 적어 둔 의도(*"version/nodes 누락, 타입 붕괴"*)와 코드가 어긋난 것이라 `path.length === 1` 로 좁혔다. **이 좁힘과 잎 가드는 한 쌍**이다 — 좁히면 의미검사가 깨진 문서에 실제로 도달하므로 가드 없이는 크래시가 늘어난다.

설계: 잎을 만지는 자리마다 `strOf`/`arrOf`/`objOf` 를 통과시키고 타입이 어긋나면 **조용히 건너뛴다** — 스키마가 이미 그 경로에 E101/E104 를 냈다(관련 필드 전부 스키마에 타입이 있다). 겹쳐 내면 중복 마커가 쌓이고, 더 나쁘게는 **원인을 잘못 지목하는 진단**이 된다: `from`/`to` 가 둘 다 없으면 `undefined === undefined` 라서 `E206 from == to ("undefined")` 가 나왔다. 유령 진단 4종을 없앴다(E206 자기 루프 · E201 `"undefined"` · 스칼라 `kinds` 의 미사용 kind `"0"` · 배열로 적힌 엣지의 미지 키 `"0"`). 정규화 층은 반대로 **자리를 지킨다** — 객체가 아닌 노드 항목을 걸러내면 뒤 형제의 진단 경로가 한 칸씩 밀리므로 빈 노드로 채운다.

**엣지 진단의 인덱스를 원문 기준으로**(#30-3): `edgeAt[i]` = 정규화된 `doc.edges[i]` 의 원문 인덱스. 파스 실패한 EdgeString 이 앞에 있으면 뒤 엣지의 마커가 그 실패한 줄에 찍혔다.

테스트 +22(총 869): `validate.fuzz.test.ts`(7 — property 2종 × 4000·2000 runs + #30 지목 5종) · `validate.test.ts` +11(유령 진단 4종·자리 지킴·잎 오류가 나머지를 끄지 않음 3종) · `checksource.test.ts` +5(위치 있는 진단 4종 + #30-3 인덱스). mutant 26종 중 **22종 검출** — 남은 4종은 전부 **관측 불가**임을 확인했다(`isContainer` 의 undefined 키 · `ancestry` 의 undefined 원소 · `detectVariantCycles` 의 `extends` · `layout.mode`). 이들은 크래시 가드가 아니라 `!` 를 쓰지 않기 위한 **타입 정직성**이라 테스트로 지킬 대상이 아니다. 반대로 `doc.nodes` 에 씌웠던 `arrOf` 는 **지웠다** — 바로 위 `normalizeDoc` 이 만든 배열이라 불변식이 같은 파일에서 증명되고, 남기면 "배열이 아닐 수도 있다" 는 거짓 신호가 된다.

실측(실브라우저, 소스 패널): `- {id: a, z: "x"}` / `- {id: a}` / `- a -> nope` 세 줄에 마커 3개 + 상태바 `오류 3`(전에는 첫 줄 하나만). `- "쓰레기"` / `- a -> nope` 는 각각 E106·E201 이 제 줄에 찍힌다(전에는 둘 다 앞 줄).

**io 잔여 소품 네 갈래 (백로그 #11)** — 한 줄짜리 리팩터 메모가 정확성 결함 둘을 감추고 있었다. 항목별 실측 조사 + 적대 검증(12 에이전트)으로 갈랐다.

**flow 구분자 흡수 스캔이 주석에 눈이 멀었다**: `removeFlowSeqItem`·`removePair` 의 구분자 흡수가 `/\s/` 스캔이라 (i) 구분자 뒤 같은 줄 주석에서 보호 공백을 먹어 `[#` → `MISSING_CHAR`(시퀀스 전용), (ii) 구분자가 주석 다음 줄이면 쉼표를 못 먹어 `[ ,` → `UNEXPECTED_TOKEN`(시퀀스·맵 양쪽). 손상 가드가 잡아 파일은 안 망가지지만 studio 에서는 op 가 취소되고 E999 만 떠서 **그 노드를 지울 수도 옮길 수도 없었다**. `flowSeparatorSpan` 하나로 고친 뒤 두 호출자가 공유한다 — **순서가 중요하다**(먼저 고치고 그 다음 추출. 반대로 하면 결함을 공통부로 승격한다).

**삽입 `index` 정의역을 강제로 바꿨다**: 백로그가 인용한 01-schema §10 에는 이 계약이 없고(전문에 `index` 0회), 03-ux §1.3 이 *"그 정의역에 아예 들어가지 않는 것"* 이라는 **생산자 규율**로 적어 뒀다 — 어느 층도 검증 의무를 지지 않았다. `core.isValidInsertIndex` 를 두고 core·io 가 같은 술어로 0 이상의 정수만 받는다(clamp 가 아니라 거부 — clamp 는 음수를 중간 삽입 경로로 넣어 #9·#38·#39·#52 표면을 건드린다). `node.move` 의 별개 분기(io 가 이미 clamp 하고, flow 표기에서는 `relocateNode` 가 발동조차 않아 io 안에서 두 결과를 냈다)도 함께 닫혔다. 별건: `edge.add` 의 역연산이 `ids[op.index]` 를 써서 `index > len` 에서 `id: undefined` 를 만들어 **undo 가 영구 실패**했다 — 삽입 실효 위치로 고쳤다.

**폭 0 값의 줄끝 주석이 값에 흡수됐다**: 값 없는 키(`label: # todo`)의 null 값 range 시작이 `#` 위치라 값 치환이 그 사이 공백을 먹어 `label: L# todo`(값이 `"L# todo"`) 가 됐다 — 오류 0건·가드 통과·core 와 의미 분기. 폭 0 이면 콜론 뒤에 **삽입만** 한다. 블록 값 위의 주석은 안 고쳤다(§10.2 가 승인한 접힘 #51 + 주석 이주는 #52 판단).

**빈 맵은 결함이 없었다**: 중첩 맵에 키를 삽입하는 op 자체가 없다(`NodeField`/`EdgeField` 가 평면). 확인을 테스트로 남기고 ADR 0003 의 미검증 표시를 지웠다. `setMapField` 의 "빈 block 맵" 분기는 도달 불가여서 제거.

**§10.1 의 무손실 조건이 반만 구현돼 있었다**: 객체 엣지의 문자열 강등은 *"무손실 왕복이 확인될 때만"* 인데 `edgeStringIfExpressible` 은 필드 표현 가능성만 보고 주석을 안 셌다. **출하된 버튼 둘**(엣지 인스펙터 "모두 제거" · 마지막 waypoint 더블클릭)이 항목 내부 주석을 조용히 지웠다. 주석·앵커·태그가 있으면 강등하지 않는다.

**패치 실패가 캔버스를 영구히 얼렸다**: `applyOpsAtomically`·`recompute` 의 catch 가 E999 를 `this.diagnostics` 에 **누적**하고 `recompute` 는 error 하나에 조기 반환하므로(§2.1), 한 번 실패하면 **이후 성공한 모든 편집이 캔버스에 닿지 않았다**(탈출구는 소스 패널 타이핑·리로드·파일 열기뿐). 패치 실패는 doc·source 를 건드리지 않아 문서는 여전히 유효하므로 그것을 문서 오류로 세는 것이 범주 오류였다 — 문서 진단과 연산 진단을 분리하고 시도마다 소거한다(화면 표시는 그대로. 사라지는 것은 "차단" 자격뿐).

**flow 뷰 치환 주석은 결정 대기로 이관했다(#9·#52)**: 적대 검증 2/2 가 반박했다 — ADR 0004(accepted)가 수용한 한계이고, 필드 단위 편집으로 바꾸면 앵커를 보존하게 되어 #9 에 들어가며 주석 소실이 주석 낡음으로 바뀌어 #52 판단을 요구한다. 현행을 바이트로 고정하고 ADR 0004 문장을 바로잡았다(**블록 경로가 더 넓다** — 한 줄 항목이 여러 줄로 펼쳐지고 `collapse: [a, b]` 도 block 이 된다).

테스트 +45(총 914): `flowsep.test.ts`(18) · `valuestyle.test.ts` +11 · `comments.test.ts` +7 · `patch.test.ts` +7 · `editorStore.test.ts` +3. mutant 22종 중 **19종 검출**(남은 3종은 도달 불가 단정 · `compute` 오류 소거(엔진을 던지게 만드는 문서를 만들 수 없다) · 강등 차단의 앵커 부분(그 자체로는 결함이 아닌 보수적 선택)). 실측(실브라우저, 출하된 버튼): 인스펙터 "모두 제거" 가 `waypoints` 만 지우고 `to: b            # 목적지는 손으로 골랐다` 의 주석과 열 정렬을 그대로 남긴다 — 예전에는 항목이 `- "a -> b"` 로 바뀌며 주석이 사라졌다.

**삭제 UI — 노드·엣지·뷰 (백로그 #54)**: op 층은 완비인데 UI 생산자가 0곳이었다. 정책 플래너 `deletion.ts`(`planNodeDeletion`/`planEdgeDeletion`) + 트리거 넷 — `Delete`/`Backspace`(03-ux §9.1 은 `Delete` 만 적지만 Mac 키보드에 그 키가 없어 확장) · 인스펙터 삭제 버튼 · 뷰 칩 ✕ · RF `deleteKeyCode={null}`.

**착수 전 설계 전제를 실측 검증했더니 여섯 개가 틀렸고, 그중 둘이 #54 보다 컸다.**

**`dispatch` 가 문서를 재검증하지 않았다** — `diagnostics` 는 `ingestSource` 전용이라, 연쇄를 빠뜨려 무효 문서가 되어도 진단 0건이었고 `compile` 이 끊긴 엣지를 조용히 버려 화면상 정상이었으며 `save()` 가 그것을 디스크에 쓰고 dirty 를 풀었다(그 뒤 소스 패널 편집은 영구 거부 — `checkSource` 의 기준선 강등은 **문법** 오류에만 있다). 03-ux §2.1 의 "캔버스 정지" 는 **소스 패널** 파이프라인 규칙이라 이 경로에 적용되지 않는다. `applyOpsAtomically` 성공 후 재검증을 넣었다(롤백은 안 한다 — 이미 오류를 품은 문서를 열어 고치는 경로가 있다). 리포가 이 침묵을 테스트 주석으로 적어 두고 있었다.

**그 재검증이 `planReparent` 의 구멍을 즉시 드러냈다** — 픽스처의 `nginx` 를 `svcs` 로 옮기면 `nginx -> svcs` 엣지가 포함 관계가 되어 E211(R12)인데, `planEdgeCreation` 이 엣지를 **만드는** 쪽에서 막는 그 규칙이 **옮기는** 쪽에는 없었다. 이동 서브트리 ↔ 새 조상 사슬을 대조해 거부한다.

**파생 엣지 id 의 서수가 밀린다** — `~n` 은 그 쌍의 등장 순번이고 core·io 가 op 마다 다시 센다. 같은 쌍을 오름차순으로 지우면 **조용히 엉뚱한 엣지가 지워진다**(실측: `[~0, ~1]` → 첫째와 셋째). 부수 엣지는 문서 인덱스 **내림차순**으로 낸다. **병합 엣지**(화면의 선 하나 = 문서 엣지 N개)는 `EdgeInspector` 의 전파 선례대로 `sources` 전체가 대상이다.

**확인 모달을 만들지 않았다** — 리포에 modal·dialog·confirm·컨텍스트 메뉴가 하나도 없다(§4.2·§5.1 은 스펙에만). 대신 버튼 라벨이 **누르기 전에** 연쇄를 밝히고(`삭제 (자손 4개 · 엣지 5개 · 뷰 1개 재작성 함께)`) 사후 배너가 요약한다. 뷰 재작성은 undo 로도 주석이 안 돌아오므로 배너가 그렇게 적는다. **활성 뷰 `전체` 폴백**은 기존 동작이 아니라 새 코드였다(`view.remove` 는 `activeViewId` 를 안 건드린다). 함께: `pruneHidden` 이 `sessionCollapsed` 를 안 걷어 **undo 로 죽은 세션 오버라이드가 부활**하던 것을 고쳤다.

테스트 +24(총 938): `deletion.test.ts`(20) · `reparent.test.ts` +4. mutant 14종 중 **13종 검출**(남은 하나는 도달 불가로 확인 후 코드에서 제거). 실측(실브라우저): 인스펙터 버튼 → 18→13 노드·`svcs` 엣지 5개 소멸·스키마 통과·배너 경고 / `Delete` → `Mod+Z` 복원 / 소스 패널 포커스에서 무반응 / 뷰 칩 ✕ → 상태바 `뷰: 전체`.

**`save()` 유효성 가드 + 의미 오류 기준선 강등 (백로그 #55)**: `save()` 가 검사 없이 디스크에 쓰고 dirty 를 풀었다. #54 의 재검증이 무효 문서를 보이게 만들었으니 나가는 문을 닫았다 — 판정은 소스 패널과 **같은 규칙**(기준선 대비 **새** 오류만 차단, 기준선은 `savedSource`)이다. 전부 막으면 이미 오류를 품은 파일을 고치는 중인 사용자가 중간 저장을 못 한다.

**그 김에 `checkSource` 의 비대칭을 없앴다 — 이쪽이 더 크다.** 기준선 강등이 **문법 오류에만** 있어서 E201 하나를 품고 열리는 파일은 소스 패널에서 주석 한 글자도 못 고치는 문서였다. 의미 오류에도 같은 코드별 예산을 적용했고(path 대조는 항목이 밀리면 오판한다), 강등된 진단은 **경고로 계속 보인다**(숨기면 고칠 대상을 잃는다).

실패는 문서 진단이 아니라 연산 진단(`opError`, kind `save`)으로 나간다 — 저장 실패는 문서를 바꾸지 않으므로 문서는 여전히 유효하다. 성공한 저장은 직전 패치 실패 잔상도 지운다.

테스트 +11(총 949). mutant 8종 전부 검출. 실측(실브라우저): 끊긴 엣지를 붙여넣으면 `미적용 소스 오류 3` 으로 커밋 거부·캔버스 18노드 유지·커밋된 문서는 통과. "이미 오류를 품은 파일을 계속 편집·저장" 쪽은 파일 피커가 필요해 브라우저로 확인하지 못했고 유닛 테스트가 덮는다.

**앵커 그래프 Phase 1 (백로그 #56 · [[0006-anchor-graph]])**: 앵커·별칭을 CST 에서 한 번에 뽑은 **명시적 곁테이블**(`packages/io/src/anchors.ts`)을 io 가 소유한다. 그동안 앵커 규칙이 부딪힌 자리마다 자라 여섯 벌이었고 서로 어긋났다 — 같은 문서에서 flow 항목이 2개면 제거를 **거부**하는데 1개면 **조용히 지웠다**. 근본 원인은 "별칭이 몇 개인지 아무도 모른다" 였고, 그것을 알자 규칙이 하나가 됐다: *별칭이 편집 스팬 밖에 남는 정의는 지우지도 대체하지도 않는다.* **#39**(flow 삽입이 앵커를 가로채 undo 가 막다른 길)·**#53**(맵 pair 제거가 없던 `""` 키를 만든다)이 그 안에서 닫혔다.

**토큰 스팬은 역스캔 + 자기검증**이다 — `srcToken.props` 가 노드 레벨에서 `undefined` 라(실측 16종) CST 로는 못 얻고, verbatim 태그에 `,`·`:` 가 들어가 전방 토크나이저도 못 쓴다. 찾은 이름이 `node.anchor` 와 다르면 **불투명**으로 후퇴해 거부한다(틀린 오프셋으로 바이트를 자르지 않는다).

**구현 중 설계 다섯 군데가 틀린 것으로 드러났다.** 둘은 내가 방금 쓴 코드의 결함이었다 — 역스캔이 **주석 안의 같은 이름 앵커**를 집어 새 항목이 주석에 먹히는 조용한 손상을 만들었고(주석 선마스킹으로 수정), **이름→항목 맵** 모델이 같은 이름 재정의에서 판정을 틀리게 했다(YAML 은 재정의를 오류 없이 받고 별칭은 최근접 정의에 묶인다 → 문서 순서 배열). 셋째로 **태그도 재바인딩한다**(`[!!map {id: x}, {id: y}]` → x 를 지우면 y 가 타입을 물려받는다)를 테스트가 드러내 대상을 props 전체로 넓혔다. 넷째, 판정 범위를 실제 삭제 스팬으로 잡았더니 block 시퀀스 range 가 첫 항목의 `-` 에서 시작해 **시퀀스 자신의 앵커**를 오판했다. 다섯째는 아래.

**#54 가 심은 결함이 드러났다**: 앵커 가드가 거부해도 삭제 UI 가 "삭제됨" 배너를 띄웠다(실브라우저). `dispatch` 가 실패를 `opError` 로만 표시하고 호출자에게 안 알려줬기 때문이다 — `Promise<boolean>` 으로 바꿨다. 함께: `ingestSource` 가 **원본**(CRLF 가능)을 파싱해 그래프 오프셋이 스냅샷 소스(LF)와 어긋날 수 있었다(#32 불변식 A 를 그래프에도 적용).

**오래된 사각지대를 닫았다** — *"fast-check property 가 앵커를 생성하지 않아 못 잡는다"*(이 문서의 남은 위험). `anchorprop.test.ts` 가 앵커 문서 7종 × 300 runs 를 **기대값 표**와 함께 돌린다. 계약은 **(성공 ∧ core≡io) ∨ 명확한 거부**이고, 거부만 잔뜩 나오면 실패하도록 통계로 막았다 — 가드가 전부 거부로 후퇴해도 초록이 되는 자기기만을 차단한다. property 는 곧바로 **#9 의 분기 표면이 내가 고른 한 문서보다 넓다**는 것을 찾았다(별칭이 편집 가능한 필드 값을 가리키면 언제나).

인스펙터에 **노드 단위** 공유 배지를 붙였다(필드 단위는 섹션 5개 시그니처를 바꿔야 하고 `kinds` 아래 앵커는 대응 필드가 없다). 문구는 상태가 아니라 **결과**를 말한다 — `고치면 N곳도 바뀜` / `N곳에서 빌려온 값`. Phase 1 은 그 편집을 막지 않으므로(#9 Phase 2) 사용자가 무엇을 조심할지 알아야 한다.

테스트 +61(총 1010). mutant 14종 중 13종 검출(남은 하나는 토큰 경계 이중 방어 — 스캔 멈춤 집합이 같은 일을 해서 도달 불가, 주석에 명시). 실측(실브라우저): `&brand` 정의 노드에 `고치면 1곳도 바뀜`, `*brand` 노드에 `1곳에서 빌려온 값` · 별칭이 살아 있는 노드 삭제는 **거부되고 거짓 배너가 뜨지 않는다**.

**export 라벨 가로 넘침 — 렌더러에 위임 (백로그 #48)**: 세로(#41)는 경계를 넓혀 닫았지만 가로는 남아 있었다. layout 이 텍스트를 재지 않아 상자 폭이 라벨 길이를 모른다(리프 auto 는 `defaultSize` 상수). **clip 은 export 에서 틀린 답**이다 — 정적 SVG 엔 툴팁이 없어 잘린 글자를 읽을 방법이 없다. 캔버스는 clip+툴팁이 맞고(인터랙티브) export 는 다른 처방을 받는다.

`textLength` + `lengthAdjust="spacingAndGlyphs"` 로 렌더러가 주어진 폭에 **압축**한다. 폰트를 재지 않으므로 결정성(같은 입력 → 같은 SVG 바이트)이 유지된다. **조건부로 붙이는 것이 핵심**이다 — `textLength` 는 정확한 폭을 강제하므로 짧은 라벨에 붙으면 글자가 상자 가득 늘어난다. 판정은 `estimateTextWidth` 상수표 어림으로 하고, **한글·CJK 를 전각으로** 센다(`0.6` 균일 어림은 이 리포의 한국어 라벨을 40% 좁게 봐서 정작 넘치는 것을 놓친다). 헤더뿐 아니라 리프 label·sublabel·endpoint 도 같은 판정을 받는다.

테스트 +10(총 1020). mutant 7종 전부 검출. 실측(실브라우저 `getBBox`): 픽스처의 `Bedrock LLM 경로 (AWS 관리형)` 은 자연 폭 **189.4px** / 가용 **172px** 로 17px 넘치고 있었고, 지금은 정확히 172px 에 들어가며 **한 글자도 잘리지 않는다**. 나머지 라벨은 무변경(골든 스냅샷 바이트 동일).

**1280 미만 팔레트 자동 접힘 (§1.1)**: `matchMedia("(max-width: 1279px)")` — 임계값 교차에서만 발화한다(`resize` 리스너면 창을 드래그하는 동안 매 프레임). 실측: 1279 → 접힘(캔버스 583px), 1280 → 열림(435px).

**접기가 저장된 취향을 쓰지 않는다.** 1280은 "최소 지원 해상도" 라 사용자 선호가 아니라 레이아웃 제약이다 — 보이는 값을 파생으로 둔다: `의도 && !(좁음 && 대상 && 사용자가 무시함)`. 네 전환 전부 실브라우저 확인: 좁아짐 → 접힘(저장값 `"1"` 유지) / **넓어짐 → 되돌아옴** / 좁은 폭에서 사용자가 열면 열리고 resize 가 또 와도 안 접힘 / 좁은 폭 재진입 → 제약 재적용.

> [!note] #36 의 `persist: false` 를 파생 모델이 대체했다
> 앞선 판본은 `setPanel(name, false, {persist: false})` 로 화면만 접었다. 리뷰 검증자가 **그 방식도 호출자가 진입 에지 가드(`isNarrow && !wasNarrow`)를 쓰면 옳게 동작한다는 것을 실측으로 증명**했다(내가 남긴 우려를 기각). 그래도 파생으로 바꾼 이유는 두 가지다: (a) 넓어질 때 되돌아오지 않아 창을 잠깐 좁혔다 넓히면 사용자가 닫지도 않은 팔레트가 사라진 채 남는다, (b) 정확성이 호출자의 에지 가드라는 **구현 디테일**에 걸려 나중에 누가 평범한 resize 리스너를 쓰면 조용히 깨진다. 파생이면 스토어가 강제한다 — 테스트가 "사용자가 연 뒤 resize 5연발" 을 그대로 재생해 고정한다.

자동 접힘 대상은 팔레트뿐이다(§1.1 이 그것만 규정). 733px 에서 소스·인스펙터까지 열면 캔버스 256px(자동 접힘 전 191px). 그보다 좁은 폭의 축소는 스펙이 우선순위를 안 정해 넣지 않았다.

> [!warning] 3분할이 서면서 §1.1 자동 접힘의 대상이 처음 생겼다
> 733px 뷰포트에서 팔레트+소스+인스펙터가 다 열리면 캔버스 pane 이 **191px**(줌 16%)까지 눌린다(실측). "1280 미만이면 크롬 자동 접힘"(§1.1)이 미구현인 것은 그대로지만, 이제 접을 대상(팔레트)이 실제로 존재한다 — #26 의 근거가 갖춰졌다.

**패널 상태 uiStore 통합 (04 §3.1)**: `apps/studio/src/panels.ts` — 전에는 App 지역 상태 3개(`usePersistentToggle`) + Toolbar prop 6개 + 키 분기 3개로 흩어져 있었다. 흩어짐이 실제 비용을 냈다: `Mod+B` / `Mod+Alt+B` 가 **분기 순서에 가려지는 함정**을 주석으로 막고 있었다("Alt 를 먼저 봐야 한다"). 이제 `PANEL_SHORTCUTS` **정확 일치 표 조회**라 그 함정이 없다.

`usePersistentToggle.ts` 는 소비자가 App 하나뿐이어서 통째로 삭제했다. Toolbar 는 prop 대신 스토어를 직접 구독한다(§6 커맨드 팔레트가 같은 묶음을 또 요구하지 않게).

**#26 이 요구하는 것을 감당한다**: `setPanel(name, open, {persist: false})` 가 화면만 접고 **저장된 사용자 설정은 남긴다** — 창을 잠깐 좁혔다고 설정이 영구히 지워지면 안 된다. 리사이즈 반복에도 멱등(같은 값 → 알림 없음 → 리렌더 없음). 사용자가 좁은 폭에서 직접 열면 열린다.

폭(§1.1 소스 패널 28~60%)은 일부러 안 넣었다 — 그 기능이 미구현이라 지금 넣으면 죽은 상태다. 넓어질 때 auto-restore 할지는 스펙이 안 정했고 `persist: false` 덕에 어느 쪽을 골라도 저장값이 안전하므로 #26 의 UX 결정으로 남겼다.

실측: 세 패널 독립 토글 + localStorage 즉시 반영 → 리로드 후 전부 닫힌 채 복원 / 실키 `Mod+Alt+B`·`Mod+B` 가 서로 안 가림(`["1","1","0"]`) / `Mod+\` 소스 토글 / `Mod+Alt+S` 는 표에서 null → 저장으로 흘러감(전과 동일) / 진단 패널 세션 전용 / HMR 후에도 진단 유지. 테스트 21건.

> [!warning] 내가 쓴 테스트가 **절대 실패할 수 없었다** (리뷰가 high 로 잡음)
> `persist: false` 를 지키는 유일한 테스트를 `globalThis.localStorage?.getItem(k) ?? "1"` 로 썼는데, studio 테스트 환경은 `environment: "node"` 라 `localStorage` 가 아예 없다 — optional chain 이 undefined 를 내고 `?? "1"` 이 덮어서 **두 단정문이 `"1" === "1"` 로 붕괴**했다. #36 의 핵심 계약이 무커버리지였다.
>
> 가짜 저장소를 주입하고(stub → 동적 import 로 초기화 읽기까지 덮는다) mutant 로 검증했다: `persist` 가드를 지우면 → 실패, 초기화가 저장값을 무시하게 하면 → 실패. 이제 실제로 계약을 지킨다.
>
> **3번째 렌즈가 이 사용자에게 직접 영향 있는 것 둘을 더 잡았다**:
> - **한글 입력 소스에서 `Mod+\` 가 죽는다** — macOS 2벌식은 물리 백슬래시 키를 `₩` 로 재배치하므로 `e.key` 가 `"₩"` 로 온다. `e.code`(물리 키, 배열 독립) 폴백을 넣었다 — `Backslash` → `\`, `KeyB` → `b`. 자모가 오는 letter 키도 같이 해결된다.
> - **HMR 마다 진단 패널이 닫혔다** — 모듈 스코프 상태가 재초기화되는데 세션 전용 값은 localStorage 에서 복구할 수 없다. `import.meta.hot.data` 로 이어붙였다(프로덕션 번들에는 없는 분기). 실측: `panels.ts` 를 두 번 건드려도 열린 채 유지.
> - 저장값 파싱을 엄격하게: `raw === "1"` 만 쓰면 못 알아보는 값(구 포맷·손상)이 전부 "닫힘" 이 되어 **기본값이 열림인 패널이 조용히 닫힌다**. `"1"`/`"0"` 만 인정하고 나머지는 기본값으로. mutant 로 검증(엄격 파싱 제거 → 2건 실패, code 폴백 제거 → 1건 실패).
>
> 함께 고친 것: 표 조회가 **`Object.prototype` 상속 멤버를 해석**했다(`panelForShortcut("constructor")` → `Object`) — `Object.hasOwn` 가드 추가. `Mod+Alt+\` 가 더 이상 소스 패널을 토글하지 않는 것은 **의도한 변경**이고 그 근거를 기록했다: Windows 의 AltGr 는 ctrlKey+altKey 를 함께 세우므로 백슬래시가 AltGr 인 배열(독일·북유럽·폴란드·체코·터키·브라질)에서는 **사용자가 그냥 백슬래시를 타이핑해도** 전 판본이 소스 패널을 토글했다. 툴바 버튼 3개의 개별 구독은 격리 이득이 0이라(셋 다 PanelState 전체를 읽는다) Toolbar 1회 구독으로 되돌렸다.

**미구현 잔여**: 팔레트 나머지(아이콘 카탈로그·variant 프리셋·검색) · 엣지 **드래그** 생성(포트 점 — #49, 연결 도구 E 는 완료) · 소스 패널 드래그 리사이즈(28~60%) · W308 진단(자동배치가 waypoint 엣지 엔드포인트 이동 시 경고) · 엣지 우클릭 컨텍스트 메뉴 · 다중 선택 · 스마트 가이드(드래그·리사이즈 모두 — §3.2 의 동일 W/H 매칭 포함) · 입력 중 로컬 미리보기(§1.5 요구, `previewNodeDrag` 경로 재사용 가능) · 노드 인스펙터 후속(컨테이너 `자식` / badges(소비처 없음, #18) / variant 색 견본 / id rename / 무선택 문서 모드).

## 2026-08-02 세션 — #56 Phase 2: 앵커된 값 쓰기 정책 (#9 종료)

Phase 1 이 앵커를 **지우는·가로채는** 편집을 통일했다면 여기서 남은 절반 — **고칠 때** core(메모리)와
io(텍스트)가 갈리던 것 — 을 닫는다. `packages/io/src/anchorwrite.ts`(정책) + `document.ts` 배선 +
`apps/studio/src/components/anchorScope.ts`(UI 모델) + 인스펙터 세그먼트 + 사후 배너. 상세와
설계 반박 기록은 [[0006-anchor-graph]] 「구현 결과 (Phase 2)」.

**갈리던 것**: `nodes: [{id: a, label: &v L}, {id: b, label: *v}]` 에서 a 의 label 을 고치면 io 는
`&v` 를 치환해 **b 까지** 바꾸고 core 는 a 만 바꿨다. 진단 0건 — 캔버스는 a 만 바뀌었다고 보여주는데
파일에는 b 도 바뀌어 있고, 다시 열면 캔버스가 말을 바꾼다.

**정책은 둘이고 둘 다 배치에서 유도된다** (op 마다 그 시점 소스에서 다시 판정 → 순서 무관):

| 배치 | io | 결과 |
|---|---|---|
| 정의 사이트만 | **전개-후-편집** — 별칭 자리마다 정의 값의 **소스 바이트를 복사**하고 정의만 새 값 | 공유가 끊긴다 · core 와 일치 |
| 정의 + **모든** 별칭을 같은 값으로 | 정의만 쓰고 별칭 op 는 **건너뛴다** | 공유가 유지된다 · core 와 일치 · **undo 바이트 왕복** |

> [!warning] ADR 이 설계한 *"[전부] = N개 op 팬아웃"* 을 그대로 구현하면 **앵커가 죽는다**
> 별칭 사이트의 값 노드 range 가 곧 `*v` 라 치환이 그것을 리터럴로 덮고 `&v` 가 별칭 0개 고아로
> 남는다. **문서 해시는 맞아서** 의미 동치 property 도 골든도 아무것도 안 운다 — 다음 편집부터
> 공유가 안 될 뿐이다. 옳은 구현은 **core 에는 팬아웃, io 에는 정의 하나만**(다섯 형상 전부 해시
> 일치 실측).

**전개를 바이트 복사로 한 것이 여러 문제를 한꺼번에 없앴다** — 표기 보존이 공짜고(`[10, 20]` 이
`{x, y}` 로 안 뒤집힌다) `styledValue` 를 안 타며 **앵커 토큰을 건드릴 필요가 없다**(별칭 0개 고아
`&v` 는 유효하므로 P6 대로 남긴다 — 지우려면 값이 같은 줄이냐로 갈리는 스팬 헬퍼가 필요하고 무조건
지우면 `BLOCK_AS_IMPLICIT_KEY`). 그리고 **core 의 op 어휘와 무관**해서 `kinds`·`meta`·`x-ref` 처럼
op 로 못 닿는 별칭도 수렴한다. 대가는 **여러 줄 값을 전개할 수 없다**는 것 — 앵커 이름을 밝혀 거부한다.

**삭제는 팬아웃을 탈 수 없다**(정의를 지우면 건너뛴 별칭이 미해소로 남는다). 정의 사이트 삭제는
언제나 전개를 먼저 하고, 그래서 예전에 배치 전체를 `SourcePatchError` 로 떨어뜨리던 "정의 먼저"
순서가 이제 성공한다.

**본체는 UI 가 아니라 io 기본 정책이다** — `anchorprop.test.ts` 는 UI 없이 io 를 직접 때리고,
`node.set` 생산자 11곳 중 **6곳이 인스펙터 밖**(캔버스 드래그·리사이즈·재부모화·waypoint)이다.
그래서 그 여섯 경로가 토글 없이 공짜로 고쳐졌고, **그쪽에서 공유가 끊기는 것을 알릴 방법**이
필요해졌다 — io 가 전개 횟수를 보고하고(`applyOpsToSourceReported`, R9 비파괴로 기존 시그니처 유지)
스토어가 `sharingBreak` 로 실어 App 이 배너를 띄운다. 반대쪽([공유 전부])은 **알리지 않는다** —
사용자가 방금 눌렀고 결과가 화면에 다 보인다.

**닫은 사각지대**: `anchorprop.test.ts` 의 `allowDiverge` 예외 둘을 없애고 **필드 자체를 지웠다**
(탈출구를 남기면 다음 결함의 은신처가 된다). 도달 불가 별칭 3종·같은 노드 두 사이트·시퀀스 단축
표기 등 문서 5종과 팬아웃 커맨드를 추가했다. 계약이 절대적이다 — **조용한 분기 0건**.

테스트 +43(총 **1063**) · **mutant 13종 전부 검출**. 처음 스윕에서 둘이 살아남았는데 하나는
**변이가 적용되지 않은 거짓 생존자**(perl 패턴 불일치 — 정확한 변이로 다시 걸어 검출)였고, 다른
하나는 **진짜 구멍**이었다: `aliases.length === 0` 조기 반환을 지우면 치환은 팬아웃 판정이 공집합
`every` 로 참이 되어 우연히 통과하지만 **삭제만** 잘못 거부된다. 그 케이스를 테스트로 넣었다.

**실측(실브라우저)**: `[이 자리만]` → 별칭 2곳이 리터럴로 굳고 배너 `앵커 공유를 끊었습니다 — 다른
2곳은 옛 값으로 남습니다` / `[공유 2곳 전부]` → `*t` 둘이 살아남고 셋 다 바뀐다 · 배너 없음 ·
✓ 스키마 통과 / `meta` 별칭이 있으면 그 칸만 비활성.

> [!warning] 실브라우저가 내 결함을 또 잡았다 — `SegmentGroup.disabled` 는 **그룹 전체**를 끈다
> 그래서 언제나 가능한 `[이 자리만]` 까지 회색이 되어 "아무것도 못 고른다" 로 보였다.
> `SegmentOption.disabled`(칸별)를 더해 고쳤다 — **선택지가 줄어든 것과 컨트롤이 죽은 것은 다른
> 상태다.** 리포에 React 렌더 테스트 인프라가 없어(`environment: "node"`) 이것은 실브라우저 실측만이
> 증거다. 이 세션에서 UI 배선이 실제 클릭으로만 잡힌 다섯 번째 사례다.

**함께 고친 것**: 별칭 자리에 값을 쓸 때 `styledValue` 가 `Alias` 노드를 보고 표기를 잃었다 —
`position: &p [10, 20]` 을 참조하는 자리를 고치면 `{x, y}` 로 뒤집혔다(#50 의 앵커 경로 판).
정의 노드를 `resolve` 해서 넘긴다.

**남은 자투리**: 엣지 인스펙터에는 토글이 없다(`EdgeInspector` 에 `key` 가 없어 로컬 상태를 못 갖고
파생 id(R26) 서수 문제가 팬아웃에 얹힌다 — **분기는 없고** 선택지만 없다) · 삭제 UI 가 앵커 거부를
사전에 못 알린다 · `- *alias` **항목**이 source map 에 없는 §2.2 데드존(#57 로 분리 — 실측해 보니
`nodes: [&n {id: a}, *n]` 은 E202 라 무효 문서였고, **진짜 재현은 §7.3 이 권하는 `x-anchors` 관례**
그 자체였다: `x-tpl: &n {id: tpl}` + `nodes: [*n, …]` 가 진단 0건인데 source map 에 `tpl` 이 없다).

## 2026-08-02 세션 (2) — 다중 선택 (§3.1 · §1.5 · §3.3)

앱 선택을 집합으로 넓혔다: `SelectionTarget[]` + Shift 토글 + `Mod+A` + 러버밴드 + 다중 링/bbox
프레임 + 상태바·아웃라인·소스 다중 하이라이트 + **다중 삭제 합집합 플래너** + 다중 인스펙터.
순수 층 넷 신설 — `pruneSelection`/`applyClick`(selectionVisibility) · `planDeletion`(deletion) ·
`multiEdits.ts` · `sourceHighlight.ts`. 테스트 +46(총 **1109**) · **mutant 13종 전부 검출**.

**착수 전 실측이 전제 8개를 반박했고 셋이 범위를 바꿨다.**

1. **`core.ViewState.selection` 은 죽은 필드였다** — 읽는 곳 0곳(빈 Set vs 5개 Set 으로 compile
   한 JSON 이 바이트 동일). **지웠다.** 지운 이유는 죽어서가 아니라 **오판을 낳아서**다: "코어에
   이미 집합 선택이 있으니 되살리면 scene 이 링을 그려 준다" 는 전제가 정확히 그것 때문에 생겼다.
2. **오늘의 단일 선택이 이미 어긋나 있었다** — 상태바는 가드 안 된 원본, 인스펙터는 가드된 값,
   엣지는 무가드. 선택한 노드가 접히면 "노드 1개 선택" + "선택된 요소 없음" 이 동시에 떴다.
   그래서 **집합화보다 정본 일원화가 먼저**였고, 그것이 이 작업의 절반이다.
3. **`visibleTarget` 에 map 하면 N→1 로 붕괴한다**(접힌 `svcs` 의 자식 넷 → 대리자 1개). 보유
   정리는 승격이 아니라 **필터**여야 한다 — 두 함수의 방향이 반대라는 것을 주석·테스트로 못박았다.

**다중 삭제는 합집합 1회여야 한다.** 플래너를 대상마다 부르고 이어 붙이면 셋이 깨지는데, 앞의 둘은
`E999` 로 시끄럽게 실패하지만 **셋째는 성공한 얼굴로 무효 문서를 만든다** — `view.upsert` 두 개가
같은 뷰를 각자 재작성해 나중 것이 앞 것이 지운 id 를 되살린다(`applied: true` + E205). #54 가
없앤 침묵의 부류라 그 mutant 를 스윕 목록 맨 앞에 뒀다.

**정렬(#58)과 Mod+G(#59)는 뺐다** — §1.5 가 다중 인스펙터에 포함하지만 **버튼을 두면 문서가
망가지거나 아무 일도 안 일어난다**: 정렬 가능한 형제 18개 중 15개가 좌표 없는 ELK 배치분이라 부분
정렬이 비선택 형제를 최대 (-392,+792)px 날리고, `node.wrap` 은 io 의 `structuralFallback` 이
던지는 죽은 op 다. 인스펙터가 그 사실을 한 줄로 적는다.

**`Mod+A` 는 루트 컨텍스트로 축소**했다 — §3.1 이 "현재 컨텍스트의 직계 자식" 이라 적었는데 선택
컨텍스트 스택(§3.3)이 통째로 미구현이다(#61). 축소라는 사실을 코드 주석에 남겼다.

**러버밴드의 관건은 RF 가 제어형이라는 것이었다** — `select` 변경을 자기 스토어에 적용하지 않으므로
`onSelectionEnd` 에서 `getNodes()` 를 읽으면 비어 있다. `onSelectionStart`~`End` 사이에 변경을
**누적**해야 한다. 그리고 RF 는 **평클릭에도** `select` 를 보내므로 무조건 흡수하면 Shift 토글이
죽는다. 팬은 §9.1 대로 `Space+드래그`·중·우클릭에 남기고 좌드래그를 밴드에 내줬다
(`selectionMode={Partial}` — 기본 `Full` 은 스펙의 "교차" 와 다르다).

> [!warning] 실브라우저가 잡은 것 셋 — 전부 유닛 테스트를 통과한 코드였다(이 세션 여섯 번째)
> - **빈 캔버스 클릭이 앱을 백지로 만들었다** — `applyClick` 이 `null` 을 못 받았다. 그 분기를
>   React 콜백에만 두었던 것이 원인이라 **순수 함수로 내리고** 테스트를 붙였다(mutant m1).
> - **Shift 토글이 마지막 하나만 남겼다** — 밴드 흡수기가 평클릭의 `select` 까지 먹었다.
> - **RF 내부 링이 안 지워졌다** — 비선택 노드에 같은 참조를 돌려주면 RF 가 자기 `selected` 를
>   유지한다(제어형이 아니라 **병합형**). `selected: false` 를 명시해야 우리 장부가 이긴다.
>
> 하네스 쪽 함정도 둘 기록해 둔다(제품 결함 아님): 합성 `MouseEvent` 는 `view` 가 없어 d3-drag 가
> 죽고, 합성 `PointerEvent` 는 `setPointerCapture` 가 던져 RF 의 밴드 시작이 중단된다 — 러버밴드는
> **`computer` 의 신뢰 드래그**로만 검증된다.

**실측**: Shift 셋 선택 → 1px 얇은 링 3개 + bbox 점선 프레임 + `노드 3개 선택` + `3개 선택됨` /
토글 해제 3→2 / 빈 캔버스 클릭 → `선택 없음` / `Mod+A` → 루트 3개 / 러버밴드 → 18개 / variant
일괄 `service`→`aws` 셋만 바뀌고 **정렬 공백 보존** / 다중 삭제 → 18→15 + `노드 3개 삭제` 배너 +
✓ 스키마 통과.

**함께 정리한 것**: `SegmentGroup` 이 아니라 `SelectionTarget` 이 선택 타입의 정본이 됐다
(`CanvasSelection` 은 deprecated 별칭) · `elevateNodesOnSelect={false}`(RF 가 선택 노드를 z 1000 으로
올리는데 우리 리프가 이미 그 대역이라 컨테이너 불투명 배경이 리프를 가린다) ·
`selectionKeyCode/multiSelectionKeyCode={null}`(Cmd+클릭 잔상 = 오늘의 버그).

**남은 것**: #58 정렬·분산 · #59 Mod+G · #60 엣지 kind 일괄 + EdgeInspector 대표-비교 버그 ·
#61 컨텍스트 스택.

## 2026-08-02 세션 (3) — #58 정렬·분산 (§4.2 · §1.5)

순수 플래너 `apps/studio/src/components/alignment.ts`(대상 판정 + 6방향 + 분산 + **bake**) +
`AlignGrid.tsx`(§4.2 툴바와 §1.5 인스펙터 그리드가 **같은 컴포넌트**) + 캔버스 플로팅 툴바 +
`align.ts` 단축키 표. 테스트 +30(총 **1139**) · **mutant 14종 전부 검출**. **스토어·io·core·layout
변경 0.**

**착수 전 실측이 백로그의 숫자를 두 겹으로 반박했다** — 내가 적은 *"정렬 가능한 형제 18개 중 15개가
ELK 배치분"* 에서 18은 **문서 전체 노드 수**, 15는 `position` 없는 노드 수였다. 그중 7개는 밴드
자식이라 정렬·bake 대상이 아니고, 실제 ELK 배치분은 **8개**다. 그리고 *"`autoPositioned` 소비자가
0개라 스토어 노출이 선행"* 도 틀렸다 — 그 값은 정의상 `{부모가 free ∧ position 없음}` 이고
스튜디오가 두 조각(`isAutoParent`·`def.position`)을 이미 갖고 있다.

**버그의 정체는 '정렬' 이 아니라 '부분 핀' 이었다.** `placeFree` 는 좌표 **없는** 자식만 ELK 에
넘기고 좌표 있는 형제는 장애물로 seed 한다. 그래서 형제 하나를 **지금 있는 자리 그대로** 굳혀도
입력 그래프가 달라져 비선택 `llm-path` 가 `(-392,+792)px` 이탈한다 — 좌표를 1px 도 안 바꾸는
정렬조차 그림을 부순다.

**bake 범위가 이 작업의 핵심이었고 한 층으로는 부족했다**:

| bake 범위 | 선택 밖 이탈 |
|---|---|
| 없음 | `app-server (604,-388)` + 자손 전부 |
| 부모의 free 형제만 | **여전히** `(604,-388)` |
| + 부모 자신 | `llm-path (0,2808)` |
| **+ 조상 각 층의 free 형제 전부** | **(없음)** |

ELK 는 컨테이너 스코프로 돌지만 **auto 크기가 위로 번져** 각 조상 층의 입력을 바꾼다. bake 자체는
무손실·멱등이다(이동 0 · 진단 0 · 소스 왕복 0 · 3회 반복 0).

**602px 점프도 함께 사라졌다** — 그것은 루트 AABB 밀어내기 1회분(`470+84+48`)이고 **1px 임계
불연속**이라 카메라 보정으로는 흡수할 수 없다. 6방향 중 상단 정렬에서만 발동했다.

**정직한 대가**: 정렬은 그 그룹과 조상 체인을 영구히 핀으로 바꿔 자동 겹침 회피를 잃는다. 대안이
없어 수용하고 배너가 `좌표 N개가 문서에 고정됨` 으로 알린다. 겹침은 정렬의 **정상 결과**라
(한 축만 맞춘다) 세어서 알리고 자동 해소는 #64.

**거부 넷**: 2개 미만 · 부모 혼합(스펙 원문) · row/column/grid 부모(막지 않으면 소스에 죽은
`position` 이 쌓이는 "먹지 않는 버튼") · 접힘 컨테이너는 **크기를 쓰는 동작만**(w·h 가 프리셋
축소 카드라 펼치면 32px 어긋난다 — 좌·상은 x·y 만 보므로 통과).

**분산은 픽스처 4그룹 전부에서 비활성**이다(gap 음수). 통과시키면 겹치는 정도가 아니라 **순서가
뒤집힌다**. 구제책 `간격 균등`(§4.2)은 #62 로 뺐다.

**단축키는 세 번째 effect** 다(`Alt` 전용). 기존 둘의 게이트를 안 건드린다 — 맨키 핸들러의
`altKey` 조기 반환이 `Alt+H`↔`H`(개별 숨김)·`Alt+Shift+H`↔`Shift+H` 충돌을 막는 유일한 장치다.
표 조회는 `panels.ts` 를 그대로 베꼈다(`Object.hasOwn` 가드 포함). macOS 에서 `Alt+A` 는 `å` 로
오므로 `normalizeKey` 물리 키 폴백이 필수다.

> [!note] mutant 스윕이 **내 테스트의 구멍 둘**을 드러냈다
> `bakeTargets` 의 밴드 가드와 rect 가드를 지워도 초록이었다 — 두 테스트가 `parentId: "cloud"`
> 로 불러서 **그 가드에 도달하는 레벨이 조상 사슬에 없었다**(세션 초반의 "조용히 건너뛰는 테스트"
> 와 같은 부류). 합성 문서(free > row 밴드 > free)와 `othersOverride: "hide"` 로 도달하게 고쳤다.
> 그 과정에서 픽스처 전제가 하나 더 틀렸다 — 뷰 `match` 밖 노드의 기본은 **흐리게**(dim)지 숨김이 아니다.

**실측(실브라우저)**: 툴바가 bbox 상단 중앙 · 분산만 사유와 함께 비활성 / 좌측 정렬 →
`1개 이동 · 좌표 3개가 문서에 고정됨 · 겹친 쌍 1개` + **선택 밖 이동 0** + ✓ 스키마 통과 /
`Mod+Z` → 전 rect 복원 + dirty 해제 / row 밴드 자식 → 8버튼 비활성 + W303 사유 툴팁 /
`Alt+W`(`∑` 로 온다) → 물리 키 폴백 동작.

**스펙 정정**: 툴바 위치가 문서 안에서 갈렸다(§1.1 ASCII 는 상단 고정 밴드, §4.2 는 선택 추종).
**§4.2 를 정본**으로 정하고 §1.1 스케치와 §1.4 목록을 고쳤다.

**남은 것**: #59 Mod+G · #62 간격 균등 · #63 §4.3 변환(#59 대기) · #64 겹침 · #65 W308.

## 2026-08-02 세션 (4) — #59 Mod+G 그룹 묶기·해제 (§4.2)

순수 플래너 `apps/studio/src/components/grouping.ts`(`groupScope`·`planGroup`·`planUngroup`) +
툴바 버튼 + 다중 인스펙터 버튼 + 단일 인스펙터 해제 버튼 + `Mod+G`·`Mod+Shift+G`.
테스트 +19(총 **1158**) · **mutant 11종 전부 검출**. **io·core 변경 0.**

**`node.wrap` 은 끝까지 쓰지 않았다** — io 의 `structuralFallback` 이 던지는 죽은 op 다. 되살리려면
io 150~200줄 + core 의 비연속 undo 버그 수정이 선행이라(#67·#68) 기존 op 로 **합성**했다:
`node.add(플레이스홀더 자식 포함)` → `node.move × n`(문서 순서) → `node.remove(tmp)` →
`node.set position`(컨테이너 + 자식).

> [!warning] **플레이스홀더 자식이 핵심이다** — 없으면 주석이 날아간다
> io 의 `relocateNode` 는 목적지 시퀀스가 flow 이거나 비어 있으면 null 을 돌려 **재직렬화 폴백**으로
> 떨어진다. `children: []` 는 flow 고 키 없음은 seq 자체가 없다. 셋을 다 재 본 결과 오직
> `children: [{id: gid-tmp}]` 만 원문을 지킨다(주석 컬럼 정렬까지). 좌표도 `node.add` payload 가
> 아니라 **별도 `node.set`** 이어야 인라인으로 쓰인다.

> [!warning] 합성 우회는 core 의 가드를 **하나도** 물려받지 않는다
> 조상+자손을 묶으면 조상이 `children: []` 가 되고 자손이 형제로 승격된다(진단 0건) · 다른 부모를
> 섞으면 남의 컨테이너에서 노드를 뽑아 온다(진단 0건) · 선택 순서가 문서 순서와 다르면 형제가
> 재정렬되어 왕복 바이트가 깨진다. 다섯 가드(형제 동일 · 조상↔자손 · 신선한 id · **문서 순서 정렬** ·
> `index = min`)가 이 파일의 본체다.

**해제는 그림자 모델이 필요했다** — 컨테이너 제거 연쇄를 `planDeletion` 에 맡기려면 *자식이 이미
빠져나간* 모델이어야 한다. 원래 모델로 부르면 자손까지 doomed 에 들어가 **자식을 가리키던 엣지까지
지워진다**. 스톡 픽스처는 우연히 통과해서 mutant 스윕이 픽스처 변형 테스트를 요구했다.

**전제 정정 둘**: *"새 스토어 메서드가 필요하다"* 는 틀렸다 — 새 컨테이너를 조회할 일이 없다
(컨테이너 좌표는 기존 부모 기준, 자식 좌표는 `childAbs − bbox` 순수 뺄셈으로 contentOffset 이
상쇄된다). 필요한 것은 `contentOffset` **주입**뿐이고 리터럴 16 은 `padding: 40` 문서에서 (24,24)
어긋난다(#35 회귀). 그리고 core 의 비연속 undo 버그는 `[p,r,q,s]` 지 백로그가 적은 `[p,q,s,r]` 이
아니다.

**"라벨 인라인 편집 즉시 진입"(§4.2)은 프리미티브가 0이라 못 한다**(#66). 묶은 컨테이너를 선택하고
인스펙터를 여는 것으로 대체했다. **포커스까지 주지는 않았다** — 그러면 이어지는 `Mod+Z` 가 스토어가
아니라 브라우저 입력 undo 로 가서 **배너의 `Mod+Z 로 되돌리기` 안내가 거짓이 된다**. 되돌리기가
이 리포의 안전망이므로 포커스 편의보다 앞선다.

**실측(실브라우저)**: `Mod+G` → `defaultPrevented: true`(브라우저 찾기 차단) · 배너
`2개를 묶었습니다 · 좌표 3개가 문서에 고정됨` · **기존 노드 이동 0** · 주석 보존 · `-tmp` 흔적 0 ·
✓ 스키마 통과 / 해제 버튼이 `그룹 해제 (자식 2개 승격)` 로 연쇄를 미리 밝힘 / `Mod+Shift+G` → 18노드 복귀.

**스펙·주석 정정 둘**: 09-verification 항목 10 의 수용 기준이 `node.wrap` **op 이름**을 못박고
있었다 — 수단이 아니라 **결과**로 바꿨다. `types.ts` 의 *"자식 좌표 re-base 포함"* 도 사실과 달라
고쳤다(그 분기에 좌표 산술이 0줄이고, core 는 layout 의존이 없어 할 수도 없다).

**연 것**: #66 인라인 편집 · #67 io wrap · #68 core undo 순서 · #69 주석 런 소속 · #70 앵커 가드가
이동을 삭제로 판정 · #71 `Mod+.` 미바인딩 · #72 auto 부모 정책.

## 2026-08-03 — 커밋 직전 재검증이 실제 결함을 잡았다 (ADR 0006 Phase 2)

다섯 기능(#48·#56·다중 선택·#58·#59)을 커밋하기 전 마지막으로 `npm run verify` 를 한 번 더
돌렸더니 `packages/io/src/anchorprop.test.ts` 의 `seqShorthandAnchor` 가 **한 번** 떨어졌다.
fast-check 는 매 실행마다 다른 무작위 시드를 쓰므로 이전까지의 모든 실행에서는 우연히 이 조건을
안 만들었을 뿐이었다 — **커밋을 미루고 반례부터 추적했다.**

**원인**: `packages/io/src/anchorwrite.ts` 의 `isFullFanout` 이 "이 op 가 쓰려는 값이 배치
어딘가에 있는가" 를 `some()` 으로 물었다. **같은 자리를 배치 안에서 여러 번 쓰면** 그 질문 자체가
틀린다 — op 는 배열 순서대로 적용되므로 화면에 남는 것은 **마지막 쓰기**뿐이다.

실제 반례(20000+ 회 만에 재현): 문서 `nodes: [{id: a, label: &v L}, {id: b, label: *v}]` 를
서브트리로 감싼 것에 `set(a,L140) → set(box,SHARED0) → set(a,SHARED0) → set(b,SHARED0) →
set(b,L140)` 를 적용하면, a 의 **중간값**(L140)이 b 의 **최종값**(L140)과 우연히 같아서 옛
판정이 이것을 "팬아웃"(공유 유지)으로 오인해 b 쓰기를 건너뛰었다. 그런데 a 의 **최종값은
SHARED0** 이라 core(a=SHARED0, b=L140, 서로 무관) 와 io(앵커를 통해 b 도 SHARED0 로 끌려감)가
**진단 0건**으로 갈렸다.

**고침**: `finalValueAt(batch, range)` 신설 — 그 range 를 겨냥한 op 중 **배열에서 가장 나중 것**의
값만 본다. `isFullFanout` 이 정의·별칭 양쪽 다 이 "최종값" 을 기준으로 비교하도록 바꿨다(`value`
매개변수를 없애고 배치에서 직접 계산). 역방향(중간값이 갈려도 최종값이 같으면 팬아웃이어야 한다)도
테스트로 고정했다 — 편도로만 고치면 과잉 전개로 후퇴해 앵커를 불필요하게 깨는 반대쪽 결함이 생긴다.

**검증**: 11개 문서(기존 8종 + 도달 불가 별칭 2종 + 같은 노드 두 사이트 1종) × 8~50 시드 ×
2000~4000 회 = 최대 176,000~550,000 회 무작위 재현 시도에서 재발 0. mutant 3종(최초값으로
되돌리기 · 삭제도 팬아웃 허용 · 별칭 삭제도 팬아웃 허용) 전부 새 회귀 테스트가 검출.
`anchorwrite.test.ts` 에 정방향·역방향 회귀 테스트 2건을 영구히 남겼다(총 **1160 테스트**).

**이 결함은 #56 Phase 2 코드가 나온 순간부터 있었다** — 이번 세션의 property 테스트가 그동안 이
조건을 우연히 안 만들었을 뿐이다. #54 때의 교훈("픽스처가 그 조건을 한 번도 통과시키지 않아
골든이 침묵했다")과 같은 부류이고, 이번엔 대상이 픽스처가 아니라 fast-check 의 난수 시드였다.
**커밋 직전에 전체 게이트를 다시 돌리는 습관이 실제로 결함을 잡은 사례**로 남긴다.

## 2026-08-03 세션 (2) — 팬/러버밴드 반전 (사용자 버그 보고 2건, 백로그 밖)

사용자 보고: (1) Space 를 눌러도 커서 아래 컴포넌트가 있으면 팬이 아니라 선택/드래그가 된다,
(2) 빈 캔버스 드래그가 기본으로 러버밴드라 불편하니 팬이었으면 좋겠다. §3.1 의 정본을 뒤집는
UX 변경이라 [[03-ux]] §3.1 note 에 자세한 배경을 적었다 — 요지만: **빈 캔버스 드래그 = 팬(기본)**,
**Shift+드래그 = 러버밴드**로 반전, `Space+드래그` 는 컴포넌트 위에서도 팬이 되게 고쳤다.

**Space 버그의 원인은 RF(`@xyflow/react` 12.11.2) 소스 실측으로 확인했다** — `panActivationKeyCode`
는 `FlowRenderer` 레벨에서 `panOnDrag` 를 승격할 뿐이고, `NodeWrapper` 의 `useDrag`(개별 노드
d3-drag)는 `disabled: node.hidden || !isDraggable` 만 보고 space 상태를 아예 모른다 — 그래서
`nodesDraggable` 자체를 space 로 꺼서(`Canvas.tsx`) 그 경로를 차단했다. `onClick` 은
`nodesDraggable=false` 여도 살아 있어(`hasPointerEvents` 가 `onClick` 존재만으로 켜짐) 클릭
판정도 별도로 죽였다.

**구현 중 두 번째(자체) 버그를 실브라우저로 잡았다** — `panOnDrag` 에 좌클릭(0)을 무조건 추가하고
`selectionOnDrag` 만 Shift 로 게이팅했더니, Shift+드래그가 **러버밴드와 팬을 동시에** 만들었다
(뷰포트가 드래그량만큼 정확히 팬 하면서 스친 노드 하나가 얼결에 `selected` 로 남는 뒤섞임 —
`translate` delta 가 마우스 delta 와 정확히 일치해 팬임을 확인). 원인: RF 는 `ZoomPane` 에
`panOnDrag: !selectionKeyPressed && panOnDrag` 로 자기 `selectionKeyCode` 와 팬을 상호배타로
묶는데, 우리는 `selectionKeyCode={null}` 이라(Shift+클릭 토글이 그 통로에 있어 못 쓴다 — 아래)
그 배선을 안 탄다. **`panOnDrag` 자체를 우리 `shiftPressed` 로 게이팅**해
(`shiftPressed ? [1,2] : [0,1,2]`) 고쳤다 — Shift 중엔 좌클릭이 팬 후보에서 아예 빠진다.

**`selectionKeyCode="Shift"` 를 안 쓴 이유**: 그 prop 은 `Pane.onPointerDownCapture` 가
`eventTargetIsContainer` 와 무관하게(노드 위에서도) 개입하게 만든다 — Shift+클릭 토글은 노드
위에서 `evt.shiftKey` 를 읽는 평범한 클릭 이벤트에 의존하는데, 이 캡처 핸들러가 `preventDefault()`
를 불러 그 클릭 자체를 죽인다(포인터 이벤트 스펙 — pointerdown 의 기본 동작을 막으면 호환용
mouse 이벤트가 안 온다). 그래서 `selectionOnDrag`(빈 캔버스 시작에만 반응) 하나로만 게이팅한다 —
`shiftPressed`/`spacePressed` 는 RF 가 공개 export 하는 `useKeyPress` 를 그대로 썼다(내부
`panActivationKeyCode` 트래킹과 동일 함수 — blur/contextmenu 리셋·입력 필드 예외까지 공짜).

**검증**: 실브라우저(`computer` 신뢰 드래그 + 좌표는 `getBoundingClientRect`/`elementFromPoint` 로
사전 확인 — 스크린샷 픽셀을 눈대중하면 틀린다, 이번에도 최초 1회 오판했다) 로 4가지 확인.
뷰포트 `translate` 델타를 오라클로 썼다(팬=마우스 델타와 일치, 선택=델타 0):
(1) Space+드래그가 노드 위에서 시작 → 뷰포트 델타가 마우스 델타와 정확히 일치(팬), 노드 자신의
`transform` 은 불변, 선택 텍스트 `선택된 요소 없음` 유지. (2) 빈 캔버스 평드래그 → 델타 일치(팬).
(3) Shift+빈 드래그가 두 노드에 걸침 → 뷰포트 델타 0(팬 없음), `2개 선택됨` + 두 노드 모두
`selected` 클래스. (4) Shift+클릭 토글 추가/제거가 그대로 동작(1→2→1개, 회귀 없음).
스페이스/시프트는 키다운 이벤트 트래킹이라(`useKeyPress`) `computer` 의 `modifiers` 파라미터가
드래그의 mouse 이벤트에만 비트를 얹고 실제 keydown 은 안 쏴서(실측 — Shift 든 채 시작해도
`selectionOnDrag` 가 안 켜졌다) 안 먹혔다 — `document.dispatchEvent(KeyboardEvent)` 로 대신
키다운을 직접 쏘고 실제 신뢰 드래그는 `computer` 로 했다(합성 포인터 이벤트의 `setPointerCapture`
한계는 여전해서 드래그 자체는 반드시 `computer`).

**후속 보고 (같은 날) — 핸드 툴은 커서와 히트 표면까지다.** Space 팬 모드인데 컴포넌트 위 커서가
손가락이었다. RF 는 노드/엣지 커서를 `selectable`(=`pointer`)과 `draggable`(=`grab`) 두 클래스로 따로
정하는데 우리가 끈 것은 `draggable` 뿐이라 `pointer` 가 남았다(엣지는 `.react-flow__edge.selectable`
로 같은 증상 — **애초에 팬 중 엣지 커서도 틀렸다**). `af-pan` 클래스로 pane·노드·엣지·핸들을 `grab`,
`.react-flow__pane.dragging` 자손을 `grabbing` 으로 덮었다(`styles.css`) — 팬은 pane 이 아니라 조상
`.react-flow__renderer` 의 d3-zoom 이 처리하므로 그 자손 전부가 팬 표면이다. `af-connect`(십자)와
겹칠 때는 **`af-pan` 이 이긴다** — `handleNodeClick` 이 `spacePressed` 에서 곧바로 반환하니 그 클릭은
소스/타깃을 찍지 않고, 그러면 십자는 거짓말이다. UI 크롬(Controls·MiniMap·정렬 툴바)은 일부러
제외했다(`nopan` 이라 팬 표면이 아니다).

**커서만 고치면 거짓말이 된다** — 손 커서가 뜨는데 드래그가 팬이 아닌 자리가 둘 남아 있었다:
리사이즈 핸들과 엣지 waypoint 핸들. 둘 다 d3-drag/`preventDefault` 로 드래그를 가로챈다. Space 중에는
**핸들 자체를 숨긴다**(연결 도구 중 리사이저를 빼는 것과 같은 정책 · `InteractiveEdge` 는 진행 중인
드래그를 끊지 않는다 — 리스너가 `window` 에 있고 컴포넌트도 언마운트되지 않는다).

**실측**(같은 space-held DOM 에서 `af-pan` 을 떼고 붙이는 A/B 로 결함과 수정을 같은 프레임에서 대조):
노드·엣지 커서 `pointer`(수정 전) → `grab`(수정 후) / 드래그 중 pane·노드·엣지 전부 `grabbing`
(`MutationObserver` 로 `.dragging` 진입 순간 샘플) / 노드 위에서 시작한 Space+드래그가 뷰포트만
움직이고 노드 `transform` 불변·선택 없음 / 리사이저 8→0→8 · waypoint 핸들 3→0→3, 선택 유지 /
Space 해제 후 `draggable`·`nopan` 클래스와 엣지 `pointer` 복귀.

> [!warning] 하네스 함정 — 브라우저 팬이 **스케일**되면 `getBoundingClientRect` 좌표를 그대로 쓸 수 없다
> 팬을 다시 열자 스크린샷이 800×804 인데 페이지는 769×773 CSS px 이 됐다(처음엔 632 로 1:1 이었다).
> `computer` 좌표는 **스크린샷 좌표계**라, CSS 좌표를 그대로 넣으면 `× 0.961` 로 축소돼 딴 곳을 누른다
> — 노드 클릭이 계속 무반응이어서 제품 회귀로 의심했지만, 요청한 (162,361)이 실제로 (156,347)에
> 떨어진 것을 `click` 캡처 리스너로 확인해 하네스 문제로 판명했다. `× (800/innerWidth)` 로 변환해야
> 한다. 이전 세션 노트의 "좌표는 `getBoundingClientRect` 로 사전 확인" 은 **1:1 일 때만** 충분하다.

> [!warning] 이전 검증 중 사용자 문서에 실수로 정렬 op 하나를 냈다 — undo 로 원복, 저장은 안 함
> 빈 캔버스로 착각한 좌표가 실은 2노드 선택 후 뜬 정렬 툴바(`align-toolbar`) 위였다 — 클릭이
> 정렬 버튼을 눌러 `실행 취소` 가 활성화됐다(하단 상태바 `저장됨`→`저장 안 됨`). `git`-추적 파일이
> 아니라 롤백 수단이 파일 자체엔 없었지만, 앱의 `실행 취소` 로 정확히 원복되고 `저장됨` 으로
> 돌아온 것을 확인했다 — 파일에 저장(`Ctrl+S`)은 애초에 하지 않았으므로 디스크는 처음부터 무사했다.
> 다중 선택 상태에서 뜨는 오버레이(정렬 툴바 등)가 "빈 캔버스" 좌표 가정을 깨뜨릴 수 있다는
> 하네스 교훈으로 남긴다 — 좌표를 재사용하기 전엔 `elementFromPoint` 로 매번 다시 확인해야 한다.

## 2026-08-04 — #63 free↔row/column/grid 변환 (§4.3)

순수 플래너 `layoutMode.ts`(`layoutModeScope`·`planLayoutMode`·`detectCols`·`describeLayoutMode`) +
툴바 드롭다운 `LayoutModeMenu.tsx` + 인스펙터 세그먼트 재배선 + 다중 인스펙터. 테스트 +38(총 **1198**) ·
**mutant 11종 전부 검출** · io·core 를 한 줄도 안 바꿨다. 상세는 [[03-ux]] §4.3 구현 현황 note.

**착수 전 전제 검증을 워크플로우(에이전트 8명 + 합성 1명)로 돌렸고 7건이 틀렸다.** 이 세션의 실패 양식이
또 맞았지만, 이번에는 **한 줄도 쓰기 전에** 드러났다 — 특히 *"역변환은 #58 의 bake 와 같은 코드라 공짜"* 는
`bakeTargets` 가 `isAutoParent` 레벨을 구조적으로 건너뛰어 **0/4** 를 반환한다는 것이 실측으로 확인됐다.
전제 목록은 [[backlog-done]] #63 항목에 있다.

**이 항목은 신규 기능이 아니라 반쪽 구현을 고치는 일이었다.** 인스펙터 `레이아웃` mode 세그먼트가
이미 mode 를 쓰고 있었는데(`NodeLayoutSection.pickMode`) §4.3 규칙 넷을 빠뜨린 채 문서를 고쳤다 —
순서 재정렬·gap 추정·죽은 좌표 삭제·역변환 동결 전부 없었다. 정책을 플래너로 내리고 두 진입점이 공유한다.

**스펙 문장 셋이 실데이터에서 깨져 규칙을 확정했다** — gap 은 평균이 아니라 **양수만의 median**(변환 대상
전부에서 평균이 음수이고, 음수 gap 은 진단 0건으로 통과하며 자식을 겹친다) · cols 는 행 클러스터의 **최대
폭**이되 1차원 배치에서는 √N(그러지 않으면 감지값이 지금 그림을 재현해 **격자가 무동작**) · 순서는 사전식이
아니라 **줄 클러스터 + 줄 안 정렬**(엄격 사전식은 같은 시각적 행의 x 순서를 뒤집는다). 근거 수치는
`layoutMode.ts` 머리 주석의 표에 있다.

**역변환은 `layout` 을 통째로 지우지 않고 `mode` 키만 뺀다** — 기존 인스펙터 코드의 판단(*"mode 만 지우면
gap·padding 이 의미 없이 남는다"*)이 틀렸다. `padding`·`gap` 은 free 에서도 실효하므로 통째 삭제는 자식을
움직인다(실측 Δ(-24,-24)). `mode` 만 빼면 이동 0이고 **undo 바이트까지 정확해진다** — 통째 삭제는 재삽입이
§10.2 정준 자리로 가서 `layout`↔`tags` 순서가 뒤바뀌었다. 즉 옳은 선택이 부수적으로 손실 하나를 없앴다.

> [!warning] 실브라우저가 잡은 것 둘 — 둘 다 유닛 테스트를 통과한 코드였다(이 세션 일곱 번째)
> - **`ViewportPortal` 오버레이가 모든 노드 아래에 깔려 있었다**(선재 결함). 포털은 `z-index: auto` 인데
>   노드는 `zIndexFor` 로 양수(리프 `1000+depth`)를 받는다. 정렬 툴바는 bbox 위 빈 자리에 떠서 우연히
>   안 가려졌을 뿐이고, `배치 ▾` 메뉴가 노드 위로 펼쳐지자 **클릭이 뒤의 노드에 닿았다**(`elementFromPoint`
>   로 확인). 툴바 컨테이너에 `zIndex: 5000`.
> - **묶어서 변환하면 좌우가 뒤집혔다.** `planGroup` 은 왕복 바이트를 지키려고 `inDocOrder` 로 자식을
>   넣는데 관리 배치에서는 배열 순서가 곧 화면 순서다 — `rds`(x=295)+`crm-server`(x=383) → `crm-server`(295)·`rds`(399).
>   유닛 테스트는 `created`·자식 수·W303 만 봐서 통과했다. `inDocOrder` 를 export 해 재정렬 op 을 얹고
>   **화면 x 순서까지 검사하는** 회귀 테스트를 넣었다.

**실측**: 다중선택 `rds`+`crm-server` → `행으로` → 노드 19개 · `group` 생성 · 자식 순서 `[rds, crm-server]` ·
`layout: {mode: row, gap: 20}` · 자식 `position` 0개 · `rds` 원문 flow 한 줄 그대로 보존 · 스키마 통과 ·
변환 후 두 자식의 절대 x 가 **변환 전과 동일**(295/383) / undo → 노드 18개 · `저장됨` 복귀.
역변환 `svcs→free` → 자식 4개 좌표 동결 · **이탈 0/18** · undo 바이트 정확.

**알려진 손실 하나를 #74 로 세웠다** — 자식 `position` 삭제→undo 에서 단축 표기(`[x, y]`)가 `{x, y}` 로
정규화된다. 원인은 `validate.ts:165` 의 `normalizeNode` 가 **스토어 진입 전에** 표기를 접는 것이라 어떤 op
의 역연산도 원문을 모른다. `size: [w, h]` 도 같은 줄에서 접히므로 **인스펙터에서 크기를 비우고 undo 해도**
같다 — 출하된 UI 에 이미 있는 성질이고 #63 은 두 번째 소비자다. 테스트가 현재 동작을 고정해 뒀다.
애니메이션(§4.3:572)은 **#73** 으로 분리했다 — 변환은 자식이 990~1382px 이동하고 루트 ELK 가 문서 전체를
다시 흘리므로 자식만 200ms translate 하는 연출로는 스펙의 목적을 달성하지 못한다.

## 2026-08-04 (2) — #71 `Mod+.` 바인딩 · #62 간격 균등 (§4.2 툴바 완성)

**#71**: Mod 핸들러에 `key === "."` 분기 추가. 툴바 `접기/펼치기` 버튼이 툴팁으로 `Mod+.` 을
광고하는데 어디에도 바인딩이 없었다 — 같은 함수(`store.toggleSessionCollapse(soleNodeId)`)를 부르므로
정책이 한 벌이다. 실측: `llm-path` 선택 후 `Mod+.` → 자식 3개 숨김 + 프리셋 카드(78×41)로 축소,
다시 누르면 원복(94×180), **`저장됨` 유지**(세션 상태라 비-dirty). 소스 패널에는 양보하지 않는다 —
같은 핸들러의 `z`·`a`·`g` 양보는 각각 CM 히스토리·텍스트 선택·문서 구조 변경이 근거인데 이것은
dirty 를 만들지 않는 뷰 상태다. `keys.test.ts` 에 `.` 통과 계약을 고정했다.

**#62**: `alignment.ts` 에 `spacingScope`·`suggestGap`·`planEvenSpacing`·`describeSpacing` +
`SpacingMenu.tsx`. 테스트 +14(총 **1213**) · **mutant 8종 전부 검출**.

**백로그 전제가 맞았고 실측이 더 강했다** — 분산이 거부되는 것은 "픽스처 4그룹" 이 아니라 **free
그룹 전부·양축 전부**다. gap 이 양수인 둘(`svcs` H · `llm-path` V)은 관리 배치라 `managed` 로 막힌다.
즉 **§4.2 의 분산 묶음은 픽스처에서 통째로 쓸 수 없고** 간격 균등이 유일한 구제책이라는 판단이 정확했다.

**두 전제는 달랐다.** *"새 UI 부품 하나가 몸통"* 은 #63 이 `LayoutModeMenu` 로 드롭다운 골격을 먼저
만들어(바깥 클릭·Escape·캡처 리스너·`zIndex: 5000`) 크게 줄었다. *"`distributeOrigins` 를 gap 고정판으로
일반화"* 는 **하지 않았다** — 분산은 양끝 고정 + 남는 공간 분배, 이것은 첫 요소 고정 + 순차 밀어내기라
공유할 몸통이 정렬 순서뿐이다. 대신 `alignScope` 에서 **공통 가드를 `coordScope` 로 추출**했다:
좌표를 쓰는 도구 셋이 거부 조건을 나눠 쓴다(두 벌이면 한쪽만 고쳐지고 "먹지 않는 버튼" 이 다시 생긴다).

기본값은 §4.2 문장(*"현재 평균 간격"*)이 아니라 **양수 인접 간격의 median** 이다 — #63 이 같은 문제를
먼저 만났고 근거가 같다(평균이 음수로 끌려가고, 음수 gap 은 진단 0건으로 통과하며 자식을 겹친다).
그 값이 축마다 달라 **입력칸도 축마다** 둔다. `gap >= 0` 순차 배치라 겹침이 구조적으로 불가능해서
`planAlign` 의 `overlapPairs` 에 해당하는 필드가 없다.

**실측**(실브라우저): `cloud` 네 자식 선택 → 분산 버튼 **비활성 + 툴팁이 `간격 ▾` 로 안내**(#58 의
"미구현" 문구를 갱신했다) · `간격 ▾` 활성 · 제안값 H 20 자동 채움 → 적용 → **flow 좌표 간격 정확히
20·20·20**(화면 좌표는 37% 줌 반올림으로 19/19/22 라 flow 로 환산해 확인) · 스키마 통과 · undo 로
완전 복원(`저장됨`).

**§4.2 툴바가 이번으로 완성됐다** — `[정렬 6][분산 2] | [간격 ▾] | [배치 ▾] | [그룹 Mod+G]` 전부
실동작한다(#58·#62·#63·#59). 스펙의 그 줄에 미구현 칸이 없다.

## 2026-08-04 (3) — #60 엣지 kind 편집 (§8.2) + io 결함 2건

`apps/studio/src/components/edgeEdits.ts`(순수 정책) · `KindPicker.tsx`(§8.1 팔레트 칩에서 추출) 신설.
`EdgeInspector` 에 kind 행 추가 + **모든 필드**를 대상마다 판정하는 경로로 이전, `MultiInspector` 에
`선 kind` 섹션(노드 섹션과 **독립** — 엣지만 골라도 나온다). 테스트 +53(총 **1266**).

**결함은 실재했고 백로그가 절반만 적었다.** "대표가 이미 그 값이면 0 op" 는 맞았고, 반대 방향이 하나 더
있었다 — 대표만 다르면 **이미 그 값인 대상까지 다시 쓴다**(실측 `fromSide`: `top` → 0 ops, `auto` →
1개면 될 것이 2개). `planEdgeFieldForAll` 이 대상마다 판정한다. 실측 표는 `edgeEdits.ts` 헤더에 있다.

**io 결함 둘을 끌어냈다 — 둘 다 출하된 버튼이 이미 밟는 경로였다.**

1. **값 재직렬화가 손으로 맞춘 정렬을 부순다.** `setEdgeField` 가 EdgeString 항목을 통째로 다시 써서
   `"user -> vpn       : access"` → `"user -> vpn : data"`. 픽스처 14줄이 컬럼을 맞춰 둔 문서인데
   kind 를 한 번 바꾸면 그 줄만 정렬이 깨지고 **undo 로도 공백이 안 돌아온다**(값·부모만 되돌아온다 —
   §10.2 가 `vec2` 표기에 대해 이미 같은 근거를 든다). `core.edgeStringFieldSpan(raw, field, next)` 을
   새로 만들어 **필드 자리만 splice** 한다. 자기 검증이 핵심이다: 후보를 **다시 파싱해** 의도한 필드만
   의도한 값으로 바뀌었을 때에만 채택하고, 아니면 `null` → 기존 재직렬화로 떨어진다(삽입·삭제·문법을
   깨는 값·화살표 없는 문자열이 전부 이 문으로 간다). io 쪽은 3단 가드(인용 스타일별 값 오프셋 →
   span 계산 → 패치 후 재파싱 검사)를 통과해야 제자리 편집을 낸다.
2. **앵커 붙은 EdgeString 이 ADR 0006 을 통째로 우회했다.** `setValueRange` 가 스칼라에 대해 `null` 을
   돌려 `planAnchorWrite` 가 `PLAIN` 으로 판정 → **별칭 사이트를 전개하지 않고** core 는 한 곳, io 는
   다른 곳을 바꿨다. 두 장부가 **진단 0건으로** 갈렸다(실측: core `call` / io `auth`). 스칼라 분기를
   넣어 고쳤다(`expandedAliases: 1` · 해시 일치 확인). #9/#56 Phase 2 가 닫은 것은 **맵 값** 표면이고
   EdgeString 스칼라는 그 그물 밖이었다.

**mutant 검증**: m3 은 `verified` 에 논리적으로 포섭돼 가드를 지우고 이유를 주석에 남겼고(지운 뒤 m6 이
검출 가능해졌다), m13 은 내 테스트가 `#` 앞에 공백을 안 둬서(YAML 은 공백 앞선 `#` 만 주석으로 본다)
처음에 안 잡혔다 — 테스트를 고쳐 검출. m7·m11 은 형제 층에 가려 있고 **의도한 다층 방어**로 문서화했다.

**실브라우저**: 단일 변경(`access → data`, 정렬 보존 확인) · 다중 2개 일괄(`access/proxy → auth →
call → proxy`, 혼합 표시 · `describeEdgeKind` 배너 · 이미 같은 값일 때 거부 문구 `선택한 2개가 모두
call 입니다`) · 노드 전용 섹션이 엣지-only 선택에서 전부 비활성 + 툴팁 정확 · **병합 엣지** — 픽스처는
어느 컨테이너를 접어도 같은 `visFrom/visTo/kind` 쌍이 둘이 안 돼 병합이 **구조적으로** 안 생긴다.
그래서 연결 도구로 `chat -> rds : data` 를 그리고 `svcs` 를 접어 `svcs->rds~0` 의 `sources` 를 2개로
만든 뒤 `auth` 적용 → 인스펙터 `×2` · 툴팁 `병합된 2개 전부를` · **문서 두 줄이 함께** 변경 · 기존 줄의
컬럼 정렬 보존. 전 과정 `Mod+Z` 로 픽스처 14줄 바이트까지 원복(`저장됨` 복귀로 확인).

**갈라져 나온 항목 둘** — **#75** `default: true` 뷰가 열 때 적용되지 않는다(스토어가 `activeViewId: null`
로 시작하고 읽는 코드가 없다 — 픽스처가 그 조건을 갖고 있어 열자마자 보인다) · **#76** 맵 표기 엣지의
**값** 편집이 표기를 EdgeString 으로 강등한다(§10.1 은 "표현 불가 필드를 **제거**" 를 조건으로 적었다 —
결정 선행).

## 2026-08-04 (4) — #75 `default: true` 뷰를 문서 열 때 적용 (§5.1 · 01-schema §218)

`initialActiveViewId(doc)` + `pruneActiveView(view, model)` 를 `editorStore.ts` 에 신설하고 각각
`load`·`recompute` 에 배선. 테스트 +17(총 **1283**) · mutant 7종 전부 검출.

**스펙이 정의한 유일한 소비처가 비어 있었다.** 01-schema §218 은 `default` 를 *"문서 열 때 초기 뷰.
true는 최대 1개(E208)"* 로 정의하고 E208 이 유일성까지 검사하는데, 값을 **읽는 코드가 없었다** —
스토어가 `activeViewId: null` 로 시작하고 아무도 채우지 않아 픽스처가 `auth-view … default: true` 를
갖고 있어도 스튜디오는 늘 `전체` 로 열렸다.

**판단이 필요했던 것은 경계 하나였고 `load` 로 정했다.** 리로드(`applyReloadTransition` — 외부 변경
채택 · 충돌 해소 · reload undo/redo)는 **같은 문서의 갱신**이라 사용자가 고른 뷰를 지킨다. 뷰 전환은
dirty 를 만들지 않는 세션 상태이고(§9 · 03-ux §5.1), 에이전트가 파일을 고칠 때마다 보던 뷰가 튕기면
그게 더 놀랍다. 마침 **파일 열기가 새 스토어를 만들어 `load`** 하므로 앞 문서의 세션 상태가 새어 들
자리도 없어 — `load` 가 정확히 "문서 열 때" 다. 초기값은 강제가 아니다: `전체` 를 누르면 해제되고
그 선택은 리로드를 넘어 유지된다.

**딸려 나온 구멍 하나** — `activeViewId` 가 지금까지 사실상 `null` 이라 **죽은 활성 뷰 id** 정리 장치가
없었다(`pruneHidden` 은 `hidden`·`sessionCollapsed` 만 걷는다). #75 가 그것을 열자마자 non-null 로
만들면서 소스 패널로 뷰 id 를 고치거나 지우는 경로가 흔해진다 — 죽은 id 가 남으면 어떤 칩도 활성으로
보이지 않고 상태바가 없는 뷰 이름을 표시한다(`view.remove` 로 이미 실측된 증상). `recompute` 에서
`pruneHidden` 옆에 붙였다. **되돌리는 값은 `null` 이고 "새 default" 가 아니다** — rename 과 delete 를
구별할 수 없어 rename 을 따라가려다 delete 에서 엉뚱한 뷰로 끌고 갈 수 있다. `App.tsx` 의 명시적
리셋은 **남겼다**: prune 이 `recompute` 안이라 blocking error 면 파이프라인과 함께 건너뛰어진다.

**기존 테스트가 이 결함을 기준선으로 쓰고 있었다.** `editorStore.test.ts` 의 *"setActiveView 는 Scene
투영만 바꾼다"* 가 `load` 직후 `dimmed` 없음을 공짜로 얻었다 — 그 테스트의 주제가 아니라 그때의
결함이라 `setActiveView(null)` 로 `전체` 기준선을 명시하게 고쳤다. **이 세션의 실패 양식이 또 맞았다**:
픽스처가 조건을 갖고 있었는데도(`default: true`) 골든이 침묵한 것이 아니라, 골든이 **결함 쪽을
고정하고 있었다.** #60 이 남긴 `folded()` 헬퍼의 `setActiveView` 우회도 지우고 대신 열기만으로 뷰가
붙는 것을 `expect` 로 못 박았다 — #75 가 되돌아가면 그 헬퍼를 쓰는 테스트 전부가 병합을 잃는다.

mutant 7종 중 `all` 예외 제거(R21)만 처음에 안 잡혔다 — `resolveActiveViewDef` 도 같은 자리에서
`all` 을 걸러 내므로 prune 이 그걸 모르면 **저장된 표현이 조용히 `all` → `null` 로 바뀌어** 두 함수가
같은 상태를 다르게 적는다. 가드를 지우는 대신 R21 대칭 테스트를 추가했다.

**실브라우저**: 열자마자 `인증` 칩 활성 · 상태바 `뷰: 인증` · `저장됨`(비-dirty) · 비포커스 요소 dim ·
`전체` 누르면 해제(`뷰: 전체`) · 리로드하면 다시 `인증` · 콘솔 오류 0.

## 2026-08-05 — #61 Phase 1: 선택 컨텍스트 (§3.1 클릭 규칙 · §3.3 진입 · §1.4 브레드크럼)

`apps/studio/src/components/selectionContext.ts`(순수 정책) + `Breadcrumb.tsx`(§1.4 캔버스 좌상단
`Panel`) 신설. 테스트 +65(총 **1348**) · mutant 10종 전부 검출 · 실브라우저 전 항목 확인.

**착수 전 정찰(12 에이전트)이 백로그 전제 넷을 뒤집었다** — "ESC 4단계"(→5단계) · "브레드크럼 §1.2"
(→§1.4) · "`Alt+클릭`·`Tab` 은 §3.3"(→§3.1·§9.1) · 그리고 **§3.1 의 클릭 행 누락**. 마지막이 결정적
이었다: `applyClick` 은 히트한 대상을 손대지 않았으므로 §3.1 의 *"현재 선택 컨텍스트의 직계 자식 중
최상단"* 은 **미구현**이었고, 컨텍스트 없이는 구현할 수도 없었다. 그래서 #61 은 제스처를 더하는
작업이 아니라 **클릭의 의미를 바꾸는** 작업이다(사용자 결정: 스펙대로 전환).

**스펙 자기 모순 셋이 판결 없이 남아 있었다.** R 표 40개와 07-critique 30항목을 전부 확인했는데
`Alt+클릭`·`Esc`·브레드크럼 자리에서 02-boxmodel §5 와 03-ux 가 어긋나고 아무 판례가 없었다(R24 는
더블클릭만, R25 는 Alt 키만 정리했다). **R41~R43** 으로 ux 채택을 기록했다 — 근거는 boxmodel §5 의
"탈출구" 문단이 **컨텍스트가 없다는 전제**로 쓰였다는 것이고, 컨텍스트가 생기면 그 전제가 사라진다.
같은 문단이 설계한 **컨테이너 pointer-events 통과 모델은 출하되지 않았다**(실측: 몸통이
`.af-container-frame` 으로 클릭을 흡수한다) — 그래서 §5-2 supersede 는 문서 정리가 아니라 기록이다.

**실측이 정찰 보고 둘을 뒤집었다**: 더블클릭 줌은 오늘 **무력하다**. 진짜 `dblclick`(detail 2)이
pane→renderer→document 까지 도달하는데 d3 transform 이 0 변화다(빈 pane·리프 둘 다, 리스너로 이벤트
도달을 확인해 자동화 artifact 를 배제). 원인이 설명되지 않아 `zoomOnDoubleClick={false}` 는 명시했다 —
모르는 채로 기대는 것은 다음 RF 업그레이드에 깨질 계약이다.

**진입은 한 번에 한 단계다.** RF 의 `onNodeDoubleClick` 은 커서 아래 **가장 깊은** 노드를 주므로 히트
그대로 들어가면 루트에서 `svcs` 를 더블클릭했을 때 브레드크럼이 단번에 4단이 됐다(실브라우저가 잡았다).
`planContextEntry` 가 컨텍스트의 직계 자식까지만 들어가고 그 안에서 커서 아래 자식을 고른다 — 스펙
문장의 뒷부분이 그때만 의미를 갖고 `Esc` 의 한 단계 탈출과 대칭이다.

**RF 어긋남 2건을 함께 고쳤다 — 이 항목이 만든 것이 아니라 드러낸 것이다.**
1. 비선택 노드에 `selected: false` 를 주입하는 분기가 `n.selected === true` 조건 때문에 **한 번도
   실행되지 않았다**(`toReactFlow` 가 그 키를 넣지 않아 값이 늘 `undefined`). 클릭한 노드 = 선택된
   노드였던 동안에는 RF 내부 값이 우연히 일치해 숨어 있었고, 클릭 규칙이 둘을 갈라놓자 **링이 두 개**
   보였다(클릭=`blog`, 선택=`cloud`).
2. RF 가 포커스된 노드에 자기 `onKeyDown` 을 달아 `Esc`/`Enter` 로 **내부 선택을 직접 바꾼다**. 우리
   상태가 이미 비어 있으면 되돌릴 렌더가 안 일어나 링이 남는다(실측: 컨텍스트 탈출 후 잔상).
   `disableKeyboardA11y` + `nodesFocusable={false}` 로 닫았다 — `deleteKeyCode={null}` ·
   `selectionKeyCode={null}` 과 같은 "스토어가 유일한 통로" 정책이다. 대가는 캔버스 키보드 포커스
   모델의 소실이고 **#78** 로 세웠다(그전에도 18노드가 탭 스톱이기만 하고 선택을 못 바꿨다).

**실브라우저**: 클릭 규칙(루트→`cloud`) · 컨텍스트 안 클릭(→`app-server`) · `Alt+클릭` 딥 셀렉트 ·
더블클릭 한 단계 진입 + 커서 아래 자식 선택 · `Enter`/`Shift+Enter` · `Tab` 문서 순서 순환 ·
`Mod+A` 직계 4개 · `Esc` 2단계(해제→탈출, 한 번에 하나) · 브레드크럼 4세그먼트 전부 히트 가능 +
중간 세그먼트 점프 · 리프 거부 문구 · **러버밴드 필터**(밴드가 중첩 노드를 다 잡아도 `user·vpn·
cloud` 만 남는다, `panned: false` 로 팬이 아님을 확인).

> [!warning] 검증 중 배운 harness 함정 둘 — 다음에 또 걸린다
> **`useEffect` 의 dep 배열 길이를 바꾸면 HMR 이 stale effect 를 남긴다.** React 가 *"final argument
> changed size between renders"* 를 던지고 그 뒤로는 옛 클로저가 계속 돈다 — 그 상태에서 fit-view 버튼도
> 안 먹었다. **전체 리로드**가 유일한 해소다. 원인을 앱 결함으로 오진하기 쉽다.
>
> **`computer` 의 `modifiers: shift` 는 마우스 이벤트 비트만 켠다** — 실제 keydown 이 없어
> `useKeyPress("Shift")` 가 false 로 남고, 그래서 `selectionOnDrag` 가 꺼진 채 **드래그가 팬이 된다**
> (러버밴드가 아니라). `document` 에 합성 `KeyboardEvent('keydown')` 을 먼저 보내야 밴드가 돈다.
> 판별법: d3 transform 이 움직였으면 팬이었다.

**미구현(#77)**: ESC 5단계 체인 전체와 6% 스크림. ①오버레이 ②인라인 편집 ⑤포커스 모드는 **주체가
없고**(커맨드 팔레트·검색 미구현 · 인라인 편집은 #66 · `viewState.focus` 를 읽는 코드가 없다), 드롭다운
둘이 각자 window 리스너로 ESC 를 먹어 §3.3 의 *"한 번에 하나씩만 소비"* 가 **이미 깨져 있다**(재현:
노드 2개 선택 → `E` → `배치 ▾` → `Esc` = 메뉴 닫힘 + 연결 도구 꺼짐). 그래서 #77 의 절반은 기능
추가가 아니라 버그 수정이다.

## 2026-08-05 (2) — #77 ESC 우선순위 체인 중앙화 · #78 로빙 tabindex

`apps/studio/src/escape.ts`(오버레이 레지스트리 + 순수 `escapeStep`) · `components/useDismissable.ts`
(공용 훅) 신설. 테스트 +24(총 **1372**) · mutant 18종 전부 검출 · 실브라우저 전 시나리오 확인.

**#77 의 절반은 기능이 아니라 버그였다.** `Esc` 소비자가 넷이고 **키보드 `stopPropagation` 이 리포 전체에
0건**이라(실측) 한 번 누르면 둘 이상이 함께 소비했다. 재현 → 수정 확인: 노드 2개 선택 → `E` →
`배치 ▾` → `Esc` = 예전엔 메뉴가 닫히면서 **연결 도구까지 꺼졌다**. 지금은 메뉴만 닫히고 도구·선택이
그대로다.

구조를 뒤집었다 — 오버레이는 리스너를 달지 않고 `pushOverlay` 로 신고만 하고, `App` 의 **캡처 단계
리스너 하나**가 `escapeStep` 판정대로 한 단계만 실행한 뒤 이벤트를 멈춘다(`none` 이면 멈추지 않는다).
**캡처여야 하는 이유**: 버블이면 다른 window 리스너와 등록 순서로 경쟁하고 그 순서는 effect 재등록마다
바뀐다(`E` 를 누르면 실제로 뒤집힌다). **순수 함수로 뽑은 이유**: DOM 테스트 환경이 없어(vitest
`environment: "node"`) 리스너 안 if-else 는 아무도 지켜 주지 못한다 — 이 결함이 애초에 그렇게 생겼다.

순서: **①오버레이 → (연결 도구 2단계) → ③선택 해제 → ④컨텍스트 → ⑤포커스 모드**. ②인라인 편집 취소는
체인에 없다 — **편집 표면이 자기 `Esc` 를 소유한다**(`yieldsToEditor` 로 양보). 그 대가를 한 곳에서
갚았다: `간격 ▾` 의 숫자 칸이 자기 `Esc`(메뉴 닫기)를 갖는다. ⑤는 분기만 있고 주체가 없다
(`viewState.focus` 를 세팅하는 코드가 없다) — 순서가 계약이므로 분기를 미리 두고 호출부에 `false` 를 준다.

**중복 제거**: `LayoutModeMenu`·`SpacingMenu` 가 같은 24줄(바깥 클릭 + ESC)을 복제하고 있었다. 두 벌이라
한쪽만 고쳐질 자리였고 실제로 그렇게 됐다 — `useDismissable` 한 벌로 합쳤다.

**#78**: #61 이 `nodesFocusable` 를 끄면서 탭 스톱이 **18 → 0** 이 됐다. 0도 옳지 않다(키보드로 캔버스에
들어올 수 없다). `rovingTabIndex` 로 **1개**를 돌려 준다 — 컨텍스트의 직계 자식 중 하나만 `tabIndex=0`,
나머지 형제 `-1`, 스코프 밖은 미지정. RF 가 `domAttributes` 를 노드 래퍼에 그대로 펼치는 것을 이용했다.
그 하나는 `cycleSibling` 의 기준점과 **같아야** 하고 테스트가 일치를 고정한다(갈리면 `Tab` 이 포커스와
선택을 다른 곳으로 보낸다). 포커스 링은 `.react-flow__node:focus-visible` 로 우리가 그린다.

**키보드 트랩을 막는 두 줄**: `Tab` 은 §3.1 이 형제 순환에 배정했으므로 캔버스 안에서 포커스를 밖으로
못 보낸다. 그래서 (a) `Tab` 가로채기를 **캔버스 노드 포커스일 때로 한정**하고, (b) `Esc` 의 선택 해제가
**포커스를 놓아 준다**(`blur`). 실측: `BODY` 포커스에서 `Tab` → UI 버튼(선택 변화 0), 노드 포커스에서
`Tab` → 형제 순환(포커스·탭 스톱 함께 이동).

**실브라우저**: 탭 스톱 1개 + 형제 `-1` 2개(루트 컨텍스트) · 회귀 시나리오 3연타(오버레이 → 도구 →
선택 해제, 각 단계에서 나머지 상태 보존) · 컨텍스트 탈출 · `간격 ▾` 숫자 칸의 `Esc` 가 메뉴만 닫음
(선택 유지) · 콘솔 오류 0.

**남은 것**: 6% 스크림(#77 잔여). per-node 플래그는 중첩 구간에서 6%→17% 가 되고(1−0.94³), 화면 좌표
오버레이는 RF 가 팬 중 렌더를 안 해 따라가지 않는다. 게다가 **뷰 dim 과의 합성 규칙이 스펙에 없다** —
앱이 이미 dim 된 뷰로 열리므로(#75) 결정이 선행이다.

## 2026-08-05 (3) — #64 정렬 후 겹침: 누르기 전 예보

`alignment.ts` 에 `forecastOverlap`·`describeForecast`·`alignedRects` 추가, `AlignGrid` 툴팁·테두리
배선, `describeAlign` 이 구제책을 이름으로 말하게 수정. 테스트 +8(총 **1380**) · mutant 8종 전부 검출.

**백로그가 제시한 두 선택지가 둘 다 아니었다.** 항목은 *"진단 신설 or 정렬 축과 수직으로 재분배"* 였고
진단 쪽을 권했는데, 착수 전 실측이 셋을 뒤집었다:

1. **진단은 구조적으로 불가능하다** — 겹침은 레이아웃 이후의 기하인데 `layout`·`scene` 은 진단을
   내보내는 통로가 **없고**(`Diagnostic` 참조 0건) `validate` 는 문서만 본다(`ResolvedNode` 에 `size`
   가 없다). 게다가 한 번의 정렬이 21건을 쏟으면 진단 패널이 쓸모없어진다.
2. **재분배는 이미 있었다** — *"정렬 축과 수직으로 재분배"* 는 `간격 균등`(#62)의 수직 축이다. 실측:
   좌정렬로 21쌍이 겹친 뒤 세로 균등 → **0쌍**, x=0 한 줄. 새로 만들 것이 없었다.
3. **진짜 공백은 "누른 뒤에야 안다" 였다** — 실측(minimal 최상위 8개): `좌측 정렬` **21/28쌍**,
   `상단 정렬` **1/28**. 재앙과 무해가 같은 버튼 묶음에서 갈리고 그 갈림은 **누르기 전에** 계산할
   수 있다. 백로그가 인용한 "21/28" 은 맞았지만 그 수의 **의미**(방향 의존)를 놓쳤다.

그래서 예보로 냈다 — 겹침을 만들 방향의 버튼에 호박색 테두리 + 툴팁 경고, 막지는 않는다(의도한 겹침도
있다). 사후 배너도 숫자로 끝내지 않고 구제 축을 이름으로 말한다(#62 의 분산 거부 문구가 `간격 ▾` 를
가리키는 관례와 같다).

**예보와 사후 보고가 같은 함수를 쓴다** — `planAlign` 이 `forecastOverlap` 을 호출하고, 테스트가 6개 op
전부에서 두 수의 일치를 고정한다. 두 벌이면 경고한 수와 보고한 수가 갈리고 그건 "경고가 거짓말한다" 다.

mutant 8종 중 **경계 접촉을 겹침으로 세는 변이**만 처음에 안 잡혔다 — gap 0 배치는 맞닿지만 겹치는 게
아니므로 그 의미를 못 박는 테스트를 추가했다(정확히 맞닿음 → 0쌍, 1px 파고듦 → 1쌍).

**실브라우저**: `user`+`vpn` 선택 시 가로 정렬 3개에 호박 테두리 + `⚠ … 1/1쌍이 겹칩니다 — … 세로
균등으로 풉니다`, 세로 정렬 3개는 평범(이미 같은 y) · 좌정렬 → 두 노드가 정확히 같은 자리 · 배너가
구제책을 이름으로 말함 · `간격 ▾` 세로 24 → 겹침 해소 · undo 로 `저장됨` 복귀.

## 2026-08-05 (4) — #66 노드 라벨 인라인 편집 + `Mod` 키 편집기 양보 수정

`labelEditing.ts`(순수 정책) · `NodeLabelEditor.tsx`(오버레이 편집칸) 신설 + `keys.ts` 에
`modKeyBelongsToEditor`. 테스트 +26(총 **1407**) · mutant 10종 전부 검출.

**진입점이 넷이고 자격이 서로 다르다** — 이것이 항목의 실제 내용이었다: 더블클릭·`Enter` 는 **리프만**
(컨테이너 쪽은 R24·§3.3 이 컨텍스트 진입으로 가져갔다), `F2` 는 **노드 전부**(§9.1 이 조건 없이
배정 — 컨테이너 라벨을 고칠 유일한 키), `Mod+G` 직후는 새 컨테이너(§4.2:587 — #59 가 비워 둔 자리).
한 술어로 뭉개면 컨테이너 더블클릭이 R24 를 덮어쓴다.

> [!warning] 백로그가 "이 항목의 절반" 이라 적은 `Mod+Z` 결정은 **이미 내려져 있었고**, 그 자리에 다른 결함이 있었다
> `INPUT` 조기 반환은 사실이고 그것이 **의도된 양보**다 — 타이핑 되돌리기는 문서 되돌리기가 아니다.
> 문제는 그 양보가 **너무 넓었다**는 것이다: 표면 종류로 판정해 `INPUT`/`TEXTAREA` 면 전부 양보했고,
> 그래서 인스펙터 라벨 칸에서 `Mod+S` 가 앱에 닿지 않았다(실측: `defaultPrevented: false`, 문서는
> 계속 dirty). 실사용자에게는 그 순간 **브라우저 페이지 저장 대화상자**가 열린다 — contenteditable
> 분기의 주석이 이미 경고해 둔 그 함정인데 입력칸 쪽에 적용되지 않았다.
>
> 이제 **표면이 아니라 키로** 판정한다: `z`·`a`·`g` 만 편집기 것이고 저장·패널 토글·접기는 전역이다.
> 잠긴 소스 패널의 `z` 예외는 유지했다(CM 이 readOnly 라 양보하면 죽은 키가 된다).

편집칸은 노드 rect 위 **오버레이**다(`ViewportPortal` + `zIndex: 5000`) — 노드 렌더는
`packages/react` 소관이고 편집은 스튜디오의 일이라 렌더러에 편집 모드를 넣지 않았다. z-index 는
#63 의 교훈을 그대로 쓴다(`ViewportPortal` 은 `z-index: auto` 라 그냥 두면 노드 아래로 깔린다).
열리면 값이 **전체 선택**되어 타이핑이 기존 이름을 덮어쓴다.

커밋 규칙은 인스펙터 입력의 것을 재사용한다(`Enter` 커밋 · `Esc` 취소 · **blur 커밋** · IME 가드).
blur 가 취소가 아닌 근거는 §2.2 의 실측 기록(*"Enter 없이 클릭하면 커밋되면서 선택이 따라온다"*)이다.
`Esc` 는 편집칸이 자기 것으로 처리한다 — **#77 의 "편집 표면이 자기 `Esc` 를 소유한다" 계약의 첫
실제 주체**이고, 그래서 그 계약이 설계로만 남지 않았다.

**빈 값 = 필드 삭제**(`blankAsAbsent`) — `label` 은 생략 시 id 를 표시하므로(01-schema §85) 지우면
소스에서 키가 사라지고 화면에는 id 가 남는다. placeholder 가 그 id 를 미리 보여 준다.

**실브라우저**: 리프 더블클릭 → 편집칸 열림 + 전체 선택(`selStart 0, selEnd 5`) · 타이핑 + `Enter` →
커밋 + 배너 · `Esc` → 초안 폐기(라벨·선택 유지) · `F2` → 컨테이너(`cloud`) 편집칸 열림 · 컨테이너
몸통 더블클릭 → 편집칸 안 열리고 브레드크럼 `루트 › AWS 운영망` · 입력칸에서 `Mod+S` →
`handledByApp: true` + `저장됨` · 콘솔 오류 0 · 디스크 픽스처 무변경(MemoryFilePort).

## 2026-08-05 (5) — #76 맵 표기 엣지의 값 편집이 표기를 강등한다 (결정 (a))

`setEdgeField` 의 강등 판정에 **촉발 조건**을 넣었다. 테스트 +9(총 **1416**) · mutant 4종 전부 검출 ·
01-schema §10.2 에 명확화 기록.

**결정 (a) — 코드를 스펙의 글자에 맞춘다.** §10.1 의 *"객체 엣지에서 EdgeString 표현 불가 필드를
**제거**"* 는 **촉발 조건**이지 사후 상태가 아니다. 구현은 무엇을 했는지 보지 않고 사후 필드 집합만
봐서, 맵으로 적힌 엣지의 `kind` 를 한 번 바꾸면 항목이 통째로 한 줄 문자열이 됐다:

    - {from: a, to: b, kind: auth, label: "세션"}   →   - "a -> b : data | 세션"

(b)(스펙에 "규범 표기로 되돌린다" 를 명시)를 고르지 않은 이유: 표 머리가 `(그 외 무변경)` 이고 §10.2 가
diff 안정성을 두 번 근거로 드는 문서에서 그 동작은 과잉이며, **undo 는 값·부모를 되돌리지만 표기는
되돌리지 않는다**(#74 와 같은 부류의 손실). 판단은 §10.2 에 #50 의 "명확화" 선례와 같은 자리에 적었다.

지금 규칙: 건드린 필드가 EdgeString 으로 **표현 불가**이고, 남은 집합이 표현 가능하며, 항목에 주석·
앵커·태그가 없을 때만 강등한다(#11 의 무손실 조건 유지). 표현 **가능한** 필드(`label`)를 지운 것은
촉발 조건이 아니다.

> [!note] `value === undefined` 검사를 지운 것은 mutant 가 가르쳐 줬다
> 처음 조건은 `value === undefined && !EDGE_STRING_FIELDS.has(field)` 였는데 앞 절을 지워도 **아무
> 테스트가 깨지지 않았다**. 표현 불가 필드에 값을 *넣으면* 그 키가 남아 `edgeStringIfExpressible` 이
> 어차피 `null` 을 주므로 "제거" 조건이 이미 표현 가능성 검사에 포함돼 있었다 — 두 번 쓰면 한쪽만
> 고쳐질 자리가 되므로 지우고 근거를 주석에 남겼다(#60 의 `verified` 와 같은 판단).

**이 동작에는 테스트가 없었다.** 1416개 중 어느 것도 값 편집의 강등을 고정하지 않았고 그래서 결함이
살아남았다(#60 조사에서 probe 로만 확인했던 것이다). 이제 9개가 양방향을 고정한다 — 값 편집 → 맵 유지 ·
표현 불가 필드 제거 → 강등 · 표현 가능 필드 제거 → 유지 · 표현 불가 필드가 남으면 유지 · 주석이 있으면
유지, 각 경우 doc↔source 해시 일치.

**실브라우저 검증은 하지 않았고 그 이유를 적는다**: 픽스처 엣지 14개가 전부 EdgeString 이라 맵 표기
엣지가 화면에 없다. 만들려면 경유점 드래그로 승격시켜야 하는데 그 제스처는 자동화로 구동하기 어렵다.
대신 io 층에서 바이트 단위 단정 + 해시 일치로 덮었다. 출하된 소비자(인스펙터의 `fromSide`·`toSide`·
`routing`·`waypoint 모두 제거`)는 넷 다 "표현 불가 필드" 쪽이라 **동작이 바뀌지 않는다**.

## 2026-08-05 (6) — #74 patch undo 를 소스 스냅샷으로 (표기·인용·키 자리 손실 셋)

`editorStore.ts` 의 `HistoryEntry.patch` 가 역연산 op 대신 **편집 직전 소스 텍스트**를 싣는다.
테스트 +13 / 기존 6개 뒤집힘(총 **1429**) · mutant 3종 전부 검출 · 01-schema §10.2 에 기록.

**백로그가 적은 손실은 하나였지만 실측하니 셋이었다.** 착수 전 여러 op 종류로 왕복을 재 봤다:

| 실측 | 손실 |
|---|---|
| `position: [280, 20]` 삭제→undo | `{x: 280, y: 20}` — 컬렉션 표기 |
| `sublabel: 리버스 프록시` 삭제→undo | `"리버스 프록시"` — plain → **인용** |
| `layout`·`tags` 삭제→undo | 원래 자리가 아니라 **§10.2 정준 자리** |

원인은 하나다: **역연산 op 이 값만 담고 표기·인용·위치를 모른다.** 그래서 백로그의 세 선택지(표기
side-table · op 타입 확장 · 형제 표기 휴리스틱)는 전부 첫 줄만 고친다 — 그 사실을 사용자에게 보고하고
**네 번째**를 골랐다: patch 엔트리가 편집 직전 소스를 싣고 undo 가 `ingestSource` 로 되돌린다.

그 길은 새로 만든 것이 아니다 — `source`·`reload` 엔트리가 **이미 그렇게 동작하고 있었다**. 세 종류
중 둘이 쓰던 방식에 나머지 하나를 합친 것이고, P1(소스가 정본)에도 더 맞다: doc 과 소스가 어긋나도
텍스트에서 doc 을 다시 유도하는 쪽이 옳은 복원이다.

> [!note] "알려진 손실" 테스트 여섯 개가 뒤집혔다 — 그것이 이 수정의 증거다
> 백로그가 *"고치면 그 테스트가 깨져서 드러난다"* 고 적어 둔 그대로 됐다. `layoutMode.test.ts` 셋 ·
> `deletion.test.ts`(서브트리를 지웠다 되살리면 재직렬화) · `insertionIndex.test.ts`(유일 자식 제거가
> `children: []` → flow 로 다시 쓴다) · `editorStore.test.ts`(waypoints 승격→강등에서 컬럼 정렬 소실).
> 전부 `not.toBe(before)` → `toBe(before)` 로 뒤집었다. 다섯 파일이 각자 다른 손실을 고정하고 있었다는
> 것 자체가 이 결함의 범위가 얼마나 넓었는지를 말한다.

**덤으로 닫힌 것 — 앵커가 되살아난다.** ADR 0006 의 인라인 전개가 별칭 자리를 리터럴로 굳히는데
역연산으로는 `*alias` 표기를 되돌릴 수 없었다. 소스 스냅샷은 되돌린다(테스트로 고정). 그리고 undo 가
앵커 공유 끊김을 **다시 알리지 않는다**.

**대가**: 엔트리마다 소스 사본(문서 하나니 수 KB) · undo 경로가 `applyOps` 역연산을 **런타임에
연습하지 않게** 됐다(`patch.test.ts`·`document.test.ts` 의 동치성 property 가 계약을 덮는다) ·
역연산 op 을 히스토리에 저장하지 않는다.

**실브라우저**: `VPN` 의 `sublabel` 을 인스펙터로 비워 커밋(소스에서 키 사라짐 · dirty) → `Mod+Z` →
그 줄이 **바이트 동일**로 복귀(인용되지 않은 plain 그대로) · `저장됨` 복귀 · 콘솔 0.

> [!warning] harness 함정 — CodeMirror 는 화면 밖 줄을 렌더하지 않는다
> 소스 패널의 `innerText` 로 파일 전체를 읽을 수 없다(가상 스크롤). 42행의 `nginx` 는 조회되지 않아
> `(없음)` 이 나온다 — 그것을 "필드가 사라졌다" 로 오독하기 쉽다. 파일 앞부분(29~30행)의 노드를
> 골라 검증했고, 나머지 두 손실은 `store.getState().source` 를 직접 비교하는 유닛 테스트가 덮는다.

## 2026-08-05 (7) — #65 W308 + 자동배치 엔드포인트의 waypoints

`core.isLayoutPlaced`(공용 술어) · `validate` 의 W308 · `compileEdges` 의 실제 무시 ·
`waypointEdits.ts`(커밋 플래너) · `EdgeEditApi`(커밋을 App 으로). 테스트 +19 / 기존 2개 이전
(총 **1448**) · mutant 10종 전부 검출.

**스펙은 경고와 무시를 짝으로 정의했는데 구현은 둘 다 없었다.** §168·§450 이 *"자동배치가 …
엔드포인트를 움직이면 W308 경고 + waypoints 무시"* 로 적었지만 실측하니 진단 0건이고 경유점은
**그대로 쓰여** 선이 낡은 절대좌표로 우회했다. 백로그의 "W308 미구현" 은 절반만 맞았다.

> [!warning] ADR 0002 의 서술이 틀렸고 실측이 잡았다
> *"현재는 조용히 무시하므로 사용자가 「왜 내 경유점이 안 먹지?」 를 알 수 없다"* — 조용히 **쓰고**
> 있었다. 증상은 반대(*"왜 선이 엉뚱한 데로 가지"*)였다. ADR 을 정정했다. 그래서 경고만 넣을 수
> 없었다: 문구가 `"waypoints 무시됨"` 인데 무시하지 않으면 경고가 거짓말이 된다.

판정은 **한 술어**다(`isLayoutPlaced`: auto 부모이거나 `position` 없음) — `validate` 가 그것으로
W308 을 내고 `compileEdges` 가 같은 술어로 무시한다. 두 벌이면 경고와 동작이 갈린다. 승격
(collapse·뷰 hide)은 씬만 무시하고 진단은 내지 않는다(세션·뷰 상태의 결과다).

**그 규칙만 켜니 기능이 거의 죽었다** — platform 14개 중 유효 1개, minimal 8개 중 0개. 스펙의 전제
(*"수동 좌표를 이미 확정한 다이어그램"*)가 자동배치 기본인 문서에 성립하지 않는다. 사용자에게 세
선택지를 제시하고 **(C) 커밋이 전제를 만들어 준다**로 결정했다: 경유점을 만들면 엔드포인트(와 조상
각 층의 free 형제 — #58 의 `bakeTargets` 범위)를 지금 자리에 고정하고 배너가 그 사실을 말한다.
bake 와 경유점은 한 배열이라 undo 1회다(R35). auto 부모 안은 고정해도 무시되므로 **거부**하고,
**제거는 고정하지 않는다**.

곁들여 `InteractiveEdge` 가 `store.dispatch` 를 직접 부르던 것을 App 콜백으로 옮겼다(`EdgeEditApi`)
— 정책·거부·배너가 다른 도구들과 같은 자리에 온다.

**실브라우저**: `svcs->rds` 선택 → 고스트 핸들 3개 → 드래그 → 배너 *"좌표 7개를 문서에 고정했습니다"*
· `✓ 스키마 통과`(W308 없음) · 실제 경유점 1 + 고스트 4 · `Mod+Z` 한 번에 전부 원복(`저장됨`) ·
콘솔 0.

> [!note] `crm->rds` 로는 이 제스처를 검증할 수 없다 — 선재 기하 조건
> 그 엣지의 경로 길이가 **44 flow 단위**라 `InteractiveEdge` 의 짧은 세그먼트 생략 규칙
> (`HANDLE * 2.5` = 20)에 전부 걸려 고스트 핸들이 하나도 안 뜬다. 내 변경과 무관하며(선택 시
> `<g>` 는 렌더되고 자식이 0개다) 그 엣지는 유닛 테스트로 덮었다. 처음에 이것을 컨텍스트 변경
> 회귀로 오독했다 — 다른 엣지(931 단위)에서 핸들 3개가 정상이라 구별됐다.

## 2026-08-06 — #73 §4.3 변환 애니메이션 (이 리포의 첫 노드 위치 애니메이션)

순수 정책 `layoutAnimation.ts`(`capturePlacements`·`planLayoutAnimation` + 모듈 스코프 무장 슬롯) +
`Canvas` 의 `useLayoutEffect` 적용부. 진입점(`pickLayoutMode`)이 변환 **직전에 지금 자리를 떠서 무장**하고,
다음 스냅샷이 그것을 소비한다. **테스트 +23 (총 1471)** · **mutant 13종 전부 검출** · core·io·scene 무변경.

**착수 전 실험의 답이 "CSS transition 은 쓸 수 없다" 였다.** `.react-flow__node { transition: transform
200ms }` 를 걸고 `cloud` free→row 를 하니 한 배치에서 transform 14개가 바뀌었는데 `getAnimations()` 에
잡힌 건 **4개뿐**이었다(2회 재현). 같은 엘리먼트에 스크립트로 직접 쓰면 18개 전부 걸리므로 엘리먼트가
아니라 **React 커밋 도중 스타일이 플러시되는 순서**의 문제다 — 원인을 끝까지 밝히지는 못했다. **WAAPI**
(`el.animate`)는 키프레임을 명시하니 그 비교에 의존하지 않고, 노드에 상시 transition 이 없으니 **드래그가
200ms 뒤처지는 문제가 구조적으로 없다**(transition 창을 여닫는 상태 기계도 불필요).

**백로그 전제 셋 중 둘이 틀렸다** — 자식이 아니라 **후손 전부 14/18**(428px·1024px 두 무리) · 컨테이너는
1640x400 이고 **자리가 아니라 크기만** 변한다 · "문서 전체가 흐른다(bounds y 470 → −28)" 는 **재현 안 됨**
(컨테이너 밖은 1px 도 안 움직인다). "서브트리를 걸어다녀야 한다" 도 불필요했다: **RF 노드는 DOM 상 전부
형제**라(`blog` 의 부모가 `.react-flow__nodes`) 움직인 노드마다 독립 애니메이션 하나로 끝난다.

**"1.2초간" 은 창으로 만들지 않았다** — 변환 1회당 `recompute` 가 `notify()` 를 한 번만 하므로 뒤따라
정착하는 스냅샷이 없다. **카메라도 안 건드린다** — 결과가 1624 flow px 인데 뷰포트는 1177 이라 44%가 화면을
넘고 `focusRect` 는 줌 유지 팬이라 팬해도 안 들어온다. 그 공백은 §9.1 의 미구현 카메라 셋이므로 **#79** 로
세웠다. `prefers-reduced-motion` 은 전부 건너뛴다. undo 는 연출하지 않는다(스펙이 *"변환 직후"*).

**엣지는 페이드한다** — 경로가 우리 라우터의 미리 계산된 SVG path 라 프레임마다 다시 뽑을 수 없고, 그대로
두면 200ms 동안 선이 도착지를 이어 빈 공간을 가리킨다. 양 끝 중 하나가 움직인 것만(14개 중 13개) 투명에서
`ease-in` 으로 밝아지게 한다.

**실브라우저 검증** (히든탭에서 rAF 가 0프레임이라 육안 확인이 불가능해 API 로 봤다): 변환 직후 노드
애니메이션 **15개**(transform 14 + 컨테이너 width/height 1) · 엣지 **13개**, 전부 `200ms/ease`(엣지는
`ease-in`), 키프레임 출발·도착이 실측 좌표와 일치(예: `app-server translate(16,1006) → translate(196,618)`).
`a.pause(); a.currentTime = 100` 으로 50% 에 얼려 캡처 → 보간값도 정확(`app-server` computed (160.4, 694.7),
`cloud` 1520.65x474.29). `matchMedia` 를 reduce 로 스텁하니 변환은 적용되고 **애니메이션 0개**.

**단순화 패스에서 기존 중복 하나를 합쳤다** — #78 의 로빙 포커스가 쓰던 `.react-flow__node[data-id=…]`
셀렉터를 `nodeEl()` 로 공유했다. 노드 id 는 R3 라 CSS 식별자지만 **엣지 id 는 `a->b~0`(R26)이라
`CSS.escape` 가 필요하다** — 그 구분을 한 곳에 적어 뒀다.

## 2026-08-06 (2) — #51 블록 표기 보존 (01-schema §10.2 · io)

`blockLines`(순수, `document.ts`) + `replacePairValueEdit` 의 블록 분기 + 호출부 한 줄.
**테스트 +19 (총 1490)** · mutant 17종 중 12종 검출 · core·scene·studio 무변경.

**항목의 성격이 틀렸다.** 백로그는 "block/flow **스타일**을 못 지킨다 — 표기 취향" 으로 적었는데,
실측하니 **조용한 정보 손실**이었다: 옛 경로가 `[colon+1, valR[1])` 를 갈아끼워 값을 키 줄로
끌어올리면서 콜론과 값 사이의 것을 함께 지웠다 — `position: # 손으로 맞춘 값`(줄끝 주석) ·
`position: &p`(앵커) · `position: !!map`(태그)이 **전부 소멸**하고 **재파싱 오류 0건**이라 손상
가드(ADR 0005)가 침묵했다. 같은 줄의 flow 값은 제자리 치환이라 멀쩡했으므로 **블록 값에서만 나는
비대칭**이었다. 블록을 블록으로 쓰면 키 줄을 안 건드리므로 셋 다 산다.

**"픽스처에 블록 좌표가 없어 후순위" 도 뒤집혔다** — 손으로 적은 것은 0건이 맞지만 **우리가
만든다**. 노드 생성이 block 으로 append 하므로(§10.1) 새 노드의 `position` 이 블록이고 한 번 끌면
접혔다. 같은 문서에서 라이터 둘이 반대 극성을 가졌던 것이다.

**설계의 두 판단**:
- 표기 판정은 **쓰는 자리**(`pair.value`)에서 뽑는다. `styledValue` 가 쓰는 `old` 는 별칭이면
  **해소된 정의 노드**라 위치를 모른다(실측: 별칭 pair 는 값이 키 줄에 있어 블록을 넣으면 즉시 깨진다).
- 종료는 `valR[1]`(≠`valR[2]`). 값과 **같은 열**의 뒤따르는 주석은 `r1..r2` 에 있어 오늘도 살아남고
  (실측 range `[48,64,84]`), 값보다 **깊은** 주석은 `r0..r1` 안이라 오늘도 지워진다 — 어느 쪽도 안 바뀐다.

들여쓰기 폭은 **문서에서 측정**한다(4칸 문서는 안쪽까지 4칸). 시퀀스 항목만 `- ` 가 정확히 2칸이라
구조적으로 +2 다. CRLF·EOF 무개행·빈 컬렉션·종류 변경·블록 스칼라·별칭은 전부 기존 경로로 떨어진다.

**mutant 생존 넷은 서로 중복인 가드다** — `!sameLine` · `!isAlias` · 판정 출처. 하나만 지우면 나머지가
덮어서 블랙박스 테스트로는 구별할 수 없고, **셋을 함께** 지우면 테스트가 잡는다(확인). 실패가 조용한
경로라(들여쓰기 한 단 모자란 본문은 `errors=0` 인데 `position: null` 이 되고 x/y 가 노드 레벨로 샌다)
중복을 남기고 그 사실을 코드 주석에 적었다. **바이트 단정 테스트가 이 기능의 유일한 안전망이다.**

**실브라우저**: 팔레트로 노드 생성 → 소스에 `position:` + `x: 300` + `y: 306`(블록 3줄) → 캔버스
드래그 → **여전히 3줄**이고 숫자만 `339`/`332` · `✓ 스키마 통과` · `Mod+Z` 두 번에 완전 원복(`저장됨`)
· 콘솔 0.

조사 중 **#80**(`view.upsert` 가 원문 표기를 안 보고 통째로 재직렬화 — 픽스처의 flow 뷰가 블록으로
폭발한다)을 발견해 별 항목으로 세웠다. #51 을 치환 경로만 고치고 닫으면 그 비대칭이 판례로 굳는다.

## 2026-08-06 (3) — #81-A/B: bake 를 확대하기 전에 그 전제를 고친다

사용자 보고("드래그 하나가 문서를 통째로 재배치한다")로 시작한 #81 의 **선행 수리 둘**. 배선(C)·
탈출구(D)는 다음 커밋이다. **테스트 +6 (총 1496)** · mutant 9종 전부 검출.

**A — R32 `coords` 병합이 부모를 안 봤다.** `applyPositions` 가 id 만 매칭해서, 에이전트가 다른
부모로 옮긴 노드에 **옛 부모 프레임의 상대좌표**가 진단 0건으로 박혔다(재현). 캔버스 재부모화는
같은 위험 때문에 이미 좌표를 지우거나 다시 재는데(`reparent.ts` 의 916px 실측 주석) 병합만 그
판례를 우회하고 있었다. 부모가 같은 노드에만 얹고, 버린 개수를 배너가 말한다. bake 와 독립인
기존 결함이지만 bake 가 그 발자국을 1개 → 12개로 키우므로 먼저 닫았다.

**B — `bakeTargets` 공용 술어의 구멍 둘.** 적대 검토가 잡았고 **기존 5개 소비자에 이미 잠복**해
있었다:
- **소스가 못 고치는 노드를 담았다.** 스펙이 허용하는 별칭 항목(`x-tpl: &n` + `nodes: [*n]`)은
  소스맵에 없어(#57) `node.set` 이 던지고, dispatch 원자성으로 **배열 전체가 취소**된다 — 사용자가
  만진 적 없는 형제 하나 때문에 정렬·드래그가 통째로 죽고 재시도도 계속 실패한다. 스토어가
  `writableNodes`(소스맵 키)를 스냅샷에 실어 주고(`anchors` 와 같은 자리에서 갱신) 플래너 다섯이
  그것을 받는다. 못 굳힌 것은 `bakeScan` 이 따로 세어 배너가 말할 수 있게 한다.
- **숨은 형제를 뺐다.** `rectOf` 의 `!n.hidden` 필터 때문인데, `hidden` 은 플래그일 뿐 **rect 는
  ELK 값 그대로 남는다**. 안 굳히면 그 형제만 ELK 입력에 남아 **화면 밖에서 재배치된다**. 세션
  상태가 문서로 새는 것이 아니다 — 레이아웃은 `viewState` 를 입력받지 않아(캐시 키 `docHash`)
  숨은 rect 는 전체 뷰 좌표와 같다. bake 전용 `bakeRectOf` 로 분리했다.

**옛 테스트 하나를 뒤집었다** — "씬에 rect 가 없는 노드는 담지 않는다 — 뷰가 숨긴 형제" 의 전제가
사실이 아니었다(숨겨도 rect 는 그대로다). 새 테스트가 그 사실을 함께 단정한다.

## 2026-08-06 (4) — #81-C: 위치 제스처에 bake 배선 (드래그가 문서를 안 흔든다)

사용자 보고의 본체. **테스트 +20 (총 1516)** · mutant 11종 전부 검출 · core·io·scene 무변경.

**bake 를 사이트 열거가 아니라 계약으로 만들었다.** 전에는 정렬·분산·그룹·변환·경유점 다섯이 각자
`bakeTargets` 를 부르고 드래그·리사이즈·생성·재부모화 넷이 빠져 있었다. bake 가족을 `bake.ts` 로
모으고(`bakeScan`·`planBake`·`describeBake`) 머리에 계약을 적었다 — *"free 스코프에 `position` 을
쓰는 플래너는 반드시 `planBake` 를 동반한다"*. 새 플래너는 `freeMove.ts`(`planFreeMove`·
`planResizeCommit`·`planCreationBake`)이고, 재부모화는 **`planReparent` 안으로** 넣어
**아웃라인 행 DnD 가 공짜로 고쳐졌다**(두 번째 소비자라 호출부만 고쳤으면 그쪽은 계속 폭주했다).

**제외 규칙을 다시 정의했다** — "끌던 노드" 가 아니라 **"이 커밋이 `position` 을 쓰는 노드 전부"**.
리사이즈는 커서가 좌표 정본이 아니라서(동/남 핸들은 좌표를 안 쓴다) 자신을 빼면 그 레벨의 유일한
좌표 없는 노드로 남아 **자기가 점프한다**(실측 192px). 재부모화는 이동 **서브트리 전부**를 뺀다.

**두 사슬을 굳힌다** — 나간 부모 레벨(자식이 빠져 재배치)과 들어간 부모 레벨(새 장애물). 공통
조상부터 겹치므로 `planBake` 가 dedupe 한다. 사슬이 진짜 갈라지는 배치(형제 컨테이너로 이동)를
테스트가 따로 고정한다 — 한쪽만 걸면 우연히 덮이는 경우가 있어 mutant 가 살아남았다.

**생성은 부모 mode 로 한정하지 않는다** — auto 컨테이너에 자식을 넣어도 그 컨테이너의 auto 크기가
위로 번져 free 조상 레벨이 재배치된다(실측 +112px). `bakeScan` 이 auto 레벨 자체는 건너뛰므로
죽은 좌표(W303)는 안 생긴다.

**드래그 중 문서 세대 교체 방어**: `dragOrigin` 에 `docHash` 를 함께 잡고 커밋 전에 대조한다.
드래그가 수 초 걸리는 동안 파일 감시(700ms 폴링)나 소스 debounce 커밋이 문서를 갈아치울 수 있고,
그러면 우리가 든 기하는 구세대다 — 예전엔 어긋나는 값이 좌표 하나였지만 bake 는 형제 N개를 낡은
자리로 굳힌다. 불일치면 커밋을 버리고 미리보기를 되돌린 뒤 배너로 알린다.

**배너를 `applied === true` 뒤로 옮겼다** — 커밋을 App 콜백(`onCommitMove`/`Reparent`/`Resize`)으로
올려 `commitWaypoints` 와 같은 모양이 됐다. 예전 드래그는 `void store.dispatch(...)` 로 결과를
버려서, 실패한 배치에도 성공 배너가 뜰 수 있었다.

**실브라우저**: `app-server` 27px 드래그 → **서브트리 밖 이탈 0**(이전 902px) · 소스에 bake 4개
(`cloud`·`crm-server`·`rds`·`llm-path`) + 이동 1개 · 배너 "주변 노드가 밀리지 않게 좌표 4개를 문서에
고정했습니다 — Mod+Z 로 되돌리기" · **두 번째 드래그는 배너 없음**(문서당 사실상 1회) · `Mod+Z`
두 번에 완전 원복(굳은 좌표도 사라짐, `저장됨`) · 콘솔 0.

## 2026-08-06 (5) — #81-D: 자동배치로 되돌아가는 길 + 겹침 예보

#81 의 마지막 조각. **테스트 +14 (총 1530)** · mutant 7종 전부 검출.

**bake 에 반대쪽이 없으면 편도 티켓이다.** 인스펙터 `배치` 섹션은 읽기 전용이었고(주석이 그렇게
적혀 있었다) §4.5 전역 자동배치는 미구현이며 구현돼도 좌표를 **쓰는** 동작이라 복귀가 아니다. undo
지평을 넘기면 캔버스 사용자에게 남는 길이 소스 패널 수동 편집뿐이었다.

`unbake.ts`(`planUnbake`·`describeUnbake`)와 두 트리거를 넣었다 — 좌표 행의 **`자동배치로`**(그
노드)와 컨테이너의 **`자식 고정 좌표 N개 · 모두 지우기`**. 규칙은 `size` 의 `자동/지정` 토글과
같다: **"자동" 은 필드를 지우는 것**이지 어떤 값을 쓰는 것이 아니다(P5). 그래서 되돌린 문서는
처음부터 좌표가 없던 문서와 **바이트가 같아진다**(테스트가 그것을 단정한다). 자식 범위는 **한
레벨만** 내려간다 — 자손까지 훑으면 다른 컨테이너에서 손으로 맞춘 배치가 날아가는데, 그
컨테이너를 선택해 다시 누르면 될 일이다.

**bake 의 대가를 예보한다.** ELK 는 자동배치분을 AABB 로 밀어내 겹침을 피하는데(R36) bake 가
레벨을 전부 핀으로 만들면 그 장치가 사라진다 — 그 뒤로 부모가 커지거나 노드를 끌면 형제를 그대로
덮고 **진단은 0건**이다. `countSiblingOverlaps` 로 커밋 **전후**를 재서 **늘었을 때만** 말한다
(원래 겹쳐 있던 것은 이 제스처 탓이 아니다). 딱 맞닿은 것은 겹침이 아니고(정렬 결과가 늘 경고를
띄우면 안 된다), 접힌 컨테이너는 rect 가 축소 카드라 세지 않는다.

**실브라우저**: `user` 선택 → 인스펙터 `좌표: 40, 470 · 자동배치로` → 클릭 → 배너 "좌표 1개를
지웠습니다 — 자동배치가 다시 자리를 정합니다 · Mod+Z 로 되돌리기" · 인스펙터가 `좌표: 자동배치` 로
바뀌고 소스에서 그 줄이 사라짐 · `✓ 스키마 통과`. 드래그로 굳힌 뒤 `cloud` 선택 → `자식 고정
좌표 4개 · 모두 지우기` → 클릭 → "좌표 4개를 지웠습니다" · 행이 사라지고 소스에 좌표 1개만 남음.

## 2026-08-06 (6) — 문서 3종: 사람용 가이드 · 기계용 계약 · 카탈로그 드리프트 수리

사용자 질문("YAML 문법·사용법 문서가 체계적으로 정리되고 있나")에서 시작했다. 답은 **스펙은 유지되고
있지만 사용자용 문서는 없었고, 스펙 쪽에도 드리프트가 있었다** 였다.

**드리프트 실측**: 진단 코드 24개 중 21개만 일치했다 — 코드는 내는데 카탈로그에 없는 것 넷
(`E106`·`E207`·`E211`·`W102`), 카탈로그에만 있고 아무도 안 내는 것 셋(`E001`·`W301`·`W306`).
`W306` 은 "조상↔자손 엣지를 경고로" 라는 초안이 `E211` 오류로 승격되며 남은 흔적이었다. 표를
구현 기준으로 맞추고 "아직 없는 코드" 를 따로 적었다.

**`05-ai-bridge.md` §4 의 에이전트 계약 초안이 여섯 군데 틀렸다** — 최상위 키 `archflow: 1`(실제
`version: 1`) · id 스네이크(실제 `^[a-z][a-z0-9_-]{0,63}$`) · 엣지 단축 표기의 따옴표 누락(그대로
쓰면 YAML 이 `:` 를 매핑으로 읽고 `#tag` 가 주석으로 잘린다) · `kinds.preset`(없는 필드) ·
`AF1005`(없는 코드) · `--format compact`(없는 플래그). 그 자리를 정본 포인터로 바꾸고 어긋난 여섯을
명시했다. 같은 절의 *"git diff 가 position 한 줄로 떨어진다"* 도 #81 이후 거짓이라 정정했다(첫
드래그 4~5줄, 이후 1줄).

**새 문서 셋**:
- **`AGENTS.md`**(루트) — 에이전트·스크립트용 계약. 편집 루프(CLI 실제 플래그) · 좌표 절대 규칙 ·
  자주 하는 편집 · 스키마 요약 · 진단 코드표 · 사람이 편집 중일 때의 충돌 규약.
- **`docs/guide/yaml.md`** — 사람용 문법 레퍼런스. 필드별 예시 중심.
- **`docs/guide/editing.md`** — 사람용 에디터 사용법. §9 에 **아직 없는 것**을 명시적으로 모았다
  (커맨드 팔레트 · 카메라 단축키 · 포커스 모드 · 화살표 이동 · 복제 · 뷰 편집 UI 등).

**세 문서 모두 "구현이 실제로 하는 것" 만 적었다** — 스펙이 아니라 코드와 실행 중인 앱에서 뽑았다:
단축키는 `App.tsx` 의 실제 바인딩, 툴바·인스펙터 항목은 브라우저 DOM 에서 열거, 필드는 JSON
Schema 에서, 진단 코드는 `validate.ts` 에서. 03-ux 스펙에는 있지만 미구현인 것을 사용자 문서에
적으면 문서가 거짓말이 되므로 그 경계를 §9 로 분리했다.

## 2026-08-07 — #80 `view.upsert` 를 필드 단위로

**테스트 +7 (총 1537)** · mutant 8종 전부 검출 · core·studio 무변경.

**착수 전 확인이 "이미 내려진 결정" 을 찾아냈다.** 백로그에 *"결정이 필요 없다"* 고 적어 뒀는데,
`comments.test.ts` 가 이 동작을 **현행 고정**으로 잠그고 근거 셋을 적어 두고 있었다(적대 검증 2/2
수렴). 셋 중 둘은 이미 닫혀 있었고(**#9** ← #56 Phase 2 · **#52** ← (a) 확정), 셋째("core 는
`structuredClone` 통째 교체라 필드 단위는 op 의미의 재정의다")는 **결과 문서 동일성**으로 답했다 —
`hashValue(io) === hashValue(core)` 를 테스트가 고정한다. 그 독블록이 *"동작이 바뀌면 여기서 신호가
온다"* 고 적어 뒀고, 두 검사가 정확히 그 신호를 보냈다.

**구현**: `upsertViewFields` 가 (원문 키 ∪ 새 값 키)를 돌며 `sameValue` 로 다른 것만 `setMapField`
로 고친다. **편집마다 재파싱**한다 — `setMapField` 의 추가 경로가 앵커 pair 의 값 끝에 줄을 붙이므로
필드 둘을 한꺼번에 더하면 같은 offset 을 두 편집이 노린다(뷰 필드는 최대 11개라 비용이 무의미하다).
flow seq 특수 분기를 없앴다 — `setMapField` 가 flow 맵도 제자리에서 고치므로 그쪽이 더 잘한다.

`sameValue` 는 키 순서에 무관한 깊은 비교다. `JSON.stringify` 로는 `{kinds, mode}` 와 `{mode, kinds}`
가 달라 보여 안 바뀐 필드를 재작성한다. mutant 스윕이 길이·키개수 검사가 안 잡히는 것을 드러내서
**값이 늘어난** 경우(시퀀스 원소 추가·중첩 맵 키 추가) 테스트를 더했다 — 그쪽이 새면 사용자가 시킨
변경이 조용히 사라진다.

**실측**: 값 무변경 upsert → 세 뷰 전부 **바이트 동일**. `label` 만 바꾸면 그 한 줄만, 필드 추가·삭제는
±1줄. flow 뷰는 한 줄로 유지되고 항목 안 주석도 산다.

**곁에서 나온 것 둘을 백로그에 세웠다**: **#83** — 스펙은 `view.focus`, 구현은 `view.highlight` 라
픽스처의 `focus: highlight` 가 **무동작**이다(실측: highlighted 0개, dimmed 9개). 진단도 안 뜬다(JSON
Schema 가 둘 다 허용). **#84** — io 가 비ASCII 문자열을 항상 인용해서(`PLAIN_RE` 가 ASCII 전용) 한글
라벨을 고치면 그 줄에 따옴표가 붙는다. 둘 다 #80 회귀가 아니라 선재 성질이다.

## 2026-08-10 — #84 인용은 필요할 때만 (io 표기 보존 완결)

**테스트 +6 (총 1543)** · mutant 5종 중 4종 검출(살아남은 1종은 코드를 지워서 없앴다) · core·studio
로직 무변경.

`isPlainSafe` 에서 **정규식을 지웠다**. 남은 것은 왕복 하나다 — `YAML.parse(\`{k: ${s}}\`).k === s`.
예약어 목록도 인디케이터 목록도 손으로 유지하지 않고, 판정하는 파서가 읽는 파서와 **같은 인스턴스·같은
옵션**이다(리포의 모든 파스가 기본 스키마를 쓴다). 그래서 이것은 파서의 모델이 아니라 파서 자신이다.

**실측이 규모를 정했다**: 픽스처가 인용 없이 적은 `label`/`sublabel`/`endpoint` 32개 중 **25개**가 옛
규칙이면 인용된다. 출하된 라벨 편집(#66)이 한글 문서에서 매번 그 줄에 따옴표를 더하고 있었다.

**flow 자리로 묻는 것이 이 작업의 유일한 결정이다.** plain 규칙은 자리마다 다르고(`a, b` 는 block 값에선
유효, flow 안에선 깨짐), 같은 출력이 두 자리 모두로 간다. 더 엄격한 flow 를 택했다 — 실측: flow
통과분은 block 도 전부 통과(역은 거짓). 대가는 `a, b` 류가 block 에서도 인용되는 것뿐이고 **예전과 같은
동작**이라 나빠지지 않는다. 컨텍스트 인자를 흘리는 대신 규칙 하나로 뒀다.

> [!warning] 스펙은 처음부터 옳았고 **구현이 그 앞에 관문을 세웠다**
> §10.2 는 *"판정은 예약어 목록 대신 파서에 직접 질의한다"* 고 적혀 있었고 코드도 그 질의를 갖고
> 있었다 — 다만 **그 앞에** 정규식 빠른 경로가 있었다. 스펙과 코드가 같은 말을 하는지 읽을 때
> **앞단의 우회로**를 함께 보지 않으면 이런 드리프트는 안 보인다. 옛 주석이 *"PLAIN_RE 를 나중에
> 완화해도 판정이 따라온다"* 고 스스로 적어 두기까지 했다.

**mutant 스윕이 죽은 가드를 찾았다**: `if (s === "") return false;` 가 어떤 테스트에도 안 걸렸다 —
`{k: }` 는 null 로 읽혀 왕복이 이미 거른다. 삭제하고 그 사실을 독블록에 적었다. (`==` 로 완화 · 파스
실패를 안전으로 · block 자리로 질의 · 인용 폐지 넷은 전부 검출됐다.)

**영향 경계**: `plainOrQuoted` 는 값과 **키**에만 쓴다. R4 엣지 문자열은 `JSON.stringify` 를 직접 써서
항상 인용이고(`#tag` 소실 방지), 노드 id 는 R3 라 두 규칙 모두에서 plain 이다 — 그래서 `renameNode`
경로는 바이트가 같다.

**실브라우저**: 컨테이너 라벨을 `platform 운영망 (AS-IS)` 로 고치면 `label: platform 운영망 (AS-IS)` 로 나가고
(픽스처의 `label: 사용자` 와 같은 표기), `위험: 값 #주석` 은 `label: "위험: 값 #주석"` 으로 나가며
스키마를 통과한다.

## 2026-08-11 — #79 카메라 명령 셋 + 상태바 `줌 %` 메뉴

**테스트 +18 (총 1561)** · mutant 7종 전부 검출 · core·io 무변경.

`Shift+1` 전체 맞춤 · `Shift+2` 선택으로 줌 · `Shift+0` 100%. 판정은 순수 모듈 `camera.ts`
(`cameraForShortcut` 표 조회 + `selectionBounds`), 집행은 `canvasApi` 3종(`fitAll`·`resetZoom`·
`focusRect(rect, "zoom")`). 상태바 `줌 %` 가 클릭 메뉴가 되어 **같은 `runCamera` 를 부른다** — 두
진입점이 갈릴 수 없다.

**착수 전 재현이 규모를 정했다**: `cloud` free→row 뒤 노드 18개 중 **6개가 화면에서 완전히
사라진다**(435px pane 기준, 폭의 32%가 밖). #73 이 잰 44%/719px 은 pane 이 1177px 이던 값이라 숫자는
움직이지만 현상은 그대로다.

> [!warning] **`Shift+1` 은 `!` 로 온다** — 자판 함정 다섯 번째
> US 배열 `e.key === "!"`(`code === "Digit1"`), AZERTY 는 수식 없이도 `&`. `normalizeKey` 에
> `Digit([0-9])` 갈래를 더했다(`Mod+\`·`E`·`H`·`Alt+A` 가 앞선 넷). 기존 테스트가
> `normalizeKey("Dead", "Digit1") === "dead"` 로 옛 계약을 잡고 있어 함께 고쳤다 — #80 때와 달리
> "하지 마라" 결정이 아니라 가드의 임의 예시였음을 커밋 이력으로 확인하고 넓혔다.

> [!warning] 자체 리뷰가 **#77 이 없앤 버그의 재발**을 커밋 전에 잡았다
> 메뉴 초안이 자기 `window` `Esc` 리스너 + `stopPropagation` 으로 중재자를 막으려 했다. 그것이 #77 이
> 규정한 결함 패턴이고 **동작하지도 않는다** — 중재자가 App 마운트 때 먼저 등록되어 캡처 단계에서 항상
> 먼저 돈다. `useDismissable`(오버레이 신고만)로 바꿨다. 실브라우저: 메뉴 열고 `Esc` → 메뉴만 닫히고
> 선택은 남는다.

**mutant 스윕이 죽은 것처럼 보이던 가드를 살렸다**: `selectionBounds` 의 빈 점 배열 가드를 지워도
테스트가 안 울었다 — 혼자 있는 빈 엣지는 `minX === Infinity` 체크가 우연히 막아 주기 때문이다. 살아
있는 노드와 **섞이면** `Math.max(...[])` 가 `-Infinity` 라 `w`/`h` 가 **NaN** 이 되어 그대로
`fitBounds` 로 간다. 그 조합 테스트를 더해 검출로 돌렸다.

**단순화**: 아웃라인이 과녁(노드 `rect`)과 엣지 목록(점 bbox)에서 따로 하던 계산을 `selectionBounds`
하나로 합쳤다 — 다중 선택이 둘을 섞을 수 있어 어차피 합쳐야 하는 자리였다.

**감소된 모션**: `cameraMs()` 가 `prefers-reduced-motion` 을 보고 0 을 돌려준다. 카메라는 화면 전체가
움직이는 연출이라 그 신호가 가장 크게 걸리는 축이다(#73 의 노드 애니메이션이 같은 신호를 이미 본다).

> [!note] 이 기능은 인앱 프리뷰에서 **절반만** 검증된다 — 아래 "검증 제약" 의 그 조건이다
> 프리뷰는 `document.hidden === true` 라 rAF 가 멈춰 있다. `duration` 붙은 호출과 `fitView`
> (`fitViewQueued: true` 로 큐에 들어가 측정 사이클을 기다린다)가 움직이지 않는다. **Controls 의 fit
> 버튼도 이 창에서 무반응인데 제품 결함이 아니다** — 조사 중 그것을 "fit 이 죽었다" 로 오판했다가 RF
> 스토어를 직접 읽어 정정했다. 줌 ±버튼은 duration 없이 즉시라 작동한다.
>
> 검증은 `prefers-reduced-motion` 을 참으로 위장해 `cameraMs()` 를 0 으로 만들어 했다(감소된 모션
> 갈래를 덤으로 검증). 실측: `Shift+0` 줌 49%→**100%** · `Shift+2` 로 선택한 `cloud` 가 pane 폭의
> **87%**를 채우며 완전히 들어옴(패딩 0.15 와 일치) · 메뉴 3항목 렌더 + `Esc` 로 메뉴만 닫힘.
> `Shift+1` 만 이 창에서 확인 불가라 단위 테스트 + `preventDefault` 도달로 대체했다.

## 2026-08-11 — 저장 안전망: `beforeunload` 가드 + 탭 제목 (§7.2)

**테스트 +4 (총 1565)** · mutant 3종 전부 검출 · core·io 무변경.

실측: 리포 전체에 `beforeunload` **0건** · `document.title` 설정 **0건**. 자동 저장도 크래시
스냅샷도 미구현이라(§7.2 의 나머지 두 항목) **저장 안 된 문서가 탭을 닫는 순간 아무 경고 없이
사라졌다**. 지금 유일한 안전망이다.

판정은 `snapshot.dirty` 하나다 — 그 필드가 미커밋 소스 후보·doc 해시·소스 문자열을 이미 합산한다.
문구만 순수 모듈로 뺐다(`unsaved.ts`). **dirty 일 때만 리스너를 단다** — 항상 달아 두면 브라우저가
"이 페이지는 이탈을 붙잡는다" 상태를 유지해 bfcache 복원을 막는다.

실브라우저 양방향 확인: 노드 추가 → 제목 `● platform.arch.yaml — archflow` · `beforeunload` 가
취소 가능 이벤트를 실제로 취소 · `Mod+Z` 로 되돌리면 제목의 점이 사라지고 가드도 풀린다.

## 2026-08-11 — 빠른 승리 4건: 미니맵 · id 수정 · 삭제 라벨 · 낡은 문구

**테스트 +11 (총 1576)** · mutant 5종 전부 검출 · core·io 무변경.

**① 미니맵이 좁은 캔버스를 덮었다.** 200×150 고정인데 소스 패널을 열면 pane 435px 의 **46%**를
차지한다. pane < 560px 이면 접는다. 기준을 창 폭이 아니라 pane 폭으로 잡은 이유는 넓은 화면에서도
세 패널을 다 열면 같은 일이 생기기 때문이다. 게이트 입력은 RF 가 유지하는 pane 폭이라 DOM 을 다시
읽지 않는다.

**② `id` 수정 UI(§1.5).** op(`node.rename`)과 io 의 참조 재작성은 **처음부터 있었고 누르는 자리만
없었다**. `planRename` 이 누르기 전에 R3·충돌을 판정한다 — `core` 는 충돌을 던져서 막는데 던지면
무엇을 고쳐야 하는지 안 알려 준다. 성공하면 선택이 새 id 를 따라간다(안 그러면 인스펙터가 백지).
라벨은 안 건드린다 — 테스트를 "옛 이름이 문서에서 사라진다" 로 적었다가 픽스처의 `label: nginx`
에 반박당해 계약을 정확히 다시 적었다.

**③ 삭제 버튼이 지목한 엣지를 곁다리로 불렀다.** 선 하나를 고르면 `삭제 (엣지 1개 함께)` — 지운
그것을 "함께" 라고 하는 문장이다. `DeletionPlan.explicitEdges` 를 더해 지목분과 부수분을 갈랐다.
지목분이 둘 이상이면(접힘 병합) `문서 엣지 N줄` 로 따로 알린다 — 한 번의 삭제가 N줄을 지운다는
사실이 눌리기 전에 보여야 한다. 실브라우저: 엣지 선택 시 라벨이 `삭제` 로 바뀌었다.

**④ 낡은 거부 문구.** `selectionContext.ts` 가 *"라벨 편집은 미구현입니다"* 라고 말했는데 #66 이
2026-08-05 에 닫혔다. 게다가 그 갈래는 **도달 불가**다(호출자 둘 다 `isContainer` 확인 후 부른다).
가드는 남기고 문장을 사실로 고쳤다.

> [!note] 실브라우저 검증에서 배운 것 — 배너를 `innerText` 로 찾으면 놓친다
> `announce` 배너는 7초 뒤 사라진다. 거부 경로를 확인하며 두 번 "배너가 안 뜬다" 고 오판했다가
> `MutationObserver` 로 잡아서 정상 동작을 확인했다(`id 는 소문자 kebab 이어야 합니다 — … (받은 값:
> BAD_ID)`). 사라지는 UI 는 **사라진 뒤에 찾으면 없다** — 관찰을 먼저 걸고 행동해야 한다.

## 2026-08-11 — #83 `view.focus` 를 정본으로 (강조가 무동작이던 것)

**테스트 +12 (총 1588)** · mutant 6종 전부 검출 · studio 로직 무변경.

실측: 픽스처의 `bedrock-view` 를 켜면 highlighted **0개**(dimmed 는 9개로 정상). `compile.ts` 가
`viewDef?.highlight === true` 만 봤고 픽스처는 `focus: highlight` 를 썼다. JSON Schema 가 두 이름을
다 허용해서 **진단조차 없었다** — 출하 문서가 약속한 기능이 조용히 아무 일도 안 했다.

> [!warning] 이것은 "스펙 vs 구현" 이 아니라 **스펙 두 곳이 서로 반대** 였다
> 사용자에게 (a)(`focus` 정본)를 권할 때 근거로 *"스펙이 먼저 정한 이름"* 을 댔는데, 규범 R-표의
> **R19 가 반대로 결정해 뒀다** — "doc 뷰의 강조 플래그 = `highlight`", 세션 N-hop 포커스와 글자를
> 가르려는 의도였다. 착수 전 확인이 내 추천의 근거를 반박한 셈이다. 사용자에게 그 사실을 보고하고
> 결정대로 (a) 로 갔다.
>
> R19 의 **이름 조항만** 번복하고 그 자리에 근거를 적었다. 실질 규칙(세션 N-hop 을 doc 에 저장하지
> 않는다)은 그대로다 — `focus` 는 `match`(R18)가 고른 집합의 렌더 방식일 뿐이라 두 개념이 안 섞인다.

**하위호환**: `focus === "highlight" || highlight === true`. 둘이 반대를 말하면 강조가 이긴다 —
디프리케이션 사이클(§8.4)은 읽기 동작을 줄이지 않는다는 계약이다. 진단이 **누가 이겼는지 말한다**
(두 필드가 다를 때 침묵하면 사용자가 무엇을 보고 있는지 모른다).

**진단 카탈로그 드리프트 하나를 함께 고쳤다.** W305 는 카탈로그에 "deprecated 필드 사용" 으로 적혀
있으면서 한 번도 쓰이지 않았고, 코드는 그 번호를 `view match` 글롭 0건에 빌려 쓰고 있었다(그 용도는
카탈로그에 없었다). W305 를 문서된 뜻으로 되돌리고 글롭을 **W310** 으로 옮겼다. `schema.ts` 가 SoT
이므로 거기 고치고 `tooling/gen-schema.mjs` 로 루트 파생물을 재생성했다 — 드리프트 가드 테스트가
루트만 고친 첫 시도를 정확히 잡아냈다.

회귀 가드를 **픽스처로** 잠갔다(`tests/pipeline.test.ts`): 이 결함은 합성 문서로는 안 보이고 실제
문서에서만 보였다. 유닛 테스트만 두면 같은 일이 또 생긴다.

## 2026-08-11 — 스마트 가이드 (§4.1 드래그): 정렬선 · 등간격 · 스냅

**테스트 +29 (총 1617)** · mutant 9종 전부 검출(2종은 죽은 코드로 판명돼 삭제) · core·io 무변경.

사용자 요청에서 시작했다. #81 이 좌표 소유권을 draw.io 와 같게 만든 뒤 남아 있던 절반 — 드래그 중에
"지금 무엇과 맞고 있는지" 를 알려 주는 것이 없었다(실측: 관련 코드 0 파일).

**설계 결정 넷**:
1. **가이드는 스냅한다.** 스펙은 "정렬선"·"감지" 만 적었지만 선만 그리면 손으로 픽셀을 맞추는 문제가
   그대로 남는다. draw.io·Figma 둘 다 스냅하고 사용자가 요청한 기준도 그 둘이었다.
2. **드래그 프레임과 커밋이 같은 함수를 통과한다**(`guidesFor`). 프레임에서만 스냅하면 화면에 붙은
   자리와 파일에 적히는 자리가 갈린다. 순수·결정론이라 두 번 불러도 같은 답이고 테스트가 그것을 잠근다.
3. **threshold 는 화면 px**(`6 / zoom`). flow 로 고정하면 줌 37%(픽스처 기본 fit)에서 화면 2.2px 가
   되어 사람 손으로 못 맞춘다 — 스펙의 "6px" 을 화면 기준으로 읽는 근거다.
4. **정렬이 등간격을 이긴다.** 같은 축에서 둘이 다른 델타를 요구할 때 더하면 어느 쪽도 안 맞는다.

> [!warning] 자체 리뷰가 커밋 전에 실물 결함을 잡았다 — **재부모화 중 스냅**
> 초안은 항상 스냅했다. 그러면 옛 부모의 형제로 그린 선이 거짓 안내이고, 더 나쁘게는 스냅이 center 를
> threshold 만큼 밀어 **드롭 대상 자체를 바꿀 수** 있다(6px 이지만 경계에서는 결과가 갈린다).
> 순서를 뒤집었다: 드롭 대상을 **스냅 전** 좌표로 먼저 정하고 "머무는 경우" 에만 스냅한다. auto
> 부모도 끈다 — 좌표를 무시하므로(W303) 가이드가 거짓 약속이 된다.

> [!note] mutant 스윕이 죽은 가드 **둘**을 찾았다
> `gap <= 0`·`band.length < 2` 가 어떤 테스트에도 안 걸렸다. 등간격 계산은 정렬 스냅이 실패한 뒤에만
> 불리고 = 두 간격이 모두 threshold 초과 = `gap > 0` 이 보장된다. 둘 다 도달 불가라 지웠다(#84 의 빈
> 문자열 가드와 같은 판정). 살아남은 셋은 테스트를 더해 검출로 돌렸다 — 동거리 타이(뒤가 이기면 손떨림에
> 화면이 튄다) · 정렬+등간격 합산 · 등간격의 반쪽 픽셀 반올림.

**실측**(픽스처 `svcs` 밴드에 실제 좌표 투입): `wiki`(x 648, y 1246, 형제 288·468·828)를 3px·4px
어긋난 자리에서 끌면 원좌표로 정확히 복귀 · y축 정렬선 3개(같은 높이라 좌·중·우 동시) · **x축 등간격
라벨 `20`** = 서비스 카드의 실제 간격.

**미구현으로 남긴 것**: 그리드 스냅 8px(전역 스냅 설정·상태바 토글 부재 — §1.2 설정 기어가 선행) ·
리사이즈 중 동일 W/H 가이드(치수 비교라 다른 계산).

> [!warning] **환경 제약으로 시각 검증을 못 했다**
> 빨간 선의 렌더와 포인터 드래그 중 스냅 추종은 확인하지 못했다. 인앱 프리뷰가 히든 탭이라
> (`document.hidden === true`) rAF 가 멈춰 드래그 프레임(`requestAnimationFrame` 안)이 아예 안 돌고,
> `window.requestAnimationFrame` 을 동기 실행으로 갈아 끼워도 RF 의 `fitView` 는 자기 측정 사이클을
> 기다려 움직이지 않았다. **스크린샷도 갱신되지 않는다** — 리페인트가 없어 세션 첫 프레임이 계속
> 돌아온다(이번에 그것을 확인했다. 캡처를 근거로 쓰기 전에 반드시 다른 신호로 교차 확인해야 한다).
> 대신 앱이 콘솔 오류 0으로 뜨고 노드 18개가 렌더되는 것, 그리고 순수 계층을 **실제 픽스처 좌표**로
> 태운 결과를 근거로 삼았다.

## 2026-08-11 — `Alt` 드래그 충돌 정리: R25 재배정 집행

**테스트 조정 2건(총 1617 유지)** · mutant 2종 전부 검출 · core·io 무변경.

드래그 중 `Alt` 가 스냅 해제(§4.1)와 부모 고정(구현)을 겸했고, R25 는 그 키를 복제에 예약해 뒀다.

> [!warning] 사용자에게 "결정이 필요하다" 고 보고했는데 **틀렸다 — 규범에 이미 답이 있었다**
> R25 의 제목이 "Alt 키 재배정" 이고 본문이 셋을 갈라 놨다: `Alt+드래그 = 복제` ·
> `Ctrl(드래그 중) = 스냅 해제` · reparent 억제는 모디파이어 없이. 충돌이 아니라 §4.1 과 구현이
> 각자 R25 를 어긴 **드리프트**였다. 사용자가 "제안해 달라" 고 했을 때 R25 전문을 읽고서야 발견했고
> 그 사실부터 정정해 보고했다.
>
> **이 세션에서 세 번째다** — #83(R19 가 이미 이름을 정해 뒀다) · #84(§10.2 가 이미 파서 질의를
> 적어 뒀다) · 여기. 셋 다 "규범을 새로 만들자" 로 시작했다가 "규범이 이미 있고 구현이 어겼다" 로
> 끝났다. **착수 전에 규범 문서를 끝까지 읽는 것**이 이 리포에서 가장 값싼 검증이다.

집행하며 R25 의 두 조항을 다듬었다. **`Ctrl` → `Mod`**(macOS 에서 `Ctrl`+클릭은 우클릭이라 드래그
시작이 컨텍스트 메뉴로 샌다 — 확인: 드래그 중 `Mod` 는 비어 있다. RF 의 `selectionKeyCode`·
`multiSelectionKeyCode` 가 `null`, `zoomActivationKeyCode` 미설정, 캔버스 선택도 `Mod` 를 안 본다).
**부모 고정을 같은 키에 합쳤다** — R25 의 "하이라이트 + Esc" 로는 *다른 컨테이너 위를 지나되 부모는
유지* 를 표현할 수 없고, 둘 다 "자동 보정 끄기" 라 한 키가 외울 규칙을 줄인다.

`Alt+클릭`(딥 셀렉트)·`Alt+더블클릭`(collapse)은 제스처가 달라 그대로다 — 충돌은 드래그 한 자리뿐.

**정책 이름에서 키를 뺐다**: `altKey` → `lockParent`(`dropTargetAt`) · `noAssist`(가이드). 키가 한 번
옮겨 갔다는 것은 또 옮겨 갈 수 있다는 뜻이라, 정책이 키 이름을 들고 있으면 다음에도 같이 흔들린다.
키 판정은 `Canvas` 의 `noAssistFrom` 한 곳뿐이다. 실측: `Alt`만 → `false`, `Cmd`/`Ctrl` → `true`.

## 2026-08-12 — 복제(`Mod+D` · `Alt+드래그`) + 키보드 미세 이동 (§4.4)

**테스트 +39 (총 1656)** · mutant 13종 중 12종 검출 · core·io 무변경.

`Alt` 재배정(R25)으로 비워 둔 자리를 채웠다. 예약만 남으면 재배정을 절반만 한 셈이다.

**착수 전 확인이 두 가지를 알려 줬다.** ① core 에 복제 op 이 **없다** — 기존 op 으로 합성한다(#59
그룹이 같은 길을 갔다). ② `ResolvedNode.def` 가 **원본 `NodeDef` 를 그대로** 들고 있어 doc 트리를
걸을 필요가 없다(실측으로 기본값이 안 섞인 것을 확인: `nginx` 에 `variant` 없음, `blog` 에
`label` 없음). `def.children` 이 원본 서브트리라 깊은 복사 한 번으로 자손까지 온다.

> [!warning] **테스트가 실물 버그를 잡았다 — 물려온 좌표**
> `def` 를 그대로 복사하니 free 부모의 `position` 이 사본에 따라왔고, auto 부모로 복제하면 그것이
> 죽은 필드(W303)가 된다. "이 갈래가 좌표를 *더하지* 않는다" 만으로는 부족했다 — **물려온 것을
> 지워야** 했다. `size` 는 지우지 않는다(row/column 도 자식 크기를 존중한다 — W303 은 좌표만이다).

> [!warning] **자체 리뷰가 실물 결함 셋을 더 잡았다** — 셋 다 커밋 전이다
> 1. **bake 레벨이 늘 루트였다.** 사본 id 로 `levelOf` 를 불렀는데 그 노드는 아직 문서에 없어
>    `undefined ?? null` 이 됐다. 플래너가 `level`(원본의 부모)을 들고 오게 바꾸고 회귀 가드를 뒀다.
> 2. **배너 하나가 조용히 사라졌다.** `announce` 는 슬롯이 하나인데 두 번 불렀다 — 뒤가 앞을
>    덮는다. `bakeAnnouncer(bake, level, extra)` 로 한 줄에 합쳤다. 실브라우저에서 두 문장이 함께
>    나오는 것을 확인했다.
> 3. **편집 중 `Mod+D` 가 문서 구조를 바꿨다.** 같은 핸들러가 `g` 를 편집기에 양보하는 이유가
>    *"타이핑 중에 문서 구조가 바뀌면 안 된다"* 인데 `d` 는 그러지 않았다. 양보하면(=조기 반환)
>    브라우저 북마크 대화상자가 열린다(`Mod+S` 의 선례가 이 파일에 있다) — **막기만 하고 아무 일도
>    하지 않는** 쪽을 택했다.

**미세 이동**: §4.4 의 스펙 문장이 초안 자기수정을 담고 있어(*"...아니, 단순화"*) 뒤쪽을 확정
독법으로 읽었다. 부모의 layout 모드가 갈래를 결정한다 — free 는 좌표(+bake, #81 계약), auto 는
**순서**(bake 없음 — 붙이면 순서 변경 하나가 좌표 N개를 남긴다). `grid` 는 스펙이 안 적었지만 같은
이유로 auto 다: ←/→ = ∓1, ↑/↓ = ∓`cols`(한 줄 위아래가 시각과 맞는다).

> [!note] `describeNudge` 가 사유를 **추측**하고 있었다
> "교차축이거나 목록 끝" 으로 뭉쳐 말했는데 다중 선택으로 막힌 경우에도 그 문장이 나갔다(테스트가
> 잡았다). 계획이 사유를 들고 오게 고쳤다(`NudgeBlock` 5종) — `planDeletion`·`planRename`·
> `planReparent` 가 이미 그렇게 한다.

**`Alt+드래그` 는 드롭 시점에 갈린다** — 원본을 제자리로 돌리고 드롭 지점에 사본을 만든다. 참조
도구들은 드래그 **중에** 사본이 커서를 따라오는데, 그 배선은 RF 가 잡은 드래그 대상을 새 노드로
갈아 끼워야 하고 이 환경에서 시각 검증이 불가능하다 — 눈으로 못 본 채 넣지 않았다. 끝 상태는 같다.

**mutant 하나는 근거를 적고 남겼다**: `cloneDef` 의 `taken.add(id)`. 현재 호출 패턴에서는 관측되지
않지만(문서 전체 id 로 씨딩하므로 서로 다른 base 의 접미사가 겹칠 수 없다), 옳은 이유가 국소 논리가
아니라 *호출자가 넓게 씨딩한다* 는 전제에 걸려 있어 씨딩을 좁히면 즉시 깨진다. #84 의 빈 문자열
가드나 스마트 가이드의 두 가드와 **범주가 다르다** — 그것들은 국소 논리만으로 도달 불가였다.

> [!tip] 실브라우저 검증에서 배운 것 둘
> 1. **스크린샷이 갱신되지 않는다**(히든 탭 = 리페인트 없음). 이번에 캡처 좌표로 클릭하려다 DOM
>    rect 와 어긋나는 것을 확인했다. `getBoundingClientRect` + `elementFromPoint` 로 좌표를 잡고
>    **합성 PointerEvent** 를 보내는 쪽이 확실하다(`el.click()` 만으로는 RF 선택이 안 된다 —
>    `clientX/clientY` 가 필요하다).
> 2. **자동화 도구가 화살표를 `key: ""` 로 보낸다.** 숫자는 `code: ""` 였고 화살표는 `key` 까지
>    비어 온다. 핸들러가 읽는 것은 `key`/`code`/`shiftKey` 뿐이므로 `KeyboardEvent` 를 직접
>    만들어 보내는 것이 충실한 검증이다.
>
> 그리고 §3.1 클릭 규칙이 검증을 한 번 헷갈리게 했다 — 중첩 노드를 클릭하면 **최상위 조상**이
> 잡힌다(#61). `blog` 을 고르려면 `Alt+클릭`(딥 셀렉트)이 필요했다. 규칙이 정상 동작한 것이다.

**실측**(픽스처, 줌 62%, flow 좌표):

```
user      Shift+→  x 40 → 50   ·  →  50 → 51
blog  →        wiki 와 자리 교환 (468 ↔ 648)
blog  ↑        무동작 + 교차축 사유 배너
blog  Mod+D    blog-2 · 선택이 사본으로 · 스키마 통과 · 18→19
Mod+Z ×12          18노드 · user_x 40 · 순서 원복 · "저장됨" · 제목의 ● 사라짐
```

## 2026-08-12 — 백로그 정합성 부스러기 4건

원장이 오래되면 "뭐가 남았나" 를 그 문서에서 읽을 수 없게 된다. 넷을 고쳤다:

1. **#81 헤딩이 "(진행 중)"** 이었다 — 본문은 `완료 ✅ 2026-08-06` 이고 상단 요약도 "닫혔다" 인데
   헤딩에 취소선이 없어 열린 항목으로 읽혔다.
2. **#73 표 행이 "착수 가능"** 이었다 — 본문 헤딩은 `✅ 2026-08-06`.
3. **"큰 미구현" 목록**에 이미 닫힌 **다중 선택**(2026-08-02)과 **스마트 가이드**(2026-08-11)가
   남아 있었다. 걷어내고 실제로 남은 것으로 갱신했다(설정 기어·빈 상태 온보딩을 추가).
4. **`#26` 이 고아 참조였다** — 이 문서 세 곳(`:205`·`:297`·`:737`)이 그 번호를 근거와 함께
   가리키는데 백로그에 항목이 없었다. 항목으로 세우고 근거를 모았다(선행조건 #36 은 닫혔고,
   미니맵 접힘이 같은 부류의 첫 사례다 — 기준이 창 폭이 아니라 **pane 폭**이라는 교훈까지).
   남은 결정은 "자동으로 접은 패널을 넓어질 때 되돌릴지" 다(`panels.ts:19` 가 적어 둔 질문).

## 2026-08-13 — 디자인 토큰 + 다크 테마

**테스트 +21 (총 1677)** · 하드코딩 색 **176 → 0**(가드 테스트가 강제).

사용자가 "디자인 시스템을 지금 쓰고 있나, 만드는 게 좋으면 같이 하자" 고 물었다. 착수 전 실측이
질문 자체를 바꿨다 — **반쪽은 이미 있었다**.

| 층 | 정본 | 사용자가 바꿀 수 있나 | 상태 |
|---|---|:---:|---|
| 문서 테마 | `DEFAULT_THEME`·`BUILTIN_VARIANTS` | ✅ YAML `theme:` | **있었다** |
| 앱 크롬 | 없음 → `tokens.ts` | ❌ | 하드코딩 176개(26값) |

경계에서 값이 어긋났고 **사용자에게 보였다**: 강조 링이 캔버스와 export 에서 색·모양이 달랐고
(#83 의 다음 단계 — 두 렌더러가 "강조" 에 합의하지 않았다), 스펙이 고른 서체는 한 번도 렌더된 적이
없었다(`index.html` 에 폰트 로드 0건 → 조용히 폴백, 그 사이 export 는 Segoe UI).

> [!warning] **첫 마이그레이션이 틀렸다** — 리터럴 직접 import
> 176곳을 `ACCENT.base` 리터럴로 옮긴 뒤 다크를 붙이는 순간 값이 컴포넌트에 **굳어** 테마를 못
> 바꾸는 것을 발견했다. 구조를 바로잡았다: 리터럴 램프는 export·변수 생성용, **DOM 은 `var()`**.
> 교훈은 일반적이다 — 테마가 있을 수 있는 값은 **참조**로 내보내야 한다.

> [!warning] 웹폰트를 싣지 않기로 했다 — 전제가 반박됐다
> Google Fonts 링크를 넣었다가 04-architecture:523 의 *"내부망 폴더 복사 배포"* 를 발견했다(리포에
> 외부 URL 0건). CDN 은 그 환경에서 조용히 실패해 고치려던 문제를 재발시킨다.

**우연한 편차 12건 + 그림자 8값**을 역할 이름으로 접었다(강조 배경 2 · 주의 램프 3 · 주의 글자 2 ·
중간 글자 2 · 초록 2 · 위험 글자 2 · 그림자 8값 → `elevation` 3위계).

> [!tip] **대비는 재야 안다** — 테스트가 두 곳을 잡았다
> 라이트 `ink.faint` 가 흰 패널 대비 2.56(UI 하한 3.0 미달). 그리고 `ink.muted` 는 흰 패널 4.76 으로
> 통과하는데 **약간 회색인 캔버스에서 4.478** 로 간신히 미달 — 이건 테스트를 쓰고 나서야 드러났다.
> **표면이 둘이면 둘 다에서 통과해야 한다.** 값을 한 단씩 내리며 위계(`body` > `muted` > `faint`)를
> 지켰고 하한을 테스트로 잠갔다.

**다크는 반전이 아니다**: 순수 검정을 피했고(카드가 떠 보여야 한다) 글자 최상단을 흰색보다 낮췄고
강조를 한 단 밝게 올렸고(어두운 배경에서 blue-600 은 가라앉는다) 상태 램프의 `bg`/`text` 를 뒤집었고
그림자를 세게 했다. **다이어그램 내용은 앱 테마를 안 따른다** — export 산출물이라 배경은 문서가
정한다. 다크에서 "어두운 작업대 위의 밝은 산출물" 로 읽히고 그것이 제품 주제와 맞는다.

RF 자체 크롬(미니맵·컨트롤)은 우리 토큰이 못 닿는다 — 그쪽은 내부 `--xy-*` 변수를 쓴다. RF v12 의
`colorMode` 를 넘겨 라이브러리 자체 기제로 처리했다(실측: 없으면 다크에서 흰 블록으로 남는다).

**가드 테스트 21개**로 재발을 막는다 — 램프 키 집합 동일 · 다크가 복사 아님 · 변수 이름 규칙 ·
하드코딩 hex/rgba 0건 · FOUC 폴백 일치 · 대비 하한. 이 리포가 값 이중화로 반복해서 데인 자리라
(#83 · #84 · 진단 카탈로그 · Alt 재배정) `schema.sync.test.ts` 와 같은 장치를 붙였다.

**남은 것**: `DEFAULT_THEME.selectionColor` 는 **이름이 틀렸다** — export 가 그 값을 쓰는 자리는
선택이 아니라 강조 링이다(선택은 세션 상태라 export 에 안 나온다). 문서 필드라 고치려면 W305
디프리케이션 사이클이 필요하다(#83 과 같은 절차) — 이번에는 값만 맞추고 이름은 백로그로 넘겼다.

## 2026-11-30 (7) — #67 io 소스 레벨 `node.wrap` / `node.unwrap` + 그룹 묶기 전환

**테스트 +23 (총 1823)** · 미커밋. 상세 기록은 [[backlog-done]] 의 #67.

io 가 두 op 를 원문 이전으로 적용한다. 묶인 항목 위의 주석은 그 항목을 따라 그룹 안으로 가고, 연속 선택은 undo 가
원래 바이트로 돌아온다. 항목 경계는 `range[2]` 대신 줄 단위로 가르며(`itemChunk`), 같은 과잉 때문에 다음 형제의
설명 주석을 지우던 기존 `node.remove` 도 함께 고쳤다. flow 표기 등 원문 이전이 안 되는 경우는 기존 op 합성으로
떨어진다. 스튜디오의 그룹 묶기는 `node.wrap` 하나가 됐고 `gid-tmp` 플레이스홀더가 사라졌다.

## 2026-11-30 (6) — #68 core `node.wrap` 역연산이 형제 순서를 지킨다

**테스트 +6 (총 1800)** · 미커밋. 상세 기록은 [[backlog-done]] 의 #68.

역연산이 `node.unwrap` 뒤에 원래 형제 순서를 되돌리는 `node.move` 열을 붙인다(감싼 노드를 원래 인덱스 내림차순으로).
비연속 형제(`[p,q,r,s]` 에서 p·r)와 문서 순서와 다른 ids 가 이제 정확히 돌아오고, 중복 id 는 거부한다.

## 2026-11-30 (5) — #87 소스 패널 폭 드래그 (§1.1)

**테스트 +7 (총 1794)** · 미커밋. 상세 기록은 [[backlog-done]] 의 #87.

소스 패널 왼쪽 분리선을 끌어 폭을 캔버스 셀의 28~60% 사이에서 바꾸고, 놓을 때 localStorage 에 비율로 남긴다.
더블클릭은 40% 복원, 포커스 상태의 ←/→ 는 2% 이동이다. 좁은 창에서는 소스 패널이 줄어들고 캔버스가 최소 192px 를
지킨다(기본 40% 레이아웃은 그대로다). 상태는 `panels.ts` 의 `getSourceFraction`/`setSourceFraction`, 계산은 같은
파일의 순수 함수 둘이다.

## 2026-11-30 (4) — #86 리사이즈 중 같은 폭·높이 스냅 (§3.2)

**테스트 +11 (총 1787)** · 미커밋. 상세 기록은 [[backlog-done]] 의 #86.

리사이즈하는 노드의 폭이나 높이가 형제와 화면 6px 안에 들어오면 그 값에 붙고, 같은 크기가 된 사각형마다
치수선과 값 라벨(`W 160`)을 그린다. 순수 함수 `planResizeGuides` 가 크기가 바뀐 축만 보고, 왼쪽·위 핸들이면
반대 변을 고정하며, 최소 크기 아래 값에는 붙지 않는다. 프레임이 스냅한 rect 를 그대로 커밋하고, `Mod` 홀드는
스냅을 끈다. 커밋의 원점 비교와 취소 복원은 리사이즈 시작 rect 기준으로 바꿨다.

## 2026-11-30 (3) — #70 이동은 앵커를 들고 간다

**테스트 +5 (총 1776)** · 미커밋. 상세 기록은 [[backlog-done]] 의 #70.

원문 이동이 제거 가드를 그대로 타서, 앵커 정의 노드를 다른 컨테이너로 옮기기만 해도 "지우면 별칭이 해소되지
않는다" 로 거부됐다. 이동은 앵커 토큰도 옮기므로 그 판정은 거짓이다. 이제 원문 이동은 제거 가드를 건너뛰고,
옮긴 뒤 별칭이 정의보다 앞에 놓였는지만 본다(`assertAliasesAfterAnchors`). 예전에 `UNREADABLE` 만 나오던
경우가 이 판정에 걸려 원인을 말한다. 재직렬화로 가는 이동은 앵커를 잃으므로 가드를 유지하고 "이동" 이라고 말한다.

## 2026-11-30 (2) — #57 별칭 항목 노드를 source map 에 (§2.2)

**테스트 +5 (총 1771)** · 미커밋. 상세 기록은 [[backlog-done]] 의 #57.

01-schema §7.3 이 권하는 `x-anchors` 관례(`nodes: [*tpl]`)로 적은 노드가 source map 에 없어 선택 동기화가
양방향으로 죽어 있었다. `buildSourceMap` 이 별칭을 resolve 해 읽고 span 은 별칭 자리를 준다. 별칭 안의
자손도 같은 자리를 받는다. 실브라우저에서 캔버스 → 소스(`  - *tpl` 줄 하이라이트)와 소스 → 캔버스(그 줄의
캐럿 → `tpl` 선택)를 둘 다 확인했다.

> [!warning] source map 의 키 집합이 "쓸 수 있는 노드" 로도 쓰이고 있었다
> 스토어의 `writableNodes` 가 `buildSourceMap(...).nodes.keys()` 라서, 별칭 노드를 맵에 넣는 것만으로 bake 가
> 그 노드에 좌표를 쓰게 되고 #81 이 막은 제스처 전체 취소가 되살아난다. `SourceMap.aliasedNodes` 로 따로
> 표시하고 `writableNodes` 는 그것을 뺀다. 한 자료구조를 "찾을 수 있다" 와 "고칠 수 있다" 두 뜻으로 쓰면,
> 한쪽을 넓히는 순간 다른 쪽이 조용히 넓어진다.

## 2026-11-30 — #85 엣지 tag·label 편집 + 방향 반전 (§8.2)

**테스트 +27 (총 1766)** · 미커밋. 상세 기록은 [[backlog-done]] 의 #85.

**tag·label 은 UI 만 필요했다.** io `setEdgeField` 가 두 필드를 이미 제자리 교체로 처리하고 있었다(실측).
`EdgeInspector` 에 label 입력과 태그 칩을 붙이고, 태그 칩은 노드 `메타` 섹션과 공용(`TagEditor.tsx`)으로
뽑았다. 병합 엣지는 노드 다중 선택과 같은 규칙(태그 두 톤, label `혼합`)으로 대상마다 판정한다.

**방향 반전은 새 op `edge.reverse` 다**(core `applyOne` + io `reverseEdge`). from/to·fromSide/toSide 를
존재 여부까지 맞바꾸고 waypoints 를 뒤집는다. io 는 표기를 바꾸지 않는다: 문자열 엣지는
`reverseEdgeString`(core)이 `:` 컬럼을 지킨 채 두 id 를 바꾸고, 객체 엣지는 값의 원문 조각을 맞바꾼다.
앵커·별칭이 걸린 항목은 거부한다. 픽스처 엣지 14개 전부가 반전 → core 일치 → 재반전 → 원래 바이트를
통과한다(`reverse.test.ts`).

> [!note] 반전은 파생 id 를 바꾼다 — 서수와 선택 두 군데서 드러난다
> 평행 엣지를 앞에서부터 반전하면 첫 op 뒤에 둘째의 서수가 당겨져 둘째 op 이 "엣지 없음" 이 된다.
> `planEdgeReverse` 가 op 를 문서 뒤쪽부터 내고, 반전 뒤 선택할 id 를 함께 계산한다. 버튼은
> [[editQueue]] 에 세우고 대상을 실행 시점의 선택에서 읽으므로, 연타한 두 번째는 원래 방향으로 되돌린다
> (실브라우저: 두 번 클릭 → `user->vpn~0`, 탭 제목의 `●` 도 사라짐).

## 2026-09-30 — 복제·미세 이동 배선 복구 + 연타 결함

**테스트 +16 (총 1737)** · 사용자 질문("일부 기능이 사라진 건가?")에서 시작.

**유실 경위.** 2026-09-02 에 복제(`Mod+D`·`Alt+드래그`)와 미세 이동(화살표)의 App.tsx·Canvas.tsx
배선을 쓴 뒤, 같은 세션에서 디자인 토큰 마이그레이션을 처음부터 다시 하려고
`git checkout -- apps/studio/src` 를 실행했다. 커밋 전이던 배선 편집 9건이 함께 되돌려졌고, 정책
모듈(추적 안 된 새 파일)과 문서(디렉터리 밖)는 살아남았다. 그래서 문서는 "구현됨", 테스트는 1721개
통과, 앱은 세 동작 모두 무반응인 상태가 4주간 이어졌다. 세션 기록(jsonl)에서 편집 원문을 꺼내
최종형을 현재 코드에 다시 적용했다 — 기준점 13곳이 모두 그대로 남아 있어 재설계가 필요 없었다.

> [!warning] "테스트 전부 통과" 가 기능의 존재를 보장하지 않았다
> 정책을 순수 함수로 분리하는 이 리포의 구조(DOM 테스트 환경 없음)에서는, 정책 모듈의 테스트가
> **배선의 부재를 볼 수 없다**. 호출부가 통째로 사라져도 1721개가 초록이었다. 배선이 있는지는
> 실브라우저 검증만 말해 준다 — 문서가 "구현됨" 이라고 할 때 그것이 어느 검증에 근거하는지 봐야 한다.

**복구 검증에서 드러난 결함 — 원래 배선에도 있었다.** 계획이 읽는 model·scene 은 `dispatch` 뒤
비동기 `recompute` 가 끝나야 갱신되는데 연타는 그 전에 계획한다. 화살표 3번이 1px 이 됐고,
`Mod+D` 2번은 같은 사본 id 를 두 번 써서 **문서를 E202(id 중복)로 깨뜨렸다**. 원래 검증이 한 번씩
눌러 봐서 드러나지 않았다. `editQueue.ts`(작업 직렬화 + 미세 이동 합치기)와 `planNudge` 의 `times`
로 고쳤다. 선택을 바꾸는 복제는 `selectionRef.current` 도 즉시 맞춘다 — ref 는 렌더에서 갱신되고
줄의 다음 작업은 렌더보다 먼저 돌 수 있어서, 늦으면 연타한 `Mod+D` 가 원본을 다시 복제한다.

> [!note] mutant 6종 전부 검출
> 줄 제거 · 합치기 제거 · 시작한 작업에 더하기 · 대상 참조 비교 · `times` 무시 · grid 걸음을 끝에서
> 자르기. 핵심 회귀는 가짜 스토어로 고정했다 — 계획은 공개 상태를 읽고 적용은 한 틱 뒤에 반영하는
> 모양이 실제 `dispatch`/`recompute` 와 같아서, "줄 없이 연타하면 3번이 1번" 을 결함 그대로 재현한다.

**같은 부류를 명령형 편집 전반에서 없앴다**(같은 날, 테스트 +2 · 총 1739). 같은 태스크 안의 두 번 입력으로
실측하니 `Mod+G`·팔레트 두 번이 **E202 로 문서를 깨뜨렸고**, `Delete`·`Mod+Shift+G` 두 번은 E999, 정렬 두
번은 빈 undo 엔트리를 남겼다. 키보드와 버튼이 같은 콜백을 쓰므로 콜백 열 개(삭제·그룹·그룹 해제·정렬·간격·
배치 변환·엣지 kind·좌표 고정 해제·뷰 삭제·팔레트 생성)를 줄에 세웠다.

> [!warning] 줄에 세우기만 하면 모자랐다 — 대상을 실행 시점에 다시 봐야 한다
> 두 번째 `Delete` 는 누를 때 잡은 대상(이미 지운 노드)을 들고 있어서, 줄 뒤에서 새 상태로 계획해도 같은
> E999 가 난다. 직렬화는 **계획 시점**만 옮긴다 — 계획의 **입력**(누를 때 잡은 인자)까지 새로 해 주지는
> 않는다. 규칙을 "연타의 두 번째는 간격을 두고 누른 두 번째와 똑같이 동작한다" 로 세우자 명령마다 할 일이
> 정해졌다: 삭제는 사라진 대상을 빼고, 그룹은 누른 뒤 열린 이름 편집에 양보하고, 팔레트는 새 id 로 하나
> 더 만든다. 각 결과가 간격을 두고 눌렀을 때와 같은지를 실브라우저로 대조했다.

스토어 수준의 직렬화(`dispatchPlanned(state => ops)`)도 검토했지만 기각했다. 편집 뒤의 UI 효과(선택 이동·
배너·이름 편집 진입)가 다음 계획보다 먼저 끝나야 하는데, 스토어가 줄을 쥐면 App 이 그 순서를 보장할 수 없다.

## 2026-09-29 — 장애물 회피 라우팅

**테스트 +21 (총 1721)** · 사용자 보고("선들이 컴포넌트를 가로지른다")에서 시작.

원인은 계약에 있었다 — `RouteInput` 이 출발·도착 사각형 둘만 받아서 라우터가 장애물을 알 방법
자체가 없었다. ELK 위임은 스파이크 셋으로 기각했고(fixed 는 라우팅 미계산 · INTERACTIVE 는
재배치 · INCLUDE_CHILDREN 은 스코프 실행과 비호환), `obstacles?` 옵션 필드(R9 비파괴) +
격자 A* 회피(`routing/avoid.ts`) + scene 의 수집(가시 rect − 양 끝·조상·자손)으로 구현했다.

아키텍처가 이 작업을 위해 준비돼 있었다는 것이 확인됐다: RouteFn 이 순수 함수 주입 계약이라
캔버스와 export 가 scene 이 확정한 svgPath 를 그대로 그리므로, 함수 하나를 바꾸자 양쪽이 함께
바뀌었고 D2(문자 단위 동일)는 구조적으로 유지됐다.

> [!warning] 최적화 분기가 공통 후처리를 우회했다
> "정면 정렬 → 곧은 직선" 분기가 회피 검사 앞에서 조기 반환해, 정렬된 두 노드 사이 직선이
> 장애물을 정통으로 관통했다(실측: internet→igw). 조기 반환을 후보로 바꿔 모든 경로가 검사를
> 거치게 했다. 공통 후처리(회피·로깅·정규화)가 있는 함수에 분기를 더할 때는 return 경로 전부가
> 그것을 지나는지 봐야 한다.

> [!note] mutant 스윕 — 테스트가 "삼킴" 을 잘못 만들어 이빨이 없었다
> 부풀림 반감 루프를 제거해도 테스트가 전부 통과했다. 파 보니 테스트 배치가 간격 10 — 진출량
> (12)보다 좁아서 진출점이 이웃 **원본** 안에 들어가는 병리 영역이었고, 거기서는 정상 코드도
> 그 이웃을 포기하므로 mutant 와 동작이 같았다. 간격 16(원본 밖·부풀림 안)으로 고치자 mutant 가
> 죽었다. 경계 상수가 얽힌 테스트는 **어느 영역을 찌르는지 산수부터 검산**해야 한다 — 시나리오
> 이름이 아니라 좌표가 계약이다.
>
> 격자점 차단 검사는 꺼도 통과했는데 이는 증명 가능한 정확성 중복(내부 점에 닿는 세그먼트는
> segClear 가 막는다)이라 성능 근거 주석을 달아 유지했다.

실측: AWS 개발환경 문서(39노드·17엣지) 관통 **25→0** · platform **8→0** · compile 평균
2.4ms(회피 포함). 곁작업으로 관통 측정기(SVG 파싱, 스크래치)와 ELK 스파이크 기록을 남겼다.

## 2026-09-17 — 컨테이너 모서리 · 배치 여백

**테스트 +7 (총 1661)** · 기존 31건 조정 · 사용자 보고에서 시작.

**모서리가 두 겹으로 보인 것**은 두 렌더러에 원인이 각각 있었다. 캔버스는 보더 프레임과 헤더가
형제인데 둘 다 **바깥쪽** 반지름을 써서 `strokeWidth` 만큼 곡률이 어긋났고, export 는
`<rect rx>` 가 네 모서리 전부에 걸려 헤더 아래쪽까지 둥글었다. 전자는 헤더를 테두리 안쪽으로
넣고 `radius − strokeWidth` 를 주었고, 후자는 위쪽 두 모서리만 둥근 경로로 바꿨다.

> [!warning] 그 수정이 **#40 의 회귀 가드를 무력화**할 뻔했다
> 밴드 높이 테스트가 `rect` 의 `height` 속성을 정규식으로 봤다. `path` 로 바꾸면 그 속성이 없어
> 테스트가 조용히 통과한다. **검증 수단이 사라지면 가드도 사라진다** — 성질(밴드 아래 끝이 layout
> 예약분과 같다)을 경로 좌표로 다시 적었다. 렌더 방식을 바꿀 때 그 요소를 보는 테스트가 무엇을
> 짚고 있었는지 먼저 확인해야 한다.

**답답함의 출처**는 실측이 짚었다 — 카드 160×84 에 컨테이너 안쪽 여백 16. 네 값을 비율을 유지한
채 함께 키웠다(`padding` 24 · `gap` 32 · `nodeSpacing` 64 · `layerSpacing` 104).

> [!warning] `padding` 은 좌표계 원점이라 **기존 문서의 렌더 위치가 바뀐다**
> `contentOffset` 이 자식 `position` 의 원점을 padding 으로 잡는다. 문서는 안 바뀌고(P6 유지)
> 상대 관계도 그대로지만, 좌표를 적어 둔 자식이 전부 8px 안쪽으로 간다. 의도한 변경이고 사용자가
> 요청한 방향이지만, 좌표계를 건드린 변경임을 기록해 둔다.

> [!note] 기본값 하나에 **31개 테스트가 울었다** — 신호의 질을 고쳤다
> 전부 기본값 위에서 좌표를 하드코딩한 것이었고 정책은 하나도 안 깨졌다(정확히 ±8 / ±48). 그
> 테스트들이 명시값을 쓰게 고치고(`layout(model, { padding: 16 })`), 기본값은 `defaults.test.ts`
> 한 곳이 고정하게 했다. 31개가 우는 것은 "뭐가 깨졌나" 를 묻게 하고 1개가 우는 것은 "의도한
> 변경인가" 를 묻게 한다 — 후자가 옳은 질문이다.
>
> 그 파일은 값뿐 아니라 위계(레이어 > 노드 > 자식 사이 > 여백)와 8의 배수도 잠근다. 비율이 곧
> 위계라, 하나만 키우면 묶음이 흩어져 보인다.

`/design` 캔버스로 전후 비교 시안을 함께 만들었다 — 모서리를 8배로 확대한 대조와 여백 비교.

## 검증 제약 (환경) — §7 프로토콜
- **라이브 스튜디오 렌더 확인 중 실제 버그 1건 발견·수정**: RF 어댑터 노드 컴포넌트(LeafNode/ContainerNode)에 `<Handle>` 앵커가 없어 **RF 가 엣지를 아예 마운트하지 않았다**(포그라운드에서도 안 됨). `packages/react/src/components/handles.tsx` 추가로 수정 + toReactFlow 가 RF 노드에 명시 치수(width/height/measured) 주입 + Canvas 가 `updateNodeInternals` 강제 호출(백그라운드 탭 대비 robustness). toReactFlow 회귀 가드 테스트 추가.
- **L3 라이브 RF 드래그 E2E = ENVIRONMENT-BLOCKED (근본 원인 확정)**: 인앱 프리뷰 창은 `document.hidden===true`(히든 탭)로 동작 → 브라우저가 **requestAnimationFrame 를 일시정지** → RF 의 측정/엣지-포지셔닝 파이프라인(RAF 구동)이 완료되지 않아 엣지 SVG 가 페인트되지 않음(노드 18개는 DOM 렌더됨). in-app 프리뷰·Claude-in-Chrome 둘 다 이 세션에서 포그라운드 렌더 불가라 시각 캡처는 미확보. **코드 결함 아님** — 엔진 파이프라인이 동일 픽스처로 14개 엣지 svgPath 를 헤드리스로 산출함을 실증(`tests/pipeline.test.ts`), 어댑터는 유닛테스트로 커버. 포그라운드 브라우저(사용자 일반 Chrome/Edge 창에서 localhost:5183)에서는 엣지까지 렌더됨.
- **§6-2 라이브 스크린샷 골든 → 결정적 SVG export 골든으로 대체**(더 강한 결정성). **§6-5 PNG → 브라우저/canvas 소관**(toPng 명시적 throw + 문서화). **standalone HTML 뷰어 팬/줌**은 RF 미사용(vanilla SVG)이라 실브라우저에서 정상.
- 후속(실 Chromium 확보 시): Playwright + OPFS fake 로 L3 12 시나리오(09 §4) 실행하면 GOAL 전체(L0~L5) 종료 가능. 하네스 계약은 `@archflow/io` MemoryFilePort 로 이미 주입 가능.

> [!warning] R38 발동: 전역 500노드 layered 는 300ms 지침 초과(p50 527ms). 완화안 = ELK 스코프 실행(R37) + Web Worker + last-good/스피너. 예산 재설정표는 [[spike-elk]] 참조.

## R1~R40 반영 체크리스트 (계약 실체화)
- R2 `version:1` — 스키마 required, 픽스처 준수
- R3 id `^[a-z][a-z0-9_-]{0,63}$` — constants.ID_RE·스키마·픽스처 일치
- R4 EdgeString 따옴표 필수 — 픽스처 전 엣지 인용, `#tag` 보존 검증
- R5 내장 `default` kind — constants.BUILTIN_KINDS
- R6 `sublabel`·`defaults.layout.direction` — types/스키마
- R7 아이콘 팩 키(`aws/rds`) + inline — 스키마 iconConfig, 픽스처 aliases
- R8 additionalProperties:false 전면 폐기 — 스키마 open, 미지 키는 의미검증(WP1)
- R10 content-box 자식 좌표 — types 주석
- R14 header.place `inside|outside`
- R18 View 스키마 = schema §5
- R19 highlight 플래그 / 세션 포커스 분리
- ~~R23 waypoints 예약(파싱·보존만)~~ → **번복: 라우팅 계산 + 편집 UI 구현** (2026-07-25, [[0002-waypoint-editing-in-v1]]). **W308 진단 + 씬의 무시 + 커밋의 엔드포인트 bake** (2026-08-05, #65)
- R26 EdgeId `{from}->{to}~{n}` — normalize.deriveEdgeId / **부착변 `fromSide`·`toSide` resolve→scene→router 배선 + 인스펙터** (2026-07-25)
- R27 IR 3단 ResolvedModel→LayoutResult→Scene — types
- R28 8+1 패키지 구조
- R33 Chromium 전용 / R39 폴링 700ms — io.watchFile

## 2026-12-06 — AI 피드백 루프 (`docs/specs/ai-feedback-loop.md`)

AI 가 자기 그림을 보고 고치는 루프를 세웠다. 이전에는 `validate` 가 문법만 봐서 라벨 넘침·관통·교차는 사람이 그림을 열어야 드러났다.

| 조각 | 위치 | 비고 |
|---|---|---|
| 라벨 글자 폭 어림·`NODE_PAD`·`ICON_SIZE` | `packages/core/src/text.ts` | export 에서 옮겨 왔다. 자동 폭·export·lint 가 같은 식을 쓴다 |
| 라벨 자동 폭 | `packages/core/src/resolve.ts` | `size` 없는 리프·문서 collapsed 카드만, 넓히기만, 8 배수, 상한 `AUTO_WIDTH_MAX = 320`. 세션에서만 접은 컨테이너의 카드는 기본 폭 그대로(layout 의 최소 폭 계산과 얽혀 있어 범위 밖) |
| 레이아웃 품질 진단 W401~W407 | `packages/scene/src/lint.ts` | Scene 에서 계산하는 순수 함수. 카탈로그는 `AGENTS.md` §6 |
| `archflow check` · `export --png` · `runCheck` | `packages/cli/src/{cli,check,paths,validate}.ts` | check = validate → 배치 → lint. 경로는 원문 배열 인덱스 |
| 헤드리스 PNG | `packages/cli/src/png.ts` | `@resvg/resvg-js`(cli 전용 의존성 — export·studio 번들에 넣지 않는다) |
| MCP 서버 | `packages/mcp` | `diagram_read`·`render`·`write`·`patch`. 좌표 가드 + 트랜잭션 + 디스크 경계 EOL 복원으로 #43 을 닫았다. `node.remove` 는 항상 cascade(#54) |
| 전역 명령 | `bin/archflow`, `bin/archflow-mcp` | `~/.local/bin/archflow` 링크 |
| 코퍼스 회귀 | `tooling/eval-corpus.mjs`, `evals/` | `npm run eval:corpus -- <dir…>`. 저장소 밖의 실제 다이어그램은 복사하지 않고 경로로 넘긴다 |

> [!note] 남은 한계
> W403(교차)의 hint 는 "순서를 바꾸라" 고 하지만 최상위 노드의 레이어는 선언 순서가 아니라 엣지가 정한다. 실제로 데모에서 DB 노드 위치를 옮겨도 교차가 그대로였다.

## 2026-12-09 — 들어오는 선 합치기 · 엣지 라벨 여백 · 접힌 카드 자식 수

| 조각 | 위치 | 비고 |
|---|---|---|
| 들어오는 선 합치기(fan-in) | `packages/scene/src/bundle.ts`, `edges.ts` | `defaults.edge.bundle`(기본 true) → `ResolvedModel.edgeBundle`. 같은 목적지·같은 스타일의 선을 출발 상자가 모인 쪽의 합류점으로 모아 줄기 하나로 들여보낸다. 갈래는 라우터로 다시 그리고 줄기 좌표를 공유하므로 Scene IR·렌더러는 그대로다. 관통·겹침·교차 증가가 생기면 그 선이나 묶음을 버린다 |
| 폴리라인 교차·겹침 | `packages/scene/src/geometry.ts` | `countCrossings`(lint W403 에서 옮김), `pathsOverlap`, `rectOutline` |
| 엣지 라벨 상자 | `packages/core/src/text.ts` `edgeLabelRect` | 좌우 여백 `EDGE_LABEL_PAD_X = 8`, 위아래 `EDGE_LABEL_PAD_Y = 3`. SVG·React(FloatingEdge `labelBgPadding`)·lint W404 가 같은 값을 쓴다 |
| 접힌 카드 `+N` | `SceneNode.childCount` | compile 이 문서 기준 직계 자식 수를 채운다. 렌더러가 Scene 에 있는 자식을 세던 방식은 문서에서 접은 컨테이너에서 `+0` 을 냈다 |

## 2026-12-16 — 회피 라우팅: 자기 상자 테두리에 붙거나 상자를 뚫는 선

회피 탐색은 양 끝 상자를 몰랐다. 진출점에서 상자 쪽으로 되돌아가는 이동이 공짜라 테두리를 따라 흐르거나 자기 상자를 뚫는 경로가 나왔고, 간격이 진출량(12px)보다 좁은 이웃은 탐색이 포기해 관통했다.

- `packages/routing/src/avoid.ts` `leavesCleanly` 가 이런 경로를 판정하고, `route.ts` `avoidRoute` 가 **그 경우에만** 양 끝 상자를 장애물로 넣어 다시 찾는다. auto 인 끝은 네 변을 모두 시험해 남의 상자를 뚫지 않는 것, 그다음 싼 것을 고른다. 사용자가 정한 변은 바꾸지 않는다.
- 멀쩡한 경로는 손대지 않는다. 라우터는 다른 선을 보지 못하므로, 모든 선에 변 시험을 적용하면 변 가운데로 몰려 겹침·교차가 늘었다(platform 겹침 1→4쌍, devops 교차 0→2).
- 합치기(`bundle.ts`)는 출발 변 후보를 모두 그려 보고, 뒤 순서가 꺾임을 둘 이상 줄일 때만 앞 순서 대신 쓴다.

> [!note] 남은 대가
> 관통이 겹침·교차로 바뀌는 일이 있다. 빽빽한 업무 문서 하나는 관통 7→0, 자기 상자 관통 2→0 대신 교차가 15→18, 다른 목적지로 가는 선끼리의 겹침이 6→9쌍이 됐다. 줄이려면 라우터가 다른 선을 알아야 한다(계약 변경).

## 2026-12-16 — 포트 점 드래그(#49) · 설정 기어(§1.2)

| 조각 | 위치 | 비고 |
|---|---|---|
| 포트 점에서 끌어 선 만들기 | `components/connectDrag.ts`, `Canvas.tsx` | 연결 도구(E)와 같은 `ConnectMode` 세션(`drag: true`). 테두리의 나머지는 리사이즈·컨테이너 이동이 그대로 쓴다 |
| 설정 스토어 · 기어 | `settings.ts`, `components/SettingsMenu.tsx` | localStorage `af.settings`. 스냅 켬 8px, 자동 저장·카메라 동기화 끔이 기본 |
| 그리드 스냅 | `components/smartGuides.ts` `snapToGrid` | 드래그·리사이즈·경유점. 정렬 가이드가 먼저, 격자가 나중 |
| 자동 저장 | `autoSave.ts`(언제), `editorStore.ts` `autoSave()`(무엇을) | 쓰기 직전에 디스크를 대조한다 |
| 저장 결함 넷 | `editorStore.ts`, `store/saveEcho.test.ts` | 감시 에코, 쓰는 동안의 편집, 겹친 저장, `좌표만 병합` 뒤의 "저장됨" 표시 |
| 카메라 동기화 · 단축키 표 | `App.tsx` `selectFromSource`, `components/ShortcutSheet.tsx` | 단축키를 새로 붙이면 표에도 한 줄을 더한다 |

결정과 실측은 [`docs/backlog-done.md`](docs/backlog-done.md) 의 「정리 이후 완료」에 있다.

---

GOAL: ACHIEVED (headless-verified) — L0/L1/L2/build + §6 헤드리스 시나리오(1·3·4·5(SVG/HTML)·6) 전부 green. L3 라이브 에디터 드래그 E2E 는 ENVIRONMENT-BLOCKED (프리뷰 히든탭 RF 측정 제약, 코드 결함 아님).
