---
tags:
  - project/archflow
  - category/architecture
  - feature/io
  - pattern/source-patch
created: 2026-07-25
updated: 2026-07-25
status: accepted
type: adr
summary: applyOpsToSource가 각 op 결과를 재파싱해 입력에 없던 YAML 오류가 생기면 던진다. 표기 조합은 무한해서 개별 손상을 다 막을 수 없으므로, 손상 자체를 검출하는 그물을 둔다
---

# ADR 0005 — 소스 패치 손상 검출 가드

## 결정

`applyOpsToSource` 가 **각 op 결과를 다시 읽어 입력에 없던 YAML 오류가 생기면 `SourcePatchError` 로 던진다.**

- 기준선은 **입력 소스**의 오류 코드 다중집합. 이미 깨진 문서를 편집하는 것 자체는 막지 않는다(같은 코드가 늘어난 것만 신규로 센다).
- `doc.errors` 뿐 아니 라 `toJS()` 가 던지는 경우도 `UNREADABLE` 로 센다 — 미해소 별칭은 `errors` 에 안 잡히지만 문서를 읽을 수 없다.
- studio 의 `dispatch`/`undo`/`redo` 는 doc 과 소스를 **둘 다 성공한 뒤에** 커밋한다(`applyOpsAtomically`).

## 맥락

이 세션에 io 손상이 **네 갈래** 나왔다([[0001-yaml-source-patch-value-replacement]], [[0003-empty-sequence-insertion]], [[0004-removal-symmetry-and-flow-sequences]]). 매번 같은 양식이었다 — 리포 픽스처가 쓰는 표기만 테스트하고, YAML 이 허용하는 다른 표기를 놓쳤다:

| 놓친 표기 | 결과 |
|-----------|------|
| 블록 시퀀스가 키와 같은 열 | 다음 형제 키가 값 줄에 붙음 |
| flow 맵 부모 | 블록 키가 flow 맵 뒤에 붙음 |
| 여러 줄 flow(`]` 이 자기 줄) | 항목이 `]` 열에 놓여 조용히 소실 |
| 컬렉션 키가 시퀀스가 아님 | 같은 키를 두 번 씀(`DUPLICATE_KEY`) |

표기 조합은 사실상 무한하므로 **개별 손상을 다 열거해 막는 전략은 수렴하지 않는다.** 게다가 `DUPLICATE_KEY` 는 경고 수준이라 `toJS()` 가 조용히 한쪽을 골라 **진단 0건으로 데이터가 사라졌고**, studio 는 그 결과를 그대로 디스크에 썼다.

그래서 방향을 바꿨다 — 손상을 *예방*하는 대신 *검출*한다. 이 가드를 넣자마자 **미지의 경로 4건**(`views`/`edges` 가 맵·스칼라일 때 중복 키)을 즉시 잡았다. 예방 전략으로는 그 경로를 아직 몰랐을 것이다.

> [!note] 왜 io 층인가
> `parseDocument` 가 `doc.errors` 를 버려서 지금까지 어느 층도 손상을 보고하지 않았다. studio 의 `dispatch` 는 `SourcePatchError` 만 잡고(E999), core 의 `validate` 는 이미 깨진 텍스트를 받아 엉뚱한 `E1xx` 를 낸다. 편집을 만든 층이 그 편집의 유효성을 확인하는 것이 맞고, `applyOneToSource` 가 이미 op 마다 재파싱하므로 추가 비용도 op 당 한 번뿐이다.

## 대안과 거부 이유

| 대안 | 거부 이유 |
|------|-----------|
| 표기별 분기를 계속 추가 | 네 번 해봤고 매번 새 표기가 나왔다. 수렴하지 않는다 |
| `parseDocument` 가 오류를 던지게 | 읽기 경로까지 막혀 **깨진 문서를 열 수 없게** 된다. 그런 문서를 열어 진단을 보여주는 것이 v1 의 핵심 기능(P7)이다 |
| studio 에서만 검사 | CLI·다른 소비자는 보호받지 못한다. `applyOpsToSource` 가 공개 API 다 |
| 결과가 깨지면 조용히 입력을 반환 | 편집이 사라진 것을 사용자가 알 수 없다. 실패는 요란해야 한다 |
| 의미 검증(`validate`)까지 가드에 포함 | 정당한 편집도 경고를 낼 수 있고(예: 노드 삭제 후 매달린 엣지 참조 — 연쇄 삭제는 UI 책임), 진단은 core 의 파이프라인 몫이다. 가드는 **문법·가독성**만 본다 |

## 결과

- 가드 도입 즉시 미지의 손상 4건 검출 → 그 자리를 고치는 대신 **요란하게 실패**하도록 남겼다(`views: {}` 같은 스키마 위반 입력이라 편집 지원 대상이 아니다).
- studio 의 `dispatch`/`undo`/`redo` 가 원자적이다. 이전에는 `this.doc` 을 먼저 갱신해 던지면 doc↔source 가 어긋난 채 undo 엔트리도 없는 상태가 됐고, 이후 편집·저장이 전부 잘못된 소스를 기준으로 돌았다. undo/redo 는 실패 시 스택도 되돌려 재시도할 수 있다.
- 부수 발견: `validate` 가 배열 아닌 `views` 를 그대로 받아 `forEach` 에서 **크래시**했다(진단을 내야 할 자리에서 예외). `edges` 와 같은 방식으로 걸러 고쳤다.
- 비용: fast-check property 테스트가 2.1s → 4.0s. 실사용 경로(dragStop 당 1 op)는 ELK ≈120ms 대비 무시 가능하다.

## 남은 위험

- 가드는 **문법**만 본다. 문법은 유효한데 의미가 바뀌는 손상(앵커 값 치환이 별칭 사이트까지 바꾸는 것 등)은 못 잡는다 — 그건 [[0004-removal-symmetry-and-flow-sequences]] 의 앵커 항목처럼 개별 거부나 미결 정책으로 남는다.
- 기준선 비교는 코드 다중집합이라, 오류 **위치**가 바뀌고 개수가 같으면 통과한다.
- 가드가 던지면 그 op 은 적용되지 않는다. 호출자가 부분 적용을 기대하면 안 된다(`applyOpsToSource` 는 원래도 전부-또는-전무였다).

## Related Documents

- [[0001-yaml-source-patch-value-replacement]] · [[0003-empty-sequence-insertion]] · [[0004-removal-symmetry-and-flow-sequences]] — 이 가드가 그물이 되어주는 개별 손상 결정 3건
- [[01-schema]] — §10 UI 편집 ↔ 텍스트 라운드트립 보존 규칙
- [[IMPLEMENTATION_STATUS]] — io 남은 위험
