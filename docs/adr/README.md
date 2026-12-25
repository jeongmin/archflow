---
tags:
  - project/archflow
  - category/architecture
  - type/index
created: 2026-07-25
updated: 2026-07-25
status: active
type: index
summary: archflow ADR 인덱스 — 되돌리기 비싼 구조 결정의 기록. 설계문서(docs/design)가 "무엇을 만드는가"라면 ADR은 "왜 이렇게 정했고 무엇을 버렸는가"
---

# archflow ADR (Architecture Decision Records)

`docs/design/` 이 **무엇을 만드는가**(계약·스펙)를 정의한다면, ADR 은 **왜 그렇게 정했고 어떤 대안을 왜 버렸는가**를 남긴다.

## 언제 ADR 을 쓰는가

- 되돌리기 비싼 결정 (데이터 포맷, 패키지 경계, 좌표계, 저장 전략)
- **설계 문서를 번복**하는 결정 — 스펙에 "Phase 2 제외"로 적힌 걸 앞당겼거나, 반대로 뺐을 때
- 그럴듯한 대안을 **명시적으로 거부**한 결정 — 나중에 누가 "왜 이걸 안 썼지?" 하고 되물을 만한 것
- 재현으로 확인한 함정 — 같은 실수가 재발할 수 있는 자리

단순 버그 수정, 리팩터링, 스펙에 이미 적힌 대로 구현한 것은 ADR 대상이 아니다(커밋 메시지로 충분).

## 형식

`NNNN-kebab-slug.md`, 번호는 단조 증가. 각 문서는 **결정 / 맥락 / 대안과 거부 이유 / 결과** 를 담고, 되돌릴 때 무엇을 봐야 하는지 남긴다. 상태는 `accepted` → (`superseded by [[NNNN-...]]`) 로만 바뀐다 — 기존 ADR 의 본문을 고쳐 역사를 지우지 않는다.

## 목록

| # | 제목 | 상태 |
|---|------|------|
| [0001](0001-yaml-source-patch-value-replacement.md) | YAML 소스 패치의 값 치환·인용 정책 | accepted |
| [0002](0002-waypoint-editing-in-v1.md) | waypoint 편집을 v1 에 포함 (R23 번복) | accepted |
| [0003](0003-empty-sequence-insertion.md) | 빈 시퀀스에 항목 삽입 | accepted |
| [0004](0004-removal-symmetry-and-flow-sequences.md) | 제거 경로 대칭성과 flow 시퀀스 | accepted |
| [0005](0005-source-patch-corruption-guard.md) | 소스 패치 손상 검출 가드 | accepted |

## Related Documents

- [[01-schema]] — §10 UI 편집 ↔ 텍스트 라운드트립 보존 규칙 (이 ADR들이 근거를 대는 계약)
- [[00-DESIGN]] — R1~R40 설계 결정 목록 (ADR 이전의 결정 기록 형식)
- [[IMPLEMENTATION_STATUS]] — 구현 현황 원장
