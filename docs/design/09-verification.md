---
tags:
  - project/archflow
  - category/spec
  - category/testing
  - feature/diagram-editor
created: 2026-07-24
updated: 2026-07-24
status: approved-for-implementation
type: verification-contract
summary: 구현 후 검증 계약 — L0~L5 게이트, 패키지별 DoD 판정 명령, E2E 12 시나리오, 성능 게이트, 최종 GOAL 인수 시나리오와 완료 선언 조건
---

# 구현 검증 계약 (Verification → GOAL)

> 목적: 구현 에이전트가 **사람 개입 없이 스스로 검증을 돌리고, 모든 게이트가 초록이면 GOAL을 선언**하며 마무리할 수 있게 하는 기계 판정 계약.
> [00-DESIGN](00-DESIGN.md)의 결정표(R#)와 충돌하면 R#가 우선한다.

## 0. 원칙

1. **판정은 기계가 한다** — 모든 게이트는 `명령어 1개 + exit 0` 형태. "잘 되는 것 같다"는 판정이 아니다.
2. **로컬 = CI 동일 명령** — 에이전트가 로컬에서 돌린 것과 CI가 돌리는 것이 같아야 한다 (`pnpm verify`).
3. **골든은 계약이다** — 골든 파일 변경은 "의도된 설계 변경"일 때만 `--update` + 변경 diff를 커밋 메시지에 근거와 함께 기록.
4. **사람 눈은 GOAL 데모 10분에만 쓴다** — 그 전 단계는 전부 자동.

## 1. 검증 계층 (L0~L5)

| 레벨 | 이름 | 명령 (계약) | 시점 |
|------|------|-------------|------|
| L0 | 정적 | `pnpm verify:static` = typecheck + eslint(의존 방향 규칙 포함) + prettier check | 모든 커밋 |
| L1 | 단위/골든 | `pnpm verify:unit` = vitest 전 패키지 | 모든 커밋 |
| L2 | 패키지 계약 | `pnpm verify:contract` = roundtrip·동치성·결정성 property + 골든 | WP 완료 시 |
| L3 | 통합 E2E | `pnpm verify:e2e` = Playwright(OPFS fake) 12 시나리오 | 통합 단계 |
| L4 | 성능 | `pnpm verify:perf` = 500노드 픽스처 벤치 (수치는 §5) | 통합 단계 |
| L5 | **GOAL 인수** | `pnpm verify:goal` = §6 시나리오 스크립트 | 최종 1회 |

`pnpm verify` = L0→L4 전부. `verify:quick` = L0+L1 (개발 루프용).

## 2. WP0 게이트 (다른 WP 착수 차단기)

| 스파이크 | 산출물 | 판정 |
|----------|--------|------|
| ELK 500노드 실측 | `docs/design/spike-elk.md` — p50/p95 ms + 채택 옵션 상수 | §5 예산표의 TBD가 실측치로 대체됨 |
| RF 컨테이너 히트 모델 | `docs/design/spike-rf-hit.md` — 채택안(래퍼 조합 or SVG 폴백) + 데모 코드 | 클릭/드래그/헤더 4케이스 표가 전부 ✓ |
| FilePort/OPFS 하네스 | `@archflow/studio`의 `FilePort` 인터페이스 + OPFS·인메모리 구현 + 스모크 테스트 | `verify:unit`에 포함되어 통과 |
| 계약 실체화 | `types.ts` + `archflow.schema.json` + 픽스처 2종(minimal/platform) | 픽스처가 스키마 검증 통과, R1~R40 반영 체크리스트 커밋 |

## 3. 패키지별 DoD 게이트 (L1~L2)

| 패키지 | 판정 기준 (전부 자동 테스트) |
|--------|------------------------------|
| core | 진단 카탈로그 스냅샷 일치 · `DocPatchOp` 9종 각 `apply(inverse(op))` = 항등 (fast-check ≥1000 runs) · rename이 엣지/뷰 참조까지 rewrite |
| io | **roundtrip**: 픽스처 파싱→직렬화 시 주석·키순서·따옴표 스타일 보존(바이트 diff = position 등 의도 변경만) · **동치성**: `parse(applyToSource(ops)) ≡ applyOps(doc, ops)` 9종 op property · EdgeString 비인용 `#tag` 감지 에러(R4) |
| layout | 골든 JSON 일치 · **결정성**: 동일 입력 100회 → 동일 출력 해시 · 부분 핀: 좌표 있는 노드의 최종 좌표 = 입력 좌표 (R36, 바이트 동일) |
| routing | path 골든 · **RF 패리티**: 동일 입력에서 `@xyflow/system` path 문자열과 문자 단위 동일 (R29) |
| scene | 증분 == 전체: `compile(doc,view,{dirty})` 결과 ≡ 전체 재컴파일 (임의 드래그 시퀀스 property, R37) · collapse 시 엣지 승격/병합 스냅샷 |
| react | 어댑터 단위: parentId 미사용·절대좌표 매핑, 드롭 reparent가 `node.move` op 1개 생성 · 컨테이너 히트 모델 = 스파이크 채택안 회귀 테스트 |
| export | SVG/PNG 골든 이미지 (pixelmatch, diff ≤ 0.1% px) · standalone HTML: 단일 파일 · 외부 요청 0(CSP 시뮬레이션) · 뷰/팬줌 동작 E2E · 번들 예산(06-export 표) 초과 시 실패 |
| cli | `validate`: 픽스처별 기대 진단(코드·path·exit code, R34) 스냅샷 · `fmt`: 멱등(2회 실행 = 1회) |
| studio | 스토어 단위(undo/redo·충돌 상태 전이 R31·R32) + E2E는 L3 |

## 4. 통합 E2E 12 시나리오 (L3, Playwright + OPFS fake)

| # | 시나리오 | 핵심 assert |
|---|----------|-------------|
| 1 | 파일 열기 → 렌더 | platform 픽스처의 노드/엣지 개수·뷰 칩 |
| 2 | 외부 수정(에이전트 시뮬) → 자동 리로드 | OPFS 파일 직접 수정 → 캔버스 반영 (폴링 700ms + 파스 여유 내) |
| 3 | 드래그 → 저장 | YAML diff가 해당 노드 `position` 1곳뿐 (주석·순서 보존) |
| 4 | dirty 중 외부 수정 → 충돌 배너 | 3버튼(디스크/내 변경/좌표만 병합) 각 분기 결과 |
| 5 | 파스 에러 파일 | last-good 유지 + 에러 오버레이(라인 표시) → 수정 시 자동 복구 |
| 6 | 뷰 전환 + dim/hide 토글 | 매칭 요소만 활성 (R18·R22 우선순위) |
| 7 | 포커스 모드 1/2/3-hop + Esc | 표시 집합 정확성, doc 비저장 (R19) |
| 8 | collapse/expand | `+N` 뱃지·엣지 승격 `×n`·세션vs문서 저장 구분 (R20) |
| 9 | 다중선택 정렬/분산 + undo | 좌표 결과 + undo 1회로 원복 |
| 10 | 그룹 묶기/해제 (Mod+G) | 자식 **절대좌표 유지**(부모 상대 재계산), 해제 시 조부모 승격 + 컨테이너 엣지 연쇄 삭제, undo 1회 원복 |
| 11 | row 컨테이너 reorder + free↔row 전환 | 순서 = 배열 순서, position 일괄 처리 |
| 12 | export 3종 | SVG/PNG 다운로드 산출 + standalone HTML을 새 페이지로 열어 뷰 전환 동작 |

> [!note] 항목 10 의 수용 기준에서 op 이름을 뺐다 (2026-08-02, #59)
> 원문은 `node.wrap`/`unwrap` **op** 를 기준으로 적었는데, 그 두 op 는 io 문전에서 던지는 **죽은
> op** 다(`structuralFallback`). 구현은 기존 op 로 합성한다(`grouping.ts`). 수용 기준은 수단이
> 아니라 **결과**여야 하므로 문장을 결과로 바꿨다 — 어느 경로로 만들든 자식 절대좌표가 유지되고
> undo 한 번에 돌아오면 통과다. op 자체를 되살리는 일은 백로그 #67 이다.
>
> 2026-11-30: #67 로 io 가 `node.wrap`/`unwrap` 을 원문 이전으로 적용하게 되어, 묶기는 이제 `node.wrap` 하나다.
> 해제는 엣지·뷰 연쇄가 필요해 여전히 이동 + 삭제 합성이다. 수용 기준은 결과 문장 그대로 둔다.

## 5. 성능 게이트 (L4) — 500노드/800엣지 픽스처

| 항목 | 예산 | 비고 |
|------|------|------|
| 파일 리로드 → 렌더 완료 | **TBD ← WP0 ELK 실측으로 확정** (상한 지침 300ms, 초과 시 R38 협상 절차) | last-good 유지 확인 포함 |
| 팬/줌 프레임 | p95 ≥ 55fps | Playwright trace 측정 |
| 드래그 중 엣지 추종 | 프레임당 dirty-subtree 재계산 ≤ 8ms | R37 증분 경로 |
| `verify` 전체 소요 | ≤ 10분 (CI) | 게이트 자체의 유지비 관리 |

## 6. GOAL — 최종 인수 시나리오 (L5)

`pnpm verify:goal`이 아래를 **순서대로 스크립트로** 수행, 전부 통과 시 exit 0:

1. **정본 검증**: `archflow validate examples/platform.arch.yaml` → 에러 0
2. **렌더 골든**: studio 헤드리스 로드 → 스크린샷 → 골든 diff ≤ 0.1%
3. **AI 협업 시뮬레이션** (제품 핵심 검증):
   a. 스크립트가 YAML에 노드 2개 + 엣지 3개를 **좌표 없이** 추가 (에이전트 역할)
   b. 자동 리로드 → 새 노드가 ELK로 배치됨 assert
   c. **기존 노드 좌표 전부 바이트 불변** assert (R36 — "사람 배치를 AI가 못 건드림")
   d. UI 드래그 시뮬 → 저장 → YAML diff가 position 1곳 assert ("AI 구조를 사람이 안 깨뜨림")
4. **복잡도 관리**: 뷰 `bedrock` 활성 + `llm` collapse 상태로 SVG export → 골든 일치 (부분 export 반영)
5. **산출물 3종**: SVG·PNG·standalone HTML 생성, standalone을 Playwright로 열어 뷰 전환·팬줌 동작 assert
6. **왕복 무손실**: 3-a~d를 거친 파일 재파싱 → 스키마 통과 + 주석 보존 assert

**GOAL 선언 조건**: L0~L5 전부 exit 0 + `IMPLEMENTATION_STATUS.md`에 게이트별 결과표 기록 → 마지막 줄에 `GOAL: ACHIEVED (커밋 해시)` 기입. 이것이 "구현 완료"의 유일한 정의다.

## 7. 실패 시 프로토콜

| 상황 | 행동 |
|------|------|
| 게이트 실패 | 해당 패키지 설계 문서(§문서 지도) 재독 → 수정 → 재검증. 3회 실패 시 원인 분석을 STATUS에 기록 후 다음 WP 진행하지 말 것 |
| 골든이 "정당하게" 바뀜 | `--update` 전에 diff 근거를 커밋 메시지에 기록 (근거 없는 골든 갱신 = 리뷰 리젝 사유) |
| 계약(R#)이 구현 불가로 판명 | **00-DESIGN.md를 임의 수정 금지.** STATUS에 `CONTRACT-BLOCKED(R#)` 기록 + 대안 제시 후 사용자 에스컬레이션 |
| 성능 예산 미달 | R38 절차: 실측치 + 완화안(스코프 축소·LOD)을 STATUS에 기록 후 예산 재협상 요청 |

## 8. 진행 보고 규약

리포 루트 `IMPLEMENTATION_STATUS.md`를 WP 단위로 갱신: `| WP | 담당 | L0 | L1 | L2 | 비고 |` 표 + 통합 후 L3~L5 표. 에이전트 교대 시 이 파일이 유일한 인수인계 문서다.

## Related Documents

- [[00-DESIGN]] — 계약 결정표 (본 문서의 상위)
- [[04-architecture]] §5 테스트 전략 · [[06-export]] §9 · [[05-ai-bridge]] §3 validate CLI
